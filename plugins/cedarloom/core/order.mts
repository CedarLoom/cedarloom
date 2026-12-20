// The one start order of a poll (docs/watcher/start-order.md#start-order), without I/O: the starts a poll found in all watched repositories go
// by work class; ready issues: the owner's local queue's first entry (queue.mts), then the queue's and the ready label's take turns; then
// repository priority, then issue priority, then age. Tiers, never a weighted score: the config, the queue and the last ready start alone
// tell the order. Each start then needs room under the limits of the host, its owner and its repository, a ready issue's also under those
// of its areas (docs/watcher/start-order.md#limits-per-scope).

// The work classes, the first to start first: a red default branch's fix, a security alert's fix, a follow-up on an open pull request,
// an agent step of a flow run that runs, a ready issue's build worker, a scheduled run.
export const WORK = ['red', 'alert', 'follow-up', 'flow', 'ready', 'scheduled'] as const;
export type Work = (typeof WORK)[number];
// A repository's priority in the user config's watch, the highest first.
export const PRIORITY = ['high', 'normal', 'low'] as const;
export type Priority = (typeof PRIORITY)[number];
// How much the watcher asks the owner, the strictest first (docs/watcher/config.md#needs-human): always for every stop; elevated and
// critical take a recorded default for a capped worker's pull request without a red check and a failed build run (one retry); never,
// which only the user config's top-level needsHuman sets for every repository, a default in place of every stop on an owner ask.
// The built-in level at index i asks from the risk class at index i of RISKS up.
export const NEEDS_HUMAN = ['always', 'elevated', 'critical', 'never'] as const;
export type NeedsHuman = (typeof NEEDS_HUMAN)[number];
// A repository's level: any but never.
export type Level = Exclude<NeedsHuman, 'never'>;
export const REPO_LEVELS = NEEDS_HUMAN.filter((l): l is Level => l !== 'never');
// A level's place in NEEDS_HUMAN: the higher, the less it asks.
export const rankOf = (level: NeedsHuman) => NEEDS_HUMAN.indexOf(level);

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
// next of the same source, and neither source waits for the other's whole list.
export function startInOrder<S extends Start>(starts: S[], run: (start: S) => string | null, first: Source = 'queue'): { start: S; held: string | null }[] {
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
      if (go(lists[from].shift() as S) === null) turn = other(from);
    }
  }
  return ran;
}

// A scope's limits: its running workers, and its open pull requests with the workers that have none yet.
export type Limits = { maxWorkers: number; maxOpenPullRequests: number };
// A monorepo's area in a repository entry: its path globs from the repository root, alone or with the area's own limits.
type AreaEntry = string[] | (Partial<Limits> & { paths: string[] });
// A repository entry of the user config's watch, alone (watch.repos) or under its owner (watch.owners.<login>.repos).
// needsHuman: a level of NEEDS_HUMAN or of the user config's levels; actions: rows over that level's (core/config.mts answersOf).
type Entry = Partial<Limits> & { path?: string; priority?: Priority; needsHuman?: string; actions?: Record<string, unknown>; enabled?: boolean; session?: string; areas?: Record<string, AreaEntry> };
export type Watch = { owners: Record<string, Partial<Limits> & { priority?: Priority; needsHuman?: string; actions?: Record<string, unknown>; enabled?: boolean; session?: string; repos?: Record<string, Entry> }>; repos: Record<string, Entry> };

// The value of name in record, its key compared without case, as GitHub compares names.
const named = <T,>(record: Record<string, T> | undefined, name: string): T | undefined => Object.entries(record ?? {}).find(([k]) => k.toLowerCase() === name.toLowerCase())?.[1];

// repo's priority: its own entry's, under its owner or alone, else its owner's, else normal; committed, the priority its committed
// cedarloom.json sets, only lowers it.
export function priorityOf(watch: Watch, repo: string, committed?: Priority | null): Priority {
  const owner = named(watch.owners, repo.split('/')[0] ?? '');
  const own = named(owner?.repos, repo)?.priority ?? named(watch.repos, repo)?.priority ?? owner?.priority ?? 'normal';
  return committed && PRIORITY.indexOf(committed) > PRIORITY.indexOf(own) ? committed : own;
}
// repo's needsHuman: its own entry's, under its owner or alone, else its owner's, else always.
export function needsHumanOf(watch: Watch, repo: string): string {
  const owner = named(watch.owners, repo.split('/')[0] ?? '');
  return named(owner?.repos, repo)?.needsHuman ?? named(watch.repos, repo)?.needsHuman ?? owner?.needsHuman ?? 'always';
}
// repo's actions layers, the most general first: its owner's entry's, then its own entry's, under its owner or alone.
export function actionsOf(watch: Watch, repo: string): (Record<string, unknown> | undefined)[] {
  const owner = named(watch.owners, repo.split('/')[0] ?? '');
  return [owner?.actions, named(owner?.repos, repo)?.actions ?? named(watch.repos, repo)?.actions];
}
// Whether the watcher touches repo: its own entry's enabled, under its owner or alone, else its owner's, else true.
export function enabledOf(watch: Watch, repo: string): boolean {
  const owner = named(watch.owners, repo.split('/')[0] ?? '');
  return named(owner?.repos, repo)?.enabled ?? named(watch.repos, repo)?.enabled ?? owner?.enabled ?? true;
}
// repo's session provider: its own entry's, under its owner or alone, else its owner's, else fallback (the top-level session).
export function sessionOf(watch: Watch, repo: string, fallback: string): string {
  const owner = named(watch.owners, repo.split('/')[0] ?? '');
  return named(owner?.repos, repo)?.session ?? named(watch.repos, repo)?.session ?? owner?.session ?? fallback;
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

// Each priority's limits where its entry sets none, and the host's maxOpenPullRequests by default.
const LIMITS: Record<Priority, Limits> = { high: { maxWorkers: 4, maxOpenPullRequests: 4 }, normal: { maxWorkers: 2, maxOpenPullRequests: 2 }, low: { maxWorkers: 1, maxOpenPullRequests: 1 } };
export const HOST_OPEN = 20;

// The limits of repo's owner and of repo: each entry's own, else its priority's, repo's with the priority committed lowers (priorityOf).
// An owner without an entry or without a priority allows, per limit it does not set, the most one of its repositories' entries allows,
// so it never holds one of them below that repository's own limits.
export function limitsOf(watch: Watch, repo: string, committed?: Priority | null): { owner: Limits; repo: Limits } {
  const login = repo.split('/')[0] ?? '';
  const owner = named(watch.owners, login);
  const of = (entry: Partial<Limits> | undefined, base: Limits): Limits => ({ ...base, ...(entry?.maxWorkers === undefined ? {} : { maxWorkers: entry.maxWorkers }), ...(entry?.maxOpenPullRequests === undefined ? {} : { maxOpenPullRequests: entry.maxOpenPullRequests }) });
  const entries = [...Object.values(owner?.repos ?? {}), ...Object.entries(watch.repos).filter(([r]) => r.split('/')[0]?.toLowerCase() === login.toLowerCase()).map(([, e]) => e)];
  const mine = entries.map((e) => of(e, LIMITS[e.priority ?? 'normal']));
  const most = (key: keyof Limits) => Math.max(...mine.map((l) => l[key]));
  const implicit = owner?.priority ? LIMITS[owner.priority] : mine.length ? { maxWorkers: most('maxWorkers'), maxOpenPullRequests: most('maxOpenPullRequests') } : LIMITS.normal;
  return { owner: of(owner, implicit), repo: of(named(owner?.repos, repo) ?? named(watch.repos, repo), LIMITS[priorityOf(watch, repo, committed)]) };
}

// A scope's use against its limits: the host (no maxWorkers: its capacity check counts its workers), an owner or a repository. workers:
// its running workers; open: its open pull requests that count; starting: its workers without a pull request yet, which count as open.
export type Scope = Partial<Pick<Limits, 'maxWorkers'>> & Pick<Limits, 'maxOpenPullRequests'> & { name: string; workers: number; open: number; starting: number };
// The room one more start has under every scope's limits, the smallest wins, and by: the limit that sets it. open: the start counts
// toward maxOpenPullRequests; a red default branch's fix, a security alert's fix and a follow-up on an open pull request do not, but
// take a worker.
export function scopeRoom(scopes: Scope[], open: boolean): { room: number; by: string } {
  const terms = scopes.flatMap((s): [number, string][] => [
    ...(s.maxWorkers === undefined ? [] : [[s.maxWorkers - s.workers, `${s.name} maxWorkers ${s.maxWorkers} (${s.workers} running)`] as [number, string]]),
    ...(open ? [[s.maxOpenPullRequests - s.open - s.starting, `${s.name} maxOpenPullRequests ${s.maxOpenPullRequests} (${s.open} open, ${s.starting} starting)`] as [number, string]] : []),
  ]);
  const [room, by] = terms.reduce((a, b) => (b[0] < a[0] ? b : a), [Infinity, 'no limit']);
  return { room: Math.max(room, 0), by };
}
