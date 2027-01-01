import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { countTests, describeStep, runGate } from '../src/gate.ts';
import { findCheckout } from '../src/vault/repos.ts';
import { TestRepo } from './helpers.ts';

const PASS = 'node -e "process.exit(0)"';
const FAIL = 'node -e "console.log(\'went wrong\'); process.exit(1)"';

const gate = (repo: TestRepo, commands: Record<string, string>, timeoutMs?: number) =>
  runGate({ root: repo.dir, repo: { ...repo.repo, commands } }, repo.stateDir, timeoutMs === undefined ? {} : { timeoutMs });

test('runs the commands in order and is green when all pass', async (t) => {
  const result = await gate(new TestRepo(t), { test: PASS, lint: PASS, build: PASS, setup: PASS });
  assert.equal(result.ok, true);
  assert.deepEqual(result.steps.map((step) => step.step), ['packages', 'setup', 'build', 'lint', 'test']);
});

test('a failed build stops the gate, but failed lint still shows the tests', async (t) => {
  const repo = new TestRepo(t);
  const build = await gate(repo, { build: FAIL, test: PASS });
  assert.deepEqual(build.steps.map(({ step, ok }) => [step, ok]), [['packages', true], ['build', false]]);
  assert.match(build.steps[1]!.detail, /went wrong/);

  const lint = await gate(repo, { lint: FAIL, test: PASS });
  assert.equal(lint.ok, false);
  assert.deepEqual(lint.steps.map(({ step, ok }) => [step, ok]), [['packages', true], ['lint', false], ['test', true]]);
});

test('a command that hangs is stopped and fails', async (t) => {
  const result = await gate(new TestRepo(t), { test: 'node -e "setInterval(() => {}, 1000)"' }, 1000);
  assert.equal(result.ok, false);
  assert.match(result.steps.at(-1)!.detail, /Stopped: still running/);
});

test('refuses to run without a test command', async (t) => {
  await assert.rejects(gate(new TestRepo(t), { build: PASS }), /no test command/);
});

test('fails before setup if a package file changed without queue add', async (t) => {
  const changes: [string, string][] = [
    ['package.json', '{"dependencies":{"sneaky":"1.0.0"}}'],
    ['package-lock.json', '{"packages":{"node_modules/sneaky":{"version":"1.0.0"}}}'],
    ['.npmrc', 'registry=https://example.com/'],
    ['npm-shrinkwrap.json', '{}'],
  ];
  for (const [file, content] of changes) {
    const repo = new TestRepo(t);
    writeFileSync(path.join(repo.dir, '.gitignore'), '.npmrc\n');
    writeFileSync(path.join(repo.dir, file), content);
    for (const committed of [false, true]) {
      if (committed) repo.commit('change');
      const result = await gate(repo, { setup: PASS, test: PASS });
      assert.deepEqual(result.steps.map(({ step, ok }) => [step, ok]), [['packages', false]], `${file}, committed: ${committed}`);
    }
  }
});

test('other changes and Windows line endings are not package changes', async (t) => {
  const repo = new TestRepo(t);
  repo.write('src/new.ts', 'code');
  repo.write('package.json', repo.read('package.json').replaceAll('\n', '\r\n'));
  assert.equal((await gate(repo, { test: PASS })).ok, true);
});

test('counts tests in the formats it knows', () => {
  const cases: [string, [number, number, number] | null][] = [
    ['  ✓  1 tests\\a.spec.ts:1:1 › shows 3 passed\n\n  7 passed (5.1s)', [7, 0, 0]],
    ['  1 failed\n    tests\\a.spec.ts:1:1 › title\n  2 skipped\n  4 passed (3s)', [4, 1, 2]],
    [' Test Files  1 failed | 1 passed (2)\n      Tests  2 failed | 5 passed | 1 skipped (8)', [5, 2, 1]],
    ['Test Suites: 1 passed, 1 total\nTests:       1 failed, 5 passed, 6 total\nSnapshots:   9 passed, 9 total', [5, 1, 0]],
    ['========= 1 failed, 5 passed, 2 skipped in 0.12s =========', [5, 1, 2]],
    ['5 passed in 0.12s', [5, 0, 0]],
    ['ℹ tests 51\nℹ pass 50\nℹ fail 1\nℹ skipped 0', [50, 1, 0]],
    ['all good', null],
  ];
  for (const [output, expected] of cases) {
    const counts = countTests(output);
    assert.deepEqual(counts && [counts.passed, counts.failed, counts.skipped], expected, output);
  }
});

test('says so when there are no counts', () => {
  assert.match(describeStep({ step: 'test', ok: true, ms: 0, detail: '' }), /no counts/);
});

test('finds the repo note from a subfolder and from a worktree', (t) => {
  const repo = new TestRepo(t);
  const vaultDir = repo.vault();
  repo.write('src/a.ts', '');
  assert.equal(findCheckout(vaultDir, path.join(repo.dir, 'src')).repo.name, 'Project');
  const worktree = repo.addWorktree();
  const found = findCheckout(vaultDir, worktree);
  assert.equal(found.repo.name, 'Project');
  assert.equal(path.basename(found.root), path.basename(worktree));
  assert.deepEqual(found.repo.commands, { test: 'npm test' });
  assert.throws(() => findCheckout(vaultDir, new TestRepo(t).dir), /No note in Repos/);
  assert.throws(() => findCheckout(vaultDir, vaultDir), /not in a git repo/);
});
