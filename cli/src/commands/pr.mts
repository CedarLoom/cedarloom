// cedarloom pr: one pull request in full, or the open ones of the watched repositories, those that need the owner first.
import { scan, Usage } from '../arguments.mts';
import { command } from '../command.mts';
import { checksState, followUpsOf, isBotCheck, needsHumanOf, openRows, ownerReasons } from '../open-pulls.mts';
import { host, labelsFor, labelsOf, resolving } from '../plugin.mts';
import { LOCAL_TTL, polledRepos, readPolledPulls } from '../polled-pulls.mts';
import { blocked, passes, prOf, repoConfig, UNMERGEABLE } from '../pulls.mts';
import { watchedRepos } from '../repositories.mts';
import { startOrder, whatOf } from '../starts.mts';
import { reads, storedLogin, takeStored } from '../stored.mts';
import { ago, table } from '../table.mts';
import { jobsNow, jobsOn, type Ref, refOf, taskOf, type Worker, workerOf } from '../task-views.mts';
import { printable, warn } from '../values.mts';
import { watcherNotes } from '../watcher-state.mts';

const USAGE = 'pr [<owner/repo#number> | --local] [--json]';

// Local state that cannot be read warns and leaves its part empty, as in overview.
function watcherState() {
  const orEmpty = <T,>(read: () => T, empty: T): T => { try { return read(); } catch (e) { warn((e as Error).message); return empty; } };
  const notes = orEmpty(watcherNotes, new Map()), owned = orEmpty(ownerReasons, new Map());
  const held = new Map(orEmpty(startOrder, []).flatMap((r) => (r.held !== null && r.number !== null && ['ready', 'follow-up'].includes(r.class) ? [[whatOf(r).toLowerCase(), r.held] as const] : [])));
  return { owned, watcher: (key: string): string | null => held.get(key) ?? notes.get(key)?.text ?? null };
}

async function list(local: boolean) {
  takeStored(local);
  const cfg = await resolving(), polled = readPolledPulls(local ? LOCAL_TTL : undefined);
  const [login, watched, jobs] = await Promise.all([storedLogin(), local ? polledRepos(polled) : watchedRepos(cfg, polled), jobsNow()]);
  const names = await labelsOf(watched);
  const repos = watched.filter((repo) => {
    const own = names.get(repo);
    if (own && !(own instanceof Error)) return true;
    warn(`${repo}: labels not read: ${own instanceof Error ? own.message : 'no config printed'}`);
    return false;
  });
  const { rows, needsHuman } = await openRows(repos, { cfg, login, names, polled, ...watcherState(), local });
  const pullRequests = rows.map(({ row, branch }) => ({ ...row, workers: jobsOn(jobs, row.repo, { pr: row.number, branch }).map(workerOf) }));
  // A stable sort: within each part the order by repository and number stays.
  return { pullRequests: pullRequests.sort((a, b) => Number(b.needsOwner !== null) - Number(a.needsOwner !== null)), needsHuman, reads: reads() };
}

type Recorded = NonNullable<Awaited<ReturnType<typeof taskOf>>>;
type Entry = { at: string; end: string | null; event: string; detail: string | null };
// The pull request's history, oldest first, from its task's record and the workers on it.
function timeline(t: Recorded | null, workers: Worker[], opened: string, closed: { at: string; event: string } | null): Entry[] {
  const entry = (event: string, at: string, end: string | null = null, detail: string | null = null): Entry => ({ at, end, event, detail });
  const rework = (kind: string) => kind === 'follow-up' || kind === 'conflict';
  return [
    entry('opened', opened),
    ...(t?.phases.push ? [entry('push', t.phases.push.start)] : []),
    ...(t?.phases.ci ?? []).map((r) => entry('ci', r.start, r.end, r.result)),
    ...(t?.phases.review ?? []).map((r) => entry('review', r.end, null, `blocking ${r.findings.blocking}, important ${r.findings.important}, minor ${r.findings.minor}`)),
    ...(t?.jobs ?? []).filter((j) => rework(j.kind)).map((j) => entry(j.kind, j.start, j.end, j.outcome ?? 'done')),
    ...workers.filter((w) => rework(w.kind)).map((w) => entry(w.kind, w.started, null, w.status)),
    ...(t?.phases.owner ?? []).map((s) => entry('owner wait', s.start, s.end)),
    ...(t?.jobs ?? []).flatMap((j) => j.ownerWaits.map((w) => entry('owner wait', w.from, w.to))),
    ...(closed ? [entry(closed.event, closed.at)] : []),
  ].sort((a, b) => a.at.localeCompare(b.at));
}

type Read = { title: string; author: { login: string } | null; createdAt: string; closedAt: string | null; mergedAt: string | null };

async function view(ref: Ref) {
  const { repo, n } = ref, target = `${repo}#${n}`;
  // The reads of todo (prOf, blocked) and overview (the comments).
  const [[, , pr], labels, record, jobs] = await Promise.all([prOf(target).catch((e: Error) => { throw /\bHTTP 404\b/.test(e.message) ? new Error(`${target} is no pull request`) : e; }), labelsFor(repo), taskOf(ref), jobsNow()]);
  const read = pr as typeof pr & Read;
  const [login, bots, comments, paths] = await Promise.all([
    host<string>('repository', 'login', null),
    repoConfig(repo).then((cfg) => cfg.reviewBots.logins, (e: Error) => { warn(`${target}: review bots not read: ${e.message}`); return []; }),
    host<{ author: string | null; body: string }[]>('issues', 'comments', repo, repo, n, false).catch((e: Error) => { warn(`${target}: comments not read: ${e.message}`); return null; }),
    // Its size: the paths its files have and had.
    host<string[]>('repository', 'pullRequestFiles', repo, repo, n).catch((e: Error) => { warn(`${target}: changed files not read: ${e.message}`); return null; }),
  ]);
  const { owned, watcher } = watcherState();
  const open = read.state === 'OPEN';
  const reason = open ? needsHumanOf(read, target, labels.needsHuman, owned) : null;
  const isBot = isBotCheck(bots);
  const runs = (list: typeof read.checks) => list.map(({ name, workflow, state, conclusion, url, startedAt, completedAt }) => ({ name, workflow, state, conclusion, url, startedAt, completedAt }));
  const own = read.checks.filter((c) => !isBot(c));
  const workers = jobsOn(jobs, repo, { issue: record?.issue, tracker: record?.tracker, pr: n, branch: read.headRefName }).map(workerOf);
  const closed = read.mergedAt ? { at: read.mergedAt, event: 'merged' } : read.closedAt ? { at: read.closedAt, event: 'closed' } : null;
  return {
    repo, number: n, title: read.title, url: read.url, author: read.author?.login ?? null, createdAt: read.createdAt,
    status: !open ? read.state.toLowerCase() : read.isDraft ? 'draft' : 'open',
    needsOwner: reason?.reason ?? null, capped: (reason?.cap ?? null) !== null, cap: reason?.cap ?? null,
    mergeState: read.mergeStateStatus.toLowerCase(),
    // What the base branch still asks for, as todo names it; null where nothing is known to.
    unmet: !open ? null : read.mergeStateStatus === 'BLOCKED' ? await blocked(repo, n) : read.mergeStateStatus === 'CLEAN' || await passes(repo, pr).catch(() => null) ? null : UNMERGEABLE[read.mergeStateStatus] ?? null,
    changedPaths: paths?.length ?? null,
    head: read.headRefOid, checks: checksState(own), runs: runs(own), botRuns: runs(read.checks.filter(isBot)),
    review: read.reviewDecision ? read.reviewDecision.toLowerCase() : null,
    watcher: watcher(target.toLowerCase()),
    followUps: comments ? followUpsOf(comments, login) : null,
    task: record && { issue: record.issue, tracker: record.tracker, title: record.title, outcome: record.outcome, risk: record.risk, score: record.score, cost_usd: record.cost_usd },
    ci: record?.phases.ci ?? [], reviews: record?.phases.review ?? [], botThreads: record?.bots ?? [],
    workers, jobs: record?.jobs ?? [],
    timeline: timeline(record, workers, read.createdAt, closed),
  };
}

function printList({ pullRequests }: Awaited<ReturnType<typeof list>>) {
  if (!pullRequests.length) return console.log('no open pull requests');
  const rows = pullRequests.map((p) => [`${p.repo}#${p.number}`, p.checks, p.review ?? '-', p.workers[0]?.kind ?? '-', p.createdAt ? ago(p.createdAt) : '?', p.title]);
  console.log(table(['PR', 'CHECKS', 'REVIEW', 'WORKER', 'AGE', 'TITLE'], rows, 5, pullRequests.map((p) => p.needsOwner ?? p.watcher ?? '')));
}

function print(p: Awaited<ReturnType<typeof view>>) {
  const line = (text: string) => console.log(printable(text));
  line(`${p.repo}#${p.number}: ${p.title}`);
  line(p.url);
  line(`${p.status}, merge state ${p.mergeState}, checks ${p.checks}, review ${p.review ?? 'none required'}, follow-ups ${p.followUps ?? '?'}`);
  if (p.needsOwner) line(`needs you: ${p.needsOwner}`);
  if (p.unmet) line(p.unmet);
  if (p.watcher) line(`watcher: ${p.watcher}`);
  if (p.task) line(`task: ${p.task.issue === null ? 'no issue' : `issue #${p.task.issue}`}, cost ${p.task.cost_usd === null ? '?' : `$${p.task.cost_usd.toFixed(2)}`} (cedarloom task ${p.repo}#${p.number})`);
  for (const w of p.workers) line(`worker ${w.job}: ${w.kind}, ${w.status} for ${ago(w.started)}, ${w.agent ?? '-'} ${w.model ?? ''} ${w.effort ?? ''}`);
  const checks = [...p.runs, ...p.botRuns.map((c) => ({ ...c, name: `${c.name} (bot)` }))];
  if (checks.length) console.log(`\n${table(['CHECK', 'STATE'], checks.map((c) => [c.name, c.conclusion?.toLowerCase() ?? c.state]), 0)}`);
  if (p.botThreads.length) line(`\nreview bot threads: ${p.botThreads.length}, ${p.botThreads.filter((t) => t.addressed).length} addressed`);
  console.log(`\n${table(['TIME', 'EVENT', ''], p.timeline.map((e) => [e.at, e.event, e.detail ?? '']), 2)}`);
}

export default command({
  help: { order: 364, text: `  pr [<owner/repo#n>] [--json]     one pull request's status, checks, reviews, workers and timeline; without one, your open pull requests, those that need you first
                                   (--local as the watcher's last poll read them)` },
  parse(args) {
    const target = args[0]?.startsWith('-') ? undefined : args[0];
    const flags = target === undefined ? scan(args, { json: {}, local: {} }, USAGE) : scan(args.slice(1), { json: {} }, USAGE);
    const json = flags.has('json');
    if (target === '') throw new Usage(USAGE);
    return { name: 'pr', ref: target === undefined ? null : refOf(target, USAGE), local: flags.has('local'), json };
  },
  async run(c) {
    const out = c.ref ? await view(c.ref) : await list(c.local);
    if (c.json) console.log(JSON.stringify(out, null, 2));
    else if ('pullRequests' in out) printList(out);
    else print(out);
  },
});
