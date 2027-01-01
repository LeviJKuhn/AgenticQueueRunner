import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';

export interface Config {
  vaultDir: string;
  stateDir: string;
}

export const DEFAULT_CONFIG_PATH = path.join(import.meta.dirname, '..', 'queue.config.json');

/** Reads and checks the config file. Throws with a message meant for the person running the queue. */
export function loadConfig(file: string = DEFAULT_CONFIG_PATH): Config {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new Error(`No config file at ${file}. Copy queue.config.example.json to queue.config.json and set both folders.`, { cause: error });
    }
    throw new Error(`Can't read ${file}: ${(error as Error).message}`, { cause: error });
  }
  const vaultDir = folderSetting(raw, 'vaultDir');
  const stateDir = folderSetting(raw, 'stateDir');

  // The vault is committed to a public repo, and the state folder holds raw logs.
  const fromVault = path.relative(vaultDir, stateDir);
  const outside = fromVault === '..' || fromVault.startsWith(`..${path.sep}`) || path.isAbsolute(fromVault);
  if (!outside) throw new Error('stateDir must be outside the vault, because the vault is public.');

  return { vaultDir, stateDir };
}

function folderSetting(raw: unknown, key: keyof Config): string {
  const value = (raw as Record<string, unknown> | null)?.[key];
  if (typeof value !== 'string' || !path.isAbsolute(value)) {
    throw new Error(`Config setting ${key} must be a full folder path.`);
  }
  if (!statSync(value, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error(`Config setting ${key} points to a folder that doesn't exist: ${value}`);
  }
  return path.resolve(value);
}
