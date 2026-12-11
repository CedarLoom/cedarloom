import type { components } from './openapi.d.ts';

/** A task record of `cedarloom tasks --json`. */
export type Task = components['schemas']['TaskList']['tasks'][number];
type Job = Task['jobs'][number];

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
export const durationOf = (task: Task, now: number): number =>
  (task.end === null ? now : Date.parse(task.end)) - Date.parse(task.start);

export const PERIOD_NAMES = ['week', 'month', 'quarter', 'all'] as const;
export type Period = (typeof PERIOD_NAMES)[number];
const PERIODS: Record<Period, number | null> = { week: 7, month: 30, quarter: 90, all: null };

export const STATUS_NAMES = ['running', 'owner', 'merged', 'failed', 'stopped'] as const;
export type Status = (typeof STATUS_NAMES)[number];

/** A task's outcome; while it has none, owner when its last needs-owner wait is open, else running. */
export const statusOf = (task: Task): string =>
  task.outcome ?? (task.phases.owner.at(-1)?.end === null ? 'owner' : 'running');

/** The tasks of a repository, a model and a status ('' for all) that ended within the period before `now`, or still run. */
export const filtered = (
  tasks: readonly Task[],
  { repo, model, status, period }: { repo: string; model: string; status: '' | Status; period: Period },
  now: number,
): Task[] => {
  const days = PERIODS[period];
  const from = days === null ? '' : new Date(now - days * DAY_MS).toISOString();
  return tasks.filter(
    (task) =>
      (repo === '' || task.repo === repo) &&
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

// The Monday (UTC) of the week of a time, as YYYY-MM-DD.
const mondayOf = (time: string): string => {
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
    .map(([week, ended]) => {
      const tested = ended.filter(({ phases }) => phases.ci.length > 0);
      const merged = ended.flatMap((task) => {
        const tokens = task.outcome === 'merged' ? tokensOf(task) : null;
        return tokens === null ? [] : [tokens];
      });
      return {
        week,
        score: mean(ended.flatMap(({ score }) => (score === null ? [] : [score]))),
        green: mean(tested.map(({ phases }) => Number(phases.ci[0]?.result === 'green'))),
        tokens: mean(merged),
      };
    });
};
