import { nameHash } from './name-hash.ts';
import type { components } from './openapi.d.ts';
import { GITHUB, pageOf } from './github-page.ts';

type Watched = components['schemas']['WatcherOverview'];
type Queued = components['schemas']['StartQueue'];
type ReadyIssue = Watched['ready'][number]['issues'][number];

/** An issue, a pull request or a repository on GitHub, with its page. */
export interface Linked {
  repo: string;
  number: number | null;
  title: string;
  url: string;
}

/** A start of the start order: its position among the ready cards, its cl:p label, size and how many open issues it blocks. */
export interface ReadyCard extends Linked {
  position: number;
  rank: string | null;
  size: string | null;
  unblocks: number | null;
}

/** A ready issue that an open issue blocks, with each blocker as the command names it and its page. */
export interface BlockedCard extends Linked {
  rank: string | null;
  size: string | null;
  blockers: { ref: string; url: string }[];
}

/** A job's tokens so far and its tokens cap, each null where unread or, for the cap, lifted. */
export interface Usage {
  used: number | null;
  cap: number | null;
}

/**
 * A worker, coordinator or scheduled run, with each of its issues or pull requests, its tokens against its cap (null when
 * the command prints none) and the task a new cap names, its first issue or pull request (null without one).
 */
export interface ProgressCard {
  key: string;
  repo: string;
  kind: string;
  status: string;
  started: string;
  items: Linked[];
  tokens: Usage | null;
  task: string | null;
}

/**
 * An open pull request with its checks, merge state, follow-ups (null when not counted), why it waits on the owner and
 * whether a usage cap stopped its last job.
 */
export interface ReviewCard extends Linked {
  checks: string;
  mergeState: string;
  followUps: number | null;
  needsOwner: string | null;
  capped: boolean;
}

/** A pull request merged in the overview's period. */
export interface DoneCard extends Linked {
  mergedAt: string;
}

/**
 * The board's columns, the host's workers (null before a poll) against its configured cap, a number or auto, and the next
 * start.
 */
export interface WorkBoard {
  ready: ReadyCard[];
  blocked: BlockedCard[];
  progress: ProgressCard[];
  review: ReviewCard[];
  done: DoneCard[];
  doneRest: DoneCard[];
  slots: { workers: number; max: number | string } | null;
  next: ReadyCard | null;
}

// How far back Done shows merged pull requests, in milliseconds: the last 24 hours.
const DONE_WINDOW_MS = 86_400_000;

// The most cards Done shows before linking to the rest in Tasks.
const DONE_LIMIT = 10;

// GitHub names ignore case, so the command may spell one repository two ways.
const keyOf = (repo: string, number: number | null): string => `${repo}#${String(number)}`.toLowerCase();

// A blocker `#12` lies in the blocked issue's repository, `owner/repo#12` in another.
const blockerOf = (repo: string, ref: string): { ref: string; url: string } => {
  const [named = '', number = ''] = ref.split('#');
  return { ref, url: `${GITHUB}/${named === '' ? repo : named}/issues/${number}` };
};

/** The merged pull requests of the last 24 hours, at most `limit`, and the rest (older or past the limit). */
export const recentDone = (
  merged: readonly DoneCard[],
  now: number,
  limit = DONE_LIMIT,
): { shown: DoneCard[]; rest: DoneCard[] } => {
  const recent: DoneCard[] = [];
  const older: DoneCard[] = [];
  for (const card of merged) {
    const at = Date.parse(card.mergedAt);
    if (!Number.isNaN(at) && now - at <= DONE_WINDOW_MS) recent.push(card);
    else older.push(card);
  }
  return { shown: recent.slice(0, limit), rest: [...recent.slice(limit), ...older] };
};

/** Ready: the start order without started tasks, open pull requests, or tasks a job works on or an open issue blocks. */
const readyColumn = (overview: Watched, queue: Queued, taken: Set<string>) => {
  const issues = new Map<string, { repo: string; issue: ReadyIssue }>(
    overview.ready.flatMap(({ repo, issues: read }) =>
      read.map((issue) => [keyOf(repo, issue.number), { repo, issue }] as const),
    ),
  );
  const blockedIssues = [...issues.entries()].filter(
    ([key, { issue }]) => !taken.has(key) && issue.blockers !== null && issue.blockers.length > 0,
  );
  const blockedKeys = new Set(blockedIssues.map(([key]) => key));
  const ready = queue.starts
    .filter(
      ({ repo, number, held }) =>
        held !== null && !taken.has(keyOf(repo, number)) && !blockedKeys.has(keyOf(repo, number)),
    )
    .map(({ repo, number, title }, index): ReadyCard => {
      const issue = issues.get(keyOf(repo, number))?.issue;
      return {
        repo,
        number,
        title,
        url: pageOf(repo, number),
        position: index + 1,
        rank: issue?.priority ?? null,
        size: issue?.size ?? null,
        unblocks: issue?.blocks ?? null,
      };
    });
  const blocked = blockedIssues.map(
    ([
      ,
      {
        repo,
        issue: { number, title, priority, size, blockers },
      },
    ]): BlockedCard => ({
      repo,
      number,
      title,
      url: pageOf(repo, number),
      rank: priority,
      size,
      blockers: (blockers ?? []).map((ref) => blockerOf(repo, ref)),
    }),
  );
  return { ready, blocked };
};

/** The cards of the overview and the start order at `now`, in milliseconds, from the views' own answers. */
export const workBoard = (overview: Watched, queue: Queued, now: number): WorkBoard => {
  const taken = new Set([
    ...overview.inProgress.flatMap(({ repo, numbers }) => numbers.map((n) => keyOf(repo, n))),
    ...overview.pullRequests.map(({ repo, number }) => keyOf(repo, number)),
  ]);
  const { ready, blocked } = readyColumn(overview, queue, taken);
  const { shown: done, rest: doneRest } = recentDone(
    overview.merged.map(({ repo, number, title, url, mergedAt }) => ({ repo, number, title, url, mergedAt })),
    now,
  );
  const host = overview.limits.find(({ name }) => name === 'host');
  return {
    ready,
    blocked,
    progress: overview.inProgress.map(({ job, repo, kind, status, started, numbers, titles, metrics }) => ({
      key: job,
      repo,
      kind,
      status,
      started,
      items: numbers.map((number, index) => ({ repo, number, title: titles[index] ?? '', url: pageOf(repo, number) })),
      tokens: metrics?.tokens ?? null,
      task: numbers[0] === undefined ? null : `${repo}#${String(numbers[0])}`,
    })),
    review: overview.pullRequests.map(
      ({ repo, number, title, url, checks, mergeState, followUps, needsOwner, capped }) => ({
        repo,
        number,
        title,
        url,
        checks,
        mergeState,
        followUps,
        needsOwner,
        capped,
      }),
    ),
    done,
    doneRest,
    slots: host === undefined ? null : { workers: host.workers, max: overview.health.maxWorkers },
    next: ready[0] ?? null,
  };
};

/** The cards in scope at `now`; a ready card keeps its position, and Done keeps up to 10 recent cards of the scope. */
export const scopedBoard = (board: WorkBoard, keep: (ref: string) => boolean, now: number): WorkBoard => {
  const { shown: done, rest: doneRest } = recentDone(
    [...board.done, ...board.doneRest].filter(({ repo }) => keep(repo)),
    now,
  );
  return {
    ...board,
    ready: board.ready.filter(({ repo }) => keep(repo)),
    blocked: board.blocked.filter(({ repo }) => keep(repo)),
    progress: board.progress.filter(({ repo }) => keep(repo)),
    review: board.review.filter(({ repo }) => keep(repo)),
    done,
    doneRest,
  };
};

/** The hue, 0 to 359, that marks a repository, by its name. */
export const repoHue = (repo: string): number => nameHash(repo) % 360;
