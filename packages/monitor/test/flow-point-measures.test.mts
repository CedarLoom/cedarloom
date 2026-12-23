import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { appendEvent } from '@cedarloom/flow/journal';

const SCRIPT = fileURLToPath(new URL('../src/kaizen.mts', import.meta.url));
const TREE = 'a'.repeat(40);
const BASE = 'b'.repeat(40);

// A state folder whose run journals hold, per run, its repository and its flow point verdicts: [point, reviewer, verdict, at, durationMs].
function state(runs: [run: string, repo: string, verdicts: [point: string, reviewer: string, verdict: 'pass' | 'fail' | 'needs-human' | 'void', at: string, durationMs?: number][]][]) {
  const home = mkdtempSync(join(tmpdir(), 'flow-points-'));
  const env = { ...process.env, XDG_STATE_HOME: join(home, 'state'), XDG_CONFIG_HOME: join(home, 'config') };
  for (const [runId, repo, verdicts] of runs) {
    appendEvent(runId, { event: 'run.started', repo, template: 'builtin/implement-review', risk: 'critical', pr: 10 }, { env, at: verdicts[0]![3] });
    for (const [step, reviewer, verdict, at, durationMs] of verdicts) appendEvent(runId, { event: 'verdict.recorded', step, reviewer, verdict, treeSha: TREE, baseSha: BASE, ruleHash: 'r', ...(durationMs === undefined ? {} : { durationMs }) }, { env, at });
  }
  return env;
}
const kaizen = (env: NodeJS.ProcessEnv, ...args: string[]) => {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
};
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();

test('flow point measures: each point step\'s runs, holds and run time in the window, by its name without its place, a review verdict left out', () => {
  const env = state([
    ['merge-1', 'acme/widget', [['merge.before', '1. run licenses (user)', 'pass', '2026-11-01T10:00:00.000Z', 1200], ['merge.before', '2. ext acme/check (project)', 'fail', '2026-11-01T10:00:01.000Z', 300]]],
    ['merge-2', 'acme/widget', [['merge.before', '2. run licenses (user)', 'fail', '2026-11-02T10:00:00.000Z', 800], ['merge.before', '1. run licenses (user)', 'pass', '2026-11-05T10:00:00.000Z', 900]]],
    ['job-3', 'acme/widget', [['review', 'claude', 'pass', '2026-11-01T11:00:00.000Z']]],
    ['merge-4', 'acme/other', [['merge.before', '1. run licenses (user)', 'pass', '2026-11-01T12:00:00.000Z', 100]]],
  ]);
  const { flowPoints } = kaizen(env, '--since', '2026-11-01', '--until', '2026-11-03', '--repo', 'acme/widget');
  assert.deepEqual(flowPoints, { 'merge.before': { 'ext acme/check (project)': { runs: 1, holds: 1, ms: 300 }, 'run licenses (user)': { runs: 2, holds: 1, ms: 2000 } } });
});

test('flow point measures: --propose records a local fence-prune proposal for a merge.before step with no hold in kaizen.unusedFenceDays that ran before them, none for a user config step a run of another repository held, none for pr.before, files no issue, and skips it the next time', () => {
  const env = state([
    ['merge-1', 'acme/widget', [
      ['merge.before', '1. run quiet (user)', 'pass', daysAgo(40), 1000],
      ['merge.before', '2. run held (user)', 'pass', daysAgo(40), 1000],
      ['merge.before', '1. run quiet (user)', 'pass', daysAgo(10), 1500],
      ['merge.before', '2. run held (user)', 'fail', daysAgo(10), 1000],
      ['merge.before', '3. run new (user)', 'pass', daysAgo(5), 1000],
      ['merge.before', '4. run shared (user)', 'pass', daysAgo(40), 1000],
      ['merge.before', '4. run shared (user)', 'pass', daysAgo(10), 1000],
    ]],
    ['merge-2', 'acme/other', [['merge.before', '1. run shared (user)', 'fail', daysAgo(10), 1000]]],
    ['job-3', 'acme/widget', [['pr.before', '1. run lint (user)', 'pass', daysAgo(40)], ['pr.before', '1. run lint (user)', 'pass', daysAgo(10)]]],
  ]);
  assert.deepEqual(kaizen(env, '--propose', '--repo', 'acme/widget').added.map((a: { repo: string }) => a.repo), ['acme/widget']);
  const events = readFileSync(join(env.XDG_STATE_HOME, 'cedarloom', 'watcher', 'proposals.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(events.map((e) => [e.event, e.origin, e.repo, e.key, e.removal]), [['proposal.created', 'kaizen', 'acme/widget', 'fence-prune merge.before run quiet (user)', true]]);
  assert.equal(kaizen(env, '--propose').skipped.length, 1);
});

test('flow point measures: a run journal that cannot be read is named on stderr in the measures, and --propose records nothing', () => {
  const env = state([['merge-1', 'acme/widget', [['merge.before', '1. run quiet (user)', 'pass', daysAgo(40), 1000], ['merge.before', '1. run quiet (user)', 'pass', daysAgo(10), 1000]]]]);
  appendFileSync(join(env.XDG_STATE_HOME, 'cedarloom', 'watcher', 'runs', 'merge-1', 'journal.jsonl'), 'not json\n');
  const measures = spawnSync(process.execPath, [SCRIPT], { env, encoding: 'utf8' });
  assert.equal(measures.status, 0, measures.stderr);
  assert.match(measures.stderr, /merge-1/);
  const propose = spawnSync(process.execPath, [SCRIPT, '--propose'], { env, encoding: 'utf8' });
  assert.notEqual(propose.status, 0);
  assert.equal(existsSync(join(env.XDG_STATE_HOME, 'cedarloom', 'watcher', 'proposals.jsonl')), false);
});
