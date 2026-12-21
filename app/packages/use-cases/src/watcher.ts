import {
  GitHubRepo,
  type CliCompat,
  cliCompat,
  type CommandOutput,
  type NeedsHumanNever,
  type CapChange,
  type HoldChange,
  type ModelChange,
  ModelChoices,
  ModelOverrides,
  type CliFix,
  type Finding,
  type QuestionAnswer,
  AttentionMarks,
  type EntryId,
  type MarkAction,
  ChoiceQuery,
  ChoicesDocument,
  ChoicesMade,
  ConfigNever,
  LogDocument,
  type LogQuery,
  type LogRead,
  MishapLog,
  type NeedsOwner,
  OwnerSteps,
  type ProjectStates,
  type QueueMove,
  CheckState,
  RepoName,
  Resources,
  ResourcesPast,
  SetupChecks,
  StartQueue,
  type TaskList,
  TaskRecords,
  UsageReport,
  AccountsReport,
  WatcherOverview,
  WatcherRuns,
} from '@cedarloom/core';
import { z } from 'zod';
import { type Exec, stoppedEarly } from './command-runner.ts';
import type { Opened } from './store.ts';
import { printed, document, whole, partial, capabilities } from './command-output.ts';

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

/**
 * Posts the owner's choice on the open question of an issue or pull request with `cedarloom answer`, bound to the
 * question's id: the command reads the question again and refuses a newer one, a reply already there, or a wrong letter.
 */
export const questionAnswer = (exec: Exec, { target, letter, question }: QuestionAnswer): Promise<Opened<string>> =>
  printed(exec, 'cedarloom', ['answer', target, letter, '--question', question]);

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
