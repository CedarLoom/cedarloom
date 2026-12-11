import assert from 'node:assert/strict';
import { test } from 'node:test';
import { limitsOf, order, priorityOf, scopeRoom, startInOrder } from '../watcher/order.mts';

const start = (name, work, priority, tier = 0, age = '') => ({ name, work, priority, tier, age });

test('start order: with one slot free, a high repository\'s ready issue starts before a low repository\'s, whatever their issue priority', () => {
  const starts = [start('low cl:p1', 'ready', 'low', 0, '2026-01-01T00:00:00Z'), start('high cl:p3', 'ready', 'high', 4, '2026-12-01T00:00:00Z')];
  assert.deepEqual(order(starts).slice(0, 1).map((s) => s.name), ['high cl:p3']);
});

test('start order: work class beats priority, so a low repository\'s follow-up starts before a high repository\'s ready issue and a red fix before both', () => {
  const starts = [
    start('high scheduled', 'scheduled', 'high'),
    start('high ready', 'ready', 'high', 0, '2026-12-05T00:00:00Z'),
    start('low follow-up', 'follow-up', 'low', 0, '2026-12-01T00:00:00Z'),
    start('normal follow-up, older', 'follow-up', 'normal', 0, '2026-12-02T00:00:00Z'),
    start('low alert', 'alert', 'low'),
    start('low red', 'red', 'low'),
    start('high ready, older', 'ready', 'high', 0, '2026-11-01T00:00:00Z'),
  ];
  assert.deepEqual(order(starts).map((s) => s.name), ['low red', 'low alert', 'normal follow-up, older', 'low follow-up', 'high ready, older', 'high ready', 'high scheduled']);
});

test('start order: a repository entry nested under its owner beats the owner\'s priority, and the rest of the owner\'s repositories take the owner\'s', () => {
  const watch = { owners: { CedarLoom: { priority: 'low', repos: { 'CedarLoom/second-brain': { priority: 'high' }, 'CedarLoom/directory': {} } } }, repos: { 'acme/site': { priority: 'high' }, 'acme/lib': {} } };
  assert.deepEqual(['cedarloom/SECOND-BRAIN', 'CedarLoom/directory', 'CedarLoom/other', 'acme/site', 'acme/lib', 'x/y'].map((r) => priorityOf(watch, r)), ['high', 'low', 'low', 'high', 'normal', 'normal']);
});

test('start order: a committed priority lowers the watch entry\'s and never raises it', () => {
  const watch = { owners: {}, repos: { 'acme/site': { priority: 'normal' } } };
  assert.deepEqual(['low', 'high', null].map((committed) => priorityOf(watch, 'acme/site', committed)), ['low', 'normal', 'normal']);
});

test('start order: the coordinators start once, after the last ready issue and before the first scheduled run', () => {
  const done = [];
  const starts = [start('scheduled', 'scheduled', 'high'), start('ready', 'ready', 'low'), start('follow-up', 'follow-up', 'low'), start('red', 'red', 'normal')];
  startInOrder(starts, (s) => done.push(s.name), () => done.push('coordinators'));
  assert.deepEqual(done, ['red', 'follow-up', 'ready', 'coordinators', 'scheduled']);
  done.length = 0;
  startInOrder([start('follow-up', 'follow-up', 'low'), start('ready', 'ready', 'low')], (s) => done.push(s.name), () => done.push('coordinators'));
  assert.deepEqual(done, ['follow-up', 'ready', 'coordinators']);
});

test('start order: a queued issue of a low repository starts before a high repository\'s cl:p1 issue, and after every follow-up', () => {
  const starts = [start('high cl:p1', 'ready', 'high', 0), { ...start('low queued second', 'ready', 'low', 2), queued: 1 }, { ...start('low queued first', 'ready', 'low', 4), queued: 0 }, start('low follow-up', 'follow-up', 'low')];
  assert.deepEqual(order(starts).map((s) => s.name), ['low follow-up', 'low queued first', 'low queued second', 'high cl:p1']);
});

test('limits: a repository defaults to 2 workers and each priority brings its open pull request limits and an owner\'s workers, an entry\'s own number wins, a committed priority only lowers a repository\'s, and an owner without an entry or a priority allows its largest repository\'s', () => {
  const watch = { owners: { acme: { priority: 'high', maxWorkers: 6, repos: { 'acme/api': { priority: 'low', maxOpenPullRequests: 3 }, 'acme/web': {} } } }, repos: { 'me/a': { priority: 'low' }, 'me/b': { priority: 'high', maxWorkers: 6 }, 'you/c': {} } };
  assert.deepEqual(limitsOf(watch, 'acme/api'), { owner: { maxWorkers: 6, maxOpenPullRequests: 8 }, repo: { maxWorkers: 2, maxOpenPullRequests: 3 } });
  assert.deepEqual(limitsOf(watch, 'acme/web').repo, { maxWorkers: 2, maxOpenPullRequests: 8 });
  assert.deepEqual(limitsOf(watch, 'acme/web', 'normal').repo, { maxWorkers: 2, maxOpenPullRequests: 5 });
  assert.deepEqual(limitsOf(watch, 'me/a', 'high').repo, { maxWorkers: 2, maxOpenPullRequests: 2 });
  assert.deepEqual(limitsOf(watch, 'me/a'), { owner: { maxWorkers: 6, maxOpenPullRequests: 8 }, repo: { maxWorkers: 2, maxOpenPullRequests: 2 } });
  assert.deepEqual(limitsOf(watch, 'you/c'), { owner: { maxWorkers: 2, maxOpenPullRequests: 5 }, repo: { maxWorkers: 2, maxOpenPullRequests: 5 } });
  // An owner entry without a priority allows what its repositories' entries allow, as one without an entry does.
  assert.deepEqual(limitsOf({ owners: { me: { maxOpenPullRequests: 3, repos: { 'me/b': { priority: 'high' } } } }, repos: {} }, 'me/b').owner, { maxWorkers: 4, maxOpenPullRequests: 3 });
});

test('limits: a start needs room at every scope and the smallest room wins; a start that opens no pull request skips the open limits', () => {
  const scopes = [
    { name: 'host', maxOpenPullRequests: 20, workers: 3, open: 10, starting: 2 },
    { name: 'owner acme', maxWorkers: 4, maxOpenPullRequests: 8, workers: 2, open: 5, starting: 2 },
    { name: 'repo acme/api', maxWorkers: 3, maxOpenPullRequests: 5, workers: 2, open: 1, starting: 1 },
  ];
  assert.deepEqual(scopeRoom(scopes, true), { room: 1, by: 'owner acme maxOpenPullRequests 8 (5 open, 2 starting)' });
  assert.deepEqual(scopeRoom(scopes, false), { room: 1, by: 'repo acme/api maxWorkers 3 (2 running)' });
  scopes[2].workers = 3;
  assert.deepEqual(scopeRoom(scopes, false), { room: 0, by: 'repo acme/api maxWorkers 3 (3 running)' });
});
