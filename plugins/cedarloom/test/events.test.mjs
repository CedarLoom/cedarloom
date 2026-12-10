import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { listeners, plan, waker } from '../watcher/events.mts';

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

test('events: a listener stopped for a pull request no longer handled deletes only its subscription with the watcher event types', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'events-'));
  const deleted = join(dir, 'deleted');
  const types = ['check_suite.status.changed', 'head.changed', 'merge_conflict', 'review.submitted', 'state.changed'].map((e) => `com.github.pull_request.${e}.v1`);
  const pr = 'https://github.com/o/r/pull/1';
  // Ours last: a wrong match is deleted before it.
  const subs = [
    { id: 'sub_other_events', resourceUrl: pr, eventTypes: types.slice(1) },
    { id: 'sub_more_events', resourceUrl: pr, eventTypes: [...types, 'com.github.pull_request.opened.v1'] },
    { id: 'sub_other_pr', resourceUrl: 'https://github.com/o/r/pull/2', eventTypes: types },
    { id: 'sub_ours', resourceUrl: pr, eventTypes: types },
  ];
  writeFileSync(join(dir, 'subs.json'), JSON.stringify(subs));
  const gh = join(dir, 'gh');
  writeFileSync(gh, `#!/bin/sh\ncase "$2 $3" in\n  "listen "*) exec sleep 60 ;;\n  "subscription list") cat '${dir}/subs.json' ;;\n  "subscription delete") echo "$4" >> '${deleted}' ;;\nesac\n`, { mode: 0o755 });
  const logs = [];
  const l = listeners(gh, process.env, () => {}, (line) => logs.push(line));
  l.update([pr], []);
  l.update([], []);
  for (let i = 0; i < 500 && !(existsSync(deleted) && readFileSync(deleted, 'utf8').endsWith('sub_ours\n')); i++) await new Promise((done) => setTimeout(done, 10));
  l.stopAll();
  assert.equal(readFileSync(deleted, 'utf8'), 'sub_ours\n');
  assert.deepEqual(logs, []);
});
