// The subcommands stop and end: the watcher ends, with its workers or alone.
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { escaped } from '@cedarloom/shared/child';
import { stamp } from '@cedarloom/shared/log';
import { signalGroup } from '@cedarloom/shared/process-group';
import { DIR, isUp, type Job, lead, loader, message, type Proc, readJobs, readJson, UNCUT, type Watcher, WATCHER, writeJobs, writeJson } from '../common.mts';
import { serversUp, stopServer } from '../model-servers.mts';
import { readActiveTakes, stopForTake, takenOf } from '../records/takes.mts';
import { alive, clearStopIntent, type TargetProc, writeStopIntent } from '../records/watcher-process.mts';
import { stopKaizen } from '../runs.mts';
import { environment, foreign, manager, unload } from '../service.mts';
import { endWaits, markStopped, provider } from '../starts.mts';
import { type PlannedReason, took } from '../supervisor.mts';

const STOP_WAIT = 60_000;
// While the watcher starts a worker, merges or pushes (uncut), calls that end within 2 minutes each (exec).
const UNCUT_WAIT = 3 * 60_000;
const END_REASONS = ['restart', 'update'] as const;

// Ends the watcher process through its supervisor, which restarts nothing after it, waiting for the step it runs (endIfAsked in loop.mts), and
// with kill, kills it after STOP_WAIT, or after UNCUT_WAIT where it starts a worker, which a kill could leave running
// but not yet in jobs.json, merges or pushes; any other step the next watcher does again, as after a crash. Without kill a watcher still in
// its step is left to end after it (`ending`). Unloads the service start wrote (service.mts); a manager that fails it is named in service,
// and the rest still runs; with kill, a service of another state folder too, as the manager starts that one again at the next login.
function endWatcher(kill: boolean, reason: PlannedReason): { watcher: 'not running' | 'stopped' | 'ending'; service?: string } {
  let service: string | undefined;
  const unloaded = () => {
    try { unload(DIR); } catch (e) { service = `not unloaded: ${message(e)}`; process.exitCode = 1; return; }
    if (!kill) return;
    const { kind } = manager();
    const kept = kind && foreign(kind, DIR);
    if (kept) service = `not unloaded: ${kept}`;
  };
  const ended = (watcher: 'not running' | 'stopped' | 'ending') => ({ watcher, ...(service === undefined ? {} : { service }) });
  const w = readJson<Watcher | null>(WATCHER, null);
  const first = lead(w);
  if (!w || !first) { unloaded(); return ended('not running'); }
  const targets: TargetProc[] = [w.supervisor, w].filter((p): p is Proc => isUp(p)).map(({ pid, started }) => ({ pid, started }));
  writeStopIntent(reason, targets);
  // A watcher that ends between the check and the signal is no error.
  const signal = (pid: number, name: NodeJS.Signals) => { try { process.kill(pid, name); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ESRCH') throw e; } };
  signal(first.pid, 'SIGTERM');
  const pause = new Int32Array(new SharedArrayBuffer(4));
  const busy = () => { try { return w.pid !== undefined && readJson<{ pid?: number }>(UNCUT, {}).pid === w.pid; } catch { return false; } };
  const from = Date.now();
  let said = 0;
  for (let limit = STOP_WAIT; lead(w); Atomics.wait(pause, 0, 0, 500)) {
    if (kill && limit === STOP_WAIT && Date.now() - from >= limit && busy()) limit = UNCUT_WAIT;
    if (Date.now() - from >= limit) break;
    if (kill && said !== limit) console.error(limit === STOP_WAIT ? `the watcher finishes its current step, at most ${limit / 1000} seconds` : `it starts a worker, merges or pushes, which gets more time: at most ${(limit - STOP_WAIT) / 1000} seconds more`);
    said = limit;
  }
  // After the wait, so the manager has no supervisor to signal once the watcher ended; one still waiting for its watcher's poll gets
  // the manager's SIGTERM and SIGKILL, which leave that watcher running. Before a kill, which the manager would answer with a restart.
  unloaded();
  if (!lead(w)) { clearStopIntent(targets); return ended('stopped'); }
  if (!kill) return ended('ending');
  // The supervisor first, so it starts nothing more; the record read again names a watcher that started after the first read.
  const current = readJson<Watcher | null>(WATCHER, null);
  const aliveWatcher = isUp(current) ? current : isUp(w) ? w : null;
  for (const p of [w.supervisor, w, current]) if (isUp(p)) signal(p.pid, 'SIGKILL');
  // Its children (a GitHub call, a `podman machine start`) outlive a killed watcher: they run in the process group of the supervisor,
  // whose id is its process id (start's detached spawn, or the service manager's).
  try { signalGroup((w.supervisor ?? first).pid, 'SIGTERM'); } catch { /* none left, or no process groups (Windows) */ }
  clearStopIntent(targets);
  if (aliveWatcher) {
    const elapsed = aliveWatcher.at ? Math.max(0, Date.now() - Date.parse(aliveWatcher.at)) : 0;
    const line = stamp('error', escaped(`ended: planned (${reason}) after ${took(elapsed)}, ${alive()}`));
    if ((current ?? w).level !== 'off') try { appendFileSync(join(DIR, 'watcher.log'), `${line}\n`); } catch { /* best effort */ }
    try { writeJson(WATCHER, { ...(current ?? w), ended: line }); } catch { /* the log holds it */ }
  }
  return ended('stopped');
}

// The watcher alone, for `cedarloom update` and restarts: its workers keep running, and the next start reads them from jobs.json.
// Exits 1 while it still ends its poll, or when the service was not unloaded. Ends nothing where start would refuse for a service of
// another state folder, as none would run then.
export function end() {
  const raw = process.env['CEDARLOOM_END_REASON'];
  if (raw !== undefined && !(END_REASONS as readonly string[]).includes(raw)) throw new Error(`CEDARLOOM_END_REASON takes ${END_REASONS.join(' or ')}, not ${raw}`);
  const { kind } = manager();
  const kept = kind && foreign(kind, DIR);
  if (kept) throw new Error(`the watcher is not ended, as it would not start again: ${kept}. To end this watcher: ${environment(DIR)} cedarloom stop`);
  const out = endWatcher(false, (raw as (typeof END_REASONS)[number] | undefined) ?? 'restart');
  if (out.watcher === 'ending') process.exitCode = 1;
  return out;
}

export function stop() {
  const { watcher, service } = endWatcher(true, 'stop');
  // A provider that cannot stop a worker (one that names a thread to stop in its app, say) fails: the others still get stopped.
  const notStopped: { job: string; repo: string; pr?: number; message: string }[] = [];
  const { jobs } = readJobs();
  const stopOne = (job: Job) => {
    try {
      const out = provider(job.sessionProvider, 'stop', job.job) as { stopped?: boolean };
      // The next start hands a stopped job over without a comment or issue (cycle). A worker that ended on its own before `stop`: keep
      // its result for the next poll, and list no longer reports it running.
      if (!markStopped(job, out) && out.stopped === false && !job.stopped && !job.outOfTime) { job.ended = true; delete job.paused; endWaits(job, Date.now()); }
      return { ...job, ...out };
    } catch (e) {
      let said: unknown;
      try { said = (JSON.parse((e as { stdout?: string }).stdout ?? '') as { reason?: unknown }).reason; } catch { /* no JSON on stdout: stderr says it */ }
      const text = typeof said === 'string' && said ? escaped(said) : message(e);
      notStopped.push({ job: job.job, repo: job.repo, ...(job.pr === undefined ? {} : { pr: job.pr }), message: text });
      return { ...job, error: text };
    }
  };
  // Handled jobs have already ended; stopping them again fails when their provider state is gone. A job a person took is left as it is:
  // its take stopped its worker, or, still taking, has it stopped here (stopForTake), a failure reported as not stopped.
  const takes = readActiveTakes((line) => console.error(line));
  for (const run of takes.runs) {
    const job = jobs.find((j) => j.job === run.jobId);
    if (!job || run.status !== 'open' || !run.claim.active || run.claim.state !== 'taking') continue;
    try { stopForTake(job, run.claim.generation); } catch (e) { notStopped.push({ job: job.job, repo: job.repo, ...(job.pr === undefined ? {} : { pr: job.pr }), message: message(e) }); }
  }
  const kept = jobs.filter((j) => !j.handled && takenOf(takes, j, jobs) !== null);
  const active = jobs.filter((j) => !j.handled && !kept.includes(j));
  const workers = active.map(stopOne);
  if (active.length) writeJobs(jobs);
  // Stop every model server, and a start of one still running, so `cedarloom stop` never leaves a GPU machine burning units.
  let servers: Record<string, string> = {};
  try { servers = loader().modelServers; } catch (e) { notStopped.push({ job: 'model servers', repo: 'extensions', message: `the user config was not read, so only the model servers this watcher started were stopped: ${message(e)}` }); }
  const known = [...Object.entries(servers).map(([id, ref]) => ({ id, ref })), ...serversUp()];
  for (const [i, { id, ref }] of known.entries()) {
    if (known.findIndex((k) => k.id === id && k.ref === ref) !== i) continue;
    const res = stopServer(id, ref);
    if (!res.ok) notStopped.push({ job: `${id} model server`, repo: ref, message: res.reason });
  }
  if (notStopped.length) process.exitCode = 1;
  const kaizen = stopKaizen('cedarloom stop');
  return { watcher, ...(service === undefined ? {} : { service }), workers, notStopped, kept: kept.map((j) => ({ job: j.job, repo: j.repo, ...(j.pr === undefined ? {} : { pr: j.pr }) })), ...(kaizen ? { kaizen } : {}) };
}
