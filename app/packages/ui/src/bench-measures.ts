import type { BenchRun, BenchState } from '@cedarloom/core';

export type { BenchRun };
type Configuration = BenchRun['configuration'];

/** The measures a chart axis can show: pass@k and pass^k as shares of the tasks, tokens per solved task and wall time per run. */
export const AXES = ['passAtK', 'passHatK', 'tokensPerSolved', 'wallMs'] as const;
export type Axis = (typeof AXES)[number];

/** A cell of runs of one task in one configuration, or a configuration's runs over all tasks. */
export type Cell = {
  /** The runs that count: a run whose worker failed counts in none. */
  k: number;
  solved: number;
  passAtK: number;
  passHatK: number;
  tokensPerSolved: number | null;
  tokensPerRun: number | null;
  wallMs: number | null;
  /** Every recorded run, a failed one too, oldest first. */
  runs: readonly BenchRun[];
  /** The runs the latest suite run planned here and has not recorded: still running, or it stopped before them. */
  missing: number;
};

/** The bounds of a 95% interval. */
export type Interval = { low: number; high: number };

/**
 * A configuration with its key, its label and its totals over the suite's tasks: its solve rate is the mean over its tasks of
 * each task's solved share, with its 95% interval clustered by task, none on fewer than two tasks.
 */
export type Total = Cell & {
  key: string;
  label: string;
  configuration: Configuration;
  tasks: number;
  shares: ReadonlyMap<string, number>;
  solveRate: number;
  interval: Interval | null;
};

/** A configuration's identity: two configurations whose labels read alike, such as model a/b and model a with effort b, stay apart. */
const keyOf = ({ agent, model, effort, variant, flow, version }: Configuration): string =>
  JSON.stringify([agent, model, effort ?? null, variant, flow ?? null, version ?? null]);

/** A configuration's label, as `cedarloom bench run` prints it: agent/model[/effort]/variant[+flow:<flow>][@version]. */
const labelOf = ({ agent, model, effort, variant, flow, version }: Configuration): string =>
  `${[agent, model, ...(effort === undefined ? [] : [effort]), variant].join('/')}${flow === undefined ? '' : `+flow:${flow}`}${version === undefined ? '' : `@${version}`}`;

// The tokens a run spent, as the bench's cap counts them: input, output and cache writes.
const spent = ({ tokens }: BenchRun): number =>
  tokens.input_tokens + tokens.output_tokens + tokens.cache_creation_input_tokens;

const sum = (values: readonly number[]): number => values.reduce((total, value) => total + value, 0);

const mean = (values: readonly number[]): number => (values.length === 0 ? 0 : sum(values) / values.length);

// The 95% interval of the mean of per-task values, within the bounds the values can reach: their standard error over the
// tasks is the one clustered by task (Miller, arXiv 2411.00640); one task gives none.
const intervalOf = (values: readonly number[], least: number): Interval | null => {
  const n = values.length;
  if (n < 2) return null;
  const middle = mean(values);
  const error = Math.sqrt(sum(values.map((value) => (value - middle) ** 2)) / (n * (n - 1)));
  return { low: Math.max(least, middle - 1.96 * error), high: Math.min(1, middle + 1.96 * error) };
};

// The runs that count in a cell.
const counted = (runs: readonly BenchRun[]): BenchRun[] => runs.filter(({ error }) => error === null);

/** A task's cell: pass@k (any run solved it), pass^k (every run did), the tokens over the solved runs and the mean wall time. */
const cellOf = (all: readonly BenchRun[]): Cell => {
  const runs = counted(all);
  const solved = runs.filter((run) => run.solved).length;
  const tokens = sum(runs.map(spent));
  return {
    k: runs.length,
    solved,
    passAtK: solved > 0 ? 1 : 0,
    passHatK: runs.length > 0 && solved === runs.length ? 1 : 0,
    tokensPerSolved: solved > 0 ? Math.round(tokens / solved) : null,
    tokensPerRun: runs.length > 0 ? Math.round(tokens / runs.length) : null,
    wallMs: runs.length > 0 ? Math.round(sum(runs.map(({ wallMs }) => wallMs)) / runs.length) : null,
    runs: all,
    missing: 0,
  };
};

/**
 * The latest suite run when it has recorded fewer runs than it planned: its start, its planned and recorded runs, whether it still
 * runs, stopped (with why, as its state says) or is unknown (its state names another run), its planned cells (a task and a
 * configuration each) and the runs each cell lacks, by task and configuration key: its k less the cell's recorded runs.
 */
export type Progress = {
  started: string;
  planned: number;
  recorded: number;
  status: 'running' | 'stopped' | 'unknown';
  stopped: string | null;
  cells: readonly { task: string; configuration: Configuration }[];
  missing: (task: string, key: string) => number;
};

// The latest suite run's status, and why it stopped, as its state says when the state names that run.
const statusOf = (
  state: BenchState | null,
  suite: string | undefined,
  started: string,
): Pick<Progress, 'status' | 'stopped'> => {
  if (state === null || state.suite !== suite || state.started !== started) return { status: 'unknown', stopped: null };
  return state.running ? { status: 'running', stopped: null } : { status: 'stopped', stopped: state.stopped };
};

export const progressOf = (runs: readonly BenchRun[], state: BenchState | null): Progress | null => {
  const started = runs.reduce<string | undefined>(
    (latest, run) =>
      run.started !== undefined && (latest === undefined || run.started > latest) ? run.started : latest,
    undefined,
  );
  const own = runs.filter((run) => run.started === started);
  const { planned, k, cells } = own[0] ?? {};
  // A line written before k and the planned cells has no progress to show.
  if (started === undefined || planned === undefined || k === undefined || cells === undefined || own.length >= planned)
    return null;
  const planning = new Set(cells.map((cell) => JSON.stringify([cell.task, keyOf(cell.configuration)])));
  return {
    started,
    planned,
    recorded: own.length,
    ...statusOf(state, own[0]?.suite, started),
    cells,
    missing: (task, key) =>
      planning.has(JSON.stringify([task, key]))
        ? Math.max(0, k - own.filter((run) => run.task === task && keyOf(run.configuration) === key).length)
        : 0,
  };
};

/** The suites of the runs, the one of the latest run first. */
export const suitesOf = (runs: readonly BenchRun[]): string[] => [
  ...new Set(runs.toReversed().map(({ suite }) => suite)),
];

/**
 * The tasks of the runs and their configurations by key, each in the order of its first run, then those only the latest suite run
 * planned: a configuration or task with no recorded run still has its column or row, its cells missing.
 */
const axesOf = (
  runs: readonly BenchRun[],
  progress: Progress | null,
): { tasks: string[]; configurations: Map<string, Configuration> } => {
  const planned = progress?.cells ?? [];
  return {
    tasks: [...new Set([...runs, ...planned].map(({ task }) => task))],
    configurations: new Map([...runs, ...planned].map(({ configuration }) => [keyOf(configuration), configuration])),
  };
};

/** The title of each task, from its latest run that records one; a task without one has none. */
export const headingsOf = (runs: readonly BenchRun[]): Map<string, string> =>
  new Map(runs.flatMap(({ task, heading }) => (heading === undefined ? [] : [[task, heading] as const])));

/** The cell of each task in each configuration, by task, then by configuration key. */
export const matrixOf = (runs: readonly BenchRun[], progress: Progress | null): Map<string, Map<string, Cell>> => {
  const { tasks, configurations } = axesOf(runs, progress);
  return new Map(
    tasks.map((task) => [
      task,
      new Map(
        [...configurations.keys()].map((key) => [
          key,
          {
            ...cellOf(runs.filter((run) => run.task === task && keyOf(run.configuration) === key)),
            missing: progress?.missing(task, key) ?? 0,
          },
        ]),
      ),
    ]),
  );
};

/**
 * Each configuration's totals: pass@k and pass^k as the share of its tasks whose cell passes, the tokens over all its solved
 * runs and over all its runs, and the mean wall time of a run.
 */
export const totalsOf = (runs: readonly BenchRun[], progress: Progress | null = null): Total[] => {
  const { configurations } = axesOf(runs, progress);
  return [...configurations].map(([key, configuration]) => {
    const own = runs.filter((run) => keyOf(run.configuration) === key);
    const cells = [...Map.groupBy(own, ({ task }) => task)]
      .map(([task, taskRuns]) => [task, cellOf(taskRuns)] as const)
      .filter(([, { k }]) => k > 0);
    const shares = new Map(cells.map(([task, { solved, k }]) => [task, solved / k]));
    return Object.assign(cellOf(own), {
      passAtK: mean(cells.map(([, cell]) => cell.passAtK)),
      passHatK: mean(cells.map(([, cell]) => cell.passHatK)),
      key,
      label: labelOf(configuration),
      configuration,
      tasks: cells.length,
      shares,
      solveRate: mean([...shares.values()]),
      interval: intervalOf([...shares.values()], 0),
    });
  });
};

/** A configuration's point on the chart, with its total; a configuration without a value on an axis has none. */
export const pointsOf = <T extends Total>(totals: readonly T[], x: Axis, y: Axis): (T & { x: number; y: number })[] =>
  totals.flatMap((total) => {
    const [at, to] = [total[x], total[y]];
    return at === null || to === null || total.k === 0 ? [] : [{ ...total, x: at, y: to }];
  });

const position = ({ x, y }: { x: number; y: number }): string => `${String(x)} ${String(y)}`;

/** Each point with its sideways shift in marks, so the points of one position sit side by side around it, the first leftmost. */
export const tieShifts = <T extends { x: number; y: number }>(points: readonly T[]): (T & { shift: number })[] => {
  const counts = new Map<string, number>();
  for (const point of points) counts.set(position(point), (counts.get(position(point)) ?? 0) + 1);
  const seen = new Map<string, number>();
  return points.map((point) => {
    const at = seen.get(position(point)) ?? 0;
    seen.set(position(point), at + 1);
    return { ...point, shift: at - ((counts.get(position(point)) ?? 1) - 1) / 2 };
  });
};

// The total with the least value, a total without one left out; the first of equals.
const least = (totals: readonly Total[], value: (total: Total) => number | null): Total | null =>
  totals.reduce<Total | null>((best, total) => {
    const mine = value(total);
    const theirs = best === null ? null : value(best);
    return mine !== null && (theirs === null || mine < theirs) ? total : best;
  }, null);

/**
 * The top two configurations by solve rate, the mean of their differences paired by the tasks both ran, and its 95% interval,
 * none on fewer than two shared tasks.
 */
export type Unseparated = { first: Total; second: Total; lead: number; difference: Interval | null };

// The differences of two configurations' solved shares on the tasks both ran.
const pairedOf = (first: Total, second: Total): number[] =>
  [...first.shares].flatMap(([task, share]) => {
    const theirs = second.shares.get(task);
    return theirs === undefined ? [] : [share - theirs];
  });

// The top two as unseparated unless the interval of their paired difference lies above 0.
const unseparatedOf = (first: Total, second: Total | undefined): Unseparated | null => {
  if (second === undefined) return null;
  const paired = pairedOf(first, second);
  const difference = intervalOf(paired, -1);
  return difference !== null && difference.low > 0 ? null : { first, second, lead: mean(paired), difference };
};

/**
 * The configurations to pick, each none where no configuration qualifies: the highest solve rate, where the 95% interval of the
 * paired difference of the top two lies above 0 (else the two as unseparated), the fewest tokens per solved task, and the fewest tokens per run, solved
 * or not.
 */
export const recommendationsOf = (
  totals: readonly Total[],
): { pass: Total | null; unseparated: Unseparated | null; tokens: Total | null; cost: Total | null } => {
  const [first, second] = totals.filter(({ tasks }) => tasks > 0).toSorted((a, b) => b.solveRate - a.solveRate);
  const top = first !== undefined && first.solveRate > 0 ? first : null;
  const unseparated = top === null ? null : unseparatedOf(top, second);
  return {
    pass: unseparated === null ? top : null,
    unseparated,
    tokens: least(totals, ({ tokensPerSolved }) => tokensPerSolved),
    cost: least(totals, ({ tokensPerRun }) => tokensPerRun),
  };
};

/** The suite's tokens over every recorded run, a failed one too, and its runs. */
export const summaryOf = (runs: readonly BenchRun[]): { tokens: number; runs: number } => ({
  tokens: sum(runs.map(spent)),
  runs: runs.length,
});
