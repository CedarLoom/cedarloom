import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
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

test('cli: task --events --json gives the events of the record, the run journal and the action log in time order', () => {
  const { home, cli } = taskState({ closing: { 'o/r#4': [] } });
  const state = join(home, 'state', 'cedarloom', 'watcher');
  const run = join(state, 'runs', 'r1');
  mkdirSync(run, { recursive: true });
  const jsonl = (lines: object[]) => lines.map((l) => `${JSON.stringify(l)}\n`).join('');
  writeFileSync(join(run, 'journal.jsonl'), jsonl([
    { seq: 1, at: '2026-12-01T07:00:00.000Z', event: 'run.started', repo: 'o/r', template: 'builtin/implement-review', risk: 'low', issue: 5 },
    { seq: 2, at: '2026-12-01T08:00:00.000Z', event: 'step.started', step: 'build', kind: 'skill' },
    { seq: 3, at: '2026-12-01T09:00:00.000Z', event: 'step.ended', step: 'build', outcome: 'ok' },
    { seq: 4, at: '2026-12-01T09:10:00.000Z', event: 'pr.pushed', pr: 9, headSha: 'a'.repeat(40) },
    { seq: 5, at: '2026-12-01T09:20:00.000Z', event: 'gate.opened', gateId: 'g', kind: 'owner', headSha: 'a'.repeat(40) },
    { seq: 6, at: '2026-12-01T09:30:00.000Z', event: 'gate.resolved', gateId: 'g', decision: 'approved', actor: 'owner', authenticated: true, headSha: 'a'.repeat(40) },
  ]));
  const call = { at: '2026-12-01T08:30:00.000Z', action: 'merge', kind: 'gh pr merge', refused: true, rule: 'gh-merge', command: 'gh pr merge 9' };
  writeFileSync(join(state, 'actions-2026-12-01.jsonl'), jsonl([{ ...call, task: 'o/r#5', agent: 'claude' }, { ...call, task: 'o/r#6' }]));
  const out = cli('task', 'o/r#5', '--events', '--json');
  assert.equal(out.status, 0, out.stderr);
  const { events } = JSON.parse(out.stdout) as { events: Record<string, unknown>[] };
  // The build job's cost joins the journal's step; the follow-ups are steps of their own; the other task's refusal is left out.
  assert.deepEqual(events.map((e) => [e['kind'], e['step'], e['by'], e['cost_usd']]), [
    ['step', 'build', 'claude opus', 2],
    ['refusal', null, 'claude', undefined],
    ['push', null, 'watcher', undefined],
    ['approval', null, 'owner', undefined],
    ['step', 'follow-up', 'claude opus', 1],
    ['step', 'follow-up', 'claude opus', 1],
    ['step', 'follow-up', 'codex gpt', null],
  ]);
  // The header and each event have a line of their own.
  assert.ok(cli('task', 'o/r#5', '--events').stdout.split('\n').length > events.length);
});

test('cli: task KEY-n shows the record of the outside tracker\'s issue, apart from the repository\'s issue of that number', () => {
  const { home, cli } = taskState();
  const state = join(home, 'state', 'cedarloom', 'watcher');
  writeFileSync(join(home, 'config', 'cedarloom', 'cedarloom.json'), JSON.stringify({ providers: { issueMap: { ACME: { issues: 'jira', repo: 'o/r' } } }, watch: { repos: { 'o/r': { path: '/tmp/o-r' } } } }));
  const events = readFileSync(join(state, 'tasks.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const outside = { ...events[1], tracker: 'ACME', job: 'k1', first: 'k1', at: '2026-12-01T13:00:00.000Z', start: '2026-12-01T12:30:00.000Z', exitAt: '2026-12-01T13:00:00.000Z' };
  writeFileSync(join(state, 'tasks.jsonl'), [...events, outside].map((e) => `${JSON.stringify(e)}\n`).join(''));
  const jobs = JSON.parse(readFileSync(join(state, 'jobs.json'), 'utf8'));
  writeFileSync(join(state, 'jobs.json'), JSON.stringify([...jobs, { ...jobs[0], job: 'k2', pr: undefined, issue: 5, tracker: 'ACME', branch: 'k5' }]));
  const read = (ref: string) => { const out = cli('task', ref, '--json'); assert.equal(out.status, 0, out.stderr); const t = JSON.parse(out.stdout); return [t.tracker, t.issue, t.pr, t.jobs.map((j: { job: string }) => j.job), t.workers.map((w: { job: string }) => w.job)]; };
  assert.deepEqual(read('ACME-5'), ['ACME', 5, null, ['k1'], ['k2']]);
  assert.deepEqual(read('o/r#5'), [null, 5, 9, ['b1', 'f1', 'f2'], ['f3']]);
  assert.match(cli('task', 'acme-5').stdout, /^ACME-5 in o\/r: /);
  assert.match(cli('task', 'ACME-9').stderr, /^no task record of ACME-9$/m);
});
