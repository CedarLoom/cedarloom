// Starting workers: which candidate a start takes and whether the host has room for it (admitted), the start queue and its scopes,
// the worker's start through its session provider (startWorker), and the reads of a job's status, end and waits.
import { randomUUID } from 'node:crypto';
import { closeSync, constants, fstatSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PickedAccount } from '@cedarloom/contracts/accounts';
import { pickAccount } from '@cedarloom/providers/accounts/registry';
import { agent } from '@cedarloom/hosts/agent/contract';
import { FABLE } from '@cedarloom/hosts/claude';
import { DEFAULT_AGENT, HOSTS, isAgent, runs, type Agent } from '@cedarloom/hosts/registry';
import { CONTAINER_SANDBOXES } from '@cedarloom/contracts/sandbox';
import { isExtensionProvider } from '@cedarloom/contracts/names';
import { parseCapabilities, type Capabilities, type Status } from '@cedarloom/contracts/session';
import { approvedAgentPlugins } from '@cedarloom/extensions/plugins';
import { budget, provider as registered } from '@cedarloom/providers/registry';
import { belowHigh, RISKS, type Risk } from '@cedarloom/shared/ranks';
import { copilotSessions, lastWrite } from '@cedarloom/shared/state';
import { heldBy, roomOf, routed, signedInOnly, unpaused, type Usage } from '@cedarloom/config/account-usage';
import { busyServers, ensureServer, hostedCandidates, planServer, provisionServer, type AnyCandidate } from './model-servers.mts';
import { bucketKeyOf, pickModel } from '@cedarloom/config/model-pick';
import { capacity, DISK_FLOOR, measure, readings as hostReadings, reserved, type Measured, type Room } from './capacity.mts';
import { escaped } from '@cedarloom/shared/child';
import { type Level } from '@cedarloom/shared/log';
import { accountsMap, described, hookSettings, rowsOn, sandboxSessionWhy, type Grade } from '@cedarloom/config/config';
import { openRoutes } from '@cedarloom/config/provider-reads';
import { areasOf, limitsOf, priorityOf, sessionOf, scopeRoom, sourceOf, startInOrder, type Limits, type Scope } from '@cedarloom/shared/order';
import { inAreas } from './ready.mts';
import { applied, capOf, keysOf, overrides, parse as parseCaps, type Cap, type Caps } from './caps.mts';
import { capsOf, NAMES, onOf, stallOf, type Metric, type Metrics } from '@cedarloom/shared/metrics';
import { modelMismatch, read as readTasks, tokensOf, within } from './tasks.mts';
import { type Calls, type Event, type Interval, type Outcome, type Reason, type Tokens, type WaitCause } from '@cedarloom/shared/task-record';
import { benchLines, MARGIN, withinMargin } from './bench-lines.mts';
import { CAPPED } from './merge/comments.mts';
import { flowPart } from './records/cause.mts';
import { inventoryOf } from './records/inventory.mts';
import { hasLabel } from './records/pull-request.mts';
import { type Ended, runEnded, runStarted, stepEnded, takeMoved } from './run-journal.mts';
import type { WorkerFailure } from '@cedarloom/flow/journal';
import { standingIn } from './starts/stand-in.mts';
import { isTaken, type Build, type Candidate, CAPS, commitWaitedOutContinuation, type Config, DIR, exec, execBeside, type Hold, type Job, key, type Memory, labelsOf, LIMITS, live, log, message, note, ORDER, type Poll, type Queuing, readJson, record, type Role, SCAN, TASKS, uncut, VERSION, writeJobs, writeJson } from './common.mts';

// An agent whose last this many workers ended without a result and without a pull request gets no start for an hour (noResult).
export const NO_RESULT_ENDS = 3;
// The limit that stopped job, its cap or its stall minutes, as the texts about its end name it.
export const limitOf = (job: Pick<Job, 'capped' | 'stall'>) => (job.capped !== undefined ? `${CAPPED} ${job.capped.cap} ${NAMES[job.capped.metric]}` : `${job.stall === undefined ? '' : `${job.stall} `}active minutes without progress`);
// The queue's key in issuesRead, which no owner/repo is.
export const QUEUE_READ = 'queue';
// What a continue left behind (packages/providers/src/session/start.mts continueJob): the old run's brief or result file moved aside, and the old job's folder.
export const leftOf = (out: { aside?: unknown; left?: unknown }) => `${typeof out.aside === 'string' ? `; its old brief or result file stays aside: ${out.aside}` : ''}${typeof out.left === 'string' ? `; its old job folder stays: ${out.left}` : ''}`;
// The owner's caps (caps.mts). An unreadable caps.json applies none, said once per read: each job keeps its own cap.
export function readCaps(say: (line: string, level: Level) => void = log): Caps {
  try { return parseCaps(readFileSync(CAPS, 'utf8')); } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') say(`${CAPS}: not read, the jobs keep their own usage caps: ${message(e)}`, 'warn');
    return {};
  }
}
// The ids of the Copilot CLI sessions of worktree with a write since from: the usage scan reads no Copilot transcript.
function copilotIds(worktree: string, from: string): string[] {
  const root = copilotSessions();
  let ids: string[];
  try { ids = readdirSync(root); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return []; throw e; }
  return ids.filter((id) => {
    let fd: number;
    // Through no link or FIFO, as a worker can write there.
    try { fd = openSync(join(root, id, 'events.jsonl'), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK); } catch { return false; }
    try {
      const stat = fstatSync(fd);
      if (!stat.isFile() || stat.mtimeMs < Date.parse(from)) return false;
      // The first event, session.start, names the working folder.
      const first = JSON.parse(readFileSync(fd, 'utf8').split('\n', 1)[0]!) as { data?: { context?: { cwd?: unknown } } } | null;
      return first?.data?.context?.cwd === worktree;
    } catch { return false; /* a log that is not JSON */ } finally { closeSync(fd); }
  });
}
// The tokens of job's sessions per agent, model and account, the ids of those sessions and their failed and repeated tool calls (null
// with features.scores off), as the usage scan reads them from the transcripts of its worktree since it started, on its agent where the
// watcher started it, and the tokens of the external reviewers below its temporary folder, on any agent, as reviewer rows; all unreadable, said with why (say, the log by default), where its status named no worktree, the scan refuses (monitor.scripts off, say) or finds
// no session: unreadable, not a job that spent nothing. ci: the foreground calls of its sessions that watched CI since its run's start,
// each from its call to its result (or the scan), null where unreadable. references: the skills' reference files its sessions and reviewers
// read, absent where unreadable: a sandboxed worker's transcripts go with its job, so its ended event keeps them.
export function spent(job: Pick<Job, 'repo' | 'job' | 'started' | 'begun' | 'agent' | 'worktree' | 'temp'>, say: (line: string, level: Level) => void = log): { tokens: Tokens[] | 'unreadable'; sessions: string[] | 'unreadable'; calls: Calls | 'unreadable' | null; ci: Interval[] | null; references?: string[] } {
  const none = (why: string) => { say(`${job.repo}: job ${job.job}: tokens not read: ${why}`, 'warn'); return { tokens: 'unreadable' as const, sessions: 'unreadable' as const, calls: 'unreadable' as const, ci: null }; };
  if (!job.worktree) return none('its status named no worktree');
  if (job.agent === 'copilot') {
    const unread = none('no Copilot CLI transcript names them'), ids = copilotIds(job.worktree, job.started);
    return ids.length ? { ...unread, sessions: ids } : unread;
  }
  let scan: { usage: { session: string; kind: string; name: string; errors: number; repeats?: number; ci_waits?: [string, string][]; reviewer: boolean }[]; tokens: (Tokens & { session: string })[] };
  try { scan = JSON.parse(exec(process.execPath, [SCAN, '--json', '--since', job.started, ...(job.agent ? ['--agent', job.agent] : []), '--worktree', job.worktree, ...(job.temp ? ['--temp', job.temp] : [])])); } catch (e) { return none(message(e)); }
  // A session can have tool rows and no token row: an interrupted turn's <synthetic> model used no tokens. A reviewer's sessions and
  // tool calls are not the worker's.
  const sessions = [...new Set([...scan.tokens, ...scan.usage].filter((r) => !r.reviewer).map((r) => r.session))];
  if (!sessions.length) return none('no session found in its worktree since its start');
  const tools = scan.usage.filter((r) => r.kind === 'tool' && !r.reviewer);
  const calls = hookSettings().features.scores ? { failed: tools.reduce((s, r) => s + r.errors, 0), repeated: tools.reduce((s, r) => s + (r.repeats ?? 0), 0) } : null;
  // A continued run's CI watch counts from its own start: where it kept the worktree, the scan also holds the run's before it.
  const ci = tools.flatMap((r) => r.ci_waits ?? []).filter(([from]) => Date.parse(from) >= runStart(job)).map(([from, to]) => ({ from, to }));
  const references = [...new Set(scan.usage.filter((r) => r.kind === 'reference').map((r) => r.name))].toSorted();
  return { tokens: tokensOf(scan.tokens), sessions, calls, ci, references };
}
// A model or effort name as stored; anything else becomes other. A session provider keeps built-in and <extension id>/<provider> names.
const NAME = /^[\w.:@-]{1,100}$/;
const named = (name: string) => (NAME.test(name) ? name : 'other');
const namedSession = (name: string) => (NAME.test(name) || isExtensionProvider(name) ? name : 'other');
// When job exited: the newest write of its Claude Code transcripts since its start (lastWrite), as an ISO time; null without one or
// unread (logged), on another agent (as stalled reads them), and for one the watcher stopped out of time, whose stop is its exit.
function exitOf(job: Job, say: (line: string, level: Level) => void = log): string | null {
  const on = job.agent ?? DEFAULT_AGENT;
  if (!job.worktree || !isAgent(on) || !HOSTS[on].projectFolders || job.outOfTime) return null;
  let at: number | null;
  // The log names no folder: a session profile's name can hold an address.
  // Beside each config folder's, the projects folders of the jobs' private homes, where a sandboxed worker's sessions land.
  try { at = lastWrite(job.worktree); } catch (e) { say(`${job.repo}: job ${job.job}: exit time not read: ${(e as NodeJS.ErrnoException).code ?? 'unreadable'}`, 'warn'); return null; }
  return at !== null && at >= Date.parse(job.started) ? new Date(at).toISOString() : null;
}
export type EndedUsage = { exitAt: string | null } & ReturnType<typeof spent>;
export function collectEnded(job: Job, say: (line: string, level: Level) => void = log): EndedUsage {
  const exitAt = exitOf(job, say);
  const used = spent(job, say);
  return { exitAt, ...used };
}
// The ended event of a job, once it is written: through its run journal (runEnded), else straight to tasks.jsonl. outcome null: it ended
// done; a worker's pull request's close decides its task. closed: the watcher closed its issue (closeDone). s: its last status, for its
// reason. strict: a failed write throws.
// A flow run's step job takes the kind its start gave it (flow-runner.mts queueFlowSteps): a fix step a follow-up, another step that writes
// the workspace a build, a read-only step a review.
export const kindOf = (job: Pick<Job, 'followUp' | 'conflict' | 'review' | 'flow'>) => (job.flow ? job.flow.kind : job.followUp ? (job.conflict ? 'conflict' : job.review ? 'review' : 'follow-up') : 'build');
export function ended(job: Job, outcome: Exclude<Outcome, 'merged'> | null, s: Pick<Status, 'status' | 'result' | 'reason'> | null, strict = false, say: (line: string, level: Level) => void = log, precomputed?: EndedUsage) {
  // A regenerate job runs no agent, so it is no task run.
  if (job.outcome || job.regenerate) return;
  const reason = reasonOf(job, outcome, s);
  const at = new Date().toISOString();
  const { exitAt, ci, ...used } = precomputed ?? collectEnded(job, say);
  if (ci !== null) ciWaited(job, ci);
  const end = Date.parse(exitAt ?? at);
  const inventory = inventoryOf(used.sessions);
  // A follow-up's role holds the class its models were picked at, not its task's, so only its flow run or a build names one.
  let part: Partial<Ended> = { ...(job.role?.risk === undefined || job.followUp ? {} : { risk: job.role.risk }), ...(job.causes ? { causes: job.causes } : {}) };
  if (job.flow) try { part = flowPart(job.flow); } catch (e) { say(`${job.repo}: job ${job.job}: its flow run was not read, its ended event names the step alone: ${message(e)}`, 'warn'); part = { step: job.flow.step }; }
  const event: Ended = { event: 'ended', at, repo: job.repo, issue: job.issue ?? null, ...(job.tracker === undefined ? {} : { tracker: job.tracker }), pr: job.pr ?? null, job: job.job, kind: kindOf(job), start: job.started, exitAt, ...timesOf(job, end), ownerWaits: ownerWaits(job, end), outcome, sessionProvider: namedSession(job.sessionProvider), agent: job.agent ?? null, model: job.model === undefined ? null : named(job.model), effort: job.effort === undefined ? null : named(job.effort), ...used, ...(job.first === undefined ? {} : { first: job.first }), ...(job.overridden ? { overridden: true } : {}), ...(job.waitedOut ? { waitedOut: true } : {}), ...(job.begun === undefined && modelMismatch(job.model, used.tokens) ? { modelMismatch: true } : {}), ...(job.state === undefined ? {} : { maxGap: Math.max(job.maxGap ?? 0, Math.round(quietOf(job, end) / 60_000)) }), ...(reason ? { reason } : {}), ...(job.version === undefined ? {} : { version: job.version }), ...(inventory === undefined ? {} : { inventory }), ...part, ...(job.roundGate ? { roundGate: job.roundGate } : {}) };
  // A flow run's step job has no run of its own: its flow run's journal holds the step (flow-runner.mts).
  if (job.flow ? stepEnded(job, event, strict, say) : runEnded(job, event, strict, say)) job.outcome = true;
}
// Why a job ended failed, refused, timed out, stalled, stopped or capped, for its ended event; null for any other outcome. The text is
// the one the watcher logs: for a failed job the worker's reason, else the provider's; for a refusal the provider's; for a stop, what
// stopped it. A failed job's class is the first of its exit paths that fits: its job folder gone, no result file read, a worker that
// asked for a rerun, a GitHub 5xx (which a build retries once), a reason that says the branch moved on under the run, the gate's risk
// floor, a push the merge queue refused, a conflict worker or a reason that names a merge conflict, a fix in another pull request, a
// reason that names red or failing checks; else other.
const CHECKS_RED = /\b(checks|CI)\b[^.;,:]{0,40}\b(red|fail\w*)\b|\b(red|failing) (checks?|CI)\b/i;
const CONFLICT = /\bmerge conflicts?\b|\bconflicts? with\b/i;
// The words the briefs ask for (`the branch moved`, `the head moved`), and a worker's own for a refused push. The base branch moving is no case of it.
const MOVED = /\bnot (as )?(a )?fast-forward\b|\bnon-fast-forward push (was )?(rejected|refused)\b(?! by\b[^.]{0,60}\brules?\b)|\b(rejected|refused) as (a )?non-fast-forward\b(?! by\b[^.]{0,60}\brules?\b)|\((non-fast-forward|fetch first)\)|(?<!\b(base|default|main) )\b(branch|head)( [^\s/]+\/\S+)?( (already|on origin|ha[sd]))* (moved|advanced)\b(?! the\b)/i;
// The gate's own words for a change above the step's risk; a push the merge queue refused; a fix another pull request holds.
const GATE_FLOOR = /\bbelow the floor\b|\bgate\b.{0,300}?\bneeds? the critical flow\b/is;
const MERGE_QUEUE = /\bmerge queue\b[^.]{0,40}\brefuse[sd]\b|\bpush\b[^.]{0,30}\b(refused|rejected)\b[^.]{0,80}\bmerge queue\b|\bqueued (branches|for merging) cannot\b/i;
const FIXED_ELSEWHERE = /\bfix(es|ed)?( that)?( is)?( already)? (in|by) (another (open )?(pull request|PR)\b|(pull request |PR )?([\w.-]+\/[\w.-]+)?#\d+)/i;
export const GONE = 'its job folder is gone';
export function reasonOf(job: Pick<Job, 'outOfTime' | 'stalled' | 'capped' | 'stopped' | 'moved' | 'cancelled' | 'conflict' | 'stall'>, outcome: Outcome | null, s: Pick<Status, 'status' | 'result' | 'reason'> | null): Reason | null {
  if (outcome === 'failed') {
    const text = s?.result?.reason || s?.reason || `ended ${s?.status ?? 'failed'} without a pull request`;
    const by = !s?.result ? (s?.reason === GONE ? 'job folder gone' : 'no result')
      : s.result.rerun ? 'rerun'
      : [s.result.reason, s.reason].some((t) => t && SERVER_ERROR.test(t)) ? 'github 5xx'
      : MOVED.test(text) ? 'branch moved'
      : GATE_FLOOR.test(text) ? 'gate floor'
      : MERGE_QUEUE.test(text) ? 'merge queue'
      : job.conflict || CONFLICT.test(text) ? 'conflict'
      : FIXED_ELSEWHERE.test(text) ? 'fixed elsewhere'
      : CHECKS_RED.test(text) ? 'checks red' : 'other';
    return { class: by, text: by === 'rerun' && !s?.result?.reason ? `asked for a rerun: ${s?.result?.rerun ?? ''}` : text };
  }
  if (outcome === 'refused') return { class: 'refused', text: s?.reason || 'its agent refused the work' };
  if (outcome === 'timed out' || outcome === 'stalled' || outcome === 'capped') return { class: outcome === 'capped' ? 'cap' : 'out of time', text: `stopped after ${limitOf(job)}` };
  if (outcome === 'stopped') return { class: 'stopped', text: job.cancelled ? 'cancelled by cedarloom cancel' : job.moved ? job.moved : job.stopped ? 'stopped by cedarloom stop' : s?.reason || 'stopped' };
  return null;
}
// The JSON of a session provider (packages/providers/src/session/run.mts, docs/providers/session.md#choose-a-provider). cleanup refuses with exit 1 and still prints it.
const refusal = (e: unknown) => {
  const { status, stdout } = e as { status?: number; stdout?: string };
  if (status === 1 && stdout) return JSON.parse(stdout);
  throw e;
};
export function provider(name: string, ...args: string[]) {
  const [file, lead] = registered('session', name);
  if (args[0] === 'continue') uncut();
  try { return JSON.parse(exec(file, [...lead, ...args])); } catch (e) { return refusal(e); }
}
// provider without holding the loop, as a worker's start and continue take, which can fetch and set up a worktree.
export async function providerBeside(name: string, ...args: string[]) {
  const [file, lead] = registered('session', name);
  if (args[0] === 'start' || args[0] === 'continue') uncut();
  try { return JSON.parse(await execBeside(file, [...lead, ...args])); } catch (e) { return refusal(e); }
}
// The host limit for one more start on build's candidates whose agent runs a worker in workerPermissionMode, in the order routed()
// gives by each agent's urgency, without the agents at their usage limit (limits.json): critical work keeps the first candidate and those
// the bench shows within MARGIN of it, the first going first, and a retry the first alone, so without another such candidate
// they wait for that agent's reset. candidate is the first one with room, which startWorker starts, and room its usage room in percent (null: unknown). An open machine incident holds every start. While a red default
// branch's fix goes first (redWaits), nothing but a red fix (fix) starts. A start it holds goes into hostWaits, which stops Kaizen's
// own run (pollKaizen). judge keeps the candidates of every agent, as a judge runs as no worker.
// The usage room in percent a background start needs (a schedule or merges trigger's run): one at or below it waits.
export const MIN_ROOM = 30;
export function admitted(poll: Poll, role: Role) {
  const room = hostRoom(poll, role);
  if (!room.fits) poll.hostWaits.add(room.line);
  return room;
}
// The candidates critical work may start on, of usable: the first, and each other one bench.jsonl shows within MARGIN of
// it (withinMargin); the first alone where the file cannot be read or judged.
function criticalCandidates<C extends Candidate>(usable: C[]): C[] {
  if (usable.length < 2) return usable;
  try {
    const runs = benchLines(process.env);
    return usable.filter((c, i) => i === 0 || withinMargin(runs, c, usable[0]!, MARGIN));
  } catch (e) {
    log(`bench.jsonl not read or judged, critical work keeps the first build candidate alone: ${message(e)}`, 'warn');
    return usable.slice(0, 1);
  }
}
// The open-model routes each list of open models found, asked again after ROUTES_KEPT: a route search can hold a poll up to 10 s.
const ROUTES_KEPT = 5 * 60_000;
const routesFound = new Map<string, { at: number; found: Record<string, string | null> }>();
function keptRoutes(models: string[]) {
  const key = models.join('\0');
  const kept = routesFound.get(key);
  if (kept && Date.now() - kept.at < ROUTES_KEPT) return kept.found;
  const found = openRoutes(models);
  routesFound.set(key, { at: Date.now(), found });
  return found;
}
// A graded build's candidates with OpenCode's at its place in agents: the grade's first open model a route takes (rowsOn), none where no
// route takes one. A sized or listed build names its own.
function withOpen(build: Build, cfg: Config): Candidate[] {
  if (build.grade === undefined || !cfg.agents.includes('opencode')) return build.candidates;
  const [row] = rowsOn(cfg.grades, 'opencode', build.grade as Grade, keptRoutes);
  if (!row) return build.candidates;
  const after = build.candidates.findIndex((c) => cfg.agents.indexOf(c.agent) > cfg.agents.indexOf('opencode'));
  const at = after < 0 ? build.candidates.length : after;
  return [...build.candidates.slice(0, at), { agent: 'opencode', model: row.model }, ...build.candidates.slice(at)];
}
// A failure of this computer, which says nothing of the ticket or step whose start it stops: the start waits, and a later poll tries again.
export class HostFault extends Error {}
// The reason of e, which holds a start; `status` gives it as what limits the host.
export function faulted(poll: Poll, e: HostFault): string {
  poll.machine.room = { limit: 0, limitedBy: 'fault', reason: e.message, other: null, at: Date.now() };
  return e.message;
}
// Why no worker of agent starts through session now (HostFault), asked before a run of a ticket begins; else null.
function faultOf(poll: Poll, session: string, agent: Agent): string | null {
  try { pluginArgs(capabilitiesOf(session, agent)); return null; } catch (e) {
    if (e instanceof HostFault) return faulted(poll, e);
    throw e;
  }
}
export function hostRoom(poll: Poll, role: Role) {
  const { build, risk = role.critical ? 'critical' : 'high', noModelServer = false, fix = false, critical = false, retry = false, judge = false, override = false } = role;
  const alone = critical || retry;
  if (poll.machine.incident) return { limit: 0, fits: false, limitedBy: 'ceiling' as const, line: 'machine incident', candidate: null, room: null, role };
  const { cfg } = poll;
  if (poll.redWaits.size && !fix) return { limit: 0, fits: false, limitedBy: 'ceiling' as const, line: `the fix of red ${[...poll.redWaits].join(', ')} goes first`, candidate: null, room: null, role };
  // Pure eligibility check (no server started here): low and medium jobs prefer a model server while one is free; high and critical jobs
  // never run on one. The model server starts right before startWorker, in resolveRoomBeforeStart().
  const servers = cfg.modelServers;
  const serverPlan = planServer({
    risk,
    candidates: build.candidates,
    servers,
    pools: poll.serverPools,
    busy: busyServers(poll),
    noModelServer: Boolean(noModelServer || fix || critical || retry || judge),
  });
  if (serverPlan.eligible) {
    // The worker runs on this machine: its worker cap, memory, load and disk hold it as any other; the model server spends no usage.
    const host = local(poll, measure(DIR, [], () => hostReadings(accountsMap(cfg.accounts))), []);
    if (!host.fits) return { ...host, room: null, role };
    return { limit: 1, fits: true, limitedBy: null, line: `${serverPlan.server} model server candidate eligible`, candidate: serverPlan.candidate, serverPlan, room: null, role };
  }
  const hosted = hostedCandidates(build.candidates, servers);
  // An agent that refused a worker's start or work gets none while its refusal holds (expireRefusals).
  // Per-risk build lists spread across every listed model of that risk level; a flat list keeps critical on the first candidate or
  // one within MARGIN of it (withinMargin), and a retry keeps the first alone.
  const pool = !judge && !runs('opencode', cfg.workerPermissionMode) ? hosted : withOpen({ ...build, candidates: hosted }, cfg);
  const usable = pool.filter((c) => judge || runs(c.agent, cfg.workerPermissionMode));
  const candidates = (retry ? usable.slice(0, 1) : critical && !build.byRisk ? criticalCandidates(usable) : usable).filter((c) => !poll.refused.has(c.agent));
  const refused = poll.refused.size ? `, as ${[...poll.refused].map(([agent, { why }]) => `${agent} (${why})`).join(', ')} refused a worker (a refused start holds an hour, refused work until the watcher restarts)` : '';
  // Nothing can start: held before a clone is made.
  if (!candidates.length) return { limit: 0, fits: false, limitedBy: 'ceiling' as const, line: alone && usable[0] ? `${retry ? `a retry starts on ${usable[0].agent} alone, which` : `critical work starts on ${usable[0].agent} or a candidate within the bench margin, and those`} refused a worker (a refused start holds an hour, refused work until the watcher restarts): ${poll.refused.get(usable[0].agent)?.why ?? ''}` : `models.build names no candidate whose agent runs a worker in workerPermissionMode ${cfg.workerPermissionMode}: Codex, Antigravity and OpenCode run in auto and bypassPermissions only${refused}`, candidate: null, room: null, role };
  // A model override starts on its own candidates or waits for their room: no fallback below it.
  const fallback = !override && cfg.models.fableFallback && cfg.models.fableFallback !== 'wait' && !poll.refused.has(cfg.models.fableFallback.agent) && (judge || runs(cfg.models.fableFallback.agent, cfg.workerPermissionMode)) ? cfg.models.fableFallback : undefined;
  const agentsToMeasure = [...new Set([...candidates.map((c) => c.agent), ...(fallback ? [fallback.agent] : [])])];
  const now = Date.now();
  const read = measure(DIR, agentsToMeasure, () => hostReadings(accountsMap(cfg.accounts)));
  // A start that passes --account (pickedAccountOf) runs on another account while the signed-in one is held.
  const picks = (agent: Agent) => !judge && cfg.sandbox === 'none' && capabilitiesOf(role.session ?? cfg.session, agent).account;
  const limits = readJson<Record<string, string>>(LIMITS, {});
  const { usage, paused, held, settled } = heldBy(signedInOnly(read.usage, (agent) => (accountsMap(cfg.accounts)?.[agent] ?? 'signed-in') === 'signed-in'), Object.fromEntries(Object.entries(limits).map(([k, t]) => [k, Date.parse(t)])), now, picks);
  if (settled.length) writeJson(LIMITS, Object.fromEntries(Object.entries(limits).filter(([k]) => !settled.includes(k))));
  const measured = { ...read, usage };
  const quiet = (h: Agent) => poll.noResult?.get(h)?.until ?? 0;
  let order: Candidate[];
  let skipWhy = '';
  const hasFable = candidates.some((c) => c.agent === FABLE.agent && c.model.toLowerCase() === FABLE.model);
  // An override goes by its models' own quota buckets too, so a model at its limit holds it (pickModel).
  if (build.byRisk || hasFable || override) {
    const allowed = candidates.filter((c) => quiet(c.agent) <= now);
    const levelsMap = Object.fromEntries(RISKS.map((r) => [r, r === risk ? allowed : hostedCandidates(cfg.models.levels?.build[r]?.candidates ?? [], servers)])) as Record<Risk, Candidate[]>;
    const runningMap: Partial<Record<Agent, Record<string, number>>> = {};
    for (const a of agentsToMeasure) runningMap[a] = runningByAccount(poll, a);
    const picked = pickModel({ risk, levels: levelsMap, usage: measured.usage, lines: cfg.usage.lines, paused, fableFallback: fallback ?? 'wait', started: poll.started as Record<string, number>, runningByAccount: runningMap, now });
    order = picked.ordered.map((o) => o.candidate).filter((c) => quiet(c.agent) <= now);
    skipWhy = picked.skipped.map((s) => s.reason).join(', ');
  } else {
    order = unpaused(routed(candidates, { graded: build.grade !== undefined, critical: alone && candidates[0] === usable[0], usage: measured.usage, started: poll.started, now }), paused, now).filter((c) => quiet(c.agent) <= now);
  }
  if (!order.length) {
    const why = [...new Set(candidates.map((c) => c.agent))].flatMap((h) => ((paused[h] ?? 0) > now ? [`${h} at its usage limit until ${new Date(paused[h] as number).toISOString()}${held[h]?.length ? ` (account ${held[h].join(', ')})` : ''}`] : quiet(h) > now ? [`${h} after ${NO_RESULT_ENDS} workers in a row without a result until ${new Date(quiet(h)).toISOString()}`] : []));
    return { limit: 0, fits: false, limitedBy: 'ceiling' as const, line: `${override ? `the model override (${candidates.map(described).join(' or ')}) waits for usage room, with no fallback: ` : ''}no agent starts: ${why.length ? why.join(', ') : skipWhy || 'every candidate is at its usage limit'}`, candidate: null, room: null, role };
  }
  const decision = local(poll, measured, order);
  // A role without a session is checked at its start alone (startWorker), which knows the repository's.
  const fault = decision.candidate && !judge && role.session !== undefined ? faultOf(poll, role.session, decision.candidate.agent) : null;
  if (fault !== null) return { limit: 0, fits: false, limitedBy: 'fault' as const, line: fault, candidate: null, room: null, role };
  return { ...decision, room: decision.candidate ? roomOf(measured.usage, decision.candidate) : null, role, usage: measured.usage };
}
// The running workers. Jobs are kept in start order: a follow-up that replaced a stopped worker on the same pull request counts in its
// place, while the steps a flow run runs at the same time, in parallel branches or on targets, count each. A job that waits after its
// usage limit runs on no agent: it counts only where limited is set.
export function runningWorkers({ jobs, running }: Pick<Poll, 'jobs' | 'running'>, limited = false): Job[] {
  const held = new Map<string, Job>();
  for (const j of jobs) if (!j.handled && (limited || !j.limited) && !j.waitedOut && j.agent && running.has(live(j))) held.set(JSON.stringify([live(j), j.flow?.step, j.flow?.branchPath, j.flow?.target]), j);
  return [...held.values()];
}
// The worker slots taken: each slot of running, and each worker of a flow run past the first, which share the run's; one that waits
// after its usage limit keeps its own until it is set aside.
export function slotsTaken(poll: Pick<Poll, 'jobs' | 'running'>): number {
  const workers = runningWorkers(poll, true).filter((j) => j.flow);
  return poll.running.size + workers.length - new Set(workers.map(live)).size;
}
// The running workers on each agent.
export function workersByAgent(poll: Pick<Poll, 'jobs' | 'running'>): Partial<Record<Agent, number>> {
  const byAgent: Partial<Record<Agent, number>> = {};
  for (const { agent } of runningWorkers(poll)) if (agent) byAgent[agent] = (byAgent[agent] ?? 0) + 1;
  return byAgent;
}
// The workers at work. A slot alone is none: a flow run between its steps, a worker waiting for its owner, a taken task. Nor is a
// follow-up paused for a busy machine, which would else hold every start until it resumes; a second paused one counts, so no pile of
// them grows that resumes together.
export function atWork({ jobs, running, waiting, claimed }: Pick<Poll, 'jobs' | 'running' | 'waiting' | 'claimed'>): number {
  const busy = jobs.filter((j) => !j.handled && !j.limited && running.has(live(j)) && !waiting.has(live(j)) && !isTaken(j));
  return busy.length - (busy.some((j) => j.paused) ? 1 : 0) + (claimed ? 1 : 0);
}
// The host's room for the first of order that fits (capacity): its worker cap, memory, load, disk and each candidate's usage.
function local<C extends Candidate>(poll: Poll, measured: Measured, order: C[]) {
  const { cfg } = poll;
  // A number replaces the "auto" ceiling, as host.json's maxWorkers does; an invalid host.json (config null) still starts nothing.
  const config = typeof cfg.maxWorkers === 'number' && measured.config ? { ...measured.config, maxWorkers: cfg.maxWorkers } : measured.config;
  const byAgent = workersByAgent(poll);
  // A reserve counts while its job may still run: not handled and not waiting after its usage limit.
  const jobs = poll.jobs.filter((j) => !j.handled && !j.limited).map((j) => j.job);
  const decision = capacity({ folder: DIR, working: slotsTaken(poll), active: atWork(poll), byAgent, lines: cfg.usage.lines, diskFloor: DISK_FLOOR, candidates: order, jobs }, { ...measured, config });
  const { limit, limitedBy, reason, other } = decision;
  poll.machine.room = { limit, limitedBy, reason, other, at: Date.now() };
  return decision;
}
// Called right before startWorker (after scope, label, trust, regenerate and fresh risk checks pass): a low or medium job planned for a model
// server takes it where it answers, holds while it starts, and goes to its level's models on no server where it failed.
export function resolveRoomBeforeStart(poll: Poll, room: ReturnType<typeof hostRoom>, role: Role): { fits: boolean; line: string; candidate: AnyCandidate | null; role: Role; usage?: Usage; modelServer?: string } {
  if (!('serverPlan' in room) || !room.serverPlan) return room;
  if (role.risk === undefined || !belowHigh(role.risk) || role.noModelServer) {
    return admitted(poll, { ...role, noModelServer: true });
  }
  const { server } = room.serverPlan;
  const pool = poll.serverPools[server]!;
  const provisioned = provisionServer({ plan: room.serverPlan, pool, ensure: (model) => ensureServer(pool, server, model) });
  if (provisioned.ok === 'wait') {
    pool.waiting += 1;
    return { fits: false, line: `waits: ${provisioned.reason}`, candidate: null, role };
  }
  if (provisioned.ok) {
    return { fits: true, line: `${server} model server ready`, candidate: provisioned.candidate, modelServer: server, role };
  }
  log(`${server}: model server unavailable, falling back to the next model of its level: ${provisioned.reason}`, 'warn');
  // The failed server cools down, so the next plan takes another free server, else a model on none.
  return resolveRoomBeforeStart(poll, admitted(poll, role), role);
}
// Capabilities per session provider and agent, read once per watcher run; a provider that does not answer fails its starts.
const capabilities = new Map<string, Capabilities>();
export function capabilitiesOf(name: string, agent: Agent): Capabilities {
  const k = `${name}\0${agent}`;
  const cached = capabilities.get(k);
  if (cached) return cached;
  try {
    const caps = parseCapabilities(provider(name, 'capabilities', '--agent', agent));
    capabilities.set(k, caps);
    return caps;
  } catch (e) {
    throw new HostFault(`session provider ${escaped(name)} did not answer capabilities for ${agent}: ${message(e)}`);
  }
}
// The worker options of a start or continue: --permission-mode only when the provider's capabilities allow it.
export const workerArgs = (candidate: AnyCandidate, mode: string, caps: Capabilities) => ['--agent', candidate.agent, ...(caps.permissionMode ? ['--permission-mode', mode] : []), '--model', candidate.model, ...(candidate.effort === undefined ? [] : ['--effort', candidate.effort])];
// The --plugins option of a start or continue: verified agent plugin folders from approved extensions, or none where capabilities disallow it.
export function pluginArgs(caps: Capabilities): string[] {
  if (!caps.plugins) return [];
  let dirs: string[];
  try { dirs = approvedAgentPlugins(); } catch (e) { throw new HostFault(`the agent plugins of the extensions were not loaded: ${message(e)}`); }
  return dirs.length ? ['--plugins', JSON.stringify(dirs)] : [];
}
// The sandbox a job of provider runs in for the config's sandbox, as its --sandbox option names it (sandboxArgs), else none.
export const sandboxOf = (provider: string, sandbox: string) => sandboxArgs(provider, sandbox)[1] ?? 'none';
// The --sandbox option of provider for the user config's sandbox: the plain provider requires it; the terminal one takes srt on Linux
// (sandboxSessionWhy); no other provider takes it, and a job is not started or continued outside the sandbox the config names.
export const sandboxArgs = (provider: string, sandbox: string) => {
  if (provider === 'plain') return ['--sandbox', sandbox];
  if (sandbox === 'none') return [];
  const why = sandboxSessionWhy(sandbox, provider);
  if (why) throw new Error(`sandbox ${why}, and this job runs on ${escaped(provider)}`);
  return ['--sandbox', sandbox];
};
// Live running workers per account id for agent, counted as byAgent in hostRoom.
function runningByAccount(poll: Poll, agent: Agent): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const j of runningWorkers(poll)) if (j.agent === agent && j.account) counts[j.account] = (counts[j.account] ?? 0) + 1;
  return counts;
}
// Picks the account for a start or continue through the agent's accounts provider when the session provider supports --account and
// sandbox is none.
export function pickedAccountOf(poll: Poll, candidate: Candidate, usage: Usage | undefined, caps: Capabilities): PickedAccount | null {
  if (!caps.account || poll.cfg.sandbox !== 'none' || usage?.state !== 'on') return null;
  const reading = usage.agents.find((h) => h.agent === candidate.agent);
  return pickAccount(candidate.agent, reading, accountsMap(poll.cfg.accounts), {
    model: candidate.model,
    lines: poll.cfg.usage.lines[candidate.agent],
    now: Date.now(),
    running: runningByAccount(poll, candidate.agent),
  });
}
// Passes --account <id> and the accounts provider that picked it only for a non-active picked account: the active one is Claude Code's own
// login, so plain claude runs on it directly, while its account id is still recorded on the job for concurrent spreading.
export const accountArgs = (picked: PickedAccount | null) => (picked && !picked.active ? ['--account', picked.id, '--accounts-provider', picked.provider] : []);
// The section a brief gets, before its limits, when its run continues in the worktree of capped (cappedRun), or a flow run's step
// continues its asked worker (queueFlowSteps). Its start head is the
// capped run's, so its recheck also reads the commits that run pushed before its own review. merge: the base commit a conflict's new
// worktree would start mid-merge of, which continue does not merge in.
const continuesCapped = (branch: string, capped: Pick<Job, 'head' | 'waitedOut' | 'flow'>, merge?: { base: string; commit: string }) => capped.flow ? `## Continued step\n\nYou continue step \`${capped.flow.step}\` in the worktree of its earlier worker, which stopped to ask the owner a question: the question and the owner's answer are the newest entries of the Thread above. Keep that worker's work in the worktree and finish the step.` : `## ${capped.waitedOut ? 'Set-aside' : 'Capped'} run\n\nYou do not run at \`origin/${branch}\`: you continue in the worktree of the earlier run on this pull request, which the watcher ${capped.waitedOut ? 'set aside past its wait limit' : 'stopped at its usage cap'}. It holds that run's commits not yet pushed and its uncommitted edits, and may be behind \`origin/${branch}\`, which the watcher fetched. Keep that work: finish and commit it, merge \`origin/${branch}\` in when it moved (never rebase), and go on with the steps above. ${merge ? `The watcher merged nothing into this worktree, so it need not be mid-merge as the Merge conflict step says, and that step's "merge nothing more" does not hold for this one merge: once that run's work is committed, merge ${merge.commit} (\`origin/${merge.base}\`) in when \`git merge-base --is-ancestor ${merge.commit} HEAD\` fails, resolve its conflicts and commit the merge as that step says. The files under Merge conflicts come from \`origin/${branch}\`, not this worktree: take this merge's conflicts from \`git status\`. ` : ''}${capped.head ? `Your start head is ${capped.head}, the earlier run's.` : 'Your start head stays the one the steps name.'}`;
// The experimental container sandbox lines this watcher process logged, once each.
const experimentalSandboxLogged = new Set<string>();
// Starts a worker through the user config's session provider with text and its limits (limitsBlock) as its brief, passing the start
// options the provider's capabilities allow (permissionMode, terminalCommand, worktreesBesideClone, plugins) on the build candidate admitted() picked (room), and records it with its
// agent, role and own usage caps in jobs.json; the brief names the caps in force, the owner's cap of its task applied (caps.mts). With
// capped (cappedRun), the worker continues in that run's worktree through its provider's continue, with the continuesCapped section in
// its brief; a continue that fails (a provider without it, say), other than a refusal (exit 3) or one whose old processes may still run (exit 4), is logged and the worker starts from
// origin, while the capped run keeps its worktree; a flow run's step worker's throws, as its run's worktree is the capped run's. merge: the commit of origin's base branch that the provider's start merges into the
// new worktree (--merge); a continued run merges it in itself. A flow run's step (job.flow) starts in job.worktree, the run's worktree
// (--worktree), on a provider with the worktree capability, else it throws; a hand-off step (job.flow.handOff) starts on its branch on
// origin instead, in a worktree its provider makes. Until the provider's start ends, a stand-in job (starting) holds its slot, agent and
// memory, so the starts beside it see it as running. reads: the folders of earlier flow steps' outputs the worker reads (--read), on a
// provider with the read capability, else it throws.
export async function startWorker(clone: string, text: string, job: Omit<Job, 'job' | 'started' | 'sessionProvider'>, base: string | undefined, { candidate, role, usage, modelServer, reads = [] }: { candidate: AnyCandidate | null; role: Role; usage?: Usage; modelServer?: string; reads?: string[] }, poll: Poll, capped: Job | null = null, merge?: { base: string; commit: string }): Promise<Job> {
  if (!candidate) throw new Error('no build candidate has room');
  mkdirSync(join(DIR, 'briefs'), { recursive: true, mode: 0o700 });
  const id = `starting-${randomUUID()}`;
  // Two steps of a flow run may start on one branch at once.
  const file = join(DIR, 'briefs', `${job.repo.replaceAll('/', '-')}-${job.branch.replaceAll('/', '-')}-${id}.md`);
  // An unreadable tasks.jsonl starts the worker without caps, as one below 10 ended jobs of its kind.
  const on = onOf(poll.cfg.caps);
  let caps: Metrics = {};
  let events: Event[] = [];
  try { events = readTasks(TASKS); caps = capsOf(events, kindOf(job), on); } catch (e) { log(`${job.repo}: tasks.jsonl not read, ${job.branch} starts without a usage cap: ${message(e)}`, 'warn'); }
  // A worker's stall minutes, their start value where tasks.jsonl was not read.
  const stall = poll.cfg.caps.progress ? stallOf(events, kindOf(job)) : undefined;
  const owner = capOf(readCaps(), job, poll.jobs);
  // The time before the provider's start, so the brief's stop time is never later than the one counted from the recorded start.
  const limits = limitsBlock({ ...job, ...(stall === undefined ? {} : { stall }) }, Date.now(), applied(owner, caps, on), owner);
  const write = (into: Job | null) => writeFileSync(file, `${text.trimEnd()}\n\n${into ? `${continuesCapped(job.branch, into, merge)}\n\n` : ''}${limits}`);
  write(capped);
  try {
    const { terminalCommand, worktreesBesideClone } = poll.cfg;
    let sessionProvider = sessionOf(poll.cfg.watch, job.repo, poll.cfg.session);
    // A session tree first sampled from here on can be this worker's (reserved).
    const begun = Date.now();
    let started: { job: string; worktree?: unknown; head?: string } | null = null;
    let picked: PickedAccount | null = null;
    // A take of its task that landed since the poll read the takes holds the start: checked right before each provider call, after the
    // reads that prepare it.
    const fence = () => { if (takeMoved(poll.takes, keysOf(job, poll.jobs))) throw new Error('skip: taken'); };
    const holding = <T,>(account: PickedAccount | null, start: () => Promise<T>) => {
      const now = new Date(begun).toISOString();
      return standingIn(poll, { ...job, job: id, starting: true, sessionProvider, agent: candidate.agent, model: candidate.model, role, launched: now, started: now, ...(account ? { account: account.id } : {}) }, begun, start);
    };
    if (capped && !modelServer) {
      const at = `${job.repo}${job.pr === undefined ? ` ${job.branch}` : `#${job.pr}`}`, was = capped.waitedOut ? 'set-aside' : capped.flow ? 'asked' : 'capped';
      let cappedCaps: Capabilities | null = null;
      try {
        cappedCaps = capabilitiesOf(capped.sessionProvider, candidate.agent);
      } catch (e) {
        if ((e as { status?: unknown }).status === 3 || capped.flow) throw e;
        log(`${at}: ${was} worker ${capped.job} not continued, the next worker starts from origin: ${message(e)}`, 'warn');
        write(null);
      }
      if (cappedCaps) {
        const cappedPlugins = pluginArgs(cappedCaps);
        fence();
        try {
          const cappedPicked = pickedAccountOf(poll, candidate, usage, cappedCaps);
          const out = await holding(cappedPicked, () => providerBeside(capped.sessionProvider, 'continue', capped.job, '--brief-file', file, ...workerArgs(candidate, poll.cfg.workerPermissionMode, cappedCaps), ...cappedPlugins, ...accountArgs(cappedPicked), ...sandboxArgs(capped.sessionProvider, poll.cfg.sandbox))) as { job: string; worktree?: unknown; aside?: unknown; left?: unknown };
          // Its start head stays the capped run's, which its brief names, so a run continued again names it too.
          started = { ...out, ...(capped.head === undefined ? {} : { head: capped.head }) };
          sessionProvider = capped.sessionProvider;
          picked = cappedPicked;
          capped.continued = true;
          log(`${at}: worker ${out.job} continues in the worktree of ${was} worker ${capped.job}${leftOf(out)}`);
        } catch (e) {
          // Exit 4: a process the old worker left may still run, so no other worker starts beside it: the next poll tries again.
          const { status } = e as { status?: unknown };
          if (status === 3 || status === 4 || capped.flow) throw e;
          log(`${at}: ${was} worker ${capped.job} not continued, the next worker starts from origin: ${message(e)}`, 'warn');
          write(null);
        }
      }
    }
    if (!started) {
      const caps = capabilitiesOf(sessionProvider, candidate.agent);
      const handOff = job.flow?.handOff;
      const given = job.flow && !handOff ? job.worktree : undefined;
      if (job.flow && !handOff && (given === undefined || !caps.worktree)) throw new Error(`session provider ${escaped(sessionProvider)} cannot start a worker in the worktree its caller made (no worktree capability)`);
      if (reads.length && !caps.read) throw new Error(`session provider ${escaped(sessionProvider)} cannot give a worker an earlier step's output to read (no read capability)`);
      fence();
      const account = picked = pickedAccountOf(poll, candidate, usage, caps);
      started = await holding(account, () => providerBeside(sessionProvider, 'start', '--repo', clone, '--branch', handOff?.branch ?? job.branch, ...(base === undefined ? [] : ['--base', base]), ...(merge === undefined ? [] : ['--merge', merge.commit]), ...(given === undefined ? [] : ['--worktree', given]), '--brief-file', file, ...workerArgs(candidate, poll.cfg.workerPermissionMode, caps),
        ...(caps.terminalCommand && terminalCommand ? ['--terminal-command', JSON.stringify(terminalCommand)] : []),
        ...(caps.worktreesBesideClone && worktreesBesideClone && given === undefined ? ['--worktrees-beside-clone'] : []),
        ...reads.flatMap((folder) => ['--read', folder]),
        ...pluginArgs(caps), ...accountArgs(account), ...sandboxArgs(sessionProvider, poll.cfg.sandbox))) as { job: string; worktree?: unknown };
    }
    if (sessionProvider === 'plain' && CONTAINER_SANDBOXES.includes(poll.cfg.sandbox) && agent(candidate.agent).token?.experimental) {
      const marked = `${poll.cfg.sandbox}: ${candidate.agent} workers in a container sandbox are experimental, untested live to a commit`;
      if (!experimentalSandboxLogged.has(marked)) { log(marked, 'warn'); experimentalSandboxLogged.add(marked); }
    }
    const record: Job = { ...job, job: started.job, sessionProvider, sandbox: sandboxOf(sessionProvider, poll.cfg.sandbox), agent: candidate.agent, model: candidate.model, ...(candidate.effort === undefined ? {} : { effort: candidate.effort }), ...(picked ? { account: picked.id } : {}), role, launched: new Date(begun).toISOString(), started: new Date().toISOString(), version: VERSION, ...(Object.keys(caps).length ? { caps } : {}), ...(stall === undefined ? {} : { stall }), ...(overrides(owner, on) ? { overridden: true as const } : {}), ...(typeof started.worktree === 'string' && started.worktree ? { worktree: started.worktree } : {}), ...(started.head === undefined ? {} : { head: started.head }) };
    if (capped?.waitedOut) {
      if (!commitWaitedOutContinuation(poll.jobs, capped, record, () => { capped.handled = true; endWaits(capped, Date.now()); })) {
        delete capped.continued;
        try {
          provider(sessionProvider, 'stop', started.job);
        } catch (e) {
          log(`${job.repo}#${job.pr}: cancelled set-aside continuation ${started.job} not stopped, kept for retry: ${message(e)}`, 'warn');
          poll.jobs.push({ ...record, stopped: true, cancelled: true, outcome: true });
          writeJobs(poll.jobs);
        }
        throw new Error(`set-aside worker ${capped.job} was cancelled before continuation committed`);
      }
    } else {
      poll.jobs.push(record);
      writeJobs(poll.jobs);
    }
    if (modelServer) poll.serverPools[modelServer]!.activeJob = record.job;
    poll.started[candidate.agent] = (poll.started[candidate.agent] ?? 0) + 1;
    const bucket = bucketKeyOf(usage ?? { state: 'off', why: '' }, candidate);
    if (bucket !== candidate.agent) poll.started[bucket] = (poll.started[bucket] ?? 0) + 1;
    reserved(DIR, begun, record.job);
    runStarted(record, kindOf(record), poll.jobs, poll.takes);
    return record;
  } catch (e) {
    // Exit 3: the agent refused the worker's mode for its account, its CLI's version or a start without the CedarLoom hooks, or the sandbox cannot run it. The next start takes the next candidate; no attempt was counted.
    if ((e as { status?: unknown }).status === 3 && !modelServer) poll.refused.set(candidate.agent, { why: message(e), at: Date.now() });
    throw e;
  } finally {
    rmSync(file, { force: true });
  }
}
// A start in a repository whose providers the guard does not cover (unguarded), or whose host has not answered (late), is held with that reason.
export const queue = (poll: Poll, s: Omit<Queuing, 'priority' | 'tier' | 'age' | 'run'> & { tier?: number; age?: string }, run: Queuing['run']) => {
  const open = poll.unguarded.get(s.repo.toLowerCase()) ?? (poll.late?.has(s.repo.toLowerCase()) ? 'held: its repository host has not answered yet' : null);
  poll.starts.push({ tier: 0, age: '', ...s, priority: priorityOf(poll.cfg.watch, s.repo, poll.committed.get(s.repo.toLowerCase())), run: open === null ? run : (hold) => hold(open) });
};
// A row of order.json; source: where a start came from, a ready issue's from the owner's queue or the ready label; issue: a ready
// start's issue as the queue writes it (owner/repo#12, PROJ-12), null for any other start.
const row = ({ start: s, held }: { start: Queuing; held: string | null }) => ({ class: s.work, source: s.work !== 'ready' ? s.work : sourceOf(s), repo: s.repo, number: s.number ?? null, issue: s.work === 'ready' ? s.at : null, title: s.title, priority: s.priority, held });
// The starts whose session provider has not answered yet: the watcher ends only after them, as a worker nothing recorded would run on (loop.mts).
export const starting = new Set<Promise<void>>();
// Starts what the poll queued in the one start order (order.mts) across all repositories: each start checks its room as it comes, so
// one earlier in the order takes a free slot first, and a held one logs once per reason the start before it in the order, which it waits
// behind. The checks run one after the other, the session providers' starts beside each other, and it ends once all have. After a rate limit, or while the GitHub budget is kept, the rest wait for the next poll, as a start reads GitHub; a ready issue's read is due again then. Writes
// the order with each start's hold to order.json, after those of an earlier call in this poll. The ready source that did not start the last ready worker (lastReady) goes first.
export async function startAll(poll: Poll): Promise<void> {
  let before: string | undefined;
  const idle = new Set<Queuing>();
  // Why each start did not go through, also one that its provider's answer says.
  const held = new Map<Queuing, string>();
  // The repositories with work in hand, what maxOpenPullRequests counts; within a poll that only grows.
  const busy = new Set<string>();
  const inHand = ({ repo }: Queuing) => {
    if (!busy.has(repo) && scopesOf(poll, repo).some((s) => s.name === `repo ${repo}` && s.open + s.starting > 0)) busy.add(repo);
    return busy.has(repo);
  };
  const ran = startInOrder(poll.starts, (s) => {
    poll.beat?.();
    const behind = before;
    let failed = false;
    const hold = (why: string, kind: Hold | null = s.work === 'red' ? 'merges' : 'start') => {
      held.set(s, why);
      if (poll.seen.get(s.at) !== why) log(`${s.at}: ${why}${behind ? `, behind ${behind}` : ''}`, 'info', kind);
      // An issue's first hold in this watcher run starts its queued phase (tasks.mts takes the first); its claim clears seen. Task records
      // hold the repository's own issues only, so an outside tracker's (at names that tracker) records none.
      if (s.work === 'ready' && s.number !== undefined && s.at === `${s.repo}#${s.number}` && !poll.seen.has(s.at)) record({ event: 'queued', at: new Date().toISOString(), repo: s.repo, issue: s.number, pr: null }, s.at);
      poll.seen.set(s.at, why);
    };
    const fail = (e: unknown) => {
      failed = true;
      held.set(s, message(e));
      note(poll, s.at, message(e), 'error');
    };
    if (budget.paused()) {
      if (s.work === 'ready') poll.issuesRead.delete(s.queued === undefined ? s.repo.toLowerCase() : QUEUE_READ);
      hold(`held: GitHub calls paused ${budget.why()}, it waits for the next poll`);
    } else try {
      const going = s.run((why, notHeld) => { if (notHeld === null) hold(why, null); else hold(why); }, () => idle.add(s));
      if (going) {
        const settled = going.catch(fail).finally(() => starting.delete(settled));
        starting.add(settled);
      }
    } catch (e) { fail(e); }
    if (idle.has(s) && !held.has(s)) return null;
    if (!held.has(s) && !failed && s.work === 'ready') poll.lastReady = sourceOf(s);
    before = s.at;
    return held.get(s) ?? null;
  }, poll.lastReady === 'queue' ? 'label' : 'queue', inHand);
  await Promise.all(starting);
  try { writeJson(ORDER, (poll.ran = [...(poll.ran ?? []), ...ran.filter((r) => !idle.has(r.start)).map(({ start }) => ({ start, held: held.get(start) ?? null }))]).map(row)); } catch (e) { note(poll, 'order', `not written: ${message(e)}`, 'error'); }
}
// Each repository's use, by its name in lower case: its workers (the cap's slots), and of them those starting, without a pull request
// yet, which count as open: a slot under a branch that no open pull request has as its head.
// While its repository has no read (scoped), a slot under a pull request counts as starting too, as nothing else counts that pull
// request as open. only: the slots counted, by their key (live).
function usage(poll: Poll, only: (k: string) => boolean = () => true): Map<string, { workers: number; starting: number }> {
  const use = new Map<string, { workers: number; starting: number }>();
  const add = (repo: string, starting: boolean) => {
    const u = use.get(repo) ?? { workers: 0, starting: 0 };
    u.workers += 1;
    if (starting) u.starting += 1;
    use.set(repo, u);
  };
  for (const k of poll.running) {
    if (!only(k)) continue;
    const [, repo = '', by, rest = ''] = /^([^#@]*)([#@])(.*)$/.exec(k) ?? [];
    add(repo, by === '@' ? !poll.scoped.get(repo)?.heads.includes(rest) : !poll.scoped.has(repo));
  }
  return use;
}
// A scope's caps of its limits: none on its workers where they are auto.
const scopeCaps = ({ maxWorkers, maxOpenPullRequests }: Limits) => ({ ...(maxWorkers === 'auto' ? {} : { maxWorkers }), maxOpenPullRequests });
// repo's areas that set a limit, each a scope that counts the workers and the workers' open pull requests whose files fall in it: a
// pull request's changed files, a flow run's without a pull request the files its issue names. named: only the areas of a ready issue's files.
export function areaScopes(poll: Poll, repo: string, named?: string[]): (Scope & { area: string })[] {
  const own = poll.scoped.get(repo.toLowerCase())?.limits ?? limitsOf(poll.cfg.watch, repo, poll.cfg.maxOpenPullRequests).repo;
  const areas = areasOf(poll.cfg.watch, repo);
  const mine = named && inAreas(named, areas);
  const changed = (k: string) => poll.prFiles.get(k)?.files ?? poll.runFiles.get(k) ?? [];
  return areas.filter((a) => Object.keys(a.limits).length && (!mine || mine.includes(a.name))).map((a) => {
    const holds = (k: string) => inAreas(changed(k), areas).includes(a.name);
    const u = usage(poll, holds).get(repo.toLowerCase()) ?? { workers: 0, starting: 0 };
    const open = (poll.scoped.get(repo.toLowerCase())?.mine ?? []).filter((pr) => !hasLabel(pr, labelsOf(repo).needsHuman) && holds(key(repo, pr.number))).length;
    return { area: a.name, name: `area ${a.name}`, ...scopeCaps({ ...own, maxWorkers: 'auto', ...a.limits }), ...u, open };
  });
}
// repo's scopes, each with its limits and use: the host, its owner and itself; with named, a ready issue's files, also their areas
// that set a limit (areaScopes).
function scopesOf(poll: Poll, repo: string, use = usage(poll), named?: string[]): Scope[] {
  const owner = repo.split('/')[0] ?? '';
  const of = (match: (k: string) => boolean) => {
    const u = { workers: 0, starting: 0, open: 0 };
    for (const [k, n] of use) if (match(k)) { u.workers += n.workers; u.starting += n.starting; }
    for (const [k, s] of poll.scoped) if (match(k)) u.open += s.mine.filter((pr) => !hasLabel(pr, labelsOf(k).needsHuman)).length;
    return u;
  };
  const limits = limitsOf(poll.cfg.watch, repo, poll.cfg.maxOpenPullRequests);
  return [
    { name: 'host', maxOpenPullRequests: poll.cfg.maxOpenPullRequests, ...of(() => true) },
    { name: `owner ${owner}`, ...scopeCaps(limits.owner), ...of((k) => k.startsWith(`${owner.toLowerCase()}/`)) },
    { name: `repo ${repo}`, ...scopeCaps(poll.scoped.get(repo.toLowerCase())?.limits ?? limits.repo), ...of((k) => k === repo.toLowerCase()) },
    ...(named ? areaScopes(poll, repo, named) : []),
  ];
}
// The limit that holds one more start in repo, or null while there is room; open: the start counts toward maxOpenPullRequests and
// maxNeedsOwner, the host's open pull requests of the watcher's workers labelled needs-human; named: a ready issue's files, whose areas'
// limits hold it too.
export const scopeHeld = (poll: Poll, repo: string, open: boolean, named?: string[]) => {
  const owned = open ? [...poll.scoped.values()].reduce((n, s) => n + s.mine.filter((pr) => hasLabel(pr, labelsOf(s.repo).needsHuman)).length, 0) : 0;
  if (open && owned >= poll.cfg.maxNeedsOwner) return `maxNeedsOwner ${poll.cfg.maxNeedsOwner} (${owned} wait for the owner)`;
  const r = scopeRoom(scopesOf(poll, repo, usage(poll), named), open);
  return r.room < 1 ? r.by : null;
};
// How long a start check stands for the host's room: ready issues, which ask for one, are read every 10 minutes.
const ROOM_KEPT = 15 * 60_000;
// Each scope's use against its limits, for `status`: the host, with the room its last start check found (null without a recent one),
// and each owner and repository with a worker or an open pull request.
export function scopesNow(poll: Poll): (Scope & { room?: Room | null })[] {
  const { at = 0, ...checked } = poll.machine.room ?? {};
  const room = Date.now() - at < ROOM_KEPT ? checked as Room : null;
  const use = usage(poll);
  const names = new Map([...poll.scoped].map(([k, s]) => [k, s.repo]));
  for (const k of use.keys()) if (!names.has(k)) names.set(k, k);
  const all = new Map<string, Scope>();
  for (const repo of names.values()) for (const s of scopesOf(poll, repo, use)) if (!all.has(s.name.toLowerCase())) all.set(s.name.toLowerCase(), s);
  // A worker that ended since the check leaves room, and then no memory holds a start.
  return [...all.values()].flatMap((s) => (s.name === 'host' ? [{ ...s, room: room && s.workers < room.limit ? { ...room, other: null } : room }] : s.workers || s.open ? [s] : []));
}
// An HTTP 5xx answer from GitHub, as gh reports it (`HTTP 502`, `HTTP/2.0 500`).
const SERVER_ERROR = /\bHTTP(?:\/[\d.]+)? 5\d\d\b/;
// How a worker that ended with status s failed outside its work, or null: it failed without a result file in its time, stalled under no
// cap, or its result or status names a GitHub 5xx. Such a failure earns its issue one retry (ends.mts retryOnce).
export const workerFailure = (job: Pick<Job, 'outOfTime' | 'stalled' | 'capped'>, s: Pick<Status, 'status' | 'result' | 'reason'>): WorkerFailure | null =>
  s.status === 'failed' && s.result === null && !job.outOfTime ? 'ended without a result file'
  : job.outOfTime && job.stalled && job.capped === undefined ? 'stalled'
  : [s.result?.reason, s.reason].some((t) => t && SERVER_ERROR.test(t)) ? 'met a GitHub 5xx' : null;
const CAUSES: WaitCause[] = ['owner', 'limit', 'unwatched', 'ci'];
// When job's run started: a continued run at its continue (begun), any other at its start.
export const runStart = (job: Pick<Job, 'started' | 'begun'>) => Date.parse(job.begun ?? job.started);
// The active time of job's run at end, in milliseconds: from its run's start to end, less its waits.
const activeOf = (job: Pick<Job, 'started' | 'begun' | 'waited'>, end: number) => Math.max(0, end - runStart(job) - within(job.waited ?? [], runStart(job), end));
// The active time and the waits per cause of job's run at end, in whole minutes, as its ended event, list and overview carry them. Its
// limit waits are the one a continued run continued from, which ends at its start (the run that stopped at its usage limit ended before
// it), and its own: one that lasts while it waits to continue, or that its stop ended, after its exit (end).
export function timesOf(job: Pick<Job, 'started' | 'begun' | 'waited'>, end: number): { active: number; waits: Record<WaitCause, number> } {
  const minutes = (ms: number) => Math.round(ms / 60_000);
  const of = (c: WaitCause) => (job.waited ?? []).filter((w) => w.cause === c && (c !== 'limit' || w.to === undefined || Date.parse(w.to) >= runStart(job)));
  const limits = of('limit');
  const limit = within(limits, 0, Math.max(end, ...limits.flatMap((w) => (w.to === undefined ? [] : [Date.parse(w.to)]))));
  return { active: minutes(activeOf(job, end)), waits: Object.fromEntries(CAUSES.map((c) => [c, minutes(c === 'limit' ? limit : within(of(c), runStart(job), end))])) as Record<WaitCause, number> };
}
// The owner waits of job's run up to end, each within its run's start and end, as its ended event carries them.
const ownerWaits = (job: Pick<Job, 'started' | 'begun' | 'waited'>, end: number): Interval[] => (job.waited ?? []).flatMap((w) => {
  const from = Math.max(Date.parse(w.from), runStart(job));
  const to = Math.min(w.to === undefined ? end : Date.parse(w.to), end);
  return w.cause === 'owner' && to > from ? [{ from: new Date(from).toISOString(), to: new Date(to).toISOString() }] : [];
});
// How long an agent whose start was refused (exit 3) gets no start: some causes pass by themselves, as a CLI update or a sandbox secret
// command that timed out, and one that holds refuses again at the next try.
const REFUSAL_MS = 60 * 60_000;
// Drops the refusals of refused that are REFUSAL_MS old at now; one of refused work (at null) stays. Returns their agents.
export function expireRefusals(refused: Memory['refused'], now: number): Agent[] {
  const gone = [...refused].filter(([, { at }]) => at !== null && now - at >= REFUSAL_MS).map(([agent]) => agent);
  for (const agent of gone) refused.delete(agent);
  return gone;
}
// Ends at at each wait of job that lasts, of cause only where given.
export function endWaits(job: Job, at: number, cause?: WaitCause) {
  for (const w of job.waited ?? []) if (w.to === undefined && (cause === undefined || w.cause === cause)) w.to = new Date(at).toISOString();
}
// Marks job stopped once its provider's stop gave out: out.stopped. A job that waits to continue after its usage limit, or one set aside,
// has no worker to stop: it ends as stopped, which replaces its limit or set-aside end. Returns whether job is stopped.
export function markStopped(job: Job, out: { stopped?: boolean }) {
  if (!out.stopped && !job.limited && !job.waitedOut) return false;
  job.stopped = true;
  endWaits(job, Date.now());
  delete job.ended;
  delete job.paused;
  if (job.limited || job.waitedOut) delete job.outcome;
  delete job.waitedOut;
  return true;
}
// The CI watch of job's run the usage scan read (spent()): its calls become the run's ci waits, in place of those an earlier read gave.
export function ciWaited(job: Pick<Job, 'started' | 'begun' | 'waited'>, watches: Interval[]) {
  job.waited = [...(job.waited ?? []).filter((w) => w.cause !== 'ci' || Date.parse(w.from) < runStart(job)), ...watches.map((w) => ({ cause: 'ci' as const, ...w }))];
}
// The block every brief ends with: the UTC minute the watcher stops job when it started at start (its
// minutes cap), its usage cap of each other metric that has one (caps: its caps in force; owner: the owner's cap of its
// task, which names the caps it set), the stall stop where job has stall minutes (stalled), and where a problem goes. A run that continues
// after its usage limit keeps this block and its cap (continueLimited); its time counts again from its own start (timesOf).
// What each token metric counts, as a brief names it.
const USES: Record<Exclude<Metric, 'minutes'>, string> = { tokens: 'tokens weighed by their price (input 1, cache writes 1.25, output 5, cache reads 0.025 to 0.1 by model)', outputTokens: 'output tokens' };
export function limitsBlock(job: Pick<Job, 'followUp' | 'conflict' | 'review' | 'flow' | 'stall'>, start: number, caps: Metrics, owner: Cap | null = null): string {
  const { minutes } = caps;
  const source = owner?.minutes !== undefined ? 'the cap the owner set for this task' : `from the active time of up to the last 50 ended ${kindOf(job)} runs`;
  return [
    '## Limits',
    '',
    minutes === undefined ? '- Time: no time limit.' : `- Time: the watcher stops you as capped after ${minutes} minutes of active time, ${source}, at ${new Date(start + minutes * 60_000).toISOString().slice(0, 16)}Z at the earliest. Time you wait for an answer, for CI checks in a foreground call on Claude Code, and time no watcher runs do not count; any other wait inside your session does. A run that continues after a usage limit gets ${minutes} minutes from its own start.`,
    ...Object.entries(caps).flatMap(([m, n]) => (m === 'minutes' ? [] : [`- Usage cap, ${NAMES[m as Metric]}: the watcher stops you as capped once your ${USES[m as Exclude<Metric, 'minutes'>]} pass ${n}, ${owner?.[m as Metric] !== undefined ? 'the cap the owner set for this task' : `1.5 times the 99th percentile of up to the last 50 ended ${kindOf(job)} runs, at least 4 times their median, rounded up`}.`])),
    ...(job.stall === undefined ? [] : [`- Stall: the watcher stops you after ${job.stall} active minutes without progress: no new commit and no change in what \`git status\` lists or in the files it lists, as during one long command or wait.`]),
    '- A problem you cannot solve: put why in `reason` in `.cedarloom/result.json`, then end.',
    '',
  ].join('\n');
}
// The active time of job's run from its last progress to end, in milliseconds: activeOf is 0 up to its run's start, so a progress of
// an earlier run, or none, counts from that start.
export const quietOf = (job: Pick<Job, 'started' | 'begun' | 'waited' | 'lastProgress'>, end: number) => activeOf(job, end) - activeOf(job, Date.parse(job.lastProgress ?? job.started));
