import { isDeepStrictEqual } from 'node:util';
import { parse } from 'yaml';
import type { Status } from '../queue/item.ts';

/** The only properties the runner may write. Everything else in a note belongs to the human. */
export const RUNNER_PROPERTIES = ['status', 'stage', 'waiting', 'blocked_reason', 'attempts', 'branch', 'pr'] as const;
export type RunnerProperty = (typeof RUNNER_PROPERTIES)[number];

export interface RunnerChanges {
  status?: Status;
  stage?: string | null;
  waiting?: string | null;
  blocked_reason?: string | null;
  attempts?: number;
  branch?: string | null;
  pr?: string | null;
}

export type Properties = Record<string, unknown>;

// An optional byte order mark, then the lines between the two `---` lines.
const FRONTMATTER = /^(\uFEFF?---[ \t]*\r?\n)([\s\S]*?)(^---[ \t]*(?:\r?\n|$))/m;

function split(text: string): { open: string; yaml: string; rest: string } {
  const match = FRONTMATTER.exec(text);
  if (!match || match.index !== 0) throw new Error('the note has no properties');
  const [, open = '', yaml = ''] = match;
  return { open, yaml, rest: text.slice(open.length + yaml.length) };
}

export function readProperties(text: string): Properties {
  let properties: unknown;
  try {
    properties = parse(split(text).yaml) ?? {};
  } catch (error) {
    // YAML errors quote the lines around the problem; the first line is enough.
    throw new Error((error as Error).message.split('\n')[0], { cause: error });
  }
  if (typeof properties !== 'object' || Array.isArray(properties)) throw new Error("the note's properties aren't a list of names and values");
  return properties as Properties;
}

/**
 * Returns the note with the given runner-owned properties changed.
 * It replaces only those lines instead of rewriting the YAML, so the human's
 * properties and the note's text stay exactly as they were.
 */
export function setRunnerProperties(text: string, changes: RunnerChanges): string {
  const before = readProperties(text);
  const expected: Properties = { ...before };
  const { open, yaml, rest } = split(text);
  const newline = open.endsWith('\r\n') ? '\r\n' : '\n';
  let lines = yaml;

  for (const [key, value] of Object.entries(changes)) {
    if (!(RUNNER_PROPERTIES as readonly string[]).includes(key)) throw new Error(`the runner may not write "${key}"`);
    if (value === undefined || isDeepStrictEqual(before[key] ?? null, value)) continue;
    expected[key] = value;
    const line = value === null ? `${key}:${newline}` : `${key}: ${formatValue(value)}${newline}`;
    // The property's line, plus any indented lines that continue its value.
    const existing = new RegExp(`^${key}[ \\t]*:.*\\r?\\n(?:[ \\t]+\\S.*\\r?\\n)*`, 'm');
    lines = existing.test(lines) ? lines.replace(existing, () => line) : lines + line;
  }

  const result = open + lines + rest;
  // Unusual YAML could defeat the line replacement, so check the outcome instead of trusting it.
  if (!isDeepStrictEqual(readProperties(result), expected)) {
    throw new Error("the runner's properties can't be changed without affecting others");
  }
  return result;
}

function formatValue(value: string | number): string {
  if (typeof value === 'number') return String(value);
  // A JSON string is also a valid YAML string, and is safe whatever it contains.
  return /^[a-z_]+$/.test(value) && typeof parse(value) === 'string' ? value : JSON.stringify(value);
}
