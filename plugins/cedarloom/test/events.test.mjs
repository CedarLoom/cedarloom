import assert from 'node:assert/strict';
import { test } from 'node:test';
import { byRepo, prober, waker } from '../watcher/events.mts';

test('events: pull request URLs group by repository in lower case, each number once', () => {
  const repos = byRepo(['https://github.com/O/R/pull/1', 'https://github.com/o/r/pull/2', 'https://github.com/o/r/pull/1', 'https://github.com/o/s/pull/7']);
  assert.deepEqual([...repos], [['o/r', [1, 2]], ['o/s', [7]]]);
});

test('events: hints before a sleep make one early cycle, and a hint ends a sleep that runs', async () => {
  const w = waker();
  const ended = (sleep) => Promise.race([sleep.then(() => true), new Promise((done) => setImmediate(() => done(false)))]);
  w.hint();
  w.hint();
  assert.equal(await ended(w.sleep(60_000)), true);
  const sleep = w.sleep(60_000);
  assert.equal(await ended(sleep), false);
  w.hint();
  assert.equal(await ended(sleep), true);
});

test('events: a probe reads each watched repository once, wakes on a change, and backs off after a failure', () => {
  let clock = 0, fail = false;
  const state = { 'o/r': 'a', 'o/s': 'x' };
  const reads = [], logs = [];
  const p = prober((repo) => { reads.push(repo); if (fail) throw new Error('HTTP 502'); return state[repo]; }, (line) => logs.push(line), () => clock);
  p.watch(['https://github.com/o/r/pull/1', 'https://github.com/o/r/pull/2', 'https://github.com/o/s/pull/3'], []);
  assert.deepEqual(reads, ['o/r', 'o/s']);
  assert.equal(p.changed(), false);
  state['o/s'] = 'y';
  assert.equal(p.changed(), true);
  assert.equal(p.changed(), false);
  // Two failures in a row: one log line, then waits of 1 and 2 minutes without a read.
  fail = true;
  reads.length = 0;
  assert.equal(p.changed(), false);
  clock = 60_000;
  assert.equal(p.changed(), false);
  clock = 60_000 + 119_999;
  assert.equal(p.changed(), false);
  assert.deepEqual(reads, ['o/r', 'o/r']);
  assert.equal(logs.length, 1);
  // A repository whose poll failed keeps its pull requests; one no longer handled is not read.
  fail = false;
  clock = 180_000;
  reads.length = 0;
  p.watch(['https://github.com/o/s/pull/3'], ['o/r']);
  assert.deepEqual(reads, ['o/s', 'o/r']);
  reads.length = 0;
  p.watch([], []);
  assert.deepEqual(reads, []);
});
