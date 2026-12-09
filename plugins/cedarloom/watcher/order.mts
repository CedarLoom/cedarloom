// The one start order of a poll (docs/watcher.md#start-order), without I/O: the starts a poll found in all watched repositories go
// by work class, then the owner's local queue (queue.mts), then repository priority, then issue priority, then age. Tiers, never a
// weighted score: the config and the queue alone tell the order.

// The work classes, the first to start first: a red default branch's fix, a security alert's fix, a follow-up on an open pull request,
// a coordinator's ready issue, a scheduled run.
export const WORK = ['red', 'alert', 'follow-up', 'ready', 'scheduled'] as const;
export type Work = (typeof WORK)[number];
// A repository's priority in the machine config's watch, the highest first.
export const PRIORITY = ['high', 'normal', 'low'] as const;
export type Priority = (typeof PRIORITY)[number];

// queued: a ready issue's position in the owner's queue, before every issue not queued; tier: a ready issue's place by its labels and
// files (ready.mts tier), 0 for other work; age: when its pull request or issue was opened (ISO), empty where there is none, which
// keeps the order the poll found them in.
export type Start = { work: Work; queued?: number; priority: Priority; tier: number; age: string };
const queued = (s: Start) => s.queued ?? Number.MAX_SAFE_INTEGER;
export const order = <S extends Start>(starts: S[]): S[] => [...starts].sort((a, b) => WORK.indexOf(a.work) - WORK.indexOf(b.work) || queued(a) - queued(b)
  || PRIORITY.indexOf(a.priority) - PRIORITY.indexOf(b.priority) || a.tier - b.tier || (a.age < b.age ? -1 : a.age > b.age ? 1 : 0));

// Runs each start in the one order, and ready() once, after the last ready issue and before any later class: the ready issues collect
// their slots one by one, and their coordinators start together before a scheduled run takes a slot. run gives why a start is held, or
// nothing when it started. Returns the order with each start's hold, null for one that started.
export function startInOrder<S extends Start>(starts: S[], run: (start: S) => string | null, ready: () => void): { start: S; held: string | null }[] {
  let done = false;
  const ran: { start: S; held: string | null }[] = [];
  for (const s of order(starts)) {
    if (!done && WORK.indexOf(s.work) > WORK.indexOf('ready')) { ready(); done = true; }
    ran.push({ start: s, held: run(s) });
  }
  if (!done) ready();
  return ran;
}

// A repository entry of the machine config's watch, alone (watch.repos) or under its owner (watch.owners.<login>.repos).
type Entry = { path?: string; priority?: Priority; enabled?: boolean };
export type Watch = { owners: Record<string, { priority?: Priority; enabled?: boolean; repos?: Record<string, Entry> }>; repos: Record<string, Entry> };

// The value of name in record, its key compared without case, as GitHub compares names.
const named = <T,>(record: Record<string, T> | undefined, name: string): T | undefined => Object.entries(record ?? {}).find(([k]) => k.toLowerCase() === name.toLowerCase())?.[1];

// repo's priority: its own entry's, under its owner or alone, else its owner's, else normal; committed, the priority its committed
// cedarloom.json sets, only lowers it.
export function priorityOf(watch: Watch, repo: string, committed?: Priority | null): Priority {
  const owner = named(watch.owners, repo.split('/')[0] ?? '');
  const own = named(owner?.repos, repo)?.priority ?? named(watch.repos, repo)?.priority ?? owner?.priority ?? 'normal';
  return committed && PRIORITY.indexOf(committed) > PRIORITY.indexOf(own) ? committed : own;
}
// Whether the watcher touches repo: its own entry's enabled, under its owner or alone, else its owner's, else true.
export function enabledOf(watch: Watch, repo: string): boolean {
  const owner = named(watch.owners, repo.split('/')[0] ?? '');
  return named(owner?.repos, repo)?.enabled ?? named(watch.repos, repo)?.enabled ?? owner?.enabled ?? true;
}
