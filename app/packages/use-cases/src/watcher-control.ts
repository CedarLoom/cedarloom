import {
  GitHubRepo,
  type CommandOutput,
  type CapChange,
  type EntryChange,
  type HoldChange,
  type ModelChange,
  ModelChoices,
  ModelOverrides,
  type Finding,
  type QuestionAnswer,
  AttentionMarks,
  type AttentionMark,
  type MarkAction,
  type NeedsOwner,
  OwnerSteps,
  ProjectSettings,
  type ProjectStates,
  PullList,
  PullView,
  type QueueMove,
  CheckState,
  RepoName,
  StartQueue,
  type TaskList,
  TaskRecords,
  WatcherOverview,
  WatcherRuns,
  WorkMode,
  valueRefusal,
} from '@cedarloom/core';
import { z } from 'zod';
import { type Exec, stoppedEarly } from './command-runner.ts';
import type { Opened } from './opened.ts';
import { configSet } from './settings.ts';
import { printed, document, whole, partial } from './command-output.ts';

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

/** The owner's open pull requests, from `cedarloom pr --json`; a warning when it could not read a part. */
export const pullList = (exec: Exec): Promise<Opened<PullList & { findings: Finding[] }>> =>
  partial(exec, ['pr', '--json'], PullList);

/** The pull request `ref` names, open or not, from `cedarloom pr <ref> --json`; a warning when it could not read a part. */
export const pullView = (exec: Exec, ref: string): Promise<Opened<PullView & { findings: Finding[] }>> =>
  partial(exec, ['pr', ref, '--json'], PullView);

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
  ids: AttentionMark['ids'],
): Promise<Opened<AttentionMarks>> => whole(exec, 'cedarloom', ['attention', action, ...ids, '--json'], AttentionMarks);

/**
 * Whether the watcher runs, since when, and its runs of the last 7 days, from `cedarloom status --json`; a warning when
 * it could not read a part.
 */
export const watcherRuns = (exec: Exec): Promise<Opened<WatcherRuns & { findings: Finding[] }>> =>
  partial(exec, ['status', '--json'], WatcherRuns);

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
  workMode: WorkMode,
  clone: z.string(),
  cloned: z.boolean(),
});
export type WatchedClone = z.infer<typeof WatchedClone>;
export const WatchList = z.object({ repos: z.array(WatchedClone) });

/** The watched repositories, each with its clone's path and whether the watcher would work there. */
export type WatchedClones = z.infer<typeof WatchList> & { findings: Finding[] };

/**
 * The repositories the watcher polls, each with its work mode and its clone, from `cedarloom watch list --json`; a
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
  'defaultBranchRef { name target { ... on Commit { statusCheckRollup { state } } } } ' +
  'pullRequests(states: MERGED, first: 30, orderBy: {field: UPDATED_AT, direction: DESC}) ' +
  '{ nodes { number title url mergedAt baseRefName author { login } } } ' +
  // The newest tags, compared with the default branch's head: the commits since the latest release's tag among them.
  'refs(refPrefix: "refs/tags/", first: 10, orderBy: {field: TAG_COMMIT_DATE, direction: DESC}) ' +
  '{ nodes { name compare(headRef: "HEAD") { aheadBy } } } }';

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
            name: z.string(),
            target: z.object({ statusCheckRollup: z.object({ state: CheckState }).nullable().optional() }).nullable(),
          })
          .nullable(),
        pullRequests: z.object({
          nodes: z.array(
            z.object({
              number: z.int().positive(),
              title: z.string(),
              url: z.url({ protocol: /^https$/ }),
              mergedAt: z.iso.datetime(),
              baseRefName: z.string(),
              author: z.object({ login: z.string() }).nullable(),
            }),
          ),
        }),
        refs: z.object({
          nodes: z.array(
            z.object({ name: z.string(), compare: z.object({ aheadBy: z.int().nonnegative() }).nullable() }),
          ),
        }),
      })
      .nullable(),
  ),
});

type Found = NonNullable<z.infer<typeof ProjectsRead>['data'][string]>;

// The latest pull request merged into the default branch among the 30 last updated; null when none of them is.
const latestMergedOf = (found: Found): ProjectStates['projects'][number]['latestMerged'] => {
  const onDefault = found.pullRequests.nodes.filter((pull) => pull.baseRefName === found.defaultBranchRef?.name);
  const latest = onDefault.toSorted((a, b) => b.mergedAt.localeCompare(a.mergedAt))[0];
  if (latest === undefined) return null;
  const { number, title, url, mergedAt, author } = latest;
  return { number, title, author: author?.login ?? null, merged: mergedAt, url };
};

// The commits since the latest release's tag, where it is among the newest tags read.
const unreleasedOf = (found: Found): number | null =>
  found.refs.nodes.find((tag) => tag.name === found.latestRelease?.tagName)?.compare?.aheadBy ?? null;

// One repository's project, from GitHub's answer and the commands of its clone, if it has one.
const projectOf = async (
  repo: string,
  found: Found,
  clone: Exec | undefined,
): Promise<ProjectStates['projects'][number]> => {
  const { issues, latestRelease: release, defaultBranchRef: branch } = found;
  return {
    repo,
    openIssues: issues.totalCount,
    release: release === null ? null : { tag: release.tagName, published: release.publishedAt, url: release.url },
    checks: branch?.target?.statusCheckRollup?.state ?? null,
    defaultBranch: branch?.name ?? null,
    latestMerged: latestMergedOf(found),
    unreleased: unreleasedOf(found),
    clone: clone === undefined ? null : await cloneState(clone),
  };
};

// Git as the app runs it in a clone: its configuration starts no fsmonitor, replace refs or commit-graph file bends
// what it reads, and a read takes no index lock that a worker's commit would meet.
const GIT_READ = [
  '--no-optional-locks',
  '--no-replace-objects',
  '-c',
  'core.fsmonitor=false',
  '-c',
  'core.commitGraph=false',
  '-c',
  'submodule.recurse=false',
];

// What `git` printed for a read of the clone, null where it is missing, failed or was stopped at its limit.
const readGit = async (exec: Exec, args: readonly string[]): Promise<string | null> => {
  try {
    const done = await exec('git', [...GIT_READ, ...args]);
    return done?.exitCode === 0 ? done.stdout.trim() : null;
  } catch (error) {
    if (stoppedEarly(error)) return null;
    throw error;
  }
};

// The clone's commits behind and ahead of its upstream, as of the last fetch, null without an upstream.
const syncOf = async (exec: Exec): Promise<{ behind: number | null; ahead: number | null }> => {
  const [behind, ahead] = ((await readGit(exec, ['rev-list', '--left-right', '--count', '@{upstream}...HEAD'])) ?? '')
    .split(/\s+/)
    .map(Number);
  return Number.isInteger(behind) && Number.isInteger(ahead)
    ? { behind: behind ?? null, ahead: ahead ?? null }
    : { behind: null, ahead: null };
};

// The checked-out branch's name and what the clone holds locally, without a network call; null where Git is missing, says
// it is no working tree or was stopped at its limit.
const cloneState = async (exec: Exec): Promise<ProjectStates['projects'][number]['clone']> => {
  // `git status` runs a clean filter of the clone's configuration, which no flag turns off: such a clone is not read.
  if ((await readGit(exec, ['config', '--get-regexp', '^filter\\..*\\.(clean|process)$'])) !== null) return null;
  const status = await readGit(exec, ['status', '--porcelain']);
  if (status === null) return null;
  const branch = await readGit(exec, ['branch', '--show-current']);
  return { branch: branch === '' ? null : branch, ...(await syncOf(exec)), dirty: status !== '' };
};

/**
 * The open issues, latest release, default branch and its checks, latest merged pull request and unreleased commits of
 * each GitHub repository `watched` names (owner/repo), in one `gh api graphql` read that takes the names as variables,
 * never as query text, and the clone state of each repository `clones` has the commands of. A repository of another
 * provider, such as Azure DevOps' organization/project/repository, and one GitHub did not find are left out; for the
 * latter a warning says GitHub answered in part.
 */
export const projectStates = async (
  exec: Exec,
  watched: readonly string[],
  clones: ReadonlyMap<string, Exec>,
): Promise<Opened<ProjectStates>> => {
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
  const projects = await Promise.all(
    repos.flatMap((repo, i) => {
      const found = data.data[`r${i}`];
      return found === null || found === undefined ? [] : [projectOf(repo, found, clones.get(repo))];
    }),
  );
  const params = { command: 'gh api graphql', exitCode };
  const findings: Finding[] = exitCode === 0 ? [] : [{ code: 'command.partial', severity: 'warning', params }];
  return { ok: true, value: { projects, findings } };
};

/** Wakes the watcher for a poll now, or sets the mode of a watched repository; each changes only the local watcher. */
export const watcherCommand = (
  exec: Exec,
  command: readonly ['poll'] | readonly ['mode', string, WorkMode],
): Promise<Opened<string>> => printed(exec, 'cedarloom', command);

/** A watched repository's settings, each with its config layer and key, from `cedarloom project`. */
export const projectSettings = (exec: Exec, repo: string): Promise<Opened<ProjectSettings>> =>
  whole(exec, 'cedarloom', ['project', repo, '--json'], ProjectSettings);

/**
 * Sets a setting of a watched repository's own `watch` entry in the user config, or removes it with null, beside the
 * workMode key `cedarloom project` names; its settings after it. A needsHuman of the whole user config overrides every
 * entry's, so an entry's own is refused under one.
 */
export const entrySet = async (exec: Exec, { repo, setting, value }: EntryChange): Promise<Opened<ProjectSettings>> => {
  const before = await projectSettings(exec, repo);
  if (!before.ok) return before;
  const { workMode, needsHuman } = before.value.settings;
  const path = [...workMode.key.slice(0, -1), setting];
  const key = path.join('.');
  if (setting === 'needsHuman' && value !== null && needsHuman.key[0] !== 'watch')
    return {
      ok: false,
      refusal: { code: 'config.scope', params: { key, scope: 'local', reason: 'overridden', layer: 'user' } },
    };
  const tooLong = valueRefusal({ path, value });
  if (tooLong !== null) return { ok: false, refusal: tooLong };
  const set = await configSet(exec, 'user', key, JSON.stringify(value));
  return set.ok ? projectSettings(exec, repo) : set;
};
