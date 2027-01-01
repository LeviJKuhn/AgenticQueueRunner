import { readdirSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { git } from '../process.ts';
import { readProperties } from './frontmatter.ts';
import { readNote } from './load.ts';

export const GATE_STEPS = ['setup', 'build', 'lint', 'test'] as const;
export type GateStep = (typeof GATE_STEPS)[number];

/** A project the queue can work on, from its note in `Repos`. */
export interface Repo {
  name: string;
  folder: string;
  mainBranch: string;
  /** Only the commands the note fills in. */
  commands: Partial<Record<GateStep, string>>;
}

export function loadRepo(vaultDir: string, name: string): Repo {
  const properties = readProperties(readNote(path.join(vaultDir, 'Repos', `${name}.md`)).text);
  const text = (key: string): string | undefined => {
    const value = properties[key] ?? undefined;
    if (value !== undefined && typeof value !== 'string') throw new Error(`Repos/${name}.md: ${key} should be text`);
    return value?.trim() || undefined;
  };
  const folder = text('folder');
  const mainBranch = text('main_branch');
  if (!folder || !mainBranch) throw new Error(`Repos/${name}.md: folder and main_branch must be filled in`);
  const commands: Repo['commands'] = {};
  for (const step of GATE_STEPS) {
    const command = text(step);
    if (command) commands[step] = command;
  }
  return { name, folder, mainBranch, commands };
}

/** Finds which repo a folder belongs to. A worktree counts as the repo it was made from. */
export function findCheckout(vaultDir: string, cwd: string): { root: string; repo: Repo } {
  let root: string;
  let shared: string;
  try {
    root = path.resolve(git(cwd, 'rev-parse', '--show-toplevel').trim());
    shared = path.dirname(git(cwd, 'rev-parse', '--path-format=absolute', '--git-common-dir').trim());
  } catch (error) {
    throw new Error('This folder is not in a git repo.', { cause: error });
  }
  const names = readdirSync(path.join(vaultDir, 'Repos')).filter((file) => file.endsWith('.md')).map((file) => path.basename(file, '.md'));
  const repo = names.map((name) => loadRepo(vaultDir, name)).find(({ folder }) => sameFolder(folder, shared));
  if (!repo) throw new Error('No note in Repos has this repo as its folder.');
  return { root, repo };
}

function sameFolder(a: string, b: string): boolean {
  const real = (folder: string): string => {
    try {
      return realpathSync.native(folder).toLowerCase();
    } catch {
      return path.resolve(folder).toLowerCase();
    }
  };
  return real(a) === real(b);
}
