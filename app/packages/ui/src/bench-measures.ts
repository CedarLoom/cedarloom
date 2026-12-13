import type { BenchRun } from '@cedarloom/core';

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
};

/** A configuration with its key, its label and its totals over the suite's tasks. */
export type Total = Cell & { key: string; label: string; configuration: Configuration; tasks: number };

/** A configuration's identity: two configurations whose labels read alike, such as model a/b and model a with effort b, stay apart. */
const keyOf = ({ host, model, effort, variant, version }: Configuration): string =>
  JSON.stringify([host, model, effort ?? null, variant, version ?? null]);

/** A configuration's label, as `cedarloom bench run` prints it: host/model[/effort]/variant[@version]. */
const labelOf = ({ host, model, effort, variant, version }: Configuration): string =>
  `${[host, model, ...(effort === undefined ? [] : [effort]), variant].join('/')}${version === undefined ? '' : `@${version}`}`;

// The tokens a run spent, as the bench's cap counts them: input, output and cache writes.
const spent = ({ tokens }: BenchRun): number =>
  tokens.input_tokens + tokens.output_tokens + tokens.cache_creation_input_tokens;

const sum = (values: readonly number[]): number => values.reduce((total, value) => total + value, 0);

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
  };
};

/** The suites of the runs, the one of the latest run first. */
export const suitesOf = (runs: readonly BenchRun[]): string[] => [
  ...new Set(runs.toReversed().map(({ suite }) => suite)),
];

/** The tasks of the runs and their configurations by key, each in the order of its first run. */
const axesOf = (runs: readonly BenchRun[]): { tasks: string[]; configurations: Map<string, Configuration> } => ({
  tasks: [...new Set(runs.map(({ task }) => task))],
  configurations: new Map(runs.map(({ configuration }) => [keyOf(configuration), configuration])),
});

/** The cell of each task in each configuration, by task, then by configuration key. */
export const matrixOf = (runs: readonly BenchRun[]): Map<string, Map<string, Cell>> => {
  const { tasks, configurations } = axesOf(runs);
  return new Map(
    tasks.map((task) => [
      task,
      new Map(
        [...configurations.keys()].map((key) => [
          key,
          cellOf(runs.filter((run) => run.task === task && keyOf(run.configuration) === key)),
        ]),
      ),
    ]),
  );
};

/**
 * Each configuration's totals: pass@k and pass^k as the share of its tasks whose cell passes, the tokens over all its solved
 * runs and over all its runs, and the mean wall time of a run.
 */
export const totalsOf = (runs: readonly BenchRun[]): Total[] => {
  const { configurations } = axesOf(runs);
  return [...configurations].map(([key, configuration]) => {
    const own = runs.filter((run) => keyOf(run.configuration) === key);
    const cells = [...Map.groupBy(own, ({ task }) => task).values()].map(cellOf).filter(({ k }) => k > 0);
    const share = (measure: 'passAtK' | 'passHatK'): number =>
      cells.length === 0 ? 0 : sum(cells.map((cell) => cell[measure])) / cells.length;
    return Object.assign(cellOf(own), {
      passAtK: share('passAtK'),
      passHatK: share('passHatK'),
      key,
      label: labelOf(configuration),
      configuration,
      tasks: cells.length,
    });
  });
};

/** A configuration's point on the chart; a configuration without a value on an axis has none. */
export const pointsOf = (
  totals: readonly Total[],
  x: Axis,
  y: Axis,
): { key: string; label: string; x: number; y: number }[] =>
  totals.flatMap((total) => {
    const [at, to] = [total[x], total[y]];
    return at === null || to === null || total.k === 0 ? [] : [{ key: total.key, label: total.label, x: at, y: to }];
  });

// The total with the least value, a total without one left out; the first of equals.
const least = (totals: readonly Total[], value: (total: Total) => number | null): Total | null =>
  totals.reduce<Total | null>((best, total) => {
    const mine = value(total);
    const theirs = best === null ? null : value(best);
    return mine !== null && (theirs === null || mine < theirs) ? total : best;
  }, null);

/**
 * The configurations to pick, each none where no configuration qualifies: the highest pass@k (then pass^k, then the fewest
 * tokens per solved task), the fewest tokens per solved task, and the fewest tokens per run, solved or not.
 */
export const recommendationsOf = (
  totals: readonly Total[],
): { pass: Total | null; tokens: Total | null; cost: Total | null } => {
  // A configuration that solved a task has tokens per solved task.
  const passing = totals.filter(({ passAtK }) => passAtK > 0);
  const pass = passing.toSorted(
    (a, b) => b.passAtK - a.passAtK || b.passHatK - a.passHatK || (a.tokensPerSolved ?? 0) - (b.tokensPerSolved ?? 0),
  )[0];
  return {
    pass: pass ?? null,
    tokens: least(totals, ({ tokensPerSolved }) => tokensPerSolved),
    cost: least(totals, ({ tokensPerRun }) => tokensPerRun),
  };
};

/** The suite's tokens over every recorded run, a failed one too, and its runs. */
export const summaryOf = (runs: readonly BenchRun[]): { tokens: number; runs: number } => ({
  tokens: sum(runs.map(spent)),
  runs: runs.length,
});
