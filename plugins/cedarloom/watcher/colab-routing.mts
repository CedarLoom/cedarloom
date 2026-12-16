// Colab routine-job routing for the watcher (CedarLoom/cedarloom#1752):
// - Pure planning (`planColabRoutine`) checks eligibility with zero side effects (no VM provisioning during admission/planning).
// - Provisioning (`provisionColabRoutine`) runs only right before starting a worker after all scope, label, trust and risk checks pass.
// - Falls back immediately to the routine level's non-Colab models when `colab new` fails, no GPU is free, or the one Colab
//   session is already busy with another routine job, so routine work never waits on Colab.
// - Reuses one shared Colab session across routine jobs in turn and stops it on the first poll with no routine job running or waiting.
// - Hard guard: elevated and critical jobs (and Claude-only / fix / retry / judge / continueLimited / capped roles) NEVER start on Colab.
import type { Risk } from '../core/flow.mts';
import type { Agent, WorkerAgent } from '../providers/agent/contract.mts';

export const COLAB_POOL_SESSION = 'cedarloom-colab-routine';
export const COLAB_COOLDOWN_MS = 5 * 60_000;

export type AnyCandidate = { agent: Agent; model: string; effort?: string };
export type WorkerCandidate = { agent: WorkerAgent; model: string; effort?: string };

export type ColabPoolState = {
  // The currently held warm Colab session name, or null when no session is alive.
  session: string | null;
  // The job id currently occupying the single Colab session, or null when idle.
  activeJob: string | null;
  // Timestamp until which `colab new` is not retried after a failed start / no GPU free.
  unavailableUntil: number;
  lastError: string | null;
};

export const emptyColabPool = (existingSession: string | null = null): ColabPoolState => ({
  session: existingSession,
  activeJob: null,
  unavailableUntil: 0,
  lastError: null,
});

// True when a build candidate targets the Colab session provider (`{ agent: 'opencode', model: 'colab/<hf-id>' }`).
export function isColabCandidate(candidate: { agent: string; model: string }): boolean {
  return candidate.agent === 'opencode' && candidate.model.startsWith('colab/');
}

// Filters out Colab candidates so hosted WorkerAgent capacity/pick logic only sees local worker agents.
export function nonColabCandidates<C extends AnyCandidate>(candidates: readonly C[]): (C & WorkerCandidate)[] {
  return candidates.filter((c): c is C & WorkerCandidate => c.agent !== 'opencode');
}

// Hard guard: a job runs on the `colab` session provider ONLY when `colabSession` was explicitly provisioned for a routine job.
// Any fallback routine job, disallowColab role, elevated job, or critical job never runs on `colab`, even if `session: "colab"` is set.
export function sessionProviderForJob(configured: string, colabSession: string | undefined): string {
  if (colabSession) return 'colab';
  return configured === 'colab' ? 'plain' : configured;
}

export type EnsureSessionResult =
  | { ok: true; session: string; reused: boolean }
  | { ok: false; reason: string };

export type PlanColabInput = {
  risk: Risk;
  candidates: readonly AnyCandidate[];
  sessionProvider: string;
  pool: ColabPoolState;
  hasRunningColabJob: boolean;
  // Disallow Colab for special roles (Claude-only schedules, red fixes, critical work, retries, judges, continueLimited, capped worktrees).
  disallowColab?: boolean;
  now?: number;
};

export type PlanColabDecision =
  | { eligible: true; candidate: AnyCandidate; session: string; fallbackCandidates: WorkerCandidate[] }
  | { eligible: false; fallbackCandidates: WorkerCandidate[]; reason: string };

// Phase 1 (strictly side-effect-free): checks whether a job is eligible to run on Colab without starting any GPU VM.
export function planColabRoutine({
  risk,
  candidates,
  sessionProvider,
  pool,
  hasRunningColabJob,
  disallowColab = false,
  now = Date.now(),
}: PlanColabInput): PlanColabDecision {
  const fallbackCandidates = nonColabCandidates(candidates);

  // Hard guard: elevated and critical jobs NEVER start on Colab.
  if (risk !== 'routine' || disallowColab) {
    return { eligible: false, fallbackCandidates, reason: `${risk} work never runs on Colab` };
  }

  const colabCandidate = candidates.find(isColabCandidate);
  if (!colabCandidate && sessionProvider !== 'colab') {
    return { eligible: false, fallbackCandidates, reason: 'routine level lists no Colab model' };
  }

  const chosen: AnyCandidate = colabCandidate ?? { agent: 'opencode', model: 'colab/Qwen/Qwen3.6-27B-FP8' };

  if (hasRunningColabJob || pool.activeJob !== null) {
    return { eligible: false, fallbackCandidates, reason: 'Colab session is busy with another routine job' };
  }

  if (pool.session === null && pool.unavailableUntil > now) {
    return { eligible: false, fallbackCandidates, reason: pool.lastError ?? 'Colab unavailable until cooldown expires' };
  }

  return { eligible: true, candidate: chosen, session: pool.session ?? COLAB_POOL_SESSION, fallbackCandidates };
}

export type ProvisionColabResult =
  | { ok: true; candidate: AnyCandidate; session: string; reused: boolean }
  | { ok: false; fallbackCandidates: WorkerCandidate[]; reason: string };

// Phase 2 (called right before startWorker once all eligibility, scope, label, trust and fresh risk checks pass):
// provisions or verifies the shared Colab session; on failure marks cooldown and signals immediate fallback to non-Colab models.
export function provisionColabRoutine({
  plan,
  pool,
  ensureSession,
  now = Date.now(),
  cooldownMs = COLAB_COOLDOWN_MS,
}: {
  plan: Extract<PlanColabDecision, { eligible: true }>;
  pool: ColabPoolState;
  ensureSession: (sessionName: string) => EnsureSessionResult;
  now?: number;
  cooldownMs?: number;
}): ProvisionColabResult {
  const ensured = ensureSession(plan.session);
  if (!ensured.ok) {
    pool.session = null;
    pool.activeJob = null;
    pool.unavailableUntil = now + cooldownMs;
    pool.lastError = ensured.reason;
    return { ok: false, fallbackCandidates: plan.fallbackCandidates, reason: ensured.reason };
  }
  pool.session = ensured.session;
  pool.unavailableUntil = 0;
  pool.lastError = null;
  return { ok: true, candidate: plan.candidate, session: ensured.session, reused: ensured.reused };
}

export type RouteColabInput = PlanColabInput & {
  ensureSession: (sessionName: string) => EnsureSessionResult;
  cooldownMs?: number;
};

export type RouteColabDecision =
  | { useColab: true; candidate: AnyCandidate; session: string; reused: boolean }
  | { useColab: false; fallbackCandidates: WorkerCandidate[]; reason: string };

// Convenience two-phase helper composing planColabRoutine + provisionColabRoutine.
export function routeColabRoutine(input: RouteColabInput): RouteColabDecision {
  const plan = planColabRoutine(input);
  if (!plan.eligible) {
    return { useColab: false, fallbackCandidates: plan.fallbackCandidates, reason: plan.reason };
  }
  const provisioned = provisionColabRoutine({
    plan,
    pool: input.pool,
    ensureSession: input.ensureSession,
    ...(input.now === undefined ? {} : { now: input.now }),
    ...(input.cooldownMs === undefined ? {} : { cooldownMs: input.cooldownMs }),
  });
  if (!provisioned.ok) {
    return { useColab: false, fallbackCandidates: provisioned.fallbackCandidates, reason: provisioned.reason };
  }
  return { useColab: true, candidate: provisioned.candidate, session: provisioned.session, reused: provisioned.reused };
}

// Reconciles pool state at the start of a poll against the currently running Colab jobs and any Colab jobs that ended on this poll.
// Preserves pool.session whenever a Colab session may still be warm (including jobs that exited 0 with result.reason or across restarts)
// so reapIdleColabSession always ensures `stop-session` runs when no routine job is running or waiting.
export function syncColabPool(
  pool: ColabPoolState,
  jobs: readonly { job: string; sessionProvider: string; colabSession?: string; handled?: boolean }[],
  isLive: (job: { job: string; sessionProvider: string; handled?: boolean }) => boolean,
  endedColabSessions: readonly string[] = [],
  hasSharedSessionOnDisk = false,
): void {
  const liveColab = jobs.find((j) => j.sessionProvider === 'colab' && !j.handled && isLive(j));
  if (liveColab) {
    pool.activeJob = liveColab.job;
    if (liveColab.colabSession) pool.session = liveColab.colabSession;
    return;
  }
  pool.activeJob = null;
  if (!pool.session) {
    const ended = endedColabSessions.find((s) => Boolean(s));
    if (ended) pool.session = ended;
    else if (hasSharedSessionOnDisk) pool.session = COLAB_POOL_SESSION;
  }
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

// Stops the warm Colab session on the very first poll where no routine job is running on Colab and no routine job waits.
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
  return { action: 'stopped', session };
}
