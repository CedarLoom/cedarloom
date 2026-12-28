import { githubPages } from './fixtures/pages.ts';
import { linksOf } from './github-page.ts';
import { NO_WAITS, QUIET_COUNTS, UNREAD } from '@cedarloom/core/task-samples';
import { expect, it } from 'vitest';
import { boardMatrix } from './board-matrix.ts';
import type { components } from './openapi.d.ts';
import type { FullTask } from './task-measures.ts';

const links = linksOf(
  githubPages('acme/app', 'acme/cedarloom', 'acme/docs', 'acme/field-notes', 'acme/site', 'acme/zebra'),
);

type Schemas = components['schemas'];

const NOW = Date.parse('2026-11-19T18:00:00Z');
const hoursAgo = (hours: number): string => new Date(NOW - hours * 3_600_000).toISOString();

const pullBase = { checks: 'pending', botChecks: [], mergeState: 'blocked', review: null, watcher: null };
const overview: Schemas['WatcherOverview'] = {
  since: hoursAgo(24),
  reads: [],
  health: {
    running: true,
    pid: 4242,
    polled: null,
    began: null,
    beat: null,
    ended: null,
    sessionProvider: 'plain',
    maxWorkers: 5,
  },
  limits: [{ name: 'host', workers: 2, open: 0, starting: 0, maxOpenPullRequests: 10 }],
  actions: null,
  inProgress: [
    {
      kind: 'worker',
      repo: 'acme/cedarloom',
      numbers: [10],
      titles: ['Stabilize the watcher loop'],
      sessionProvider: 'plain',
      started: hoursAgo(14),
      status: 'running',
      job: 'w-stuck',
      metrics: { tokens: { used: 1_250_000, cap: 2_000_000 } },
      lastOutput: hoursAgo(47 / 60),
    },
    {
      kind: 'worker',
      repo: 'acme/app',
      numbers: [22],
      titles: ['Add the matrix layout'],
      sessionProvider: 'plain',
      started: hoursAgo(2),
      status: 'running',
      job: 'w-active',
      metrics: { tokens: { used: 400_000, cap: null } },
      lastOutput: null,
    },
  ],
  pullRequests: [
    {
      ...pullBase,
      repo: 'acme/app',
      number: 20,
      title: 'Review the queue table',
      url: 'https://github.com/acme/app/pull/20',
      followUps: 0,
      needsOwner: null,
      capped: false,
    },
    {
      ...pullBase,
      repo: 'acme/cedarloom',
      number: 18,
      title: 'Approve the schema migration',
      url: 'https://github.com/acme/cedarloom/pull/18',
      followUps: 1,
      needsOwner: 'needs owner decision',
      capped: true,
    },
  ],
  merged: [
    {
      repo: 'acme/app',
      number: 15,
      title: 'Ship the header badge',
      url: 'https://github.com/acme/app/pull/15',
      mergedAt: hoursAgo(3),
    },
    {
      repo: 'acme/docs',
      number: 4,
      title: 'Old merged pull',
      url: 'https://github.com/acme/docs/pull/4',
      mergedAt: hoursAgo(30),
    },
  ],
  held: [],
  ready: [
    {
      repo: 'acme/cedarloom',
      issues: [
        {
          number: 30,
          title: 'Sort ready items',
          priority: 'cl:p1',
          size: 'S',
          blockers: ['#10'],
          blocks: 0,
          blocking: [],
          labels: null,
          assignees: ['ada', 'bo'],
          hold: true,
          risk: null,
          goal: null,
          done: null,
        },
      ],
    },
    {
      repo: 'acme/app',
      issues: [
        {
          number: 25,
          title: 'Cache queue answers',
          priority: 'cl:p2',
          size: 'M',
          blockers: [],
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
  next: [],
  findings: [],
};

const queue: Schemas['StartQueue'] = {
  starts: [
    {
      class: 'ready',
      source: 'label',
      repo: 'acme/app',
      number: 25,
      issue: 'acme/app#25',
      title: 'Cache queue answers',
      priority: 'normal',
      held: 'not picked: worker cap',
    },
    {
      class: 'ready',
      source: 'label',
      repo: 'acme/cedarloom',
      number: 30,
      issue: 'acme/cedarloom#30',
      title: 'Sort ready items',
      priority: 'normal',
      held: 'not picked: blocked by #10',
    },
  ],
  queue: [],
  unreached: [],
  findings: [],
};

const QUIET_JOB = {
  kind: 'build',
  step: 'build',
  outcome: null,
  tokens: null,
  cost_usd: null,
  calls: null,
  reason: null,
  ownerWaits: [],
};

const taskRecord = (repo: string, issue: number, started: string, agent: string): FullTask => ({
  repo,
  issue,
  pr: null,
  outcome: null,
  start: started,
  end: null,
  phases: { queued: null, claimed: null, build: null, push: null, ci: [], review: [], fix: [], owner: [], merge: null },
  counts: QUIET_COUNTS,
  jobs: [{ ...QUIET_JOB, start: started, agent }],
  score: null,
  cost_usd: null,
  shares: { time: {}, tokens: null },
  waits: NO_WAITS,
  ...UNREAD,
});

const taskRecords: FullTask[] = [taskRecord('acme/cedarloom', 10, hoursAgo(14), 'claude-code')];

it('board matrix: the next start of an outside tracker names its own reference and has no GitHub page', () => {
  const outside = { ...queue, starts: queue.starts.map((start) => ({ ...start, issue: 'PROJ-5' })) };
  const { next } = boardMatrix(overview, { queue: outside, tasks: taskRecords, stuckMinutes: 30, now: NOW, links });
  expect([next?.issue, next?.url]).toEqual(['PROJ-5', null]);
  const tracked = { ...queue, starts: queue.starts.map((start) => Object.assign({}, start, { issue: 'grp/proj#5' })) };
  expect(
    boardMatrix(overview, { queue: tracked, tasks: taskRecords, stuckMinutes: 30, now: NOW, links }).next?.url,
  ).toBeNull();
});
