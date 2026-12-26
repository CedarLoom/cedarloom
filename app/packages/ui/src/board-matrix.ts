import { type FactoryTask, factoryTasks, TASK_STATES, type TaskState } from './factory-map.ts';
import { GITHUB, pageOf } from './github-page.ts';
import type { components } from './openapi.d.ts';
import { isOutside, itemOf } from './starts.tsx';
import type { Task } from './task-measures.ts';
import { recentDone, type Usage } from './work-board.ts';

type Watched = components['schemas']['WatcherOverview'];
type Queued = components['schemas']['StartQueue'];
type Journal = components['schemas']['RunList'];
type ReadyIssue = Watched['ready'][number]['issues'][number];

/** Filters offered above the Board repository-by-state matrix. */
export const MATRIX_FILTERS = ['all', 'needs', 'stuck'] as const;
export type MatrixFilter = (typeof MATRIX_FILTERS)[number];

/** A run of the watcher's journal: its flow and the step an agent works on, null between steps. */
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
  blockers: { ref: string; url: string }[];
  unblocks: number | null;
  blocking: { ref: string; url: string }[];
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
  code: string;
  total: number;
  cells: Record<TaskState, MatrixTask[]>;
}

/** The currently selected repository-and-state cell driving the side panel. */
export interface MatrixSelection {
  repo: string;
  state: TaskState;
}

/** The next start in queue order, shown in the Board slots bar. */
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
  needsTotal: number;
  stuckTotal: number;
  doneOlder: number;
  slots: { workers: number; max: number | string } | null;
  next: NextStart | null;
}

// State order when choosing the initial side-panel selection: Waiting on you first, then active work.
const PICK_ORDER: readonly TaskState[] = ['needs', 'working', 'review', 'queued', 'shipped'];

const refKey = (repo: string, number: number | null): string => `${repo}#${String(number)}`.toLowerCase();

// A blocker `#12` lies in the blocked issue's repository, `owner/repo#12` in another.
const blockerOf = (repo: string, ref: string): { ref: string; url: string } => {
  const [named = '', number = ''] = ref.split('#');
  return { ref, url: `${GITHUB}/${named === '' ? repo : named}/issues/${number}` };
};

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
  keep: (ref: string) => boolean,
): NextStart | null => {
  const taken = new Set([
    ...overview.inProgress.flatMap(({ repo, numbers }) => numbers.map((n) => refKey(repo, n))),
    ...overview.pullRequests.map(({ repo, number }) => refKey(repo, number)),
  ]);
  for (const start of queue.starts) {
    if (start.held === null || !keep(start.repo)) continue;
    const key = refKey(start.repo, start.number);
    const issue = readyMap.get(key);
    const blocked = issue !== undefined && issue.blockers !== null && issue.blockers.length > 0;
    if (taken.has(key) || blocked) continue;
    // An outside tracker's issue has no GitHub page.
    return {
      repo: start.repo,
      number: start.number,
      issue: start.issue,
      title: start.title,
      url: isOutside(start) ? null : pageOf(start.repo, start.number),
    };
  }
  return null;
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
    blockers: (issue.blockers ?? []).map((ref) => blockerOf(task.repo, ref)),
    unblocks: issue.blocks,
    blocking: (issue.blocking ?? []).map((ref) => blockerOf(task.repo, ref)),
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
    queue.starts
      .filter(({ held }) => held !== null)
      .flatMap(({ repo, number }, index) => (number === null ? [] : [[refKey(repo, number), index + 1] as const]))
      .toReversed(),
  );

// Each open run by the issues and pull requests it works on; an outside tracker's issue is no number of the repository.
const indexOpenRuns = (journal: Journal | null): Map<string, OpenRun> =>
  new Map(
    (journal?.runs ?? []).flatMap(({ repo, tracker, issue, pr, template, step, risk, chainOf, next, parentRunId }) =>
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
                      step,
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
}

const enrichTask = (task: FactoryTask, { jobs, pulls, ready, positions, runs }: Indexes): MatrixTask => {
  const key = refKey(task.repo, task.number);
  const pull = pulls.get(key);
  return {
    ...task,
    ...capDetails(task, key, jobs, pulls),
    ...readyDetails(task, key, ready),
    position: task.state === 'queued' ? (positions.get(key) ?? null) : null,
    pull: pull === undefined ? null : { checks: pull.checks, mergeState: pull.mergeState, review: pull.review },
    run: runs.get(key) ?? null,
  };
};

const compareTasks = (a: MatrixTask, b: MatrixTask): number =>
  (b.ageMs ?? -1) - (a.ageMs ?? -1) || (a.number ?? 0) - (b.number ?? 0);

const groupByRepo = (tasks: readonly MatrixTask[]): BoardMatrixRow[] => {
  const rows = new Map<string, BoardMatrixRow>();
  for (const task of tasks) {
    const key = task.repo.toLowerCase();
    let row = rows.get(key);
    if (row === undefined) {
      row = { repo: task.repo, shortRepo: task.shortRepo, code: task.code, total: 0, cells: emptyCells() };
      rows.set(key, row);
    }
    row.cells[task.state].push(task);
    row.total += 1;
  }
  // By the open tasks, so a row keeps its place when the merged ones arrive.
  const open = ({ total, cells }: BoardMatrixRow): number => total - cells.shipped.length;
  const sorted = [...rows.values()].toSorted((a, b) => open(b) - open(a) || a.repo.localeCompare(b.repo));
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

/** Whether `task` matches the chosen Board matrix filter. */
export const matchesMatrixFilter = (task: MatrixTask, filter: MatrixFilter): boolean => {
  if (filter === 'all') return true;
  if (filter === 'stuck') return task.stuck;
  return task.state === 'needs';
};

/** The initial cell selected for the Board side panel: first Waiting on you cell, else first non-empty cell. */
export const defaultMatrixSelection = (rows: readonly BoardMatrixRow[]): MatrixSelection | null => {
  if (rows.length === 0) return null;
  for (const state of PICK_ORDER) {
    const found = rows.find((row) => row.cells[state].length > 0);
    if (found !== undefined) return { repo: found.repo, state };
  }
  const first = rows[0];
  return first === undefined ? null : { repo: first.repo, state: 'queued' };
};

/** Every repository reference present on the Board and in the owner's steps, for the repository scope filter. */
export const boardRefs = (
  overview: Watched,
  queue: Queued,
  steps: components['schemas']['OwnerSteps']['steps'],
): string[] => {
  const sources: readonly { repo: string }[][] = [
    overview.inProgress,
    overview.pullRequests,
    overview.ready,
    overview.merged,
    queue.starts,
  ];
  return [
    ...sources.flatMap((items) => items.map(({ repo }) => repo)),
    ...steps.flatMap(({ target }) => (target === '' ? [] : [target])),
  ];
};

interface MatrixOptions {
  queue: Queued;
  tasks?: readonly Task[] | null;
  journal?: Journal | null;
  now: number;
  keep?: (ref: string) => boolean;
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
  };
  const scoped = factoryTasks(overview, {
    queue: options.queue,
    tasks: options.tasks ?? null,
    journal: options.journal ?? null,
    now: options.now,
  })
    .filter(({ repo }) => keep(repo))
    .map((task) => enrichTask(task, indexes));
  const rows = groupByRepo(scoped);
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
    needsTotal: totals.needs,
    stuckTotal,
    doneOlder,
    slots: host === undefined ? null : { workers: host.workers, max: overview.health.maxWorkers },
    next: nextStartOf(overview, options.queue, ready, keep),
  };
};

// The pull requests merged since `since` by the watcher's task records, newest first.
const mergedOf = (tasks: readonly Task[], since: string): Watched['merged'] =>
  tasks
    .flatMap(({ repo, pr, title, outcome, end }) =>
      outcome === 'merged' && pr !== null && end !== null && Date.parse(end) >= Date.parse(since)
        ? [{ repo, number: pr, title: title ?? '', url: pageOf(repo, pr), mergedAt: end }]
        : [],
    )
    .toSorted((a, b) => b.mergedAt.localeCompare(a.mergedAt));

/**
 * The Board's matrix of an overview read from the files of this machine, which holds no merged pull requests: the task
 * records give theirs, and their total is not known yet.
 */
export const partialMatrix = (overview: Watched, options: MatrixOptions): BoardMatrixData => {
  const data = boardMatrix({ ...overview, merged: mergedOf(options.tasks ?? [], overview.since) }, options);
  return { ...data, totals: { ...data.totals, shipped: null } };
};
