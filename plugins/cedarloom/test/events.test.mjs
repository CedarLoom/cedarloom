import assert from 'node:assert/strict';
import { test } from 'node:test';
import { plan, waker } from '../watcher/events.mts';

test('events: listeners stop for pull requests no longer handled and start for new ones up to the cap, failed ones excluded', () => {
  assert.deepEqual(plan(['b', 'c', 'd', 'e'], ['a', 'b'], new Set(['c']), 3), { stop: ['a'], start: ['d', 'e'] });
  // At the cap the running ones stay, and nothing new starts.
  assert.deepEqual(plan(['a', 'b', 'c'], ['a', 'b'], new Set(), 2), { stop: [], start: [] });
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
