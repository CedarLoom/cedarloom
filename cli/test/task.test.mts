import assert from 'node:assert/strict';
import { test } from 'node:test';
import { taskState } from './task-fixtures.mts';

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
    assert.deepEqual(t.jobs.flatMap((j: { tokens: { step: string; cost_usd: number }[] }) => j.tokens.map((r) => [r.step, r.cost_usd])), [['build', 2], ['follow-up', 1], ['follow-up', 1]]);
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
  assert.match(text.stdout, /^STEP +COST\nbuild +\$2\.00\nfollow-up +\$2\.00$/m);
});
