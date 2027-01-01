import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { TestContext } from 'node:test';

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
