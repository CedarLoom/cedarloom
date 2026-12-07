import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ADAPTER = fileURLToPath(new URL('../hooks/antigravity.mts', import.meta.url));
const plugin = fileURLToPath(new URL('..', import.meta.url));
// An empty machine config folder, so only the project's file applies.
const env = { ...process.env, XDG_CONFIG_HOME: mkdtempSync(join(tmpdir(), 'antigravity-config-')) };

// The adapter's exit code and parsed stdout for one Antigravity hook input, started in the plugin folder as Antigravity starts it.
const adapt = (script, input) => {
  const r = spawnSync(process.execPath, [ADAPTER, script], { cwd: plugin, input, env, encoding: 'utf8' });
  return { status: r.status, out: r.stdout ? JSON.parse(r.stdout) : null };
};
const shell = (command) => JSON.stringify({ hookEventName: 'PreToolUse', toolCall: { name: 'run_command', args: { CommandLine: command } } });

test('antigravity adapter: the guard denies a camelCase run_command with a top-level decision and passes others', () => {
  const { out } = adapt('hooks/github-guard/github-guard.mts', shell('gh pr merge 12 --squash'));
  assert.equal(out.decision, 'deny');
  assert.equal(typeof out.reason, 'string');
  assert.deepEqual(adapt('hooks/github-guard/github-guard.mts', shell('echo hi')), { status: 0, out: null });
});

test('antigravity adapter: runs the hook in the agent folder and injects its context as a system message', () => {
  const project = mkdtempSync(join(tmpdir(), 'antigravity-project-'));
  // The monitor is off by default; only this folder's committed file turns it on.
  writeFileSync(join(project, 'cedarloom.json'), JSON.stringify({ features: { monitor: true } }));
  const { out } = adapt('hooks/mishap-line.mts', JSON.stringify({ hookEventName: 'SessionStart', cwd: project }));
  assert.equal(typeof out.injectSteps[0].systemMessage.systemMessage, 'string');
});

test('antigravity adapter: at session start a missing agent folder or a failed hook still reaches the session', () => {
  const missing = JSON.stringify({ hookEventName: 'SessionStart', cwd: join(tmpdir(), 'no-such-folder-cedarloom'), workspacePaths: [join(tmpdir(), 'no-such-folder-cedarloom')] });
  const rules = adapt('hooks/working-rules.mjs', missing);
  assert.equal(rules.status, 0);
  assert.equal(typeof rules.out.injectSteps[0].systemMessage.systemMessage, 'string');
  const failed = adapt('hooks/no-such-hook.mjs', JSON.stringify({ hookEventName: 'SessionStart', cwd: tmpdir() }));
  assert.equal(failed.status, 0);
  assert.equal(typeof failed.out.injectSteps[0].systemMessage.systemMessage, 'string');
});

test('antigravity adapter: fails open on input or a folder it cannot use', () => {
  assert.deepEqual(adapt('hooks/github-guard/github-guard.mts', 'not json'), { status: 0, out: null });
  const gone = JSON.stringify({ hookEventName: 'PreToolUse', cwd: join(tmpdir(), 'no-such-folder-cedarloom'), toolCall: { name: 'run_command', args: { CommandLine: 'echo hi' } } });
  assert.deepEqual(adapt('hooks/github-guard/github-guard.mts', gone), { status: 0, out: null });
});
