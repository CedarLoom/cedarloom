import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { brokenConfig } from './broken-config.mjs';

const HOOK = fileURLToPath(new URL('../hooks/working-rules.mts', import.meta.url));
const ENV = process.env;
// A machine config that holds features, as XDG_CONFIG_HOME for the hook.
const config = (features) => {
  const home = mkdtempSync(join(tmpdir(), 'working-rules-config-'));
  mkdirSync(join(home, 'cedarloom'));
  writeFileSync(join(home, 'cedarloom', 'cedarloom.json'), JSON.stringify({ features }));
  return { XDG_CONFIG_HOME: home };
};
const SESSION = { hook_event_name: 'SessionStart', source: 'startup' };
const run = (input, { env = {} } = {}) => {
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify(input), env: { ...ENV, ...env }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout === '' ? null : JSON.parse(r.stdout).hookSpecificOutput;
};

test('working rules hook: adds the rules at session start by default and nothing when the feature rules is off', () => {
  const out = run(SESSION);
  assert.equal(out.hookEventName, 'SessionStart');
  assert.ok(out.additionalContext.trim());
  assert.equal(run(SESSION, { env: config({ rules: false }) }), null);
});

test('working rules hook: a missing rules file adds nothing, warns the user and the session starts', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'working-rules-')));
  mkdirSync(join(root, 'hooks'));
  copyFileSync(HOOK, join(root, 'hooks', 'working-rules.mts'));
  copyFileSync(new URL('../hooks/hook-config.mts', import.meta.url), join(root, 'hooks', 'hook-config.mts'));
  symlinkSync(fileURLToPath(new URL('../skills', import.meta.url)), join(root, 'skills'));
  const r = spawnSync(process.execPath, [join(root, 'hooks', 'working-rules.mts')], { input: JSON.stringify(SESSION), env: ENV, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const warning = `cedarloom: cannot read ${join(root, 'instructions', 'global.md')} (ENOENT), the working rules were not added`;
  assert.deepEqual(JSON.parse(r.stdout), { systemMessage: warning });
  assert.equal(r.stderr, `${warning}\n`);
});

test('working rules hook: a config that cannot be resolved adds no rules and warns the user and the model', () => {
  const { git, env } = brokenConfig({ rules: false });
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify(SESSION), env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const warning = `cedarloom: the working rules hook could not load its config: .: git could not read origin's URL: Command failed: ${git} -C . remote get-url origin`;
  assert.deepEqual(JSON.parse(r.stdout), { systemMessage: warning, hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: 'CedarLoom: the working rules hook could not load its config; the user sees the error.' } });
  assert.equal(r.stderr, `${warning}\n`);
});
