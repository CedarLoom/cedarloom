import { createElement } from 'react';
import { expect, it } from 'vitest';
import {
  ageText,
  factoryRepoKeys,
  factoryTasks,
  factoryTotals,
  matchesFactoryFilter,
  repoCodes,
} from './factory-map.ts';
import { FactoryMap } from './factory-map.tsx';
import type { components } from './openapi.d.ts';
import { renderView } from './render-view.ts';
import type { Task } from './task-measures.ts';

type Schemas = components['schemas'];

const NOW = Date.parse('2026-12-11T14:20:00.000Z');
const hoursAgo = (hours: number): string => new Date(NOW - hours * 3_600_000).toISOString();

const overview: Schemas['WatcherOverview'] = {
  since: hoursAgo(24),
  health: { running: true, pid: 42, polled: hoursAgo(0.05), ended: null, sessionProvider: 'plain', maxWorkers: 4 },
  limits: [{ name: 'host', workers: 2 }],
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
    },
  ],
  pullRequests: [
    {
      repo: 'acme/field-notes',
      number: 31,
      title: 'Fix sync',
      url: 'https://github.com/acme/field-notes/pull/31',
      checks: 'pending',
      mergeState: 'blocked',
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
      mergeState: 'blocked',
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
      issues: [{ number: 40, title: 'Offline cache', priority: 'cl:p1', size: 'M', blockers: [], blocks: 0 }],
    },
  ],
  next: [],
  findings: [],
};

const emptyPhases: Task['phases'] = {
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

const taskRecords: Task[] = [
  {
    repo: 'acme/cedarloom',
    issue: 10,
    pr: null,
    outcome: null,
    start: hoursAgo(14),
    end: null,
    phases: emptyPhases,
    counts: { ciRed: null, ciGreen: null, findings: null, followUps: 0, conflicts: 0, questions: null },
    jobs: [{ kind: 'build', agent: 'claude-code', outcome: null, tokens: null, calls: null, reason: null }],
    score: null,
    shares: { time: {}, tokens: null },
    waits: null,
  },
];

it('home factory map: renders repository codes, legend, filters, repository key and totals', async () => {
  const codes = repoCodes(['acme/cedarloom', 'acme/app', 'acme/field-notes']);
  expect([...codes.entries()]).toEqual([
    ['acme/cedarloom', 'cl'],
    ['acme/app', 'ap'],
    ['acme/field-notes', 'fn'],
  ]);
  const tasks = factoryTasks(overview, { tasks: taskRecords, now: NOW });
  expect(tasks.map(({ ref, code, state, stuck }) => [ref, code, state, stuck])).toEqual([
    ['acme/field-notes#40', 'fn', 'queued', false],
    ['acme/cedarloom#10', 'cl', 'working', true],
    ['acme/app#22', 'ap', 'working', false],
    ['acme/field-notes#31', 'fn', 'review', false],
    ['acme/app#25', 'ap', 'needs', false],
    ['acme/cedarloom#8', 'cl', 'shipped', false],
  ]);
  expect(factoryRepoKeys(tasks).map(({ shortRepo, code, count }) => [shortRepo, code, count])).toEqual([
    ['app', 'ap', 2],
    ['cedarloom', 'cl', 2],
    ['field-notes', 'fn', 2],
  ]);
  expect(factoryTotals(tasks, null)).toEqual({ total: 6, active: 3, needs: 1, stuck: 1, shipped: 1 });
  expect(factoryTotals(tasks, 'acme/cedarloom')).toEqual({ total: 2, active: 1, needs: 0, stuck: 1, shipped: 1 });
  expect(tasks.filter((task) => matchesFactoryFilter(task, 'working')).map(({ ref }) => ref)).toEqual([
    'acme/cedarloom#10',
    'acme/app#22',
    'acme/field-notes#31',
  ]);
  expect(tasks.filter((task) => matchesFactoryFilter(task, 'stuck')).map(({ ref }) => ref)).toEqual([
    'acme/cedarloom#10',
  ]);

  const html = await renderView('/', () => createElement(FactoryMap, { overview, tasks: taskRecords }), [], NOW);
  expect(html).toContain('6 tasks across 3 repositories, one square per task');
  expect(html).toContain('Needs you 1');
  expect(html).toContain('Queued');
  expect(html).toContain('In review');
  expect(html).toContain('Waiting on you');
  expect(html).toContain('Shipped 24h');
  expect(html).toContain('Stuck over 12h');
  expect(html).toContain('Repositories');
  expect(html).toContain('field-notes');
  expect(html).toContain('All repositories. Pick one to focus it.');
});

it('home factory map card: shows repository, number, state, agent, age and details link for the active square', async () => {
  expect(ageText(45 * 60_000)).toBe('45m');
  expect(ageText(14 * 3_600_000)).toBe('14h 0m');
  const tasks = factoryTasks(overview, { tasks: taskRecords, now: NOW });
  const stuck = tasks.find(({ ref }) => ref === 'acme/cedarloom#10') ?? null;
  expect(stuck?.taskId).toBe(`acme/cedarloom 10 null ${hoursAgo(14)}`);
  const html = await renderView(
    '/',
    () => createElement(FactoryMap, { overview, tasks: taskRecords, initialActive: stuck }),
    [],
    NOW,
  );
  expect(html).toContain('acme/cedarloom#10');
  expect(html).toContain('Build the map');
  expect(html).toContain('Working · stuck');
  expect(html).toContain('claude-code · for 14h 0m');
  expect(html).toContain('Open details');
  expect(html).toContain('/tasks/acme%2Fcedarloom%2010%20null%20');
  expect(html).toContain('href="https://github.com/acme/cedarloom/issues/10"');
});

it('home factory map shapes: marks each state with its own shape attribute and rings stuck work over 12 hours', async () => {
  const html = await renderView('/', () => createElement(FactoryMap, { overview, tasks: taskRecords }), [], NOW);
  expect(html).toContain('data-state="queued"');
  expect(html).toContain('data-state="working"');
  expect(html).toContain('data-state="review"');
  expect(html).toContain('data-state="needs"');
  expect(html).toContain('data-state="shipped"');
  // One stuck square in the grid plus the stuck legend swatch.
  expect(html.match(/data-stuck="true"/g)).toHaveLength(2);
  // Two-letter repository codes render below the squares.
  expect(html).toContain('>cl<');
  expect(html).toContain('>ap<');
  expect(html).toContain('>fn<');
});
