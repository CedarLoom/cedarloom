import { ISSUE_REF_IN_TEXT } from '@cedarloom/core';
import type { components } from './openapi.d.ts';
import type { Start } from './starts.tsx';
import type { Task } from './task-measures.ts';

type Watched = components['schemas']['WatcherOverview'];

/** The sortable columns of the Queue table, in display order. */
export const QUEUE_COLUMNS = ['repo', 'issue', 'priority', 'risk', 'state', 'age'] as const;
export type QueueColumn = (typeof QUEUE_COLUMNS)[number];

export const QUEUE_STATES = ['started', 'waiting', 'blocked', 'needs-owner', 'held'] as const;
type QueueState = (typeof QUEUE_STATES)[number];

type QueueRisk = 'low' | 'medium' | 'high' | 'critical';
type SortDirection = 'asc' | 'desc';

/** Active sort column and direction, or null for the watcher's original start order. */
export interface QueueSort {
  column: QueueColumn;
  direction: SortDirection;
}

/** Active table filters; empty string keeps every value. */
export interface QueueFilter {
  repo: string;
  state: '' | QueueState;
}

/** A start enriched with optional risk and timestamp fields for table display, filtering and sorting. */
export type QueueStart = Start & {
  risk?: string | null | undefined;
  since?: string | null | undefined;
};

/** Optional extra reads used to compute age timestamps for queued entries. */
export interface QueueContext {
  overview?: Pick<Watched, 'held' | 'inProgress'> | null | undefined;
  tasks?: readonly Task[] | null | undefined;
}

/** One row in the Queue table. */
export interface QueueRow {
  position: number;
  repo: string;
  number: number | null;
  issue: string | null;
  title: string;
  source: string;
  priority: string;
  risk: QueueRisk | null;
  state: QueueState;
  held: string | null;
  since: string | null;
  ageMs: number | null;
}

const PRIORITY_RANK: Record<string, number> = { high: 0, normal: 1, low: 2 };
const RISK_RANK: Record<QueueRisk, number> = { critical: 0, high: 1, low: 2, medium: 2 };
const STATE_RANK: Record<QueueState, number> = {
  started: 0,
  waiting: 1,
  blocked: 2,
  'needs-owner': 3,
  held: 4,
};

const keyOf = (repo: string, number: number | null): string =>
  (number === null ? repo : `${repo}#${String(number)}`).toLowerCase();

const parseRisk = (value: string | null | undefined): QueueRisk | null => {
  if (value === 'medium' || value === 'high' || value === 'critical') return value;
  return null;
};

const queueStateOf = (held: string | null): QueueState => {
  if (held === null) return 'started';
  // The watcher's line names the needs-human label, which a config may call anything.
  if (/\bwaits for the owner\b/i.test(held)) return 'needs-owner';
  if (/\bblocked\b/i.test(held)) return 'blocked';
  if (/\bwaits?\b|\broom\b|\bworker cap\b/i.test(held)) return 'waiting';
  return 'held';
};

// Keeps the earliest valid ISO timestamp for each lowercase issue/PR ref.
const putEarliest = (map: Map<string, string>, key: string, time: string): void => {
  const parsed = Date.parse(time);
  if (Number.isNaN(parsed)) return;
  const current = map.get(key);
  if (current === undefined || parsed < Date.parse(current)) map.set(key, time);
};

const addHeldTimes = (times: Map<string, string>, held: readonly { at: string; time: string }[]): void => {
  for (const { at, time } of held) {
    const match = ISSUE_REF_IN_TEXT.exec(at);
    putEarliest(times, (match?.[1] ?? at).toLowerCase(), time);
  }
};

const addJobTimes = (
  times: Map<string, string>,
  jobs: readonly { repo: string; numbers: readonly number[]; started: string }[],
): void => {
  for (const { repo, numbers, started } of jobs) {
    for (const number of numbers) putEarliest(times, keyOf(repo, number), started);
  }
};

const addTaskTimes = (times: Map<string, string>, tasks: readonly Task[]): void => {
  for (const task of tasks) {
    if (task.end !== null) continue;
    const since = task.phases.queued?.start ?? task.start;
    if (task.issue !== null) putEarliest(times, keyOf(task.repo, task.issue), since);
    if (task.pr !== null) putEarliest(times, keyOf(task.repo, task.pr), since);
  }
};

// Builds a ref -> timestamp lookup from overview held entries, running jobs and open tasks.
const timestampsOf = (context: QueueContext): Map<string, string> => {
  const times = new Map<string, string>();
  if (context.overview != null) {
    addHeldTimes(times, context.overview.held);
    addJobTimes(times, context.overview.inProgress);
  }
  if (context.tasks != null) addTaskTimes(times, context.tasks);
  return times;
};

/** Builds Queue table rows from start-order entries, deriving state pills and age from optional context. */
export const queueRows = (starts: readonly QueueStart[], context: QueueContext, now: number): QueueRow[] => {
  const times = timestampsOf(context);
  return starts.map((start, position): QueueRow => {
    const since = start.since ?? (start.number === null ? null : (times.get(keyOf(start.repo, start.number)) ?? null));
    const parsed = since === null ? Number.NaN : Date.parse(since);
    const ageMs = Number.isNaN(parsed) ? null : Math.max(0, now - parsed);
    return {
      position,
      repo: start.repo,
      number: start.number,
      issue: start.issue,
      title: start.title,
      source: start.source,
      priority: start.priority,
      risk: parseRisk(start.risk),
      state: queueStateOf(start.held),
      held: start.held,
      since: Number.isNaN(parsed) ? null : since,
      ageMs,
    };
  });
};

/** Sorted unique repositories present in the queue rows. */
export const queueRepos = (rows: readonly QueueRow[]): string[] =>
  [...new Set(rows.map(({ repo }) => repo))].toSorted();

/** Keeps rows matching the chosen repository and state filters. */
export const filterQueueRows = (rows: readonly QueueRow[], { repo, state }: QueueFilter): QueueRow[] =>
  rows.filter((row) => (repo === '' || row.repo === repo) && (state === '' || row.state === state));

// Compares two nullable numbers, always placing nulls last regardless of direction.
const compareNullable = (a: number | null, b: number | null, sign: number): number => {
  if (a === null || b === null) return Number(a === null) - Number(b === null);
  return (a - b) * sign;
};

const compareIssue = (a: QueueRow, b: QueueRow, sign: number): number => {
  const byNumber = compareNullable(a.number, b.number, sign);
  return byNumber !== 0 ? byNumber : a.title.localeCompare(b.title) * sign;
};

const compareColumn = (a: QueueRow, b: QueueRow, column: QueueColumn, sign: number): number => {
  if (column === 'repo') return a.repo.localeCompare(b.repo) * sign;
  if (column === 'issue') return compareIssue(a, b, sign);
  if (column === 'priority') return ((PRIORITY_RANK[a.priority] ?? 3) - (PRIORITY_RANK[b.priority] ?? 3)) * sign;
  if (column === 'risk') {
    return compareNullable(
      a.risk === null ? null : RISK_RANK[a.risk],
      b.risk === null ? null : RISK_RANK[b.risk],
      sign,
    );
  }
  if (column === 'state') return (STATE_RANK[a.state] - STATE_RANK[b.state]) * sign;
  return compareNullable(a.ageMs, b.ageMs, sign);
};

/** Returns rows sorted by `sort` (with nulls last and original start order as tie-breaker), or in original order when null. */
export const sortQueueRows = (rows: readonly QueueRow[], sort: QueueSort | null): QueueRow[] => {
  if (sort === null) return [...rows];
  const sign = sort.direction === 'asc' ? 1 : -1;
  return rows.toSorted((a, b) => compareColumn(a, b, sort.column, sign) || a.position - b.position);
};

/** Toggles direction when clicking the active column, or starts ascending on a new column. */
export const nextSort = (current: QueueSort | null, column: QueueColumn): QueueSort =>
  current?.column === column
    ? { column, direction: current.direction === 'asc' ? 'desc' : 'asc' }
    : { column, direction: 'asc' };
