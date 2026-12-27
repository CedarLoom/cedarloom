import { describe, expect, it } from 'vitest';
import {
  filterQueueRows,
  keptOrder,
  nextSort,
  orderedStarts,
  type QueueColumn,
  type QueueContext,
  queueRows,
  sortQueueRows,
} from './queue-table.ts';
import type { Start } from './starts.tsx';

const NOW = Date.parse('2026-12-16T12:00:00.000Z');
const ago = (minutes: number): string => new Date(NOW - minutes * 60_000).toISOString();

const start = (overrides: Partial<Start> = {}): Start => ({
  class: 'ready',
  source: 'queue',
  repo: 'acme/app',
  number: 1,
  issue: 'acme/app#1',
  title: 'Default title',
  priority: 'normal',
  held: null,
  ...overrides,
});
// Starts of a poll that read the queue `queue`.
const polled = (starts: readonly Start[], queue: string[] = [], unreached: string[] = []) => ({
  starts: [...starts],
  queue,
  unreached,
});

const ready = (number: number, risk: 'low' | 'medium' | 'high' | 'critical') => ({
  number,
  title: `Ticket ${String(number)}`,
  priority: null,
  size: null,
  blockers: [],
  blocks: 0,
  blocking: [],
  labels: null,
  assignees: null,
  hold: null,
  risk,
  goal: null,
  done: null,
});

const SAMPLE = polled(
  [
    start({ source: 'follow-up', repo: 'acme/site', number: 20, issue: null, title: 'Add export' }),
    start({ number: 14, issue: 'acme/app#14', title: 'Sort list', held: 'not picked: blocked by acme/app#12' }),
    start({
      source: 'label',
      repo: 'acme/docs',
      number: 7,
      issue: 'acme/docs#7',
      title: 'Update guide',
      held: 'not picked: it waits for room under the worker cap',
    }),
    start({
      source: 'label',
      number: 30,
      issue: 'acme/app#30',
      title: 'Fix release',
      held: 'not picked: it waits for the owner (agent: blocked)',
    }),
    start({
      source: 'scheduled',
      repo: 'acme/site',
      number: null,
      issue: null,
      title: 'Maintain run',
      held: 'held: memory: compressor above floor',
    }),
  ],
  ['acme/app#14', 'acme/site#3'],
  ['acme/site#3'],
);

const CONTEXT: QueueContext = {
  overview: {
    held: [{ at: 'acme/app#14', time: ago(45), reason: 'not picked: blocked by acme/app#12' }],
    inProgress: [],
    ready: [
      { repo: 'acme/app', issues: [ready(14, 'high')] },
      { repo: 'acme/docs', issues: [ready(7, 'critical')] },
      { repo: 'acme/site', issues: [ready(3, 'low')] },
    ],
  },
};

const ROWS = queueRows(SAMPLE, CONTEXT, NOW);
const keys = (rows: readonly { key: string }[]) => rows.map(({ key }) => key);

const SORT_CASES: readonly [QueueColumn, 'asc' | 'desc', readonly string[]][] = [
  [
    'place',
    'desc',
    ['acme/site#3', 'scheduled acme/site', 'acme/app#30', 'acme/docs#7', 'acme/app#14', 'follow-up acme/site#20'],
  ],
  [
    'issue',
    'asc',
    ['follow-up acme/site#20', 'acme/app#30', 'scheduled acme/site', 'acme/app#14', 'acme/site#3', 'acme/docs#7'],
  ],
  [
    'starts',
    'asc',
    ['follow-up acme/site#20', 'acme/docs#7', 'acme/app#14', 'acme/app#30', 'scheduled acme/site', 'acme/site#3'],
  ],
  [
    'risk',
    'asc',
    ['acme/docs#7', 'acme/app#14', 'acme/site#3', 'follow-up acme/site#20', 'acme/app#30', 'scheduled acme/site'],
  ],
];

describe('queue table', () => {
  it('gives tickets their places, other work none, and lists an entry the poll did not reach last', () => {
    expect(ROWS.map(({ key, place, state, risk, ageMs }) => [key, place, state, risk, ageMs])).toEqual([
      ['follow-up acme/site#20', null, 'started', null, null],
      ['acme/app#14', 1, 'blocked', 'high', 45 * 60_000],
      ['acme/docs#7', 2, 'waiting', 'critical', null],
      ['acme/app#30', 3, 'needs-owner', null, null],
      ['scheduled acme/site', null, 'held', null, null],
      ['acme/site#3', null, 'unreached', 'low', null],
    ]);
    expect(ROWS.at(-1)?.title).toBe('Ticket 3');
  });

  it('keeps the reference of an outside start beside the repository it works in', () => {
    const [row] = queueRows(polled([start({ number: 7, issue: 'PROJ-5' })], ['PROJ-5']), {}, NOW);
    expect([row?.issue, row?.repo]).toEqual(['PROJ-5', 'acme/app']);
  });
});

const ref = (number: number, source: string) =>
  start({ source, number, issue: `acme/app#${String(number)}`, title: String(number) });

describe('the order after a queue edit', () => {
  const STARTS = [ref(9, 'follow-up'), ref(1, 'queue'), ref(2, 'label'), ref(3, 'queue'), ref(4, 'label')];
  const after = (...queue: number[]) =>
    orderedStarts(
      polled(
        STARTS,
        queue.map((number) => `acme/app#${String(number)}`),
      ),
    ).map(({ number }) => number);

  it('is the one of the poll while the queue is the one it read', () => {
    expect(after(1, 3)).toEqual([9, 1, 2, 3, 4]);
  });

  it('puts the first entry first, also a ticket that was not in the queue, and leaves other work in place', () => {
    expect(after(3, 1)).toEqual([9, 3, 1, 2, 4]);
    expect(after(4, 1, 3)).toEqual([9, 4, 1, 2, 3]);
  });

  it('keeps the rows of a list in place until it is sorted', () => {
    const rows = queueRows(polled(STARTS, ['acme/app#4', 'acme/app#1', 'acme/app#3']), {}, NOW);
    const before = keys(queueRows(polled(STARTS, ['acme/app#1', 'acme/app#3']), {}, NOW));
    expect(keptOrder(rows, before).map(({ number, place }) => [number, place])).toEqual([
      [9, null],
      [1, 2],
      [2, 3],
      [3, 4],
      [4, 1],
    ]);
  });
});

describe('queue filter sort', () => {
  it('filters by title, project, number and state', () => {
    expect(keys(filterQueueRows(ROWS, { find: 'SORT', state: '' }))).toEqual(['acme/app#14']);
    expect(keys(filterQueueRows(ROWS, { find: 'acme/app', state: '' }))).toEqual(['acme/app#14', 'acme/app#30']);
    expect(keys(filterQueueRows(ROWS, { find: '#7', state: 'waiting' }))).toEqual(['acme/docs#7']);
    expect(filterQueueRows(ROWS, { find: '#7', state: 'held' })).toEqual([]);
  });

  it('sorts by every column with nulls last', () => {
    for (const [column, direction, expected] of SORT_CASES) {
      expect(keys(sortQueueRows(ROWS, { column, direction }))).toEqual(expected);
    }
    expect(nextSort({ column: 'place', direction: 'asc' }, 'risk')).toEqual({ column: 'risk', direction: 'asc' });
    expect(nextSort({ column: 'risk', direction: 'asc' }, 'risk')).toEqual({ column: 'risk', direction: 'desc' });
  });
});

describe('repo name azure in the queue', () => {
  it('times a held Azure DevOps task by its own three-part reference', () => {
    const azure = start({
      repo: 'contoso/fabrikam/web',
      number: 12,
      issue: 'contoso/fabrikam/web#12',
      held: 'not picked: it waits for the owner (cl:needs-human)',
    });
    const held = [
      { at: 'contoso/fabrikam/web#12', time: ago(30), reason: 'not picked: it waits for the owner (cl:needs-human)' },
    ];
    const [row] = queueRows(polled([azure]), { overview: { held, inProgress: [], ready: [] } }, NOW);
    expect(row?.since).toBe(ago(30));
  });
});
