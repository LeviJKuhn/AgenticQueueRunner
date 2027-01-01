import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadVault } from '../../src/vault/load.ts';
import { updateNote } from '../../src/vault/update.ts';
import { note, NOW, TestVault } from '../helpers.ts';

function setup(...args: ConstructorParameters<typeof TestVault>) {
  const vault = new TestVault(...args);
  vault.write('Filed/A.md', note('status: filed\n'));
  const item = loadVault(vault.dir, NOW).items[0]!;
  const update = () => updateNote(vault.dir, item, { status: 'queued' }, 'Queued', NOW);
  return { vault, update };
}

test('writes and moves the note, leaving nothing else behind', (t) => {
  const { vault, update } = setup(t);
  assert.deepEqual(update(), { done: true });
  const { 'Queue settings.md': _settings, ...files } = vault.snapshot();
  assert.deepEqual(files, { 'Queued/A.md': note('status: queued\n') });
});

test('leaves a note alone if it was edited in the last 30 seconds', (t) => {
  const { vault, update } = setup(t);
  vault.write('Filed/A.md', note('status: filed\n'), 29);
  const before = vault.snapshot();
  assert.equal(update().done, false);
  assert.deepEqual(vault.snapshot(), before);
});

test('re-reads the note, and leaves it alone if it changed since it was loaded', (t) => {
  const { vault, update } = setup(t);
  vault.write('Filed/A.md', note('status: filed\npaused: true\n'), 31);
  const before = vault.snapshot();
  assert.equal(update().done, false);
  assert.deepEqual(vault.snapshot(), before);
});

test('never overwrites another note', (t) => {
  const { vault, update } = setup(t);
  vault.write('Queued/A.md', 'something else');
  const before = vault.snapshot();
  assert.equal(update().done, false);
  assert.deepEqual(vault.snapshot(), before);
});
