import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { git, runNpm } from './process.ts';
import type { Repo } from './vault/repos.ts';

/** Files that decide which packages get installed, and where from. */
const PACKAGE_FILES = ['package.json', 'package-lock.json', 'npm-shrinkwrap.json', '.npmrc'];
const MIN_AGE_DAYS = 7;
const MIN_WEEKLY_DOWNLOADS = 10_000;
const REGISTRY = 'https://registry.npmjs.org/';
const INSTALL_TIMEOUT_MS = 10 * 60_000;
const DAY_MS = 24 * 60 * 60_000;

/** One successful `queue add`, kept in the state folder. */
export interface PackageRecord {
  at: string;
  repo: string;
  branch: string;
  /** What was asked for, as name@version. */
  package: string;
  dev: boolean;
  /** Everything that came with it, as name@version, itself included. */
  added: string[];
  /** Fingerprints of the package files on either side of the change. */
  before: string;
  after: string;
}

/** The package isn't allowed. Retrying won't help; a person has to decide. */
export class PackageRefused extends Error {}

export interface PackageInfo {
  /** When each version was published. */
  published: Record<string, string>;
  weeklyDownloads: number;
}

/** The parts of `queue add` that use the network, so tests can replace them. */
export interface PackageSource {
  /** Null if there's no such package. */
  lookUp(name: string): Promise<PackageInfo | null>;
  /** Changes package.json and the lockfile only. */
  resolve(root: string, spec: string, dev: boolean): Promise<void>;
  /** Installs exactly what the lockfile says. */
  install(root: string): Promise<void>;
}

export interface Checkout {
  root: string;
  repo: Repo;
}

// Only a plain package name with an optional exact version: no tags, ranges, URLs, folders or aliases.
const SPEC = /^((?:@[a-z0-9~-][a-z0-9._~-]*\/)?[a-z0-9~-][a-z0-9._~-]*)(?:@(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?))?$/;

export async function addPackage(
  { root, repo }: Checkout,
  stateDir: string,
  spec: string,
  { dev, now = new Date(), source = npmSource }: { dev: boolean; now?: Date; source?: PackageSource },
): Promise<PackageRecord> {
  const [, name, version] = SPEC.exec(spec) ?? [];
  if (!name || name.startsWith('-')) throw new Error(`"${spec}" isn't a package name, optionally followed by @ and an exact version.`);
  const manifest = path.join(root, 'package.json');
  const lockfile = path.join(root, 'package-lock.json');
  if (!existsSync(manifest) || !existsSync(lockfile)) throw new Error('queue add needs a package.json and a package-lock.json.');

  // Otherwise this add would approve someone else's change along with its own.
  const problem = checkPackages({ root, repo }, stateDir);
  if (problem) throw new Error(problem);

  const info = await source.lookUp(name);
  if (!info) throw new PackageRefused(`${name}: npm has no package with this name`);
  if (info.weeklyDownloads < MIN_WEEKLY_DOWNLOADS) {
    throw new PackageRefused(`${name}: only ${info.weeklyDownloads} downloads last week, and the minimum is ${MIN_WEEKLY_DOWNLOADS}`);
  }
  if (version) {
    const published = info.published[version];
    if (!published) throw new PackageRefused(`${name}: there is no version ${version}`);
    if (now.getTime() - Date.parse(published) < MIN_AGE_DAYS * DAY_MS) {
      throw new PackageRefused(`${name}@${version}: published less than ${MIN_AGE_DAYS} days ago`);
    }
  }

  const original = { manifest: readFileSync(manifest), lockfile: readFileSync(lockfile) };
  const before = fingerprint(root);
  try {
    await source.resolve(root, spec, dev);
    const added = newPackages(original.lockfile.toString('utf8'), readFileSync(lockfile, 'utf8'));
    await source.install(root);
    const record: PackageRecord = {
      at: now.toISOString(),
      repo: repo.name,
      branch: git(root, 'rev-parse', '--abbrev-ref', 'HEAD').trim(),
      package: `${name}@${installedVersion(lockfile, name)}`,
      dev,
      added,
      before,
      after: fingerprint(root),
    };
    appendFileSync(recordFile(stateDir), `${JSON.stringify(record)}\n`);
    return record;
  } catch (error) {
    writeFileSync(manifest, original.manifest);
    writeFileSync(lockfile, original.lockfile);
    throw error;
  }
}

/**
 * Says what's wrong if the package files have a change `queue add` didn't make, or returns null.
 *
 * The files must match the main branch, or the result of a recorded add. Every add starts
 * from files that pass this check, so a recorded result contains only approved changes.
 */
export function checkPackages({ root, repo }: Checkout, stateDir: string): string | null {
  const current = fingerprint(root);
  if (current === baseFingerprint(root, repo.mainBranch)) return null;
  if (readRecords(stateDir).some((record) => record.repo === repo.name && record.after === current)) return null;
  return `The package files (${PACKAGE_FILES.join(', ')}) have a change that queue add didn't make. Undo it, and use queue add for new packages.`;
}

export function readRecords(stateDir: string): PackageRecord[] {
  const file = recordFile(stateDir);
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8').split('\n').filter((line) => line !== '').map((line) => JSON.parse(line) as PackageRecord);
}

function recordFile(stateDir: string): string {
  return path.join(stateDir, 'packages.jsonl');
}

function isPackageFile(file: string): boolean {
  return PACKAGE_FILES.includes(path.posix.basename(file).toLowerCase()) && !file.split('/').includes('node_modules');
}

/** Identifies the package files in a folder, wherever they are in the repo. */
function fingerprint(root: string): string {
  // The top-level ones are looked up by name too, in case one is hidden by .gitignore.
  const listed = git(root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard').split('\0');
  const files = new Set([...listed.filter(isPackageFile), ...PACKAGE_FILES].filter((file) => existsSync(path.join(root, file))));
  return hash([...files].map((file) => [file, readFileSync(path.join(root, file), 'utf8')]));
}

/** The same, for the commit where this branch left the main branch. */
function baseFingerprint(root: string, mainBranch: string): string {
  const base = git(root, 'merge-base', 'HEAD', `origin/${mainBranch}`).trim();
  const files = git(root, 'ls-tree', '-r', '-z', '--name-only', '--full-tree', base).split('\0').filter(isPackageFile);
  return hash(files.map((file) => [file, git(root, 'show', `${base}:${file}`)]));
}

function hash(files: [name: string, content: string][]): string {
  // Git may check files out with Windows line endings, which isn't a change.
  const normalized = files.map(([name, content]) => [name, content.replaceAll('\r\n', '\n')]).sort(([a], [b]) => (a! < b! ? -1 : 1));
  return createHash('sha256').update(JSON.stringify(normalized)).digest('hex');
}

type LockPackages = Record<string, { version?: string }>;

function lockPackages(lockfile: string): LockPackages {
  return (JSON.parse(lockfile) as { packages?: LockPackages }).packages ?? {};
}

function newPackages(before: string, after: string): string[] {
  const list = (lockfile: string): string[] =>
    Object.entries(lockPackages(lockfile))
      .filter(([location]) => location.includes('node_modules/'))
      .map(([location, { version }]) => `${location.slice(location.lastIndexOf('node_modules/') + 'node_modules/'.length)}@${version}`);
  const existing = new Set(list(before));
  return [...new Set(list(after))].filter((entry) => !existing.has(entry)).sort();
}

function installedVersion(lockfile: string, name: string): string {
  const version = lockPackages(readFileSync(lockfile, 'utf8'))[`node_modules/${name}`]?.version;
  if (!version) throw new Error(`npm finished, but ${name} isn't in the lockfile.`);
  return version;
}

const INSTALL_ARGS = [
  'install',
  '--ignore-scripts',
  '--no-audit',
  '--no-fund',
  `--registry=${REGISTRY}`,
  // Also applies to the packages this one brings in.
  `--min-release-age=${MIN_AGE_DAYS}`,
  '--allow-git=none',
  '--allow-remote=none',
  '--allow-file=none',
  '--allow-directory=none',
];

const npmSource: PackageSource = {
  async lookUp(name) {
    const metadata = await fetchJson(`${REGISTRY}${name.replace('/', '%2f')}`);
    if (!metadata) return null;
    const { time } = metadata as { time: Record<string, string> };
    const downloads = (await fetchJson(`https://api.npmjs.org/downloads/point/last-week/${name}`)) as { downloads: number } | null;
    return { published: time, weeklyDownloads: downloads?.downloads ?? 0 };
  },
  async resolve(root, spec, dev) {
    await npmInstall(root, [...INSTALL_ARGS, '--package-lock-only', dev ? '--save-dev' : '--save-prod', '--', spec]);
  },
  async install(root) {
    await npmInstall(root, INSTALL_ARGS);
  },
};

async function npmInstall(root: string, args: string[]): Promise<void> {
  const result = await runNpm(args, { cwd: root, timeoutMs: INSTALL_TIMEOUT_MS });
  if (result.exitCode === 0) return;
  // npm's code for "no version is allowed", including one that's too new further down the tree.
  if (/\bcode (ETARGET|EALLOW\w+)\b/.test(result.output)) {
    const detail = /^npm error (?:notarget )?(?!code)(.+)$/m.exec(result.output)?.[1] ?? 'no allowed version';
    throw new PackageRefused(detail);
  }
  throw new Error(result.timedOut ? 'npm took too long and was stopped.' : `npm failed:\n${result.output.trim().split('\n').slice(-15).join('\n')}`);
}

/** Null for "not found". Any other failure is an error, not a refusal. */
async function fetchJson(url: string): Promise<unknown> {
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`npm's registry answered with ${response.status}. Try again later.`);
  return response.json();
}
