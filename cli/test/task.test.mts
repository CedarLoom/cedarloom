import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parses } from './fixtures.mts';
import { taskState } from './task-fixtures.mts';

test('task: its arguments, and the wrong ones refused', async () => {
  await parses([
    [['task', 'o/r#5'], { name: 'task', repo: 'o/r', n: 5, json: false }],
    [['task', 'o/r#5', '--json'], { name: 'task', repo: 'o/r', n: 5, json: true }],
  ], [['task'], ['task', 'o/r'], ['task', '#5'], ['task', 'o/r#0'], ['task', 'o/r#5', '--yaml']]);
});

test('cli: task --json finds the record by its issue or pull request and adds the running worker', () => {
  const { cli } = taskState({ closing: { 'o/r#4': [] } });
  for (const ref of ['o/r#5', 'o/r#9']) {
    const out = cli('task', ref, '--json');
    assert.equal(out.status, 0, out.stderr);
    const t = JSON.parse(out.stdout);
    assert.deepEqual([t.repo, t.issue, t.pr, t.outcome, t.cost_usd, t.counts.followUps], ['o/r', 5, 9, null, 4, 2]);
    assert.deepEqual(t.jobs.map((j: Record<string, unknown>) => [j['job'], j['kind'], j['model'], j['effort'], j['inventory'], j['cost_usd']]), [
      ['b1', 'build', 'opus', 'high', 'abc123', 2],
      ['f1', 'follow-up', 'opus', 'high', 'abc123', 1],
      ['f2', 'follow-up', 'opus', 'high', 'abc123', 1],
    ]);
    // active, waits and metrics count until now.
    assert.deepEqual(t.workers.map((w: object) => Object.fromEntries(Object.entries(w).filter(([k]) => !['active', 'waits', 'metrics', 'tokens'].includes(k)))), [
      { job: 'f3', kind: 'follow-up', agent: 'codex', model: 'gpt', effort: 'low', sessionProvider: 'plain', status: 'running', started: '2026-12-01T12:00:00.000Z', branch: 'b9', lastProgress: null },
    ]);
  }
  const none = cli('task', 'o/r#4');
  assert.equal(none.status, 1);
  assert.match(none.stderr, /^no task record of o\/r#4$/m);
  const text = cli('task', 'o/r#5');
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /^o\/r#5 pr #9: .*\nopen; score -; cost \$4\.00; follow-ups 2/);
});
