import { describe, expect, it } from 'vitest';
import {
  filterQueueRows,
  nextSort,
  QUEUE_COLUMNS,
  type QueueColumn,
  type QueueContext,
  type QueueStart,
  queueRepos,
  queueRows,
  sortQueueRows,
} from './queue-table.ts';

const NOW = Date.parse('2026-12-16T12:00:00.000Z');
const ago = (minutes: number): string => new Date(NOW - minutes * 60_000).toISOString();

const start = (overrides: Partial<QueueStart> = {}): QueueStart => ({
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

const SAMPLE_STARTS: readonly QueueStart[] = [
  start({ repo: 'acme/site', number: 20, title: 'Add export', priority: 'low', risk: 'medium', held: null }),
  start({
    repo: 'acme/app',
    number: 14,
    title: 'Sort list',
    priority: 'high',
    risk: 'critical',
    held: 'not picked: blocked by acme/app#12',
  }),
  start({
    repo: 'acme/docs',
    number: 7,
    title: 'Update guide',
    priority: 'normal',
    risk: 'high',
    held: 'not picked: it waits for room under the worker cap',
  }),
  start({
    repo: 'acme/app',
    number: 30,
    title: 'Fix release',
    priority: 'high',
    held: 'not picked: it waits for the owner (agent: blocked)',
    since: ago(180),
  }),
  start({
    repo: 'acme/site',
    number: null,
    title: 'maintain run',
    source: 'scheduled',
    priority: 'normal',
    held: 'held: memory: compressor above floor',
  }),
];

const SAMPLE_CONTEXT: QueueContext = {
  overview: {
    held: [{ at: 'acme/app#14', time: ago(45), reason: 'not picked: blocked by acme/app#12' }],
    inProgress: [
      {
        kind: 'build',
        repo: 'acme/site',
        numbers: [20],
        titles: ['Add export'],
        sessionProvider: 'plain',
        started: ago(15),
        status: 'running',
        job: 'job-20',
        metrics: {},
        lastOutput: null,
      },
    ],
  },
};

const SAMPLE_ROWS = queueRows(SAMPLE_STARTS, SAMPLE_CONTEXT, NOW);

const ids = (rows: readonly { repo: string; number: number | null; title: string }[]) =>
  rows.map(({ repo, number, title }) => (number === null ? `${repo}:${title}` : `${repo}#${String(number)}`));

const orderOf = (column: QueueColumn, direction: 'asc' | 'desc') =>
  ids(sortQueueRows(SAMPLE_ROWS, { column, direction }));

const SORT_CASES: readonly [QueueColumn, 'asc' | 'desc', readonly string[]][] = [
  ['repo', 'asc', ['acme/app#14', 'acme/app#30', 'acme/docs#7', 'acme/site#20', 'acme/site:maintain run']],
  ['repo', 'desc', ['acme/site#20', 'acme/site:maintain run', 'acme/docs#7', 'acme/app#14', 'acme/app#30']],
  ['issue', 'asc', ['acme/docs#7', 'acme/app#14', 'acme/site#20', 'acme/app#30', 'acme/site:maintain run']],
  ['priority', 'asc', ['acme/app#14', 'acme/app#30', 'acme/docs#7', 'acme/site:maintain run', 'acme/site#20']],
  ['priority', 'desc', ['acme/site#20', 'acme/docs#7', 'acme/site:maintain run', 'acme/app#14', 'acme/app#30']],
  ['risk', 'asc', ['acme/app#14', 'acme/docs#7', 'acme/site#20', 'acme/app#30', 'acme/site:maintain run']],
  ['risk', 'desc', ['acme/site#20', 'acme/docs#7', 'acme/app#14', 'acme/app#30', 'acme/site:maintain run']],
  ['state', 'asc', ['acme/site#20', 'acme/docs#7', 'acme/app#14', 'acme/app#30', 'acme/site:maintain run']],
  ['age', 'asc', ['acme/site#20', 'acme/app#14', 'acme/app#30', 'acme/docs#7', 'acme/site:maintain run']],
  ['age', 'desc', ['acme/app#30', 'acme/app#14', 'acme/site#20', 'acme/docs#7', 'acme/site:maintain run']],
];

describe('queue table', () => {
  it('defines repository, issue, priority, risk, state and age columns with state pills and ages', () => {
    expect(QUEUE_COLUMNS).toEqual(['repo', 'issue', 'priority', 'risk', 'state', 'age']);
    expect(
      SAMPLE_ROWS.map(({ repo, number, priority, risk, state, ageMs }) => ({
        repo,
        number,
        priority,
        risk,
        state,
        ageMs,
      })),
    ).toEqual([
      { repo: 'acme/site', number: 20, priority: 'low', risk: 'medium', state: 'started', ageMs: 15 * 60_000 },
      { repo: 'acme/app', number: 14, priority: 'high', risk: 'critical', state: 'blocked', ageMs: 45 * 60_000 },
      { repo: 'acme/docs', number: 7, priority: 'normal', risk: 'high', state: 'waiting', ageMs: null },
      { repo: 'acme/app', number: 30, priority: 'high', risk: null, state: 'needs-owner', ageMs: 180 * 60_000 },
      { repo: 'acme/site', number: null, priority: 'normal', risk: null, state: 'held', ageMs: null },
    ]);
  });
});

describe('an outside start', () => {
  it('keeps its own issue reference beside the repository it works in', () => {
    const [row] = queueRows([start({ repo: 'acme/app', number: 7, issue: 'PROJ-5' })], {}, NOW);
    expect(row?.issue).toBe('PROJ-5');
  });
});

describe('queue filter sort', () => {
  it('filters by repository and state', () => {
    expect(queueRepos(SAMPLE_ROWS)).toEqual(['acme/app', 'acme/docs', 'acme/site']);
    expect(ids(filterQueueRows(SAMPLE_ROWS, { repo: 'acme/app', state: '' }))).toEqual(['acme/app#14', 'acme/app#30']);
    expect(ids(filterQueueRows(SAMPLE_ROWS, { repo: '', state: 'blocked' }))).toEqual(['acme/app#14']);
    expect(ids(filterQueueRows(SAMPLE_ROWS, { repo: 'acme/site', state: 'held' }))).toEqual(['acme/site:maintain run']);
  });

  it('sorts ascending and descending by every column with nulls last', () => {
    for (const [column, direction, expected] of SORT_CASES) {
      expect(orderOf(column, direction)).toEqual(expected);
    }
    expect(nextSort(null, 'age')).toEqual({ column: 'age', direction: 'asc' });
    expect(nextSort({ column: 'age', direction: 'asc' }, 'age')).toEqual({ column: 'age', direction: 'desc' });
  });
});

describe('repo name azure in the queue', () => {
  it('times a held Azure DevOps task by its own three-part reference', () => {
    const azure = start({
      repo: 'contoso/fabrikam/web',
      number: 12,
      held: 'not picked: it waits for the owner (cl:needs-human)',
    });
    const held = [
      { at: 'contoso/fabrikam/web#12', time: ago(30), reason: 'not picked: it waits for the owner (cl:needs-human)' },
    ];
    const [row] = queueRows([azure], { overview: { held, inProgress: [] } }, NOW);
    expect(row?.since).toBe(ago(30));
  });
});
