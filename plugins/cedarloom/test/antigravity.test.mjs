import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ADAPTER = fileURLToPath(new URL('../hooks/antigravity.mts', import.meta.url));
const plugin = fileURLToPath(new URL('..', import.meta.url));

// The adapter's stdout for one Antigravity hook input, started in the plugin folder as Antigravity starts it.
const adapt = (script, input, env = process.env) => {
  const r = spawnSync(process.execPath, [ADAPTER, script], { cwd: plugin, input: JSON.stringify(input), env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout ? JSON.parse(r.stdout) : null;
};

test('antigravity adapter: the guard denies a camelCase run_command with a top-level decision', () => {
  const out = adapt('hooks/github-guard/github-guard.mts', { hookEventName: 'PreToolUse', toolCall: { name: 'run_command', args: { CommandLine: 'gh pr merge 12 --squash' } } });
  assert.equal(out.decision, 'deny');
  assert.match(out.reason, /refused a merge outside the merge path/);
  assert.equal(adapt('hooks/github-guard/github-guard.mts', { hookEventName: 'PreToolUse', toolCall: { name: 'run_command', args: { CommandLine: 'echo hi' } } }), null);
});

test('antigravity adapter: session context becomes an injected system message, read in the agent folder', () => {
  const home = mkdtempSync(join(tmpdir(), 'antigravity-config-'));
  mkdirSync(join(home, 'cedarloom'));
  writeFileSync(join(home, 'cedarloom', 'cedarloom.json'), JSON.stringify({ features: { monitor: true } }));
  const out = adapt('hooks/mishap-line.mts', { hookEventName: 'SessionStart', cwd: tmpdir() }, { ...process.env, XDG_CONFIG_HOME: home });
  assert.match(out.injectSteps[0].systemMessage.systemMessage, /^Mishap log \(CedarLoom\): record a failure/);
});
