// What a merged pull request cost per week (packages/monitor/src/merge-cost.mts).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Event, TaskOrigin } from '@cedarloom/shared/task-record';
import { fold } from '@cedarloom/watcher/tasks';
import { mergeCosts } from '../src/merge-cost.mts';

const row = (input_tokens: number, reviewer = false) => ({ agent: 'claude', model: 'm', account: null, subagent: false, reviewer, input_tokens, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 });
const ended = (issue: number, job: string, kind: string, tokens: object[] | 'unreadable', version = '1.0.0', day = '2026-12-08') => ({ event: 'ended', at: `${day}T10:00:00.000Z`, repo: 'o/r', issue, pr: null, job, kind, start: `${day}T09:00:00.000Z`, exitAt: null, outcome: 'failed', agent: 'claude', version, tokens });
const merged = (issue: number, day = '2026-12-08') => ({ event: 'closed', at: `${day}T12:00:00.000Z`, repo: 'o/r', issue, pr: issue + 100, state: 'merged', pushed: `${day}T10:00:00.000Z`, opened: `${day}T10:00:00.000Z`, ci: [], reviews: [], questions: 0, owner: [] });

test('merge cost: the median of the merged tasks split by the parts\' shares, by size, with what never merged and what is unknown apart', () => {
  const tasks = fold([
    ended(1, 'b1', 'build', [row(60), row(20, true)]), ended(1, 'f1', 'follow-up', [row(20)]), merged(1),
    ended(2, 'b2', 'build', [row(200)]), ended(2, 'c2', 'conflict', [row(100)], '1.1.0'), merged(2),
    // Never merged; and a merged one a job of which has no readable tokens.
    ended(3, 'b3', 'build', [row(50)]),
    ended(4, 'b4', 'build', 'unreadable'), merged(4),
    // The Sunday before is the week before.
    ended(5, 'b5', 'build', [row(10)], '1.0.0', '2026-12-06'), merged(5, '2026-12-06'),
  ] as unknown as Event[], { 'o/r#2': { size: 'L' } as TaskOrigin });
  // A dollar per 10 tokens, but no price for the job of task 2.
  const costs = new Map(tasks.flatMap((t) => t.jobs).map((j) => [j.job, (j.tokens ?? []).map((r) => (j.job === 'b2' ? null : r.input_tokens / 10))]));
  const change = (repo: string | null, key: string, outcome = 'ok') => ({ at: '2026-12-09T08:00:00.000Z', repo, outcome, config: { key } });
  const { weeks, repos } = mergeCosts(tasks, costs, [change(null, 'models.build'), change('o/other', 'merge'), change(null, 'refused', 'refused')], (repo) => repo === 'o/r', Date.parse('2026-12-10T12:00:00.000Z'));
  assert.deepEqual([weeks.length, weeks[0]!.since, weeks[7]!.since, repos], [8, '2026-10-19T00:00:00.000Z', '2026-12-07T00:00:00.000Z', ['o/r']]);
  const { sizes, changes, unsized } = weeks[7]!;
  assert.equal(unsized, 3);
  assert.deepEqual(sizes.all.tokens, { merges: 2, median: 200, parts: { build: 130, review: 10, fix: 10, other: 50 }, tenth: 300, unmerged: 50, unknown: 1 });
  assert.deepEqual(sizes.all.usd, { merges: 1, median: 10, parts: { build: 6, review: 2, fix: 2, other: 0 }, tenth: 10, unmerged: 5, unknown: 2 });
  assert.deepEqual([sizes.large.tokens.median, sizes.small.tokens.median, weeks[6]!.sizes.all.usd.median], [300, null, 1]);
  assert.deepEqual(changes.map((c) => [c.kind, c.name]), [['version', '1.1.0'], ['setting', 'models.build']]);
});
