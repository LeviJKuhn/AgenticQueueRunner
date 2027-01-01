import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { TestContext } from 'node:test';
import type { Repo } from '../src/vault/repos.ts';

export const NOW = new Date(2027, 0, 5, 12, 0, 0);

/** A throwaway vault in the temp folder, deleted when the test ends. */
export class TestVault {
  readonly dir = mkdtempSync(path.join(tmpdir(), 'queue-test-'));

  constructor(t: TestContext) {
    t.after(() => rmSync(this.dir, { recursive: true, force: true }));
    for (const folder of ['Filed', 'Queued', 'Active', 'For You', 'Completed']) mkdirSync(path.join(this.dir, folder));
    this.write('Queue settings.md', '---\nqueue_paused: false\n---\n');
  }

  /** Writes a file that last changed `secondsAgo`. */
  write(file: string, text: string, secondsAgo = 60): string {
    const fullPath = path.join(this.dir, file);
    mkdirSync(path.dirname(fullPath), { recursive: true });
    writeFileSync(fullPath, text);
    const changed = new Date(NOW.getTime() - secondsAgo * 1000);
    utimesSync(fullPath, changed, changed);
    return text;
  }

  read(file: string): string {
    return readFileSync(path.join(this.dir, file), 'utf8');
  }

  /** Every file and its content. */
  snapshot(): Record<string, string> {
    const files = readdirSync(this.dir, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile());
    return Object.fromEntries(
      files
        .map((entry) => path.relative(this.dir, path.join(entry.parentPath, entry.name)).replaceAll(path.sep, '/'))
        .sort()
        .map((file) => [file, this.read(file)]),
    );
  }
}

export function note(properties = '', body = '# Title\n'): string {
  return `---\nready: true\npriority: 3 Normal\n${properties}---\n${body}`;
}

/** A throwaway npm project in git, on a branch that starts at origin/main. */
export class TestRepo {
  readonly #base: string;
  readonly dir: string;
  readonly stateDir: string;
  readonly repo: Repo;

  constructor(t: TestContext) {
    this.#base = mkdtempSync(path.join(tmpdir(), 'queue-repo-'));
    t.after(() => rmSync(this.#base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
    this.dir = path.join(this.#base, 'project');
    this.stateDir = path.join(this.#base, 'state');
    mkdirSync(this.dir);
    mkdirSync(this.stateDir);
    this.repo = { name: 'Project', folder: this.dir, mainBranch: 'main', commands: {} };
    this.#git('init', '-q', '-b', 'main');
    this.write('package.json', '{\n  "private": true\n}\n');
    this.write('package-lock.json', '{\n  "packages": {}\n}\n');
    this.commit('start');
    this.#git('update-ref', 'refs/remotes/origin/main', 'HEAD');
    this.#git('switch', '-q', '-c', 'claude/item');
  }

  write(file: string, text: string): void {
    const fullPath = path.join(this.dir, file);
    mkdirSync(path.dirname(fullPath), { recursive: true });
    writeFileSync(fullPath, text);
  }

  read(file: string): string {
    return readFileSync(path.join(this.dir, file), 'utf8');
  }

  /** Commits everything, even files .gitignore hides. */
  commit(message: string): void {
    this.#git('add', '-A', '-f');
    this.#git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-q', '--no-verify', '-m', message);
  }

  addWorktree(): string {
    const worktree = path.join(this.#base, 'worktree');
    this.#git('worktree', 'add', '-q', '--detach', worktree);
    return worktree;
  }

  /** A vault folder whose only repo note points here. */
  vault(): string {
    const vaultDir = path.join(this.#base, 'vault');
    mkdirSync(path.join(vaultDir, 'Repos'), { recursive: true });
    const folder = JSON.stringify(this.dir.replaceAll(path.sep, '/'));
    writeFileSync(path.join(vaultDir, 'Repos', 'Project.md'), `---\nfolder: ${folder}\nmain_branch: main\nsetup:\ntest: npm test\n---\n`);
    return vaultDir;
  }

  #git(...args: string[]): void {
    execFileSync('git', args, { cwd: this.dir, stdio: 'ignore' });
  }
}
