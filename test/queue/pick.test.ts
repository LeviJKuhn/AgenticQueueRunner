import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { WorkItem } from '../../src/queue/item.ts';
import { pick } from '../../src/queue/pick.ts';

function item(name: string, overrides: Partial<WorkItem> = {}): WorkItem {
  return {
    name, status: 'queued', ready: true, dropped: false, paused: false, priority: 3,
    dependsOn: [], created: '2027-01-01', recentlyEdited: false, ...overrides,
  };
}

const next = (...items: WorkItem[]) => pick(items).next?.name ?? null;

/** The verdict for the first item. */
function verdict(...items: WorkItem[]) {
  return pick(items).verdicts.get(items[0]!);
}

describe('order', () => {
  test('an empty queue has nothing next', () => assert.equal(next(), null));

  test('higher priority goes first, even if it is newer', () => {
    assert.equal(next(item('old', { created: '2026-01-01' }), item('high', { priority: 2 })), 'high');
  });

  test('the oldest goes first within a priority, and undated items go last', () => {
    assert.equal(next(item('undated', { created: null }), item('new'), item('old', { created: '2026-12-31' })), 'old');
    assert.equal(next(item('a', { created: null }), item('b')), 'b');
  });

  test('ties are settled by name, whatever order the notes are read in', () => {
    assert.equal(next(item('b'), item('a')), 'a');
    assert.equal(next(item('a'), item('b')), 'a');
  });

  test('a filed item counts once ready is ticked', () => {
    assert.equal(next(item('a', { status: 'filed' })), 'a');
    assert.equal(next(item('a', { status: 'filed', ready: false })), null);
  });

  test('finished, blocked and for-you items are never picked', () => {
    for (const status of ['for_you', 'blocked', 'merged', 'dropped'] as const) assert.equal(next(item('a', { status })), null);
  });
});

describe('item in progress', () => {
  test('keeps going ahead of higher priorities', () => {
    assert.equal(next(item('active', { status: 'active', priority: 4 }), item('high', { priority: 2 })), 'active');
  });

  test('gives way to an Urgent item, unless it is Urgent too', () => {
    const urgent = item('urgent', { priority: 1, created: '2026-01-01' });
    assert.equal(next(item('active', { status: 'active' }), urgent), 'urgent');
    assert.equal(next(item('active', { status: 'active', priority: 1 }), urgent), 'active');
  });

  test('inherits Urgent from an item waiting for it', () => {
    const active = item('active', { status: 'active' });
    assert.equal(next(active, item('dependent', { priority: 1, dependsOn: ['active'] }), item('other', { priority: 1 })), 'active');
  });

  test('editing its note does not start something else', () => {
    assert.equal(next(item('active', { status: 'active', recentlyEdited: true }), item('b')), 'active');
  });
});

describe('inherited priority', () => {
  test('passes down a whole chain', () => {
    assert.equal(
      next(
        item('base', { priority: 4 }),
        item('middle', { priority: 4, dependsOn: ['base'] }),
        item('top', { priority: 1, dependsOn: ['middle'] }),
        item('other', { priority: 2 }),
      ),
      'base',
    );
  });

  test('is not passed on by items that are going nowhere', () => {
    const stuck: Partial<WorkItem>[] = [{ paused: true }, { dropped: true }, { ready: false }, { status: 'blocked' }, { status: 'filed', ready: false }];
    for (const overrides of stuck) {
      const top = item('top', { priority: 1, dependsOn: ['base'], ...overrides });
      assert.equal(next(item('base', { priority: 4 }), top, item('other')), 'other', JSON.stringify(overrides));
    }
  });
});

describe('dependencies', () => {
  const a = item('a', { dependsOn: ['b'] });

  test('an item waits until its dependency is merged', () => {
    for (const status of ['queued', 'active', 'for_you'] as const) {
      assert.deepEqual(verdict(a, item('b', { status })), { kind: 'waiting', reason: 'b' });
    }
    assert.equal(verdict(a, item('b', { status: 'merged' }))?.kind, 'ready');
  });

  test('the reason says when a dependency needs the human', () => {
    assert.deepEqual(verdict(a, item('b', { status: 'blocked' })), { kind: 'waiting', reason: 'b (blocked)' });
    assert.deepEqual(verdict(a, item('b', { paused: true })), { kind: 'waiting', reason: 'b (paused)' });
    for (const status of ['filed', 'queued'] as const) {
      assert.deepEqual(verdict(a, item('b', { status, ready: false })), { kind: 'waiting', reason: 'b (not ready)' });
    }
  });

  test('a waiting item does not hold up the others', () => {
    assert.equal(next(item('a', { priority: 1, dependsOn: ['b'] }), item('b', { status: 'for_you' }), item('c')), 'c');
  });

  test('bad links wait with a reason', () => {
    assert.deepEqual(verdict(a), { kind: 'waiting', reason: 'b (no note with this name)' });
    assert.deepEqual(verdict(a, item('b'), item('b', { status: 'merged' })), { kind: 'waiting', reason: 'b (more than one note has this name)' });
    assert.deepEqual(pick([a], ['b']).verdicts.get(a), { kind: 'waiting', reason: "b (note can't be read)" });
  });

  test('links ignore case, as in Obsidian', () => {
    assert.equal(verdict(item('a', { dependsOn: ['Some Item'] }), item('some item', { status: 'merged' }))?.kind, 'ready');
  });
});

describe('cycles', () => {
  test('every queued item in a cycle is blocked, naming the cycle', () => {
    const a = item('a', { dependsOn: ['b'] });
    const b = item('b', { dependsOn: ['a'] });
    const { verdicts } = pick([a, b]);
    assert.deepEqual(verdicts.get(a), { kind: 'blocked', reason: 'dependency cycle: a -> b -> a' });
    assert.deepEqual(verdicts.get(b), { kind: 'blocked', reason: 'dependency cycle: b -> a -> b' });
  });

  test('an item can not depend on itself', () => {
    assert.deepEqual(verdict(item('a', { dependsOn: ['a'] })), { kind: 'blocked', reason: 'dependency cycle: a -> a' });
  });

  test('an item that only depends on a cycle waits', () => {
    const outside = item('outside', { dependsOn: ['a'] });
    assert.deepEqual(verdict(outside, item('a', { dependsOn: ['b'] }), item('b', { dependsOn: ['a'] })), { kind: 'waiting', reason: 'a (blocked)' });
  });

  test('is still found when the other half was blocked earlier', () => {
    assert.equal(verdict(item('a', { dependsOn: ['b'] }), item('b', { status: 'blocked', dependsOn: ['a'] }))?.kind, 'blocked');
  });

  test('two items sharing a dependency is not a cycle', () => {
    assert.equal(next(item('a', { dependsOn: ['b', 'c'] }), item('b', { dependsOn: ['d'] }), item('c', { dependsOn: ['d'] }), item('d')), 'd');
  });

  test('an item that already started is not part of a cycle', () => {
    assert.deepEqual(verdict(item('a', { dependsOn: ['b'] }), item('b', { status: 'active', dependsOn: ['a'] })), { kind: 'waiting', reason: 'b' });
  });
});

describe('dropped, paused and edited', () => {
  test('dependents of a dropped item are blocked', () => {
    const a = item('a', { dependsOn: ['b'] });
    for (const b of [item('b', { dropped: true }), item('b', { status: 'dropped' })]) {
      assert.deepEqual(verdict(a, b), { kind: 'blocked', reason: 'dependency dropped: b' });
    }
  });

  test('a merged item stays merged if dropped is ticked afterwards', () => {
    assert.equal(verdict(item('a', { dependsOn: ['b'] }), item('b', { status: 'merged', dropped: true }))?.kind, 'ready');
  });

  test('these are skipped, whether queued or active', () => {
    for (const status of ['queued', 'active'] as const) {
      assert.deepEqual(verdict(item('a', { status, dropped: true })), { kind: 'skipped', reason: 'dropped' });
      assert.deepEqual(verdict(item('a', { status, paused: true })), { kind: 'skipped', reason: 'paused' });
    }
    assert.equal(verdict(item('a', { ready: false }))?.kind, 'skipped');
    assert.equal(verdict(item('a', { recentlyEdited: true }))?.kind, 'skipped');
  });

  test('a paused item is skipped, not blocked, even if its dependency is dropped', () => {
    assert.equal(verdict(item('a', { paused: true, dependsOn: ['b'] }), item('b', { dropped: true }))?.kind, 'skipped');
  });
});
