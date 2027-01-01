import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { loadConfig } from '../src/config.ts';

test('loadConfig', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'queue-config-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const vaultDir = path.join(dir, 'vault');
  const stateDir = path.join(dir, 'state');
  mkdirSync(path.join(vaultDir, 'inside'), { recursive: true });
  mkdirSync(stateDir);
  const load = (config: unknown) => {
    const file = path.join(dir, 'config.json');
    writeFileSync(file, JSON.stringify(config));
    return loadConfig(file);
  };

  assert.deepEqual(load({ vaultDir, stateDir }), { vaultDir, stateDir });
  assert.throws(() => loadConfig(path.join(dir, 'missing.json')), /No config file/);
  assert.throws(() => load({ vaultDir }), /stateDir must be a full folder path/);
  assert.throws(() => load({ vaultDir: 'vault', stateDir }), /vaultDir must be a full folder path/);
  assert.throws(() => load({ vaultDir, stateDir: path.join(dir, 'nope') }), /doesn't exist/);
  assert.throws(() => load({ vaultDir, stateDir: vaultDir }), /outside the vault/);
  assert.throws(() => load({ vaultDir, stateDir: path.join(vaultDir, 'inside') }), /outside the vault/);
});
