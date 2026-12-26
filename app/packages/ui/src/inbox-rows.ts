import { type AttentionReads, type Finding, restartedAt } from '@cedarloom/core';
import { type AttentionLayout, GROUP_ORDER, type WarningGroup, type WarningRow } from './attention-groups.ts';
import { ownerOf } from './github-page.ts';

/** A group of the Inbox: the problems or a warning group's kind. */
export type InboxGroup = 'problems' | WarningGroup['kind'];

/** What the Inbox asks for, by kind. */
export const ASK_PICKS = ['questions', 'approvals', 'steps'] as const;

/** What the Inbox can show alone: what it asks for by kind, a group, the log's warnings or the dismissed items. */
export const INBOX_PICKS = [...ASK_PICKS, 'problems', ...GROUP_ORDER, 'logs', 'dismissed'] as const;
export type InboxPick = (typeof INBOX_PICKS)[number];

/** A row of the Inbox: its finding, its warning row (null for a problem), and the repository, number and time it names. */
export interface InboxRow {
  group: InboxGroup;
  item: Finding;
  row: WarningRow | null;
  /** The repository as owner/repo, or null for an item of no repository. */
  repo: string | null;
  number: number | null;
  /** When the item began, where its read gives a time. */
  time: string | null;
}

/** The rows of one repository, and the repositories of one owner with their count. */
interface RepoRows {
  repo: string;
  rows: InboxRow[];
}
export interface OwnerRows {
  owner: string;
  count: number;
  repos: RepoRows[];
}

/** Oldest first or newest first; rows without a time follow by number. */
export type InboxOrder = 'oldest' | 'newest';

const REF = /^([A-Za-z0-9][A-Za-z0-9-]*\/[A-Za-z0-9._-]+)(?: ?#(\d+))?(?: |$)/;

// The first reference among the row's and the finding's, as owner/repo and number.
const stepTarget = (step: unknown): string | undefined => {
  if (typeof step !== 'string') return undefined;
  const space = step.indexOf(' ');
  return space === -1 ? undefined : step.slice(space + 1);
};

// The checks of one repository hold it after their name, as cedarloom doctor and cedarloom health write their ids.
const checkRepo = (check: unknown): string | undefined =>
  typeof check === 'string' ? /^(?:ruleset|branch-red|release-pr):(.+)$/.exec(check)?.[1] : undefined;

const refOf = (row: WarningRow | null, { params }: Finding): { repo: string | null; number: number | null } => {
  const candidates = [
    row?.ref,
    params['task'],
    params['pull'],
    stepTarget(params['step']),
    params['at'],
    checkRepo(params['check']),
  ];
  for (const candidate of candidates) {
    const match = typeof candidate === 'string' ? REF.exec(candidate) : null;
    if (match?.[1] !== undefined) return { repo: match[1], number: match[2] === undefined ? null : Number(match[2]) };
  }
  return { repo: null, number: null };
};

const taskEndTime = (taskRef: unknown, tasks: AttentionReads['tasks']): string | null =>
  tasks?.find(({ repo, issue, pr }) => {
    const number = issue ?? pr;
    return (number === null ? repo : `${repo}#${String(number)}`) === taskRef;
  })?.end ?? null;

const jobStartTime = (jobId: unknown, overview: AttentionReads['overview']): string | null =>
  overview?.inProgress.find(({ job }) => job === jobId)?.started ?? null;

// When an item began waiting, by its code, where its read carries a time; issue and pull request reads carry no timestamp.
type TimeOf = (params: Finding['params'], reads: AttentionReads) => string | null;
const jobTime: TimeOf = (params, reads) => jobStartTime(params['job'], reads.overview);
const TIMES: Partial<Record<Finding['code'], TimeOf>> = {
  'attention.task-gave-up': (params, reads) => taskEndTime(params['task'], reads.tasks),
  'attention.job-capped': jobTime,
  'attention.job-set-aside': jobTime,
  'attention.health': ({ since }) => (typeof since === 'string' ? since : null),
  'attention.poll-stale': (_params, reads) => reads.overview?.health.polled ?? null,
  'attention.round-long': (_params, reads) => reads.overview?.health.began ?? null,
  'attention.watcher-restarted': (_params, reads) => (reads.runs === null ? null : restartedAt(reads.runs)),
};
const timeOf = ({ code, params }: Finding, reads: AttentionReads): string | null =>
  TIMES[code]?.(params, reads) ?? null;

/** Every problem and warning row of the layout as an Inbox row. */
export const inboxRows = ({ problems, groups }: AttentionLayout, reads: AttentionReads): InboxRow[] => [
  ...problems.map((item) => ({
    group: 'problems' as const,
    item,
    row: null,
    ...refOf(null, item),
    time: timeOf(item, reads),
  })),
  ...groups.flatMap(({ kind, rows }) =>
    rows.map((row) => ({ group: kind, item: row.item, row, ...refOf(row, row.item), time: timeOf(row.item, reads) })),
  ),
];

const compareOptional = (a: number | null, b: number | null, sign: number): number => {
  if (a !== null && b !== null) return sign * (a - b);
  if (a !== null) return -1;
  return b === null ? 0 : 1;
};

const parsedTime = (time: string | null): number | null => {
  if (time === null) return null;
  const parsed = Date.parse(time);
  return Number.isFinite(parsed) ? parsed : null;
};

/** Sorts Inbox rows by timestamp where available, then by issue or pull request number. */
export const byAge =
  (order: InboxOrder) =>
  (a: InboxRow, b: InboxRow): number => {
    const sign = order === 'oldest' ? 1 : -1;
    const byTime = compareOptional(parsedTime(a.time), parsedTime(b.time), sign);
    // A lower number was opened earlier in its repository; rows without a number follow numbered ones.
    return byTime !== 0 ? byTime : compareOptional(a.number, b.number, sign);
  };

/** The rows with a repository by owner, then repository, each in name order and its rows by age. */
export const byOwner = (rows: readonly InboxRow[], order: InboxOrder): OwnerRows[] => {
  const owners = new Map<string, Map<string, InboxRow[]>>();
  for (const row of rows) {
    if (row.repo === null) continue;
    const owner = ownerOf(row.repo);
    const repos = owners.get(owner) ?? new Map<string, InboxRow[]>();
    owners.set(owner, repos);
    repos.set(row.repo, [...(repos.get(row.repo) ?? []), row]);
  }
  return [...owners]
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(([owner, repos]) => {
      const sorted = [...repos]
        .toSorted(([a], [b]) => a.localeCompare(b))
        .map(([repo, kept]) => ({ repo, rows: kept.toSorted(byAge(order)) }));
      return { owner, count: sorted.reduce((sum, { rows: kept }) => sum + kept.length, 0), repos: sorted };
    });
};

/** Owner groups mapped to repository counts for collapsible repo navigation lists. */
export const ownerRepoGroups = (
  rows: readonly InboxRow[],
): { owner: string; count: number; repos: { repo: string; count: number }[] }[] =>
  byOwner(rows, 'oldest').map(({ owner, count, repos }) => ({
    owner,
    count,
    repos: repos.map(({ repo, rows: kept }) => ({ repo, count: kept.length })),
  }));
