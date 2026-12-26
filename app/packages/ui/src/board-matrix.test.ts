import { NO_WAITS, QUIET_COUNTS, UNREAD } from '@cedarloom/core/task-samples';
import { createElement } from 'react';
import { expect, it } from 'vitest';
import { api } from './api.ts';
import { Board } from './board.tsx';
import {
  boardMatrix,
  boardRefs,
  defaultMatrixSelection,
  matchesMatrixFilter,
  matrixTaskOf,
  partialMatrix,
} from './board-matrix.ts';
import { BoardMatrix } from './board-matrix.tsx';
import { TASK_STATES } from './factory-map.ts';
import type { components } from './openapi.d.ts';
import { renderView } from './render-view.ts';
import type { Task } from './task-measures.ts';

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
  unreached: [],
  findings: [],
};

const QUIET_JOB = {
  kind: 'build',
  step: 'build',
  outcome: null,
  tokens: null,
  calls: null,
  reason: null,
  ownerWaits: [],
};

const taskRecord = (repo: string, issue: number, started: string, agent: string): Task => ({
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
  shares: { time: {}, tokens: null },
  waits: NO_WAITS,
  ...UNREAD,
});

const taskRecords: Task[] = [taskRecord('acme/cedarloom', 10, hoursAgo(14), 'claude-code')];

const renderBoard = (
  data: { overview: Schemas['WatcherOverview']; queue: Schemas['StartQueue']; todo: Schemas['OwnerSteps'] },
  keptAt: { overview?: number; todo?: number } = {},
): Promise<string> => {
  const ok = new Response(null, { status: 200 });
  const entry = <T>(value: T, at?: number) => ({
    answer: { response: ok, data: value },
    kept: at === undefined ? null : { at, arrived: NOW, failure: null },
  });
  return renderView(
    '/board',
    () => createElement(Board, { client: api() }),
    [
      [['overview'], entry(data.overview, keptAt.overview)],
      [['queue'], entry(data.queue)],
      [['todo'], entry(data.todo, keptAt.todo)],
      [['tasks'], entry({ tasks: taskRecords })],
    ],
    NOW,
  );
};

it('board matrix: the next start of an outside tracker names its own reference and has no GitHub page', () => {
  const outside = { ...queue, starts: queue.starts.map((start) => ({ ...start, issue: 'PROJ-5' })) };
  const { next } = boardMatrix(overview, { queue: outside, tasks: taskRecords, stuckMinutes: 30, now: NOW });
  expect([next?.issue, next?.url]).toEqual(['PROJ-5', null]);
  const tracked = { ...queue, starts: queue.starts.map((start) => ({ ...start, issue: 'grp/proj#5' })) };
  expect(
    boardMatrix(overview, { queue: tracked, tasks: taskRecords, stuckMinutes: 30, now: NOW }).next?.url,
  ).toBeNull();
});

// A review run of acme/app#20 and an outside tracker's run.
const journal: Schemas['RunList'] = {
  runs: [
    {
      runId: 'r1',
      repo: 'acme/app',
      tracker: null,
      issue: null,
      pr: 20,
      template: 'review',
      risk: 'high',
      step: 'review',
      gates: {},
    },
    // An outside tracker's issue 25 is not acme/app#25.
    {
      runId: 'r2',
      repo: 'acme/app',
      tracker: 'PROJ',
      issue: 25,
      pr: null,
      template: 'build',
      risk: 'medium',
      step: 'build',
      gates: {},
    },
  ],
  findings: [],
};
// A held flow step without a number holds the first place.
const step = {
  class: 'flow',
  source: 'flow',
  repo: 'acme/app',
  number: null,
  issue: null,
  title: 'step',
  priority: 'normal',
  held: 'not picked: worker cap',
};
it("board matrix task: a ready task carries its rank, size and place among the held starts, a pull request its checks and an open run's flow", () => {
  const data = boardMatrix(overview, {
    queue: { ...queue, starts: [step, ...queue.starts] },
    tasks: taskRecords,
    journal,
    stuckMinutes: 30,
    now: NOW,
  });
  const ready = matrixTaskOf(data, 'ACME/cedarloom', 30);
  expect([ready?.priority, ready?.size, ready?.position, ready?.blockers.map(({ ref }) => ref)]).toEqual([
    'cl:p1',
    'S',
    3,
    ['#10'],
  ]);
  const pull = matrixTaskOf(data, 'acme/app', 20);
  expect([pull?.pull, pull?.run, pull?.position]).toEqual([
    { checks: 'pending', mergeState: 'blocked', review: null },
    { template: 'review', step: 'review', risk: 'high', chainOf: null, next: [], parentRunId: null },
    null,
  ]);
  expect(matrixTaskOf(data, 'acme/app', 25)?.run).toBeNull();
  expect(matrixTaskOf(data, 'acme/app', 99)).toBeUndefined();
});

it('board matrix: renders a row per repository, all five state columns, legend totals, filters and a totals row', async () => {
  const data = boardMatrix(overview, { queue, tasks: taskRecords, stuckMinutes: 30, now: NOW });
  expect(data.rows.map(({ repo, code, total }) => [repo, code, total])).toEqual([
    ['acme/app', 'ap', 4],
    ['acme/cedarloom', 'cl', 3],
  ]);
  expect(data.totals).toEqual({ queued: 2, working: 2, review: 1, needs: 1, shipped: 1 });
  expect(data.doneOlder).toBe(1);
  expect(data.slots).toEqual({ workers: 2, max: 5 });
  expect(data.next?.url).toBe('https://github.com/acme/app/issues/25');
  expect(boardRefs(overview, queue, [])).toContain('acme/cedarloom');

  const html = await renderBoard({ overview, queue, todo: { steps: [], reads: [], findings: [] } });
  expect(html).toContain('role="table"');
  expect(html).toContain('aria-label="Tasks by project and state"');
  expect(html).toContain('Project');
  expect(html).toContain('Ready');
  expect(html).toContain('Working');
  expect(html).toContain('In review');
  expect(html).toContain('Needs you');
  expect(html).toContain('Merged, 24 h');
  expect(html).toContain('data-highlight="true"');
  expect(html).toContain('Needs you 1');
  expect(html).toContain('Stuck');
  expect(html).toContain('matrix-foot-label">All<');
  expect(html).toContain('href="/tasks?status=merged"');
  expect(html).toContain('Show 1 more in Tasks');
});

it('board matrix squares: renders each cell count and one shape per task, with stuck work marked', async () => {
  const data = boardMatrix(overview, { queue, tasks: taskRecords, stuckMinutes: 30, now: NOW });
  const workingStuck = data.rows.find(({ repo }) => repo === 'acme/cedarloom')?.cells.working[0];
  const needsTask = data.rows.find(({ repo }) => repo === 'acme/cedarloom')?.cells.needs[0];
  expect(workingStuck?.stuck).toBe(true);
  expect(workingStuck && matchesMatrixFilter(workingStuck, 'stuck')).toBe(true);
  expect(workingStuck && matchesMatrixFilter(workingStuck, 'needs')).toBe(false);
  expect(needsTask && matchesMatrixFilter(needsTask, 'needs')).toBe(true);
  expect(needsTask && matchesMatrixFilter(needsTask, 'all')).toBe(true);

  const html = await renderView('/board', () => createElement(BoardMatrix, { data, client: api() }), [], NOW);
  // Every matrix cell square uses the shared 12px TaskSquare (size="sm") and stuck work carries data-stuck="true".
  expect(html).toContain('class="task-square" data-state="queued" data-size="sm"');
  expect(html).toContain('class="task-square" data-state="working" data-size="sm" data-stuck="true"');
  expect(html).toContain('class="task-square" data-state="review" data-size="sm"');
  expect(html).toContain('class="task-square" data-state="needs" data-size="sm"');
  expect(html).toContain('class="task-square" data-state="shipped" data-size="sm"');
  // Empty cells show an en-dash alongside their accessible zero count.
  expect(html).toContain('data-empty="true">–<');
  expect(html).toContain('acme/app, Needs you: 0');
});

it('board matrix panel: selects a cell and lists each task with its details link, state action and cap controls', async () => {
  const data = boardMatrix(overview, { queue, tasks: taskRecords, stuckMinutes: 30, now: NOW });
  // Default selection prefers the first cell with Needs you tasks.
  expect(defaultMatrixSelection(data.rows)).toEqual({ repo: 'acme/cedarloom', state: 'needs' });
  expect(defaultMatrixSelection([])).toBeNull();

  // Selecting the Needs you cell lists the capped PR with Decide, Details and Approve more usage.
  const needsHtml = await renderView(
    '/board',
    () =>
      createElement(BoardMatrix, { data, client: api(), initialSelection: { repo: 'acme/cedarloom', state: 'needs' } }),
    [],
    NOW,
  );
  expect(needsHtml).toContain('cedarloom · Needs you');
  expect(needsHtml).toContain('#18');
  expect(needsHtml).toContain('Approve the schema migration');
  expect(needsHtml).toContain('Decide');
  expect(needsHtml).toContain('Details');
  expect(needsHtml).toContain('https://github.com/acme/cedarloom/pull/18');
  expect(needsHtml).toContain('Approve more usage for acme/cedarloom#18');

  // Selecting the Working cell with a matched tasks.jsonl record links Details to /tasks/$taskId and shows its token meter.
  const workingHtml = await renderView(
    '/board',
    () =>
      createElement(BoardMatrix, {
        data,
        client: api(),
        initialSelection: { repo: 'acme/cedarloom', state: 'working' },
      }),
    [],
    NOW,
  );
  expect(workingHtml).toContain('cedarloom · Working');
  expect(workingHtml).toContain('Watch');
  expect(workingHtml).toContain('claude-code · 14h 0m · Stuck, silent 47 min');
  expect(workingHtml).toContain('/tasks/acme%2Fcedarloom%2010%20null%202026-11-19T04%3A00%3A00.000Z');
  expect(workingHtml).toContain('Tokens 1.3M of 2M');

  // Selecting a Ready cell lists Start now linking to Queue plus blockers / unblock badge.
  const readyHtml = await renderView(
    '/board',
    () => createElement(BoardMatrix, { data, client: api(), initialSelection: { repo: 'acme/app', state: 'queued' } }),
    [],
    NOW,
  );
  expect(readyHtml).toContain('app · Ready');
  expect(readyHtml).toContain('Start now');
  expect(readyHtml).toContain('href="/board?tab=queue"');
  expect(readyHtml).toContain('Unblocks 2 issues');
});

const duplicatedQueue: Schemas['StartQueue'] = {
  ...queue,
  starts: [
    {
      class: 'follow-up',
      source: 'follow-up',
      repo: 'ACME/App',
      number: 20,
      issue: null,
      title: 'Review the queue table',
      priority: 'normal',
      held: 'follow-up held: checks running',
    },
    {
      class: 'follow-up',
      source: 'follow-up',
      repo: 'ACME/CedarLoom',
      number: 18,
      issue: null,
      title: 'Approve the schema migration',
      priority: 'normal',
      held: 'follow-up held: needs owner',
    },
    ...queue.starts,
  ],
};

const duplicatedOverview: Schemas['WatcherOverview'] = {
  ...overview,
  ready: [
    ...overview.ready,
    {
      repo: 'ACME/CedarLoom',
      issues: [
        {
          number: 10,
          title: 'Stabilize the watcher loop',
          priority: null,
          size: 'M',
          blockers: [],
          blocks: 0,
          blocking: [],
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
  merged: [
    ...overview.merged,
    {
      repo: 'ACME/App',
      number: 20,
      title: 'Review the queue table',
      url: 'https://github.com/acme/app/pull/20',
      mergedAt: hoursAgo(1),
    },
  ],
};

it('board matrix one cell: places every task in exactly one cell even across mixed-case duplicates in overview and queue', () => {
  const data = boardMatrix(duplicatedOverview, {
    queue: duplicatedQueue,
    tasks: taskRecords,
    stuckMinutes: 30,
    now: NOW,
  });
  const seen = new Map<string, string[]>();
  for (const row of data.rows) {
    for (const state of TASK_STATES) {
      for (const task of row.cells[state]) {
        const id = `${task.repo}#${String(task.number)}`.toLowerCase();
        seen.set(id, [...(seen.get(id) ?? []), `${row.repo}:${state}`]);
      }
    }
  }
  expect(seen.get('acme/app#20')).toEqual(['acme/app:review']);
  expect(seen.get('acme/cedarloom#18')).toEqual(['acme/cedarloom:needs']);
  expect(seen.get('acme/cedarloom#10')).toEqual(['acme/cedarloom:working']);
  expect(data.rows.map(({ repo }) => repo)).toEqual(['acme/app', 'acme/cedarloom']);
  for (const locations of seen.values()) expect(locations).toHaveLength(1);
});

it('board rows first: the task records give the merged pull requests, without a total, and no row moves when GitHub gives more', () => {
  const merged = {
    ...taskRecord('acme/cedarloom', 41, hoursAgo(5), 'codex'),
    pr: 41,
    outcome: 'merged',
    end: hoursAgo(3),
  };
  const first = partialMatrix({ ...overview, merged: [] }, { queue, tasks: [merged], stuckMinutes: 30, now: NOW });
  expect(matrixTaskOf(first, 'acme/cedarloom', 41)?.state).toBe('shipped');
  expect(first.totals.shipped).toBeNull();
  const more = [50, 51, 52, 53, 54, 55].map((number) => ({
    repo: 'acme/cedarloom',
    number,
    title: 'Merged by hand',
    url: 'https://github.com/acme/cedarloom/pulls',
    mergedAt: hoursAgo(1),
  }));
  const all = boardMatrix({ ...overview, merged: more }, { queue, tasks: [merged], stuckMinutes: 30, now: NOW });
  expect(first.rows.map(({ repo }) => repo)).toEqual(['acme/app', 'acme/cedarloom']);
  expect(all.rows.map(({ repo }) => repo)).toEqual(['acme/app', 'acme/cedarloom']);
});

it('board matrix hold: a queued task carries the logins it is assigned to and whether its start is held', () => {
  const data = boardMatrix(overview, { queue, tasks: taskRecords, stuckMinutes: 30, now: NOW });
  const held = matrixTaskOf(data, 'acme/cedarloom', 30);
  expect([held?.assignees, held?.hold]).toEqual([['ada', 'bo'], true]);
  const other = matrixTaskOf(data, 'acme/app', 25);
  expect([other?.assignees, other?.hold]).toEqual([[], null]);
});

it('board last read once: prints the last read notice once even when overview and owner steps both come from memory', async () => {
  const threeMinutesAgo = NOW - 3 * 60_000;
  const html = await renderBoard(
    { overview, queue, todo: { steps: [], reads: [], findings: [] } },
    { overview: threeMinutesAgo, todo: threeMinutesAgo },
  );
  expect(html.match(/From the last read,/g)).toHaveLength(1);
});
