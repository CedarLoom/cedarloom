import {
  type CapChange,
  type EntryChange,
  type HoldChange,
  HoldDone,
  type JobStop,
  type JobTell,
  type TaskTake,
  TaskTaken,
  type TaskHandback,
  type TaskRetry,
  type ModelChange,
  ModelChoices,
  ModelOverrides,
  Finding,
  type QuestionAnswer,
  AttentionMarks,
  type AttentionMark,
  type MarkAction,
  OwnerSteps,
  PlanAnswer,
  ProjectList,
  ProjectSettings,
  type ProjectStates,
  PullList,
  PullView,
  type QueueMove,
  type QueueRemove,
  RepoName,
  StartQueue,
  WatcherOverview,
  WatcherRuns,
  WorkMode,
  type ModeChange,
  type ModeChanged,
  ModeFrom,
  RepoProblem,
  OwnerMode,
  WouldStart,
  valueRefusal,
  Tickets,
  IssueView,
  type TicketIdea,
  TicketReady,
  TicketAdded,
  TicketUnready,
  RepoPages,
  type Refusal,
} from '@cedarloom/core';
import { z } from 'zod';
import { type Exec, stoppedEarly } from './command-runner.ts';
import type { Opened } from './opened.ts';
import { configSet } from './settings.ts';
import { printed, whole, partial } from './command-output.ts';

// `local` reads what the watcher's last poll and the other files of this machine hold, without GitHub.
const jsonOf = (command: string, local: boolean): string[] => [command, '--json', ...(local ? ['--local'] : [])];

/** The steps only the owner can take, from `cedarloom todo --json`; a warning when it could not read them all. */
export const ownerSteps = (exec: Exec, local = false): Promise<Opened<OwnerSteps & { findings: Finding[] }>> =>
  partial(exec, jsonOf('todo', local), OwnerSteps);

type InProgress = WatcherOverview['inProgress'][number];

// The jobs of `cedarloom list --json`, with the fields an overview row takes from them.
export const ListedJobs = z.array(
  z.object({
    job: z.string(),
    sessionProvider: z.string(),
    repo: z.string(),
    run: WatcherOverview.shape.inProgress.element.shape.run,
    started: z.string(),
    status: z.string(),
    issue: z.int().optional(),
    pr: z.int().optional(),
    followUp: z.literal(true).optional(),
    metrics: WatcherOverview.shape.inProgress.element.shape.metrics,
    lastOutput: WatcherOverview.shape.inProgress.element.shape.lastOutput,
  }),
);

type ListedJob = z.infer<typeof ListedJobs>[number];

// A listed job's kind, as cedarloom's overview names it.
const kindOf = ({ followUp }: ListedJob): string => (followUp ? 'follow-up' : 'worker');

// A listed job as the overview's row, its numbers as cedarloom's overview gives them; list prints no titles.
const overviewRow = (job: ListedJob): InProgress => ({
  kind: kindOf(job),
  repo: job.repo,
  ...(job.run !== undefined && { run: job.run }),
  numbers: [job.issue, job.pr].flatMap((n) => (n !== undefined && n > 0 ? [n] : [])),
  titles: [],
  sessionProvider: job.sessionProvider,
  started: job.started,
  status: job.status,
  job: job.job,
  metrics: job.metrics,
  lastOutput: job.lastOutput,
});

/**
 * The watcher's health, work, pull requests and starts, from `cedarloom overview --json`, with the jobs it set aside, which
 * only `cedarloom list --json` names; a warning when GitHub was not read or the jobs were not listed.
 */
export const watcherOverview = async (
  exec: Exec,
  local = false,
): Promise<Opened<WatcherOverview & { findings: Finding[] }>> => {
  const [read, listed] = await Promise.all([
    partial(exec, jsonOf('overview', local), WatcherOverview),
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
export const pullList = (exec: Exec, local = false): Promise<Opened<PullList & { findings: Finding[] }>> =>
  partial(exec, jsonOf('pr', local), PullList);

/** The pull request `ref` names, open or not, from `cedarloom pr <ref> --json`; a warning when it could not read a part. */
export const pullView = (exec: Exec, ref: string): Promise<Opened<PullView & { findings: Finding[] }>> =>
  partial(exec, ['pr', ref, '--json'], PullView);

/** The start order of the watcher's last poll, the local queue and its entries that poll did not reach, from `cedarloom queue --json`. */
export const startQueue = (exec: Exec): Promise<Opened<StartQueue & { findings: Finding[] }>> =>
  partial(exec, ['queue', '--json'], StartQueue);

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
 * Whether the watcher runs, since when, and its runs of the last 7 days, from `cedarloom status --json --local`; a warning when
 * it could not read a part.
 */
export const watcherRuns = (exec: Exec): Promise<Opened<WatcherRuns & { findings: Finding[] }>> =>
  partial(exec, ['status', '--json', '--local'], WatcherRuns);

// The bottom is the largest position cedarloom queue takes; it puts an entry past the end at the end.
const ENDS = { top: '1', bottom: '999999' };
const positionOf = (to: QueueMove['to']): string => (typeof to === 'number' ? String(to) : ENDS[to]);

/** Puts an issue into the local queue, which must not hold it yet, with `cedarloom queue add`, which wakes the watcher. */
export const queueAdd = (exec: Exec, { issue, to }: QueueMove): Promise<Opened<string>> =>
  printed(exec, 'cedarloom', ['queue', 'add', issue, positionOf(to)]);

/** Moves an entry of the local queue with `cedarloom queue move`, which wakes the watcher. */
export const queueMove = (exec: Exec, { issue, to }: QueueMove): Promise<Opened<string>> =>
  printed(exec, 'cedarloom', ['queue', 'move', issue, positionOf(to)]);

/** Takes an issue out of the local queue with `cedarloom queue remove`, which wakes the watcher. */
export const queueRemove = (exec: Exec, { issue }: QueueRemove): Promise<Opened<string>> =>
  printed(exec, 'cedarloom', ['queue', 'remove', issue]);

/** Holds an issue's start with `cedarloom hold`, or lifts the hold with `cedarloom release`, which wake the watcher. */
export const holdIssue = (exec: Exec, { issue, hold }: HoldChange): Promise<Opened<HoldDone>> =>
  whole(exec, 'cedarloom', [hold ? 'hold' : 'release', issue, '--json'], HoldDone);

/**
 * The owner's answer to a ticket that waits for their yes: build and change with `cedarloom gate approve|reject`, bound
 * to the text's hash, which refuses another text; not now with `cedarloom hold`.
 */
export const planAnswer = async (exec: Exec, { target, head, choice, words }: PlanAnswer): Promise<Opened<string>> => {
  // The command takes no value that starts with --, and trims the space.
  const reason = words === undefined ? [] : ['--reason', ` ${words}`];
  const done =
    choice === 'hold'
      ? await holdIssue(exec, { issue: target, hold: true })
      : await printed(exec, 'cedarloom', [
          'gate',
          choice === 'build' ? 'approve' : 'reject',
          target,
          '--head',
          head,
          ...reason,
        ]);
  return done.ok ? { ok: true, value: '' } : done;
};

/** Every open ticket of the watched repositories, from `cedarloom tickets --json`; a warning when it could not read a part. */
export const ticketList = (exec: Exec): Promise<Opened<Tickets & { findings: Finding[] }>> =>
  partial(exec, ['tickets', '--json'], Tickets);

/** An issue's text and blockers, from `cedarloom issue view <ref> --json`. */
export const ticketView = (exec: Exec, issue: string): Promise<Opened<IssueView>> =>
  whole(exec, 'cedarloom', ['issue', 'view', issue, '--json'], IssueView);

/** Files a rough idea as a ticket with `cedarloom issue new --idea`, and answers its link, then with `plan` what starts the planning. */
export const ticketIdea = async (exec: Exec, { repo, text, plan }: TicketIdea): Promise<Opened<string>> => {
  const flags = plan ? ['--plan'] : [];
  // The command takes no value that starts with --, and trims the space.
  const done = await printed(exec, 'cedarloom', ['issue', 'new', repo, '--idea', ` ${text}`, ...flags]);
  if (done.ok || done.refusal.code !== 'command.failed') return done;
  // Without the text, which would bury the reason.
  const command = ['cedarloom', 'issue', 'new', repo, '--idea', '…', ...flags].join(' ');
  return { ok: false, refusal: { ...done.refusal, params: { ...done.refusal.params, command } } };
};

/** Marks an issue ready with `cedarloom ready`, which wakes the watcher, and answers the labels it added. */
export const ticketReady = (exec: Exec, { issue, refine }: TicketReady): Promise<Opened<TicketAdded>> =>
  whole(exec, 'cedarloom', ['ready', issue, ...(refine ? ['--refine'] : []), '--json'], TicketAdded);

/** Takes the labels `ticketReady` added off again, with `cedarloom ready --undo`, which refuses once work on the issue runs. */
export const ticketUnready = (exec: Exec, { issue, labels }: TicketUnready): Promise<Opened<string>> =>
  printed(exec, 'cedarloom', ['ready', issue, ...labels.flatMap((name) => ['--undo', name])]);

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

/** Stops one job of a task with `cedarloom cancel`, which wakes the watcher; it refuses when the task has that job no more. */
export const stopJob = (exec: Exec, { task, job }: JobStop): Promise<Opened<string>> =>
  printed(exec, 'cedarloom', ['cancel', task, '--job', job]);

/** Stops one job of a task with `cedarloom tell`, whose worker the watcher continues with the note; a note may start with a dash. */
export const tellJob = (exec: Exec, { task, job, note }: JobTell): Promise<Opened<string>> =>
  printed(exec, 'cedarloom', ['tell', '--job', job, '--', task, note]);

/** Takes a task's running job from the watcher with `cedarloom take`, which stops its worker. */
export const takeTask = (exec: Exec, { task }: TaskTake): Promise<Opened<TaskTaken>> =>
  whole(exec, 'cedarloom', ['take', task, '--json'], TaskTaken);

/** Gives a taken task back with `cedarloom handback`; a summary may start with a dash. */
export const handBackTask = (exec: Exec, { task, changes, stage, summary }: TaskHandback): Promise<Opened<string>> =>
  printed(exec, 'cedarloom', [
    'handback',
    task,
    ...(changes === 'keep' ? [] : [`--${changes}`]),
    ...(stage === undefined ? [] : ['--stage', stage]),
    ...(summary === undefined ? [] : ['--summary', summary]),
  ]);

/** Has the watcher go on with a failed ticket or a stopped pull request with `cedarloom retry`; a note may start with a dash. */
export const retryTask = (exec: Exec, { task, fresh, note }: TaskRetry): Promise<Opened<string>> =>
  printed(exec, 'cedarloom', [
    'retry',
    task,
    ...(fresh ? ['--fresh'] : []),
    ...(note === undefined ? [] : ['--note', note]),
  ]);

const WatchedClone = z.object({
  repo: RepoName,
  workMode: WorkMode,
  modeFrom: ModeFrom,
  wouldStart: WouldStart,
  clone: z.string(),
  cloned: z.boolean(),
  problem: RepoProblem.optional(),
});
export type WatchedClone = z.infer<typeof WatchedClone>;
export const WatchList = z.object({ repos: z.array(WatchedClone), owners: z.array(OwnerMode), pages: RepoPages });

/** The watched repositories, each with its clone's path and whether the watcher would work there. */
export const WatchedClones = WatchList.extend({ findings: z.array(Finding) });
export type WatchedClones = z.infer<typeof WatchedClones>;

/**
 * The repositories the watcher polls, each with its work mode and its clone, from `cedarloom watch list --json`; a
 * warning when it could not list an owner's.
 */
export const watchedRepos = (exec: Exec): Promise<Opened<WatchedClones>> =>
  partial(exec, ['watch', 'list', '--json'], WatchList);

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

/** What `git` printed for a read of the clone, null where it is missing, failed or was stopped at its limit. */
export const readGit = async (exec: Exec, args: readonly string[]): Promise<string | null> => {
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
  // `git status` runs a clean filter, which no flag turns off: a clone whose own configuration names one is not read.
  const find = ['config', '--show-scope', '--includes', '--get-regexp', '^filter\\..*\\.(clean|process)$'];
  if (/^(local|worktree)\t/m.test((await readGit(exec, find)) ?? '')) return null;
  const status = await readGit(exec, ['status', '--porcelain']);
  if (status === null) return null;
  const branch = await readGit(exec, ['branch', '--show-current']);
  return { branch: branch === '' ? null : branch, ...(await syncOf(exec)), dirty: status !== '' };
};

/**
 * What GitHub tells of each watched repository, from `cedarloom project --json`, and the clone state of each repository
 * `clones` has the commands of, which may still be listed as the command runs; a warning when the command did not read them all.
 */
export const projectStates = async (
  exec: Exec,
  listing: ReadonlyMap<string, Exec> | Promise<ReadonlyMap<string, Exec>>,
): Promise<Opened<ProjectStates>> => {
  const [read, clones] = await Promise.all([partial(exec, ['project', '--json'], ProjectList), listing]);
  if (!read.ok) return read;
  const projects = await Promise.all(
    read.value.projects.map(async (project) => {
      const clone = clones.get(project.repo);
      return { ...project, clone: clone === undefined ? null : await cloneState(clone) };
    }),
  );
  return { ok: true, value: { ...read.value, projects } };
};

/** Wakes the watcher for a poll now, which changes only the local watcher. */
export const pollNow = (exec: Exec): Promise<Opened<string>> => printed(exec, 'cedarloom', ['poll']);

// Whether two names name one owner or repository, as GitHub compares them.
const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

// The change that brings back the modes the list holds of what `change` sets; null for an owner the list does not name.
const undoOf = ({ repos, owners }: WatchedClones, change: ModeChange): ModeChange | null => {
  const own = (repo: string) => {
    const entry = repos.find((r) => same(r.repo, repo));
    return entry?.modeFrom === 'own' ? entry.workMode : null;
  };
  if ('repo' in change) return { repo: change.repo, workMode: own(change.repo) ?? 'follow' };
  const before = owners.find((o) => same(o.owner, change.owner));
  if (before === undefined) return null;
  const set = [...(change.follow ?? []), ...(change.own ?? []).map(({ repo }) => repo)];
  return {
    owner: change.owner,
    workMode: before.workMode,
    follow: set.filter((repo) => own(repo) === null),
    own: set.flatMap((repo) => {
      const workMode = own(repo);
      return workMode === null ? [] : [{ repo, workMode }];
    }),
  };
};

// The refusal of a mode write after others went through, naming their repositories.
const partlyChanged = (
  repos: string[],
  args: readonly string[],
  message: unknown,
): { ok: false; refusal: Refusal } => ({
  ok: false,
  refusal: {
    code: 'mode.partial',
    params: {
      repos,
      command: ['cedarloom', 'mode', ...args].join(' '),
      message: typeof message === 'string' ? message : null,
    },
  },
});

/**
 * Sets work modes with `cedarloom mode`, which changes only the local watcher. The repositories' own modes go first, so
 * none of them takes the owner's new mode meanwhile; the owner's and the followers are one write. A write that fails
 * after others is refused with the repositories those changed.
 */
export const setMode = async (exec: Exec, change: ModeChange): Promise<Opened<ModeChanged>> => {
  // A list that cannot be read leaves the change without its way back, never undone: `off` must still work.
  const listed = await watchedRepos(exec).catch((error: unknown) => {
    if (stoppedEarly(error)) return null;
    throw error;
  });
  const before = listed?.ok ? undoOf(listed.value, change) : null;
  const changed: string[] = [];
  let output = '';
  const write = async (args: readonly string[]): Promise<Opened<string>> => {
    try {
      const done = await printed(exec, 'cedarloom', ['mode', ...args]);
      if (done.ok) output += done.value;
      else if (changed.length > 0) return partlyChanged(changed, args, done.refusal.params['message']);
      return done;
    } catch (error) {
      if (changed.length === 0 || !stoppedEarly(error)) throw error;
      return partlyChanged(changed, args, null);
    }
  };
  for (const { repo, workMode } of 'owner' in change ? (change.own ?? []) : []) {
    // One after the other: each writes the user config.
    // oxlint-disable-next-line no-await-in-loop
    const done = await write([repo, workMode]);
    if (!done.ok) return done;
    changed.push(repo);
  }
  const done = await write(
    'repo' in change
      ? [change.repo, change.workMode]
      : [change.owner, change.workMode, ...(change.follow ?? []).flatMap((repo) => ['--follow', repo])],
  );
  return done.ok ? { ok: true, value: { output, before } } : done;
};

/** A watched repository's settings, each with its config layer and key, from `cedarloom project`. */
export const projectSettings = (exec: Exec, repo: string): Promise<Opened<ProjectSettings>> =>
  whole(exec, 'cedarloom', ['project', repo, '--json'], ProjectSettings);

/**
 * Sets a setting of a watched repository's own `repos` entry in the user config, or removes it with null, beside the
 * workMode key `cedarloom project` names.
 */
export const entrySet = async (exec: Exec, { repo, setting, value }: EntryChange): Promise<Opened<null>> => {
  const before = await projectSettings(exec, repo);
  if (!before.ok) return before;
  const path = [...before.value.settings.workMode.key.slice(0, -1), ...setting.split('.')];
  const tooLong = valueRefusal({ path, value });
  if (tooLong !== null) return { ok: false, refusal: tooLong };
  return configSet(exec, 'user', path.join('.'), JSON.stringify(value));
};
