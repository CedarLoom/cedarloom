import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { parses, setup } from './fixtures.mts';

test('attention: its arguments, and the wrong ones refused', async () => {
  await parses([
    [['attention', 'list'], { name: 'attention', verb: 'list', ids: [], json: false }],
    [['attention', 'resolve', 'task-gave-up:o/r#5', '--json', 'mishap:slow-ci'], { name: 'attention', verb: 'resolve', ids: ['task-gave-up:o/r#5', 'mishap:slow-ci'], json: true }],
  ], [
    ['attention'], ['attention', 'list', 'mishap:a'], ['attention', 'seen'], ['attention', 'seen', '-x'],
    ['attention', 'seen', 'mishap:a b'], ['attention', 'restore', 'mishap:a=2026-12-18T12:00:00.000Z'], ['attention', 'dismiss', 'mishap:a'], ['attention', 'seen', 'mishap:a', '--json', '--json']
  ]);
});

test('cli: attention marks entries seen or resolved in the watcher\'s state, lists them, and status counts them', () => {
  const { home, cli } = setup('{}');
  const counts = join(home, 'state', 'cedarloom', 'watcher', 'status-line.json');
  mkdirSync(dirname(counts), { recursive: true });
  writeFileSync(counts, JSON.stringify({ at: new Date().toISOString(), running: 0, steps: 0, next: null, red: [] }));
  assert.equal(cli('attention', 'resolve', 'task-gave-up:o/r#5', 'mishap:slow-ci').status, 0);
  assert.equal(cli('attention', 'seen', 'mishap:slow-ci=2026-12-18T12:00:00.000Z').status, 0);
  const listed = cli('attention', 'list', '--json');
  assert.equal(listed.status, 0, listed.stderr);
  assert.deepEqual(JSON.parse(listed.stdout).marks.map(({ id, state, event }: { id: string; state: string; event?: string }) => [id, state, event]), [['task-gave-up:o/r#5', 'resolved', undefined], ['mishap:slow-ci', 'seen', '2026-12-18T12:00:00.000Z']]);
  assert.ok(cli('status').stdout.split('\n').includes('attention: 1 seen, 1 resolved'));
});
