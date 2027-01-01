import { execFileSync, spawn } from 'node:child_process';
import path from 'node:path';

export interface CommandResult {
  /** Null when the command was stopped or couldn't be started. */
  exitCode: number | null;
  timedOut: boolean;
  /** Everything it printed, both streams together, without color codes. */
  output: string;
  ms: number;
}

interface CommandOptions {
  cwd: string;
  timeoutMs: number;
  env?: NodeJS.ProcessEnv;
}

/** Runs a command line from a repo note, the way a terminal would. */
export function runShell(command: string, options: CommandOptions): Promise<CommandResult> {
  return run(command, [], { ...options, shell: true });
}

/** Runs npm without a shell, so nothing in the arguments can be read as another command. */
export function runNpm(args: string[], options: CommandOptions): Promise<CommandResult> {
  const npm = path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
  return run(process.execPath, [npm, ...args], { ...options, shell: false });
}

export function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
}

function run(file: string, args: string[], { cwd, timeoutMs, env, shell }: CommandOptions & { shell: boolean }): Promise<CommandResult> {
  const started = performance.now();
  return new Promise((resolve) => {
    const child = spawn(file, args, { cwd, shell, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...env } });
    const chunks: Buffer[] = [];
    let timedOut = false;
    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => chunks.push(chunk));
    const timer = setTimeout(() => {
      timedOut = true;
      if (child.pid !== undefined) stopTree(child.pid);
    }, timeoutMs);

    const finish = (exitCode: number | null, extra = ''): void => {
      clearTimeout(timer);
      const output = (Buffer.concat(chunks).toString('utf8') + extra).replace(ANSI, '');
      resolve({ exitCode: timedOut ? null : exitCode, timedOut, output, ms: performance.now() - started });
    };
    child.on('error', (error) => finish(null, error.message));
    child.on('close', (code) => finish(code));
  });
}

// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;?]*[A-Za-z]/g;

/** Stops a process and everything it started. Ending only the shell would leave its children running. */
function stopTree(pid: number): void {
  try {
    execFileSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
  } catch {
    // It had already ended.
  }
}
