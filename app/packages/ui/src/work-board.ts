import type { components } from './openapi.d.ts';

type Watched = components['schemas']['WatcherOverview'];
type Queued = components['schemas']['StartQueue'];
type Steps = components['schemas']['OwnerSteps'];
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

/** A worker, coordinator or scheduled run, with each of its issues or pull requests. */
export interface ProgressCard {
  key: string;
  repo: string;
  kind: string;
  status: string;
  started: string;
  items: Linked[];
}

/** An open pull request with its checks, merge state, follow-ups (null when not counted) and why it waits on the owner. */
export interface ReviewCard extends Linked {
  checks: string;
  mergeState: string;
  followUps: number | null;
  needsOwner: string | null;
}

/** A pull request merged in the overview's period. */
export interface DoneCard extends Linked {
  mergedAt: string;
}

/**
 * The board's columns, the owner's open steps, the host's workers (null before a poll) against its configured cap, a number or
 * auto, and the next start.
 */
export interface WorkBoard {
  ready: ReadyCard[];
  blocked: BlockedCard[];
  progress: ProgressCard[];
  review: ReviewCard[];
  done: DoneCard[];
  steps: number;
  slots: { workers: number; max: number | string } | null;
  next: ReadyCard | null;
}

const GITHUB = 'https://github.com';

// GitHub names ignore case, so the command may spell one repository two ways.
const keyOf = (repo: string, number: number | null): string => `${repo}#${String(number)}`.toLowerCase();

// An issue's page; GitHub forwards an issue address to the pull request of that number.
const pageOf = (repo: string, number: number | null): string =>
  number === null ? `${GITHUB}/${repo}` : `${GITHUB}/${repo}/issues/${String(number)}`;

// A blocker `#12` lies in the blocked issue's repository, `owner/repo#12` in another.
const blockerOf = (repo: string, ref: string): { ref: string; url: string } => {
  const [named = '', number = ''] = ref.split('#');
  return { ref, url: `${GITHUB}/${named === '' ? repo : named}/issues/${number}` };
};

/** Ready: the start order without the starts that started or that a job works on or an open issue blocks, which follow it as blocked cards. */
const readyColumn = (overview: Watched, queue: Queued, working: Set<string>) => {
  const issues = new Map<string, { repo: string; issue: ReadyIssue }>(
    overview.ready.flatMap(({ repo, issues: read }) =>
      read.map((issue) => [keyOf(repo, issue.number), { repo, issue }] as const),
    ),
  );
  const blockedIssues = [...issues.entries()].filter(
    ([key, { issue }]) => !working.has(key) && issue.blockers !== null && issue.blockers.length > 0,
  );
  const blockedKeys = new Set(blockedIssues.map(([key]) => key));
  const ready = queue.starts
    .filter(
      ({ repo, number, held }) =>
        held !== null && !working.has(keyOf(repo, number)) && !blockedKeys.has(keyOf(repo, number)),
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

/** The cards of the overview, the start order and the owner's steps, from the views' own answers. */
export const workBoard = (overview: Watched, queue: Queued, todo: Steps): WorkBoard => {
  const working = new Set(overview.inProgress.flatMap(({ repo, numbers }) => numbers.map((n) => keyOf(repo, n))));
  const { ready, blocked } = readyColumn(overview, queue, working);
  const host = overview.limits.find(({ name }) => name === 'host');
  return {
    ready,
    blocked,
    progress: overview.inProgress.map(({ job, repo, kind, status, started, numbers, titles }) => ({
      key: job,
      repo,
      kind,
      status,
      started,
      items: numbers.map((number, index) => ({ repo, number, title: titles[index] ?? '', url: pageOf(repo, number) })),
    })),
    review: overview.pullRequests.map(({ repo, number, title, url, checks, mergeState, followUps, needsOwner }) => ({
      repo,
      number,
      title,
      url,
      checks,
      mergeState,
      followUps,
      needsOwner,
    })),
    done: overview.merged.map(({ repo, number, title, url, mergedAt }) => ({ repo, number, title, url, mergedAt })),
    steps: todo.steps.length,
    slots: host === undefined ? null : { workers: host.workers, max: overview.health.maxWorkers },
    next: ready[0] ?? null,
  };
};

/** The hue, 0 to 359, that marks a repository: an FNV-1a hash of its name in lower case, the same on every load. */
export const repoHue = (repo: string): number => {
  let hash = 0x81_1c_9d_c5;
  for (const unit of new TextEncoder().encode(repo.toLowerCase())) hash = Math.imul(hash ^ unit, 0x01_00_01_93) >>> 0;
  return hash % 360;
};
