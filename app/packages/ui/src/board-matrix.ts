import { type FactoryTask, factoryTasks, TASK_STATES, type TaskState } from './factory-map.ts';
import { type Links, shortRepoOf } from './github-page.ts';
import type { components } from './openapi.d.ts';
import { orderedStarts } from './queue-table.ts';
import { stepText } from './run-progress.ts';
import { isOutside, isTicket, itemOf, startKind } from './starts.tsx';
import type { Task } from './task-measures.ts';
import { recentDone, type Usage } from './work-board.ts';

type Watched = components['schemas']['WatcherOverview'];
type Queued = components['schemas']['StartQueue'];
type Journal = components['schemas']['RunList'];
type ReadyIssue = Watched['ready'][number]['issues'][number];

/** A run of the watcher's journal: its flow and the steps agents work on, null between steps. */
type OpenRun = Pick<Journal['runs'][number], 'step' | 'risk'> & {
  template: string | null;
  chainOf: string | null;
  next: string[];
  parentRunId: string | null;
};

/** A job whose agent runs now: the task `cedarloom cancel` names it by, and its id. */
export interface RunningJob {
  task: string;
  job: string;
}

/**
 * One task in a Board matrix cell, enriched for the side panel and the task's page: token cap, blockers and the open
 * issues it blocks (a count, and linked where read), rank, size, labels, risk class, Goal line and Done when items, its
 * place among the held starts (1 first), its pull request's checks, merge state and review, and its open run.
 */
export interface MatrixTask extends FactoryTask {
  tokens: Usage | null;
  capTask: string | null;
  jobLabel: string | null;
  capped: boolean;
  /** Its job while an agent runs it; null for one that waits, is paused or was taken. */
  running: RunningJob | null;
  blockers: { ref: string; url: string | null }[];
  unblocks: number | null;
  blocking: { ref: string; url: string | null }[];
  priority: string | null;
  size: string | null;
  labels: string[];
  assignees: string[];
  /** Whether its start is held; null where its ready read did not record it, which gives no Hold or Release. */
  hold: boolean | null;
  risk: ReadyIssue['risk'];
  goal: string | null;
  done: string[];
  position: number | null;
  pull: Pick<PullMeta, 'checks' | 'mergeState' | 'review'> | null;
  run: OpenRun | null;
}

/** One repository row in the Board matrix, with its tasks partitioned across the five states. */
export interface BoardMatrixRow {
  repo: string;
  shortRepo: string;
  cells: Record<TaskState, MatrixTask[]>;
}

/** The repository-and-state cell whose tasks the side column lists. */
export interface MatrixSelection {
  repo: string;
  state: TaskState;
}

/** The next start in queue order, shown below the Board's list. */
interface NextStart {
  repo: string;
  number: number | null;
  issue: string | null;
  title: string;
  url: string | null;
}

/** Complete data for the Board matrix view in the active repository scope. */
export interface BoardMatrixData {
  rows: BoardMatrixRow[];
  /** The tasks per state; shipped is null while the merged pull requests are not read. */
  totals: Record<TaskState, number> | (Record<Exclude<TaskState, 'shipped'>, number> & { shipped: null });
  stuckTotal: number;
  doneOlder: number;
  slots: { workers: number; max: number | string } | null;
  next: NextStart | null;
}

const refKey = (repo: string, number: number | null): string => `${repo}#${String(number)}`.toLowerCase();

/** A blocker of a ticket of `repo`: `#12` lies in that repository, `owner/repo#12` in another. */
export const blockerOf = (links: Links, repo: string, ref: string): { ref: string; url: string | null } => ({
  ref,
  url: links.blocker(repo, ref),
});

interface JobMeta {
  tokens: Usage | null;
  capTask: string | null;
  jobLabel: string;
  running: RunningJob | null;
}

interface PullMeta {
  capped: boolean;
  capTask: string | null;
  checks: string;
  mergeState: string;
  review: string | null;
}

const indexJobs = (overview: Watched): Map<string, JobMeta> => {
  const map = new Map<string, JobMeta>();
  for (const job of overview.inProgress) {
    const first = job.numbers[0];
    if (first === undefined) continue;
    const jobLabel = `${job.repo}${job.numbers.map((number) => ` #${String(number)}`).join('')}`;
    const task = `${job.repo}#${String(first)}`;
    map.set(refKey(job.repo, first), {
      tokens: job.metrics.tokens ?? null,
      capTask: task,
      jobLabel,
      running: job.status === 'running' ? { task, job: job.job } : null,
    });
  }
  return map;
};

const indexPulls = (overview: Watched): Map<string, PullMeta> =>
  new Map(
    overview.pullRequests.map((pull) => [
      refKey(pull.repo, pull.number),
      {
        capped: pull.capped,
        capTask: pull.capped ? itemOf(pull) : null,
        checks: pull.checks,
        mergeState: pull.mergeState,
        review: pull.review,
      },
    ]),
  );

const indexReady = (overview: Watched): Map<string, ReadyIssue> =>
  new Map(
    overview.ready.flatMap(({ repo, issues }) => issues.map((issue) => [refKey(repo, issue.number), issue] as const)),
  );

const emptyCells = (): Record<TaskState, MatrixTask[]> => ({
  queued: [],
  working: [],
  review: [],
  needs: [],
  shipped: [],
});

const emptyTotals = (): Record<TaskState, number> => ({
  queued: 0,
  working: 0,
  review: 0,
  needs: 0,
  shipped: 0,
});

const nextStartOf = (
  overview: Watched,
  queue: Queued,
  readyMap: Map<string, ReadyIssue>,
  { keep = () => true, builds = () => true, links }: Pick<MatrixOptions, 'keep' | 'builds' | 'links'>,
): NextStart | null => {
  const taken = new Set([
    ...overview.inProgress.flatMap(({ repo, numbers }) => numbers.map((n) => refKey(repo, n))),
    ...overview.pullRequests.map(({ repo, number }) => refKey(repo, number)),
  ]);
  const isNext = ({ held, repo, number, source }: Queued['starts'][number]): boolean =>
    held !== null &&
    keep(repo) &&
    (builds(repo) || !isTicket({ source })) &&
    !taken.has(refKey(repo, number)) &&
    (readyMap.get(refKey(repo, number))?.blockers ?? []).length === 0;
  const start = orderedStarts(queue).find(isNext);
  if (start === undefined) return null;
  const { repo, number, issue, title } = start;
  // An outside tracker's issue is not the repository's number.
  const url =
    issue !== null && isOutside(start) ? links.reference(issue, 'issue') : links.page(repo, number, startKind(start));
  return { repo, number, issue, title, url };
};

const EMPTY_CAP = { tokens: null, capTask: null, jobLabel: null, capped: false, running: null };

const capDetails = (
  task: FactoryTask,
  key: string,
  jobs: Map<string, JobMeta>,
  pulls: Map<string, PullMeta>,
): Pick<MatrixTask, 'tokens' | 'capTask' | 'jobLabel' | 'capped' | 'running'> => {
  const pull = task.state === 'review' || task.state === 'needs' ? pulls.get(key) : undefined;
  const job = task.state === 'working' || task.state === 'needs' ? jobs.get(key) : undefined;
  if (pull === undefined && job === undefined) return EMPTY_CAP;
  const base = job === undefined ? EMPTY_CAP : { ...job, capped: false };
  return pull === undefined ? base : { ...base, capped: pull.capped, capTask: pull.capTask ?? base.capTask };
};

// A task the ready read does not hold, or not ready.
const NO_READY = { unblocks: null, priority: null, size: null, risk: null, goal: null } as const;

const readyDetails = (
  task: FactoryTask,
  key: string,
  ready: Map<string, ReadyIssue>,
  links: Links,
): Pick<
  MatrixTask,
  | 'blockers'
  | 'unblocks'
  | 'blocking'
  | 'priority'
  | 'size'
  | 'labels'
  | 'assignees'
  | 'hold'
  | 'risk'
  | 'goal'
  | 'done'
> => {
  const issue = task.state === 'queued' ? ready.get(key) : undefined;
  if (issue === undefined) {
    return { ...NO_READY, blockers: [], blocking: [], labels: [], assignees: [], hold: null, done: [] };
  }
  return {
    blockers: (issue.blockers ?? []).map((ref) => blockerOf(links, task.repo, ref)),
    unblocks: issue.blocks,
    blocking: (issue.blocking ?? []).map((ref) => blockerOf(links, task.repo, ref)),
    priority: issue.priority,
    size: issue.size,
    labels: issue.labels ?? [],
    assignees: issue.assignees ?? [],
    hold: issue.hold,
    risk: issue.risk,
    goal: issue.goal,
    done: issue.done ?? [],
  };
};

// Each held start's place in the start order, 1 first, by repo#number; a held start without a number holds its place too.
const indexPositions = (queue: Queued): Map<string, number> =>
  new Map(
    orderedStarts(queue)
      .filter(({ held }) => held !== null)
      .flatMap(({ repo, number }, index) => (number === null ? [] : [[refKey(repo, number), index + 1] as const]))
      .toReversed(),
  );

// Each open run by the issues and pull requests it works on; an outside tracker's issue is no number of the repository.
const indexOpenRuns = (journal: Journal | null): Map<string, OpenRun> =>
  new Map(
    (journal?.runs ?? []).flatMap(
      ({ repo, tracker, issue, pr, template, step, steps, risk, chainOf, next, parentRunId }) =>
        repo === null
          ? []
          : [tracker === null ? issue : null, pr].flatMap((number) =>
              number === null
                ? []
                : [
                    [
                      refKey(repo, number),
                      {
                        template: template ?? null,
                        step: stepText({ step, steps }),
                        risk,
                        chainOf: chainOf ?? null,
                        next: next ?? [],
                        parentRunId: parentRunId ?? null,
                      },
                    ] as const,
                  ],
            ),
    ),
  );

interface Indexes {
  jobs: Map<string, JobMeta>;
  pulls: Map<string, PullMeta>;
  ready: Map<string, ReadyIssue>;
  positions: Map<string, number>;
  runs: Map<string, OpenRun>;
  links: Links;
}

const enrichTask = (task: FactoryTask, { jobs, pulls, ready, positions, runs, links }: Indexes): MatrixTask => {
  const key = refKey(task.repo, task.number);
  const pull = pulls.get(key);
  return {
    ...task,
    ...capDetails(task, key, jobs, pulls),
    ...readyDetails(task, key, ready, links),
    position: task.state === 'queued' ? (positions.get(key) ?? null) : null,
    pull: pull === undefined ? null : { checks: pull.checks, mergeState: pull.mergeState, review: pull.review },
    run: runs.get(key) ?? null,
  };
};

const compareTasks = (a: MatrixTask, b: MatrixTask): number =>
  (b.ageMs ?? -1) - (a.ageMs ?? -1) || (a.number ?? 0) - (b.number ?? 0);

// A row for each of `projects`, also without a task, and for each other project with one.
const groupByRepo = (projects: readonly string[], tasks: readonly MatrixTask[]): BoardMatrixRow[] => {
  const rows = new Map<string, BoardMatrixRow>();
  const rowOf = (repo: string): BoardMatrixRow => {
    const row = rows.get(repo.toLowerCase()) ?? { repo, shortRepo: shortRepoOf(repo), cells: emptyCells() };
    rows.set(repo.toLowerCase(), row);
    return row;
  };
  for (const repo of projects) rowOf(repo);
  for (const task of tasks) rowOf(task.repo).cells[task.state].push(task);
  // By name, so a row keeps its place whatever its numbers become.
  const sorted = [...rows.values()].toSorted(
    (a, b) => a.shortRepo.localeCompare(b.shortRepo) || a.repo.localeCompare(b.repo),
  );
  for (const row of sorted) {
    for (const state of TASK_STATES) row.cells[state].sort(compareTasks);
  }
  return sorted;
};

/** The Board's task of an issue or pull request, or undefined when the Board does not hold it. */
export const matrixTaskOf = (data: BoardMatrixData, repo: string, number: number): MatrixTask | undefined =>
  data.rows
    .flatMap((row) => TASK_STATES.flatMap((state) => row.cells[state]))
    .find((task) => task.number === number && task.repo.toLowerCase() === repo.toLowerCase());

/** Every repository reference present on the Board, for the repository scope filter. */
export const boardRefs = (overview: Watched, queue: Queued): string[] => {
  const sources: readonly { repo: string }[][] = [
    overview.inProgress,
    overview.pullRequests,
    overview.ready,
    overview.merged,
    queue.starts,
  ];
  return sources.flatMap((items) => items.map(({ repo }) => repo));
};

interface MatrixOptions {
  queue: Queued;
  tasks?: readonly Task[] | null;
  journal?: Journal | null;
  stuckMinutes: number | null;
  now: number;
  links: Links;
  keep?: (ref: string) => boolean;
  /** The watched projects, each a row. */
  projects?: readonly string[];
  /** Whether a project takes new work: without it, none of its tickets starts next. */
  builds?: (repo: string) => boolean;
}

/** Builds the Board repository-by-state matrix in scope at `now`, with every task appearing in exactly one cell. */
export const boardMatrix = (overview: Watched, options: MatrixOptions): BoardMatrixData => {
  const keep = options.keep ?? (() => true);
  const ready = indexReady(overview);
  const indexes: Indexes = {
    jobs: indexJobs(overview),
    pulls: indexPulls(overview),
    ready,
    positions: indexPositions(options.queue),
    runs: indexOpenRuns(options.journal ?? null),
    links: options.links,
  };
  const scoped = factoryTasks(overview, {
    queue: options.queue,
    tasks: options.tasks ?? null,
    journal: options.journal ?? null,
    stuckMinutes: options.stuckMinutes,
    now: options.now,
    links: options.links,
  })
    .filter(({ repo }) => keep(repo))
    .map((task) => enrichTask(task, indexes));
  const rows = groupByRepo((options.projects ?? []).filter(keep), scoped);
  const totals = emptyTotals();
  let stuckTotal = 0;
  for (const task of scoped) {
    totals[task.state] += 1;
    if (task.stuck) stuckTotal += 1;
  }
  const merged = overview.merged
    .filter(({ repo }) => keep(repo))
    .map(({ repo, number, title, url, mergedAt }) => ({ repo, number, title, url, mergedAt }));
  const doneOlder = recentDone(merged, options.now, merged.length).rest.length;
  const host = overview.limits.find(({ name }) => name === 'host');
  return {
    rows,
    totals,
    stuckTotal,
    doneOlder,
    slots: host === undefined ? null : { workers: host.workers, max: overview.health.maxWorkers },
    next: nextStartOf(overview, options.queue, ready, options),
  };
};

// The pull requests merged since `since` by the watcher's task records, newest first.
const mergedOf = (tasks: readonly Task[], since: string, links: Links): Watched['merged'] =>
  tasks
    .flatMap(({ repo, pr, title, outcome, end }) =>
      outcome === 'merged' && pr !== null && end !== null && Date.parse(end) >= Date.parse(since)
        ? [{ repo, number: pr, title: title ?? '', url: links.page(repo, pr, 'pullRequest') ?? '', mergedAt: end }]
        : [],
    )
    .toSorted((a, b) => b.mergedAt.localeCompare(a.mergedAt));

/**
 * The Board's matrix of an overview read from the files of this machine, which holds no merged pull requests: the task
 * records give theirs, and their total is not known yet.
 */
export const partialMatrix = (overview: Watched, options: MatrixOptions): BoardMatrixData => {
  const data = boardMatrix(
    { ...overview, merged: mergedOf(options.tasks ?? [], overview.since, options.links) },
    options,
  );
  return { ...data, totals: { ...data.totals, shipped: null } };
};
