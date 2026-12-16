// The run journal of each job the watcher starts (core/journal.mts, ADR 0013): the job's run, under the job's id, on the builtin/default
// flow. Its start records the run and its step; its end records the step's end, the worker's result file as an artifact, the verdicts of
// the worker's reviews and the run's end, which carries the job's ended event, folded from there into tasks.jsonl. A take's claim lives in a run of its own (claimRun), as
// a take outlives the job it took. The journal records; it decides nothing, so a failed write is logged and the job goes on.
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { appendEvent, foldRunToIndexes, readJournal, recordArtifact, reduceRun, type StepOutcome } from '../core/journal.mts';
import { type Risk } from '../core/flow.mts';
import { hookFreeGit } from '../core/git.mts';
import { parseVerdict, VERDICTS, type Verdict } from '../core/verdict.mts';
import { keysOf } from './caps.mts';
import { type Job, log, message, task } from './common.mts';
import { type Event } from './tasks.mts';

export const TEMPLATE = 'builtin/default';
// A job's ended event (tasks.mts).
export type Ended = Extract<Event, { event: 'ended' }>;
// The run that holds a person's take of job (`cedarloom take`).
export const claimRun = (job: string) => `${job}.take`;
export const isTakeRun = (runId: string) => runId.endsWith('.take');
const RESULT = join('.cedarloom', 'result.json');
// The most verdict lines of one job the watcher checks: each takes a few git calls.
const MAX_VERDICTS = 50;

// The risk level the job started at (Role.risk); a role without one is critical where it says so, else routine, until a later wave
// records the worker's own class.
const riskOf = (job: Pick<Job, 'role'>): Risk => job.role?.risk ?? (job.role?.critical ? 'critical' : 'routine');
const who = (job: Pick<Job, 'agent' | 'model' | 'effort'>) => ({ ...(job.agent === undefined ? {} : { agent: job.agent }), ...(job.model === undefined ? {} : { model: job.model }), ...(job.effort === undefined ? {} : { effort: job.effort }) });

function start(job: Job, step: string, jobs: Job[]) {
  const at = { at: job.started };
  appendEvent(job.job, { event: 'run.started', repo: job.repo, template: TEMPLATE, risk: riskOf(job), issue: job.issue ?? null, pr: job.pr ?? null, branch: job.branch, taskKeys: keysOf(job, jobs), jobId: job.job, sessionProvider: job.sessionProvider, ...who(job) }, at);
  appendEvent(job.job, { event: 'step.started', step, kind: 'agent', ...who(job) }, at);
}

// Records the start of job, which runs step of the flow (its kind: build, follow-up, conflict, fix or schedule).
export function runStarted(job: Job, step: string, jobs: Job[]) {
  try { start(job, step, jobs); } catch (e) { log(`${job.repo}: job ${job.job}: run journal not started: ${message(e)}`, 'warn'); }
}

// A job's outcome as its step's.
const stepOutcome = (outcome: Ended['outcome']): StepOutcome => (outcome === null || outcome === 'closed' || outcome === 'question' ? 'ok' : outcome === 'stopped' ? 'stopped' : 'failed');

// Ends job's run with event, its ended event, and folds that into tasks.jsonl; a job started before this version gets its run here, and
// a run a failed fold left ended is folded again. A later end of an ended run with another outcome replaces its end in tasks.jsonl (a
// failed continue after a usage limit, a stop of a job set aside): the run takes no event after its end, so that row goes to tasks.jsonl
// itself. Any failure writes event to tasks.jsonl itself instead, which a later fold of the same line skips, so the row is never lost:
// strict throws when that write fails too. True once the row is written.
export function runEnded(job: Job, event: Ended, strict: boolean): boolean {
  try {
    const { events } = readJournal(job.job);
    const state = reduceRun(job.job, events);
    const before = events.findLast((e) => e.event === 'run.ended');
    if (before && (before.taskEvent as { outcome?: unknown } | undefined)?.outcome !== event.outcome) {
      foldRunToIndexes(job.job);
      log(`${job.repo}: job ${job.job}: its end ${event.outcome ?? 'done'} replaces its run's end, written to tasks.jsonl itself`, 'debug');
      return write(job, event, strict);
    }
    if (state.status !== 'ended') {
      const step = event.kind;
      if (!events.length) start(job, step, []);
      if (!events.length || state.steps.some((s) => s.step === step && s.status === 'running')) {
        appendEvent(job.job, { event: 'step.ended', step, outcome: stepOutcome(event.outcome), ...(event.reason ? { reason: event.reason.text } : {}), durationMs: Math.max(0, Date.parse(event.exitAt ?? event.at) - Date.parse(job.started)) });
      }
      result(job, step);
      verdicts(job, step);
      appendEvent(job.job, { event: 'run.ended', outcome: event.outcome ?? 'done', ...(event.reason ? { reason: event.reason.text } : {}), taskEvent: event });
    }
    foldRunToIndexes(job.job);
    return true;
  } catch (e) {
    log(`${job.repo}: job ${job.job}: run journal not ended, its ended event written to tasks.jsonl itself: ${message(e)}`, 'warn');
  }
  return write(job, event, strict);
}

// event written to tasks.jsonl itself; strict throws when that fails.
function write(job: Job, event: Ended, strict: boolean): boolean {
  if (strict) { task(event); return true; }
  try { task(event); return true; } catch (e) { log(`${job.repo}: job ${job.job}: task event ended not written: ${message(e)}`, 'error'); return false; }
}

// The worker's result file as an artifact of step, where its worktree holds one: a regular file the journal copies without following a
// link, at most 5 MiB. A missing or refused file is logged, not the run's end.
function result(job: Job, step: string) {
  if (!job.worktree) return;
  const file = join(job.worktree, RESULT);
  try {
    if (!lstatSync(file, { throwIfNoEntry: false })) return;
    recordArtifact(job.job, { sourcePath: file, name: 'result.json', kind: 'result', step });
  } catch (e) { log(`${job.repo}: job ${job.job}: result file not recorded: ${message(e)}`, 'warn'); }
}

// Why verdict v does not hold on head, the commit the job's worktree has checked out, or null: its head must be head or an ancestor of it,
// its tree that head's tree and its base an ancestor of that head.
function unbound(git: (...args: string[]) => string, head: string, v: Verdict): string | null {
  const ancestor = (a: string, b: string) => { try { git('merge-base', '--is-ancestor', a, b); return true; } catch { return false; } };
  if (!ancestor(v.headSha, head)) return `head ${v.headSha} is no commit of the job's head ${head}`;
  let tree = '';
  try { tree = git('rev-parse', '--verify', '--quiet', `${v.headSha}^{tree}`).trim(); } catch { /* no such commit: the check below */ }
  if (tree !== v.treeSha) return `tree ${v.treeSha} is not the tree of ${v.headSha}`;
  if (!ancestor(v.baseSha, v.headSha)) return `base ${v.baseSha} is no ancestor of ${v.headSha}`;
  return null;
}

// The verdicts the worker's reviews wrote in its worktree during this job (core/verdict.mts), each as a verdict event of step. The file is
// the worker's: the journal copies it as an artifact first, and each line of that copy written since the job started is checked against
// the job's head before it is recorded; a line that fails is logged and left out.
function verdicts(job: Job, step: string) {
  if (!job.worktree) return;
  const file = join(job.worktree, VERDICTS);
  try {
    if (!lstatSync(file, { throwIfNoEntry: false })) return;
    const { event, artifactPath } = recordArtifact(job.job, { sourcePath: file, name: 'verdicts.jsonl', kind: 'verdicts', step });
    const git = hookFreeGit(job.worktree, undefined, 10_000);
    const head = git('rev-parse', '--verify', 'HEAD^{commit}').trim();
    const since = Date.parse(job.started);
    let checked = 0;
    for (const [i, line] of readFileSync(artifactPath, 'utf8').split('\n').entries()) {
      if (!line.trim()) continue;
      const v = parseVerdict(line);
      // A line of an earlier job in the same worktree is not this job's.
      if (typeof v !== 'string' && Date.parse(v.at) < since) continue;
      if (++checked > MAX_VERDICTS) { log(`${job.repo}: job ${job.job}: verdicts past the first ${MAX_VERDICTS} not recorded`, 'warn'); break; }
      const why = typeof v === 'string' ? v : unbound(git, head, v);
      if (why !== null || typeof v === 'string') { log(`${job.repo}: job ${job.job}: verdict on line ${i + 1} not recorded: ${why}`, 'warn'); continue; }
      appendEvent(job.job, { event: 'verdict.recorded', step, reviewer: v.reviewer, verdict: v.verdict, treeSha: v.treeSha, baseSha: v.baseSha, ruleHash: v.ruleHash, ...(v.findings ? { findings: v.findings } : {}), artifactId: event.id });
    }
  } catch (e) { log(`${job.repo}: job ${job.job}: verdicts not recorded: ${message(e)}`, 'warn'); }
}
