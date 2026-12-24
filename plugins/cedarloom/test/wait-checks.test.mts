import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { Check, RepositoryProvider } from '@cedarloom/contracts/tracker';
import { quietHead, succeeded, waited } from '../skills/workflow/scripts/wait-checks.mts';

const script = fileURLToPath(new URL('../skills/workflow/scripts/wait-checks.mts', import.meta.url));

// Runs wait-checks.mts 7 with args in cwd, with a fake gh on PATH that prints checks as gh pr checks --json does and its arguments to a file,
// says the base branch is main and answers the reads of its rules as rules, a shell command, does.
function wait(checks: ReturnType<typeof check>[], rules = ':', args = ['-R', 'o/r'], cwd = process.cwd()) {
  const bin = mkdtempSync(join(tmpdir(), 'wait-checks-bin-'));
  writeFileSync(join(bin, 'checks.json'), JSON.stringify(checks));
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\ncase "$*" in\n"pr checks"*) echo "$*" > "${bin}/args"; cat "${bin}/checks.json";;\n"pr view"*) echo '{"baseRefName":"main","labels":[]}';;\n*) ${rules};;\nesac\n`, { mode: 0o755 });
  // A wait that never ends stops at the timeout with status null.
  const r = spawnSync(process.execPath, [script, '7', ...args], { cwd, encoding: 'utf8', timeout: 20_000, env: { ...process.env, GH_REPO: '', PATH: `${bin}${delimiter}${process.env['PATH']}` } });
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
  assert.equal(succeeded(at(), [], true), false);
  assert.equal(succeeded(at(skipped, ['bot', 'NEUTRAL']), [], true), false);
  assert.equal(succeeded(at(skipped, lint), ['check'], false), false);
  assert.equal(succeeded(at(lint, ['check', 'SKIPPED']), ['check'], false), false);
  assert.equal(succeeded(at(lint, ['check', null]), ['check'], false), false);
  assert.equal(succeeded(at(lint, ['check', 'FAILURE']), ['check'], false), false);
  assert.equal(succeeded(at(skipped, ['check', 'SUCCESS']), ['check'], false), true);
  assert.equal(succeeded(at(skipped, lint), [], false), true);
});

test('wait checks: without -R the checks are read of the folder\'s origin, whatever repository a check links to', () => {
  const dir = mkdtempSync(join(tmpdir(), 'wait-checks-repo-'));
  execFileSync('git', ['init', '-q', dir]);
  execFileSync('git', ['-C', dir, 'remote', 'add', 'origin', 'https://github.com/o/r.git']);
  const { status, stderr, args } = wait([check('deploy', 'pass', 'https://github.com/org/infra/actions/runs/55/job/1')], 'case "$*" in *org/infra*) exit 1;; esac', [], dir);
  assert.equal(status, 0, stderr);
  assert.match(args, /^pr checks 7 -R o\/r /);
});

test('wait checks: a plan without branch rules requires none, and any other refused read of them is no success', () => {
  const green = [check('cli', 'pass', 'https://github.com/o/r/actions/runs/4917/job/1513')];
  const refused = (why: string) => wait(green, `echo "gh: ${why} (HTTP 403)" >&2; exit 1`).status;
  assert.equal(refused('Upgrade to GitHub Pro or make this repository public to enable this feature.'), 0);
  assert.equal(refused('Resource not accessible by integration'), 2);
});

// The exit code of a wait whose reads answer as reads, one after another, for a base branch that requires check; quiet is the head no run is left of, running whether one goes on. Null once they are spent.
async function through(...reads: { checks: [name: string, conclusion: string | null][]; quiet: string | null; running?: boolean }[]) {
  let i = 0;
  const spent = new Error('spent');
  const host = { checks: () => { if (i === reads.length) throw spent; return reads[i]!.checks.map(([name, conclusion]) => ({ name, state: conclusion === null ? 'pending' : 'completed', conclusion, url: '' }) as Check); }, required: () => ['check'], quietHead: () => reads[i]!.quiet, running: () => reads[i]!.running ?? false };
  try { return await waited('7', host, async () => { i += 1; }); } catch (e) { if (e === spent) return null; throw e; }
}

test('wait checks: a required check that ended skipped or neutral passes once no run of the head is left and the next read says so too', async () => {
  for (const conclusion of ['SKIPPED', 'NEUTRAL']) {
    const read = { checks: [['check', conclusion]] as [string, string][], quiet: 'a' };
    assert.equal(await through(read), null);
    assert.equal(await through(read, read), 0);
    // A push in between: the skipped check may be older than the new head's run.
    assert.equal(await through(read, { ...read, quiet: 'b' }), null);
  }
  assert.equal(await through(...[1, 2].map(() => ({ checks: [['lint', 'SUCCESS']] as [string, string][], quiet: 'a' }))), null);
});

test('wait checks: a required check skipped in the draft does not pass while a run of the head is queued or not there yet', async () => {
  const skipped: [string, string][] = [['lint', 'SUCCESS'], ['check', 'SKIPPED']];
  assert.equal(await through(...[1, 2, 3].map(() => ({ checks: skipped, quiet: null }))), null);
  const early = { checks: skipped, quiet: 'a' };
  assert.equal(await through(early, { checks: skipped, quiet: null }, early, { checks: [['lint', 'SUCCESS'], ['check', null]], quiet: null }, early), null);
  assert.equal(await through(early, { checks: [['lint', 'SUCCESS'], ['check', 'FAILURE']], quiet: 'a' }), 1);
});

test('wait checks: a required check that is missing ends the wait 8 reads after the last run and check of the head ended, not while one goes on', async () => {
  const of = (n: number, running: boolean, ...more: [string, string | null][]) => Array.from({ length: n }, () => ({ checks: [['lint', 'SUCCESS'], ...more] as [string, string | null][], quiet: null, running }));
  assert.equal(await through(...of(7, false), ...of(9, true), ...of(7, false), ...of(1, false, ['test', null]), ...of(7, false)), null);
  await assert.rejects(through(...of(9, true), ...of(8, false)), /the required checks check did not pass/);
});

test('wait checks: a head is quiet once its pull request is no draft and each of its runs has ended, not while one waits for an approval', () => {
  const quiet = (isDraft: boolean, ...runs: [status: string, conclusion: string | null][]) =>
    quietHead({ pullRequest: () => ({ headRefOid: 'a', isDraft }), headRuns: () => runs.map(([status, conclusion]) => ({ status, conclusion })) } as unknown as RepositoryProvider, '7', 'o/r');
  assert.equal(quiet(false, ['completed', 'skipped'], ['completed', 'success']), 'a');
  assert.equal(quiet(false, ['completed', 'skipped'], ['queued', null]), null);
  assert.equal(quiet(false, ['completed', 'skipped'], ['completed', 'action_required']), null);
  assert.equal(quiet(true, ['completed', 'skipped']), null);
});
