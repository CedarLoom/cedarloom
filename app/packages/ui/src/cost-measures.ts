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
  agents: [string, number][];
  calls: { failed: number; repeated: number } | null;
  jobs: JobRow[];
};

// Most tokens first; a job whose tokens are unread goes last.
const byTokens = (a: { tokens: number | null }, b: { tokens: number | null }): number =>
  (b.tokens ?? -1) - (a.tokens ?? -1);

/** Each period's measures with the jobs that ended in it. */
export const periodsOf = ({ periods, rows }: Pick<Report, 'periods' | 'rows'>): Period[] =>
  periods.map(({ window: { since, until }, merges, firstTryRate, runs, tokensPerMerge, tokensPerMergeByAgent }) => {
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
      agents: Object.entries(tokensPerMergeByAgent),
      calls,
      jobs,
    };
  });

/** The periods with a merge or a job and those without, each newest first. */
export const byActivity = (periods: readonly Period[]): { active: Period[]; empty: Period[] } => {
  const newest = periods.toReversed();
  const active = ({ merges, jobs }: Period): boolean => merges > 0 || jobs.length > 0;
  return { active: newest.filter(active), empty: newest.filter((period) => !active(period)) };
};

/**
 * Per model, the tokens of every job of the tasks that ended in the window (the report's tasks), failed and stopped ones
 * included, over its merged tasks, rounded; most first. None without a merged task.
 */
export const perModel = (tasks: readonly Task[]): { model: string; tokens: number }[] => {
  const merges = tasks.filter(({ outcome }) => outcome === 'merged').length;
  if (merges === 0) return [];
  const sums = new Map<string, number>();
  for (const row of tasks.flatMap(({ jobs }) => jobs.flatMap(({ tokens }) => tokens ?? []))) {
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
export const topMerged = (tasks: readonly Task[], count: number): { task: Task; tokens: number }[] =>
  tasks
    .flatMap((task) => {
      const tokens = task.outcome === 'merged' ? tokensOf(task) : null;
      return tokens === null ? [] : [{ task, tokens }];
    })
    .toSorted((a, b) => b.tokens - a.tokens)
    .slice(0, count);

/**
 * The window's key numbers: its jobs' tokens, null when a job's are unread, its merged changes, the tokens per merged
 * change and the first-try rate of its ended tasks.
 */
export type CostTiles = { tokens: number | null; merges: number; perMerge: number | null; firstTry: number | null };

export const costTiles = ({ periods, rows }: Pick<Report, 'periods' | 'rows'>): CostTiles => {
  const tokens = rows.some((row) => row.tokens === null) ? null : rows.reduce((sum, row) => sum + (row.tokens ?? 0), 0);
  const merges = periods.reduce((sum, period) => sum + period.merges, 0);
  const ended = periods.reduce((sum, period) => sum + period.runs.tasks, 0);
  // Each period's rate is rounded, its count of first tries whole.
  const firsts = periods.reduce((sum, period) => sum + Math.round(period.firstTryRate * period.runs.tasks), 0);
  return {
    tokens,
    merges,
    perMerge: tokens === null || merges === 0 ? null : Math.round(tokens / merges),
    firstTry: ended === 0 ? null : firsts / ended,
  };
};
