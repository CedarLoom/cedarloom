import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { parses, setup } from './fixtures.mts';

test('queue: its arguments, and the wrong ones refused', async () => {
  await parses([
    [['queue'], { name: 'queue', json: false }],
    [['queue', '--json'], { name: 'queue', json: true }],
    [['queue', 'add', 'o/r#12'], { name: 'queue add', issue: 'o/r#12' }],
    [['queue', 'move', 'o/r#12', '1'], { name: 'queue move', issue: 'o/r#12', position: 1 }],
  ], [
    ['queue', 'add', 'o/r'], ['queue', 'move', 'o/r#1'], ['queue', 'add', 'o/r#1', '0'], ['queue', 'list']
  ]);
});

test('cli: queue writes the queue file in the watcher\'s state folder, made its owner\'s only, and lists it, and refuses an issue queued twice', () => {
  const { home, cli } = setup('{}');
  // A state folder another writer made open to every user.
  mkdirSync(join(home, 'state', 'cedarloom', 'watcher'), { recursive: true });
  chmodSync(join(home, 'state', 'cedarloom'), 0o755);
  assert.equal(cli('queue', 'add', 'o/r#5').status, 0);
  assert.equal(statSync(join(home, 'state', 'cedarloom')).mode & 0o777, 0o700);
  // An edit wakes the installed watcher, which does not run here.
  assert.equal(cli('queue', 'add', 'o/lib#2', '1').stdout, '1. o/lib#2\n2. o/r#5\nwatcher: not running\n');
  assert.deepEqual(JSON.parse(readFileSync(join(home, 'state', 'cedarloom', 'watcher', 'queue.json'), 'utf8')), ['o/lib#2', 'o/r#5']);
  const twice = cli('queue', 'add', 'o/r#5');
  assert.equal(twice.status, 1);
  assert.match(twice.stderr, /o\/r#5 is queued already, at 2/);
  // The last poll's order, then the queued issue it did not reach.
  const follow = { class: 'follow-up', source: 'follow-up', repo: 'o/r', number: 4, issue: null, title: 'Fix the build', priority: 'normal', held: null };
  const queued = { class: 'ready', source: 'queue', repo: 'O/LIB', number: 2, issue: 'O/LIB#2', title: 'Two', priority: 'low', held: 'not picked: it waits for room under the worker cap' };
  writeFileSync(join(home, 'state', 'cedarloom', 'watcher', 'order.json'), JSON.stringify([follow, queued]));
  assert.deepEqual(JSON.parse(cli('queue', '--json').stdout), { starts: [follow, queued], queue: ['o/lib#2', 'o/r#5'], unreached: ['o/r#5'] });
});

test('cli: queue: an outside entry the last poll reached is listed in starts by its issue, not as unreached', () => {
  const { home, cli } = setup('{}');
  const state = join(home, 'state', 'cedarloom', 'watcher');
  mkdirSync(state, { recursive: true });
  writeFileSync(join(state, 'queue.json'), JSON.stringify(['PROJ-5', 'o/lo#5']));
  // PROJ-5 builds in o/lo as issue 5 of PROJ; o/lo's own issue 5 is not reached.
  const reached = { class: 'ready', source: 'queue', repo: 'o/lo', number: 5, issue: 'PROJ-5', title: 'Five', priority: 'normal', held: null };
  writeFileSync(join(state, 'order.json'), JSON.stringify([reached]));
  assert.deepEqual(JSON.parse(cli('queue', '--json').stdout), { starts: [reached], queue: ['PROJ-5', 'o/lo#5'], unreached: ['o/lo#5'] });
});
