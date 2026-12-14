import { expect, it } from 'vitest';
import type { components } from './openapi.d.ts';
import { repoHue, workBoard } from './work-board.ts';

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
const board = workBoard(overview, queue);
const named = (cards: { repo: string; number: number | null }[]): string[] =>
  cards.map(({ repo, number }) => `${repo}#${String(number)}`);

it('work board columns: ready in start order without started or blocked starts, then each column in the order of its source', () => {
  expect(named(board.ready)).toEqual(['acme/site#20', 'acme/site#15']);
  expect(board.ready.map(({ position }) => position)).toEqual([1, 2]);
  expect(named(board.blocked)).toEqual(['acme/site#14', 'acme/docs#3']);
  expect(board.progress.map(({ items }) => named(items))).toEqual([
    ['acme/site#12', 'acme/site#13'],
    ['acme/docs#5'],
    [],
  ]);
  expect(named(board.review)).toEqual(['acme/site#20', 'acme/docs#8']);
  expect(named(board.done)).toEqual(['acme/docs#7', 'acme/site#9']);
  expect([board.ready, board.progress, board.review, board.done].map((column) => column.length)).toEqual([2, 3, 2, 2]);
});

it("work board card: rank, size, blockers and GitHub pages and the repository's hue", () => {
  expect(board.ready[1]).toEqual({
    repo: 'acme/site',
    number: 15,
    title: 'Name the files',
    url: 'https://github.com/acme/site/issues/15',
    position: 2,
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
  expect(board.next?.url).toBe('https://github.com/acme/site/issues/20');
  expect(board.ready.map(({ unblocks }) => unblocks)).toEqual([null, 2]);
});

it('job cap bar: each running job shows its tokens against its cap and the task a new cap names; a capped pull request is marked', () => {
  expect(board.progress.map(({ tokens, task }) => [tokens, task])).toEqual([
    [{ used: 1_250_000, cap: 2_000_000 }, 'acme/site#12'],
    [{ used: 400_000, cap: null }, 'acme/docs#5'],
    [null, null],
  ]);
  expect(board.review.map(({ capped }) => capped)).toEqual([false, true]);
});
