import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { Check } from '@cedarloom/contracts/tracker';
import { succeeded } from '../skills/workflow/scripts/wait-checks.mts';

const script = fileURLToPath(new URL('../skills/workflow/scripts/wait-checks.mts', import.meta.url));

// Runs wait-checks.mts 7 -R o/r with a fake gh on PATH that prints checks as gh pr checks --json does and its arguments to a file, and else
// answers for a base branch main without rules.
function wait(checks: ReturnType<typeof check>[]) {
  const bin = mkdtempSync(join(tmpdir(), 'wait-checks-bin-'));
  writeFileSync(join(bin, 'checks.json'), JSON.stringify(checks));
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\ncase "$*" in\n"pr checks"*) echo "$*" > "${bin}/args"; cat "${bin}/checks.json";;\n"pr view"*) echo '{"baseRefName":"main","labels":[]}';;\nesac\n`, { mode: 0o755 });
  // A wait that never ends stops at the timeout with status null.
  const r = spawnSync(process.execPath, [script, '7', '-R', 'o/r'], { encoding: 'utf8', timeout: 20_000, env: { ...process.env, PATH: `${bin}${delimiter}${process.env['PATH']}` } });
  return { ...r, args: readFileSync(join(bin, 'args'), 'utf8') };
}

const check = (name: string, bucket: string, link: string, workflow = 'Checks', state = '') => ({ name, bucket, state, link, workflow });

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

test('wait checks: a head whose required checks are not there or only skipped is no success, whatever other checks say', () => {
  const at = (...checks: [name: string, conclusion: string | null][]) => checks.map(([name, conclusion]) => ({ name, state: conclusion === null ? 'pending' : 'completed', conclusion }) as Check);
  const skipped: [string, string] = ['auto-merge', 'SKIPPED'], lint: [string, string] = ['lint', 'SUCCESS'];
  assert.equal(succeeded(at(), []), false);
  assert.equal(succeeded(at(skipped, ['bot', 'NEUTRAL']), []), false);
  assert.equal(succeeded(at(skipped, lint), ['check']), false);
  assert.equal(succeeded(at(lint, ['check', 'SKIPPED']), ['check']), false);
  assert.equal(succeeded(at(lint, ['check', null]), ['check']), false);
  assert.equal(succeeded(at(lint, ['check', 'FAILURE']), ['check']), false);
  assert.equal(succeeded(at(skipped, ['check', 'SUCCESS']), ['check']), true);
  assert.equal(succeeded(at(skipped, lint), []), true);
});
