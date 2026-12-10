import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { brokenConfig } from './broken-config.mjs';

const HOOK = fileURLToPath(new URL('../hooks/monitor.mts', import.meta.url));

test('monitor hook: a config that cannot be resolved records nothing and warns the user and the model', () => {
  const { state, env } = brokenConfig({ monitor: true });
  const input = { hook_event_name: 'SessionStart', session_id: 's1', cwd: process.cwd() };
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify(input), env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.match(out.systemMessage, /^cedarloom: the monitor hook could not load its config: .*git could not read origin's URL/);
  assert.equal(r.stderr, `${out.systemMessage}\n`);
  assert.doesNotMatch(out.hookSpecificOutput.additionalContext, /Mishap log/);
  assert.equal(existsSync(join(state, 'cedarloom', 'sessions.jsonl')), false);
});
