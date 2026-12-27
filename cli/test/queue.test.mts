import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setup } from './fixtures.mts';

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
