// cedarloom overview: the watcher's health, work in progress, open and merged pull requests and what starts next.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkStates } from '@cedarloom/config/merge';
import { REPO_NAME } from '@cedarloom/contracts/names';
import { type Scope } from '@cedarloom/shared/order';
import { authorLogin } from '@cedarloom/shared/precheck';
import { RISKS } from '@cedarloom/shared/ranks';
import type { Room } from '@cedarloom/watcher/capacity';
import { scan, Usage } from '../arguments.mts';
import { command } from '../command.mts';
import { inProgress, type Job, usage } from '../jobs.mts';
import { host, hostEach, type Labels, labelsOf, PLUGIN_AGENTS, type PluginAgent, pluginScript, resolving, stateFolder, watcherAsync } from '../plugin.mts';
import { type PrCheck, readPolledPulls } from '../polled-pulls.mts';
import { started } from '../process.mts';
import { allGreen, labelled } from '../pulls.mts';
import { watchedRepos } from '../repositories.mts';
import { startOrder, type StartRow, startTable, whatOf } from '../starts.mts';
import { ago, table } from '../table.mts';
import { gib, HOUR, isObject, printable, same, warn } from '../values.mts';
import { type Note, watcherNotes } from '../watcher-state.mts';

// An entry of ready.json, which the watcher writes on each read of a repository's ready issues (pollIssues in the plugin's
// packages/watcher/src/issues.mts): priority, the cl:p label; size, the body's Size line; labels, its label names; risk, the class of its risk
// labels, null without one; assignees, the logins it is assigned to; goal, the body's Goal line; done, the first line of each Done when item; blockers, the open issues that block it (`#12`, or
// `owner/repo#12` in another repository), null where that read read none.
type ReadyIssue = { number: number; title: string; priority: string | null; size: string | null; labels: string[]; assignees: string[]; risk: string | null; goal: string | null; done: string[]; blockers: string[] | null };
function readyBoard(): { repo: string; read: string; issues: ReadyIssue[] }[] {
  const file = join(stateFolder(), 'ready.json');
  let board: unknown = {};
  try { board = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error(`${file}: not read: ${(e as Error).message}`); }
  const text = (v: unknown) => typeof v === 'string';
  const textOrNull = (v: unknown) => v === null || text(v);
  const texts = (v: unknown) => Array.isArray(v) && v.every(text);
  const isIssue = (i: unknown) => isObject(i) && Number.isInteger(i['number']) && (i['number'] as number) > 0 && text(i['title']) && textOrNull(i['priority']) && textOrNull(i['size'])
    && (i['blockers'] === null || texts(i['blockers']))
    && texts(i['labels']) && texts(i['assignees']) && (i['risk'] === null || (RISKS as readonly unknown[]).includes(i['risk']))
    && textOrNull(i['goal']) && texts(i['done']);
  const entries = isObject(board) ? Object.values(board) : null;
  if (!entries?.every((e) => isObject(e) && text(e['repo']) && REPO_NAME.test(e['repo']) && text(e['read']) && Array.isArray(e['issues']) && e['issues'].every(isIssue))) {
    throw new Error(`${file}: not the ready issues by repository; the watcher writes it again on its next read`);
  }
  return entries as { repo: string; read: string; issues: ReadyIssue[] }[];
}

// owner.json, which the watcher writes as it labels a pull request needs-human (ownerLabel in the plugin's packages/watcher/src/common.mts): by
// owner/repo#n in lower case, the line it logged for it and, for a worker it stopped past its usage cap, that cap's metric, else null.
type Owned = { reason: string; cap: string | null };
function ownerReasons(): Map<string, Owned> {
  const file = join(stateFolder(), 'owner.json');
  let owned: unknown = {};
  try { owned = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error(`${file}: not read: ${(e as Error).message}`); }
  const entries = isObject(owned) ? Object.entries(owned) : null;
  if (!entries?.every(([, o]) => isObject(o) && typeof o['reason'] === 'string' && (o['cap'] === null || typeof o['cap'] === 'string'))) throw new Error(`${file}: not the watcher's needs-human reasons`);
  return new Map(entries.map(([k, o]) => [k.toLowerCase(), o as Owned]));
}

// The follow-up comment the watcher posts and counts (countLine and COUNT in the plugin's packages/watcher/src/merge/comments.mts).
const FOLLOW_UP = /^CedarLoom follow-up \d+ of \d+\b/;
// The checks of a review bot (reviewBots.logins), which the watcher never waits on: a check outside a workflow that one of them wrote.
const isBotCheck = (bots: string[]) => (c: PrCheck) => !c.workflow && !!c.by && bots.some((b) => authorLogin(b) === authorLogin(c.by));
// The state of a pull request head's checks: none, success (allGreen), failure where a run ended not green, else pending.
// shortcut: an older failed run of a check that runs again reads as failure; pick the newest run of each, as allGreen does, if that misleads.
const checksState = (checks: PrCheck[]) => (!checks.length ? 'none' : allGreen(checks) ? 'success' : checks.some((c) => checkStates([c])[0]?.state === 'red') ? 'failure' : 'pending');
type Overview = Awaited<ReturnType<typeof overview>>;
// The causes a task waits for, as the plugin's packages/watcher/src/tasks.mts gives them (docs/monitor.md#task-records).
const CAUSES = ['queue', 'owner', 'ci', 'limit'] as const;
type TaskWaitCause = (typeof CAUSES)[number];

// What the watcher does, from its status, list and log and the host reads, at once: the open and recently merged pull requests of the
// host login in the watched repositories, and the titles of the issues and pull requests its jobs work on. A host read that fails warns
// and leaves its part empty.
async function overview(since: number) {
  // One cutoff, to the second, for the reads and the filter.
  const from = `${new Date(Date.now() - since).toISOString().slice(0, 19)}Z`;
  const [s, cfg, listedJobs] = await Promise.all([watcherAsync('status'), resolving(), watcherAsync<Job[]>('list')]);
  const jobs = inProgress(listedJobs);
  // Notes or reasons that cannot be read warn and leave those parts empty, as the host reads do theirs.
  let notes = new Map<string, Note>(), owned = new Map<string, Owned>();
  try { notes = watcherNotes(); } catch (e) { warn((e as Error).message); }
  try { owned = ownerReasons(); } catch (e) { warn((e as Error).message); }
  // While the watcher runs, status gives no end: the newest run of status's runs that ended gives it.
  const lastRun = ((s['runs'] as { end: string | null; cause: string | null; planned?: boolean | null }[] | undefined) ?? []).findLast((r) => r.end !== null);
  const probeAgent = cfg.models?.build?.candidates?.find((c) => Object.hasOwn(PLUGIN_AGENTS, c.agent) && !PLUGIN_AGENTS[c.agent as PluginAgent].experimental)?.agent ?? 'claude';
  // These need no answer of the host, so they run beside its reads.
  const local = Promise.all([
    started(process.execPath, [pluginScript('packages/providers/src/session/run.mts'), cfg.session, 'capabilities', '--agent', probeAgent], { timeout: 15_000, killSignal: 'SIGKILL' }),
    started(process.execPath, [pluginScript('packages/watcher/src/tasks.mts'), '--json', '--since', from]),
    watcherAsync<{ days: { day: string; counts: Record<string, number> }[] }>('actions', '--since', from).catch((e: Error) => e),
  ]);
  const kindOf = (j: Job) => (j.schedule ? 'scheduled' : j.followUp ? 'follow-up' : 'worker');
  // Whole numbers only.
  const numbersOf = (j: Job) => [...(j.issue === undefined ? [] : [j.issue]), ...(j.pr === undefined ? [] : [j.pr])].filter((n) => Number.isInteger(n) && n > 0);

  // The notes that say a start or merges are held, the newest line of each key since the watcher's start; an issue a job works on is
  // no longer held.
  const taken = new Set(jobs.flatMap((j) => numbersOf(j).map((n) => `${j.repo}#${n}`.toLowerCase())));
  const holds = [...notes.values()].filter((l) => (l.hold === 'start' || l.hold === 'merges') && !taken.has(l.key.toLowerCase()));
  // A start order that cannot be read warns and leaves next empty, as the host reads do theirs.
  let order: StartRow[] = [];
  try { order = startOrder(); } catch (e) { warn((e as Error).message); }
  // The hold text of each ready issue and follow-up the last poll held, from the start order: while a hold keeps its reason class, the
  // log holds its changed text at level debug only. Only these starts log under what they start (whatOf); an alert's number is the alert's.
  const current = new Map(order.flatMap((r) => (r.held !== null && r.number !== null && ['ready', 'follow-up'].includes(r.class) ? [[whatOf(r).toLowerCase(), r.held] as const] : [])));
  const itemOf = (key: string) => { const m = /^(\S+)#(\d+)$/.exec(key); return m?.[1] && REPO_NAME.test(m[1]) ? { repo: m[1], n: Number(m[2]) } : null; };
  const redRepo = (l: Note) => (l.hold === 'merges' && REPO_NAME.test(l.key.split(' ')[0] ?? '') ? l.key.split(' ')[0] : undefined);

  // The items whose titles and states are read, of each repository: its jobs' and held items and, for a red default branch line, that
  // branch's checks now (head); the names come from jobs.json and the log and are checked first.
  const refs = new Map<string, { repo: string; numbers: Set<number>; head: boolean }>();
  const ref = (repo: string) => refs.get(repo.toLowerCase()) ?? refs.set(repo.toLowerCase(), { repo, numbers: new Set(), head: false }).get(repo.toLowerCase())!;
  for (const j of jobs) if (REPO_NAME.test(j.repo)) numbersOf(j).forEach((n) => ref(j.repo).numbers.add(n));
  // The ready issues read their state and how many open issues they block.
  let board: ReturnType<typeof readyBoard> = [];
  try { board = readyBoard(); } catch (e) { warn((e as Error).message); }
  for (const b of board) b.issues.forEach((i) => ref(b.repo).numbers.add(i.number));
  for (const l of holds) {
    const item = itemOf(l.key), red = redRepo(l);
    if (item) ref(item.repo).numbers.add(item.n);
    if (red) ref(red).head = true;
  }
  type Item = { title: string; state: string };
  type Ref = { repo: string; number: number };
  const items = [...refs.values()].flatMap((r) => [...r.numbers].map((number): Ref => ({ repo: r.repo, number })));
  const readyItems = board.flatMap((b) => b.issues.map((i): Ref => ({ repo: b.repo, number: i.number })));
  const reds = [...refs.values()].filter((r) => r.head).map((r) => r.repo);
  const ask = (list: Ref[]) => list.map((i) => ({ repo: i.repo, args: [i.repo, i.number] }));
  let login = '';
  let repos: string[] = [];
  let names = new Map<string, Labels | Error>();
  // The watcher's last poll, whose config of each repository names its review bots (none once it is older than two polls).
  const polled = readPolledPulls();
  try {
    [login, repos] = await Promise.all([host<string>('repository', 'login', null), watchedRepos(cfg, polled)]);
    names = await labelsOf(repos);
    const good: string[] = [];
    for (const repo of repos) {
      const own = names.get(repo);
      if (!own || own instanceof Error) warn(`${repo}: labels not read: ${own instanceof Error ? own.message : 'no config printed'}`);
      else good.push(repo);
    }
    repos = good;
  } catch (e) { login = ''; warn(`pull requests not read: ${(e as Error).message}`); }
  type OpenPr = { number: number; title: string; url: string; author: { login: string } | null; mergeStateStatus: string; reviewDecision: string; labels: { name: string }[]; checks: PrCheck[]; createdAt?: string };
  type Merged = { number: number; title: string; url: string; closedAt: string | null };
  const [openRead, mergedRead, itemRead, blockRead, headRead] = await Promise.all([
    hostEach<({ prs: OpenPr[] | null } | null)[]>('repository', 'openPullRequests', login ? repos.map((repo) => ({ repo, args: [[{ repo, list: 100 }]] })) : []),
    // shortcut: the newest 100 merged pull requests of the login in each repository; read on once the watcher merges more within since.
    hostEach<Merged[]>('repository', 'pullRequests', login ? repos.map((repo) => ({ repo, args: [repo, { state: 'merged', author: login, limit: 100 }] })) : []),
    hostEach<Item>('issues', 'read', ask(items)),
    hostEach<{ repo: string; number: number; state: string }[]>('issues', 'blocking', ask(readyItems)),
    hostEach<{ head: { state: string | null } | null } | null>('repository', 'defaultBranch', reds.map((repo) => ({ repo, args: [repo, []] }))),
  ]);
  // A read that failed warns where it leaves a part empty; an item's, a default branch's or its blocked issues' only leaves it unread.
  const value = <T,>(answer: T | Error | undefined, what?: string): T | undefined => {
    if (answer instanceof Error && what) warn(`${what} not read: ${answer.message}`);
    return answer instanceof Error ? undefined : answer;
  };
  const itemOfRef = new Map(items.map((i, k) => [`${i.repo}#${i.number}`.toLowerCase(), value(itemRead[k])]));
  const lookup = (repo: string, n: number) => itemOfRef.get(`${repo}#${n}`.toLowerCase());
  const mine = repos.flatMap((repo, k) => (value(openRead[k], `${repo}: open pull requests`)?.[0]?.prs ?? []).filter((p) => p.author?.login === login).map((p) => ({ repo, p })));
  const comments = await hostEach<{ author: string | null; body: string }[]>('issues', 'comments', mine.map(({ repo, p }) => ({ repo, args: [repo, p.number, false] })));

  const pullRequests = mine.map(({ repo, p }, k) => {
    const reason = labelled(p, (names.get(repo) as Labels).needsHuman) ? owned.get(`${repo}#${p.number}`.toLowerCase()) ?? { reason: 'needs-human, reason not logged', cap: null } : null;
    const read = value(comments[k], `${repo}#${p.number}: comments`);
    const isBot = isBotCheck(polled?.fresh.get(repo.toLowerCase())?.reviewBots ?? []);
    const botRuns = p.checks.filter(isBot);
    return {
      repo, number: p.number, title: p.title, url: p.url,
      createdAt: typeof p.createdAt === 'string' && p.createdAt ? p.createdAt : null,
      checks: checksState(p.checks.filter((c) => !isBot(c))), mergeState: p.mergeStateStatus.toLowerCase(),
      // The review bots' checks not green, which the watcher does not wait on.
      botChecks: [...new Set(botRuns.map((c) => c.name))].filter((name) => !allGreen(botRuns.filter((c) => c.name === name))).sort(),
      // null where no review is required.
      review: p.reviewDecision ? p.reviewDecision.toLowerCase() : null,
      watcher: current.get(`${repo}#${p.number}`.toLowerCase()) ?? notes.get(`${repo}#${p.number}`.toLowerCase())?.text ?? null,
      // null where the comments were not read.
      followUps: read ? read.filter((c) => c.author === login && FOLLOW_UP.test(c.body)).length : null,
      needsOwner: reason?.reason ?? null,
      // Its needs-human label came from the stop of its worker past its usage cap of metric cap, which `cap` lifts.
      capped: (reason?.cap ?? null) !== null,
      cap: reason?.cap ?? null,
    };
  }).sort((a, b) => a.repo.localeCompare(b.repo) || a.number - b.number);
  const merged = repos.flatMap((repo, k) => (value(mergedRead[k], `${repo}: merged pull requests`) ?? []).filter((p) => p.closedAt !== null && Date.parse(p.closedAt) >= Date.parse(from))
    .map((p) => ({ repo, number: p.number, title: p.title, url: p.url, mergedAt: p.closedAt! }))).sort((a, b) => b.mergedAt.localeCompare(a.mergedAt));
  const [probed, listed, counted] = await local;
  let permissions: string | undefined;
  if (probed.status !== 0) warn(`session provider capabilities not read: ${printable(probed.stderr.split('\n')[0] || `exit status ${probed.status}`)}`);
  else {
    try {
      const caps = JSON.parse(probed.stdout) as { permissionMode?: unknown };
      if (caps.permissionMode === false) permissions = "the provider's app";
    } catch { warn('session provider capabilities not read: invalid JSON'); }
  }
  const health = { running: s['running'] === true, pid: (s['pid'] as number | undefined) ?? null, polled: (s['polled'] as string | null) ?? null, ended: 'ended' in s ? (s['ended'] as string | null) : lastRun ? `${lastRun.end} ended: ${lastRun.planned ? `planned (${lastRun.cause})` : lastRun.cause}` : null, sessionProvider: cfg.session, ...(permissions ? { permissions } : {}), maxWorkers: cfg.maxWorkers, log: String(s['log']) };
  // The hours per wait cause of the tasks that ended within since, from the plugin's packages/watcher/src/tasks.mts; tasks it cannot list warn and leave null.
  let waits: Record<TaskWaitCause, number> | null = null;
  try {
    if (listed.status !== 0) throw new Error(listed.stderr.split('\n')[0] || `exit status ${listed.status}`);
    const ended = (JSON.parse(listed.stdout) as { end: string | null; waits: Record<TaskWaitCause, number> }[]).filter((t) => t.end !== null);
    waits = Object.fromEntries(CAUSES.map((c) => [c, Math.round(ended.reduce((s, t) => s + t.waits[c], 0) * 100) / 100])) as Record<TaskWaitCause, number>;
  } catch (e) { warn(`task waits not read: ${(e as Error).message}`); }
  // The guard's action log counted per day and action from the day of from on, from the watcher script (docs/monitor.md#action-log);
  // one it cannot read warns and leaves null.
  const actions = counted instanceof Error ? null : counted;
  if (counted instanceof Error) warn(`action log not read: ${counted.message}`);

  const inProgressJobs = jobs.map((j) => ({ kind: kindOf(j), repo: j.repo, numbers: numbersOf(j), titles: numbersOf(j).map((n) => lookup(j.repo, n)?.title ?? ''), ...(j.schedule ? { schedule: j.schedule } : {}), sessionProvider: j.sessionProvider, branch: j.branch, worktree: j.worktree, started: j.started, status: j.status, job: j.job, metrics: j.metrics, active: j.active, waits: j.waits, lastProgress: j.lastProgress }));
  // Once it was read, a hold on an issue or pull request that is no longer open, or on a default branch no longer red, is over; one
  // not read (deleted or transferred too) keeps its hold.
  const heads = new Map(reds.map((repo, k) => [repo.toLowerCase(), value(headRead[k])]));
  const over = (l: Note) => {
    const item = itemOf(l.key), red = redRepo(l);
    if (item) { const read = lookup(item.repo, item.n); return read !== undefined && read.state !== 'OPEN'; }
    const head = heads.get((red ?? '').toLowerCase());
    return head !== undefined && !['FAILURE', 'ERROR'].includes(head?.head?.state ?? '');
  };
  const held = holds.filter((l) => !over(l)).map((l) => ({ at: l.key, time: l.at, reason: current.get(l.key.toLowerCase()) ?? l.text }));
  // Once it was read, an issue no longer open is no longer ready; blocks, the open issues it blocks: null while not read.
  const blocking = new Map(readyItems.map((i, k) => [`${i.repo}#${i.number}`.toLowerCase(), value(blockRead[k])]));
  // blocking, those issues as blockers are written (`#12`, or `owner/repo#12` in another repository); hold, whether it has its
  // repository's deferred label, null where that name is not read.
  const ready = board.map((b) => ({ repo: b.repo, read: b.read, issues: b.issues.flatMap((i) => {
    const own = [...names].find(([r]) => same(r, b.repo))?.[1];
    const found = lookup(b.repo, i.number);
    if (found !== undefined && found.state !== 'OPEN') return [];
    const open = blocking.get(`${b.repo}#${i.number}`.toLowerCase())?.filter((x) => x.state === 'OPEN');
    const refOf = (x: { repo: string; number: number }) => `${same(x.repo, b.repo) ? '' : x.repo}#${x.number}`;
    return [{ ...i, hold: own === undefined || own instanceof Error ? null : i.labels.some((l) => same(l, own.deferred)), blocks: open?.length ?? null, blocking: open?.map(refOf) ?? null }];
  }) }));
  return { since: from, health, limits: (s['scopes'] as (Scope & { room?: Room | null })[] | undefined) ?? [], waits, actions, inProgress: inProgressJobs, pullRequests, merged, held, ready, next: order.slice(0, 10) };
}

function printOverview(o: Overview) {
  const h = o.health;
  console.log(`watcher: ${h.running ? `running, process ${h.pid}` : 'not running'}; last poll ${h.polled ? `${ago(h.polled)} ago (${h.polled})` : 'never'}`);
  console.log(`last end: ${h.ended === null ? 'none logged' : printable(h.ended)}`);
  console.log(`session ${h.sessionProvider}, maxWorkers ${h.maxWorkers}, ${o.inProgress.length} in progress`);
  const host = o.limits.find((l) => l.name === 'host');
  if (host?.room) {
    const { limit, limitedBy, other } = host.room;
    console.log(`${host.workers} working, room for ${Math.max(0, limit - host.workers)} more. Limit: ${limitedBy}`);
    if (other) console.log(`  Largest other program: ${printable(other.name)} (${gib(other.bytes)})`);
  }
  if (h.permissions) console.log(`permissions: ${h.permissions}`);
  // The tasks ended since o.since, as the merged section's.
  console.log(`ops waits: ${o.waits === null ? 'not read' : CAUSES.map((c) => `${c} ${o.waits![c]}h`).join(', ')}`);
  const section = (title: string, rows: unknown[], text: () => string) => console.log(`\n${title} (${rows.length})${rows.length ? `\n${text()}` : ''}`);
  const limits = o.limits.map((l) => [l.name, `${l.workers}${l.maxWorkers === undefined ? '' : `/${l.maxWorkers}`}`, `${l.open}+${l.starting}/${l.maxOpenPullRequests}`]);
  section('Limits: workers, open pull requests + starting ones', limits, () => table(['SCOPE', 'WORKERS', 'OPEN'], limits, 0));
  const work = o.inProgress.map((j) => [j.kind, j.sessionProvider, ago(j.started), j.status, usage(j), `${j.repo}${j.numbers.map((n) => ` #${n}`).join('')}`]);
  section('In progress', work, () => table(['KIND', 'SESSION', 'AGE', 'STATUS', 'USAGE', 'WHAT'], work, 5, o.inProgress.map((j) => [j.schedule, ...j.titles].filter(Boolean).join('; '))));
  const prs = o.pullRequests.map((p) => [`${p.repo}#${p.number}`, p.checks, p.mergeState, String(p.followUps ?? '?'), p.title, p.url]);
  section('Open pull requests', prs, () => table(['PR', 'CHECKS', 'MERGE', 'FU', 'TITLE', 'URL'], prs, 4, o.pullRequests.map((p) => (p.capped ? `${p.needsOwner}; to go on: cedarloom cap ${p.repo}#${p.number} ${p.cap === 'tokens' ? '<tokens|x2|unlimited>' : '<x2|unlimited>'}` : p.needsOwner ?? p.watcher ?? ''))));
  const merged = o.merged.map((p) => [`${p.repo}#${p.number}`, `${ago(p.mergedAt)} ago`, p.title, p.url]);
  section(`Merged since ${o.since}`, merged, () => table(['PR', 'MERGED', 'TITLE', 'URL'], merged, 2));
  const held = o.held.map((l) => [`${ago(l.time)} ago`, l.at]);
  const ready = o.ready.map((b) => {
    const unread = b.issues.filter((i) => i.blockers === null).length;
    return [b.repo, String(b.issues.length), `${b.issues.filter((i) => i.blockers?.length).length}${unread ? ` (${unread} not read)` : ''}`, `${ago(b.read)} ago`];
  });
  section('Ready issues: ready, blocked by an open issue', ready, () => table(['REPOSITORY', 'READY', 'BLOCKED', 'READ'], ready, 0));
  section('Held starts', held, () => table(['SINCE', 'WHERE'], held, 1, o.held.map((l) => l.reason)));
  section('Next starts, the first 10 of the last poll', o.next, () => startTable(o.next));
}

export default command({
  help: { order: 440, text: `  overview [--json] [--since <t>]  the watcher's health, its limits' use, work in progress, open pull requests, merges within --since (24h; m, h or d), ready issues with their blockers, held and next starts` },
  parse(args) {
    const usage = 'overview [--json] [--since <number>m|h|d]', flags = scan(args, { json: { multiple: true }, since: { value: 'text', multiple: true } }, usage), text = flags.one('since');
    const since = text === undefined ? null : /^([1-9]\d{0,5})([mhd])$/.exec(text);
    if (text !== undefined && !since) throw new Usage(usage);
    return { name: 'overview', json: flags.has('json'), since: since ? Number(since[1]) * { m: HOUR / 60, h: HOUR, d: 24 * HOUR }[since[2] as 'm' | 'h' | 'd'] : 24 * HOUR };
  },
  async run(c) {
    const o = await overview(c.since);
    if (c.json) console.log(JSON.stringify(o, null, 2));
    else printOverview(o);
  },
});
