import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { readProperties, setRunnerProperties } from '../../src/vault/frontmatter.ts';

const NOTE = `---
repo: "[[MyWebsite]]"
ready: true
priority: 3 Normal # my comment
depends_on:
  - "[[Other item]]"
created: "2026-12-26"
status: filed
stage:
waiting:
blocked_reason:
attempts: 0
---
# Title

status: this is text, not a property
---
Trailing spaces   
`;

describe('setRunnerProperties', () => {
  test('changes only the given lines', () => {
    assert.equal(
      setRunnerProperties(NOTE, { status: 'queued', waiting: 'A: "b" (blocked)', attempts: 1 }),
      NOTE.replace('status: filed', 'status: queued')
        .replace('waiting:\n', 'waiting: "A: \\"b\\" (blocked)"\n')
        .replace('attempts: 0', 'attempts: 1'),
    );
  });

  test('keeps Windows line endings and a byte order mark', () => {
    const windows = `\uFEFF${NOTE.replaceAll('\n', '\r\n')}`;
    assert.equal(setRunnerProperties(windows, { status: 'queued' }), windows.replace('status: filed', 'status: queued'));
  });

  test('returns the same text when nothing changes', () => {
    assert.equal(setRunnerProperties(NOTE, { status: 'filed', stage: null, pr: null }), NOTE);
  });

  test('adds a missing property and clears an existing one', () => {
    const added = setRunnerProperties(NOTE, { branch: 'claude/x' });
    assert.equal(added, NOTE.replace('attempts: 0\n', 'attempts: 0\nbranch: "claude/x"\n'));
    assert.equal(readProperties(setRunnerProperties(added, { branch: null }))['branch'], null);
  });

  test('replaces a value that runs over several lines', () => {
    const long = NOTE.replace('waiting:\n', 'waiting: >-\n  one\n  two\n');
    assert.equal(setRunnerProperties(long, { waiting: null }), NOTE);
  });

  test('any text survives being written and read back', () => {
    for (const value of ['a\nb', "it's: #1", '- x', 'true', 'null', '$& $1', '---', '']) {
      assert.equal(readProperties(setRunnerProperties(NOTE, { blocked_reason: value }))['blocked_reason'], value);
    }
  });

  test('refuses human-owned properties', () => {
    for (const key of ['ready', 'paused', 'dropped', 'priority', 'repo', 'depends_on', 'signed_off', 'changes_requested', 'created']) {
      assert.throws(() => setRunnerProperties(NOTE, { [key]: 'x' }), /may not write/);
    }
  });

  test('refuses when the change would affect something else', () => {
    assert.throws(() => setRunnerProperties('---\n{ready: true, status: filed}\n---\n', { status: 'queued' }));
  });
});

test('readProperties rejects notes it cannot understand', () => {
  for (const text of ['# No properties', 'text\n---\na: 1\n---\n', '---\na: 1\n', '---\na: 1\na: 2\n---\n', '---\n- a\n---\n']) {
    assert.throws(() => readProperties(text), Error, text);
  }
});
