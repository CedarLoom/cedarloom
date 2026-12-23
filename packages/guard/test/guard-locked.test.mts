import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, openSync, closeSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const HOOK = fileURLToPath(new URL('../../../plugins/cedarloom/hooks/guard/guard.mts', import.meta.url));
const OFF = '{"features":{"guard":false}}', ON = '{"features":{"guard":true}}';
const MERGE = 'gh pr merge 1 --squash';

// A folder with a user config of text.
function config(text: string) {
  const home = mkdtempSync(join(tmpdir(), 'guard-locked-'));
  mkdirSync(join(home, 'cedarloom'));
  writeFileSync(join(home, 'cedarloom', 'cedarloom.json'), text);
  return home;
}
// The reason the locked hook refuses command for, null where it passes. user: the user config's text; settings: the locked file's, null for
// a missing one; session: the session's variables, which the hook gets as data.
function locked(command: string, user: string, settings: string | null, session: Record<string, string> = {}): string | null {
  const home = config(user), file = join(home, 'guard.json'), data = join(home, 'environment');
  if (settings !== null) writeFileSync(file, settings);
  writeFileSync(data, Object.entries({ PATH: process.env['PATH'], ...session }).map(([k, v]) => `${k}=${v}\0`).join(''));
  const fd = openSync(data, 'r');
  try {
    const out = spawnSync(process.execPath, [HOOK, '--locked', file, '--environment', '3'], { env: { XDG_CONFIG_HOME: home, XDG_STATE_HOME: home }, input: JSON.stringify({ cwd: home, tool_name: 'Bash', tool_input: { command } }), stdio: ['pipe', 'pipe', 'pipe', fd], encoding: 'utf8' });
    assert.equal(out.status, 0, out.stderr);
    return out.stdout ? JSON.parse(out.stdout).hookSpecificOutput.permissionDecisionReason : null;
  } finally { closeSync(fd); }
}

test('locked guard: a user config that switches the guard off counts only where the locked settings say so too', () => {
  for (const settings of ['{}', ON, null, '{"features":', '{"features":{"guard":false},"other":1}']) assert.match(locked(MERGE, OFF, settings) ?? '', /\[github-merge\]$/, String(settings));
  assert.equal(locked(MERGE, OFF, OFF), null);
});

test('locked guard: a user config may be stricter than the locked settings', () => {
  assert.match(locked(MERGE, ON, OFF) ?? '', /\[github-merge\]$/);
});

test('locked guard: the session\'s variables name the host of a call, but not the config', () => {
  const call = 'curl -X PUT https://git.example.com/api/v3/repos/o/r/pulls/1/merge';
  assert.equal(locked(call, ON, ON), null);
  assert.match(locked(call, ON, ON, { GH_HOST: 'git.example.com' }) ?? '', /\[github-merge\]$/);
  assert.match(locked(MERGE, ON, OFF, { XDG_CONFIG_HOME: config(OFF), HOME: tmpdir() }) ?? '', /\[github-merge\]$/);
});
