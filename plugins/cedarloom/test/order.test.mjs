import assert from 'node:assert/strict';
import { test } from 'node:test';
import { order, priorityOf, startInOrder } from '../watcher/order.mts';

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
