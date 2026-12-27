import { ChoiceRisk, ISSUE_REF_IN_TEXT } from '@cedarloom/core';
import type { components } from './openapi.d.ts';
import { itemOf, type Start } from './starts.tsx';
import type { Task } from './task-measures.ts';

type Watched = components['schemas']['WatcherOverview'];
type Queued = components['schemas']['StartQueue'];
type ReadyIssue = Watched['ready'][number]['issues'][number];

/** The sortable columns of the start order table, in display order. */
export const QUEUE_SORTS = ['place', 'task', 'starts', 'risk'] as const;
export type QueueColumn = (typeof QUEUE_SORTS)[number];

export const QUEUE_STATES = ['started', 'waiting', 'blocked', 'needs-owner', 'held', 'unreached'] as const;
export type QueueState = (typeof QUEUE_STATES)[number];

/** Active sort column and direction. */
export interface QueueSort {
  column: QueueColumn;
  direction: 'asc' | 'desc';
}

/** The start order itself, which the table starts in. */
export const START_ORDER: QueueSort = { column: 'place', direction: 'asc' };

/** Active table filters; an empty string keeps every row. */
export interface QueueFilter {
  find: string;
  state: '' | QueueState;
}

/** Optional extra reads: what the ready tickets are, and since when an entry waits. */
export interface QueueContext {
  overview?: Pick<Watched, 'held' | 'inProgress' | 'ready'> | null | undefined;
  tasks?: readonly Task[] | null | undefined;
}

/** One start in the start order, or an entry of the local queue the last poll did not reach. */
export interface QueueRow {
  /** Stays the same when a ticket changes its place or source. */
  key: string;
  position: number;
  /** A ticket's place among the tickets, 1 first; null for other work, which no one moves, and for an unreached entry. */
  place: number | null;
  repo: string;
  number: number | null;
  issue: string | null;
  title: string;
  source: string;
  /** Whether it is a ticket: one of the local queue or a ready one. */
  ticket: boolean;
  priority: string;
  risk: ChoiceRisk | null;
  state: QueueState;
  held: string | null;
  /** Whether a person holds its start. */
  onHold: boolean;
  since: string | null;
  ageMs: number | null;
  ready: ReadyIssue | null;
}

const keyOf = (repo: string, number: number | null): string =>
  (number === null ? repo : `${repo}#${String(number)}`).toLowerCase();

const parseRisk = (value: string | null | undefined): ChoiceRisk | null => ChoiceRisk.safeParse(value).data ?? null;
// The highest risk first.
const riskRank = (risk: ChoiceRisk | null): number | null => (risk === null ? null : -ChoiceRisk.options.indexOf(risk));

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

/** Whether a start is a ticket, which a person orders and only a project with new work starts. */
export const isTicket = ({ source }: Pick<Start, 'source'>): boolean => source === 'queue' || source === 'label';
const refOf = (start: Start): string => (start.issue ?? itemOf(start)).toLowerCase();

// The tickets as the queue orders them now: its first entry first, the others in the places its entries have.
const requeued = (tickets: readonly Start[], entries: readonly string[]): Start[] => {
  const byRef = new Map(tickets.map((start) => [refOf(start), start]));
  const [head, ...later] = entries.flatMap((ref) => byRef.get(ref) ?? []);
  if (head === undefined) return [...tickets];
  const queued = new Set(later);
  return [
    head,
    ...tickets.filter((start) => start !== head).map((start) => (queued.has(start) ? later.shift() : start)),
  ].flatMap((start) => start ?? []);
};

/**
 * The starts with the tickets in the order of the local queue. The watcher writes the start order at each poll, so after
 * a change of the queue the starts still have the order before it; once a poll read the queue, they stay as they are.
 */
export const orderedStarts = ({ starts, queue }: Pick<Queued, 'starts' | 'queue'>): Start[] => {
  const tickets = starts.filter(isTicket);
  const known = new Set(tickets.map(refOf));
  const entries = queue.map((issue) => issue.toLowerCase()).filter((issue) => known.has(issue));
  const polled = tickets.filter(({ source }) => source === 'queue').map(refOf);
  if (polled.join(' ') === entries.join(' ')) return [...starts];
  const next = requeued(tickets, entries);
  return starts.flatMap((start) => (isTicket(start) ? (next.shift() ?? []) : [start]));
};

// An entry the last poll did not reach, as a start.
const unreachedStart = (issue: string): Start => {
  const at = issue.lastIndexOf('#');
  const number = Number(issue.slice(at + 1));
  return {
    class: 'ready',
    source: 'queue',
    repo: at === -1 ? issue : issue.slice(0, at),
    number: at === -1 || !Number.isInteger(number) ? null : number,
    issue,
    title: issue,
    priority: 'normal',
    held: null,
  };
};

// The ready tickets by their reference.
const readyOf = ({ overview }: QueueContext): Map<string, ReadyIssue> =>
  new Map(
    (overview?.ready ?? []).flatMap(({ repo, issues }) =>
      issues.map((issue) => [keyOf(repo, issue.number), issue] as const),
    ),
  );

// What a start says by itself, before its place in the list is known.
const rowBase = (start: Start, state: QueueState, since: string | null, ready: ReadyIssue | null) => ({
  key: isTicket(start) ? refOf(start) : `${start.source} ${refOf(start)}`,
  position: 0,
  place: null,
  repo: start.repo,
  number: start.number,
  issue: start.issue,
  title: state === 'unreached' && ready !== null ? ready.title : start.title,
  source: start.source,
  ticket: isTicket(start),
  priority: start.priority,
  risk: parseRisk(ready?.risk),
  state,
  held: start.held,
  onHold: start.held !== null && /\bon hold\b/i.test(start.held),
  since,
  ready,
});

// Gives the tickets their places, and a second row of the same work a key of its own.
const numbered = (rows: readonly QueueRow[]): QueueRow[] => {
  const seen = new Map<string, number>();
  let places = 0;
  return rows.map((row) => {
    const count = (seen.get(row.key) ?? 0) + 1;
    seen.set(row.key, count);
    if (row.ticket) places += 1;
    const key = count === 1 ? row.key : `${row.key} ${String(count)}`;
    return Object.assign(row, { key, place: row.ticket ? places : null });
  });
};

/** The rows of the start order: every start in the order the queue gives now, then the entries the last poll did not reach. */
export const queueRows = (
  queue: Pick<Queued, 'starts' | 'queue' | 'unreached'>,
  context: QueueContext,
  now: number,
): QueueRow[] => {
  const times = timestampsOf(context);
  const ready = readyOf(context);
  const rowOf = (start: Start, state: QueueState): QueueRow => {
    const at = keyOf(start.repo, start.number);
    const since = start.number === null ? null : (times.get(at) ?? null);
    const ageMs = since === null ? null : Math.max(0, now - Date.parse(since));
    return Object.assign(rowBase(start, state, since, ready.get(at) ?? null), { ageMs });
  };
  // A ticket put into the queue since the last poll is one of its entries now.
  const queued = new Set(queue.queue.map((issue) => issue.toLowerCase()));
  const starts = orderedStarts(queue).map((start) =>
    isTicket(start) ? Object.assign({}, start, { source: queued.has(refOf(start)) ? 'queue' : 'label' }) : start,
  );
  const reached = new Set(starts.filter(isTicket).map(refOf));
  const unreached = queue.unreached.filter((issue) => !reached.has(issue.toLowerCase())).map(unreachedStart);
  const polled = numbered(starts.map((start) => rowOf(start, queueStateOf(start.held))));
  return [...polled, ...unreached.map((start) => rowOf(start, 'unreached'))].map((row, position) =>
    Object.assign(row, { position }),
  );
};

/** Keeps the rows whose title, project or number holds the searched text, in the chosen state. */
export const filterQueueRows = (rows: readonly QueueRow[], { find, state }: QueueFilter): QueueRow[] => {
  const sought = find.trim().toLowerCase();
  return rows.filter(
    (row) =>
      (state === '' || row.state === state) &&
      `${row.title} ${itemOf(row)} ${row.issue ?? ''}`.toLowerCase().includes(sought),
  );
};

// Compares two nullable numbers, always placing nulls last regardless of direction.
const compareNullable = (a: number | null, b: number | null, sign: number): number => {
  if (a === null || b === null) return Number(a === null) - Number(b === null);
  return (a - b) * sign;
};

const compareColumn = (a: QueueRow, b: QueueRow, column: QueueColumn, sign: number): number => {
  if (column === 'place') return (a.position - b.position) * sign;
  if (column === 'task') return a.title.localeCompare(b.title) * sign;
  if (column === 'risk') return compareNullable(riskRank(a.risk), riskRank(b.risk), sign);
  return (QUEUE_STATES.indexOf(a.state) - QUEUE_STATES.indexOf(b.state)) * sign;
};

/** Returns rows sorted by `sort`, with nulls last and the start order as tie-breaker. */
export const sortQueueRows = (rows: readonly QueueRow[], sort: QueueSort): QueueRow[] => {
  const sign = sort.direction === 'asc' ? 1 : -1;
  return rows.toSorted((a, b) => compareColumn(a, b, sort.column, sign) || a.position - b.position);
};

/** The rows in the order of `keys`, as the list last showed them; rows it did not show come last. */
export const keptOrder = (rows: readonly QueueRow[], keys: readonly string[]): QueueRow[] => {
  const at = new Map(keys.map((key, index) => [key, index]));
  return rows.toSorted((a, b) => (at.get(a.key) ?? keys.length) - (at.get(b.key) ?? keys.length));
};

/** Toggles direction when clicking the active column, or starts ascending on a new column. */
export const nextSort = (current: QueueSort, column: QueueColumn): QueueSort =>
  current.column === column
    ? { column, direction: current.direction === 'asc' ? 'desc' : 'asc' }
    : { column, direction: 'asc' };
