import type { RunnerChanges } from '../vault/frontmatter.ts';
import { isQueued, type Status, type WorkItem } from './item.ts';
import type { Verdict } from './pick.ts';

/** The runner-owned properties an item should have after this run. A pure function. */
export function planChanges(item: WorkItem, verdict: Verdict | undefined): RunnerChanges {
  // Unticking ready takes an item back out of the queue, unless work on it has already started.
  if (item.status === 'queued' && !item.ready && !item.dropped) return { status: 'filed', waiting: null, blocked_reason: null };
  if (!isQueued(item)) return {};
  switch (verdict?.kind) {
    case 'ready':
      return { status: 'queued', waiting: null, blocked_reason: null };
    case 'waiting':
      return { status: 'queued', waiting: verdict.reason, blocked_reason: null };
    case 'blocked':
      return { status: 'blocked', waiting: null, blocked_reason: verdict.reason };
    default:
      // Skipped: it still belongs in Queued, but nothing else about it is decided.
      return { status: 'queued' };
  }
}

/** The vault folder that matches a status. `now` only matters for finished items. */
export function folderFor(status: Status, now: Date): string {
  switch (status) {
    case 'filed':
      return 'Filed';
    case 'queued':
      return 'Queued';
    case 'active':
      return 'Active';
    case 'for_you':
    case 'blocked':
      return 'For You';
    case 'merged':
    case 'dropped':
      return `Completed/${now.getFullYear()}/${String(now.getMonth() + 1).padStart(2, '0')}`;
  }
}
