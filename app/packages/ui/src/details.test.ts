import { findTaskForRef } from '@cedarloom/core';
import { UNREAD } from '@cedarloom/core/task-samples';
import { describe, expect, it } from 'vitest';
import { githubPages } from './fixtures/pages.ts';
import { linksOf } from './github-page.ts';
import type { components } from './openapi.d.ts';
import { heldDetail, mishapDetail, toolCallDetail } from './row-details.ts';
import { matchingRubricFailures, scorePartsOf, taskPageLinks } from './score-parts.ts';
import type { FullTask } from './task-measures.ts';

const links = linksOf(
  githubPages('acme/app', 'acme/cedarloom', 'acme/docs', 'acme/field-notes', 'acme/site', 'acme/zebra'),
);

const iso = (hourOffset: number): string => new Date(Date.UTC(2026, 11, 3, hourOffset)).toISOString();
const range = (startHour: number, endHour: number) => ({ start: iso(startHour), end: iso(endHour) });

const scoredTask: FullTask = {
  repo: 'acme/site',
  issue: 7,
  pr: 9,
  outcome: 'merged',
  start: iso(0),
  end: iso(10),
  phases: {
    queued: null,
    claimed: range(0, 2),
    build: range(0, 2),
    push: range(2, 3),
    ci: [
      { ...range(2, 3), result: 'red' },
      { ...range(7, 8), result: 'green' },
    ],
    review: [range(2, 4)],
    fix: [range(5, 7)],
    owner: [range(8, 9)],
    merge: range(8, 10),
  },
  counts: {
    ciRed: 1,
    ciGreen: 1,
    findings: { blocking: 1, important: 2, minor: 0 },
    followUps: 1,
    conflicts: 1,
    questions: 1,
  },
  jobs: [
    {
      kind: 'build',
      step: 'build',
      start: '2026-12-08T08:00:00.000Z',
      agent: 'codex',
      outcome: 'merged',
      tokens: [
        { model: 'gpt-6', account: null, input_tokens: 200_000, output_tokens: 50_000, cache_creation_input_tokens: 0 },
      ],
      calls: { failed: 3, repeated: 2 },
      reason: null,
      ownerWaits: [],
    },
    {
      kind: 'follow-up',
      step: 'follow-up',
      start: '2026-12-08T08:00:00.000Z',
      agent: 'codex',
      outcome: 'merged',
      tokens: [
        { model: 'gpt-6', account: null, input_tokens: 80_000, output_tokens: 20_000, cache_creation_input_tokens: 0 },
      ],
      calls: { failed: 1, repeated: 0 },
      reason: null,
      ownerWaits: [],
    },
  ],
  score: 57,
  shares: {
    time: { build: 0.2, review: 0.2, fix: 0.2, ci: 0.2, owner: 0.1, merge: 0.1 },
    tokens: { build: 0.71, fix: 0.29 },
  },
  waits: { queue: 0, owner: 1, ci: 2, limit: 0 },
  ...UNREAD,
};

const failedTask: FullTask = {
  ...scoredTask,
  outcome: 'failed',
  pr: null,
  jobs: [
    {
      kind: 'build',
      step: 'build',
      start: '2026-12-08T08:00:00.000Z',
      agent: 'codex',
      outcome: 'failed',
      tokens: null,
      calls: null,
      reason: { class: 'no result', text: 'ended failed without a pull request' },
      ownerWaits: [],
    },
  ],
};

const rubricFailed: components['schemas']['RubricScores']['failed'] = [
  {
    at: iso(9),
    scorer: 'efficiency',
    label: 'wasteful',
    score: 0,
    reason: 'Ran the same failing check six times.',
    repo: 'acme/site',
    issue: 7,
    pr: 9,
    job: 'job-1',
    judged: true,
    wrong: false,
  },
  {
    at: iso(9),
    scorer: 'efficiency',
    label: 'wasteful',
    score: 0,
    reason: 'Other task.',
    repo: 'acme/app',
    issue: 99,
    pr: null,
    job: 'job-1',
    judged: true,
    wrong: false,
  },
];

describe('details scored task', () => {
  it('derives score parts and reasons behind each part', () => {
    expect(scorePartsOf(scoredTask)).toEqual([
      { part: 'outcome', status: 'ok', reasons: [{ code: 'outcome', outcome: 'merged', failure: null }] },
      {
        part: 'rounds',
        status: 'deducted',
        reasons: [
          { code: 'ci_red', count: 1, green: 1 },
          { code: 'findings', blocking: 1, important: 2, minor: 0 },
          { code: 'follow_ups', followUps: 1, conflicts: 1, questions: 1 },
        ],
      },
      {
        part: 'time',
        status: 'deducted',
        reasons: [
          { code: 'time_cost', phases: ['build', 'review', 'fix', 'merge'], hours: 10 },
          { code: 'time_waits', queue: 0, owner: 1, ci: 2, limit: 0 },
        ],
      },
      { part: 'tokens', status: 'ok', reasons: [{ code: 'tokens', total: 350_000, build: 250_000, fix: 100_000 }] },
      { part: 'efficiency', status: 'deducted', reasons: [{ code: 'tool_calls', failed: 4, repeated: 2 }] },
    ]);
  });

  it('captures failure reasons, phases, pull request match and rubric judge failures', () => {
    expect(scorePartsOf(failedTask)[0]).toEqual({
      part: 'outcome',
      status: 'deducted',
      reasons: [{ code: 'outcome', outcome: 'failed', failure: 'ended failed without a pull request' }],
    });
    const matched = findTaskForRef([failedTask, scoredTask], { repo: 'ACME/SITE', issue: 7, pr: 9 });
    expect(matched?.pr).toBe(9);
    expect(matched?.phases.ci).toHaveLength(2);
    expect(matchingRubricFailures({ repo: 'acme/site', issue: 7, pr: 9 }, rubricFailed)).toHaveLength(1);
    expect(matchingRubricFailures({ repo: 'acme/site', issue: 7, pr: 9 }, rubricFailed)[0]?.reason).toBe(
      'Ran the same failing check six times.',
    );
  });
});

const mishapCauses: components['schemas']['MishapLog']['causes'] = [
  {
    slug: 'flaky-test',
    kind: 'failure',
    status: 'accepted',
    status_date: '2026-11-20',
    places: [
      { date: '2026-12-08', repo: 'acme/site' },
      { date: '2026-12-09', repo: 'acme/site' },
      { date: '2026-12-10', repo: 'acme/app' },
    ],
  },
];

const overviewFixture: components['schemas']['WatcherOverview'] = {
  since: iso(0),
  reads: [],
  health: {
    running: true,
    pid: 10,
    polled: iso(1),
    began: null,
    beat: null,
    ended: null,
    sessionProvider: 'plain',
    maxWorkers: 2,
  },
  limits: [],
  actions: null,
  inProgress: [],
  pullRequests: [],
  merged: [],
  held: [
    { at: 'acme/site#14', time: iso(2), reason: 'not picked: blocked by acme/site#12' },
    { at: 'acme/app#20', time: iso(3), reason: 'not picked: worker cap reached' },
  ],
  ready: [
    {
      repo: 'acme/site',
      issues: [
        {
          number: 14,
          title: 'Sort the list',
          priority: 'cl:p1',
          size: 'S',
          blockers: ['#12'],
          blocks: 2,
          blocking: ['#900', '#901'],
          labels: null,
          assignees: null,
          hold: null,
          risk: null,
          goal: null,
          done: null,
        },
      ],
    },
  ],
  next: [
    {
      class: 'issue',
      source: 'ready',
      repo: 'acme/site',
      number: 14,
      issue: 'acme/site#14',
      title: 'Sort the list',
      priority: 'cl:p1',
      held: 'blocked by #12',
    },
  ],
  findings: [],
};

const reportCalls: components['schemas']['Report']['calls'] = [
  {
    repo: 'acme/site',
    kind: 'tool',
    name: 'Grep',
    agent: 'codex',
    count: 12,
    errors: 2,
    sessions: 3,
    repeats: 2,
    days: [
      { day: '2026-12-03', count: 7, errors: 1 },
      { day: '2026-12-04', count: 5, errors: 1 },
    ],
  },
  {
    repo: 'acme/docs',
    kind: 'tool',
    name: 'Grep',
    agent: 'codex',
    count: 4,
    errors: 2,
    sessions: 1,
    repeats: 0,
    days: [{ day: '2026-12-04', count: 4, errors: 2 }],
  },
];

describe('details other rows', () => {
  it('builds details for a mishap, a held start and a tools table row from CLI data', () => {
    const mishap = mishapDetail(
      mishapCauses,
      'flaky-test',
      [
        {
          repo: null,
          cause: 'flaky-test',
          surface: 'tests',
          runs: 3,
          severity: 2,
          score: 6,
          proposal: true,
          reason: 'Repeated test failures across repos',
          issue: { number: 44, url: 'https://github.com/acme/site/issues/44', state: 'open' },
        },
      ],
      { today: '2026-12-10', links },
    );
    expect(mishap?.row.total).toBe(3);
    expect(mishap?.repos).toEqual([
      { repo: 'acme/site', url: 'https://github.com/acme/site', count: 2 },
      { repo: 'acme/app', url: 'https://github.com/acme/app', count: 1 },
    ]);
    expect(mishap?.sightings.map(({ date }) => date)).toEqual(['2026-12-10', '2026-12-09', '2026-12-08']);
    expect(mishap?.improvement?.reason).toBe('Repeated test failures across repos');

    const held = heldDetail(
      {
        overview: overviewFixture,
        queue: null,
        logs: [{ time: iso(2), level: 'info', ref: 'acme/site#14', text: 'held: blocked by acme/site#12' }],
      },
      { at: 'acme/site#14', time: iso(2), reason: 'not picked: blocked by acme/site#12' },
      links,
    );
    expect(held.ready?.title).toBe('Sort the list');
    expect(held.ready?.blockers).toEqual([{ ref: 'acme/site#12', url: 'https://github.com/acme/site/issues/12' }]);
    expect(held.starts).toHaveLength(1);
    expect(held.logs).toHaveLength(1);

    const tool = toolCallDetail(reportCalls, { kind: 'tool', name: 'Grep', agent: 'codex' }, links);
    expect(tool).toMatchObject({ count: 16, errors: 4, errorRate: 0.25, sessions: 4, repeats: 2 });
    expect(tool.days).toEqual([
      { day: '2026-12-03', count: 7, errors: 1 },
      { day: '2026-12-04', count: 9, errors: 3 },
    ]);
  });
});

describe('details github link', () => {
  it('keeps GitHub links for scored tasks, mishaps, held starts and tool rows', () => {
    expect(taskPageLinks(links, { repo: 'acme/site', issue: 7, pr: 9 })).toEqual({
      repo: 'https://github.com/acme/site',
      issue: 'https://github.com/acme/site/issues/7',
      pr: 'https://github.com/acme/site/pull/9',
    });

    const mishap = mishapDetail(
      mishapCauses,
      'flaky-test',
      [
        {
          repo: null,
          cause: 'flaky-test',
          surface: 'tests',
          runs: 3,
          severity: 2,
          score: 6,
          proposal: true,
          reason: 'Repeated test failures',
          issue: { number: 44, url: 'https://github.com/acme/site/issues/44', state: 'open' },
        },
      ],
      { today: '2026-12-10', links },
    );
    expect(mishap?.githubUrl).toBe('https://github.com/acme/site/issues/44');

    const held = heldDetail({ overview: overviewFixture, queue: null, logs: [] }, { at: 'acme/site#14' }, links);
    expect(held.githubUrl).toBe('https://github.com/acme/site/issues/14');
    expect(held.held[0]?.url).toBe('https://github.com/acme/site/issues/14');

    const tool = toolCallDetail(reportCalls, { kind: 'tool', name: 'Grep', agent: 'codex' }, links);
    expect(tool.githubUrl).toBe('https://github.com/acme/site');
    expect(tool.repos.map(({ url }) => url)).toEqual(['https://github.com/acme/site', 'https://github.com/acme/docs']);
  });
});
