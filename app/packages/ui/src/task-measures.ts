import { endedInQueue } from '@cedarloom/core';
import type { components } from './openapi.d.ts';

/** A task record of `cedarloom tasks --json`. */
export type Task = components['schemas']['TaskList']['tasks'][number];
type Job = Task['jobs'][number];

/** A task's route key: its repository, issue, pull request and start time. */
export const taskKey = (task: Pick<Task, 'repo' | 'issue' | 'pr' | 'start'>): string =>
  `${task.repo} ${String(task.issue)} ${String(task.pr)} ${task.start}`;

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/** A worker's tokens as cedarloom counts them: input, output and cache writes; null when the usage scan did not read it. */
export const jobTokens = ({ tokens }: Job): number | null =>
  tokens?.reduce((sum, row) => sum + row.input_tokens + row.output_tokens + row.cache_creation_input_tokens, 0) ?? null;

/** A task's tokens, null unless each of its workers' are known. */
export const tokensOf = (task: Task): number | null => {
  const counts = task.jobs.map(jobTokens);
  return counts.length > 0 && counts.every((n) => n !== null) ? counts.reduce((sum, n) => sum + n, 0) : null;
};

/** The tokens of a task's build and fix workers (phase build) and of its follow-up and conflict workers (phase fix). */
export const phaseTokens = (task: Task): Partial<Record<'build' | 'fix', number>> => {
  if (tokensOf(task) === null) return {};
  const sums: Partial<Record<'build' | 'fix', number>> = {};
  for (const job of task.jobs) {
    const phase = job.kind === 'build' || job.kind === 'fix' ? 'build' : 'fix';
    sums[phase] = (sums[phase] ?? 0) + (jobTokens(job) ?? 0);
  }
  return sums;
};

/** The models whose tokens a task's workers spent. */
export const modelsOf = (task: Task): string[] => [
  ...new Set(task.jobs.flatMap(({ tokens }) => tokens?.map(({ model }) => model) ?? [])),
];

/** The follow-up and conflict workers a task took. */
export const roundsOf = (task: Task): number => task.counts.followUps + task.counts.conflicts;

/** Hours from a merged task's start to its merge, else null. */
export const hoursToMerge = (task: Task): number | null =>
  task.outcome === 'merged' && task.end !== null ? (Date.parse(task.end) - Date.parse(task.start)) / HOUR_MS : null;

/** A task's time from its start to its end, or to `now` while it runs, in milliseconds. */
const durationOf = (task: Task, now: number): number =>
  (task.end === null ? now : Date.parse(task.end)) - Date.parse(task.start);

export const PERIOD_NAMES = ['week', 'month', 'quarter', 'all'] as const;
export type Period = (typeof PERIOD_NAMES)[number];
const PERIODS: Record<Period, number | null> = { week: 7, month: 30, quarter: 90, all: null };

export const STATUS_NAMES = ['queued', 'running', 'owner', 'merged', 'failed', 'stopped'] as const;
export type Status = (typeof STATUS_NAMES)[number];

/**
 * A task's outcome; while it has none, owner when its last needs-owner wait is open, queued while no worker claimed it
 * (the start order holding an issue writes its record), else running.
 */
export const statusOf = (task: Task): string => {
  if (task.outcome !== null) return task.outcome;
  if (task.phases.owner.at(-1)?.end === null) return 'owner';
  return task.phases.claimed === null && task.phases.build === null && task.jobs.length === 0 ? 'queued' : 'running';
};

/** The tasks of a model and a status ('' for all) that ended within the period before `now`, or still run. */
export const filtered = (
  tasks: readonly Task[],
  { model, status, period }: { model: string; status: '' | Status; period: Period },
  now: number,
): Task[] => {
  const days = PERIODS[period];
  const from = days === null ? '' : new Date(now - days * DAY_MS).toISOString();
  return tasks.filter(
    (task) =>
      (model === '' || modelsOf(task).includes(model)) &&
      (status === '' || statusOf(task) === status) &&
      (task.end === null || task.end >= from),
  );
};

export const ORDER_NAMES = ['newest', 'oldest', 'worst', 'best', 'slowest', 'rounds', 'tokens'] as const;
export type Order = (typeof ORDER_NAMES)[number];
// Each order's measure and whether the highest comes first; a task without the measure goes last.
const ORDERS: Record<Order, readonly [(task: Task) => number | null, boolean]> = {
  newest: [(task) => Date.parse(task.start), true],
  oldest: [(task) => Date.parse(task.start), false],
  worst: [(task) => task.score, false],
  best: [(task) => task.score, true],
  slowest: [hoursToMerge, true],
  rounds: [roundsOf, true],
  tokens: [tokensOf, true],
};

/** The tasks in an order. */
export const sorted = (tasks: readonly Task[], order: Order): Task[] => {
  const [measure, highFirst] = ORDERS[order];
  return tasks.toSorted((a, b) => {
    const [x, y] = [measure(a), measure(b)];
    if (x === null || y === null) return Number(x === null) - Number(y === null);
    return highFirst ? y - x : x - y;
  });
};

/** A week's average score, first-time green rate and tokens per merged change; null where no task of it has the data. */
export type Week = { week: string; score: number | null; green: number | null; tokens: number | null };

const mean = (values: readonly number[]): number | null =>
  values.length === 0 ? null : values.reduce((sum, n) => sum + n, 0) / values.length;

const median = (values: readonly number[]): number | null => {
  const ordered = values.toSorted((a, b) => a - b);
  const [low, high] = [ordered[(ordered.length - 1) >> 1], ordered[ordered.length >> 1]];
  return low === undefined || high === undefined ? null : (low + high) / 2;
};

const scoresOf = (tasks: readonly Task[]): number[] => tasks.flatMap(({ score }) => (score === null ? [] : [score]));

// The share of the tasks with a CI round whose first round was green; null without one.
const greenOf = (tasks: readonly Task[]): number | null =>
  mean(
    tasks.filter(({ phases }) => phases.ci.length > 0).map(({ phases }) => Number(phases.ci[0]?.result === 'green')),
  );

// The tokens of each merged task whose tokens are known.
const mergedTokens = (tasks: readonly Task[]): number[] =>
  tasks.flatMap((task) => {
    const tokens = task.outcome === 'merged' ? tokensOf(task) : null;
    return tokens === null ? [] : [tokens];
  });

/** The Monday (UTC) of the week of a time or date, as YYYY-MM-DD. */
export const mondayOf = (time: string): string => {
  const day = new Date(time.slice(0, 10));
  day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
  return day.toISOString().slice(0, 10);
};

/** The finished tasks' measures per week of their end, oldest week first. */
export const weekly = (tasks: readonly Task[]): Week[] => {
  const weeks = Map.groupBy(
    tasks.filter((task): task is Task & { end: string } => task.end !== null),
    (task) => mondayOf(task.end),
  );
  return [...weeks]
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(([week, ended]) => ({
      week,
      score: mean(scoresOf(ended)),
      green: greenOf(ended),
      tokens: mean(mergedTokens(ended)),
    }));
};

/** The key numbers of the shown tasks: their count, merged and failed ones, median score, first-time green rate and median tokens per merged change. */
export type TaskNumbers = {
  count: number;
  merged: number;
  failed: number;
  score: number | null;
  green: number | null;
  tokens: number | null;
};

export const tasksTiles = (tasks: readonly Task[]): TaskNumbers => ({
  count: tasks.length,
  merged: tasks.filter(({ outcome }) => outcome === 'merged').length,
  failed: tasks.filter(({ outcome }) => outcome === 'failed').length,
  score: median(scoresOf(tasks)),
  green: greenOf(tasks),
  tokens: median(mergedTokens(tasks)),
});

/** The phases of a task's time shares in cedarloom's order, then the time in none of them. */
export const PHASES = ['queued', 'claimed', 'build', 'push', 'ci', 'review', 'fix', 'owner', 'merge', 'wait'] as const;
export type Phase = (typeof PHASES)[number];

/** The time a task spent in a phase, from the phase's share of its time, in milliseconds. */
export const phaseTime = (task: Task, phase: Phase, now: number): number =>
  (task.shares.time[phase] ?? 0) * durationOf(task, now);

/** Each phase's median time over the repository's finished tasks that spent time in it, in milliseconds. */
export const typicalTimes = (tasks: readonly Task[], repo: string): Partial<Record<Phase, number>> => {
  // A finished task's time ends at its end, so no `now` counts.
  const finished = tasks.filter((task) => task.repo === repo && task.end !== null && !endedInQueue(task));
  const typical: Partial<Record<Phase, number>> = {};
  for (const phase of PHASES) {
    const time = median(finished.map((task) => phaseTime(task, phase, 0)).filter((ms) => ms > 0));
    if (time !== null) typical[phase] = time;
  }
  return typical;
};

/** The phases in which a task spent over twice their typical time. */
export const outliersOf = (task: Task, typical: Partial<Record<Phase, number>>, now: number): Phase[] =>
  PHASES.filter((phase) => {
    const usual = typical[phase];
    return usual !== undefined && phaseTime(task, phase, now) > 2 * usual;
  });

// The phases that are waits: the score's time part leaves them out.
const WAITS: ReadonlySet<Phase> = new Set(['queued', 'ci', 'owner']);

// The time within `from` to `to` that the spans cover, overlaps counted once, in milliseconds; a span without an end lasts to `to`.
const coveredMs = (spans: readonly { start: string; end: string | null }[], from: number, to: number): number => {
  let covered = 0;
  let reach = from;
  const clipped = spans.map(
    ({ start, end }) => [Date.parse(start), end === null ? to : Math.min(to, Date.parse(end))] as const,
  );
  for (const [start, end] of clipped.toSorted(([a], [b]) => a - b)) {
    const low = Math.max(start, reach);
    if (end > low) {
      covered += end - low;
      reach = end;
    }
  }
  return covered;
};

/**
 * The phases whose time cost a merged task the points of its score's time part, longest first: none within its free hour,
 * counted as cedarloom counts it, from its claim, else its first worker's start, to its merge, less its needs-owner spans and
 * CI rounds, overlaps counted once, and its jobs' owner waits beyond those spans.
 */
export const scoreCosts = (task: Task): Phase[] => {
  if (task.outcome !== 'merged' || task.end === null) return [];
  const from = Date.parse(task.phases.claimed?.start ?? task.phases.build?.start ?? task.start);
  const to = Date.parse(task.end);
  const { owner, ci } = task.phases;
  // waits.owner holds the needs-owner spans and the jobs' owner waits over the whole task; the rest is the jobs' alone.
  const jobWaits = Math.max(0, task.waits.owner * HOUR_MS - coveredMs(owner, Date.parse(task.start), to));
  const counted = to - from - coveredMs([...owner, ...ci], from, to) - jobWaits;
  if (counted <= HOUR_MS) return [];
  // A merged task's time ends at its end, so no `now` counts.
  const time = (phase: Phase): number => phaseTime(task, phase, 0);
  return PHASES.filter((phase) => !WAITS.has(phase) && time(phase) > 0).toSorted((a, b) => time(b) - time(a));
};
