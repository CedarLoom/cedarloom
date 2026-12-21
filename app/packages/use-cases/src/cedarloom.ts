import {
  type AgentRoleEdit,
  GitHubRepo,
  type ArtifactQuery,
  agentScopeRefusal,
  type AgentSetup,
  agentSetupOf,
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
  PrintedVersion,
  type CliCompat,
  cliCompat,
  type CommandOutput,
  extractCliVersion,
  type NeedsHumanNever,
  type CapChange,
  type HoldChange,
  type ModelChange,
  ModelChoices,
  ModelOverrides,
  type CliFix,
  ConfigCompare,
  ConfigFeatures,
  ConfigFiles,
  type ConfigScope,
  ConfigShow,
  ConfigThresholds,
  type AttentionThresholds,
  type CostReport,
  type CostWindow,
  type FeatureStates,
  type FeatureSwitch,
  type FeatureSwitched,
  featureEffects,
  type DismissType,
  type Finding,
  type Flow,
  flowWaits,
  formatCandidates,
  type JsonValue,
  GateDecided,
  type GateDecision,
  type QuestionAnswer,
  Improvements,
  AttentionMarks,
  type EntryId,
  type MarkAction,
  ProposalDismissed,
  ProposalRestored,
  ProposalFiled,
  type ProposalId,
  ProposalList,
  RunList,
  type RunListResult,
  RunShow,
  type TaskRuns,
  JobRows,
  ChoiceQuery,
  ChoicesDocument,
  ChoicesMade,
  ConfigNever,
  type ExtensionActionPath,
  type ExtensionActionRun,
  type ExtensionRunState,
  type ExtensionApprove,
  ExtensionCatalog,
  ExtensionId,
  type ExtensionInstallApproved,
  type ExtensionInstallUrl,
  ExtensionList,
  ActiveSkills,
  type Inventory,
  inventoryOf,
  RuleLayers,
  type ExtensionPath,
  type ExtensionSettingPath,
  type ExtensionSettingSet,
  ExtensionViewData,
  type ExtensionViewPath,
  VIEW_DATA,
  LogDocument,
  type LogQuery,
  type LogRead,
  MeasureRows,
  Measures,
  MishapLog,
  type MeasureWindow,
  type NeedsOwner,
  OwnerSteps,
  PeriodMeasures,
  type ProjectStates,
  type QueueMove,
  type Refusal,
  CheckState,
  RepoName,
  ReportData,
  type Report,
  Resources,
  ResourcesPast,
  roleAllowedInProject,
  RubricScores,
  SchemaNode,
  ScoreEstimate,
  type ScoreTask,
  type SettingSet,
  type SettingsRead,
  type SettingValues,
  settingRefusal,
  VALUE_MAX,
  valueRefusal,
  SetupChecks,
  partRefusal,
  scopeRefusal,
  StartQueue,
  type TaskList,
  TaskRecords,
  UsageReport,
  AccountsReport,
  WatcherOverview,
  WatcherRuns,
  withoutSecrets,
} from '@cedarloom/core';
import { z } from 'zod';
import { type ArtifactType, artifactType } from './artifact-type.ts';
import { type Exec, type ExecBytes, type Executed, type Start, stoppedEarly } from './command-runner.ts';
import type { ConfigFileRead } from './config-file.ts';
import type { ExtensionRuns } from './extension-run.ts';
import type { Opened } from './store.ts';

type Command = Parameters<Exec>[0];

// The most of a command's stderr a refusal carries, so a long crash output stays a short message and header.
const SAID = 500;

// A command that exited with another code than 0, with what it said on stderr (null when nothing), such as why it refused,
// on one line and cut after SAID characters.
export const failed = (
  command: Command,
  args: readonly string[],
  { exitCode, stderr }: { exitCode: number; stderr: string },
): { ok: false; refusal: Refusal } => {
  const said = stderr
    .trim()
    .split(/\s*\n\s*/)
    .join(' ');
  const cut = said.length > SAID ? `${said.slice(0, SAID)}…` : said;
  const message = said === '' ? null : cut;
  return {
    ok: false,
    refusal: { code: 'command.failed', params: { command: [command, ...args].join(' '), exitCode, message } },
  };
};

// What a command printed on stdout and stderr, or why it did not run to exit code 0.
// warns: exit code 1 with printed lines and only `warning:` lines on stderr is a read that warned about a part it did not read,
// and its output stands.
const printed = async (
  exec: Exec,
  command: Command,
  args: readonly string[],
  warns = false,
): Promise<Opened<string>> => {
  const done = await exec(command, args);
  if (done === null) return { ok: false, refusal: { code: 'command.missing', params: { command } } };
  const warned =
    warns &&
    done.exitCode === 1 &&
    done.stdout !== '' &&
    done.stderr
      .split('\n')
      .filter(Boolean)
      .every((line) => line.startsWith('warning: '));
  if (done.exitCode !== 0 && !warned) return failed(command, args, done);
  return { ok: true, value: `${done.stdout}${done.stderr}` };
};

const parsedJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
};

// The document a command printed on stdout, its exit code and stderr: doctor and todo exit 1 with a whole document after a failed check.
export const document = async <T>(
  exec: Exec,
  command: Command,
  args: readonly string[],
  schema: z.ZodType<T>,
): Promise<Opened<{ data: T; exitCode: number; stderr: string }>> => {
  const done = await exec(command, args);
  if (done === null) return { ok: false, refusal: { code: 'command.missing', params: { command } } };
  const json = parsedJson(done.stdout);
  const parsed = schema.safeParse(json);
  if (parsed.success) return { ok: true, value: { data: parsed.data, exitCode: done.exitCode, stderr: done.stderr } };
  if (done.exitCode !== 0) return failed(command, args, done);
  const line = [command, ...args].join(' ');
  if (json === undefined) return { ok: false, refusal: { code: 'command.unreadable', params: { command: line } } };
  // JSON of another shape: the first field the schema refuses, and what printed it.
  const field = ['$', ...(parsed.error.issues[0]?.path ?? [])].join('.');
  const params = { command: line, program: command, field, ...(await printedBy(exec, command)) };
  return { ok: false, refusal: { code: 'command.shape', params } };
};

// The version of a command that printed a document of another shape, so the owner can tell which side is older; for cedarloom
// the version of its plugin, whose scripts print the documents.
const printedBy = async (exec: Exec, command: Command): Promise<Record<string, string | null>> => {
  if (command !== 'cedarloom') {
    const asked = await exec(command, ['--version']);
    return { version: asked !== null && asked.exitCode === 0 ? extractCliVersion(asked.stdout) : null };
  }
  const asked = await capabilities(exec);
  return { version: typeof asked === 'string' ? null : asked.version };
};

// The document of a command that prints a whole one only with exit code 0.
export const whole = async <T>(
  exec: Exec,
  command: Command,
  args: readonly string[],
  schema: z.ZodType<T>,
): Promise<Opened<T>> => {
  const read = await document(exec, command, args, schema);
  if (!read.ok) return read;
  return read.value.exitCode === 0 ? { ok: true, value: read.value.data } : failed(command, args, read.value);
};

/** Each agent's config against CedarLoom's suggestions, from `cedarloom config compare`. */
export const configCompare = (exec: Exec): Promise<Opened<ConfigCompare>> =>
  whole(exec, 'cedarloom', ['config', 'compare'], ConfigCompare);

/** Each model role, from `cedarloom config show --json`. */
export const agentSetup = async (exec: Exec): Promise<Opened<AgentSetup>> => {
  const read = await whole(exec, 'cedarloom', ['config', 'show', '--json'], ConfigShow);
  return read.ok ? { ok: true, value: agentSetupOf(read.value) } : read;
};

/**
 * Sets a model role's ordered candidates in a config scope through `cedarloom config set`, keeping other reviewers of
 * `models.review` intact, and answers with the updated agent setup.
 */
export const agentRoleSet = async (exec: Exec, edit: AgentRoleEdit): Promise<Opened<AgentSetup>> => {
  const shown = await whole(exec, 'cedarloom', ['config', 'show', '--json'], ConfigShow);
  if (!shown.ok) return shown;
  const key = `models.${edit.role}`;
  const refusal = agentScopeRefusal(shown.value.repo, edit.scope, key, roleAllowedInProject(edit.role));
  if (refusal !== null) return { ok: false, refusal };
  let value: string;
  if (edit.role === 'review') {
    const index = edit.reviewer ?? 0;
    const target = shown.value.models.review[index];
    if (target === undefined || 'command' in target)
      return { ok: false, refusal: { code: 'setting.unknown', params: { key } } };
    const nextReview = shown.value.models.review.map((entry, at) => {
      if (at === index) return formatCandidates(edit.candidates);
      return 'command' in entry
        ? { command: entry.command }
        : formatCandidates(
            entry.candidates.map(({ agent, model, effort }) => ({ agent, model, effort: effort ?? null })),
          );
    });
    value = JSON.stringify(nextReview);
  } else {
    if (edit.reviewer !== undefined && edit.reviewer !== null)
      return { ok: false, refusal: { code: 'setting.unknown', params: { key } } };
    value = JSON.stringify(formatCandidates(edit.candidates));
  }
  const set = await configSet(exec, edit.scope, key, value);
  return set.ok ? agentSetup(exec) : set;
};

/**
 * Each feature switch with its state, default, the layer that set it, its model use and what a change of it affects, the user
 * config and the repository whose folder `exec` runs in, from `cedarloom config show --json` and `cedarloom config schema --json`.
 */
export const featureStates = async (exec: Exec): Promise<Opened<FeatureStates>> => {
  const shown = await whole(exec, 'cedarloom', ['config', 'show', '--json'], ConfigFeatures);
  if (!shown.ok) return shown;
  const schema = await whole(exec, 'cedarloom', ['config', 'schema', '--json'], SchemaNode);
  if (!schema.ok) return schema;
  const features = Object.entries(shown.value.features).map(([name, state]) => [
    name,
    { ...state, effects: featureEffects(schema.value, name) },
  ]);
  return { ok: true, value: { ...shown.value, features: Object.fromEntries(features) } };
};

// Sets a key in a config scope with `cedarloom config set`, which writes only a result its loader accepts, keeps the file
// before as .bak and wakes the watcher; the reason it printed for a refusal, which it exits 1 with.
export const configSet = async (exec: Exec, scope: ConfigScope, key: string, value: string): Promise<Opened<null>> => {
  const args = ['config', 'set', '--scope', scope, key, value];
  const done = await exec('cedarloom', args);
  if (done === null) return { ok: false, refusal: { code: 'command.missing', params: { command: 'cedarloom' } } };
  if (done.exitCode === 1) {
    const reason = `${done.stderr}${done.stdout}`.trim();
    return { ok: false, refusal: { code: 'config.refused', params: { key, reason } } };
  }
  return done.exitCode === 0 ? { ok: true, value: null } : failed('cedarloom', args, done);
};

/**
 * Turns a feature, or one of its parts, on or off in a config scope with `cedarloom config set`, then wakes the watcher; the
 * features after it, with a warning when the wake failed. By the features before it, it refuses a feature cedarloom does not
 * list, a part the feature does not list and a scope the change may not use.
 */
export const featureSwitch = async (
  exec: Exec,
  { feature, part, scope, on }: FeatureSwitch,
): Promise<Opened<FeatureSwitched>> => {
  const before = await featureStates(exec);
  if (!before.ok) return before;
  const refusal =
    part === undefined
      ? scopeRefusal(before.value, feature, scope, on)
      : partRefusal(before.value, feature, part, scope);
  if (refusal !== null) return { ok: false, refusal };
  const set = await configSet(exec, scope, part ?? `features.${feature}`, String(on));
  if (!set.ok) return set;
  // The change is written, so a wake that did not end is a warning as well.
  const polled = await printed(exec, 'cedarloom', ['poll']).catch((error: unknown): Opened<string> => {
    if (!stoppedEarly(error)) throw error;
    return { ok: false, refusal: { code: 'command.stopped', params: { command: 'cedarloom poll' } } };
  });
  const findings: Finding[] = polled.ok ? [] : [{ ...polled.refusal, severity: 'warning' }];
  const states = await featureStates(exec);
  return states.ok ? { ok: true, value: { ...states.value, findings } } : states;
};

/** Reads a cedarloom.json that `cedarloom config show` names; null when it does not exist. */
export type ConfigRead = (path: string, read: ConfigFileRead) => Promise<Opened<SettingValues | null>>;

export const isEntry = (value: JsonValue | undefined): value is SettingValues =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

// The settings of a config file config show names, none where it names none or the file does not exist.
export const settingsAt = async (
  config: ConfigRead,
  path: string | undefined,
  link: boolean,
): Promise<Opened<SettingValues>> => {
  if (path === undefined) return { ok: true, value: {} };
  const read = await config(path, { link });
  return read.ok ? { ok: true, value: read.value ?? {} } : read;
};

// The entry of a section keyed by name, matched ignoring case as cedarloom does; none without one.
const entryOf = (section: JsonValue | undefined, name: string | undefined): SettingValues => {
  const found =
    isEntry(section) && name !== undefined
      ? Object.entries(section).find(([key]) => key.toLowerCase() === name.toLowerCase())
      : undefined;
  return isEntry(found?.[1]) ? found[1] : {};
};

// The user config without owners and repos, and its entries of the repository's owner and of the repository.
const userScopes = ({ owners, repos, ...user }: SettingValues, repo: string | null) => ({
  user,
  owner: entryOf(owners, repo?.split('/')[0]),
  local: entryOf(repos, repo ?? undefined),
});

/**
 * The Settings view's read: cedarloom's config schema, and each scope's settings from the files `cedarloom config show` names,
 * read only, with their secrets left out. The user scope is the user config without owners and repos, the owner and local
 * scopes its entries of the owner and of the repository whose folder `exec` runs in, the project scope that folder's cedarloom.json, never through a link.
 */
export const settingsRead = async (exec: Exec, config: ConfigRead): Promise<Opened<SettingsRead>> => {
  const schema = await whole(exec, 'cedarloom', ['config', 'schema', '--json'], SchemaNode);
  if (!schema.ok) return schema;
  const shown = await whole(exec, 'cedarloom', ['config', 'show', '--json'], ConfigFiles);
  if (!shown.ok) return shown;
  const { files, repo, sources, answers } = shown.value;
  const userFile = await settingsAt(config, files.user, true);
  if (!userFile.ok) return userFile;
  const projectFile = await settingsAt(config, files.project, false);
  if (!projectFile.ok) return projectFile;
  const { user, owner, local } = userScopes(userFile.value, repo);
  const [shownUser, shownOwner, shownLocal, shownProject] = [
    withoutSecrets(user),
    withoutSecrets(owner),
    withoutSecrets(local),
    withoutSecrets(projectFile.value),
  ];
  return {
    ok: true,
    value: {
      schema: schema.value,
      values: {
        user: shownUser.values,
        owner: shownOwner.values,
        local: shownLocal.values,
        project: shownProject.values,
      },
      hidden: {
        user: shownUser.hidden,
        owner: shownOwner.hidden,
        local: shownLocal.hidden,
        project: shownProject.hidden,
      },
      sources,
      resolved: { actions: answers },
      repo,
    },
  };
};

/**
 * Sets a setting in a config scope, or removes it with null, through `cedarloom config set` with the value as JSON; the
 * settings after it. It refuses a value longer than a setting takes; by the settings before it, a key the schema does not name as a field of the scope, an entry
 * the scope does not hold and a scope the schema does not allow it in.
 */
export const settingSet = async (
  exec: Exec,
  config: ConfigRead,
  { path, scope, value }: SettingSet,
): Promise<Opened<SettingsRead>> => {
  const tooLong = valueRefusal({ path, value });
  if (tooLong !== null) return { ok: false, refusal: tooLong };
  const before = await settingsRead(exec, config);
  if (!before.ok) return before;
  const refusal = settingRefusal(before.value, { path, scope, value });
  if (refusal !== null) return { ok: false, refusal };
  const set = await configSet(exec, scope, path.join('.'), JSON.stringify(value));
  return set.ok ? settingsRead(exec, config) : set;
};

/** Home's thresholds as `cedarloom config show --json` prints them under `app`. */
export const attentionThresholds = (exec: Exec): Promise<Opened<AttentionThresholds>> =>
  whole(exec, 'cedarloom', ['config', 'show', '--json'], ConfigThresholds);

// The document of a cedarloom read that prints it whole, or with exit code 1 after a warning, and then a warning.
const partial = async <T extends object>(
  exec: Exec,
  args: readonly string[],
  schema: z.ZodType<T>,
): Promise<Opened<T & { findings: Finding[] }>> => {
  const read = await document(exec, 'cedarloom', args, schema);
  if (!read.ok) return read;
  const { data, exitCode } = read.value;
  const params = { command: ['cedarloom', ...args].join(' '), exitCode };
  const findings: Finding[] = exitCode === 0 ? [] : [{ code: 'command.partial', severity: 'warning', params }];
  return { ok: true, value: { ...data, findings } };
};

/** The steps only the owner can take, from `cedarloom todo --json`; a warning when it could not read them all. */
export const ownerSteps = (exec: Exec): Promise<Opened<OwnerSteps & { findings: Finding[] }>> =>
  partial(exec, ['todo', '--json'], OwnerSteps);

type InProgress = WatcherOverview['inProgress'][number];

// The jobs of `cedarloom list --json`, with the fields an overview row takes from them.
export const ListedJobs = z.array(
  z.object({
    job: z.string(),
    sessionProvider: z.string(),
    repo: z.string(),
    started: z.string(),
    status: z.string(),
    issue: z.int().optional(),
    pr: z.int().optional(),
    followUp: z.literal(true).optional(),
    schedule: z.string().optional(),
    metrics: WatcherOverview.shape.inProgress.element.shape.metrics,
  }),
);

type ListedJob = z.infer<typeof ListedJobs>[number];

// A listed job's kind, as cedarloom's overview names it.
const kindOf = ({ schedule, followUp }: ListedJob): string => {
  if (schedule) return 'scheduled';
  return followUp ? 'follow-up' : 'worker';
};

// A listed job as the overview's row, its numbers as cedarloom's overview gives them; list prints no titles.
const overviewRow = (job: ListedJob): InProgress => ({
  kind: kindOf(job),
  repo: job.repo,
  numbers: [job.issue, job.pr].flatMap((n) => (n !== undefined && n > 0 ? [n] : [])),
  titles: [],
  ...(job.schedule === undefined ? {} : { schedule: job.schedule }),
  sessionProvider: job.sessionProvider,
  started: job.started,
  status: job.status,
  job: job.job,
  metrics: job.metrics,
});

/**
 * The watcher's health, work, pull requests and starts, from `cedarloom overview --json`, with the jobs it set aside, which
 * only `cedarloom list --json` names; a warning when GitHub was not read or the jobs were not listed.
 */
export const watcherOverview = async (exec: Exec): Promise<Opened<WatcherOverview & { findings: Finding[] }>> => {
  const [read, listed] = await Promise.all([
    partial(exec, ['overview', '--json'], WatcherOverview),
    // A stopped list leaves the overview standing, with a warning.
    whole(exec, 'cedarloom', ['list', '--json'], ListedJobs).catch((error: unknown): Opened<ListedJob[]> => {
      if (!stoppedEarly(error)) throw error;
      return { ok: false, refusal: { code: 'command.stopped', params: { command: 'cedarloom list --json' } } };
    }),
  ]);
  if (!read.ok) return read;
  const { inProgress, findings } = read.value;
  if (!listed.ok)
    return { ok: true, value: { ...read.value, findings: [...findings, { ...listed.refusal, severity: 'warning' }] } };
  // By job id, so a cedarloom whose overview lists set-aside jobs gives each one row.
  const shown = new Set(inProgress.map(({ job }) => job));
  const setAside = listed.value.filter(({ job, status }) => status === 'waited out' && !shown.has(job));
  return { ok: true, value: { ...read.value, inProgress: [...inProgress, ...setAside.map(overviewRow)] } };
};

/** The start order of the watcher's last poll and the unreached local queue entries, from `cedarloom queue --json`. */
export const startQueue = (exec: Exec): Promise<Opened<StartQueue & { findings: Finding[] }>> =>
  partial(exec, ['queue', '--json'], StartQueue);

/** The watcher's task records with their scores and phase shares, from `cedarloom tasks --json`, which reads only local files. */
export const taskList = async (exec: Exec): Promise<Opened<TaskList>> => {
  const read = await whole(exec, 'cedarloom', ['tasks', '--json'], TaskRecords);
  return read.ok ? { ok: true, value: { tasks: read.value } } : read;
};

/** Each rubric scorer's graded and passed runs per UTC day of the window for the scope, its run tokens and the failed runs, from `cedarloom scores --json`. */
export const rubricScores = (exec: Exec, since: MeasureWindow, scope: RepoScope): Promise<Opened<RubricScores>> =>
  whole(exec, 'cedarloom', ['scores', '--json', '--since', since, ...scopeFlags(scope)], RubricScores);

/** What `cedarloom score <owner/repo#n>` would grade and its estimated input tokens, without calling the judge. */
export const scoreEstimate = (exec: Exec, { task }: ScoreTask): Promise<Opened<ScoreEstimate>> =>
  whole(exec, 'cedarloom', ['score', task, '--dry-run', '--json'], ScoreEstimate);

/** Grades one task's due jobs with `cedarloom score <owner/repo#n>`, which calls the judge and spends usage. */
export const scoreTask = (exec: Exec, { task }: ScoreTask): Promise<Opened<string>> =>
  printed(exec, 'cedarloom', ['score', task]);

/** The kaizen skill's ranked causes of the window with their issues and the issues by state, from `cedarloom improvements --json`. */
export const improvements = (exec: Exec, since: MeasureWindow): Promise<Opened<Improvements>> =>
  whole(exec, 'cedarloom', ['improvements', '--json', '--since', since], Improvements);

/** The watcher's local proposals, open, filed and dismissed, from `cedarloom proposals list --status all --json`. */
export const proposalList = (exec: Exec): Promise<Opened<ProposalList>> =>
  whole(exec, 'cedarloom', ['proposals', 'list', '--status', 'all', '--json'], ProposalList);

/**
 * `cedarloom run list --json`: the open runs of the watcher's run journal, each with its task and running step; with
 * `since`, the runs that ended in that window too.
 */
export const runList = async (exec: Exec, since?: MeasureWindow): Promise<Opened<RunListResult>> => {
  const read = await whole(
    exec,
    'cedarloom',
    ['run', 'list', ...(since === undefined ? [] : ['--since', since]), '--json'],
    RunList,
  );
  if (!read.ok) return read;
  const { runs, unreadable } = read.value;
  const count = unreadable.length;
  return {
    ok: true,
    value: {
      runs,
      findings: unreadableRuns(count),
    },
  };
};

// A warning that counts the runs the journal could not read, or none.
const unreadableRuns = (count: number): Finding[] =>
  count === 0 ? [] : [{ code: 'journal.unreadable', severity: 'warning', params: { count } }];

// Whether `run show` refused a run it cannot read: it exits 1 for a run removed after the list or a journal it cannot read.
const unreadableShow = (read: Opened<RunShow>): boolean =>
  !read.ok && read.refusal.code === 'command.failed' && read.refusal.params['exitCode'] === 1;

// How many `cedarloom run show` run at once: each reads its run's journal and runs git for its verdicts.
const SHOWN_AT_ONCE = 4;

/** A task by its repository, issue and pull request, and the span from its start to its end, open while it runs. */
export interface TaskSpan {
  repo: string;
  issue: number | null;
  pr: number | null;
  start: string;
  end: string | null;
}

// Whether a run listed since the task's start belongs to its issue or pull request: a task's issue is one of its repository,
// never an outside tracker's of the same number.
const ofTask =
  ({ repo, issue, pr }: TaskSpan) =>
  (run: RunList['runs'][number]): boolean =>
    run.repo?.toLowerCase() === repo.toLowerCase() &&
    ((issue !== null && run.tracker === null && run.issue === issue) || (pr !== null && run.pr === pr));

// A task of no issue or pull request, or one that ended before it started, has no runs to read.
const hasRuns = ({ issue, pr, start, end }: TaskSpan): boolean =>
  (issue !== null || pr !== null) && (end === null || Date.parse(end) >= Date.parse(start));

/**
 * The runs of `task`, each with its steps and verdicts from `cedarloom run show`, in the order they started: those of its
 * issue or pull request that `cedarloom run list --since` lists and that started in its span; a warning counts the runs
 * the journal could not read, and those `run show` could not, such as one removed after the list; any other failure of
 * `run show` is the answer.
 */
export const taskRuns = async (exec: Exec, task: TaskSpan): Promise<Opened<TaskRuns>> => {
  if (!hasRuns(task)) return { ok: true, value: { runs: [], findings: [] } };
  const listed = await whole(exec, 'cedarloom', ['run', 'list', '--since', task.start, '--json'], RunList);
  if (!listed.ok) return listed;
  const ids = listed.value.runs.filter(ofTask(task)).map(({ runId }) => runId);
  const shown: Opened<RunShow>[] = [];
  for (let at = 0; at < ids.length; at += SHOWN_AT_ONCE) {
    const batch = ids
      .slice(at, at + SHOWN_AT_ONCE)
      .map((id) => whole(exec, 'cedarloom', ['run', 'show', id, '--json'], RunShow));
    // oxlint-disable-next-line no-await-in-loop -- one batch at a time bounds the processes a task's page starts
    shown.push(...(await Promise.all(batch)));
  }
  for (const read of shown) if (!read.ok && !unreadableShow(read)) return read;
  const runs = shown.flatMap((read) => (read.ok ? [read.value.state] : []));
  const unshown = shown.length - runs.length;
  const from = Date.parse(task.start);
  const to = task.end === null ? Number.POSITIVE_INFINITY : Date.parse(task.end);
  const started = runs.flatMap((run) => {
    const at = run.startedAt === null ? Number.NaN : Date.parse(run.startedAt);
    return at >= from && at <= to ? [{ run, at }] : [];
  });
  return {
    ok: true,
    value: {
      runs: started.toSorted((a, b) => a.at - b.at).map(({ run }) => run),
      findings: unreadableRuns(listed.value.unreadable.length + unshown),
    },
  };
};

/** An artifact a run recorded: its name, how the app serves it, and its bytes as `cedarloom run artifact` read them. */
export interface Artifact {
  name: string;
  type: ArtifactType;
  bytes: Buffer;
}

/**
 * The artifact `id` of `run`: its name from `cedarloom run show`, then its bytes from `cedarloom run artifact`, which
 * refuses a file that changed since it was recorded; the name and first bytes decide how it is served.
 */
export const runArtifact = async (
  exec: Exec,
  execBytes: ExecBytes,
  { run, id }: ArtifactQuery,
): Promise<Opened<Artifact>> => {
  const shown = await whole(exec, 'cedarloom', ['run', 'show', run, '--json'], RunShow);
  if (!shown.ok) return shown;
  const artifact = shown.value.state.artifacts.find((recorded) => recorded.id === id);
  if (artifact === undefined) return { ok: false, refusal: { code: 'artifact.unknown', params: { run, id } } };
  const args = ['run', 'artifact', run, id];
  const done = await execBytes('cedarloom', args);
  if (done === null) return { ok: false, refusal: { code: 'command.missing', params: { command: 'cedarloom' } } };
  if (done.exitCode !== 0) return failed('cedarloom', args, done);
  const { name } = artifact;
  return { ok: true, value: { name, type: artifactType(name, done.stdout), bytes: done.stdout } };
};

/**
 * Approves or rejects the open owner gate of a pull request with `cedarloom gate approve|reject`, bound to the head the
 * owner saw: the command refuses a gate on another head, and says why.
 */
export const gateDecide = (exec: Exec, { repo, pr, head, decision }: GateDecision): Promise<Opened<GateDecided>> =>
  whole(exec, 'cedarloom', ['gate', decision, `${repo}#${String(pr)}`, '--head', head, '--json'], GateDecided);

/**
 * Posts the owner's choice on the open question of an issue or pull request with `cedarloom answer`, bound to the
 * question's id: the command reads the question again and refuses a newer one, a reply already there, or a wrong letter.
 */
export const questionAnswer = (exec: Exec, { target, letter, question }: QuestionAnswer): Promise<Opened<string>> =>
  printed(exec, 'cedarloom', ['answer', target, letter, '--question', question]);

/** Files an open proposal as an issue in its repository with `cedarloom proposals file`, and answers that issue. */
export const proposalFile = (exec: Exec, id: ProposalId): Promise<Opened<ProposalFiled>> =>
  whole(exec, 'cedarloom', ['proposals', 'file', id, '--json'], ProposalFiled);

/**
 * Dismisses an open proposal with `cedarloom proposals dismiss`: as wontfix it is not proposed again, as fixed or wrong a later
 * proposal of the same problem opens again.
 */
export const proposalDismiss = (exec: Exec, id: ProposalId, type: DismissType): Promise<Opened<ProposalDismissed>> =>
  whole(exec, 'cedarloom', ['proposals', 'dismiss', id, '--type', type, '--json'], ProposalDismissed);

/** Opens a dismissed proposal again with `cedarloom proposals restore`. */
export const proposalRestore = (exec: Exec, id: ProposalId): Promise<Opened<ProposalRestored>> =>
  whole(exec, 'cedarloom', ['proposals', 'restore', id, '--json'], ProposalRestored);

/** The owner's attention marks, from `cedarloom attention list --json`. */
export const attentionMarks = (exec: Exec): Promise<Opened<AttentionMarks>> =>
  whole(exec, 'cedarloom', ['attention', 'list', '--json'], AttentionMarks);

/** Marks entries seen or resolved, or restores them to new, with `cedarloom attention`, and answers the marks after it. */
export const attentionMark = (
  exec: Exec,
  action: MarkAction,
  ids: readonly EntryId[],
): Promise<Opened<AttentionMarks>> => whole(exec, 'cedarloom', ['attention', action, ...ids, '--json'], AttentionMarks);

/** The mishap log by cause with the date and repository of each Seen line, from `cedarloom mishaps --json`. */
export const mishapLog = (exec: Exec): Promise<Opened<MishapLog>> =>
  whole(exec, 'cedarloom', ['mishaps', '--json'], MishapLog);

/** The repositories and owners a measure narrows to: an item of any of them counts; with none, every item counts. */
interface RepoScope {
  repos: readonly string[];
  owners: readonly string[];
}

// The flags of cedarloom measures for the scope, each repeated per value.
const scopeFlags = ({ repos, owners }: RepoScope): string[] => [
  ...repos.flatMap((repo) => ['--repo', repo]),
  ...owners.flatMap((owner) => ['--owner', owner]),
];

// Whether the scope counts an item of `repo`, as cedarloom measures does: GitHub names ignore case.
const counts = ({ repos, owners }: RepoScope, repo: string): boolean => {
  const named = repo.toLowerCase();
  return (
    (repos.length === 0 && owners.length === 0) ||
    repos.some((one) => one.toLowerCase() === named) ||
    owners.some((owner) => owner.toLowerCase() === named.split('/')[0])
  );
};

// The distinct repositories of the jobs, in the order of their first job.
const reposOf = (rows: readonly { repo: string }[]): string[] => [...new Set(rows.map(({ repo }) => repo))];

/**
 * The tune measures of the window per period for the scope and per job, from `cedarloom measures --json`,
 * the task records of the scope that ended with an outcome between the first period's start and the last one's end, and
 * the repositories of the jobs; the first refusal of the three reads.
 */
export const costReport = async (
  exec: Exec,
  { since, by }: CostWindow,
  scope: RepoScope,
): Promise<Opened<CostReport>> => {
  const window = ['measures', '--json', '--since', since];
  const reads = [
    whole(exec, 'cedarloom', [...window, '--by', by, ...scopeFlags(scope)], PeriodMeasures),
    whole(exec, 'cedarloom', [...window, '--rows'], JobRows),
    taskList(exec),
  ] as const;
  // Every read settles first, so a refusal stands before the rejection of a read after it.
  await Promise.allSettled(reads);
  const periods = await reads[0];
  if (!periods.ok) return periods;
  const rows = await reads[1];
  if (!rows.ok) return rows;
  const tasks = await reads[2];
  if (!tasks.ok) return tasks;
  const [first, last] = [periods.value[0], periods.value.at(-1)];
  const ended = ({ outcome, end }: TaskRecords[number]): boolean =>
    outcome !== null &&
    end !== null &&
    first !== undefined &&
    last !== undefined &&
    end >= first.window.since &&
    end < last.window.until;
  return {
    ok: true,
    value: {
      periods: periods.value,
      rows: rows.value.filter(({ repo }) => counts(scope, repo)),
      tasks: tasks.value.tasks.filter((task) => counts(scope, task.repo) && ended(task)),
      repos: reposOf(rows.value),
    },
  };
};

// Per UTC day of the measures, the pull requests opened at their push's end, the changes merged and reverted, and the jobs
// that ended, by kind.
const flowDays = (byDay: readonly Measures[], jobs: z.infer<typeof MeasureRows>, tasks: TaskRecords): Flow['days'] =>
  byDay.map(({ merges, reverts, window: { since, until } }) => {
    const within = (time: string): boolean => time >= since && time < until;
    const ended = (kind: string): number => jobs.filter((row) => row.kind === kind && within(row.end)).length;
    return {
      day: since.slice(0, 10),
      opened: tasks.filter(({ phases: { push } }) => push?.end != null && within(push.end)).length,
      merged: merges,
      reverted: reverts,
      jobs: { build: ended('build'), fix: ended('fix'), 'follow-up': ended('follow-up'), conflict: ended('conflict') },
    };
  });

/**
 * The flow of a window for the scope from `cedarloom measures --json --since <window>`, alone, `--by day` and `--rows`, and
 * from `cedarloom tasks --json`: a pull request opened at its push's end, a job counted on the UTC day of its end, task
 * hours by cause and the five longest waits where tasks carry `waits`, and the repositories of the jobs.
 */
export const flow = async (exec: Exec, window: MeasureWindow, scope: RepoScope): Promise<Opened<Flow>> => {
  const measures = ['measures', '--json', '--since', window];
  const [total, byDay, rows, tasks] = await Promise.all([
    whole(exec, 'cedarloom', [...measures, ...scopeFlags(scope)], Measures),
    whole(exec, 'cedarloom', [...measures, '--by', 'day', ...scopeFlags(scope)], z.array(Measures)),
    whole(exec, 'cedarloom', [...measures, '--rows'], MeasureRows),
    whole(exec, 'cedarloom', ['tasks', '--json'], TaskRecords),
  ]);
  if (!total.ok) return total;
  if (!byDay.ok) return byDay;
  if (!rows.ok) return rows;
  if (!tasks.ok) return tasks;
  const jobs = rows.value.filter(({ repo }) => counts(scope, repo));
  const scoped = tasks.value.filter(({ repo }) => counts(scope, repo));
  const days = flowDays(byDay.value, jobs, scoped);
  // cedarloom prints 0 for a measure without a change it rests on; the view shows none there.
  const { merges, medianHours: hours, ownerTouchesPerMerge, fixedAfterRate, runs, heldByReason } = total.value;
  const merged = (value: number): number | null => (merges === 0 ? null : value);
  const owned = (value: number): number | null => (runs.withOwner === 0 ? null : value);
  const medianHours = {
    claimToPr: merged(hours.claimToPr),
    prToOwner: owned(hours.prToOwner),
    ownerToMerge: owned(hours.ownerToMerge),
    claimToMerge: merged(hours.claimToMerge),
  };
  const waits = flowWaits(
    scoped,
    byDay.value.map(({ window: span }) => span),
  );
  const repos = reposOf(rows.value);
  return {
    ok: true,
    value: {
      medianHours,
      ownerTouchesPerMerge: merged(ownerTouchesPerMerge),
      fixedAfterRate: merged(fixedAfterRate),
      heldByReason,
      bots: Object.entries(total.value.addressedRate).map(([bot, { threads, rate }]) => ({ bot, threads, rate })),
      roundGate: { threads: total.value.roundGate.threads, wouldSkipShare: total.value.roundGate.wouldSkipShare },
      days,
      ...(waits === undefined ? {} : { waits }),
      repos,
    },
  };
};

// Per key, the first row of the rows with that key and the sums of `add` over them.
const summed = <R>(
  rows: readonly R[],
  key: (row: R) => string,
  add: (row: R) => number[],
): { row: R; sums: number[] }[] => {
  const groups = new Map<string, { row: R; sums: number[] }>();
  for (const row of rows) {
    const values = add(row);
    const group = groups.get(key(row));
    if (group === undefined) groups.set(key(row), { row, sums: values });
    else group.sums = group.sums.map((value, index) => value + (values[index] ?? 0));
  }
  return [...groups.values()];
};

type UsageGroup = {
  row: ReportData['scan']['usage'][number];
  count: number;
  errors: number;
  repeats: number;
  sessions: Set<string>;
  days: Map<string, { count: number; errors: number }>;
};

const callTokens = (call: ReportData['scan']['calls'][number]): number =>
  call.input_tokens + call.output_tokens + call.cache_creation_input_tokens;

const usageGroups = (usage: ReportData['scan']['usage']): Map<string, UsageGroup> => {
  const groups = new Map<string, UsageGroup>();
  for (const row of usage) {
    const key = JSON.stringify([row.repo, row.kind, row.name, row.agent]);
    const group = groups.get(key) ?? {
      row,
      count: 0,
      errors: 0,
      repeats: 0,
      sessions: new Set<string>(),
      days: new Map(),
    };
    group.count += row.count;
    group.errors += row.errors;
    group.repeats += row.repeats ?? 0;
    group.sessions.add(row.session);
    const day = group.days.get(row.day) ?? { count: 0, errors: 0 };
    day.count += row.count;
    day.errors += row.errors;
    group.days.set(row.day, day);
    groups.set(key, group);
  }
  return groups;
};

// Per repository and call: totals, distinct sessions, repeats, daily counts and (when scan.calls holds the call) attributed tokens and last use.
const callSummaries = (scan: ReportData['scan']): Report['calls'] => {
  const byKey = new Map(
    scan.calls.map((call) => [JSON.stringify([call.repo, call.kind, call.name, call.agent]), call] as const),
  );
  const rows: Report['calls'] = [...usageGroups(scan.usage).entries()].map(([key, group]) => {
    const { repo, kind, name, agent } = group.row;
    const extra = byKey.get(key);
    byKey.delete(key);
    return {
      repo,
      kind,
      name,
      agent,
      count: group.count,
      errors: group.errors,
      sessions: extra?.sessions ?? group.sessions.size,
      repeats: group.repeats,
      days: [...group.days.entries()]
        .toSorted(([a], [b]) => a.localeCompare(b))
        .map(([day, { count: c, errors: e }]) => ({ day, count: c, errors: e })),
      tokens: extra === undefined ? null : callTokens(extra),
      lastUsed: extra?.last_used ?? null,
    };
  });
  for (const extra of byKey.values()) {
    rows.push({
      repo: extra.repo,
      kind: extra.kind,
      name: extra.name,
      agent: extra.agent,
      count: extra.count,
      errors: extra.errors,
      sessions: extra.sessions,
      repeats: 0,
      days: [],
      tokens: callTokens(extra),
      lastUsed: extra.last_used,
    });
  }
  return rows;
};

/**
 * The Usage report view of a window from `cedarloom report --json --since <window>`: the scan's rows summed per repository, the
 * tasks of the window itself, and the held starts and mishap causes, each cause with the times it was seen in the window.
 */
export const report = async (exec: Exec, window: MeasureWindow): Promise<Opened<Report>> => {
  const read = await whole(exec, 'cedarloom', ['report', '--json', '--since', window], ReportData);
  if (!read.ok) return read;
  const { scan, mishaps, tasks, held } = read.value;
  const sessions = new Map<string | null, Set<string>>();
  for (const { repo, session } of [...scan.usage, ...scan.tokens]) {
    sessions.set(repo, (sessions.get(repo) ?? new Set()).add(session));
  }
  // JSON keys, since a repository may be null.
  const tokens = summed(
    scan.tokens,
    ({ repo, day, model }) => JSON.stringify([repo, day, model]),
    (row) => [row.input_tokens + row.output_tokens + row.cache_creation_input_tokens],
  );
  const from = scan.since?.slice(0, 10) ?? '';
  return {
    ok: true,
    value: {
      sessions: [...sessions].map(([repo, ids]) => ({ repo, sessions: ids.size })),
      tokens: tokens.map(({ row: { repo, day, model }, sums: [sum = 0] }) => ({ repo, day, model, tokens: sum })),
      calls: callSummaries(scan),
      tasks: tasks.filter(({ before }) => !before).map(({ before: _before, ...task }) => task),
      held,
      mishaps: mishaps.causes.map(({ slug, kind, status, seen }) => ({
        cause: slug,
        kind,
        status,
        seen: seen.filter((day) => day >= from).length,
      })),
    },
  };
};

/** The checks of `cedarloom doctor --json`, which exits 1 with all of them when one fails. */
export const setupChecks = async (exec: Exec): Promise<Opened<SetupChecks>> => {
  const read = await document(exec, 'cedarloom', ['doctor', '--json'], SetupChecks);
  return read.ok ? { ok: true, value: read.value.data } : read;
};

/** Each agent's accounts with their 5-hour and 7-day use and usage lines, from `cedarloom usage --json`, which reads only local files. */
export const usageReport = (exec: Exec): Promise<Opened<UsageReport>> =>
  whole(exec, 'cedarloom', ['usage', '--json'], UsageReport);

/** `cedarloom accounts --json`: each agent's accounts as its accounts provider reads them now. */
export const accountsReport = (exec: Exec): Promise<Opened<AccountsReport>> =>
  whole(exec, 'cedarloom', ['accounts', '--json'], AccountsReport);

/**
 * Whether the watcher runs, since when, and its runs of the last 7 days, from `cedarloom status --json`; a warning when
 * it could not read a part.
 */
export const watcherRuns = (exec: Exec): Promise<Opened<WatcherRuns & { findings: Finding[] }>> =>
  partial(exec, ['status', '--json'], WatcherRuns);

/** What CedarLoom uses on the machine, in total and by component, from `cedarloom resources --json`. */
export const resources = (exec: Exec): Promise<Opened<Resources>> =>
  whole(exec, 'cedarloom', ['resources', '--json'], Resources);

/** What CedarLoom uses now and the watcher's readings of the last 24 hours, from `cedarloom resources --json --since 24h`. */
export const resourcesPast = (exec: Exec): Promise<Opened<ResourcesPast>> =>
  whole(exec, 'cedarloom', ['resources', '--json', '--since', '24h'], ResourcesPast);

// The largest position cedarloom queue move takes; it moves an entry past the end to the end.
const BOTTOM = '999999';

/** Moves an entry of the local queue to its top or bottom with `cedarloom queue move`, which wakes the watcher. */
export const queueMove = (exec: Exec, { issue, to }: QueueMove): Promise<Opened<string>> =>
  printed(exec, 'cedarloom', ['queue', 'move', issue, to === 'top' ? '1' : BOTTOM]);

/** Holds an issue's start with `cedarloom hold`, or lifts the hold with `cedarloom release`, which wake the watcher. */
export const holdIssue = (exec: Exec, { issue, hold }: HoldChange): Promise<Opened<string>> =>
  printed(exec, 'cedarloom', [hold ? 'hold' : 'release', issue]);

/** The owner's model overrides by task, from `cedarloom model --json`. */
export const modelOverrides = (exec: Exec): Promise<Opened<ModelOverrides>> =>
  whole(exec, 'cedarloom', ['model', '--json'], ModelOverrides);

/** The override texts an issue's risk class allows, from `cedarloom model choices --json`. */
export const modelChoices = (exec: Exec, issue: string): Promise<Opened<ModelChoices>> =>
  whole(exec, 'cedarloom', ['model', 'choices', issue, '--json'], ModelChoices);

/** Sets an issue's model override as the app's with `cedarloom model set --app`, or clears it without texts; both wake the watcher. */
export const setModel = (exec: Exec, { issue, texts, expect }: ModelChange): Promise<Opened<ModelOverrides>> =>
  whole(
    exec,
    'cedarloom',
    texts.length === 0
      ? ['model', 'clear', issue, '--expect', expect, '--json']
      : ['model', 'set', issue, ...texts, '--app', '--expect', expect, '--json'],
    ModelOverrides,
  );

/** Sets the usage caps of a task's running job and its next jobs with `cedarloom cap`, which wakes the watcher. */
export const capTask = (exec: Exec, { task, value }: CapChange): Promise<Opened<string>> =>
  printed(exec, 'cedarloom', ['cap', task, String(value)]);

const WatchedClone = z.object({
  repo: RepoName,
  paused: z.boolean(),
  clone: z.string(),
  cloned: z.boolean(),
});
export type WatchedClone = z.infer<typeof WatchedClone>;
export const WatchList = z.object({ repos: z.array(WatchedClone) });

/** The watched repositories, each with its clone's path and whether the watcher would work there. */
export type WatchedClones = z.infer<typeof WatchList> & { findings: Finding[] };

/**
 * The repositories the watcher polls, whether each is paused, and its clone, from `cedarloom watch list --json`; a
 * warning when it could not list an owner's.
 */
export const watchedRepos = (exec: Exec): Promise<Opened<WatchedClones>> =>
  partial(exec, ['watch', 'list', '--json'], WatchList);

const SearchedPulls = z.array(
  z.object({
    repository: z.object({ nameWithOwner: RepoName }),
    number: z.number().int(),
    title: z.string(),
    url: z.url({ protocol: /^https$/ }),
  }),
);

const WATCHER_STATE = { status: ['status'], logs: ['logs', '-n', '20'], list: ['list'] } as const;

/**
 * The watcher's status, its last 20 log lines or its workers and its weekly analysis (`cedarloom list`), as cedarloom printed
 * it; a status that warned shows with its warning.
 */
export const watcherState = async (exec: Exec, part: keyof typeof WATCHER_STATE): Promise<Opened<CommandOutput>> => {
  const done = await printed(exec, 'cedarloom', WATCHER_STATE[part], part === 'status');
  return done.ok ? { ok: true, value: { output: done.value } } : done;
};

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

/** Whether `cedarloom config show --json` gives needsHuman never. */
export const needsHumanNever = (exec: Exec): Promise<Opened<NeedsHumanNever>> =>
  whole(exec, 'cedarloom', ['config', 'show', '--json'], ConfigNever);

/** The open pull requests labeled needs-owner in the repositories of these owners, whoever opened them. */
export const needsOwner = async (exec: Exec, owners: readonly string[]): Promise<Opened<NeedsOwner>> => {
  const search = [
    'search',
    'prs',
    '--label',
    'needs-owner',
    '--state',
    'open',
    ...owners.flatMap((owner) => ['--owner', owner]),
  ];
  const pulls = await whole(
    exec,
    'gh',
    [...search, '--json', 'repository,number,title,url', '--limit', '100'],
    SearchedPulls,
  );
  if (!pulls.ok) return pulls;
  const pullRequests = pulls.value.map(({ repository, number, title, url }) => ({
    repo: repository.nameWithOwner,
    number,
    title,
    url,
  }));
  return { ok: true, value: { pullRequests } };
};

// The fields of one repository that the projects read asks GitHub for, once, so each repository adds only its alias.
const PROJECT_FIELDS =
  'fragment P on Repository { issues(states: OPEN) { totalCount } latestRelease { tagName publishedAt url } ' +
  'defaultBranchRef { target { ... on Commit { statusCheckRollup { state } } } } }';

// GitHub's answer of each repository by its alias, null where it found none.
const ProjectsRead = z.object({
  data: z.record(
    z.string(),
    z
      .object({
        issues: z.object({ totalCount: z.int().nonnegative() }),
        latestRelease: z
          .object({
            tagName: z.string(),
            publishedAt: z.iso.datetime().nullable(),
            url: z.url({ protocol: /^https$/ }),
          })
          .nullable(),
        defaultBranchRef: z
          .object({
            target: z.object({ statusCheckRollup: z.object({ state: CheckState }).nullable().optional() }).nullable(),
          })
          .nullable(),
      })
      .nullable(),
  ),
});

/**
 * The open issues, latest release and default branch checks of each GitHub repository `watched` names (owner/repo), in one
 * `gh api graphql` read that takes the names as variables, never as query text. A repository of another provider, such as
 * Azure DevOps' organization/project/repository, and one GitHub did not find are left out; for the latter a warning says
 * GitHub answered in part.
 */
export const projectStates = async (exec: Exec, watched: readonly string[]): Promise<Opened<ProjectStates>> => {
  const repos = watched.filter((repo) => GitHubRepo.safeParse(repo).success);
  if (repos.length === 0) return { ok: true, value: { projects: [], findings: [] } };
  const variables = repos.map((_, i) => `$o${i}: String!, $n${i}: String!`).join(', ');
  const fields = repos.map((_, i) => `r${i}: repository(owner: $o${i}, name: $n${i}) { ...P }`).join(' ');
  const names = repos.flatMap((repo, i) => {
    const [owner, name] = repo.split('/');
    return ['-f', `o${i}=${owner}`, '-f', `n${i}=${name}`];
  });
  // shortcut: one argument holds the query, about 80 characters a repository, which Linux caps at 128 KiB; read in
  // batches once a watch list nears 1,500 repositories.
  const args = ['api', 'graphql', '-f', `query=query(${variables}) { ${fields} } ${PROJECT_FIELDS}`, ...names];
  const read = await document(exec, 'gh', args, ProjectsRead);
  if (!read.ok) return read;
  const { data, exitCode } = read.value;
  const projects = repos.flatMap((repo, i) => {
    const found = data.data[`r${i}`];
    if (found === null || found === undefined) return [];
    const { issues, latestRelease: release, defaultBranchRef: branch } = found;
    return [
      {
        repo,
        openIssues: issues.totalCount,
        release: release === null ? null : { tag: release.tagName, published: release.publishedAt, url: release.url },
        checks: branch?.target?.statusCheckRollup?.state ?? null,
      },
    ];
  });
  const params = { command: 'gh api graphql', exitCode };
  const findings: Finding[] = exitCode === 0 ? [] : [{ code: 'command.partial', severity: 'warning', params }];
  return { ok: true, value: { projects, findings } };
};

/** Wakes the watcher for a poll now, or pauses or resumes a watched repository; each changes only the local watcher. */
export const watcherCommand = (
  exec: Exec,
  command: readonly ['poll'] | readonly ['pause' | 'resume', string],
): Promise<Opened<string>> => printed(exec, 'cedarloom', command);

// What cedarloom answered to `args`, null when it is not installed, `stopped` when the runner stopped it.
const askCedarloom = async (exec: Exec, args: readonly string[]): Promise<Executed | null | 'stopped'> => {
  try {
    return await exec('cedarloom', args);
  } catch (error) {
    // A read the runner stopped, as of a hung CLI, tells nothing, like a failed one, so the app still starts.
    if (!stoppedEarly(error)) throw error;
    return 'stopped';
  }
};

// The version `cedarloom capabilities --json` printed: `missing` when cedarloom is not installed, `unknown` when its answer is
// unreadable. A command that refuses it (one without its plugin) still tells its own version.
const capabilities = async (exec: Exec): Promise<PrintedVersion | 'missing' | 'unknown'> => {
  const asked = await askCedarloom(exec, ['capabilities', '--json']);
  if (asked === null) return 'missing';
  if (asked === 'stopped') return 'unknown';
  const parsed = PrintedVersion.safeParse(asked.exitCode === 0 ? parsedJson(asked.stdout) : undefined);
  if (parsed.success) return parsed.data;
  if (asked.exitCode === 0) return 'unknown';
  const told = await askCedarloom(exec, ['--version']);
  const version = told === null || told === 'stopped' || told.exitCode !== 0 ? null : extractCliVersion(told.stdout);
  return version === null ? 'unknown' : { version };
};

/** Compares the version of the installed `cedarloom` with this app's. */
export const cliCompatibility = async (exec: Exec, app: string): Promise<CliCompat> => {
  return cliCompat(await capabilities(exec), app);
};

/** Runs `cedarloom update`, updating the plugin and CLI and restarting a running watcher. */
export const cliUpdate = (exec: Exec): Promise<Opened<string>> => printed(exec, 'cedarloom', ['update']);

const cliFixArgs = (fix: CliFix): readonly string[] => {
  if (fix.kind === 'watcher-start') return ['start'];
  if (fix.kind === 'watcher-stop') return ['stop'];
  if (fix.kind === 'watcher-poll') return ['poll'];
  if (fix.kind === 'config-set') return ['config', 'set', fix.key, fix.value];
  if (fix.kind === 'repo-resume') return ['resume', fix.repo];
  return ['cap', fix.task, 'x2'];
};

/** Runs an allowlisted `cedarloom` CLI fix action and returns what the command printed. */
export const runCliFix = (exec: Exec, fix: CliFix): Promise<Opened<string>> =>
  printed(exec, 'cedarloom', cliFixArgs(fix));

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

/** Each installed extension with its approval and views, from `cedarloom ext list --json`. */
export const extensionList = (exec: Exec): Promise<Opened<ExtensionList>> =>
  whole(exec, 'cedarloom', ['ext', 'list', '--json'], ExtensionList);

/**
 * What CedarLoom adds to the agents on this machine, from `cedarloom capabilities --json`, `config compare`, `config show
 * --json` and `ext list --json`; the first refusal when one of them fails.
 */
export const inventory = async (exec: Exec): Promise<Opened<Inventory>> => {
  const [skills, compare, rules, extensions] = await Promise.all([
    whole(exec, 'cedarloom', ['capabilities', '--json'], ActiveSkills),
    configCompare(exec),
    whole(exec, 'cedarloom', ['config', 'show', '--json'], RuleLayers),
    extensionList(exec),
  ]);
  if (!skills.ok) return skills;
  if (!compare.ok) return compare;
  if (!rules.ok) return rules;
  if (!extensions.ok) return extensions;
  return { ok: true, value: inventoryOf(skills.value, compare.value, rules.value, extensions.value) };
};

/** Each extension in the catalog, from `cedarloom ext list --catalog --json`. */
export const extensionCatalog = (exec: Exec): Promise<Opened<ExtensionCatalog>> =>
  whole(exec, 'cedarloom', ['ext', 'list', '--catalog', '--json'], ExtensionCatalog);

// The entry `entry` picks from the extension `id` names, where it is approved at its pinned commit; refused with `unknown`
// where the extension or the entry is not in the list, and as unapproved before anything of it runs.
const approvedEntry = <T>(
  list: ExtensionList,
  id: string,
  entry: (extension: ExtensionList[number]) => T | undefined,
  unknown: Refusal,
): Opened<T> => {
  const extension = list.find((one) => one.id === id);
  const found = extension === undefined ? undefined : entry(extension);
  if (extension === undefined || found === undefined) return { ok: false, refusal: unknown };
  return extension.approved
    ? { ok: true, value: found }
    : { ok: false, refusal: { code: 'extension.unapproved', params: { id } } };
};

// The command a view of the list runs and its kind, refused for a kind the app does not draw and for a command an action
// shares its name with, which `ext run` could take for the action and run unconfirmed.
const declaredView = (
  list: ExtensionList,
  { id, view }: ExtensionViewPath,
): Opened<{ kind: string; command: string }> => {
  const unknown: Refusal = { code: 'extension.unknown', params: { id, view } };
  const named = ({ views, actions }: ExtensionList[number]) => {
    const found = views.find(({ name }) => name === view);
    return found && { ...found, action: actions.some(({ name }) => name === found.command) };
  };
  const declared = approvedEntry(list, id, named, unknown);
  if (!declared.ok) return declared;
  const { kind, command, action } = declared.value;
  if (action) return { ok: false, refusal: { code: 'extension.ambiguous', params: { id, view, command } } };
  return Object.hasOwn(VIEW_DATA, kind)
    ? { ok: true, value: { kind, command } }
    : { ok: false, refusal: { code: 'extension.kind', params: { id, view, kind } } };
};

/**
 * A view of an extension: the output of the command it names, from `cedarloom ext run`, checked against the view's kind.
 * Only an approved extension's command runs; a refused view and data its kind refuses each show only their refusal.
 */
export const extensionView = async (exec: Exec, path: ExtensionViewPath): Promise<Opened<ExtensionViewData>> => {
  const list = await extensionList(exec);
  if (!list.ok) return list;
  const declared = declaredView(list.value, path);
  if (!declared.ok) return declared;
  const { kind, command } = declared.value;
  const ran = await whole(exec, 'cedarloom', ['ext', 'run', path.id, command, '--json'], z.json());
  if (!ran.ok) return ran;
  const drawn = ExtensionViewData.safeParse({ kind, data: ran.value });
  if (drawn.success) return { ok: true, value: drawn.data };
  const field = ['$', ...(drawn.error.issues[0]?.path.slice(1).map(String) ?? [])].join('.');
  return { ok: false, refusal: { code: 'extension.data', params: { ...path, kind, field } } };
};

// Whether the owner consented to a run: confirmed in its body, or, for a call without an input, granted for the approved commit
// (`ext list` says which); an input and a run the page follows ask each time. With `remember`, the confirmed action is granted
// first (`ext grant`, which refuses an action with an input or a timeout), at the commit the list showed.
const consented = async (
  exec: Exec,
  { id, action }: ExtensionActionPath,
  { confirm, remember, input }: ExtensionActionRun,
  { granted, timeout, commit }: { granted?: boolean | undefined; timeout?: number | undefined; commit: string },
): Promise<Opened<null>> => {
  if (confirm !== true)
    return remember !== true && timeout === undefined && input === undefined && granted === true
      ? { ok: true, value: null }
      : { ok: false, refusal: { code: 'extension.action-unconfirmed', params: { id, action } } };
  if (remember !== true) return { ok: true, value: null };
  const done = await printed(exec, 'cedarloom', ['ext', 'grant', id, action, '--commit', commit]);
  return done.ok ? { ok: true, value: null } : done;
};

// The `ext run` arguments of an action of an approved extension the owner consented to run (`consented`), with the commit the
// list showed (`ext run` refuses the extension at another) and its row key and input as JSON arguments; refused where the
// action is unknown, its extension unapproved, or it runs the other way (`long`: as a run).
const confirmedAction = async (
  exec: Exec,
  { id, action }: ExtensionActionPath,
  body: ExtensionActionRun,
  long: boolean,
): Promise<Opened<string[]>> => {
  const { row, input } = body;
  if (JSON.stringify([row ?? null, input ?? null]).length > VALUE_MAX)
    return { ok: false, refusal: { code: 'extension.action-size', params: { id, action, max: VALUE_MAX } } };
  const list = await extensionList(exec);
  if (!list.ok) return list;
  const unknown: Refusal = { code: 'extension.action-unknown', params: { id, action } };
  const declared = approvedEntry(
    list.value,
    id,
    ({ actions, commit }) => {
      const found = actions.find(({ name }) => name === action);
      return found && commit !== undefined ? { ...found, commit } : undefined;
    },
    unknown,
  );
  if (!declared.ok) return declared;
  if ((declared.value.timeout !== undefined) !== long)
    return {
      ok: false,
      refusal: { code: long ? 'extension.action-short' : 'extension.action-long', params: { id, action } },
    };
  const consent = await consented(exec, { id, action }, body, declared.value);
  return consent.ok
    ? { ok: true, value: [id, action, '--commit', declared.value.commit, ...rowAndInput(row, input)] }
    : consent;
};

// The row key and the input of an action as `ext run` takes them, each a JSON argument.
const rowAndInput = (row: ExtensionActionRun['row'], input: ExtensionActionRun['input']): string[] => [
  ...(row === undefined ? [] : ['--row', JSON.stringify(row)]),
  ...(input === undefined ? [] : ['--input', JSON.stringify(input)]),
];

/**
 * Runs an action of an approved extension with `cedarloom ext run`, which the owner confirmed in the app or granted, with
 * the row key and the input the confirmation carries as JSON arguments, and answers with the JSON it printed, as text. A long-running
 * action is refused: it runs as a run (`extensionRunStart`).
 */
export const extensionAction = async (
  exec: Exec,
  path: ExtensionActionPath,
  body: ExtensionActionRun,
): Promise<Opened<string>> => {
  const args = await confirmedAction(exec, path, body, false);
  if (!args.ok) return args;
  const ran = await whole(exec, 'cedarloom', ['ext', 'run', ...args.value, '--json'], z.json());
  return ran.ok ? { ok: true, value: JSON.stringify(ran.value, null, 2) } : ran;
};

/**
 * Starts a long-running action of an approved extension, which the owner confirmed in the app, as a run of `runs` the page
 * follows; an action without a timeout is refused, as it runs as one call (`extensionAction`).
 */
export const extensionRunStart = async (
  exec: Exec,
  runs: ExtensionRuns,
  path: ExtensionActionPath,
  body: ExtensionActionRun,
): Promise<Opened<ExtensionRunState>> => {
  const args = await confirmedAction(exec, path, body, true);
  return args.ok ? runs.start(args.value) : args;
};

/**
 * Stores a setting an extension declares with `cedarloom ext set`, which checks it against the setting's schema, and answers
 * with the extensions after it. No extension code runs.
 */
export const extensionSettingSet = async (
  exec: Exec,
  { id, setting }: ExtensionSettingPath,
  { value }: ExtensionSettingSet,
): Promise<Opened<ExtensionList>> => {
  const tooLong = valueRefusal({ path: [id, setting], value });
  if (tooLong !== null) return { ok: false, refusal: tooLong };
  const list = await extensionList(exec);
  if (!list.ok) return list;
  const declared = list.value.find((one) => one.id === id)?.settings.some(({ name }) => name === setting);
  if (declared !== true) return { ok: false, refusal: { code: 'extension.setting-unknown', params: { id, setting } } };
  const set = await printed(exec, 'cedarloom', ['ext', 'set', id, setting, JSON.stringify(value)]);
  return set.ok ? extensionList(exec) : set;
};

/**
 * Installs a catalog extension through `cedarloom ext add <id>` and approves it with `cedarloom ext approve <id> --yes`
 * after confirming the installed commit matches the catalog, returning the updated extension list.
 */
export const extensionInstallApproved = async (
  exec: Exec,
  { id }: ExtensionInstallApproved,
): Promise<Opened<ExtensionList>> => {
  const catalog = await extensionCatalog(exec);
  if (!catalog.ok) return catalog;
  if (!catalog.value.some((entry) => entry.id === id)) {
    return { ok: false, refusal: { code: 'extension.catalog-unknown', params: { id } } };
  }
  const current = await extensionList(exec);
  if (!current.ok) return current;
  if (current.value.some((one) => one.id === id)) {
    return { ok: false, refusal: { code: 'extension.installed', params: { id } } };
  }
  const added = await printed(exec, 'cedarloom', ['ext', 'add', id]);
  if (!added.ok) return added;
  const afterAdd = await extensionList(exec);
  if (!afterAdd.ok) return afterAdd;
  const installed = afterAdd.value.find((one) => one.id === id);
  if (installed?.catalog !== 'match') {
    return { ok: false, refusal: { code: 'extension.confirm-id', params: { id } } };
  }
  const approved = await printed(exec, 'cedarloom', ['ext', 'approve', id, '--yes']);
  return approved.ok ? extensionList(exec) : approved;
};

const addedIdFromOutput = (stdout: string): string | null => {
  const token = stdout.trim().split(/\s+/, 1)[0];
  if (token === undefined) return null;
  const parsed = ExtensionId.safeParse(token);
  return parsed.success ? parsed.data : null;
};

// Identifies ONLY the single extension created by this `ext add <url>` call, leaving any unrelated concurrent addition alone.
const ownCreatedEntry = (
  created: ExtensionList,
  addedStdout: string,
  url: string,
): ExtensionList[number] | undefined => {
  const fromUrl = created.filter((one) => one.source === url);
  if (fromUrl.length === 1) return fromUrl[0];
  const printedId = addedIdFromOutput(addedStdout);
  if (printedId !== null) {
    const byId = created.find((one) => one.id === printedId && (one.source === undefined || one.source === url));
    if (byId !== undefined) return byId;
  }
  return created.length === 1 && created[0]?.source === undefined ? created[0] : undefined;
};

/**
 * Installs an extension from a git URL through `cedarloom ext add <url>`, verifies its declared id matches the typed id
 * (removing only that mismatched addition without touching unrelated installs), and approves it with `--confirm <id>`.
 */
export const extensionInstallUrl = async (
  exec: Exec,
  { url, id }: ExtensionInstallUrl,
): Promise<Opened<ExtensionList>> => {
  const before = await extensionList(exec);
  if (!before.ok) return before;
  if (before.value.some((one) => one.id === id)) {
    return { ok: false, refusal: { code: 'extension.installed', params: { id } } };
  }
  const beforeIds = new Set(before.value.map((one) => one.id));
  const added = await printed(exec, 'cedarloom', ['ext', 'add', url]);
  if (!added.ok) return added;
  const after = await extensionList(exec);
  if (!after.ok) return after;
  const created = after.value.filter((one) => !beforeIds.has(one.id));
  const mine = ownCreatedEntry(created, added.value, url);
  if (mine === undefined) {
    const actual = created.map((one) => one.id).join(', ') || 'none';
    return {
      ok: false,
      refusal: { code: 'extension.id-mismatch-kept', params: { expected: id, actual, kept: actual } },
    };
  }
  if (mine.id !== id) {
    const removed = await printed(exec, 'cedarloom', ['ext', 'remove', mine.id]);
    if (!removed.ok) {
      return {
        ok: false,
        refusal: { code: 'extension.id-mismatch-kept', params: { expected: id, actual: mine.id, kept: mine.id } },
      };
    }
    return { ok: false, refusal: { code: 'extension.id-mismatch', params: { expected: id, actual: mine.id } } };
  }
  const approved = await printed(exec, 'cedarloom', ['ext', 'approve', id, '--confirm', id]);
  return approved.ok ? extensionList(exec) : approved;
};

/**
 * Approves an installed extension through `cedarloom ext approve`: verifies the reviewed commit when supplied, accepts
 * `--yes` for catalog matches, and requires `--confirm <id>` for unlisted or different-commit extensions.
 */
export const extensionApprove = async (
  exec: Exec,
  { id }: ExtensionPath,
  { confirm, commit }: ExtensionApprove,
): Promise<Opened<ExtensionList>> => {
  const list = await extensionList(exec);
  if (!list.ok) return list;
  const found = list.value.find((one) => one.id === id);
  if (found === undefined) return { ok: false, refusal: { code: 'extension.not-installed', params: { id } } };
  if (commit !== undefined && found.commit !== commit) {
    return { ok: false, refusal: { code: 'extension.commit-changed', params: { id } } };
  }
  let args: string[];
  if (found.catalog === 'match' && confirm === true) {
    args = ['ext', 'approve', id, '--yes'];
  } else if (confirm === id) {
    args = ['ext', 'approve', id, '--confirm', id];
  } else {
    return { ok: false, refusal: { code: 'extension.confirm-id', params: { id } } };
  }
  const approved = await printed(exec, 'cedarloom', args);
  return approved.ok ? extensionList(exec) : approved;
};

const extensionMutate = async (exec: Exec, id: string, verb: 'update' | 'remove'): Promise<Opened<ExtensionList>> => {
  const list = await extensionList(exec);
  if (!list.ok) return list;
  if (!list.value.some((one) => one.id === id)) {
    return { ok: false, refusal: { code: 'extension.not-installed', params: { id } } };
  }
  const changed = await printed(exec, 'cedarloom', ['ext', verb, id]);
  return changed.ok ? extensionList(exec) : changed;
};

/**
 * Has the app ask before each run of an action again through `cedarloom ext revoke <id> <action>`, and answers with the
 * extension list after it; an action the list does not mark granted is refused first. No extension code runs.
 */
export const extensionRevoke = async (
  exec: Exec,
  { id, action }: ExtensionActionPath,
): Promise<Opened<ExtensionList>> => {
  const list = await extensionList(exec);
  if (!list.ok) return list;
  const granted = list.value.find((one) => one.id === id)?.actions.some((one) => one.name === action && one.granted);
  if (granted !== true) return { ok: false, refusal: { code: 'extension.grant-unknown', params: { id, action } } };
  const revoked = await printed(exec, 'cedarloom', ['ext', 'revoke', id, action]);
  return revoked.ok ? extensionList(exec) : revoked;
};

/** Updates an installed extension through `cedarloom ext update <id>` and answers with the updated extension list. */
export const extensionUpdate = (exec: Exec, { id }: ExtensionPath): Promise<Opened<ExtensionList>> =>
  extensionMutate(exec, id, 'update');

/** Removes an installed extension through `cedarloom ext remove <id>` and answers with the updated extension list. */
export const extensionRemove = (exec: Exec, { id }: ExtensionPath): Promise<Opened<ExtensionList>> =>
  extensionMutate(exec, id, 'remove');
