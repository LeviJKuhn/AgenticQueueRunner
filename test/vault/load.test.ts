import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { linkNames, loadVault } from '../../src/vault/load.ts';
import { note, NOW, TestVault } from '../helpers.ts';

test('linkNames reads every way a link can be written', () => {
  const cases: [unknown, string[]][] = [
    [null, []],
    ['', []],
    [[], []],
    [['[[A]]', '[[B]]'], ['A', 'B']],
    ['[[A]], [[B]]', ['A', 'B']],
    [[[['A']]], ['A']],
    ['Plain name', ['Plain name']],
    ['[[Queued/A.md#Goal|shown text]]', ['A']],
  ];
  for (const [value, expected] of cases) assert.deepEqual(linkNames(value), expected);
});

test('reads an item, including in subfolders', (t) => {
  const vault = new TestVault(t);
  vault.write('Completed/2026/12/Done.md', note('status: merged\ndepends_on: ["[[A]]"]\ncreated: 2026-12-01\n'));
  const { items, problems } = loadVault(vault.dir, NOW);
  assert.deepEqual(problems, []);
  const { text: _text, properties: _properties, ...item } = items[0]!;
  assert.deepEqual(item, {
    file: 'Completed/2026/12/Done.md', name: 'Done', status: 'merged', ready: true, dropped: false, paused: false,
    priority: 3, dependsOn: ['A'], created: '2026-12-01', recentlyEdited: false,
  });
});

test('an item that makes no sense is reported, and the rest still load', (t) => {
  const vault = new TestVault(t);
  vault.write('Filed/Good.md', note());
  vault.write('Filed/Status.md', note('status: Queued\n'));
  vault.write('Filed/Checkbox.md', note('paused: "yes"\n'));
  vault.write('Filed/Empty.md', '');
  writeFileSync(path.join(vault.dir, 'Filed/Encoding.md'), Buffer.from([0x2d, 0xff]));
  const { items, problems } = loadVault(vault.dir, NOW);
  assert.deepEqual(items.map((item) => item.name), ['Good']);
  assert.equal(problems.length, 4);
});

test('stops when it cannot tell whether the queue is paused', (t) => {
  const vault = new TestVault(t);
  for (const text of ['', '---\nother: 1\n---\n', '---\nqueue_paused: maybe\n---\n']) {
    vault.write('Queue settings.md', text);
    assert.throws(() => loadVault(vault.dir, NOW), /Can't tell whether the queue is paused/);
  }
});
