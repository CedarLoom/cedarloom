import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const HOOK = fileURLToPath(new URL('../hooks/working-rules.mjs', import.meta.url));
const ENV = Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== 'CLAUDE_PLUGIN_OPTION_RULES'));
const SESSION = { hook_event_name: 'SessionStart', source: 'startup' };
const run = (input, { env = {} } = {}) => {
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify(input), env: { ...ENV, ...env }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout === '' ? null : JSON.parse(r.stdout).hookSpecificOutput;
};

test('working rules hook: adds the rules at session start by default and nothing when the option rules is false', () => {
  const out = run(SESSION);
  assert.equal(out.hookEventName, 'SessionStart');
  assert.match(out.additionalContext, /^# Working rules\n/);
  assert.equal(run(SESSION, { env: { CLAUDE_PLUGIN_OPTION_RULES: 'false' } }), null);
});

test('working rules hook: a missing rules file adds nothing, warns the user and the session starts', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'working-rules-')));
  mkdirSync(join(root, 'hooks'));
  copyFileSync(HOOK, join(root, 'hooks', 'working-rules.mjs'));
  const r = spawnSync(process.execPath, [join(root, 'hooks', 'working-rules.mjs')], { input: JSON.stringify(SESSION), env: ENV, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const warning = `cl-skills: cannot read ${join(root, 'rules', 'global.md')} (ENOENT), the working rules were not added`;
  assert.deepEqual(JSON.parse(r.stdout), { systemMessage: warning });
  assert.equal(r.stderr, `${warning}\n`);
});

test('working rules hook: a general-purpose subagent gets the rules under SubagentStart', () => {
  const out = run({ hook_event_name: 'SubagentStart', agent_id: 'agent-1', agent_type: 'general-purpose' });
  assert.equal(out.hookEventName, 'SubagentStart');
  assert.match(out.additionalContext, /^# Working rules\n/);
});

test('working rules hook: an Explore subagent gets nothing', () => {
  assert.equal(run({ hook_event_name: 'SubagentStart', agent_id: 'agent-2', agent_type: 'Explore' }), null);
});

// Claude Code replaces hook context over 10,000 characters with a short preview, so longer rules would silently not arrive.
test('working rules hook: the rules fit the 10,000 character cap on hook context', () => {
  assert.ok(run(SESSION).additionalContext.length <= 10_000);
});
