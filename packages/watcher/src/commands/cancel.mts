// The subcommand cancel: ends one task's worker or flow run.
import { effectiveClaimKeys, releaseClaim } from '@cedarloom/flow/journal';
import { escaped } from '@cedarloom/shared/child';
import { keysOf } from '../caps.mts';
import { isTaken, edited, type Job, JOBS, logAt, message, missingJob, readJobs, writeJson } from '../common.mts';
import { ENTRY } from '../queue.mts';
import { readActiveTakes, stoppedByTake, takeClaims } from '../records/takes.mts';
import { stopFlowRun } from '../runs/end.mts';
import { flowHooks } from '../runs/ended.mts';
import { openFlowRuns } from '../runs/facts.mts';
import { collectEnded, ended, endWaits, provider } from '../starts.mts';
import { CANCEL_USAGE } from './usage.mts';

const isCancellable = (j: Job) => !j.closed && !j.handled && !j.stopped && !j.outOfTime && !j.ended && !j.stuck;

// `cancel <owner/repo#n> [--job <id>]`: ends one task's running or waiting watcher job (including one waiting on a usage limit or set aside)
// without stopping other workers, records the stopped outcome in tasks.jsonl, and releases any active take claim in the run journal. A
// task with no such job whose flow run is open gets that run ended stopped, its worktree removed and its issue handed back. only: the job to
// end and no other, as a number can also name another tracker's issue; without that job it refuses and ends no flow run in its place.
export function cancelCommand(target: string, only?: string) {
  const [, repo = '', n = ''] = ENTRY.exec(target) ?? [];
  if (!repo) throw new Error(`usage: cedarloom.mts ${CANCEL_USAGE}`);
  const key = `${repo.toLowerCase()}#${n}`;
  const initial = readJobs().jobs;
  const matched = initial.filter((j) => isCancellable(j) && keysOf(j, initial).includes(key) && (only === undefined || j.job === only)).at(-1);
  if (!matched) {
    if (only !== undefined) throw new Error(`${target}: job ${only} does not run or wait on it`);
    // A task with no such job whose flow run is open (flow-runner.mts), by its task or its pull request (an alert fix's run has no issue):
    // that run ends stopped, its newest one. The task wins, as an issue and a pull request can share a number (GitLab).
    const runs = openFlowRuns();
    const flow = runs.find((r) => r.taskKeys.includes(key)) ?? runs.find((r) => r.pr !== null && `${(r.repo ?? '').toLowerCase()}#${r.pr}` === key);
    if (!flow) throw new Error(`${target}: no running or waiting job or open flow run of the watcher works on it`);
    // Before the run's end stops its workers: a poll meanwhile would record a stopped worker's step as failed.
    edited(JOBS, () => {
      const { jobs } = readJobs();
      for (const j of jobs) if (j.flow?.run === flow.runId && !j.handled) j.stopped = j.cancelled = true;
      writeJson(JOBS, jobs);
    });
    // The command's stdout is its JSON answer.
    logAt('info', (line) => console.error(line));
    stopFlowRun(flow.runId, flowHooks);
    return { task: key, run: flow.runId, stopped: true };
  }
  const say = (line: string) => console.error(line);
  // The take of a person stopped the worker already.
  let stopped = stoppedByTake(readActiveTakes(say), matched);
  // A job waiting on a usage limit has no live worker process; every other job (including a non-limited set-aside job) stops its worker.
  if (!matched.limited && !stopped) {
    try {
      const out = provider(matched.sessionProvider, 'stop', matched.job) as { stopped?: boolean };
      stopped = out.stopped === true;
      // Preserve the actual outcome of a live worker that already exited on its own before cancel ran.
      if (!matched.waitedOut && out.stopped === false) throw new Error(`${target}: worker ${matched.job} already ended`);
    } catch (e) {
      if (e instanceof Error && e.message === `${target}: worker ${matched.job} already ended`) throw e;
      if (missingJob(e)) {
        if (!matched.waitedOut) throw new Error(`${target}: worker ${matched.job} already ended`);
      } else {
        let said: unknown;
        try { said = (JSON.parse((e as { stdout?: string }).stdout ?? '') as { reason?: unknown }).reason; } catch { /* no JSON on stdout: stderr says it */ }
        throw new Error(`${target}: worker ${matched.job} not stopped: ${typeof said === 'string' && said ? escaped(said) : message(e)}`);
      }
    }
  }
  const now = Date.now();
  // Publish cancellation and release active run-journal claims immediately under JOBS lock so a concurrent poll never finalizes
  // the stopped worker as an ordinary end while the transcript scan runs outside the lock.
  const published = edited(JOBS, () => {
    const { jobs } = readJobs();
    const job = jobs.find((j) => j.job === matched.job && isCancellable(j));
    if (!job) throw new Error(`${target}: job ${matched.job} already ended`);
    job.stopped = true;
    job.cancelled = true;
    if (isTaken(job)) job.released = new Date(now).toISOString();
    endWaits(job, now);
    delete job.paused;
    if (job.limited || job.waitedOut) delete job.outcome;
    delete job.limited;
    delete job.stage;
    delete job.waitedOut;
    writeJson(JOBS, jobs);
    // Release matching active run-journal claims inside the same JOBS -> run-journal lock order; an unreadable journal warns rather than failing a committed cancel.
    try {
      const keys = new Set([key, ...keysOf(job, jobs)]);
      const { runs, unreadable } = takeClaims();
      if (unreadable.length > 0) {
        say(`runs/${unreadable.map((u) => u.runId).join(', ')}: unreadable run journal while cancelling ${target}`);
      }
      for (const run of runs) {
        if (effectiveClaimKeys(run).some((k) => keys.has(k))) {
          releaseClaim(run.runId, { holder: 'owner', generation: run.claim.generation, reason: 'cancelled' });
        }
      }
    } catch (e) {
      say(`run journal: claim not released after cancel of ${target}: ${message(e)}`);
    }
    return { ...job, ...(job.waited ? { waited: job.waited.map((w) => ({ ...w })) } : {}) };
  });
  // Collect transcript exit time and token scan outside JOBS lock so a slow scan never blocks the watcher poll.
  const precomputed = published.regenerate ? undefined : collectEnded(published, say);
  if (!published.regenerate) {
    edited(JOBS, () => {
      const { jobs } = readJobs();
      const job = jobs.find((j) => j.job === matched.job);
      if (!job || job.outcome) return;
      try {
        ended(job, 'stopped', null, true, say, precomputed);
      } finally {
        writeJson(JOBS, jobs);
      }
    });
  }
  return { task: key, job: published.job, stopped };
}
