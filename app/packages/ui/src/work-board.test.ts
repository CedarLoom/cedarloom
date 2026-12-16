import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { api } from './api.ts';
import { Board } from './board.tsx';
import type { components } from './openapi.d.ts';
import { Clock } from './when.tsx';
import { recentDone, repoHue, scopedBoard, workBoard } from './work-board.ts';

type Schemas = components['schemas'];

const job = { sessionProvider: 'plain', status: 'running' };
const pull = { checks: 'pending', mergeState: 'blocked', watcher: null };
const merged = (repo: string, number: number, mergedAt: string) => ({
  repo,
  number,
  title: `Merge ${String(number)}`,
  url: `https://github.com/${repo}/pull/${String(number)}`,
  mergedAt,
});
const overview: Schemas['WatcherOverview'] = {
  since: '2026-11-18T06:00:00Z',
  health: { running: true, pid: 4242, polled: null, ended: null, sessionProvider: 'plain', maxWorkers: 5 },
  limits: [
    { name: 'repo acme/site', workers: 1 },
    { name: 'host', workers: 2 },
  ],
  inProgress: [
    {
      ...job,
      kind: 'coordinator',
      repo: 'acme/site',
      numbers: [12, 13],
      titles: ['Add the export', 'Fix the import'],
      started: '2026-11-19T05:40:00.000Z',
      job: 'c1',
      metrics: { tokens: { used: 1_250_000, cap: 2_000_000 } },
    },
    {
      ...job,
      kind: 'worker',
      repo: 'acme/docs',
      numbers: [5],
      titles: ['Add a search page'],
      started: '2026-11-19T05:50:00.000Z',
      job: 'w1',
      metrics: { tokens: { used: 400_000, cap: null } },
    },
    {
      ...job,
      kind: 'scheduled',
      repo: 'acme/docs',
      numbers: [],
      titles: [],
      schedule: 'tune',
      started: '2026-11-19T05:55:00.000Z',
      job: 's1',
    },
  ],
  pullRequests: [
    {
      ...pull,
      repo: 'acme/site',
      number: 20,
      title: 'Add the export',
      url: 'https://github.com/acme/site/pull/20',
      followUps: 0,
      needsOwner: null,
      capped: false,
    },
    {
      ...pull,
      repo: 'acme/docs',
      number: 8,
      title: 'Fix the links',
      url: 'https://github.com/acme/docs/pull/8',
      followUps: null,
      needsOwner: 'blocked: unresolved review threads',
      capped: true,
    },
  ],
  merged: [merged('acme/docs', 7, '2026-11-19T04:00:00Z'), merged('acme/site', 9, '2026-11-19T03:00:00Z')],
  held: [],
  ready: [
    {
      repo: 'acme/site',
      issues: [
        { number: 12, title: 'Add the export', priority: null, size: 'M', blockers: [], blocks: 1 },
        { number: 14, title: 'Sort the list', priority: 'cl:p1', size: 'S', blockers: ['#12'], blocks: 0 },
        { number: 15, title: 'Name the files', priority: 'cl:p2', size: 'M', blockers: [], blocks: 2 },
      ],
    },
    {
      repo: 'acme/docs',
      issues: [
        { number: 3, title: 'Index the pages', priority: null, size: null, blockers: ['acme/site#15'], blocks: null },
      ],
    },
  ],
  next: [],
  findings: [],
};
const start = (number: number, title: string, held: string | null) => ({
  class: 'ready',
  source: 'label',
  repo: 'acme/site',
  number,
  title,
  priority: 'normal',
  held,
});
const queue: Schemas['StartQueue'] = {
  starts: [
    { ...start(20, 'Add the export', 'follow-up held: its checks run'), class: 'follow-up', source: 'follow-up' },
    start(15, 'Name the files', 'not picked: it waits for room under the worker cap'),
    start(14, 'Sort the list', 'not picked: blocked by acme/site#12'),
    start(12, 'Add the export', null),
    { ...start(12, 'Fix the red branch', null), class: 'fix', source: 'red', number: null },
  ],
  unreached: ['acme/docs#3'],
  findings: [],
};
const NOW = Date.parse('2026-11-19T06:00:00Z');
const board = workBoard(overview, queue, NOW);
const named = (cards: { repo: string; number: number | null }[]): string[] =>
  cards.map(({ repo, number }) => `${repo}#${String(number)}`);

it('work board columns: ready in start order without started, blocked or open pull request starts, then each column in the order of its source', () => {
  expect(named(board.ready)).toEqual(['acme/site#15']);
  expect(board.ready.map(({ position }) => position)).toEqual([1]);
  expect(named(board.blocked)).toEqual(['acme/site#14', 'acme/docs#3']);
  expect(board.progress.map(({ items }) => named(items))).toEqual([
    ['acme/site#12', 'acme/site#13'],
    ['acme/docs#5'],
    [],
  ]);
  expect(named(board.review)).toEqual(['acme/site#20', 'acme/docs#8']);
  expect(named(board.done)).toEqual(['acme/docs#7', 'acme/site#9']);
  expect(board.doneRest).toEqual([]);
  expect([board.ready, board.progress, board.review, board.done].map((column) => column.length)).toEqual([1, 3, 2, 2]);
});

it("work board card: rank, size, blockers and GitHub pages and the repository's hue", () => {
  expect(board.ready[0]).toEqual({
    repo: 'acme/site',
    number: 15,
    title: 'Name the files',
    url: 'https://github.com/acme/site/issues/15',
    position: 1,
    rank: 'cl:p2',
    size: 'M',
    unblocks: 2,
  });
  expect(board.blocked.map(({ rank, size, blockers }) => [rank, size, blockers])).toEqual([
    ['cl:p1', 'S', [{ ref: '#12', url: 'https://github.com/acme/site/issues/12' }]],
    [null, null, [{ ref: 'acme/site#15', url: 'https://github.com/acme/site/issues/15' }]],
  ]);
  expect(board.progress[0]?.items.map(({ title, url }) => [title, url])).toEqual([
    ['Add the export', 'https://github.com/acme/site/issues/12'],
    ['Fix the import', 'https://github.com/acme/site/issues/13'],
  ]);
  expect(board.review[1]).toMatchObject({ followUps: null, needsOwner: 'blocked: unresolved review threads' });
  expect([repoHue('acme/site'), repoHue('ACME/Site'), repoHue('acme/docs')]).toEqual([171, 171, 327]);
});

it("work board slots: the host's workers against its cap, the next start and a ready card's unblock count", () => {
  expect(board.slots).toEqual({ workers: 2, max: 5 });
  expect(board.next?.url).toBe('https://github.com/acme/site/issues/15');
  expect(board.ready.map(({ unblocks }) => unblocks)).toEqual([2]);
});

it('job cap bar: each running job shows its tokens against its cap and the task a new cap names; a capped pull request is marked', () => {
  expect(board.progress.map(({ tokens, task }) => [tokens, task])).toEqual([
    [{ used: 1_250_000, cap: 2_000_000 }, 'acme/site#12'],
    [{ used: 400_000, cap: null }, 'acme/docs#5'],
    [null, null],
  ]);
  expect(board.review.map(({ capped }) => capped)).toEqual([false, true]);
});

// Renders Board against pre-loaded cache entries, without firing network reads.
const renderBoard = async (
  data: { overview: Schemas['WatcherOverview']; queue: Schemas['StartQueue']; todo: Schemas['OwnerSteps'] },
  keptAt: { overview?: number; todo?: number } = {},
): Promise<string> => {
  const queries = new QueryClient({ defaultOptions: { queries: { staleTime: Number.POSITIVE_INFINITY } } });
  const ok = new Response(null, { status: 200 });
  const entry = <T>(value: T, at?: number) => ({
    answer: { response: ok, data: value },
    kept: at === undefined ? null : { at, arrived: NOW, failure: null },
  });
  queries.setQueryData(['overview'], entry(data.overview, keptAt.overview));
  queries.setQueryData(['queue'], entry(data.queue));
  queries.setQueryData(['todo'], entry(data.todo, keptAt.todo));
  const root = createRootRoute();
  const boardRoute = createRoute({
    getParentRoute: () => root,
    path: '/board',
    component: () => createElement(Board, { client: api() }),
  });
  const router = createRouter({
    routeTree: root.addChildren([boardRoute]),
    history: createMemoryHistory({ initialEntries: ['/board'] }),
  });
  await router.load();
  return renderToStaticMarkup(
    createElement(
      MantineProvider,
      null,
      createElement(
        QueryClientProvider,
        { client: queries },
        createElement(Clock, { now: () => NOW, children: createElement(RouterProvider, { router }) }),
      ),
    ),
  );
};

it('board one column: a task with an open pull request shows only in Review, never also in Ready or Blocked', () => {
  const withMixedCase: Schemas['StartQueue'] = {
    ...queue,
    starts: [
      { ...start(20, 'Add the export', 'follow-up held: checks running'), repo: 'ACME/Site', class: 'follow-up' },
      { ...start(8, 'Fix the links', 'follow-up held: needs owner'), repo: 'acme/docs', class: 'follow-up' },
      start(15, 'Name the files', 'not picked: worker cap'),
    ],
  };
  const result = workBoard(overview, withMixedCase, NOW);
  expect(named(result.review)).toEqual(['acme/site#20', 'acme/docs#8']);
  expect(named(result.ready)).toEqual(['acme/site#15']);
  expect(named(result.blocked)).not.toContain('acme/site#20');
});

it('board done recent: keeps the last 24 hours, at most 10 cards, and renders a link to the rest in Tasks', async () => {
  const recent = Array.from({ length: 12 }, (_, index) =>
    merged('acme/site', 100 + index, new Date(NOW - (index + 1) * 3_600_000).toISOString()),
  );
  const older = [
    merged('acme/docs', 40, new Date(NOW - 24 * 3_600_000 - 60_000).toISOString()),
    merged('acme/docs', 41, new Date(NOW - 72 * 3_600_000).toISOString()),
  ];
  const many = { ...overview, merged: [...recent, ...older] };
  const result = workBoard(many, queue, NOW);
  expect(result.done).toHaveLength(10);
  expect(result.doneRest).toHaveLength(4);
  expect(named(result.done)).toEqual(Array.from({ length: 10 }, (_, index) => `acme/site#${String(100 + index)}`));
  // Filtering to acme/docs recovers its older-only rest without losing the link count.
  const docsOnly = scopedBoard(result, (repo) => repo === 'acme/docs', NOW);
  expect(docsOnly.done).toEqual([]);
  expect(docsOnly.doneRest).toHaveLength(2);
  // Boundary: exactly 24 hours ago stays in recent; 1 ms older goes to rest.
  const edge = recentDone(
    [
      merged('acme/site', 1, new Date(NOW - 86_400_000).toISOString()),
      merged('acme/site', 2, new Date(NOW - 86_400_001).toISOString()),
    ],
    NOW,
  );
  expect(named(edge.shown)).toEqual(['acme/site#1']);
  expect(named(edge.rest)).toEqual(['acme/site#2']);
  const html = await renderBoard({ overview: many, queue, todo: { steps: [], findings: [] } });
  expect(html).toContain('href="/tasks?status=merged"');
  expect(html).toContain('Show 4 more in Tasks');
});

it('board last read once: prints the last read notice once even when overview and owner steps both come from memory', async () => {
  const threeMinutesAgo = NOW - 3 * 60_000;
  const html = await renderBoard(
    { overview, queue, todo: { steps: [], findings: [] } },
    { overview: threeMinutesAgo, todo: threeMinutesAgo },
  );
  expect(html.match(/From the last read,/g)).toHaveLength(1);
});
