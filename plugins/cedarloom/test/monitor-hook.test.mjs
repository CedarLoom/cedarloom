import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { brokenConfig } from './broken-config.mjs';

const HOOK = fileURLToPath(new URL('../hooks/monitor.mts', import.meta.url));

test('monitor hook: a config that cannot be resolved records nothing and warns the user and the model', () => {
  const { git, env } = brokenConfig({ monitor: false });
  const input = { hook_event_name: 'SessionStart', session_id: 's1', cwd: process.cwd() };
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify(input), env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const warning = `cedarloom: the monitor hook could not load its config: .: git could not read origin's URL: Command failed: ${git} -C . remote get-url origin`;
  assert.deepEqual(JSON.parse(r.stdout), { systemMessage: warning, hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: 'CedarLoom: the monitor hook could not load its config; the user sees the error.' } });
  assert.equal(r.stderr, `${warning}\n`);
});
