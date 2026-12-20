import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../skills/workflow/scripts/wait-checks.mts', import.meta.url));

// Runs wait-checks.mts 7 -R o/r with a fake gh on PATH that prints checks as gh pr checks --json does, and its arguments to a file.
function wait(checks, env = {}) {
  const bin = mkdtempSync(join(tmpdir(), 'wait-checks-bin-'));
  writeFileSync(join(bin, 'checks.json'), JSON.stringify(checks));
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\necho "$*" > "${bin}/args"\ncat "${bin}/checks.json"\n`, { mode: 0o755 });
  // A wait that never ends stops at the timeout with status null.
  const r = spawnSync(process.execPath, [script, '7', '-R', 'o/r'], { encoding: 'utf8', timeout: 20_000, env: { ...process.env, ...env, PATH: `${bin}${delimiter}${process.env.PATH}` } });
  return { ...r, args: readFileSync(join(bin, 'args'), 'utf8') };
}

const check = (name, bucket, link, workflow = 'Checks', state = '') => ({ name, bucket, state, link, workflow });

test('wait checks: of a failed and a passed check, only the failed one prints, with its run id, and the call exits 1', () => {
  const { status, stdout, stderr, args } = wait([
    check('plugin-tests', 'fail', 'https://github.com/o/r/actions/runs/4916/job/1512'),
    check('cli', 'pass', 'https://github.com/o/r/actions/runs/4917/job/1513'),
  ]);
  assert.equal(status, 1, stderr);
  assert.equal(stdout, 'fail: Checks / plugin-tests, run 4916\n');
  assert.equal(args, 'pr checks 7 -R o/r --json name,bucket,state,link,workflow\n');
});

test('wait checks: all passed or skipped prints nothing and exits 0', () => {
  const { status, stdout, stderr } = wait([
    check('cli', 'pass', 'https://github.com/o/r/actions/runs/4917/job/1513'),
    check('CodeRabbit', 'skipping', 'https://coderabbit.ai', ''),
  ]);
  assert.equal(status, 0, stderr);
  assert.equal(stdout, '');
});

test('wait checks: a check that failed to start, which gh files as pending, ends the wait as failed', () => {
  const { status, stdout, stderr } = wait([
    check('plugin-tests', 'pending', 'https://github.com/o/r/actions/runs/4918/job/1514', 'Checks', 'STARTUP_FAILURE'),
    check('cli', 'pass', 'https://github.com/o/r/actions/runs/4917/job/1513'),
  ]);
  assert.equal(status, 1, stderr);
  assert.equal(stdout, 'fail: Checks / plugin-tests, run 4918\n');
});

test('wait checks: a refused user config warns and the wait goes on with the default providers', () => {
  const home = mkdtempSync(join(tmpdir(), 'wait-checks-home-'));
  mkdirSync(join(home, 'cedarloom'));
  writeFileSync(join(home, 'cedarloom', 'cedarloom.json'), '{');
  const { status, stdout, stderr } = wait([check('cli', 'fail', 'https://github.com/o/r/actions/runs/4917/job/1513')], { XDG_CONFIG_HOME: home });
  assert.equal(status, 1, stderr);
  assert.equal(stdout, 'fail: Checks / cli, run 4917\n');
  assert.match(stderr, /^warning: user config refused, the default providers apply: .*cedarloom\.json: not valid JSON/);
});
