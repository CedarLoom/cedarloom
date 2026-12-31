import {
  ConfigMigration,
  AnonymousReport,
  type CliCompat,
  cliCompat,
  type AutonomyFull,
  CleanPlan,
  CliFix,
  ChoiceQuery,
  ChoicesDocument,
  ChoicesMade,
  ChoicesReplayed,
  ConfigFull,
  LastTriage,
  LogDocument,
  type LogQuery,
  type LogRead,
  MishapLog,
  Resources,
  ResourcesPast,
  HealthReport,
  SetupChecks,
  MachineSetup,
  UsageResult,
  type ReplayQuery,
  type TriageQuery,
  type TriageRead,
  type TriageRunState,
} from '@cedarloom/core';
import { type Exec } from './command-runner.ts';
import type { Opened } from './opened.ts';
import { printed, document, whole, capabilities } from './command-output.ts';

/** The mishap log by cause with the date and repository of each Seen line, from `cedarloom mishaps --json`. */
export const mishapLog = (exec: Exec): Promise<Opened<MishapLog>> =>
  whole(exec, 'cedarloom', ['mishaps', '--json'], MishapLog);

/** Each check of how CedarLoom performs, from `cedarloom health --json`, which reads local files and makes no model call. */
export const healthReport = (exec: Exec): Promise<Opened<HealthReport>> =>
  whole(exec, 'cedarloom', ['health', '--json'], HealthReport);

/** What the cleanup would remove and keep, from `cedarloom clean --dry-run --json`, which changes nothing. */
export const cleanPlan = (exec: Exec): Promise<Opened<CleanPlan>> =>
  whole(exec, 'cedarloom', ['clean', '--dry-run', '--json'], CleanPlan);

/** How CedarLoom ran on this machine in the last 30 days without a name, path or text of the user's, from `cedarloom export --json`. */
export const anonymousReport = (exec: Exec): Promise<Opened<AnonymousReport>> =>
  whole(exec, 'cedarloom', ['export', '--json'], AnonymousReport);

/** The checks of `cedarloom doctor --json`, which exits 1 with all of them when one fails. */
export const setupChecks = async (exec: Exec): Promise<Opened<SetupChecks>> => {
  const read = await document(exec, 'cedarloom', ['doctor', '--json'], SetupChecks);
  return read.ok ? { ok: true, value: read.value.data } : read;
};

/**
 * `cedarloom accounts --json --since 24h`: each agent's accounts as its accounts provider reads them now, and the watcher's
 * readings of the last 24 hours.
 */
export const accountsReport = (exec: Exec): Promise<Opened<UsageResult>> =>
  whole(exec, 'cedarloom', ['accounts', '--json', '--since', '24h'], UsageResult);

/** What CedarLoom uses on the machine, in total and by component, from `cedarloom resources --json`. */
export const resources = (exec: Exec): Promise<Opened<Resources>> =>
  whole(exec, 'cedarloom', ['resources', '--json'], Resources);

/** What CedarLoom uses now and the watcher's readings of the last 24 hours, from `cedarloom resources --json --since 24h`. */
export const resourcesPast = (exec: Exec): Promise<Opened<ResourcesPast>> =>
  whole(exec, 'cedarloom', ['resources', '--json', '--since', '24h'], ResourcesPast);

// The most lines a read of the log answers: a day of the watcher's info lines runs to several thousand.
const LOG_LINES = 5000;

/**
 * The newest lines of the watcher's log of a window and least level from `cedarloom logs --json`, oldest first, and
 * whether older lines of the window were left out.
 */
export const logLines = async (exec: Exec, { since, level }: LogQuery): Promise<Opened<LogRead>> => {
  const args = ['logs', '--json', '--since', since, '--level', level, '-n', String(LOG_LINES + 1)];
  const read = await whole(exec, 'cedarloom', args, LogDocument);
  if (!read.ok) return read;
  const { lines } = read.value;
  return { ok: true, value: { lines: lines.slice(-LOG_LINES), cut: lines.length > LOG_LINES } };
};

/** The defaults CedarLoom took in place of asking the owner in a window, newest first, from `cedarloom choices --json`. */
export const choicesMade = async (exec: Exec, { since }: ChoiceQuery): Promise<Opened<ChoicesMade>> => {
  const read = await whole(exec, 'cedarloom', ['choices', '--json', '--since', since], ChoicesDocument);
  return read.ok ? { ok: true, value: { choices: read.value } } : read;
};

/** The decisions of the last 30 days another level would have answered otherwise, from `cedarloom choices --as <level> --json`; `signal` aborts once nobody waits for them. */
export const choicesReplayed = (
  exec: Exec,
  { as, repo }: ReplayQuery,
  signal: AbortSignal,
): Promise<Opened<ChoicesReplayed>> =>
  whole(
    (command, args) => exec(command, args, undefined, signal),
    'cedarloom',
    ['choices', '--as', as, '--json', '--since', '30d', ...(repo === undefined ? [] : ['--repo', repo])],
    ChoicesReplayed,
  );

/** The last triage of a repository's open tickets, from `cedarloom triage <owner/repo> --last --json`, which calls no model. */
export const lastTriage = async (exec: Exec, { repo }: TriageQuery): Promise<Opened<TriageRead>> => {
  const read = await whole(exec, 'cedarloom', ['triage', repo, '--last', '--json'], LastTriage);
  return read.ok ? { ok: true, value: { last: read.value } } : read;
};

/**
 * The triage runs the app started, the latest of each repository kept, so a page opened again shows it. A start while the
 * repository's run goes answers that run and starts no second one.
 */
export const triageRuns = (exec: Exec) => {
  const runs = new Map<string, TriageRunState>();
  const read = ({ repo }: TriageQuery): TriageRunState => runs.get(repo.toLowerCase()) ?? { running: false };
  return {
    read,
    start: (query: TriageQuery): TriageRunState => {
      if (read(query).running) return read(query);
      const run: TriageRunState = { running: true };
      runs.set(query.repo.toLowerCase(), run);
      const args = ['triage', query.repo, '--json'];
      void printed(exec, 'cedarloom', args)
        .then(
          (done) => {
            if (!done.ok) run.refusal = done.refusal;
          },
          () => {
            run.refusal = { code: 'command.stopped', params: { command: ['cedarloom', ...args].join(' ') } };
          },
        )
        .finally(() => {
          run.running = false;
        });
      return run;
    },
  };
};

/** Whether `cedarloom config show --json --local` gives the level of autonomy full. */
export const autonomyFull = (exec: Exec): Promise<Opened<AutonomyFull>> =>
  whole(exec, 'cedarloom', ['config', 'show', '--json', '--local'], ConfigFull);

/** Compares the version of the installed `cedarloom` with this app's. */
export const cliCompatibility = async (exec: Exec, app: string): Promise<CliCompat> => {
  return cliCompat(await capabilities(exec), app);
};

/** The agents on the computer with their plugin and sign-in, from `cedarloom setup --machine --json`, which changes nothing. */
export const machineSetup = (exec: Exec): Promise<Opened<MachineSetup>> =>
  whole(exec, 'cedarloom', ['setup', '--machine', '--json'], MachineSetup);

/** Installs the plugin in the agents that lack it and sets the models the user config lacks: the owner said yes. */
export const machineInstall = (exec: Exec): Promise<Opened<string>> =>
  printed(exec, 'cedarloom', ['setup', '--machine', '--yes']);

/** Runs `cedarloom update`, updating the plugin and CLI and restarting a running watcher; `rewrite` says yes to the rewrite of the config. */
export const cliUpdate = (exec: Exec, rewrite = false): Promise<Opened<string>> =>
  printed(exec, 'cedarloom', ['update', '--json', ...(rewrite ? ['--migrate-config'] : [])]);

/** What `cedarloom config migrate` would change, from its dry run, which writes nothing. */
export const configMigration = (exec: Exec): Promise<Opened<ConfigMigration>> =>
  whole(exec, 'cedarloom', ['config', 'migrate', '--dry-run', '--json'], ConfigMigration);

/** Rewrites the config of an earlier form: the owner said yes. */
export const configMigrate = (exec: Exec): Promise<Opened<string>> => printed(exec, 'cedarloom', ['config', 'migrate']);

const cliFixArgs = (fix: CliFix): readonly string[] => {
  if (fix.kind === 'watcher-start') return ['start'];
  if (fix.kind === 'watcher-stop') return ['stop'];
  if (fix.kind === 'watcher-poll') return ['poll'];
  if (fix.kind === 'watcher-restart') return ['restart'];
  if (fix.kind === 'clean') return ['clean'];
  if (fix.kind === 'config-set') return ['config', 'set', fix.key, fix.value];
  return ['cap', fix.task, 'x2'];
};

/** Runs an allowlisted `cedarloom` CLI fix action and returns what the command printed. */
export const runCliFix = (exec: Exec, fix: CliFix): Promise<Opened<string>> =>
  printed(exec, 'cedarloom', cliFixArgs(fix));
