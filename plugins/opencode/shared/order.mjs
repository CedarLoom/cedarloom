const WORK = ["red", "alert", "follow-up", "flow", "ready", "scheduled"];
const PRIORITY = ["high", "normal", "low"];
const NEEDS_HUMAN = ["always", "elevated", "critical", "never"];
const REPO_LEVELS = NEEDS_HUMAN.filter((l) => l !== "never");
const rankOf = (level) => NEEDS_HUMAN.indexOf(level);
const sourceOf = (s) => s.queued === void 0 ? "label" : "queue";
const other = (s) => s === "queue" ? "label" : "queue";
const queued = (s) => s.queued ?? Number.MAX_SAFE_INTEGER;
const order = (starts) => [...starts].sort((a, b) => WORK.indexOf(a.work) - WORK.indexOf(b.work) || queued(a) - queued(b) || PRIORITY.indexOf(a.priority) - PRIORITY.indexOf(b.priority) || a.tier - b.tier || (a.age < b.age ? -1 : a.age > b.age ? 1 : 0));
function startInOrder(starts, run, first = "queue") {
  const ran = [];
  const go = (s) => {
    const held = run(s);
    ran.push({ start: s, held });
    return held;
  };
  const sorted = order(starts), ready = sorted.filter((s) => s.work === "ready");
  const lists = { queue: ready.filter((s) => sourceOf(s) === "queue" && !s.head), label: ready.filter((s) => sourceOf(s) === "label") };
  let turn = first;
  for (const s of sorted) {
    if (s.work !== "ready") {
      go(s);
      continue;
    }
    if (s !== ready[0]) continue;
    for (const h of ready.filter((r) => r.head)) if (go(h) === null) turn = "label";
    while (lists.queue.length || lists.label.length) {
      const from = lists[turn].length ? turn : other(turn);
      if (go(lists[from].shift()) === null) turn = other(from);
    }
  }
  return ran;
}
const named = (record, name) => Object.entries(record ?? {}).find(([k]) => k.toLowerCase() === name.toLowerCase())?.[1];
function priorityOf(watch, repo, committed) {
  const owner = named(watch.owners, repo.split("/")[0] ?? "");
  const own = named(owner?.repos, repo)?.priority ?? named(watch.repos, repo)?.priority ?? owner?.priority ?? "normal";
  return committed && PRIORITY.indexOf(committed) > PRIORITY.indexOf(own) ? committed : own;
}
function needsHumanOf(watch, repo) {
  const owner = named(watch.owners, repo.split("/")[0] ?? "");
  return named(owner?.repos, repo)?.needsHuman ?? named(watch.repos, repo)?.needsHuman ?? owner?.needsHuman ?? "always";
}
function actionsOf(watch, repo) {
  const owner = named(watch.owners, repo.split("/")[0] ?? "");
  return [owner?.actions, named(owner?.repos, repo)?.actions ?? named(watch.repos, repo)?.actions];
}
function enabledOf(watch, repo) {
  const owner = named(watch.owners, repo.split("/")[0] ?? "");
  return named(owner?.repos, repo)?.enabled ?? named(watch.repos, repo)?.enabled ?? owner?.enabled ?? true;
}
function sessionOf(watch, repo, fallback) {
  const owner = named(watch.owners, repo.split("/")[0] ?? "");
  return named(owner?.repos, repo)?.session ?? named(watch.repos, repo)?.session ?? owner?.session ?? fallback;
}
const SHARED = "shared";
function areasOf(watch, repo) {
  const owner = named(watch.owners, repo.split("/")[0] ?? "");
  const areas = (named(owner?.repos, repo) ?? named(watch.repos, repo))?.areas ?? {};
  return Object.entries(areas).filter(([name]) => !name.startsWith("//")).map(([name, a]) => Array.isArray(a) ? { name, paths: a, limits: {} } : { name, paths: a.paths, limits: { ...a.maxWorkers === void 0 ? {} : { maxWorkers: a.maxWorkers }, ...a.maxOpenPullRequests === void 0 ? {} : { maxOpenPullRequests: a.maxOpenPullRequests } } });
}
const LIMITS = { high: { maxWorkers: 4, maxOpenPullRequests: 4 }, normal: { maxWorkers: 2, maxOpenPullRequests: 2 }, low: { maxWorkers: 1, maxOpenPullRequests: 1 } };
const HOST_OPEN = 20;
function limitsOf(watch, repo, committed) {
  const login = repo.split("/")[0] ?? "";
  const owner = named(watch.owners, login);
  const of = (entry, base) => ({ ...base, ...entry?.maxWorkers === void 0 ? {} : { maxWorkers: entry.maxWorkers }, ...entry?.maxOpenPullRequests === void 0 ? {} : { maxOpenPullRequests: entry.maxOpenPullRequests } });
  const entries = [...Object.values(owner?.repos ?? {}), ...Object.entries(watch.repos).filter(([r]) => r.split("/")[0]?.toLowerCase() === login.toLowerCase()).map(([, e]) => e)];
  const mine = entries.map((e) => of(e, LIMITS[e.priority ?? "normal"]));
  const most = (key) => Math.max(...mine.map((l) => l[key]));
  const implicit = owner?.priority ? LIMITS[owner.priority] : mine.length ? { maxWorkers: most("maxWorkers"), maxOpenPullRequests: most("maxOpenPullRequests") } : LIMITS.normal;
  return { owner: of(owner, implicit), repo: of(named(owner?.repos, repo) ?? named(watch.repos, repo), LIMITS[priorityOf(watch, repo, committed)]) };
}
function scopeRoom(scopes, open) {
  const terms = scopes.flatMap((s) => [
    ...s.maxWorkers === void 0 ? [] : [[s.maxWorkers - s.workers, `${s.name} maxWorkers ${s.maxWorkers} (${s.workers} running)`]],
    ...open ? [[s.maxOpenPullRequests - s.open - s.starting, `${s.name} maxOpenPullRequests ${s.maxOpenPullRequests} (${s.open} open, ${s.starting} starting)`]] : []
  ]);
  const [room, by] = terms.reduce((a, b) => b[0] < a[0] ? b : a, [Infinity, "no limit"]);
  return { room: Math.max(room, 0), by };
}
export {
  HOST_OPEN,
  NEEDS_HUMAN,
  PRIORITY,
  REPO_LEVELS,
  SHARED,
  WORK,
  actionsOf,
  areasOf,
  enabledOf,
  limitsOf,
  needsHumanOf,
  order,
  priorityOf,
  rankOf,
  scopeRoom,
  sessionOf,
  sourceOf,
  startInOrder
};
