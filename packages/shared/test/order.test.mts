import assert from 'node:assert/strict';
import { test } from 'node:test';
import { limitsOf, order, type Priority, priorityOf, type Scope, scopeRoom, type Source, type Start, startInOrder, type Watch } from '../src/order.mts';

type Named = Start & { name: string };
const start = (name: string, work: Start['work'], priority: Priority, tier = 0, age = ''): Named => ({ name, work, priority, tier, age });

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
  const watch: Watch = { owners: { CedarLoom: { priority: 'low', repos: { 'CedarLoom/second-brain': { priority: 'high' }, 'CedarLoom/directory': {} } } }, repos: { 'acme/site': { priority: 'high' }, 'acme/lib': {} } };
  assert.deepEqual(['cedarloom/SECOND-BRAIN', 'CedarLoom/directory', 'CedarLoom/other', 'acme/site', 'acme/lib', 'x/y'].map((r) => priorityOf(watch, r)), ['high', 'low', 'low', 'high', 'normal', 'normal']);
});

test('start order: a committed priority lowers the watch entry\'s and never raises it', () => {
  const watch: Watch = { owners: {}, repos: { 'acme/site': { priority: 'normal' } } };
  assert.deepEqual((['low', 'high', null] as const).map((committed) => priorityOf(watch, 'acme/site', committed)), ['low', 'normal', 'normal']);
});

test('start order: the queue\'s first entry goes first, then queue and label take turns at ready slots, a held start passing its source\'s turn to the next of that source', () => {
  const starts: Named[] = [
    { ...start('queued second', 'ready', 'low', 2), queued: 1 }, start('label cl:p1', 'ready', 'high', 0, '2026-12-02T00:00:00Z'), { ...start('queued third', 'ready', 'low', 2), queued: 2 },
    start('follow-up', 'follow-up', 'low'), { ...start('queued head', 'ready', 'low', 4), queued: 0, head: true }, start('label cl:p2', 'ready', 'high', 1, '2026-12-01T00:00:00Z'),
    start('label cl:p3', 'ready', 'high', 2, '2026-12-01T00:00:00Z'), start('scheduled', 'scheduled', 'high'),
  ];
  const ran = (first: Source, held: string[] = []) => startInOrder(starts, (s) => (held.includes(s.name) ? 'held' : null), first).map((r) => r.start.name);
  assert.deepEqual(ran('queue'), ['follow-up', 'queued head', 'label cl:p1', 'queued second', 'label cl:p2', 'queued third', 'label cl:p3', 'scheduled']);
  assert.deepEqual(ran('label', ['queued head']), ['follow-up', 'queued head', 'label cl:p1', 'queued second', 'label cl:p2', 'queued third', 'label cl:p3', 'scheduled']);
  assert.deepEqual(ran('queue', ['queued head', 'queued second']), ['follow-up', 'queued head', 'queued second', 'queued third', 'label cl:p1', 'label cl:p2', 'label cl:p3', 'scheduled']);
  assert.deepEqual(ran('label', ['queued head', 'label cl:p1']), ['follow-up', 'queued head', 'label cl:p1', 'label cl:p2', 'queued second', 'label cl:p3', 'queued third', 'scheduled']);
});

test('start order: a repository with nothing in hand goes before one with work, whatever their priority, and a high one before both while neither has any', () => {
  const starts = [1, 2, 3, 4, 5, 6].flatMap((n) => [start(`high ${n}`, 'ready', 'high', 0, `2026-12-0${n}`), start(`normal ${n}`, 'ready', 'normal', 0, `2026-12-0${n}`)]);
  const startedWith = (room: number, taken: string[]) => {
    const inHand = new Set(taken), repo = (s: Named) => s.name.split(' ')[0]!;
    return startInOrder(starts, (s) => (room-- > 0 ? (inHand.add(repo(s)), null) : 'held'), 'label', (s) => inHand.has(repo(s))).filter((r) => r.held === null).map((r) => r.start.name);
  };
  assert.deepEqual(startedWith(1, []), ['high 1']);
  assert.deepEqual(startedWith(1, ['high']), ['normal 1']);
  assert.deepEqual(startedWith(6, []), ['high 1', 'normal 1', 'high 2', 'high 3', 'high 4', 'high 5']);
});

test('limits: an owner or a repository without a number has none of its own, whatever its priority, and its own number wins', () => {
  const watch: Watch = { owners: { acme: { priority: 'low', maxWorkers: 6, repos: { 'acme/api': { maxWorkers: 'auto', maxOpenPullRequests: 3 }, 'acme/web': { maxWorkers: 1 } } } }, repos: {} };
  assert.deepEqual(limitsOf(watch, 'acme/api', 20), { owner: { maxWorkers: 6, maxOpenPullRequests: 20 }, repo: { maxWorkers: 'auto', maxOpenPullRequests: 3 } });
  assert.deepEqual(limitsOf(watch, 'acme/web', 20).repo, { maxWorkers: 1, maxOpenPullRequests: 20 });
  assert.deepEqual(limitsOf(watch, 'me/a', 20), { owner: { maxWorkers: 'auto', maxOpenPullRequests: 20 }, repo: { maxWorkers: 'auto', maxOpenPullRequests: 20 } });
});

test('limits: a start needs room at every scope and the smallest room wins; a start that opens no pull request skips the open limits', () => {
  const scopes: Scope[] = [
    { name: 'host', maxOpenPullRequests: 20, workers: 3, open: 10, starting: 2 },
    { name: 'owner acme', maxWorkers: 4, maxOpenPullRequests: 8, workers: 2, open: 5, starting: 2 },
    { name: 'repo acme/api', maxWorkers: 3, maxOpenPullRequests: 5, workers: 2, open: 1, starting: 1 },
  ];
  assert.deepEqual(scopeRoom(scopes, true), { room: 1, by: 'owner acme maxOpenPullRequests 8 (5 open, 2 starting)' });
  assert.deepEqual(scopeRoom(scopes, false), { room: 1, by: 'repo acme/api maxWorkers 3 (2 running)' });
  scopes[2]!.workers = 3;
  assert.deepEqual(scopeRoom(scopes, false), { room: 0, by: 'repo acme/api maxWorkers 3 (3 running)' });
});
