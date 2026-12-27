import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout } from 'node:timers/promises';
import { byRepo, prober, waker } from '../src/events.mts';

test('events: pull requests group by repository in lower case, each number once', () => {
  const repos = byRepo([{ repo: 'O/R', number: 1 }, { repo: 'o/r', number: 2 }, { repo: 'o/r', number: 1 }, { repo: 'o/s', number: 7 }]);
  assert.deepEqual([...repos], [['o/r', [1, 2]], ['o/s', [7]]]);
});

test('events: hints before a sleep make one early cycle, and a hint ends a sleep that runs', async () => {
  const w = waker();
  const ended = (sleep: Promise<unknown>) => Promise.race([sleep.then(() => true), new Promise((done) => setImmediate(() => done(false)))]);
  w.hint();
  w.hint();
  assert.equal(await ended(w.sleep(60_000)), true);
  const sleep = w.sleep(60_000);
  assert.equal(await ended(sleep), false);
  w.hint();
  assert.equal(await ended(sleep), true);
});

test('events: a clock set back during a sleep does not make it longer', async (t) => {
  let wall = Date.parse('2026-12-01T12:00:00Z');
  t.mock.method(Date, 'now', () => wall);
  const w = waker();
  const sleep = w.sleep(50).then(() => 'ended');
  wall = Date.parse('2026-12-01T10:00:00Z');
  const limit = new AbortController();
  assert.equal(await Promise.race([sleep, setTimeout(5_000, 'still asleep', { signal: limit.signal })]), 'ended');
  limit.abort();
});

test('events: a sleep of the computer during the wait is what the wall clock moved past it, and awake time that blocks the wait is none', async (t) => {
  let wall = Date.parse('2026-12-01T20:00:00Z');
  t.mock.method(Date, 'now', () => wall);
  const w = waker();
  const night = w.sleep(0, 20);
  wall = Date.parse('2026-12-02T04:00:00Z');
  assert.equal(await night, 28_799_980);
  // The probe's own calls take 10 minutes.
  assert.equal(await w.sleep(60_000, 0, () => { wall += 600_000; return true; }), 0);
});

test('events: a probe reads each watched repository once, wakes on a change, and backs off per repository after a failure', async () => {
  let clock = 0, paused = false;
  const failing = new Set();
  const state: Record<string, string> = { 'o/r': 'a', 'o/s': 'x' };
  const reads: string[] = [], logs: string[] = [];
  const p = prober((repo) => { reads.push(repo); if (failing.has(repo)) throw new Error('HTTP 502'); return state[repo]!; }, (line) => logs.push(line), () => paused, () => clock);
  await p.watch([{ repo: 'o/r', number: 1 }, { repo: 'o/r', number: 2 }, { repo: 'o/s', number: 3 }], []);
  assert.deepEqual(reads, ['o/r', 'o/s']);
  assert.equal(await p.changed(), false);
  state['o/s'] = 'y';
  assert.equal(await p.changed(), true);
  assert.equal(await p.changed(), false);
  // o/r fails twice in a row: one log line, then waits of 1 and 2 minutes without its read, while o/s is read and still wakes.
  failing.add('o/r');
  reads.length = 0;
  assert.equal(await p.changed(), false);
  clock = 60_000;
  assert.equal(await p.changed(), false);
  clock = 60_000 + 119_999;
  state['o/s'] = 'z';
  assert.equal(await p.changed(), true);
  assert.deepEqual(reads, ['o/r', 'o/s', 'o/r', 'o/s', 'o/s']);
  assert.equal(logs.length, 1);
  // Held GitHub calls read nothing and count as no failure.
  paused = true;
  reads.length = 0;
  clock = 180_000;
  assert.equal(await p.changed(), false);
  assert.deepEqual(reads, []);
  // A repository whose poll failed keeps its pull requests; one no longer handled is not read.
  paused = false;
  failing.clear();
  await p.watch([{ repo: 'o/s', number: 3 }], ['o/r']);
  assert.deepEqual(reads, ['o/s', 'o/r']);
  reads.length = 0;
  await p.watch([], []);
  assert.deepEqual(reads, []);
});
