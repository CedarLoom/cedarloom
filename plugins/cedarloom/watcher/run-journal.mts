// The run journal of each job the watcher starts (core/journal.mts, ADR 0013): the job's run, under the job's id, on the builtin/default
// flow. Its start records the run and its step; its end records the step's end, the worker's result file, its point steps' outputs, its
// last gate log and its pull request's merge risk lines as artifacts, the verdicts of the worker's reviews and pr.before steps and the run's end, which carries the job's ended event, folded from there into tasks.jsonl. A take's claim lives in a run of its own (claimRun), as
// a take outlives the job it took. The journal records; it decides nothing, so a failed write is logged and the job goes on.
import { closeSync, constants, fstatSync, lstatSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fingerprintOf } from '../core/fingerprint.mts';
import { appendEvent, foldRunToIndexes, readJournal, readTaskGeneration, recordArtifact, reduceRun, type GateDecision, type StepOutcome, taskGeneration } from '../core/journal.mts';
import { RISKS, type PointStep, type Risk } from '../core/flow.mts';
import { resolveConfig } from '../core/config.mts';
import { hookFreeGit } from '../core/git.mts';
import { GATE_LOG, POINT_FILES, stepName, stepsHash } from '../core/point-step.mts';
import { parseVerdict, ruleHashOf, type Verdict } from '../core/verdict.mts';
import { keysOf } from './caps.mts';
import { type Job, log, message, outsideSandbox, readJson, repositoryOf, type TakesSnapshot, task, TASKS, UNSANDBOXED } from './common.mts';
import { riskSection } from './grade.mts';
import { type Level } from './log.mts';
import { type Event } from './tasks.mts';

// Where a line of the end goes: the watcher's log, or the stderr of `cedarloom cancel`.
type Say = (line: string, level: Level) => void;

export const TEMPLATE = 'builtin/default';
// A job's ended event (tasks.mts).
export type Ended = Extract<Event, { event: 'ended' }>;
// The run that holds a person's take of job (`cedarloom take`).
export const claimRun = (job: string) => `${job}.take`;
export const isTakeRun = (runId: string) => runId.endsWith('.take');
// The fence of the poll's actions on a task (keys): the task's claim generation over the take runs the poll read (takes).
const fenceOf = (takes: TakesSnapshot, keys: string[]) => ({ keys, generation: taskGeneration(takes.runs, keys), only: isTakeRun, unreadable: takes.unreadable });
// Whether a take of the task (keys) landed since the poll read takes, so its next action skips: the task's claim generation, read
// again (readTaskGeneration), moved, or a take run turned unreadable. A read that fails counts as a take.
export function takeMoved(takes: TakesSnapshot, keys: string[]): boolean {
  const fence = fenceOf(takes, keys);
  try {
    const now = readTaskGeneration(keys, {}, isTakeRun);
    return now.generation !== fence.generation || now.unreadable.some((r) => !fence.unreadable.includes(r));
  } catch { return true; }
}
// The run that holds the owner gates of the pull request of job, its build job: a run of its own, as the build job's run has ended by
// the time the merge waits for the owner.
export const gateRun = (job: string) => `${job}.gate`;
// The most lines of a verdicts file the watcher reads, the most verdicts of this job it checks, and the time it gives them all: each takes
// a few git calls.
const MAX_LINES = 1000;
const MAX_CONFIG_BYTES = 1 << 20;
const MAX_VERDICTS = 50;
const VERDICTS_MS = 30_000;
// The most step outputs of a job the watcher records, and the names it takes: review.mts writes <point>.<round>.<n>.json, gate.mts
// pr.before.<n>.json.
const MAX_POINT_FILES = 50;
const POINT_FILE = /^(?:review\.(?:before|findings)\.\d{1,2}|pr\.before)\.\d{1,2}\.json$/;

// The risk level the job started at (Role.risk); a role without one is critical where it says so, else routine, until a later wave
// records the worker's own class.
const riskOf = (job: Pick<Job, 'role'>): Risk => job.role?.risk ?? (job.role?.critical ? 'critical' : 'routine');
const who = (job: Pick<Job, 'agent' | 'model' | 'effort'>) => ({ ...(job.agent === undefined ? {} : { agent: job.agent }), ...(job.model === undefined ? {} : { model: job.model }), ...(job.effort === undefined ? {} : { effort: job.effort }) });

// takes: the take runs the poll read, which fence the step's start (JournalOptions.fence).
// The outside tracker of job's issue for its run.started, where its issue is no issue of its repository.
const outsideOf = (job: Job) => (job.tracker === undefined || job.issue === undefined ? {} : { tracker: job.tracker, ...(job.key ? { key: true as const } : {}) });
function start(job: Job, step: string, jobs: Job[], takes?: TakesSnapshot) {
  const at = { at: job.started };
  const taskKeys = keysOf(job, jobs);
  appendEvent(job.job, { event: 'run.started', repo: job.repo, template: TEMPLATE, risk: riskOf(job), issue: job.issue ?? null, ...outsideOf(job), pr: job.pr ?? null, branch: job.branch, taskKeys, jobId: job.job, sessionProvider: job.sessionProvider, ...who(job) }, at);
  appendEvent(job.job, { event: 'step.started', step, kind: 'agent', ...who(job) }, { ...at, ...(takes ? { fence: fenceOf(takes, taskKeys) } : {}) });
}

// Records the start of job, which runs step of the flow (its kind: build, follow-up, conflict, fix or schedule), its step only while
// no take of its task landed since the poll read takes. A flow run's step records nothing: its flow run's journal holds it.
export function runStarted(job: Job, step: string, jobs: Job[], takes: TakesSnapshot) {
  if (job.flow) return;
  try { start(job, step, jobs, takes); } catch (e) { log(`${job.repo}: job ${job.job}: run journal not started: ${message(e)}`, 'warn'); }
}

// The run that holds the owner gate of a pull request: the open flow run whose pull request it is, else the gate run of its build job
// (gateRun), which job names; since: when the run or job started, after which a worker that ran without a sandbox makes a decision in
// its journal not the owner's alone (unsandboxed).
export type GateHolder = { runId: string; since: string; job?: Job };

// Opens the owner gate of head on pull request pr in the run of holder, once per head: summary says why the merge waits. A build job's
// gate run starts with its first gate. A gate on an older head stays open and no longer matches. A failed write is logged: the journal
// records, it decides nothing.
export function ownerGate(holder: GateHolder, repo: string, pr: number, head: string, summary: string, jobs: Job[]) {
  const { runId, job } = holder, gateId = `owner-${head}`;
  try {
    const { events } = readJournal(runId);
    if (events.length && Object.hasOwn(reduceRun(runId, events).gates, gateId)) return;
    if (!events.length) {
      if (!job) throw new Error(`run ${runId} has no journal`);
      appendEvent(runId, { event: 'run.started', repo: job.repo, template: TEMPLATE, risk: riskOf(job), issue: job.issue ?? null, ...outsideOf(job), pr, branch: job.branch, taskKeys: keysOf(job, jobs), jobId: job.job });
    }
    appendEvent(runId, { event: 'gate.opened', gateId, kind: 'owner', headSha: head, summary });
  } catch (e) { log(`${repo}#${pr}: owner gate at ${head} not recorded: ${message(e)}`, 'warn'); }
}

// Why a gate of a build job or flow run that started at since is not the owner's alone, or null: a worker of the watcher, of any task, that
// ran outside a sandbox could write every run journal, a gate's decision too. Any such worker in jobs.json counts, and so does one that
// left jobs.json (cleanup) after since, as UNSANDBOXED records; an unreadable record or start counts as such a worker.
export function unsandboxed(jobs: Job[], since: string): string | null {
  const open = jobs.find(outsideSandbox);
  if (open) return `worker ${open.job} ran without a sandbox`;
  const unreadable = 'the record of the workers that ran without a sandbox is unreadable';
  let left: { job?: unknown; until?: unknown } | null;
  try { left = readJson<{ job?: unknown; until?: unknown } | null>(UNSANDBOXED, null); } catch (e) { return `${unreadable}: ${message(e)}`; }
  if (left === null) return null;
  if (typeof left !== 'object' || typeof left.job !== 'string' || typeof left.until !== 'string' || Number.isNaN(Date.parse(left.until))) return unreadable;
  if (Number.isNaN(Date.parse(since))) return `its job's or run's start, ${since}, is unreadable`;
  return Date.parse(left.until) >= Date.parse(since) ? `worker ${left.job} ran without a sandbox until ${left.until}, after ${since}, when its job or run started` : null;
}
// The decision on the owner gate of head in run runId (GateHolder), null while it is open or missing; an unreadable run throws.
export function gateDecision(runId: string, head: string): GateDecision | null {
  const { events } = readJournal(runId);
  return events.length ? reduceRun(runId, events).gates[`owner-${head}`]?.decision ?? null : null;
}

// A job's outcome as its step's.
const stepOutcome = (outcome: Ended['outcome']): StepOutcome => (outcome === null || outcome === 'closed' || outcome === 'question' ? 'ok' : outcome === 'stopped' ? 'stopped' : 'failed');

// Ends job's run with event, its ended event, and folds that into tasks.jsonl; a job started before this version gets its run here, and
// a run a failed fold left ended is folded again. A later end of an ended run with another outcome replaces its end in tasks.jsonl (a
// failed continue after a usage limit, a stop of a job set aside): the run takes no event after its end, so that row goes to tasks.jsonl
// itself. Any failure writes event to tasks.jsonl itself instead, unless a fold that failed late already wrote it, so the row is never
// lost: strict throws when that write fails too. True once the row is written.
export function runEnded(job: Job, event: Ended, strict: boolean, say: Say = log): boolean {
  let replaces = false;
  try {
    const { events } = readJournal(job.job);
    const state = reduceRun(job.job, events);
    const before = events.findLast((e) => e.event === 'run.ended');
    replaces = before !== undefined && (before.taskEvent as { outcome?: unknown } | undefined)?.outcome !== event.outcome;
    if (replaces) {
      foldRunToIndexes(job.job);
    } else if (state.status !== 'ended') {
      const step = event.kind;
      if (!events.length) start(job, step, []);
      if (!events.length || state.steps.some((s) => s.step === step && s.status === 'running')) {
        appendEvent(job.job, { event: 'step.ended', step, outcome: stepOutcome(event.outcome), ...(event.reason ? { reason: event.reason.text } : {}), durationMs: Math.max(0, Date.parse(event.exitAt ?? event.at) - Date.parse(job.started)) });
      }
      // A retry after a failed end records the worker's files once.
      const has = (kind: string) => state.artifacts.some((a) => a.kind === kind);
      if (!has('result')) result(job, step, say);
      if (!has('verdicts')) verdicts(job, step, say);
      if (!has('gate-log')) gateLog(job, step, say);
      if (!has('merge-risk') && event.kind === 'build' && event.pr !== null) risk(job, event.pr, step, say);
      points(job, step, say, new Set(state.artifacts.filter((a) => a.kind === 'point').map((a) => a.name)));
      appendEvent(job.job, { event: 'run.ended', outcome: event.outcome ?? 'done', ...(event.reason ? { reason: event.reason.text } : {}), ...fingerprintOf(job.repo), taskEvent: event });
    }
    if (!replaces) { foldRunToIndexes(job.job); return true; }
  } catch (e) {
    say(`${job.repo}: job ${job.job}: run journal not ended, its ended event written to tasks.jsonl itself: ${message(e)}`, 'warn');
    if (written(event)) return true;
  }
  if (replaces) say(`${job.repo}: job ${job.job}: its end ${event.outcome ?? 'done'} replaces its run's end, written to tasks.jsonl itself`, 'debug');
  return write(job, event, strict, say);
}

// Whether tasks.jsonl holds event's line, as a fold writes it.
function written(event: Ended): boolean {
  try { return readFileSync(TASKS, 'utf8').split('\n').includes(JSON.stringify(event)); } catch { return false; }
}

// Writes event, the end of a flow run's step job, to tasks.jsonl itself, unless the job's last ended line there has its outcome: a retry
// after a restart that lost the job's outcome writes no second row, and a later end with another outcome (a failed continue after a usage
// limit, a stop of a job set aside) replaces the earlier one, as tasks.jsonl's last row of a job wins. True once the row is written.
export function stepEnded(job: Job, event: Ended, strict: boolean, say: Say = log): boolean {
  try {
    const last = readFileSync(TASKS, 'utf8').split('\n').filter((l) => l.includes(`"job":${JSON.stringify(job.job)}`)).map((l) => JSON.parse(l) as { event?: unknown; job?: unknown; outcome?: unknown }).findLast((e) => e.event === 'ended' && e.job === job.job);
    if (last !== undefined && last.outcome === event.outcome) return true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') say(`${job.repo}: job ${job.job}: tasks.jsonl not read, its ended event written once more: ${message(e)}`, 'warn');
  }
  return write(job, event, strict, say);
}

// event written to tasks.jsonl itself; strict throws when that fails.
function write(job: Job, event: Ended, strict: boolean, say: Say): boolean {
  if (strict) { task(event); return true; }
  try { task(event); return true; } catch (e) { say(`${job.repo}: job ${job.job}: task event ended not written: ${message(e)}`, 'error'); return false; }
}

// The path of name in the worker's .cedarloom folder, or null without one: a link in the folder's place would send the copy elsewhere on
// this machine, so it is refused.
function own(job: Job, name: string): string | null {
  if (!job.worktree) return null;
  const folder = join(job.worktree, '.cedarloom');
  const found = lstatSync(folder, { throwIfNoEntry: false });
  if (!found) return null;
  if (!found.isDirectory()) throw new Error(`${folder} is no folder`);
  return join(folder, name);
}

// file copied as an artifact of step, or null when there is none: a regular file the journal copies without following a link, at most
// 5 MiB.
function copied(job: Job, file: string, kind: string, step: string) {
  try { return recordArtifact(job.job, { sourcePath: file, name: basename(file), kind, step }); } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw e;
  }
}

// The worker's result file as an artifact of step, where its worktree holds one. A refused file is logged, not the run's end.
function result(job: Job, step: string, say: Say) {
  try {
    const file = own(job, 'result.json');
    if (file) copied(job, file, 'result', step);
  } catch (e) { say(`${job.repo}: job ${job.job}: result file not recorded: ${message(e)}`, 'warn'); }
}

// The last gate log the workflow's gate.mts kept in the worker's worktree (GATE_LOG) as an artifact of step; one written before the job
// started is an earlier job's, as a continued job keeps its worktree. A refused file is logged.
function gateLog(job: Job, step: string, say: Say) {
  try {
    const file = own(job, basename(GATE_LOG));
    if (file && (lstatSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0) >= Date.parse(job.started)) copied(job, file, 'gate-log', step);
  } catch (e) { say(`${job.repo}: job ${job.job}: gate log not recorded: ${message(e)}`, 'warn'); }
}

// The merge risk section of pull request pr's body (grade.mts riskSection) as an artifact of step, as the body reads at the job's end;
// none for a body without one. Only a build job's: its worker wrote the body, while a follow-up's may be a person's. A body that cannot be read is logged.
function risk(job: Job, pr: number, step: string, say: Say) {
  let folder: string | undefined;
  try {
    const lines = riskSection(repositoryOf(job.repo).pullRequest(job.repo, pr).body);
    if (lines === null) return;
    folder = mkdtempSync(join(tmpdir(), 'cedarloom-risk-'));
    writeFileSync(join(folder, 'merge-risk.md'), `${lines.join('\n')}\n`, { mode: 0o600 });
    copied(job, join(folder, 'merge-risk.md'), 'merge-risk', step);
  } catch (e) { say(`${job.repo}: job ${job.job}: merge risk lines not recorded: ${message(e)}`, 'warn'); } finally {
    if (folder) rmSync(folder, { recursive: true, force: true });
  }
}

// Why verdict v does not hold, or null: its rule must be one of rules, the hashes of the gates of the job's risk level and those above
// it; its head the commit the job's worktree has checked out (head) or an ancestor of it, its tree that commit's tree and its base an
// ancestor of it, not the head itself. git answers once per question, as a file's lines share their commits; a git call that does not
// end with an exit code (a timeout, a refused git config) stops the check.
export function unbound(git: (...args: string[]) => string, head: string, rules: Set<string>, v: Verdict, asked: Map<string, string>): string | null {
  const once = (key: string, ask: () => string) => {
    if (!asked.has(key)) {
      try { asked.set(key, ask()); } catch (e) { if (typeof (e as { status?: unknown }).status !== 'number') throw e; asked.set(key, ''); }
    }
    return asked.get(key);
  };
  const ancestor = (a: string, b: string) => once(`${a}..${b}`, () => { git('merge-base', '--is-ancestor', a, b); return 'yes'; }) === 'yes';
  if (!rules.has(v.ruleHash)) return `rule ${v.ruleHash} is the gates of no risk level from the job's up in the worktree's config`;
  if (v.baseSha === v.headSha) return `base ${v.baseSha} is its head: no change to review`;
  if (!ancestor(v.headSha, head)) return `head ${v.headSha} is no commit of the job's head ${head}`;
  if (once(`${v.headSha}^{tree}`, () => git('rev-parse', '--verify', '--quiet', `${v.headSha}^{tree}`).trim()) !== v.treeSha) return `tree ${v.treeSha} is not the tree of ${v.headSha}`;
  if (!ancestor(v.baseSha, v.headSha)) return `base ${v.baseSha} is no ancestor of ${v.headSha}`;
  return null;
}

// The flow of repo, its gates and points, as the config loader resolves it for the worktree: the user config with repo's entry, then the
// worktree's cedarloom.json, which may only tighten the gates. The file is the worker's: it is read without following a link or waiting on a FIFO, and
// the repository is the job's, never the one the worktree's origin names.
export function flowOf(repo: string, worktree: string) {
  const path = join(worktree, 'cedarloom.json');
  let fd: number;
  try { fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)); } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    return resolveConfig({ project: null, repo, skipProject: true }).flow;
  }
  try {
    const found = fstatSync(fd);
    if (!found.isFile() || found.size > MAX_CONFIG_BYTES) throw new Error(`${path} is no regular file of at most ${MAX_CONFIG_BYTES} bytes`);
    return resolveConfig({ project: null, repo, repository: path, text: readFileSync(fd, 'utf8') }).flow;
  } finally { closeSync(fd); }
}

// The outputs the worker's point steps wrote in its worktree during this job (review.mts, gate.mts, POINT_FILES), each an artifact of step:
// a file changed before the job started is an earlier job's, and one recorded is left: a retry after a failed end records the rest. A link
// in place of the folder or a file is refused. A pr.before output is also a verdict (prVerdict).
function points(job: Job, step: string, say: Say, recorded: Set<string>) {
  try {
    const folder = own(job, POINT_FILES.slice('.cedarloom/'.length));
    const found = folder && lstatSync(folder, { throwIfNoEntry: false });
    if (!folder || !found) return;
    if (!found.isDirectory()) throw new Error(`${folder} is no folder`);
    const since = Date.parse(job.started);
    const files = readdirSync(folder).filter((name) => POINT_FILE.test(name) && !recorded.has(name)).sort()
      .filter((name) => (lstatSync(join(folder, name), { throwIfNoEntry: false })?.mtimeMs ?? 0) >= since);
    if (files.length > MAX_POINT_FILES) say(`${job.repo}: job ${job.job}: step outputs past ${MAX_POINT_FILES} not recorded`, 'warn');
    let pr: PrCheck | undefined;
    for (const name of files.slice(0, MAX_POINT_FILES)) {
      try {
        const copy = copied(job, join(folder, name), 'point', step);
        if (!copy || !name.startsWith('pr.before.') || !job.worktree) continue;
        pr ??= prCheck(job);
        const why = prVerdict(job, pr, copy, Number(name.split('.')[2]));
        if (why) say(`${job.repo}: job ${job.job}: pr.before verdict ${name} not recorded: ${why}`, 'warn');
      } catch (e) { say(`${job.repo}: job ${job.job}: step output ${name} not recorded: ${message(e)}`, 'warn'); }
    }
  } catch (e) { say(`${job.repo}: job ${job.job}: step outputs not recorded: ${message(e)}`, 'warn'); }
}

// What a pr.before verdict of job is checked against: the worktree's git, its head, the pr.before steps the config loader resolves in it
// and their hash, and git's answers so far.
type PrCheck = { git: (...args: string[]) => string; head: string; steps: PointStep[]; rule: string; asked: Map<string, string> };
function prCheck(job: Job): PrCheck {
  const git = hookFreeGit(job.worktree!, undefined, 10_000);
  const steps = flowOf(job.repo, job.worktree!).points.pr.before;
  return { git, head: git('rev-parse', '--verify', 'HEAD^{commit}').trim(), steps, rule: stepsHash(steps), asked: new Map() };
}

// Records the pr.before verdict in copy, the output of step n, as a verdict.recorded event of the pr.before point, bound to its tree;
// returns why it does not, or null. It must name step n of the worktree config's pr.before steps and their hash, a risk level no lower
// than the job's, its head the job's head or an ancestor, its tree that commit's and its base an ancestor of it (unbound); a step with no
// verdict is not recorded, as merge.before does. These checks catch a stale or mistaken file, not a worker that writes one itself: the
// event is the worker's report, as a review verdict is.
function prVerdict(job: Job, pr: PrCheck, copy: NonNullable<ReturnType<typeof copied>>, n: number): string | null {
  let v: Record<string, unknown>;
  try { v = JSON.parse(readFileSync(copy.artifactPath, 'utf8')) as Record<string, unknown>; } catch { return 'its output is no JSON'; }
  const { point, risk, reviewer, verdict, headSha, treeSha, baseSha, ruleHash } = v ?? {};
  if (point !== 'pr.before' || !RISKS.includes(risk as Risk) || typeof reviewer !== 'string' || (verdict !== 'pass' && verdict !== 'fail' && verdict !== 'void') || ![headSha, treeSha, baseSha].every((h) => typeof h === 'string' && /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(h)) || typeof ruleHash !== 'string' || !/^[0-9a-f]{64}$/.test(ruleHash)) return 'its output is no pr.before verdict';
  if (verdict === 'void') return null;
  if (ruleHash !== pr.rule) return `rule ${ruleHash} is not the hash of the worktree config's pr.before steps`;
  const step = pr.steps[n - 1];
  if (!step || reviewer !== `${n}. ${stepName(step)}`) return `it names no step ${n} of the worktree config's pr.before steps`;
  if (RISKS.indexOf(risk as Risk) < RISKS.indexOf(riskOf(job))) return `risk ${risk as string} is below the job's ${riskOf(job)}`;
  // The rule was checked above: unbound checks the commits.
  const why = unbound(pr.git, pr.head, new Set([ruleHash]), { reviewer, verdict, headSha, treeSha, baseSha, ruleHash, at: '', round: 0 } as Verdict, pr.asked);
  if (why) return why;
  appendEvent(job.job, { event: 'verdict.recorded', step: 'pr.before', reviewer, verdict, treeSha: treeSha as string, baseSha: baseSha as string, ruleHash, artifactId: copy.event.id });
  return null;
}

// The verdicts the worker's reviews wrote in its worktree during this job (core/verdict.mts), each as a verdict event of step. The file is
// the worker's: the journal copies it as an artifact first, and each line of that copy written since the job started is checked against
// the gates the config loader resolves in the worktree, which a project config may only tighten, and the job's head before it is
// recorded, a review job's against the head it was started on; a line that fails is logged and left out. These checks catch a stale or mistaken line, not a worker that writes one itself.
function verdicts(job: Job, step: string, say: Say) {
  try {
    const file = own(job, 'verdicts.jsonl');
    const copy = file && copied(job, file, 'verdicts', step);
    if (!copy || !job.worktree) return;
    const git = hookFreeGit(job.worktree, undefined, 10_000);
    const head = git('rev-parse', '--verify', 'HEAD^{commit}').trim();
    const gates = flowOf(job.repo, job.worktree).gates;
    const rules = new Set(RISKS.slice(RISKS.indexOf(riskOf(job))).map((r) => ruleHashOf(r, gates[r])));
    const asked = new Map<string, string>();
    const since = Date.parse(job.started);
    const until = Date.now() + VERDICTS_MS;
    let read = 0, checked = 0;
    for (const [i, line] of readFileSync(copy.artifactPath, 'utf8').split('\n').entries()) {
      if (!line.trim()) continue;
      const stop = ++read > MAX_LINES ? `${MAX_LINES} lines` : Date.now() > until ? `${VERDICTS_MS / 1000} seconds` : null;
      if (stop) { say(`${job.repo}: job ${job.job}: verdicts from line ${i + 1} on not recorded: past ${stop}`, 'warn'); break; }
      const v = parseVerdict(line);
      // A line of an earlier job in the same worktree is not this job's.
      if (typeof v !== 'string' && Date.parse(v.at) < since) continue;
      if (++checked > MAX_VERDICTS) { say(`${job.repo}: job ${job.job}: verdicts from line ${i + 1} on not recorded: past ${MAX_VERDICTS} verdicts`, 'warn'); break; }
      // A review job is read-only: a commit it made is no head it may certify.
      const why = typeof v === 'string' ? v : job.review && v.headSha !== job.head ? `head ${v.headSha} is not the head the review job was started on` : unbound(git, head, rules, v, asked);
      if (why !== null || typeof v === 'string') { say(`${job.repo}: job ${job.job}: verdict on line ${i + 1} not recorded: ${why}`, 'warn'); continue; }
      try {
        appendEvent(job.job, { event: 'verdict.recorded', step, reviewer: v.reviewer, verdict: v.verdict, treeSha: v.treeSha, baseSha: v.baseSha, headSha: v.headSha, ruleHash: v.ruleHash, ...(v.findings ? { findings: v.findings } : {}), ...(v.raised ? { raised: v.raised } : {}), artifactId: copy.event.id });
      } catch (e) { say(`${job.repo}: job ${job.job}: verdict on line ${i + 1} not recorded: ${message(e)}`, 'warn'); }
    }
  } catch (e) { say(`${job.repo}: job ${job.job}: verdicts not recorded: ${message(e)}`, 'warn'); }
}
