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

test('working rules hook: a config that cannot be resolved still adds the rules and warns the user and the model', () => {
  const { env } = brokenConfig({ rules: false });
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify(SESSION), env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.match(out.systemMessage, /^cedarloom: the working rules hook could not load its config: .*git could not read origin's URL/);
  assert.equal(r.stderr, `${out.systemMessage}\n`);
  assert.ok(out.hookSpecificOutput.additionalContext.startsWith('# Working rules\n'));
  assert.match(out.hookSpecificOutput.additionalContext, /working rules hook could not load its config/);
});

// A machine config whose rules.extra names a file in its folder, with text when given.
const organization = (text) => {
  const home = mkdtempSync(join(tmpdir(), 'working-rules-org-'));
  mkdirSync(join(home, 'cedarloom'));
  const file = join(home, 'org.md');
  if (text !== undefined) writeFileSync(file, text);
  writeFileSync(join(home, 'cedarloom', 'cedarloom.json'), JSON.stringify({ rules: { extra: file } }));
  return { file, env: { XDG_CONFIG_HOME: home } };
};

test('working rules hook: the organization rules file follows the working rules', () => {
  const { env } = organization('Org rule: send inference through gateway.example only.\n');
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify(SESSION), env: { ...ENV, ...env }, encoding: 'utf8' });
  const out = JSON.parse(r.stdout);
  assert.equal(out.continue, undefined);
  assert.ok(out.hookSpecificOutput.additionalContext.startsWith('# Working rules\n'));
  assert.ok(out.hookSpecificOutput.additionalContext.endsWith('\nOrg rule: send inference through gateway.example only.\n'));
});

test('working rules hook: an organization rules file that is missing or too long asks to stop, warns the user and tells the model', () => {
  for (const [text, reason] of [[undefined, 'cannot be read: ENOENT'], ['x'.repeat(9_000), 'has 9000 characters']]) {
    const { file, env } = organization(text);
    const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify(SESSION), env: { ...ENV, ...env }, encoding: 'utf8' });
    const out = JSON.parse(r.stdout);
    assert.equal(out.continue, false);
    assert.ok(out.stopReason.startsWith(`cedarloom: the organization rules file (rules.extra) was not added: ${file}: ${reason}`), out.stopReason);
    assert.equal(out.systemMessage, out.stopReason);
    assert.ok(out.hookSpecificOutput.additionalContext.startsWith('# Working rules\n'));
    assert.ok(!out.hookSpecificOutput.additionalContext.includes('xxxx'));
    assert.match(out.hookSpecificOutput.additionalContext, /\nCedarLoom: this machine's organization rules file could not be added .*Do no work in this session/);
  }
});
