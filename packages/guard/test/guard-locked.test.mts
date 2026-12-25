import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, writeFileSync } from 'node:fs';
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
// a missing one; session: the session's variables, which the hook gets as data. last: the folder of the newest run's config and state.
let last = '';
function locked(command: string, user: string, settings: string | null, session: Record<string, string> = {}): string | null {
  const home = last = config(user), file = join(home, 'guard.json'), data = join(home, 'environment');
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

test('locked guard: a rule the user config switches off stays on, whatever the locked settings are', () => {
  const user = '{"guard":{"rules":{"github-merge":{"enabled":false}}}}';
  for (const settings of ['{}', ON, OFF, null, '{"features":']) assert.match(locked(MERGE, user, settings) ?? '', /\[github-merge\]$/, String(settings));
});

test('locked guard: a rule the locked settings switch off is off whatever the user config says, and each other rule holds', () => {
  const settings = '{"guard":{"rules":{"github-merge":{"enabled":false}}}}', user = '{"guard":{"rules":{"github-merge":{"enabled":true},"github-release":{"enabled":false}}}}';
  assert.equal(locked(MERGE, user, settings), null);
  assert.match(locked(`${MERGE} && gh release create v1`, user, settings) ?? '', /\[github-release\]$/);
});

test('locked guard: locked settings with one mistake switch no rule off', () => {
  const off = '"github-merge":{"enabled":false}';
  for (const settings of [
    `{"guard":{"rules":{${off},"guard-files":{"enabled":false}}}}`,
    `{"guard":{"rules":{${off},"github-merg":{"enabled":false}}}}`,
    `{"guard":{"rules":{${off},"github-release":{"enabled":"no"}}}}`,
    `{"guard":{"rules":{${off}},"other":1}}`,
    `{"guard":{"rules":{${off}}},"features":{"guard":true,"rules":false}}`,
    `{"guard":{"rules":{${off}}},"mode":"here"}`,
    `[{"guard":{"rules":{${off}}}}]`,
  ]) assert.match(locked(MERGE, ON, settings) ?? '', /\[github-merge\]$/, settings);
});

test('locked guard: a user config may be stricter than the locked settings', () => {
  assert.match(locked(MERGE, ON, OFF) ?? '', /\[github-merge\]$/);
});

test('locked guard: the session\'s variables name the host of a call, but not the config', () => {
  const call = 'curl -X PUT https://git.example.com/api/v3/repos/o/r/pulls/1/merge';
  assert.equal(locked(call, ON, ON), null);
  assert.match(locked(call, ON, ON, { GH_HOST: 'git.example.com' }) ?? '', /\[github-merge\]$/);
  assert.match(locked(MERGE, ON, OFF, { XDG_CONFIG_HOME: config(OFF), HOME: tmpdir() }) ?? '', /\[github-merge\]$/);
  // Nor the label that shows the owner's consent.
  const bin = mkdtempSync(join(tmpdir(), 'guard-locked-gh-'));
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\necho \'{"labels":[{"name":"mine"}],"title":"x","body":"x"}\'\n', { mode: 0o755 });
  const close = 'gh issue close 5 -R o/r --reason "not planned"', own = '{"labels":{"removalOk":"mine"}}', PATH = `${bin}:${process.env['PATH']}`;
  assert.match(locked(close, ON, ON, { PATH, XDG_CONFIG_HOME: config(own) }) ?? '', /\[github-removal\]$/);
  assert.equal(locked(close, own, ON, { PATH }), null);
});

test('locked guard: it logs what it passes only where the user config switches the plugin\'s guard off', () => {
  const removals = '"autonomy":{"actions":{"removals":"allow"}}', log = (home: string) => join(home, 'cedarloom', 'watcher', 'watcher.log');
  const close = 'gh issue close 5 -R o/r --reason "not planned"';
  assert.equal(locked(close, `{${removals}}`, ON), null);
  assert.equal(existsSync(log(last)), false);
  assert.equal(locked(close, `{${removals},"features":{"guard":false}}`, ON), null);
  assert.match(readFileSync(log(last), 'utf8'), /gh issue close 5/);
});

// The folder of the lock has one place, so this run sees a /etc of its own, which only an administrator can mount.
test('locked guard: every load on a machine with the lock\'s folder follows its settings, not the user config\'s rules', { skip: process.platform !== 'linux' || (!process.env['CI'] && spawnSync('sudo', ['-n', 'unshare', '-m', 'true']).status !== 0) }, () => {
  const home = config('{"guard":{"rules":{"github-merge":{"enabled":false}}}}'), etc = join(home, 'etc');
  mkdirSync(join(etc, 'cedarloom'), { recursive: true });
  writeFileSync(join(etc, 'passwd'), 'root:x:0:0:root:/root:/bin/sh\n');
  writeFileSync(join(etc, 'cedarloom', 'guard.json'), '{"guard":{"rules":{"cedarloom-model":{"enabled":false}}}}');
  const list = fileURLToPath(new URL('../src/rules.mts', import.meta.url));
  const out = spawnSync('sudo', ['-n', 'unshare', '-m', 'sh', '-c', 'mount --bind "$0" /etc && exec "$@"', etc, 'env', `HOME=${home}`, `XDG_CONFIG_HOME=${home}`, `XDG_STATE_HOME=${home}`, process.execPath, list, 'list', '--json'], { cwd: home, encoding: 'utf8' });
  assert.equal(out.status, 0, out.stderr);
  const rules: { id: string; state: string; layer: string }[] = JSON.parse(out.stdout).rules;
  assert.deepEqual(rules.filter(({ state }) => state === 'off').map(({ id, layer }) => [id, layer]), [['cedarloom-model', 'lock']]);
});
