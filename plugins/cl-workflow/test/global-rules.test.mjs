import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const HOOK = fileURLToPath(new URL('../hooks/global-rules.mjs', import.meta.url));
const ENV = Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== 'CLAUDE_PLUGIN_OPTION_RULES'));
const run = (hook, env = {}) => {
  const r = spawnSync(process.execPath, [hook], { input: JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup' }), env: { ...ENV, ...env }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout === '' ? null : JSON.parse(r.stdout).hookSpecificOutput;
};

test('global rules hook: adds the rules by default and nothing when the option rules is false', () => {
  const out = run(HOOK);
  assert.equal(out.hookEventName, 'SessionStart');
  assert.match(out.additionalContext, /^# Global rules\n/);
  assert.equal(run(HOOK, { CLAUDE_PLUGIN_OPTION_RULES: 'false' }), null);
});

test('global rules hook: a missing rules file adds nothing and the session starts', () => {
  const root = mkdtempSync(join(tmpdir(), 'global-rules-'));
  mkdirSync(join(root, 'hooks'));
  copyFileSync(HOOK, join(root, 'hooks', 'global-rules.mjs'));
  assert.equal(run(join(root, 'hooks', 'global-rules.mjs')), null);
});
