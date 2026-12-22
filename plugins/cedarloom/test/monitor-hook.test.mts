import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { brokenConfig } from '../../../packages/shared/test/broken-config.mts';
import { initRepo } from '../../../packages/shared/test/git-repo.mts';

const HOOK = fileURLToPath(new URL('../hooks/monitor.mts', import.meta.url));

test('monitor hook: a config that cannot be resolved records nothing and warns the user and the model', () => {
  const { state, env } = brokenConfig({});
  const input = { hook_event_name: 'SessionStart', session_id: 's1', cwd: process.cwd() };
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify(input), env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.match(out.systemMessage, /^cedarloom: the monitor hook could not load its config: .*git could not read origin's URL/);
  assert.equal(r.stderr, `${out.systemMessage}\n`);
  assert.doesNotMatch(out.hookSpecificOutput.additionalContext, /Mishap log/);
  assert.equal(existsSync(join(state, 'cedarloom', 'sessions.jsonl')), false);
});

test('monitor hook: with an empty config it records the session, in a state folder only the user can open, and prints no mishap line', () => {
  const home = mkdtempSync(join(tmpdir(), 'monitor-hook-'));
  initRepo(home)('remote', 'add', 'origin', 'https://github.com/acme/site.git');
  const input = { hook_event_name: 'SessionStart', session_id: 's1', cwd: home };
  const r = spawnSync(process.execPath, [HOOK], { cwd: home, input: JSON.stringify(input), env: { ...process.env, XDG_CONFIG_HOME: join(home, 'config'), XDG_STATE_HOME: home }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, '');
  assert.match(readFileSync(join(home, 'cedarloom', 'sessions.jsonl'), 'utf8'), /^\{"session":"s1","repo":"acme\/site","at":"\d{4}-\d\d-\d\dT[\d:.]+Z","inventory":"[0-9a-f]{12}"\}\n$/);
  assert.equal(statSync(join(home, 'cedarloom')).mode & 0o777, 0o700);
});

test('monitor hook: with monitor.mishaps on it still prints no duplicate mishap line and records the session', () => {
  const home = mkdtempSync(join(tmpdir(), 'monitor-hook-mishaps-'));
  initRepo(home)('remote', 'add', 'origin', 'https://github.com/acme/site.git');
  mkdirSync(join(home, 'config', 'cedarloom'), { recursive: true });
  writeFileSync(join(home, 'config', 'cedarloom', 'cedarloom.json'), JSON.stringify({ monitor: { mishaps: true } }));
  const input = { hook_event_name: 'SessionStart', session_id: 's2', cwd: home };
  const r = spawnSync(process.execPath, [HOOK], { cwd: home, input: JSON.stringify(input), env: { ...process.env, XDG_CONFIG_HOME: join(home, 'config'), XDG_STATE_HOME: home }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, '');
  assert.match(readFileSync(join(home, 'cedarloom', 'sessions.jsonl'), 'utf8'), /^\{"session":"s2","repo":"acme\/site","at":"\d{4}-\d\d-\d\dT[\d:.]+Z","inventory":"[0-9a-f]{12}"\}\n$/);
});
