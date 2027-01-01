import { checkPackages, type Checkout } from './packages.ts';
import { runShell } from './process.ts';
import { GATE_STEPS, type GateStep } from './vault/repos.ts';

const STEP_TIMEOUT_MS = 15 * 60_000;
const TAIL_LINES = 60;

export interface TestCounts {
  passed: number;
  failed: number;
  skipped: number;
}

export interface StepResult {
  step: 'packages' | GateStep;
  ok: boolean;
  ms: number;
  /** What to show when it fails. */
  detail: string;
  /** Only for the test step, and only if the output had counts in a known format. */
  counts?: TestCounts;
}

export interface GateResult {
  ok: boolean;
  steps: StepResult[];
}

/** Checks the package files, then runs the repo note's commands. It costs no tokens. */
export async function runGate(
  checkout: Checkout,
  stateDir: string,
  { onStep = () => {}, timeoutMs = STEP_TIMEOUT_MS }: { onStep?: (result: StepResult) => void; timeoutMs?: number } = {},
): Promise<GateResult> {
  const { root, repo } = checkout;
  // Without tests, green would mean nothing.
  if (!repo.commands.test) throw new Error(`Repos/${repo.name}.md has no test command, so the gate can't check anything.`);

  const steps: StepResult[] = [];
  const finish = (result: StepResult): boolean => {
    steps.push(result);
    onStep(result);
    return result.ok;
  };

  // Before setup, because setup installs whatever the package files say.
  const problem = checkPackages(checkout, stateDir);
  if (!finish({ step: 'packages', ok: problem === null, ms: 0, detail: problem ?? '' })) return { ok: false, steps };

  for (const step of GATE_STEPS) {
    const command = repo.commands[step];
    if (!command) continue;
    const { exitCode, timedOut, output, ms } = await runShell(command, { cwd: root, timeoutMs, env: { CI: 'true' } });
    const counts = step === 'test' ? countTests(output) : null;
    const ok = finish({
      step,
      ok: exitCode === 0,
      ms,
      detail: [...output.trimEnd().split(/\r?\n/).slice(-TAIL_LINES), ...(timedOut ? [`Stopped: still running after ${Math.round(timeoutMs / 1000)}s`] : [])].join('\n'),
      ...(counts && { counts }),
    });
    // Nothing later makes sense without these two. Lint and test are independent, so show both.
    if (!ok && (step === 'setup' || step === 'build')) break;
  }
  return { ok: steps.every((step) => step.ok), steps };
}

/**
 * Finds the totals in a test runner's output: Playwright, Vitest, Jest, pytest and Node's own.
 * For information only; the exit code decides whether the tests passed.
 */
export function countTests(output: string): TestCounts | null {
  const lines = output.split(/\r?\n/).filter((line) => !/^\s*(Snapshots|Test Suites|Test Files):?\s/.test(line));
  const last = (pattern: RegExp): number | null => {
    for (const line of lines.toReversed()) {
      const match = pattern.exec(line);
      if (match) return Number(match[1]);
    }
    return null;
  };
  const find = (word: string, nodeWord: string): number | null =>
    last(new RegExp(`^(?:\\s*Tests:?\\s|=+ |\\s*\\d+ ).*?\\b(\\d+) ${word}\\b`)) ?? last(new RegExp(`^\\s*(\\d+) ${word}\\b`)) ?? last(new RegExp(`^(?:ℹ|#) ${nodeWord} (\\d+)$`));
  const passed = find('passed', 'pass');
  const failed = find('failed', 'fail');
  if (passed === null && failed === null) return null;
  return { passed: passed ?? 0, failed: failed ?? 0, skipped: find('skipped', 'skipped') ?? 0 };
}

export function describeStep({ step, ok, ms, counts }: StepResult): string {
  const tally = counts ? `: ${counts.passed} passed, ${counts.failed} failed, ${counts.skipped} skipped` : step === 'test' ? ': no counts found in the output' : '';
  return `${ok ? 'PASS' : 'FAIL'}  ${step}${tally} (${(ms / 1000).toFixed(1)}s)`;
}
