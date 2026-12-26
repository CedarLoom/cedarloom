// The watcher's process records: its supervisor, whether they run, and the stop a command asked of them.
import { unlinkSync } from 'node:fs';
import { workerHost } from '@cedarloom/providers/session/registry';
import { PLUGIN } from '@cedarloom/shared/plugin-folder';
import type { Readings } from '../capacity.mts';
import { DIR, isUp, isTaken, type Job, JOBS, message, readJobs, readJson, STOP_REASON, type Watcher, WATCHER, writeJson } from '../common.mts';
import { readResources, type Resources } from '../resources.mts';
import { PLANNED_REASONS, type PlannedReason } from '../supervisor.mts';

// A record its reader writes anew, as watcher.json at a start: one that cannot be read counts as none.
export const readOwn = <T,>(file: string): T | null => { try { return readJson<T | null>(file, null); } catch { return null; } };

// The workers of jobs.json still alive, for an end line: those not handled, stopped, ended or waiting after a usage limit, a plain
// worker only while its process runs.
export function alive(): string {
  const runs = (j: Job) => { try { return workerHost(j.sessionProvider).alive(j.job) !== false; } catch { return false; } };
  try {
    const n = readJobs().jobs.filter((j) => !j.handled && !j.stopped && !j.ended && !j.limited && runs(j)).length;
    return `${n} worker${n === 1 ? '' : 's'} alive`;
  } catch (e) { return `workers alive not read: ${message(e)}`; }
}

// Planned stop intent written before SIGTERM so the watcher records why a planned run ended (stop, update, restart, handover, shutdown).
// Targets match both pid and process start time (as isUp checks them) so a reused PID never inherits a stale intent.
export type TargetProc = { pid: number; started: string };
type StopIntent = { reason: PlannedReason; targets: TargetProc[]; at: string };
const isTargetProc = (v: unknown): v is TargetProc =>
  Boolean(v && typeof v === 'object' && !Array.isArray(v) && typeof (v as TargetProc).pid === 'number' && typeof (v as TargetProc).started === 'string');
export const isStopIntent = (v: unknown): v is StopIntent =>
  Boolean(v && typeof v === 'object' && !Array.isArray(v)
    && (PLANNED_REASONS as readonly string[]).includes(String((v as StopIntent).reason))
    && Array.isArray((v as StopIntent).targets) && (v as StopIntent).targets.every(isTargetProc));
export const matchesTargets = (intent: StopIntent, targets: TargetProc[]) =>
  intent.targets.some((t) => targets.some((s) => s.pid === t.pid && s.started === t.started));
export const hasLiveStopIntent = (): boolean => {
  try {
    const doc = readJson<unknown>(STOP_REASON, null);
    return isStopIntent(doc) && doc.targets.some((t) => isUp(t));
  } catch { return false; }
};
const readStopIntent = (targets: TargetProc[]): StopIntent | null => {
  try {
    const doc = readJson<unknown>(STOP_REASON, null);
    return isStopIntent(doc) && matchesTargets(doc, targets) ? doc : null;
  } catch { return null; }
};
export const writeStopIntent = (reason: PlannedReason, targets: TargetProc[]) => {
  try { writeJson(STOP_REASON, { reason, targets, at: new Date().toISOString() }); } catch (e) { console.error(`stop-reason.json not written: ${message(e)}`); }
};
export const clearStopIntent = (targets: TargetProc[]) => {
  try {
    if (!readStopIntent(targets)) return;
    unlinkSync(STOP_REASON);
  } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
};
export const takeStopIntent = (targets: TargetProc[]): PlannedReason | null => {
  const intent = readStopIntent(targets);
  if (!intent) return null;
  try { unlinkSync(STOP_REASON); } catch { /* already gone */ }
  return intent.reason;
};
// The variable through which the supervisor names itself and its start time to the watcher it starts: <pid> <ISO time>.
export const SUPERVISOR = 'CEDARLOOM_SUPERVISOR';

// The unhandled jobs as a start check counts them (atWork in starts.mts), read from their records alone.
function workOf(open: Job[]) {
  const reserving = open.filter((j) => !j.limited);
  const busy = reserving.filter((j) => !j.stopped && !j.waitedOut && !isTaken(j) && !j.waited?.some((w) => w.cause === 'owner' && w.to === undefined));
  const paused = busy.some((j) => j.paused);
  return { active: busy.length - (paused ? 1 : 0), paused, reserving: reserving.map((j) => j.job) };
}

// What CedarLoom uses on this machine now (resources.mts): the jobs of jobs.json the watcher has not handled, and its own processes.
export function resources(self?: number[], read?: () => Readings): Resources {
  const w = readJson<Watcher | null>(WATCHER, null);
  const open = readJson<Job[]>(JOBS, []).filter((j) => !j.handled);
  const jobs = open.map((j) => ({ job: j.job, repo: j.repo, number: j.pr ?? j.issue ?? null, agent: j.agent ?? null, model: j.model ?? null, started: j.started, worktree: j.worktree ?? null }));
  return readResources({ jobs, supervisor: isUp(w?.supervisor) ? w.supervisor.pid : null, run: isUp(w) ? w.pid : null, plugin: PLUGIN, self, folder: DIR, work: workOf(open) }, read);
}
