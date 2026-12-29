// The one start order of a poll (docs/watcher/start-order.md#start-order), without I/O: the starts a poll found in all watched repositories go
// by work class; ready issues: the owner's local queue's first entry (queue.mts), then the queue's and the ready label's take turns, the
// label's first in a repository with nothing in hand; then repository priority, then issue priority, then age. Tiers, never a weighted
// score: the config, the queue, the last ready start and what each repository has in hand alone tell the order. Each start then needs room under the limits of the host, its owner and its repository, a ready issue's also under those
// of its areas (docs/watcher/start-order.md#limits-per-scope).

// The work classes, the first to start first: a red default branch's fix, a security alert's fix, a follow-up on an open pull request,
// an agent step of a flow run that runs, a ready issue's flow run, a scheduled run.
const WORK = ['red', 'alert', 'follow-up', 'flow', 'ready', 'scheduled'] as const;
type Work = (typeof WORK)[number];
// A repository's priority in the user config's watch, the highest first.
export const PRIORITY = ['high', 'normal', 'low'] as const;
export type Priority = (typeof PRIORITY)[number];
// What the watcher does in a repository: nothing, not even poll it; show it but start and merge nothing; only care for what exists (its
// open pull requests, its red default branch, its security alerts); everything.
export const MODES = ['off', 'watch', 'fix', 'build'] as const;
export type Mode = (typeof MODES)[number];
// Whose work the watcher takes in a repository: everyone's, its own login's alone, or that and the work of nobody in particular: the
// repository's own, as the fix of a red default branch, and the ready issues assigned to nobody.
export const WHOSE_WORK = ['all', 'mine', 'mine-and-shared'] as const;
export type WhoseWork = (typeof WHOSE_WORK)[number];
// The severities of a security alert, the mildest first.
export const SEVERITIES = ['low', 'medium', 'high', 'critical'] as const;

// queued: a ready issue's position in the owner's queue; head: it starts the queue's first entry (that issue or one of its blockers);
// tier: a ready issue's place by its priority label (ready.mts tier), 0 for other work; age: when its pull request or issue was opened
// (ISO), empty where there is none, which keeps the order the poll found them in.
export type Start = { work: Work; queued?: number; head?: true; priority: Priority; tier: number; age: string };
// Where a ready issue comes from: the owner's queue or the ready label.
export type Source = 'queue' | 'label';
export const sourceOf = (s: Pick<Start, 'queued'>): Source => (s.queued === undefined ? 'label' : 'queue');
const other = (s: Source): Source => (s === 'queue' ? 'label' : 'queue');
const queued = (s: Start) => s.queued ?? Number.MAX_SAFE_INTEGER;
export const order = <S extends Start>(starts: S[]): S[] => [...starts].sort((a, b) => WORK.indexOf(a.work) - WORK.indexOf(b.work) || queued(a) - queued(b)
  || PRIORITY.indexOf(a.priority) - PRIORITY.indexOf(b.priority) || a.tier - b.tier || (a.age < b.age ? -1 : a.age > b.age ? 1 : 0));

// Runs each start in the one order. run gives why a start is held, or nothing when it started. Returns the starts as they ran, each with
// its hold, null for one that started. The ready issues run at their class's place: the queue's first entry first (head), then the
// queued and the labelled ones take turns, each source in its own order, beginning with first, the source that did not start the last
// ready worker; after a head start, the label. A source keeps its turn until one of its starts starts, so a held one passes it to the
// next of the same source, and neither source waits for the other's whole list. Of the labelled ones, those of a repository with nothing
// in hand (inHand) go first, so one busy repository, whatever its priority, does not keep the others waiting.
export function startInOrder<S extends Start>(starts: S[], run: (start: S) => string | null, first: Source = 'queue', inHand: (start: S) => boolean = () => false): { start: S; held: string | null }[] {
  const ran: { start: S; held: string | null }[] = [];
  const go = (s: S) => { const held = run(s); ran.push({ start: s, held }); return held; };
  const sorted = order(starts), ready = sorted.filter((s) => s.work === 'ready');
  const lists = { queue: ready.filter((s) => sourceOf(s) === 'queue' && !s.head), label: ready.filter((s) => sourceOf(s) === 'label') };
  let turn = first;
  for (const s of sorted) {
    if (s.work !== 'ready') { go(s); continue; }
    if (s !== ready[0]) continue;
    for (const h of ready.filter((r) => r.head)) if (go(h) === null) turn = 'label';
    while (lists.queue.length || lists.label.length) {
      const from = lists[turn].length ? turn : other(turn);
      const next = from === 'label' ? Math.max(lists.label.findIndex((l) => !inHand(l)), 0) : 0;
      if (go(lists[from].splice(next, 1)[0] as S) === null) turn = other(from);
    }
  }
  return ran;
}

// A scope's limits: its running workers, auto for none of its own, and its open pull requests with the workers that have none yet.
export type Limits = { maxWorkers: number | 'auto'; maxOpenPullRequests: number };
// A scope's limit of tokens in any 7 days, weighed by price as the usage cap tokens counts them; false: none. An area has none.
export type WeekLimit = { maxTokensPerWeek?: number | false };
// A monorepo's area in a repository entry: its path globs from the repository root, alone or with the area's own limits.
type AreaEntry = string[] | (Partial<Limits> & { paths: string[] });
// A repository entry of the user config's watch, alone (watch.repos) or under its owner (watch.owners.<login>.repos).
// autonomy: its level, one of AUTONOMY or of the user config's own, and rows over that level's (packages/config/src/settings-actions.mts answersOf).
type EntryAutonomy = { level?: string; actions?: Record<string, unknown> };
type Entry = Partial<Limits> & WeekLimit & { path?: string; workMode?: Mode; whoseWork?: WhoseWork; priority?: Priority; autonomy?: EntryAutonomy; session?: string; areas?: Record<string, AreaEntry> };
export type Watch = { owners: Record<string, Partial<Limits> & WeekLimit & { workMode?: Mode; whoseWork?: WhoseWork; priority?: Priority; autonomy?: EntryAutonomy; session?: string; repos?: Record<string, Entry> }>; repos: Record<string, Entry> };

// The value of name in record, its key compared without case, as GitHub compares names.
const named = <T,>(record: Record<string, T> | undefined, name: string): T | undefined => Object.entries(record ?? {}).find(([k]) => k.toLowerCase() === name.toLowerCase())?.[1];

// repo's priority: its own entry's, under its owner or alone, else its owner's, else normal; committed, the priority its committed
// cedarloom.json sets, only lowers it.
export function priorityOf(watch: Watch, repo: string, committed?: Priority | null): Priority {
  const own = entryValue(watch, repo, 'priority') ?? 'normal';
  return committed && PRIORITY.indexOf(committed) > PRIORITY.indexOf(own) ? committed : own;
}
// repo's level of autonomy: its own entry's, under its owner or alone, else its owner's; undefined where neither sets one.
export function autonomyOf(watch: Watch, repo: string): string | undefined {
  return entryOf(watch, repo)?.autonomy?.level ?? named(watch.owners, repo.split('/')[0] ?? '')?.autonomy?.level;
}
// repo's actions layers, the most general first: its owner's entry's, then its own entry's, under its owner or alone.
export function actionsOf(watch: Watch, repo: string): (Record<string, unknown> | undefined)[] {
  const owner = named(watch.owners, repo.split('/')[0] ?? '');
  return [owner?.autonomy?.actions, entryOf(watch, repo)?.autonomy?.actions];
}
// The value the watch entries set for repo at key: its own entry's, under its owner or alone, else its owner's; undefined where neither sets one.
export function entryValue<K extends 'workMode' | 'whoseWork' | 'priority' | 'session'>(watch: Watch, repo: string, key: K): Entry[K] | undefined {
  const owner = named(watch.owners, repo.split('/')[0] ?? '');
  return named(owner?.repos, repo)?.[key] ?? named(watch.repos, repo)?.[key] ?? owner?.[key];
}
// repo's own entry, under its owner or alone.
export const entryOf = (watch: Watch, repo: string): Entry | undefined => named(named(watch.owners, repo.split('/')[0] ?? '')?.repos, repo) ?? named(watch.repos, repo);
// repo's mode: the one its watch entries set, else fix: building is the user's choice.
export const modeOf = (watch: Watch, repo: string): Mode => entryValue(watch, repo, 'workMode') ?? 'fix';
// Whose work the watcher takes in repo: whoseWork of its watch entries, else all.
export const whoseWork = (watch: Watch, repo: string): WhoseWork => entryValue(watch, repo, 'whoseWork') ?? 'all';
// repo's session provider: its own entry's, under its owner or alone, else its owner's, else fallback (the top-level session).
export function sessionOf(watch: Watch, repo: string, fallback: string): string {
  return entryValue(watch, repo, 'session') ?? fallback;
}

// An area of repo: its name, path globs and own limits.
export type Area = { name: string; paths: string[]; limits: Partial<Limits> };
// The area of the paths outside every area of a repository.
export const SHARED = 'shared';
// repo's areas, from its own entry, under its owner or alone; none without areas. A key that starts with // is a comment.
export function areasOf(watch: Watch, repo: string): Area[] {
  const owner = named(watch.owners, repo.split('/')[0] ?? '');
  const areas = (named(owner?.repos, repo) ?? named(watch.repos, repo))?.areas ?? {};
  return Object.entries(areas).filter(([name]) => !name.startsWith('//')).map(([name, a]) => (Array.isArray(a) ? { name, paths: a, limits: {} }
    : { name, paths: a.paths, limits: { ...(a.maxWorkers === undefined ? {} : { maxWorkers: a.maxWorkers }), ...(a.maxOpenPullRequests === undefined ? {} : { maxOpenPullRequests: a.maxOpenPullRequests }) } }));
}

// The host's maxOpenPullRequests by default.
export const HOST_OPEN = 20;

// The limits of repo's owner and of repo: each entry's own, else none of their own: the host's worker cap (auto) and its open pull
// requests (hostOpen) decide.
export function limitsOf(watch: Watch, repo: string, hostOpen: number): { owner: Limits; repo: Limits } {
  const of = (entry: Partial<Limits> | undefined): Limits => ({ maxWorkers: entry?.maxWorkers ?? 'auto', maxOpenPullRequests: entry?.maxOpenPullRequests ?? hostOpen });
  return { owner: of(named(watch.owners, repo.split('/')[0] ?? '')), repo: of(entryOf(watch, repo)) };
}

// The weekly token limits of repo's owner and of repo: each entry's own; false where it sets none.
export const weekLimitsOf = (watch: Watch, repo: string): { owner: number | false; repo: number | false } =>
  ({ owner: named(watch.owners, repo.split('/')[0] ?? '')?.maxTokensPerWeek ?? false, repo: entryOf(watch, repo)?.maxTokensPerWeek ?? false });

// A scope's use of its weekly token limit (limit): the tokens its jobs used in the last 7 days, null where their records could not be
// read, and while it is reached, until: when it has room again at the earliest. It then starts no new work, and neither while unread.
export type Week = { limit: number; tokens: number | null; until: string | null };
// A scope's use against its limits: the host, an owner or a repository; no maxWorkers: the host's capacity check alone counts its workers. workers:
// its running workers; open: its open pull requests that count; starting: its workers without a pull request yet, which count as open.
export type Scope = { maxWorkers?: number; maxOpenPullRequests: number; name: string; workers: number; open: number; starting: number; week?: Week };
// Why the first of scopes whose weekly token limit is reached or unread starts no new work; null where none is.
export function weekHeld(scopes: Pick<Scope, 'name' | 'week'>[]): string | null {
  for (const { name, week } of scopes) {
    if (week?.tokens === null) return `${name} maxTokensPerWeek ${week.limit} (its use not read)`;
    if (week?.until) return `${name} maxTokensPerWeek ${week.limit} (${week.tokens} used in 7 days), until ${week.until.slice(0, 16)}Z at the earliest`;
  }
  return null;
}
// The room one more start has under every scope's limits, the smallest wins, and by: the limit that sets it. open: the start counts
// toward maxOpenPullRequests; a red default branch's fix, a security alert's fix and a follow-up on an open pull request do not, but
// take a worker, and no weekly token limit holds them.
export function scopeRoom(scopes: Scope[], open: boolean): { room: number; by: string } {
  const terms = scopes.flatMap((s): [number, string][] => [
    ...(s.maxWorkers === undefined ? [] : [[s.maxWorkers - s.workers, `${s.name} maxWorkers ${s.maxWorkers} (${s.workers} running)`] as [number, string]]),
    ...(open ? [[s.maxOpenPullRequests - s.open - s.starting, `${s.name} maxOpenPullRequests ${s.maxOpenPullRequests} (${s.open} open, ${s.starting} starting)`] as [number, string]] : []),
  ]);
  const week = open ? weekHeld(scopes) : null;
  if (week !== null) return { room: 0, by: week };
  const [room, by] = terms.reduce((a, b) => (b[0] < a[0] ? b : a), [Infinity, 'no limit']);
  return { room: Math.max(room, 0), by };
}
