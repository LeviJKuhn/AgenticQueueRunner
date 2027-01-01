import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { addPackage, checkPackages, PackageRefused, readRecords, type PackageInfo, type PackageSource } from '../src/packages.ts';
import { NOW, TestRepo } from './helpers.ts';

const DAY = 24 * 60 * 60_000;
const daysAgo = (days: number): string => new Date(NOW.getTime() - days * DAY).toISOString();

/** Stands in for npm: writes the files it would write, and remembers whether anything was installed. */
class FakeSource implements PackageSource {
  installed = 0;
  info: PackageInfo | null = { weeklyDownloads: 1_000_000, published: { '1.0.0': daysAgo(100), '2.0.0': daysAgo(2) } };
  failure: Error | null = null;
  readonly #repo: TestRepo;
  constructor(repo: TestRepo) {
    this.#repo = repo;
  }

  async lookUp(): Promise<PackageInfo | null> {
    return this.info;
  }

  async resolve(_root: string, spec: string): Promise<void> {
    const name = spec.replace(/(.)@.*$/, '$1');
    const lock = JSON.parse(this.#repo.read('package-lock.json')) as { packages: Record<string, unknown> };
    lock.packages[`node_modules/${name}`] = { version: '1.0.0' };
    lock.packages[`node_modules/${name}/node_modules/@scope/helper`] = { version: '3.0.0' };
    this.#repo.write('package-lock.json', JSON.stringify(lock));
    this.#repo.write('package.json', JSON.stringify({ dependencies: { [name]: '^1.0.0' } }));
  }

  async install(): Promise<void> {
    if (this.failure) throw this.failure;
    this.installed += 1;
  }
}

function setup(...args: ConstructorParameters<typeof TestRepo>) {
  const repo = new TestRepo(...args);
  const source = new FakeSource(repo);
  const checkout = { root: repo.dir, repo: repo.repo };
  return {
    repo,
    source,
    add: (spec: string) => addPackage(checkout, repo.stateDir, spec, { dev: false, now: NOW, source }),
    check: () => checkPackages(checkout, repo.stateDir),
  };
}

test('an added package is recorded, and the gate accepts it, also after a commit', async (t) => {
  const { repo, source, add, check } = setup(t);
  const record = await add('good');
  assert.equal(source.installed, 1);
  assert.equal(record.package, 'good@1.0.0');
  assert.deepEqual(record.added, ['@scope/helper@3.0.0', 'good@1.0.0']);
  assert.deepEqual(readRecords(repo.stateDir), [record]);
  assert.equal(check(), null);
  repo.commit('add good');
  assert.equal(check(), null);
  await add('second');
  assert.equal(check(), null);
  assert.equal(readRecords(repo.stateDir)[1]!.before, record.after);
});

test('a refused package is not installed and changes nothing', async (t) => {
  const { repo, source, add } = setup(t);
  const before = [repo.read('package.json'), repo.read('package-lock.json')];
  const refused = async (spec: string, info: PackageInfo | null, message: RegExp) => {
    source.info = info;
    await assert.rejects(add(spec), (error) => error instanceof PackageRefused && message.test(error.message));
  };
  const popular = source.info!;
  await refused('missing', null, /no package with this name/);
  await refused('rare', { ...popular, weeklyDownloads: 9_999 }, /only 9999 downloads/);
  await refused('fresh@2.0.0', popular, /less than 7 days ago/);
  await refused('wrong@9.9.9', popular, /no version 9\.9\.9/);
  assert.equal(source.installed, 0);
  assert.deepEqual([repo.read('package.json'), repo.read('package-lock.json')], before);
  assert.deepEqual(readRecords(repo.stateDir), []);
});

test('only accepts a package name with an optional exact version', async (t) => {
  const { source, add } = setup(t);
  for (const spec of ['', '-g', '--global', '../folder', './x', 'C:/x', 'user/repo', 'github:user/repo', 'git+https://x.y/z', 'https://x.y/z.tgz', 'a@npm:b', 'a@latest', 'a@^1.0.0', 'a b', 'a@1.0.0 b']) {
    await assert.rejects(add(spec), /isn't a package name/, spec);
  }
  assert.equal(source.installed, 0);
  await add('@scope/name@1.0.0');
  assert.equal(source.installed, 1);
});

test('a failed install puts the package files back', async (t) => {
  const { repo, source, add, check } = setup(t);
  const before = [repo.read('package.json'), repo.read('package-lock.json')];
  source.failure = new Error('disk full');
  await assert.rejects(add('good'), /disk full/);
  assert.deepEqual([repo.read('package.json'), repo.read('package-lock.json')], before);
  assert.equal(check(), null);
  assert.equal(existsSync(path.join(repo.stateDir, 'packages.jsonl')), false);
});

test('does not approve an earlier hand-made change along with its own', async (t) => {
  const { repo, source, add, check } = setup(t);
  repo.write('package.json', '{"dependencies":{"sneaky":"1.0.0"}}');
  await assert.rejects(add('good'), /queue add didn't make/);
  assert.equal(source.installed, 0);
  assert.match(check() ?? '', /queue add didn't make/);
});

test('a change on top of a recorded add still fails', async (t) => {
  const { repo, add, check } = setup(t);
  await add('good');
  repo.write('package.json', `${repo.read('package.json')} `);
  assert.match(check() ?? '', /queue add didn't make/);
});
