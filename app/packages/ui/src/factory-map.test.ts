import { githubPages } from './fixtures/pages.ts';
import { linksOf } from './github-page.ts';
import { NO_WAITS, QUIET_COUNTS, UNREAD } from '@cedarloom/core/task-samples';
import { expect, it } from 'vitest';
import { ageText, factoryTasks, repoCodes } from './factory-map.ts';
import type { components } from './openapi.d.ts';
import type { FullTask } from './task-measures.ts';

const links = linksOf(
  githubPages('acme/app', 'acme/cedarloom', 'acme/docs', 'acme/field-notes', 'acme/site', 'acme/zebra'),
);

type Schemas = components['schemas'];

const NOW = Date.parse('2026-12-11T14:20:00.000Z');
const hoursAgo = (hours: number): string => new Date(NOW - hours * 3_600_000).toISOString();

const overview: Schemas['WatcherOverview'] = {
  since: hoursAgo(24),
  reads: [],
  actions: null,
  health: {
    running: true,
    pid: 42,
    polled: hoursAgo(0.05),
    began: null,
    beat: null,
    ended: null,
    sessionProvider: 'plain',
    maxWorkers: 4,
  },
  limits: [{ name: 'host', workers: 2, open: 0, starting: 0, maxOpenPullRequests: 10 }],
  inProgress: [
    {
      kind: 'worker',
      repo: 'acme/cedarloom',
      numbers: [10],
      titles: ['Build the map'],
      sessionProvider: 'plain',
      started: hoursAgo(14),
      status: 'running',
      job: 'w1',
      metrics: {},
      lastOutput: hoursAgo(0.5),
    },
    {
      kind: 'worker',
      repo: 'acme/app',
      numbers: [22],
      titles: ['Add filter'],
      sessionProvider: 'plain',
      started: hoursAgo(2),
      status: 'running',
      job: 'w2',
      metrics: {},
      lastOutput: hoursAgo(0.49),
    },
  ],
  pullRequests: [
    {
      repo: 'acme/field-notes',
      number: 31,
      title: 'Fix sync',
      url: 'https://github.com/acme/field-notes/pull/31',
      checks: 'pending',
      botChecks: [],
      mergeState: 'blocked',
      review: null,
      watcher: 'waiting for checks',
      followUps: 0,
      needsOwner: null,
      capped: false,
    },
    {
      repo: 'acme/app',
      number: 25,
      title: 'Choose default',
      url: 'https://github.com/acme/app/pull/25',
      checks: 'success',
      botChecks: [],
      mergeState: 'blocked',
      review: null,
      watcher: null,
      followUps: 1,
      needsOwner: 'question: pick default',
      capped: false,
    },
  ],
  merged: [
    {
      repo: 'acme/cedarloom',
      number: 8,
      title: 'Clean up',
      url: 'https://github.com/acme/cedarloom/pull/8',
      mergedAt: hoursAgo(3),
    },
    {
      repo: 'acme/cedarloom',
      number: 5,
      title: 'Old merge',
      url: 'https://github.com/acme/cedarloom/pull/5',
      mergedAt: hoursAgo(30),
    },
  ],
  held: [],
  ready: [
    {
      repo: 'acme/field-notes',
      issues: [
        {
          number: 40,
          title: 'Offline cache',
          priority: 'cl:p1',
          size: 'M',
          blockers: [],
          blocks: 0,
          blocking: [],
          labels: null,
          assignees: ['ada'],
          hold: false,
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

const emptyPhases: FullTask['phases'] = {
  queued: null,
  claimed: null,
  build: null,
  push: null,
  ci: [],
  review: [],
  fix: [],
  owner: [],
  merge: null,
};

const taskRecords: FullTask[] = [
  {
    repo: 'acme/cedarloom',
    issue: 10,
    pr: null,
    outcome: null,
    start: hoursAgo(14),
    end: null,
    phases: emptyPhases,
    counts: QUIET_COUNTS,
    jobs: [
      {
        kind: 'build',
        step: 'build',
        start: hoursAgo(14),
        agent: 'claude-code',
        outcome: null,
        tokens: null,
        calls: null,
        reason: null,
        ownerWaits: [],
      },
    ],
    score: null,
    shares: { time: {}, tokens: null },
    waits: NO_WAITS,
    ...UNREAD,
  },
];

it('places each task in one state, with its repository code', () => {
  const codes = repoCodes(['acme/cedarloom', 'acme/app', 'acme/field-notes']);
  expect([...codes.entries()]).toEqual([
    ['acme/cedarloom', 'cl'],
    ['acme/app', 'ap'],
    ['acme/field-notes', 'fn'],
  ]);
  const tasks = factoryTasks(overview, { tasks: taskRecords, stuckMinutes: 30, now: NOW, links });
  expect(tasks.map(({ ref, code, state, stuck }) => [ref, code, state, stuck])).toEqual([
    ['acme/field-notes#40', 'fn', 'queued', false],
    ['acme/cedarloom#10', 'cl', 'working', true],
    ['acme/app#22', 'ap', 'working', false],
    ['acme/field-notes#31', 'fn', 'review', false],
    ['acme/app#25', 'ap', 'needs', false],
    ['acme/cedarloom#8', 'cl', 'shipped', false],
  ]);
});

it('stuck: by the last output alone, by the longest silence of the jobs on one task, and unknown without a time or a running watcher', () => {
  const [first, second] = overview.inProgress;
  if (first === undefined || second === undefined) throw new Error('two jobs');
  const of = (change: Partial<Schemas['WatcherOverview']>) => {
    const task = factoryTasks({ ...overview, ...change }, { stuckMinutes: 30, now: NOW, links }).find(
      ({ ref }) => ref === 'acme/cedarloom#10',
    );
    return [task?.state, task?.stuck, task?.silence];
  };
  // 14 hours of work with an output a minute ago.
  const fresh = { ...first, lastOutput: hoursAgo(1 / 60) };
  expect(of({ inProgress: [fresh] })).toEqual(['working', false, 60_000]);
  const beside = { ...first, job: 'w3', started: hoursAgo(1), lastOutput: hoursAgo(0.75) };
  expect(of({ inProgress: [fresh, beside] })).toEqual(['working', true, 2_700_000]);
  expect(of({ inProgress: [{ ...first, lastOutput: null }] })).toEqual(['working', false, 'unknown']);
  expect(of({ health: { ...overview.health, running: false } })).toEqual(['working', false, 'unknown']);
  // A task a person took runs no agent.
  expect(of({ inProgress: [{ ...first, status: 'taken' }] })).toEqual(['working', false, null]);
});

const run = (repo: string, numbers: { issue?: number; pr?: number }, step: string | null) => ({
  runId: `${repo}-${String(numbers.issue ?? numbers.pr)}`.replace('/', '-'),
  repo,
  tracker: null,
  issue: numbers.issue ?? null,
  pr: numbers.pr ?? null,
  risk: null,
  step,
  gates: {},
});

it('run state cell: an open run with an agent at work places its task in working, unless it waits on you or merged', () => {
  const journal: Schemas['RunList'] = {
    runs: [
      run('acme/field-notes', { pr: 31 }, 'follow-up'),
      run('acme/field-notes', { issue: 40 }, 'build'),
      run('acme/app', { issue: 25, pr: 25 }, 'conflict'),
      run('acme/cedarloom', { pr: 8 }, 'review'),
      run('acme/app', { issue: 22 }, null),
    ],
    findings: [],
  };
  const tasks = factoryTasks(overview, { tasks: taskRecords, journal, stuckMinutes: 30, now: NOW, links });
  expect(tasks.map(({ ref, state, stuck }) => [ref, state, stuck])).toEqual([
    ['acme/cedarloom#10', 'working', true],
    ['acme/app#22', 'working', false],
    ['acme/field-notes#31', 'working', false],
    ['acme/field-notes#40', 'working', false],
    ['acme/app#25', 'needs', false],
    ['acme/cedarloom#8', 'shipped', false],
  ]);
});

const stateOf = (journal: Schemas['RunList'] | undefined): string | undefined =>
  factoryTasks(overview, { journal: journal ?? null, stuckMinutes: 30, now: NOW, links }).find(
    ({ ref }) => ref === 'acme/field-notes#31',
  )?.state;

const stateAt = (step: string | null) => stateOf({ runs: [run('acme/field-notes', { pr: 31 }, step)], findings: [] });

it('run state: a follow-up step moves the square from review to working', () => {
  expect([stateAt(null), stateAt('follow-up')]).toEqual(['review', 'working']);
});

const running = (...kinds: string[]) =>
  stateOf({
    runs: [
      {
        ...run('acme/field-notes', { pr: 31 }, 'checks'),
        steps: kinds.map((kind) => ({ step: kind, kind, status: 'running', startedAt: hoursAgo(1), endedAt: null })),
      },
    ],
    findings: [],
  });

it('run state: a running gate leaves the square in review, and a worker beside one moves it', () => {
  expect([running('gate'), running('parallel', 'skill', 'script')]).toEqual(['review', 'working']);
});

it('carries the age, agent record and key of a task', () => {
  expect(ageText(45 * 60_000)).toBe('45m');
  expect(ageText(14 * 3_600_000)).toBe('14h 0m');
  const stuck = factoryTasks(overview, { tasks: taskRecords, stuckMinutes: 30, now: NOW, links }).find(
    ({ ref }) => ref === 'acme/cedarloom#10',
  );
  expect([stuck?.taskId, stuck?.agent, stuck?.url]).toEqual([
    `acme/cedarloom 10 null ${hoursAgo(14)}`,
    'claude-code',
    'https://github.com/acme/cedarloom/issues/10',
  ]);
});
