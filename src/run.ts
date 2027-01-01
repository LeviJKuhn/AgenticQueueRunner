import path from 'node:path';
import { pick, type Verdict } from './queue/pick.ts';
import { folderFor, planChanges } from './queue/plan.ts';
import type { RunnerChanges } from './vault/frontmatter.ts';
import { loadVault, type ItemNote } from './vault/load.ts';
import { updateNote } from './vault/update.ts';

export interface RunOptions {
  vaultDir: string;
  /** Report what would happen, and change nothing. */
  dryRun: boolean;
  log: (line: string) => void;
  /** The current time. Passed in so tests can control it. */
  clock?: () => Date;
}

/** One pass over the queue: brings every note up to date, then reports which item is next. */
export function run({ vaultDir, dryRun, log, clock = () => new Date() }: RunOptions): { next: string | null } {
  const { items, problems, queuePaused } = loadVault(vaultDir, clock());
  if (dryRun) log('Dry run: nothing will be changed.');
  if (queuePaused) {
    log('The queue is paused. Untick queue_paused in Queue settings.md to start it again.');
    return { next: null };
  }

  for (const problem of problems) log(`Problem: ${problem.file}: ${problem.message}`);
  const { next, verdicts } = pick(items, problems.map(({ file }) => path.posix.basename(file, '.md')));

  for (const [item, verdict] of verdicts) log(`${item.name}: ${describe(verdict)}`);

  for (const item of items) {
    const changes = changedOnly(item, planChanges(item, verdicts.get(item)));
    const folder = targetFolder(item, changes, clock());
    const moving = folder !== path.posix.dirname(item.file);
    if (Object.keys(changes).length === 0 && !moving) continue;

    const summary = [
      ...Object.entries(changes).map(([key, value]) => (value === null ? `clear ${key}` : `set ${key} to "${value}"`)),
      ...(moving ? [`move to ${folder}`] : []),
    ].join(', ');

    if (item.recentlyEdited) {
      log(`Left alone: ${item.file}: edited in the last 30 seconds`);
    } else if (dryRun) {
      log(`Would update ${item.file}: ${summary}`);
    } else {
      // One note that can't be written mustn't stop the others.
      try {
        const result = updateNote(vaultDir, item, changes, folder, clock());
        log(result.done ? `Updated ${item.file}: ${summary}` : `Left alone: ${item.file}: ${result.reason}`);
      } catch (error) {
        log(`Problem: ${item.file}: couldn't be updated (${(error as NodeJS.ErrnoException).code ?? (error as Error).message})`);
      }
    }
  }

  log(next ? `Next: ${next.name}` : 'Next: nothing to work on');
  return { next: next?.name ?? null };
}

/** Leaves out changes the note already has, so an up-to-date note isn't rewritten on every run. */
function changedOnly(item: ItemNote, changes: RunnerChanges): RunnerChanges {
  return Object.fromEntries(Object.entries(changes).filter(([key, value]) => (item.properties[key] ?? null) !== value));
}

/** Where the note belongs. One that's already somewhere inside the right folder stays where it is. */
function targetFolder(item: ItemNote, changes: RunnerChanges, now: Date): string {
  const target = folderFor(changes.status ?? item.status, now);
  const top = (folder: string): string => folder.split('/')[0]!;
  return top(item.file) === top(target) ? path.posix.dirname(item.file) : target;
}

function describe(verdict: Verdict): string {
  return verdict.kind === 'ready' ? `ready, priority ${verdict.priority}` : `${verdict.kind}: ${verdict.reason}`;
}
