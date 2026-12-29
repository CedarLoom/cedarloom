import {
  countsOf,
  GAVE_UP,
  median,
  type Phase,
  PHASES,
  phaseTime,
  pickedBy,
  type Picks,
  roundsOf,
  type TaskFilter,
} from '@cedarloom/core';
import type { components } from './openapi.d.ts';

/** A task as a list shows it. */
export type Task = components['schemas']['TaskList']['tasks'][number];
/** The whole record of a task, as its page shows it. */
export type FullTask = NonNullable<components['schemas']['TaskOpened']['task']>;
type Job = Task['jobs'][number];

/** A task's route key: its repository, issue, pull request and start time. */
export const taskKey = (task: Pick<Task, 'repo' | 'issue' | 'pr' | 'start'>): string =>
  `${task.repo} ${String(task.issue)} ${String(task.pr)} ${task.start}`;

const KEY = /^(\S+\/\S+) (null|\d+) (null|\d+) (\S+)$/;
const numberOf = (part: string | undefined): number | null =>
  part === undefined || part === 'null' ? null : Number(part);

// A task's owner/repo#n, as History names it: its issue or its pull request.
const REF = /^([^\s#]+\/[^\s#]+)#(\d+)$/;

/** The task a route key or an owner/repo#n names; null for text that is neither. */
export const taskOfKey = (
  key: string,
): { repo: string; issue: number | null; pr: number | null; start?: string } | null => {
  const [, named, number] = REF.exec(key) ?? [];
  if (named !== undefined) return { repo: named, issue: Number(number), pr: Number(number) };
  const [, repo, issue, pr, start] = KEY.exec(key) ?? [];
  return repo === undefined || start === undefined ? null : { repo, issue: numberOf(issue), pr: numberOf(pr), start };
};

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/** A worker's tokens as cedarloom counts them: input, output and cache writes; null when the usage scan did not read it. */
export const jobTokens = ({ tokens }: Pick<Job, 'tokens'>): number | null =>
  tokens?.reduce((sum, row) => sum + row.input_tokens + row.output_tokens + row.cache_creation_input_tokens, 0) ?? null;

/** A task's tokens, null unless each of its workers' are known. */
export const tokensOf = (task: Task): number | null => {
  const counts = task.jobs.map(jobTokens);
  return counts.length > 0 && counts.every((n) => n !== null) ? counts.reduce((sum, n) => sum + n, 0) : null;
};

const WORK: Readonly<Record<string, Phase>> = { build: 'build', fix: 'build', review: 'review' };

/** The tokens of a task's build and fix workers (phase build), of its review workers, and of its follow-up and conflict workers (phase fix). */
export const phaseTokens = (task: Task): Partial<Record<Phase, number>> => {
  if (tokensOf(task) === null) return {};
  const sums: Partial<Record<Phase, number>> = {};
  for (const job of task.jobs) {
    const phase = WORK[job.kind] ?? 'fix';
    sums[phase] = (sums[phase] ?? 0) + (jobTokens(job) ?? 0);
  }
  return sums;
};

/** The dollars of a worker's token rows, one unknown part where its tokens are not known. */
export const jobCosts = ({ tokens }: Pick<FullTask['jobs'][number], 'tokens'>): (number | null)[] =>
  tokens?.map(({ cost_usd }) => cost_usd) ?? [null];

/** Each step's tokens and cost parts over a task's workers; a worker without known tokens leaves its own step's unknown. */
export const stepSpend = ({ jobs }: Pick<FullTask, 'jobs'>): [string, number | null, (number | null)[]][] => {
  const rows = jobs.flatMap(
    (job) =>
      job.tokens?.map((row) => ({ step: row.step, tokens: jobTokens({ tokens: [row] }), usd: row.cost_usd })) ?? [
        { step: job.step, tokens: null, usd: null },
      ],
  );
  return [...Map.groupBy(rows, ({ step }) => step)].map(([step, spent]) => [
    step,
    spent.reduce<number | null>((sum, { tokens }) => (sum === null || tokens === null ? null : sum + tokens), 0),
    spent.map(({ usd }) => usd),
  ]);
};

/** Hours from a merged task's start to its merge, else null. */
export const hoursToMerge = (task: Task): number | null =>
  task.outcome === 'merged' && task.end !== null ? (Date.parse(task.end) - Date.parse(task.start)) / HOUR_MS : null;

export const PERIOD_NAMES = ['week', 'month', 'quarter', 'all'] as const;
export type Period = (typeof PERIOD_NAMES)[number];
const PERIODS: Record<Period, number | null> = { week: 7, month: 30, quarter: 90, all: null };

const gaveUp = ({ outcome }: Task): boolean => GAVE_UP.has(outcome);

/** Each value of a filter with its number of tasks; the status `failed` counts every task that gave up. */
export const valueCounts = (tasks: readonly Task[], filter: TaskFilter): Map<string, number> => {
  const counts = countsOf(tasks, filter);
  return filter === 'status' ? counts.set('failed', tasks.filter(gaveUp).length) : counts;
};

const picked = (tasks: readonly Task[], { status, ...rest }: Picks): Task[] =>
  status === 'failed' ? pickedBy(tasks, rest).filter(gaveUp) : pickedBy(tasks, { ...rest, status });

/** The tasks every filter picks that ended within the period before `now`, or still run. */
export const filtered = (tasks: readonly Task[], picks: Picks, period: Period, now: number): Task[] => {
  const days = PERIODS[period];
  const from = days === null ? '' : new Date(now - days * DAY_MS).toISOString();
  return picked(tasks, picks).filter(({ end }) => end === null || end >= from);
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

/**
 * The finished tasks' measures per week of their end, oldest week first: a row for each week in which one of `all` ended, so the
 * weeks stay when a filter leaves tasks out.
 */
export const weekly = (tasks: readonly Task[], all: readonly Task[]): Week[] => {
  const weekOf = ({ end }: Task): string => (end === null ? '' : mondayOf(end));
  const weeks = Map.groupBy(tasks, weekOf);
  return [...new Set(all.map(weekOf))]
    .filter((week) => week !== '')
    .toSorted()
    .map((week) => {
      const ended = weeks.get(week) ?? [];
      return { week, score: mean(scoresOf(ended)), green: greenOf(ended), tokens: mean(mergedTokens(ended)) };
    });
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
  failed: tasks.filter(gaveUp).length,
  score: median(scoresOf(tasks)),
  green: greenOf(tasks),
  tokens: median(mergedTokens(tasks)),
});

/** The phases in which a task spent over twice their typical time. */
export const outliersOf = (task: FullTask, typical: Partial<Record<Phase, number>>, now: number): Phase[] =>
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
export const scoreCosts = (task: FullTask): Phase[] => {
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
