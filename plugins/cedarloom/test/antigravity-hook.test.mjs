import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ADAPTER = fileURLToPath(new URL('../hooks/antigravity.mts', import.meta.url));

// The adapter's answer to an Antigravity hook input for one plugin script, with the machine config given.
function answer(script, input, machine = {}) {
  const config = mkdtempSync(join(tmpdir(), 'agy-config-'));
  mkdirSync(join(config, 'cedarloom'));
  writeFileSync(join(config, 'cedarloom', 'cedarloom.json'), JSON.stringify(machine));
  const cwd = mkdtempSync(join(tmpdir(), 'agy-project-'));
  const run = spawnSync(process.execPath, [ADAPTER, script], { input: JSON.stringify({ cwd, ...input }), encoding: 'utf8', env: { ...process.env, XDG_CONFIG_HOME: config, CLAUDE_PLUGIN_DATA: join(config, 'data') } });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout);
}
const command = (CommandLine) => ({ hookEventName: 'PreToolUse', toolCall: { id: 't1', name: 'run_command', args: { CommandLine } } });

test('antigravity adapter: a guard refusal becomes a deny with its reason, and a call it passes is allowed, since Antigravity refuses an answer without a decision', () => {
  assert.deepEqual(answer('hooks/github-guard/github-guard.mts', command('gh pr merge 1')), { decision: 'deny', reason: 'CedarLoom GitHub guard refused a merge outside the merge path: `gh pr merge 1`. The owner does this on GitHub.' });
  assert.deepEqual(answer('hooks/github-guard/github-guard.mts', command('echo hi')), { decision: 'allow' });
});

test('antigravity adapter: the working rules arrive as an injected system message, and nothing while the feature is off', () => {
  const [step] = answer('hooks/working-rules.mjs', { hookEventName: 'SessionStart' }).injectSteps;
  assert.match(step.systemMessage.systemMessage, /^# Working rules\n/);
  assert.deepEqual(answer('hooks/working-rules.mjs', { hookEventName: 'SessionStart' }, { features: { rules: false } }), {});
});

test('antigravity adapter: the question tool is refused while the mode is away and allowed while here', () => {
  const ask = { hookEventName: 'PreToolUse', toolCall: { id: 't2', name: 'ask_question', args: { questions: [] } } };
  assert.match(answer('hooks/ask/ask.mjs', ask, { mode: 'away' }).reason, /^Away until \/cedarloom:away off/);
  assert.deepEqual(answer('hooks/ask/ask.mjs', ask), { decision: 'allow' });
});
