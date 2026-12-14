import {
  type AgentSetup,
  type BenchAdd,
  type CapChange,
  ConfigCompare,
  ConfigShow,
  ConfigThresholds,
  type AttentionThresholds,
  type CostReport,
  type CostWindow,
  type Finding,
  type Flow,
  JobRows,
  MeasureRows,
  Measures,
  type MeasureWindow,
  type NeedsOwner,
  OwnerSteps,
  PeriodMeasures,
  type QueueMove,
  type Refusal,
  RepoName,
  SetupChecks,
  StartQueue,
  type TaskList,
  TaskRecords,
  type WatchedRepos,
  WatcherOverview,
  type WatcherShortcuts,
} from '@cedarloom/core';
import { z } from 'zod';
import type { Exec } from './command-runner.ts';
import type { Opened } from './store.ts';

type Command = Parameters<Exec>[0];

// The most of a command's stderr a refusal carries, so a long crash output stays a short message and header.
const SAID = 500;

// A command that exited with another code than 0, with what it said on stderr (null when nothing), such as why it refused,
// on one line and cut after SAID characters.
const failed = (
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
const printed = async (exec: Exec, command: Command, args: readonly string[]): Promise<Opened<string>> => {
  const done = await exec(command, args);
  if (done === null) return { ok: false, refusal: { code: 'command.missing', params: { command } } };
  if (done.exitCode !== 0) return failed(command, args, done);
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
const document = async <T>(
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
  // JSON of another shape: the first field the schema refuses, and the command's version, so the owner can tell which side is older.
  const field = ['$', ...(parsed.error.issues[0]?.path ?? [])].join('.');
  const asked = await exec(command, ['--version']);
  const version = asked?.stdout.match(/\d+\.\d+\.\d+[^\s)]*/)?.[0] ?? '';
  return { ok: false, refusal: { code: 'command.shape', params: { command: line, program: command, field, version } } };
};

// The document of a command that prints a whole one only with exit code 0.
const whole = async <T>(
  exec: Exec,
  command: Command,
  args: readonly string[],
  schema: z.ZodType<T>,
): Promise<Opened<T>> => {
  const read = await document(exec, command, args, schema);
  if (!read.ok) return read;
  return read.value.exitCode === 0 ? { ok: true, value: read.value.data } : failed(command, args, read.value);
};

/** Each host's config against CedarLoom's suggestions, from `cedarloom config compare`. */
export const configCompare = (exec: Exec): Promise<Opened<ConfigCompare>> =>
  whole(exec, 'cedarloom', ['config', 'compare'], ConfigCompare);

type RoleRow = AgentSetup['roles'][number];
const candidate = (
  role: RoleRow['role'],
  { host, model, effort }: ConfigShow['verifier'],
  layer: RoleRow['layer'],
): RoleRow => ({ role, host, model, command: null, effort: effort ?? null, layer });

/** Each model role and scheduled run, from `cedarloom config show --json`. */
export const agentSetup = async (exec: Exec): Promise<Opened<AgentSetup>> => {
  const read = await whole(exec, 'cedarloom', ['config', 'show', '--json'], ConfigShow);
  if (!read.ok) return read;
  const { models, verifier, schedules } = read.value;
  const roles = [
    ...(['build', 'light'] as const).flatMap((role) =>
      models[role].candidates.map((c) => candidate(role, c, models[role].layer)),
    ),
    ...models.review.flatMap((reviewer) =>
      'command' in reviewer
        ? [
            {
              role: 'review' as const,
              host: null,
              model: null,
              command: reviewer.command,
              effort: null,
              layer: reviewer.layer,
            },
          ]
        : reviewer.candidates.map((c) => candidate('review', c, reviewer.layer)),
    ),
    candidate('verifier', verifier, null),
  ];
  const automations = Object.entries(schedules.runs).map(([run, { enabled, time, merges }]) => ({
    run,
    on: schedules.enabled && enabled && (time.on || merges.on),
    time: time.on ? time.at : null,
    merges: merges.on ? merges.count : null,
  }));
  return { ok: true, value: { roles, automations } };
};

/** Home's thresholds from `cedarloom config show --json`, the defaults where the command prints none. */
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

/** The watcher's health, work, pull requests and starts, from `cedarloom overview --json`; a warning when GitHub was not read. */
export const watcherOverview = (exec: Exec): Promise<Opened<WatcherOverview & { findings: Finding[] }>> =>
  partial(exec, ['overview', '--json'], WatcherOverview);

/** The start order of the watcher's last poll and the unreached local queue entries, from `cedarloom queue --json`. */
export const startQueue = (exec: Exec): Promise<Opened<StartQueue & { findings: Finding[] }>> =>
  partial(exec, ['queue', '--json'], StartQueue);

/** The watcher's task records with their scores and phase shares, from `cedarloom tasks --json`, which reads only local files. */
export const taskList = async (exec: Exec): Promise<Opened<TaskList>> => {
  const read = await whole(exec, 'cedarloom', ['tasks', '--json'], TaskRecords);
  return read.ok ? { ok: true, value: { tasks: read.value } } : read;
};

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
 * The tune measures of the window per period for the scope and per job, from `cedarloom measures --json` (0.31.0 or later),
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

/**
 * The flow of a window for the scope from `cedarloom measures --json --since <window>`, alone, `--by day` and `--rows`, and
 * from `cedarloom tasks --json`: a pull request opened at its push's end, a job counted on the UTC day of its end; and the
 * repositories of the jobs.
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
  const days = byDay.value.map(({ merges, window: { since, until } }) => {
    const within = (time: string): boolean => time >= since && time < until;
    const ended = (kind: string): number => jobs.filter((row) => row.kind === kind && within(row.end)).length;
    return {
      day: since.slice(0, 10),
      opened: scoped.filter(({ phases: { push } }) => push?.end != null && within(push.end)).length,
      merged: merges,
      jobs: { build: ended('build'), fix: ended('fix'), 'follow-up': ended('follow-up'), conflict: ended('conflict') },
    };
  });
  // cedarloom prints 0 for a measure without a change it rests on; the view shows none there.
  const { merges, medianHours: hours, ownerTouchesPerMerge, runs, heldByReason } = total.value;
  const merged = (value: number): number | null => (merges === 0 ? null : value);
  const owned = (value: number): number | null => (runs.withOwner === 0 ? null : value);
  const medianHours = {
    claimToPr: merged(hours.claimToPr),
    prToOwner: owned(hours.prToOwner),
    ownerToMerge: owned(hours.ownerToMerge),
    claimToMerge: merged(hours.claimToMerge),
  };
  const repos = reposOf(rows.value);
  return {
    ok: true,
    value: { medianHours, ownerTouchesPerMerge: merged(ownerTouchesPerMerge), heldByReason, days, repos },
  };
};

/** The checks of `cedarloom doctor --json`, which exits 1 with all of them when one fails. */
export const setupChecks = async (exec: Exec): Promise<Opened<SetupChecks>> => {
  const read = await document(exec, 'cedarloom', ['doctor', '--json'], SetupChecks);
  return read.ok ? { ok: true, value: read.value.data } : read;
};

// The largest position cedarloom queue move takes; it moves an entry past the end to the end.
const BOTTOM = '999999';

/** Moves an entry of the local queue to its top or bottom with `cedarloom queue move`, which wakes the watcher. */
export const queueMove = (exec: Exec, { issue, to }: QueueMove): Promise<Opened<string>> =>
  printed(exec, 'cedarloom', ['queue', 'move', issue, to === 'top' ? '1' : BOTTOM]);

/** Sets the usage caps of a task's running job and its next jobs with `cedarloom cap`, which wakes the watcher. */
export const capTask = (exec: Exec, { task, value }: CapChange): Promise<Opened<string>> =>
  printed(exec, 'cedarloom', ['cap', task, String(value)]);

const DoctorChecks = z.object({ checks: z.array(z.object({ id: z.string() })) });

/** The repositories the machine config names: doctor checks a ruleset in each, as `ruleset:<owner/repo>`. */
export const watchedRepos = async (exec: Exec): Promise<Opened<WatchedRepos>> => {
  const doctor = await document(exec, 'cedarloom', ['doctor', '--json'], DoctorChecks);
  if (!doctor.ok) return doctor;
  const repos = doctor.value.data.checks.flatMap(({ id }) => {
    const repo = id.startsWith('ruleset:') ? id.slice('ruleset:'.length) : '';
    return RepoName.safeParse(repo).success ? [repo] : [];
  });
  return { ok: true, value: { repos } };
};

const SearchedPulls = z.array(
  z.object({
    repository: z.object({ nameWithOwner: RepoName }),
    number: z.number().int(),
    title: z.string(),
    url: z.url({ protocol: /^https$/ }),
  }),
);

/** The watcher's status, its last 20 log lines and `cedarloom list`. */
export const watcherShortcuts = async (exec: Exec): Promise<Opened<WatcherShortcuts>> => {
  const [status, logs, list] = await Promise.all([
    printed(exec, 'cedarloom', ['status']),
    printed(exec, 'cedarloom', ['logs', '-n', '20']),
    printed(exec, 'cedarloom', ['list']),
  ]);
  if (!status.ok) return status;
  if (!logs.ok) return logs;
  if (!list.ok) return list;
  return { ok: true, value: { status: status.value, logs: logs.value, list: list.value } };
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

/** Wakes the watcher for a poll now, or pauses or resumes a watched repository; each changes only the local watcher. */
export const watcherCommand = (
  exec: Exec,
  command: readonly ['poll'] | readonly ['pause' | 'resume', string],
): Promise<Opened<string>> => printed(exec, 'cedarloom', command);

/** Adds the task of an issue to the bench's default suite in the user's suite folder with `cedarloom bench add`, which reads it from GitHub. */
export const benchAdd = (exec: Exec, { issue }: BenchAdd): Promise<Opened<string>> =>
  printed(exec, 'cedarloom', ['bench', 'add', issue]);
