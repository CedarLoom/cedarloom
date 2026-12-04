import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { main, sortRun } from '../skills/coordinate/red-run.mjs';
import { main as stateMain, noteFlaky } from '../skills/coordinate/state.mjs';

const FIXTURES = new URL('./fixtures/red-run/', import.meta.url);
const log = (name) => readFileSync(new URL(name, FIXTURES), 'utf8');
const FAILED_TEST = 'not ok 2 - a session past its timeout is expired';
const NOW = new Date('2026-11-30T12:00:00Z');

test('red-run: a failed test is real, named by the first error and not by the last line', () => {
  assert.deepEqual(sortRun(log('node-test-fail.log')), {
    kind: 'real',
    firstError: FAILED_TEST,
    test: 'a session past its timeout is expired',
    reason: 'the tests ran and no evidence shows a flaky test',
  });
  // A failed test comes first, before an error that passing tests print.
  assert.equal(sortRun('TAP version 13\n# Error: invalid token\nok 1 - rejects a bad token\nnot ok 2 - a session expires\n').firstError, 'not ok 2 - a session expires');
  // The spec reporter's failed test, its duration apart.
  assert.equal(sortRun('\u2139 tests 1\n\u2716 a session past its timeout is expired (1.204ms)\n').test, 'a session past its timeout is expired');
});

test('red-run: a failed test of Vitest, Mocha or Jest outranks a network error printed before it, and the first of two failed tests is the error', () => {
  assert.deepEqual(sortRun(log('vitest-network-first.log')), {
    kind: 'real',
    firstError: '\u00D7 session > a session past its timeout is expired 3ms',
    test: 'session > a session past its timeout is expired',
    reason: 'the tests ran and no evidence shows a flaky test',
  });
  // The second failed test on the flaky list leaves the first, new one real.
  assert.deepEqual(sortRun(log('mocha-two-failed.log'), { flaky: [{ test: 'a session without a timeout never expires' }] }), {
    kind: 'real',
    firstError: '1) a session past its timeout is expired',
    test: 'a session past its timeout is expired',
    reason: 'the tests ran and no evidence shows a flaky test',
  });
  // Jest's console block names no test.
  assert.equal(sortRun('\u25CF Console\nError: read ECONNRESET\n\u25CF session \u203A a session expires\n').test, 'session \u203A a session expires');
  // A network error a test prints, the failed test unrecognized, is no infrastructure error once the tests started.
  assert.equal(sortRun('TAP version 13\nok 1 - a\nError: read ECONNRESET\n').kind, 'real');
});

test('red-run: a failed test is flaky when an attempt on the same head passed or it failed on a branch without the change', () => {
  assert.equal(sortRun(log('node-test-fail.log'), { retryPassed: true }).kind, 'flaky');
  assert.equal(sortRun(log('node-test-fail.log'), { attempt: 2, retryPassed: true }).kind, 'flaky');
  assert.equal(sortRun(log('node-test-fail.log'), { failedElsewhere: true }).kind, 'flaky');
  // The one rerun is spent: a test that fails in every attempt is real.
  assert.equal(sortRun(log('node-test-fail.log'), { attempt: 2, failedElsewhere: true }).kind, 'real');
});

test('red-run: a log without an error or whose first error is the runner\'s or the network\'s is infrastructure', () => {
  assert.deepEqual(sortRun(log('cut-off.log')), { kind: 'infrastructure', firstError: null, test: null, reason: 'the log ends without an error' });
  const runner = sortRun(log('runner-lost.log'), { retryPassed: true });
  assert.equal(runner.kind, 'infrastructure');
  assert.match(runner.firstError, /^##\[error\]The runner has received a shutdown signal\./);
  assert.deepEqual(sortRun(log('registry-timeout.log')), { kind: 'infrastructure', firstError: 'npm error code ETIMEDOUT', test: 'npm error code ETIMEDOUT', reason: 'the first error is a runner or network error' });
  // A runner that stops after the tests started is infrastructure too.
  assert.equal(sortRun('TAP version 13\nok 1 - a\n##[error]The runner has received a shutdown signal.\n').kind, 'infrastructure');
  // A failed test whose title names a network error is the project's.
  assert.equal(sortRun('TAP version 13\nnot ok 1 - reports ETIMEDOUT\n').kind, 'real');
  // A lint error before the tests is the change's, also where other branches fail the same way: a pull request run of each holds the default branch's commits.
  assert.deepEqual(sortRun(log('lint-error.log')), { kind: 'real', firstError: "3:10  error  'timeout' is not defined  no-undef", test: "3:10  error  'timeout' is not defined  no-undef", reason: 'the log ends before the tests start, on an error of the project' });
  assert.equal(sortRun(log('lint-error.log'), { failedElsewhere: true }).kind, 'real');
});

test('red-run: a run whose failed jobs were all cancelled or timed out is cancelled on its first attempt only', () => {
  assert.equal(sortRun('', { conclusions: ['cancelled'] }).kind, 'cancelled');
  assert.equal(sortRun('', { attempt: 2, conclusions: ['cancelled'] }).kind, 'infrastructure');
  assert.equal(sortRun('##[error]The job has exceeded the maximum execution time of 8m0s\n', { conclusions: ['timed_out', 'cancelled'] }).kind, 'cancelled');
  // One job that failed otherwise sorts the run as before.
  assert.equal(sortRun(log('node-test-fail.log'), { conclusions: ['cancelled', 'failure'] }).kind, 'real');
  assert.equal(main(['/dev/null', '--conclusion', 'timed_out']).kind, 'cancelled');
});

test('red-run: the command line reads the flaky list, so a listed test gets its one rerun, and the list counts each sighting from its first', () => {
  const state = mkdtempSync(join(tmpdir(), 'cl-red-run-'));
  const file = join(state, 'flaky-acme+app.json');
  const logFile = fileURLToPath(new URL('node-test-fail.log', FIXTURES));
  assert.equal(main([logFile, '--flaky', file]).kind, 'real');
  assert.deepEqual(noteFlaky(state, 'Acme/App', 'a session past its timeout is expired', NOW), { test: 'a session past its timeout is expired', firstSeen: '2026-11-30T12:00:00.000Z', count: 1 });
  const sort = join(state, 'sort.json');
  writeFileSync(sort, JSON.stringify(main([logFile])));
  assert.deepEqual(stateMain(['flaky', state, 'acme/app', sort], new Date('2026-12-01T08:00:00Z')), { out: { test: 'a session past its timeout is expired', firstSeen: '2026-11-30T12:00:00.000Z', count: 2 }, code: 0 });
  assert.equal(main([logFile, '--flaky', file]).kind, 'flaky');
  assert.equal(main([logFile, '--flaky', file, '--attempt', '2']).kind, 'real');
  assert.throws(() => main([logFile, '--attempt', '0']), /usage/);
});

test('red-run: the flaky list keeps the 200 tests seen last and takes no name over 500 characters', () => {
  const state = mkdtempSync(join(tmpdir(), 'cl-red-run-'));
  const file = join(state, 'flaky-acme+app.json');
  writeFileSync(file, JSON.stringify({ tests: Array.from({ length: 200 }, (_, i) => ({ test: `t${i}`, firstSeen: '2026-11-01T00:00:00.000Z', count: 1 })) }));
  noteFlaky(state, 'acme/app', 'new', NOW);
  const { tests } = JSON.parse(readFileSync(file, 'utf8'));
  assert.deepEqual([tests.length, tests[0].test, tests.at(-1).test], [200, 't1', 'new']);
  assert.throws(() => noteFlaky(state, 'acme/app', 'x'.repeat(501), NOW), /at most 500/);
});
