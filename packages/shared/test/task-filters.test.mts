import assert from 'node:assert/strict';
import { test } from 'node:test';
import { countsOf, type Filterable, pickedBy, type Picks } from '../src/task-filters.mts';

const quiet: Filterable = {
  repo: 'o/r', issue: 1, pr: null, title: null, author: null, authorGroup: null, risk: null, priority: null, flow: null, outcome: null, reverted: null,
  phases: { claimed: null, build: null, owner: [], ci: [] }, counts: { followUps: 0, conflicts: 0 }, jobs: [],
};
const job = (kind: string, agent: string, model: string, ownerWaits: unknown[] = []) => ({ kind, agent, tokens: [{ model }], ownerWaits });
const span = { start: '2026-12-01T09:00:00.000Z', end: '2026-12-01T10:00:00.000Z' };
const tasks: Filterable[] = [
  // Queued, and not read from its tracker yet.
  quiet,
  // A member's, built by CedarLoom, red first, two follow-ups and a conflict, waited for the owner in a job, reverted.
  { ...quiet, issue: 2, pr: 12, title: 'Export hangs', author: 'Ada', authorGroup: 'team', risk: 'elevated', priority: 'p1', flow: 'builtin/implement-review', outcome: 'merged', reverted: span.end,
    phases: { claimed: span, build: span, owner: [], ci: [{ result: 'red' }, { result: 'green' }] }, counts: { followUps: 2, conflicts: 1 },
    jobs: [job('build', 'claude', 'opus', [{ from: span.start, to: span.end }]), job('follow-up', 'codex', 'gpt'), job('conflict', 'codex', 'gpt')] },
  // An outside contributor's pull request CedarLoom only reviewed; a later round was red, and two rounds are not many.
  { ...quiet, issue: null, pr: 3, title: 'Add a theme', author: 'rita', authorGroup: 'outside', outcome: 'timed out', phases: { ...quiet.phases, ci: [{ result: 'green' }, { result: 'red' }] }, counts: { followUps: 2, conflicts: 0 }, jobs: [job('review', 'claude', 'opus')] },
  // A bot's, waiting for the owner.
  { ...quiet, issue: null, pr: 4, title: 'Bump x', author: 'dependabot[bot]', authorGroup: 'bot', phases: { ...quiet.phases, owner: [{ end: null }] }, jobs: [job('fix', 'claude', 'opus')] },
  // A deleted account's, running.
  { ...quiet, issue: 5, authorGroup: 'outside', phases: { ...quiet.phases, claimed: span } },
];
const numbers = (picks: Picks) => pickedBy(tasks, picks).map((t) => t.issue ?? t.pr);

test('task filters: each value picks the tasks that have it', () => {
  const cases: [Picks, number[]][] = [
    [{ 'created-by': 'team' }, [2]], [{ 'created-by': 'outside' }, [3, 5]], [{ 'created-by': 'bots' }, [4]], [{ 'created-by': 'unknown' }, [1]], [{ 'created-by': '@ada' }, [2]],
    [{ status: 'queued' }, [1]], [{ status: 'running' }, [5]], [{ status: 'owner' }, [4]], [{ status: 'merged' }, [2]], [{ status: 'timed out' }, [3]],
    [{ model: 'gpt' }, [2]], [{ model: 'GPT' }, [2]], [{ model: 'none' }, [1, 5]],
    [{ 'built-by': 'cedarloom' }, [2, 4, 5]], [{ 'built-by': 'others' }, [1, 3]],
    [{ 'work-done': 'build' }, [2]], [{ 'work-done': 'follow-up' }, [2]], [{ 'work-done': 'conflict' }, [2]], [{ 'work-done': 'review' }, [3]], [{ 'work-done': 'fix' }, [4]],
    [{ problem: 'first-checks-red' }, [2]], [{ problem: 'many-fix-rounds' }, [2]], [{ problem: 'waited-for-you' }, [2, 4]], [{ problem: 'reverted' }, [2]],
    [{ agent: 'claude' }, [2, 3, 4]], [{ risk: 'elevated' }, [2]], [{ risk: 'unknown' }, [1, 3, 4, 5]],
    [{ priority: 'p1' }, [2]], [{ priority: 'none' }, [3, 4, 5]], [{ priority: 'unknown' }, [1]], [{ flow: 'builtin/implement-review' }, [2]], [{ flow: 'none' }, [1, 3, 4, 5]],
    [{ search: ' EXPORT ' }, [2]], [{ search: '#12' }, [2]], [{ search: 'o/r#3' }, [3]],
    // Several keep the tasks that have them all.
    [{ agent: 'claude', 'built-by': 'cedarloom' }, [2, 4]], [{ agent: 'claude', 'created-by': 'team', search: 'theme' }, []],
    [{}, [1, 2, 3, 4, 5]],
  ];
  for (const [picks, expected] of cases) assert.deepEqual(numbers(picks), expected, JSON.stringify(picks));
});

test('task filters: the number of tasks per value, a value no task has at 0 where the filter always offers it', () => {
  assert.deepEqual([...countsOf(tasks, 'created-by')], [['team', 1], ['outside', 2], ['bots', 1], ['unknown', 1], ['@ada', 1], ['@dependabot[bot]', 1], ['@rita', 1]]);
  assert.deepEqual([...countsOf(tasks, 'risk')], [['routine', 0], ['elevated', 1], ['critical', 0], ['unknown', 4]]);
  assert.deepEqual([...countsOf(tasks, 'agent')], [['claude', 3], ['codex', 1], ['none', 2]]);
});
