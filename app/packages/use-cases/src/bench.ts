import {
  type BenchAdd,
  type BenchCandidate,
  BenchPlan,
  BenchPromote,
  type BenchPromoteApply,
  BenchRun,
  type BenchRunPicks,
  type BenchState,
  BenchScope,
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
      configurations: z.array(BenchRun.shape.configuration).default([]),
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
const benchRunArgs = ({ suite, tasks, configs, grade, efforts, k, mode, flow: template }: BenchRunPicks): string[] => [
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

// What the bench run lock's refusal says when another suite run holds it.
const LOCK_HELD = /bench-run\.lock: held by PID/;

// The refusal of a start while the suite run of state still runs, else null.
const running = (state: BenchState | null): Opened<never> | null =>
  state?.running === true
    ? { ok: false, refusal: { code: 'bench.running', params: { suite: state.suite, started: state.started } } }
    : null;

/**
 * Starts `cedarloom bench run` with the picks on its own, past this app's exit; refused while the latest suite run still runs,
 * also where another start took the lock between the state read and this start, and without cedarloom.
 */
export const benchStart = async (
  start: Start,
  readState: () => Promise<BenchState | null>,
  picks: BenchRunPicks,
): Promise<Opened<{ started: true }>> => {
  const before = running(await readState());
  if (before !== null) return before;
  const args = benchRunArgs(picks);
  const started = await start('cedarloom', args);
  if (started === null) return { ok: false, refusal: { code: 'command.missing', params: { command: 'cedarloom' } } };
  if (started === 'started') return { ok: true, value: { started: true } };
  return (LOCK_HELD.test(started.stderr) ? running(await readState()) : null) ?? failed('cedarloom', args, started);
};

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
