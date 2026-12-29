import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

// One state folder per test file: the watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'watcher-owner-settings-'));
process.env['XDG_STATE_HOME'] = join(root, 'state');
const watcher = join(root, 'state', 'cedarloom', 'watcher');
mkdirSync(watcher, { recursive: true });
const configDir = join(process.env['XDG_CONFIG_HOME']!, 'cedarloom');
mkdirSync(configDir, { recursive: true });
const config = (value: object) => writeFileSync(join(configDir, 'cedarloom.json'), JSON.stringify(value));
const { noteOwnerSettings } = await import('../src/owner-settings.mts');

test('watcher: a change of an owner setting, overrides.json or host.json is noted once, by name; other settings and no change are not', () => {
  const seen = join(root, 'seen.json');
  config({ stacks: false, models: { light: 'standard' } });
  assert.deepEqual(noteOwnerSettings(process.env, seen), []);
  config({ stacks: true, models: { light: 'standard' } });
  assert.deepEqual(noteOwnerSettings(process.env, seen), ['stacks']);
  assert.deepEqual(noteOwnerSettings(process.env, seen), []);
  config({ stacks: true, models: { light: 'fast' }, repos: { 'o/r.app': { stacks: true } } });
  assert.deepEqual(noteOwnerSettings(process.env, seen), ['repos.o/r.app.stacks']);
  writeFileSync(join(watcher, 'overrides.json'), '{"o/r#1":{"model":"opus"}}');
  assert.deepEqual(noteOwnerSettings(process.env, seen), ['overrides.json']);
  writeFileSync(join(watcher, 'host.json'), '{"maxWorkers":128}');
  assert.deepEqual(noteOwnerSettings(process.env, seen), ['host.json']);
});
