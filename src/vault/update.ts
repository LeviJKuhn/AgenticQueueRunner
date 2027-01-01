import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setRunnerProperties, type RunnerChanges } from './frontmatter.ts';
import { isRecent, readNote, type ItemNote } from './load.ts';

export type UpdateResult = { done: true } | { done: false; reason: string };

/**
 * Writes runner-owned properties to a note, then moves it to `folder` (relative to the vault).
 *
 * The note is re-read right before writing. If a person changed it since it was loaded, or in
 * the last 30 seconds, it's left alone for the next run to decide again from what it says now.
 */
export function updateNote(vaultDir: string, note: ItemNote, changes: RunnerChanges, folder: string, now: Date): UpdateResult {
  const source = path.join(vaultDir, note.file);
  const target = path.join(vaultDir, folder, path.basename(note.file));
  const moving = source !== target;
  if (moving && existsSync(target)) return { done: false, reason: `${folder} already has a note with this name` };

  const current = readNote(source);
  if (isRecent(current.changedAt, now)) return { done: false, reason: 'edited in the last 30 seconds' };
  if (current.text !== note.text) return { done: false, reason: 'edited since it was read' };

  const text = setRunnerProperties(current.text, changes);
  if (text !== current.text) replaceFile(source, text);
  // If the runner stops between the two steps, the next run sees the new status and does the move.
  if (moving) {
    mkdirSync(path.dirname(target), { recursive: true });
    renameSync(source, target);
  }
  return { done: true };
}

/** Swaps in a finished copy, so a crash or power cut can't leave half a note behind. */
function replaceFile(file: string, text: string): void {
  const temporary = path.join(path.dirname(file), `.${path.basename(file)}.tmp`);
  try {
    writeFileSync(temporary, text);
    renameSync(temporary, file);
  } finally {
    rmSync(temporary, { force: true });
  }
}
