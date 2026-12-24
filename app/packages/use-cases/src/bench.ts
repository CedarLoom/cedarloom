import {
  type BenchAdd,
  type BenchCandidate,
  type BenchCompare,
  BenchComparison,
  BenchExport,
  BenchPlan,
  BenchPromote,
  type BenchPromoteApply,
  BenchConfiguration,
  BenchRunList,
  type BenchRunPicks,
  type BenchRunSummary,
  BenchScope,
  BenchShow,
  BenchShowTry,
  BenchSuiteName,
  type BenchSuites,
} from '@cedarloom/core';
import { z } from 'zod';
import { type Exec, type Start } from './command-runner.ts';
import type { Opened } from './opened.ts';
import { failed, printed, whole, partial } from './command-output.ts';
import { configSet } from './settings.ts';

// The bench add arguments of a task, a suite and a scope.
const benchAddArgs = ({ issue, suite, scope }: BenchAdd): string[] => [
  'bench',
  'add',
  issue,
  '--suite',
  suite,
  '--scope',
  scope,
];

/** Adds the task of an issue to a suite of a scope with `cedarloom bench add`, which reads it from GitHub. */
export const benchAdd = (exec: Exec, add: BenchAdd): Promise<Opened<string>> =>
  printed(exec, 'cedarloom', benchAddArgs(add));

// Each suite file of `cedarloom bench list --json` with its scope, or with why the command refused it. bench add --suite
// <name> writes <name>.json, so a suite goes by its file's name, not the name inside it; a file no --suite names is left out.
export const BenchList = z
  .array(
    z.object({
      scope: BenchScope,
      file: z.string(),
      error: z.string().optional(),
      tasks: z.array(z.object({ title: z.string() })).default([]),
      configurations: z.array(BenchConfiguration).default([]),
    }),
  )
  .transform((listed) => ({
    suites: listed.flatMap(({ scope, file, error, tasks, configurations }) => {
      const name = /([^/\\]+)\.json$/.exec(file)?.[1] ?? '';
      return error === undefined && BenchSuiteName.safeParse(name).success
        ? [{ name, scope, tasks: tasks.map(({ title }) => title), configurations }]
        : [];
    }),
  }));

/** The suites of the user and project suite folders; a warning when the command refused a suite file, which it leaves out. */
export const benchSuites = (exec: Exec): Promise<Opened<BenchSuites>> =>
  partial(exec, ['bench', 'list', '--json'], BenchList);

// The arguments of `cedarloom bench run` for the picks; the clone it runs in is the repository's.
const benchRunArgs = ({
  suite,
  tasks,
  configs,
  grade,
  efforts,
  k,
  mode,
  flow: template,
  review,
}: BenchRunPicks): string[] => [
  'bench',
  'run',
  suite,
  ...tasks.flatMap((task) => ['--task', task]),
  ...configs.flatMap((config) => ['--config', config]),
  ...(grade === null ? [] : ['--grade', grade]),
  ...(efforts.length === 0 ? [] : ['--effort', efforts.join(',')]),
  ...(k === null ? [] : ['--k', String(k)]),
  ...(mode === null ? [] : ['--mode', mode]),
  ...(template === null ? [] : ['--flow', template]),
  ...(review === null ? [] : ['--review', review]),
];

/** The runs a bench run of the picks would start, from `cedarloom bench run --dry-run --json`, which starts none. */
export const benchPlan = (exec: Exec, picks: BenchRunPicks): Promise<Opened<BenchPlan>> =>
  whole(exec, 'cedarloom', [...benchRunArgs(picks), '--dry-run', '--json'], BenchPlan);

/** The comparison `cedarloom bench promote --json` gives of a suite's held-out runs; it applies nothing. */
export const benchPromote = (exec: Exec, suite: string): Promise<Opened<BenchPromote>> =>
  whole(exec, 'cedarloom', ['bench', 'promote', suite, '--json'], BenchPromote);

/**
 * Applies each models change `cedarloom bench promote` suggests now for the risk class with `cedarloom config set`, so only a
 * change the bench decided reaches the config; refused where its changes now differ from the ones the owner confirmed, as after
 * new runs. Answers the comparison after the change.
 */
export const benchPromoteApply = async (
  exec: Exec,
  { suite, risk, changes: confirmed }: Pick<BenchPromoteApply, 'suite' | 'risk' | 'changes'>,
): Promise<Opened<BenchPromote>> => {
  const now = await benchPromote(exec, suite);
  if (!now.ok) return now;
  const changes = now.value.classes.find((c) => c.risk === risk)?.changes ?? [];
  const shown = JSON.stringify(changes.map(({ key, value }) => ({ key, value })));
  if (changes.length === 0 || shown !== JSON.stringify(confirmed))
    return { ok: false, refusal: { code: 'bench.no-suggestion', params: { suite, risk } } };
  for (const { scope, key, value } of changes) {
    // oxlint-disable-next-line no-await-in-loop -- each config set writes the same file, so they run one after another
    const done = await configSet(exec, scope, key, JSON.stringify(value));
    if (!done.ok) return done;
  }
  return benchPromote(exec, suite);
};

/** Every recorded bench run, the newest first, from `cedarloom bench runs --json`. */
export const benchRunList = (exec: Exec): Promise<Opened<BenchRunList>> =>
  whole(exec, 'cedarloom', ['bench', 'runs', '--json'], BenchRunList);

/** One bench run in full, from `cedarloom bench show <run> --json`. */
export const benchShow = (exec: Exec, run: string): Promise<Opened<BenchShow>> =>
  whole(exec, 'cedarloom', ['bench', 'show', run, '--json'], BenchShow);

/** One try of a bench run in full, from `cedarloom bench show <run> <try> --json`. */
export const benchShowTry = (exec: Exec, run: string, number: string): Promise<Opened<BenchShowTry>> =>
  whole(exec, 'cedarloom', ['bench', 'show', run, number, '--json'], BenchShowTry);

/** One ended bench run as the file made to be shared, from `cedarloom bench export --dry-run`, which writes none. */
export const benchExport = (exec: Exec, run: string, titles: boolean): Promise<Opened<BenchExport>> =>
  whole(exec, 'cedarloom', ['bench', 'export', run, ...(titles ? ['--with-titles'] : []), '--dry-run'], BenchExport);

/** Own runs, then exported files, side by side, from `cedarloom bench compare --json` with the files on stdin. */
export const benchCompare = (exec: Exec, { runs, files }: BenchCompare): Promise<Opened<BenchComparison>> => {
  const args = ['bench', 'compare', ...runs, ...(files.length === 0 ? [] : ['-']), '--json'];
  const input = JSON.stringify(files);
  return whole((command, a) => exec(command, a, a === args ? input : undefined), 'cedarloom', args, BenchComparison);
};

// The bench run that runs now, null for none.
const runningNow = async (exec: Exec): Promise<Opened<BenchRunSummary | null>> => {
  const list = await benchRunList(exec);
  return list.ok ? { ok: true, value: list.value.runs.find(({ state }) => state === 'running') ?? null } : list;
};

/** Stops a running bench run with `cedarloom bench stop`; refused for one that no longer runs, also where it ended since that read. */
export const benchStop = async (exec: Exec, run: string): Promise<Opened<string>> => {
  const ended = async (): Promise<Opened<never> | null> => {
    const now = await runningNow(exec);
    if (!now.ok) return now;
    return now.value?.run === run ? null : { ok: false, refusal: { code: 'bench.not-running', params: {} } };
  };
  const before = await ended();
  if (before !== null) return before;
  const done = await printed(exec, 'cedarloom', ['bench', 'stop', run]);
  return done.ok ? done : ((await ended()) ?? done);
};

// Starts a cedarloom command on its own, past this app's exit; null for one that started, else why it did not.
const startedAlone = async (start: Start, args: readonly string[]): Promise<Opened<never> | null> => {
  const started = await start('cedarloom', args);
  if (started === null) return { ok: false, refusal: { code: 'command.missing', params: { command: 'cedarloom' } } };
  return started === 'started' ? null : failed('cedarloom', args, started);
};
const STARTED = { ok: true, value: { started: true } } as const;

// Starts `cedarloom bench run` with args; refused while a bench run runs, also where another start took the lock between that read and
// this start.
const startRun = async (exec: Exec, start: Start, args: readonly string[]): Promise<Opened<{ started: true }>> => {
  const refused = async (): Promise<Opened<never> | null> => {
    const now = await runningNow(exec);
    if (!now.ok) return now;
    if (now.value === null) return null;
    const { suite, started } = now.value;
    return { ok: false, refusal: { code: 'bench.running', params: { suite, started } } };
  };
  const before = await refused();
  if (before !== null) return before;
  const why = await startedAlone(start, args);
  return why === null ? STARTED : ((await refused()) ?? why);
};

/** Starts `cedarloom bench run` with the picks on its own. */
export const benchStart = (exec: Exec, start: Start, picks: BenchRunPicks): Promise<Opened<{ started: true }>> =>
  startRun(exec, start, benchRunArgs(picks));

/** Starts a bench run of the same plan as `run` on its own, with `cedarloom bench run --again`. */
export const benchAgain = (exec: Exec, start: Start, run: string): Promise<Opened<{ started: true }>> =>
  startRun(exec, start, ['bench', 'run', '--again', run]);

/** Grades the kept tries of a bench run again on its own, with `cedarloom bench rescore --run`. */
export const benchRescore = async (start: Start, run: string): Promise<Opened<{ started: true }>> =>
  (await startedAlone(start, ['bench', 'rescore', '--run', run])) ?? STARTED;

// What `cedarloom bench add --dry-run --json` prints: the suite file, the task, and why bench suggest ranks it.
export const BenchDryRun = z.object({
  file: z.string(),
  task: z.object({ successCriteria: z.array(z.string()), tags: z.array(z.string()) }),
  reason: z.string().nullable(),
});

// The value of a task's tag `<name>:<value>`, null without one.
const tagOf = (tags: readonly string[], name: string): string | null =>
  tags.find((tag) => tag.startsWith(`${name}:`))?.slice(name.length + 1) ?? null;

/** What adding the task of an issue to a suite of a scope would add, from `cedarloom bench add --dry-run --json`, which writes nothing. */
export const benchCandidate = async (exec: Exec, add: BenchAdd): Promise<Opened<BenchCandidate>> => {
  const read = await whole(exec, 'cedarloom', [...benchAddArgs(add), '--dry-run', '--json'], BenchDryRun);
  if (!read.ok) return read;
  const { file, task, reason } = read.value;
  const tags = { kind: tagOf(task.tags, 'kind'), size: tagOf(task.tags, 'size') };
  return { ok: true, value: { file, ...tags, checks: task.successCriteria, reason } };
};
