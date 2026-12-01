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

test('red-run: a failed test is flaky when an attempt on the same head passed or it failed on a branch without the change', () => {
  assert.equal(sortRun(log('node-test-fail.log'), { retryPassed: true }).kind, 'flaky');
  assert.equal(sortRun(log('node-test-fail.log'), { attempt: 2, retryPassed: true }).kind, 'flaky');
  assert.equal(sortRun(log('node-test-fail.log'), { failedElsewhere: true }).kind, 'flaky');
  // The one rerun is spent: a test that fails in every attempt is real.
  assert.equal(sortRun(log('node-test-fail.log'), { attempt: 2, failedElsewhere: true }).kind, 'real');
});

test('red-run: a log without an error or whose first error is the runner\'s or the network\'s is infrastructure, and one that ends before the tests start also with the same error on another branch', () => {
  assert.deepEqual(sortRun(log('cut-off.log')), { kind: 'infrastructure', firstError: null, test: null, reason: 'the log ends without an error' });
  const runner = sortRun(log('runner-lost.log'), { retryPassed: true });
  assert.equal(runner.kind, 'infrastructure');
  assert.match(runner.firstError, /^##\[error\]The runner has received a shutdown signal\./);
  assert.deepEqual(sortRun(log('registry-timeout.log')), { kind: 'infrastructure', firstError: 'npm error code ETIMEDOUT', test: 'npm error code ETIMEDOUT', reason: 'the first error is a runner or network error' });
  // A runner that stops after the tests started is infrastructure too.
  assert.equal(sortRun('TAP version 13\nok 1 - a\n##[error]The runner has received a shutdown signal.\n').kind, 'infrastructure');
  // A failed test whose title names a network error is the project's.
  assert.equal(sortRun('TAP version 13\nnot ok 1 - reports ETIMEDOUT\n').kind, 'real');
  // A lint error before the tests is the change's, unless a branch without the change fails the same way.
  assert.deepEqual(sortRun(log('lint-error.log')), { kind: 'real', firstError: "3:10  error  'timeout' is not defined  no-undef", test: "3:10  error  'timeout' is not defined  no-undef", reason: 'the log ends before the tests start, on an error of the project' });
  assert.equal(sortRun(log('lint-error.log'), { failedElsewhere: true }).kind, 'infrastructure');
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
