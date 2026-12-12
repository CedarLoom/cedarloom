import type { components } from './openapi.d.ts';
import { type Task, tokensOf } from './task-measures.ts';

type Report = components['schemas']['CostReport'];
/** A job of `cedarloom measures --rows`. */
export type JobRow = Report['rows'][number];

/** A period of the window: its measures (the first-try rate null where no task ended), its jobs' failed and repeated tool calls (null when none was counted) and its jobs, most tokens first. */
export type Period = {
  since: string;
  until: string;
  merges: number;
  firstTryRate: number | null;
  tokensPerMerge: number;
  hosts: [string, number][];
  calls: { failed: number; repeated: number } | null;
  jobs: JobRow[];
};

// Most tokens first; a job whose tokens are unread goes last.
const byTokens = (a: { tokens: number | null }, b: { tokens: number | null }): number =>
  (b.tokens ?? -1) - (a.tokens ?? -1);

/** Each period's measures with the jobs that ended in it. */
export const periodsOf = ({ periods, rows }: Pick<Report, 'periods' | 'rows'>): Period[] =>
  periods.map(({ window: { since, until }, merges, firstTryRate, runs, tokensPerMerge, tokensPerMergeByHost }) => {
    const jobs = rows.filter(({ end }) => end >= since && end < until).toSorted(byTokens);
    const counted = jobs.flatMap(({ calls }) => (calls === null ? [] : [calls]));
    const calls =
      counted.length === 0
        ? null
        : counted.reduce((sum, c) => ({ failed: sum.failed + c.failed, repeated: sum.repeated + c.repeated }));
    return {
      since,
      until,
      merges,
      firstTryRate: runs.tasks === 0 ? null : firstTryRate,
      tokensPerMerge,
      hosts: Object.entries(tokensPerMergeByHost),
      calls,
      jobs,
    };
  });

/** The window the periods cover, from the first one's start to the last one's end; null without a period. */
export const windowOf = (periods: readonly Period[]): { since: string; until: string } | null => {
  const [first, last] = [periods[0], periods.at(-1)];
  return first === undefined || last === undefined ? null : { since: first.since, until: last.until };
};

// The tasks that ended in the window with an outcome.
const endedIn = (tasks: readonly Task[], window: { since: string; until: string } | null): Task[] =>
  window === null
    ? []
    : tasks.filter(({ outcome, end }) => outcome !== null && end !== null && end >= window.since && end < window.until);

/**
 * Per model, the tokens of every job of the tasks that ended in the window, failed and stopped ones included, over its merged
 * tasks, rounded; most first. None without a merged task.
 */
export const perModel = (
  tasks: readonly Task[],
  window: { since: string; until: string } | null,
): { model: string; tokens: number }[] => {
  const ended = endedIn(tasks, window);
  const merges = ended.filter(({ outcome }) => outcome === 'merged').length;
  if (merges === 0) return [];
  const sums = new Map<string, number>();
  for (const row of ended.flatMap(({ jobs }) => jobs.flatMap(({ tokens }) => tokens ?? []))) {
    const spent = row.input_tokens + row.output_tokens + row.cache_creation_input_tokens;
    sums.set(row.model, (sums.get(row.model) ?? 0) + spent);
  }
  return [...sums]
    .map(([model, tokens]) => ({ model, tokens: Math.round(tokens / merges) }))
    .toSorted((a, b) => b.tokens - a.tokens || a.model.localeCompare(b.model));
};

/** The window's jobs and their tokens per kind as the rows name it, most tokens first; a job of unread tokens adds none. */
export const perKind = (rows: readonly JobRow[]): { kind: string; jobs: number; tokens: number }[] =>
  [...Map.groupBy(rows, ({ kind }) => kind)]
    .map(([kind, jobs]) => ({
      kind,
      jobs: jobs.length,
      tokens: jobs.reduce((sum, { tokens }) => sum + (tokens ?? 0), 0),
    }))
    .toSorted((a, b) => b.tokens - a.tokens || a.kind.localeCompare(b.kind));

/** The merged tasks of the window with the most tokens, at most `count`, most first; a task with unread tokens is left out. */
export const topMerged = (
  tasks: readonly Task[],
  window: { since: string; until: string } | null,
  count: number,
): { task: Task; tokens: number }[] =>
  endedIn(tasks, window)
    .flatMap((task) => {
      const tokens = task.outcome === 'merged' ? tokensOf(task) : null;
      return tokens === null ? [] : [{ task, tokens }];
    })
    .toSorted((a, b) => b.tokens - a.tokens)
    .slice(0, count);
