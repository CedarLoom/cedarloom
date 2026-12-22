import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { parses, setup } from './fixtures.mts';

test('tasks: its arguments, and the wrong ones refused', async () => {
  await parses([
    [['tasks'], { name: 'tasks', breakdown: false, args: [] }],
    [['tasks', '--since', '7d', '--json'], { name: 'tasks', breakdown: false, args: ['--since', '7d', '--json'] }],
    [['tasks', '--breakdown', '--repo', 'o/r', '--repo', 'o/s', '--risk', 'critical'], { name: 'tasks', breakdown: true, args: ['--repo', 'o/r', '--repo', 'o/s', '--risk', 'critical'] }],
  ], [
    ['tasks', '--since'], ['tasks', '--yaml'], ['tasks', '--since=7d'], ['tasks', '--breakdown', '--breakdown'], ['tasks', '--repo']
  ]);
});

test('cli: tasks prints the watcher\'s task records, and a refused --since exits 1 with its message', () => {
  const { home, cli } = setup('{}');
  mkdirSync(join(home, 'state', 'cedarloom', 'watcher'), { recursive: true });
  writeFileSync(join(home, 'state', 'cedarloom', 'watcher', 'tasks.jsonl'), `${JSON.stringify({ event: 'queued', at: '2026-12-01T09:00:00.000Z', repo: 'o/r', issue: 5, pr: null })}\n`);
  const out = cli('tasks', '--json');
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout).map((t: { repo: unknown; issue: unknown; outcome: unknown; phases: { queued: unknown } }) => [t.repo, t.issue, t.outcome, t.phases.queued]), [['o/r', 5, null, { start: '2026-12-01T09:00:00.000Z', end: null }]]);
  // Another repository's tasks only, and the breakdown of the picked ones.
  assert.deepEqual(JSON.parse(cli('tasks', '--json', '--repo', 'o/other').stdout), []);
  const spent = cli('tasks', '--breakdown', '--json', '--repo', 'o/r');
  assert.equal(spent.status, 0, spent.stderr);
  // The task has no job yet, so its tokens are not known.
  assert.deepEqual([JSON.parse(spent.stdout).tasks, JSON.parse(spent.stdout).unread], [0, 1]);
  const refused = cli('tasks', '--since', '3w');
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /^tasks: --since takes .* not 3w$/m);
});
