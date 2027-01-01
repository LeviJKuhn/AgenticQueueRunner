import assert from 'node:assert/strict';
import { test } from 'node:test';
import { run } from '../src/run.ts';
import { note, NOW, TestVault } from './helpers.ts';

function runQueue(vault: TestVault, dryRun = false) {
  const lines: string[] = [];
  const { next } = run({ vaultDir: vault.dir, dryRun, log: (line) => lines.push(line), clock: () => NOW });
  return { next, output: lines.join('\n') };
}

function fillVault(vault: TestVault): void {
  vault.write('Filed/Ready.md', note('status: filed\n'));
  vault.write('Filed/Waits.md', note('status: filed\ndepends_on: ["[[Ready]]"]\n'));
  vault.write('Filed/Stuck.md', note('status: filed\ndepends_on: ["[[Gone]]"]\n'));
  vault.write('Filed/Gone.md', note('status: filed\ndropped: true\n'));
  vault.write('Filed/Editing.md', note('status: filed\n'), 5);
  vault.write('Active/Merged.md', note('status: merged\n'));
  vault.write('Completed/2026/12/Old.md', note('status: merged\n'));
}

test('files every note by its status and reports the next item', (t) => {
  const vault = new TestVault(t);
  fillVault(vault);
  assert.equal(runQueue(vault).next, 'Ready');
  const { 'Queue settings.md': _settings, ...files } = vault.snapshot();
  assert.deepEqual(files, {
    'Completed/2026/12/Old.md': note('status: merged\n'),
    'Completed/2027/01/Merged.md': note('status: merged\n'),
    'Filed/Editing.md': note('status: filed\n'),
    'Filed/Gone.md': note('status: filed\ndropped: true\n'),
    'For You/Stuck.md': note('status: blocked\ndepends_on: ["[[Gone]]"]\nblocked_reason: "dependency dropped: Gone"\n'),
    'Queued/Ready.md': note('status: queued\n'),
    'Queued/Waits.md': note('status: queued\ndepends_on: ["[[Ready]]"]\nwaiting: "Ready"\n'),
  });
});

test('a dry run changes nothing and picks the same item', (t) => {
  const vault = new TestVault(t);
  fillVault(vault);
  const before = vault.snapshot();
  const { next, output } = runQueue(vault, true);
  assert.equal(next, 'Ready');
  assert.match(output, /Would update Filed\/Ready\.md: set status to "queued", move to Queued/);
  assert.deepEqual(vault.snapshot(), before);
});

test('a paused queue changes nothing and picks nothing', (t) => {
  const vault = new TestVault(t);
  fillVault(vault);
  vault.write('Queue settings.md', '---\nqueue_paused: true\n---\n');
  const before = vault.snapshot();
  assert.equal(runQueue(vault).next, null);
  assert.deepEqual(vault.snapshot(), before);
});

test('a second run has nothing left to update', (t) => {
  const vault = new TestVault(t);
  fillVault(vault);
  runQueue(vault);
  assert.doesNotMatch(runQueue(vault).output, /Updated/);
});

test('unticking ready sends a queued item back to Filed, but leaves an active one alone', (t) => {
  const vault = new TestVault(t);
  const unticked = (properties: string) => note(properties).replace('ready: true', 'ready: false');
  vault.write('Queued/A.md', unticked('status: queued\nwaiting: B\n'));
  vault.write('Active/C.md', unticked('status: active\n'));
  assert.equal(runQueue(vault).next, 'C');
  assert.equal(vault.read('Filed/A.md'), unticked('status: filed\nwaiting:\n'));
  assert.equal(vault.read('Active/C.md'), unticked('status: active\n'));
});

test('setting a blocked item back to queued by hand puts it back in the queue', (t) => {
  const vault = new TestVault(t);
  vault.write('For You/A.md', note('status: queued\nblocked_reason: old\n'));
  assert.equal(runQueue(vault).next, 'A');
  assert.equal(vault.read('Queued/A.md'), note('status: queued\nblocked_reason:\n'));
});
