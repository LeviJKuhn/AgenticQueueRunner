import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { PRIORITIES, STATUSES, type Priority, type Status, type WorkItem } from '../queue/item.ts';
import { readProperties, type Properties } from './frontmatter.ts';

export const LIFECYCLE_FOLDERS = ['Filed', 'Queued', 'Active', 'For You', 'Completed'] as const;
const SETTINGS_NOTE = 'Queue settings.md';
const QUIET_MS = 30_000;

/** A work item together with the note it came from. */
export interface ItemNote extends WorkItem {
  /** Relative to the vault, with forward slashes. */
  file: string;
  /** The note's exact text when it was read. */
  text: string;
  properties: Properties;
}

/** A note that can't be used, and why. */
export interface Problem {
  file: string;
  message: string;
}

export interface Vault {
  items: ItemNote[];
  problems: Problem[];
  queuePaused: boolean;
}

export function loadVault(vaultDir: string, now: Date): Vault {
  const vault: Vault = { items: [], problems: [], queuePaused: readQueuePaused(vaultDir) };
  for (const folder of LIFECYCLE_FOLDERS) {
    // A missing folder means this isn't the vault, or it's in a bad state. Stop instead of seeing an empty queue.
    for (const entry of readdirSync(path.join(vaultDir, folder), { recursive: true, withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith('.md') || entry.name.startsWith('.')) continue;
      const fullPath = path.join(entry.parentPath, entry.name);
      const file = path.relative(vaultDir, fullPath).replaceAll(path.sep, '/');
      try {
        vault.items.push(readItem(fullPath, file, now));
      } catch (error) {
        vault.problems.push({ file, message: (error as Error).message });
      }
    }
  }
  return vault;
}

/** A missing or broken settings note is an error: guessing "not paused" could start work nobody wants. */
function readQueuePaused(vaultDir: string): boolean {
  try {
    const properties = readProperties(readNote(path.join(vaultDir, SETTINGS_NOTE)).text);
    if (!('queue_paused' in properties)) throw new Error('queue_paused is missing');
    return checkbox(properties, 'queue_paused');
  } catch (error) {
    throw new Error(`Can't tell whether the queue is paused. ${SETTINGS_NOTE}: ${(error as Error).message}`, { cause: error });
  }
}

/** Reads a note and when it last changed, refusing text that wouldn't survive being written back. */
export function readNote(fullPath: string): { text: string; changedAt: number } {
  const bytes = readFileSync(fullPath);
  // Checked after reading, so an edit made during the read counts as recent.
  const changedAt = statSync(fullPath).mtimeMs;
  return { text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes), changedAt };
}

export function isRecent(changedAt: number, now: Date): boolean {
  return Math.abs(now.getTime() - changedAt) < QUIET_MS;
}

function readItem(fullPath: string, file: string, now: Date): ItemNote {
  const { text, changedAt } = readNote(fullPath);
  const properties = readProperties(text);
  return {
    file,
    text,
    properties,
    name: path.basename(file, '.md'),
    status: oneOf(properties, 'status', STATUSES, 'filed') as Status,
    ready: checkbox(properties, 'ready'),
    dropped: checkbox(properties, 'dropped'),
    paused: checkbox(properties, 'paused'),
    priority: (PRIORITIES.indexOf(oneOf(properties, 'priority', PRIORITIES, '3 Normal')) + 1) as Priority,
    dependsOn: linkNames(properties['depends_on']),
    created: date(properties['created']),
    recentlyEdited: isRecent(changedAt, now),
  };
}

function checkbox(properties: Properties, key: string): boolean {
  const value = properties[key] ?? false;
  if (typeof value !== 'boolean') throw new Error(`${key} should be true or false`);
  return value;
}

function oneOf<const T extends string>(properties: Properties, key: string, allowed: readonly T[], fallback: T): T {
  const value = properties[key] ?? fallback;
  const match = allowed.find((option) => option === value);
  if (match === undefined) throw new Error(`${key} should be one of: ${allowed.join(', ')}`);
  return match;
}

function date(value: unknown): string | null {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : null;
}

/**
 * The note names in `depends_on`. Accepts a list or a single value, with or without brackets.
 * YAML reads an unquoted [[Name]] as a list inside a list, so lists are flattened.
 */
export function linkNames(value: unknown): string[] {
  if (value === null || value === undefined || value === '') return [];
  if (Array.isArray(value)) return value.flatMap(linkNames);
  const text = String(value);
  const links = [...text.matchAll(/\[\[([^\]]+)\]\]/g)].map((match) => match[1]!);
  // Drop the alias, the heading and the folder: items change folders, so only the name identifies them.
  return (links.length > 0 ? links : [text])
    .map((link) => path.posix.basename(link.split('|')[0]!.split('#')[0]!.trim(), '.md'))
    .filter((name) => name !== '');
}
