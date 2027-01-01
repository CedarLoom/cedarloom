import { type Links, shortRepoOf } from './github-page.ts';
import type { components } from './openapi.d.ts';
import { isStuck, longestSilence, type Silence } from './silence.ts';
import { itemOf, jobKind, startKind } from './starts.tsx';
import { type Task, taskKey } from './task-measures.ts';
import { recentDone } from './work-board.ts';

type Watched = components['schemas']['WatcherOverview'];
type Queued = components['schemas']['StartQueue'];
type Journal = components['schemas']['RunList'];

/** Task states shared by the Home factory map and the project matrix, in display order. */
export const TASK_STATES = ['queued', 'working', 'review', 'needs', 'shipped'] as const;
export type TaskState = (typeof TASK_STATES)[number];

/** Filters offered on the Home factory map. */
export const FACTORY_FILTERS = ['all', 'working', 'needs', 'stuck'] as const;
export type FactoryFilter = (typeof FACTORY_FILTERS)[number];

/** One task in the factory map or project matrix, appearing in exactly one state. */
export interface FactoryTask {
  key: string;
  repo: string;
  shortRepo: string;
  code: string;
  number: number | null;
  ref: string;
  title: string;
  state: TaskState;
  stuck: boolean;
  silence: Silence;
  agent: string | null;
  ageMs: number | null;
  detail: string | null;
  url: string | null;
  taskId: string | null;
}

/** One repository in the factory map key, with its two-letter code and task count. */
export interface RepoKeyItem {
  repo: string;
  shortRepo: string;
  code: string;
  count: number;
}

/** Summary counts of the factory map's tasks in the active repository scope. */
export interface FactoryTotals {
  total: number;
  active: number;
  needs: number;
  stuck: number;
  shipped: number;
}

const MINUTE_MS = 60_000;

// Base two-letter code from a repository's short name: compound brand name, initials of hyphenated words, or first two letters.
const baseCodeOf = (shortRepo: string): string => {
  const clean = shortRepo.toLowerCase().replace(/[^a-z0-9_-]/g, '');
  if (clean === 'cedarloom') return 'cl';
  const parts = clean.split(/[-_]+/).filter((part) => part.length > 0);
  if (parts.length >= 2) return `${parts[0]?.[0] ?? 'r'}${parts[1]?.[0] ?? 'p'}`;
  const flat = parts[0] ?? 'rp';
  return flat.length >= 2 ? flat.slice(0, 2) : `${flat}r`.slice(0, 2);
};

/** Deterministic two-letter lowercase codes for `repos`, resolving collisions cleanly. */
const repoCodes = (repos: readonly string[]): Map<string, string> => {
  const used = new Set<string>();
  const codes = new Map<string, string>();
  for (const repo of new Set(repos)) {
    const shortRepo = shortRepoOf(repo);
    const candidate = baseCodeOf(shortRepo);
    if (!used.has(candidate)) {
      used.add(candidate);
      codes.set(repo, candidate);
      continue;
    }
    const letters = shortRepo.toLowerCase().replace(/[^a-z0-9]/g, '');
    const first = letters[0] ?? 'r';
    let picked = candidate;
    for (let index = 1; index < letters.length; index += 1) {
      const next = `${first}${letters[index] ?? ''}`;
      if (!used.has(next)) {
        picked = next;
        break;
      }
    }
    used.add(picked);
    codes.set(repo, picked);
  }
  return codes;
};

/** Compact task age as `45m` or `2h 15m`, matching the design. */
export const ageText = (ageMs: number | null): string | null => {
  if (ageMs === null) return null;
  const minutes = Math.max(0, Math.round(ageMs / MINUTE_MS));
  if (minutes < 60) return `${String(minutes)}m`;
  const hours = Math.floor(minutes / 60);
  return `${String(hours)}h ${String(minutes % 60)}m`;
};

export const refKey = (repo: string, number: number | null): string => `${repo}#${String(number)}`.toLowerCase();

const elapsed = (iso: string | null | undefined, now: number): number | null => {
  if (iso === null || iso === undefined) return null;
  const at = Date.parse(iso);
  return Number.isNaN(at) ? null : Math.max(0, now - at);
};

// Indexes tasks.jsonl records by repo#issue and repo#pr, keeping the newest record for each reference.
const indexTasks = (tasks: readonly Task[] | null): Map<string, Task> => {
  const map = new Map<string, Task>();
  if (tasks === null) return map;
  for (const task of tasks) {
    for (const number of [task.issue, task.pr]) {
      if (number === null) continue;
      const key = refKey(task.repo, number);
      const existing = map.get(key);
      if (existing === undefined || existing.start < task.start) map.set(key, task);
    }
  }
  return map;
};

// The kinds of a step that takes no worker (packages/watcher/src/run-show.mts).
const NO_WORKER: ReadonlySet<string | undefined> = new Set(['script', 'gate', 'end', 'parallel']);

// The issues and pull requests, by repo#number, whose open run has an agent at work; a run between steps, or one whose
// running steps take no worker, places none.
const indexRuns = (journal: Journal | null): Set<string> => {
  const working = new Set<string>();
  if (journal === null) return working;
  for (const { repo, issue, pr, step, steps } of journal.runs) {
    if (repo === null || step === null) continue;
    if (steps?.every(({ kind, status }) => status !== 'running' || NO_WORKER.has(kind)) === true) continue;
    for (const number of [issue, pr]) if (number !== null) working.add(refKey(repo, number));
  }
  return working;
};

const latestAgent = (task: Task | undefined): string | null => {
  if (task === undefined) return null;
  for (let index = task.jobs.length - 1; index >= 0; index -= 1) {
    const agent = task.jobs[index]?.agent ?? null;
    if (agent !== null) return agent;
  }
  return null;
};

interface Collector {
  links: Links;
  items: FactoryTask[];
  seen: Set<string>;
  codes: Map<string, string>;
  records: Map<string, Task>;
  runs: Set<string>;
  stuckMinutes: number | null;
  now: number;
}

// Working where an open run has an agent at work on the task, else its own state; a task waiting on the owner or
// merged keeps that, as an agent may still run.
const stateOf = (
  collector: Collector,
  { repo, number, state }: Pick<FactoryTask, 'repo' | 'number' | 'state'>,
): TaskState =>
  number !== null && state !== 'needs' && state !== 'shipped' && collector.runs.has(refKey(repo, number))
    ? 'working'
    : state;

const pushTask = (collector: Collector, item: Omit<FactoryTask, 'shortRepo' | 'code' | 'taskId'>): void => {
  if (item.number !== null) {
    const id = refKey(item.repo, item.number);
    if (collector.seen.has(id)) return;
    collector.seen.add(id);
  }
  const record = item.number === null ? undefined : collector.records.get(refKey(item.repo, item.number));
  const state = stateOf(collector, item);
  collector.items.push({
    ...item,
    state,
    shortRepo: shortRepoOf(item.repo),
    code: collector.codes.get(item.repo) ?? baseCodeOf(shortRepoOf(item.repo)),
    agent: item.agent ?? latestAgent(record),
    taskId: record === undefined ? null : taskKey(record),
  });
};

const collectNeedsAndReview = (overview: Watched, collector: Collector): void => {
  // Needs-owner / capped PRs claim the task before working so Waiting on you always surfaces.
  for (const pull of overview.pullRequests) {
    if (pull.needsOwner === null && !pull.capped) continue;
    const record = collector.records.get(refKey(pull.repo, pull.number));
    const ref = itemOf(pull);
    pushTask(collector, {
      key: `needs:${pull.url}`,
      repo: pull.repo,
      number: pull.number,
      ref,
      title: pull.title === '' ? ref : pull.title,
      state: 'needs',
      stuck: false,
      silence: null,
      agent: null,
      ageMs: elapsed(record?.start, collector.now),
      detail: pull.needsOwner ?? pull.watcher,
      url: pull.url,
    });
  }
};

// The title GitHub gives a job's issue or pull request, else the one its task's record holds.
const titleOf = (
  { records }: Collector,
  { repo, numbers, titles }: Watched['inProgress'][number],
  index: number,
): string | null => {
  const title = titles[index] ?? '';
  return title === '' ? (records.get(refKey(repo, numbers[index] ?? null))?.title ?? null) : title;
};

// The jobs on `number` of `repo`: a task can have more than one, as when two reviews run at the same time.
const jobsOn = ({ inProgress }: Watched, repo: string, number: number): Watched['inProgress'] =>
  inProgress.filter((job) => job.numbers.some((own) => refKey(job.repo, own) === refKey(repo, number)));

const collectWorking = (overview: Watched, collector: Collector): void => {
  for (const job of overview.inProgress) {
    const state: TaskState = job.status === 'needs-you' ? 'needs' : 'working';
    const ageMs = elapsed(job.started, collector.now);
    const outputOf = (jobs: Watched['inProgress']): Pick<FactoryTask, 'silence' | 'stuck'> => {
      const silence = state === 'working' ? longestSilence(overview, jobs, collector.now) : null;
      return { silence, stuck: isStuck(silence, collector.stuckMinutes) };
    };
    if (job.numbers.length === 0) {
      pushTask(collector, {
        key: `working:${job.job}`,
        repo: job.repo,
        number: null,
        ref: job.repo,
        title: job.kind,
        state,
        ...outputOf([job]),
        agent: null,
        ageMs,
        detail: null,
        url: collector.links.page(job.repo, null),
      });
      continue;
    }
    for (const [index, number] of job.numbers.entries()) {
      const ref = itemOf({ repo: job.repo, number });
      pushTask(collector, {
        key: `working:${job.job}:${ref}`,
        repo: job.repo,
        number,
        ref,
        title: titleOf(collector, job, index) ?? ref,
        state,
        ...outputOf(jobsOn(overview, job.repo, number)),
        agent: null,
        ageMs,
        detail: null,
        url: collector.links.page(job.repo, number, jobKind(job, index)),
      });
    }
  }
};

const collectOpenReviews = (overview: Watched, collector: Collector): void => {
  for (const pull of overview.pullRequests) {
    const record = collector.records.get(refKey(pull.repo, pull.number));
    const ref = itemOf(pull);
    pushTask(collector, {
      key: `review:${pull.url}`,
      repo: pull.repo,
      number: pull.number,
      ref,
      title: pull.title === '' ? ref : pull.title,
      state: 'review',
      stuck: false,
      silence: null,
      agent: null,
      ageMs: elapsed(record?.start, collector.now),
      detail: pull.watcher,
      url: pull.url,
    });
  }
};

const collectQueued = (overview: Watched, queue: Queued | null, collector: Collector): void => {
  if (queue !== null) {
    for (const start of queue.starts) {
      if (start.held === null) continue;
      const ref = itemOf(start);
      pushTask(collector, {
        key: `queued:${ref}:${start.source}`,
        repo: start.repo,
        number: start.number,
        ref,
        title: start.title === '' ? ref : start.title,
        state: 'queued',
        stuck: false,
        silence: null,
        agent: null,
        ageMs: null,
        detail: start.held,
        url: collector.links.page(start.repo, start.number, startKind(start)),
      });
    }
  }
  for (const group of overview.ready) {
    for (const issue of group.issues) {
      const ref = itemOf({ repo: group.repo, number: issue.number });
      pushTask(collector, {
        key: `queued:${ref}`,
        repo: group.repo,
        number: issue.number,
        ref,
        title: issue.title === '' ? ref : issue.title,
        state: 'queued',
        stuck: false,
        silence: null,
        agent: null,
        ageMs: null,
        detail: null,
        url: collector.links.page(group.repo, issue.number, 'issue'),
      });
    }
  }
};

const collectShipped = (overview: Watched, collector: Collector): void => {
  const { shown } = recentDone(
    overview.merged.map(({ repo, number, title, url, mergedAt }) => ({ repo, number, title, url, mergedAt })),
    collector.now,
    overview.merged.length,
  );
  for (const pull of shown) {
    const ref = itemOf(pull);
    pushTask(collector, {
      key: `shipped:${pull.url === '' ? ref : pull.url}`,
      repo: pull.repo,
      number: pull.number,
      ref,
      title: pull.title === '' ? ref : pull.title,
      state: 'shipped',
      stuck: false,
      silence: null,
      agent: null,
      ageMs: elapsed(pull.mergedAt, collector.now),
      detail: null,
      url: pull.url === '' ? null : pull.url,
    });
  }
};

/**
 * Every task of `overview` (and `queue` when provided) at `now`, in milliseconds, with each task appearing in
 * exactly one state, working where an open run in `journal` has an agent at work on it, and carrying its repository's
 * two-letter code, matched agent and task detail key.
 */
export const factoryTasks = (
  overview: Watched,
  options: {
    queue?: Queued | null;
    tasks?: readonly Task[] | null;
    journal?: Journal | null;
    stuckMinutes: number | null;
    now: number;
    links: Links;
  },
): FactoryTask[] => {
  const repos = [
    ...overview.inProgress.map(({ repo }) => repo),
    ...overview.pullRequests.map(({ repo }) => repo),
    ...overview.ready.map(({ repo }) => repo),
    ...overview.merged.map(({ repo }) => repo),
    ...(options.queue?.starts.map(({ repo }) => repo) ?? []),
  ];
  const collector: Collector = {
    links: options.links,
    items: [],
    seen: new Set(),
    codes: repoCodes(repos),
    records: indexTasks(options.tasks ?? null),
    runs: indexRuns(options.journal ?? null),
    stuckMinutes: options.stuckMinutes,
    now: options.now,
  };
  collectNeedsAndReview(overview, collector);
  collectWorking(overview, collector);
  collectOpenReviews(overview, collector);
  collectQueued(overview, options.queue ?? null, collector);
  collectShipped(overview, collector);
  return TASK_STATES.flatMap((state) => collector.items.filter((item) => item.state === state));
};

/** Whether `task` matches the chosen Home factory map filter. */
export const matchesFactoryFilter = (task: FactoryTask, filter: FactoryFilter): boolean => {
  if (filter === 'all') return true;
  if (filter === 'working') return task.state === 'working' || task.state === 'review';
  if (filter === 'stuck') return task.stuck;
  return task.state === filter;
};

/** Repositories present in `tasks`, sorted by task count descending then name. */
export const factoryRepoKeys = (tasks: readonly FactoryTask[]): RepoKeyItem[] => {
  const counts = new Map<string, RepoKeyItem>();
  for (const task of tasks) {
    const existing = counts.get(task.repo);
    if (existing !== undefined) existing.count += 1;
    else counts.set(task.repo, { repo: task.repo, shortRepo: task.shortRepo, code: task.code, count: 1 });
  }
  return [...counts.values()].toSorted((a, b) => b.count - a.count || a.repo.localeCompare(b.repo));
};

/** Summary totals for `tasks`, narrowed to `pin` when a repository is pinned. */
export const factoryTotals = (tasks: readonly FactoryTask[], pin: string | null): FactoryTotals => {
  const scoped = pin === null ? tasks : tasks.filter(({ repo }) => repo === pin);
  let active = 0;
  let needs = 0;
  let stuck = 0;
  let shipped = 0;
  for (const task of scoped) {
    if (task.state === 'working' || task.state === 'review') active += 1;
    if (task.state === 'needs') needs += 1;
    if (task.stuck) stuck += 1;
    if (task.state === 'shipped') shipped += 1;
  }
  return { total: scoped.length, active, needs, stuck, shipped };
};
