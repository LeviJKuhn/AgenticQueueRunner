import { isDropped, isQueued, URGENT, type Priority, type WorkItem } from './item.ts';

export type Verdict =
  | { kind: 'ready'; priority: Priority }
  | { kind: 'waiting'; reason: string }
  | { kind: 'blocked'; reason: string }
  | { kind: 'skipped'; reason: string };

export interface PickResult<T extends WorkItem> {
  next: T | null;
  /** One verdict for every item that's queued or active. */
  verdicts: Map<T, Verdict>;
}

/**
 * Decides what to work on next, and why everything else isn't next.
 * A pure function: it reads no files and changes nothing.
 *
 * `unreadable` lists the names of notes that exist but couldn't be understood,
 * so that an item depending on one gets an accurate reason.
 */
export function pick<T extends WorkItem>(items: readonly T[], unreadable: readonly string[] = []): PickResult<T> {
  const graph = new DependencyGraph(items, unreadable);
  const verdicts = new Map<T, Verdict>();

  // Blocked items come first: whatever depends on them should say so.
  const newlyBlocked = new Set<T>();
  for (const item of items) {
    if (!isQueued(item) || skipReason(item)) continue;
    const reason = blockReason(item, graph);
    if (reason) {
      newlyBlocked.add(item);
      verdicts.set(item, { kind: 'blocked', reason });
    }
  }

  for (const item of items) {
    if (verdicts.has(item) || !(isQueued(item) || item.status === 'active')) continue;
    const skipped = skipReason(item);
    // An active item's dependencies were already met when it started.
    const waiting = item.status === 'active' ? null : waitReason(item, graph, newlyBlocked);
    if (skipped) verdicts.set(item, { kind: 'skipped', reason: skipped });
    else if (waiting) verdicts.set(item, { kind: 'waiting', reason: waiting });
    else verdicts.set(item, { kind: 'ready', priority: effectivePriority(item, graph, newlyBlocked) });
  }

  const ready = items.filter((item) => verdicts.get(item)?.kind === 'ready');
  const priorityOf = (item: T): Priority => {
    const verdict = verdicts.get(item);
    return verdict?.kind === 'ready' ? verdict.priority : item.priority;
  };
  const byTurn = (a: T, b: T): number =>
    priorityOf(a) - priorityOf(b) || compare(a.created ?? '9999', b.created ?? '9999') || compare(a.name, b.name);

  const active = ready.filter((item) => item.status === 'active').sort(byTurn)[0];
  const queued = ready.filter((item) => item.status !== 'active').sort(byTurn)[0];

  // The item in progress keeps going, unless an Urgent item is waiting and it isn't Urgent itself.
  const urgentCutsIn = active && queued && priorityOf(queued) === URGENT && priorityOf(active) !== URGENT;
  return { next: (urgentCutsIn ? queued : (active ?? queued)) ?? null, verdicts };
}

function skipReason(item: WorkItem): string | null {
  if (isDropped(item)) return 'dropped';
  if (item.paused) return 'paused';
  if (item.status === 'active') return null;
  if (!item.ready) return "ready isn't ticked";
  if (item.recentlyEdited) return 'edited in the last 30 seconds';
  return null;
}

function blockReason<T extends WorkItem>(item: T, graph: DependencyGraph<T>): string | null {
  const dropped = graph.dependenciesOf(item).filter(isDropped);
  if (dropped.length > 0) return `dependency dropped: ${dropped.map((dep) => dep.name).join(', ')}`;
  const cycle = graph.findCycle(item);
  if (cycle) return `dependency cycle: ${[...cycle, item].map((dep) => dep.name).join(' -> ')}`;
  return null;
}

function waitReason<T extends WorkItem>(item: T, graph: DependencyGraph<T>, newlyBlocked: Set<T>): string | null {
  const reasons = new Set<string>();
  for (const name of item.dependsOn) {
    const found = graph.resolve(name);
    if (typeof found === 'string') reasons.add(`${name} (${found})`);
    else if (found.status === 'merged') continue;
    else if (found.status === 'blocked' || newlyBlocked.has(found)) reasons.add(`${found.name} (blocked)`);
    else if (found.paused) reasons.add(`${found.name} (paused)`);
    else if (!found.ready && (found.status === 'filed' || found.status === 'queued')) reasons.add(`${found.name} (not ready)`);
    else reasons.add(found.name);
  }
  return reasons.size > 0 ? [...reasons].join(', ') : null;
}

/**
 * The item's own priority, or the highest of anything in the queue that's waiting for it.
 * Items that aren't going anywhere (paused, not ready, blocked, dropped) pass nothing on.
 */
function effectivePriority<T extends WorkItem>(item: T, graph: DependencyGraph<T>, newlyBlocked: Set<T>): Priority {
  let highest = item.priority;
  const seen = new Set<T>([item]);
  const toVisit = [item];
  for (let current = toVisit.pop(); current; current = toVisit.pop()) {
    for (const dependent of graph.dependentsOf(current)) {
      const live = isQueued(dependent) && dependent.ready && !isDropped(dependent) && !dependent.paused;
      if (!live || newlyBlocked.has(dependent) || seen.has(dependent)) continue;
      seen.add(dependent);
      toVisit.push(dependent);
      if (dependent.priority < highest) highest = dependent.priority;
    }
  }
  return highest;
}

class DependencyGraph<T extends WorkItem> {
  readonly #byName = new Map<string, T[]>();
  readonly #unreadable: Set<string>;
  readonly #dependents = new Map<T, T[]>();

  constructor(items: readonly T[], unreadable: readonly string[]) {
    this.#unreadable = new Set(unreadable.map(nameKey));
    for (const item of items) {
      const key = nameKey(item.name);
      this.#byName.set(key, [...(this.#byName.get(key) ?? []), item]);
    }
    for (const item of items) {
      for (const dep of this.dependenciesOf(item)) {
        this.#dependents.set(dep, [...(this.#dependents.get(dep) ?? []), item]);
      }
    }
  }

  /** The item with this name, or what's wrong with the link. */
  resolve(name: string): T | string {
    const matches = this.#byName.get(nameKey(name)) ?? [];
    if (this.#unreadable.has(nameKey(name))) return "note can't be read";
    if (matches.length > 1) return 'more than one note has this name';
    return matches[0] ?? 'no note with this name';
  }

  dependenciesOf(item: T): T[] {
    return item.dependsOn.map((name) => this.resolve(name)).filter((found) => typeof found !== 'string');
  }

  dependentsOf(item: T): T[] {
    return this.#dependents.get(item) ?? [];
  }

  /** The shortest path of dependencies from an item back to itself, starting with the item. */
  findCycle(start: T): T[] | null {
    const paths: T[][] = [[start]];
    const seen = new Set<T>();
    for (const path of paths) {
      const last = path[path.length - 1]!;
      if (!isHeldUpByDependencies(last)) continue;
      for (const dep of this.dependenciesOf(last)) {
        if (dep === start) return path;
        if (seen.has(dep)) continue;
        seen.add(dep);
        paths.push([...path, dep]);
      }
    }
    return null;
  }
}

/** Whether an item is still held up by its own dependencies. Once it has started, it isn't. */
function isHeldUpByDependencies(item: WorkItem): boolean {
  return !isDropped(item) && ['filed', 'queued', 'blocked'].includes(item.status);
}

/** Obsidian treats links as case-insensitive. */
function nameKey(name: string): string {
  return name.normalize('NFC').toLowerCase();
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
