// The one start order of a poll (docs/watcher.md#start-order), without I/O: the starts a poll found in all watched repositories go
// by work class, then repository priority, then issue priority, then age. Tiers, never a weighted score: the config alone tells the order.

// The work classes, the first to start first: a red default branch's fix, a security alert's fix, a follow-up on an open pull request,
// a coordinator's ready issue, a scheduled run.
export const WORK = ['red', 'alert', 'follow-up', 'ready', 'scheduled'] as const;
export type Work = (typeof WORK)[number];
// A repository's priority in the machine config's watch, the highest first.
export const PRIORITY = ['high', 'normal', 'low'] as const;
export type Priority = (typeof PRIORITY)[number];

// tier: a ready issue's place by its labels and files (ready.mts tier), 0 for other work; age: when its pull request or issue was opened
// (ISO), empty where there is none, which keeps the order the poll found them in.
export type Start = { work: Work; priority: Priority; tier: number; age: string };
export const order = <S extends Start>(starts: S[]): S[] => [...starts].sort((a, b) => WORK.indexOf(a.work) - WORK.indexOf(b.work)
  || PRIORITY.indexOf(a.priority) - PRIORITY.indexOf(b.priority) || a.tier - b.tier || (a.age < b.age ? -1 : a.age > b.age ? 1 : 0));

// A repository entry of the machine config's watch, alone (watch.repos) or under its owner (watch.owners.<login>.repos).
type Entry = { path?: string; priority?: Priority };
export type Watch = { owners: Record<string, { priority?: Priority; repos?: Record<string, Entry> }>; repos: Record<string, Entry> };

// The value of name in record, its key compared without case, as GitHub compares names.
const named = <T,>(record: Record<string, T> | undefined, name: string): T | undefined => Object.entries(record ?? {}).find(([k]) => k.toLowerCase() === name.toLowerCase())?.[1];

// repo's priority: its own entry's, under its owner or alone, else its owner's, else normal.
export function priorityOf(watch: Watch, repo: string): Priority {
  const owner = named(watch.owners, repo.split('/')[0] ?? '');
  return named(owner?.repos, repo)?.priority ?? named(watch.repos, repo)?.priority ?? owner?.priority ?? 'normal';
}
