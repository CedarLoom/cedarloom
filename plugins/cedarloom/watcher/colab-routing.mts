// Colab routine-job routing for the watcher (docs/providers/colab.md): a routine job whose level lists an `opencode` `colab/<repo id>`
// candidate runs as a local OpenCode worker against the Colab model server (the model registry's COLAB_SERVER), which serves the model alone.
// - Planning (`planColabRoutine`) checks eligibility with no side effect: no GPU starts while a job is only being admitted.
// - Provisioning (`provisionColabRoutine`) runs right before a start: a server that answers takes the job, a starting one holds it, and
//   a start that failed (no GPU free, a model that does not load) sends routine jobs to the level's other models for COLAB_COOLDOWN_MS.
//   Colab answers a start for which it has no GPU within minutes, so a routine job never waits long for one.
// - One routine job uses the server at a time; the server stops on the first poll with no routine job running on it or waiting for it.
// - Hard guard: elevated and critical jobs (and Claude-only, fix, retry, judge, continued and capped roles) never run on Colab.
import type { Risk } from '../core/flow.mts';
import type { Agent } from '../providers/agent/contract.mts';
import { COLAB_SESSION as SESSION } from '../providers/model/registry.mts';

export const COLAB_COOLDOWN_MS = 30 * 60_000;

export type AnyCandidate = { agent: Agent; model: string; effort?: string };

export type ColabPoolState = {
  // The Colab model server's session while it is up or starting, or null.
  session: string | null;
  // The job using the server, or null when idle.
  activeJob: string | null;
  // The `up` process starting the server, or null.
  starting: { pid: number; started: string } | null;
  // The routine jobs this poll held for the server while it starts: kept on the pool, which every repository's copy of the poll shares.
  waiting: number;
  // Until when no start is tried after a failed one.
  unavailableUntil: number;
  lastError: string | null;
};

export const emptyColabPool = (existingSession: string | null = null): ColabPoolState => ({
  session: existingSession,
  activeJob: null,
  starting: null,
  waiting: 0,
  unavailableUntil: 0,
  lastError: null,
});

// True when a build candidate runs on the Colab model server (`{ agent: 'opencode', model: 'colab/<hf-id>' }`).
export function isColabCandidate(candidate: { agent: string; model: string }): boolean {
  return candidate.agent === 'opencode' && candidate.model.startsWith('colab/');
}

// The candidates other than Colab ones, which local capacity and the pick weigh.
export function nonColabCandidates<C extends AnyCandidate>(candidates: readonly C[]): C[] {
  return candidates.filter((c) => !isColabCandidate(c));
}

// ok: the server answers; wait: it is starting, and the job holds; false: it did not start.
export type EnsureSessionResult =
  | { ok: true; session: string; reused: boolean }
  | { ok: 'wait'; reason: string }
  | { ok: false; reason: string };

export type PlanColabInput = {
  risk: Risk;
  candidates: readonly AnyCandidate[];
  pool: ColabPoolState;
  hasRunningColabJob: boolean;
  // Disallow Colab for special roles (the Claude-only analysis, red fixes, critical work, retries, judges, continueLimited, capped worktrees).
  disallowColab?: boolean;
  now?: number;
};

export type PlanColabDecision =
  | { eligible: true; candidate: AnyCandidate; session: string; fallbackCandidates: AnyCandidate[] }
  | { eligible: false; fallbackCandidates: AnyCandidate[]; reason: string };

// Phase 1 (no side effect): whether a job may run on the Colab model server.
export function planColabRoutine({
  risk,
  candidates,
  pool,
  hasRunningColabJob,
  disallowColab = false,
  now = Date.now(),
}: PlanColabInput): PlanColabDecision {
  const fallbackCandidates = nonColabCandidates(candidates);
  if (risk !== 'routine' || disallowColab) {
    return { eligible: false, fallbackCandidates, reason: `${risk} work never runs on Colab` };
  }
  const candidate = candidates.find(isColabCandidate);
  if (!candidate) return { eligible: false, fallbackCandidates, reason: 'routine level lists no Colab model' };
  if (hasRunningColabJob || pool.activeJob !== null) {
    return { eligible: false, fallbackCandidates, reason: 'Colab model server is busy with another routine job' };
  }
  if (pool.unavailableUntil > now) {
    return { eligible: false, fallbackCandidates, reason: pool.lastError ?? 'Colab unavailable until cooldown expires' };
  }
  return { eligible: true, candidate, session: SESSION, fallbackCandidates };
}

export type ProvisionColabResult =
  | { ok: true; candidate: AnyCandidate; session: string; reused: boolean }
  | { ok: 'wait'; reason: string }
  | { ok: false; fallbackCandidates: AnyCandidate[]; reason: string };

// Phase 2 (right before startWorker, once every scope, label, trust and fresh risk check passed): starts or reuses the server. A start
// that failed marks the cooldown and sends the job to the level's other models at once.
export function provisionColabRoutine({
  plan,
  pool,
  ensureSession,
  now = Date.now(),
  cooldownMs = COLAB_COOLDOWN_MS,
}: {
  plan: Extract<PlanColabDecision, { eligible: true }>;
  pool: ColabPoolState;
  ensureSession: (model: string) => EnsureSessionResult;
  now?: number;
  cooldownMs?: number;
}): ProvisionColabResult {
  const ensured = ensureSession(plan.candidate.model.slice('colab/'.length));
  if (ensured.ok === 'wait') return ensured;
  if (!ensured.ok) {
    pool.unavailableUntil = now + cooldownMs;
    pool.lastError = ensured.reason;
    return { ok: false, fallbackCandidates: plan.fallbackCandidates, reason: ensured.reason };
  }
  pool.session = ensured.session;
  pool.unavailableUntil = 0;
  pool.lastError = null;
  return { ok: true, candidate: plan.candidate, session: ensured.session, reused: ensured.reused };
}

// Reconciles the pool at the start of a poll with the running Colab jobs and the server's record on disk (serverOnDisk), so a server
// that started, or outlived a watcher restart, is stopped when idle.
export function syncColabPool(
  pool: ColabPoolState,
  jobs: readonly { job: string; colabSession?: string; handled?: boolean }[],
  isLive: (job: { job: string; handled?: boolean }) => boolean,
  serverOnDisk = false,
): void {
  const liveColab = jobs.find((j) => j.colabSession && !j.handled && isLive(j));
  pool.activeJob = liveColab?.job ?? null;
  pool.waiting = 0;
  if (!pool.session && serverOnDisk) pool.session = SESSION;
}

export type ReapColabInput = {
  pool: ColabPoolState;
  runningColabJobs: number;
  waitingRoutineJobs: number;
  stopSession: (sessionName: string) => { ok: true } | { ok: false; reason: string };
};

export type ReapColabResult =
  | { action: 'none' }
  | { action: 'kept'; session: string; reason: string }
  | { action: 'stopped'; session: string }
  | { action: 'stop-failed'; session: string; reason: string };

// Stops the Colab model server on the very first poll where no routine job runs on it and none waits for it.
export function reapIdleColabSession({
  pool,
  runningColabJobs,
  waitingRoutineJobs,
  stopSession,
}: ReapColabInput): ReapColabResult {
  if (!pool.session) return { action: 'none' };
  if (runningColabJobs > 0) return { action: 'kept', session: pool.session, reason: 'routine job running on Colab' };
  if (waitingRoutineJobs > 0) return { action: 'kept', session: pool.session, reason: 'routine job waiting for Colab' };
  const session = pool.session;
  const res = stopSession(session);
  if (!res.ok) {
    return { action: 'stop-failed', session, reason: res.reason };
  }
  pool.session = null;
  pool.activeJob = null;
  pool.starting = null;
  return { action: 'stopped', session };
}
