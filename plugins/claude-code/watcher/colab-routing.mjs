import { COLAB_SESSION as SESSION } from "../providers/model/registry.mjs";
const COLAB_COOLDOWN_MS = 30 * 6e4;
const emptyColabPool = (existingSession = null) => ({
  session: existingSession,
  activeJob: null,
  starting: null,
  waiting: 0,
  unavailableUntil: 0,
  lastError: null
});
function isColabCandidate(candidate) {
  return candidate.agent === "opencode" && candidate.model.startsWith("colab/");
}
function nonColabCandidates(candidates) {
  return candidates.filter((c) => !isColabCandidate(c));
}
function planColabRoutine({
  risk,
  candidates,
  pool,
  hasRunningColabJob,
  disallowColab = false,
  now = Date.now()
}) {
  const fallbackCandidates = nonColabCandidates(candidates);
  if (risk !== "routine" || disallowColab) {
    return { eligible: false, fallbackCandidates, reason: `${risk} work never runs on Colab` };
  }
  const candidate = candidates.find(isColabCandidate);
  if (!candidate) return { eligible: false, fallbackCandidates, reason: "routine level lists no Colab model" };
  if (hasRunningColabJob || pool.activeJob !== null) {
    return { eligible: false, fallbackCandidates, reason: "Colab model server is busy with another routine job" };
  }
  if (pool.unavailableUntil > now) {
    return { eligible: false, fallbackCandidates, reason: pool.lastError ?? "Colab unavailable until cooldown expires" };
  }
  return { eligible: true, candidate, session: SESSION, fallbackCandidates };
}
function provisionColabRoutine({
  plan,
  pool,
  ensureSession,
  now = Date.now(),
  cooldownMs = COLAB_COOLDOWN_MS
}) {
  const ensured = ensureSession(plan.candidate.model.slice("colab/".length));
  if (ensured.ok === "wait") return ensured;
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
function syncColabPool(pool, jobs, isLive, serverOnDisk = false) {
  const liveColab = jobs.find((j) => j.colabSession && !j.handled && isLive(j));
  pool.activeJob = liveColab?.job ?? null;
  pool.waiting = 0;
  if (!pool.session && serverOnDisk) pool.session = SESSION;
}
function reapIdleColabSession({
  pool,
  runningColabJobs,
  waitingRoutineJobs,
  stopSession
}) {
  if (!pool.session) return { action: "none" };
  if (runningColabJobs > 0) return { action: "kept", session: pool.session, reason: "routine job running on Colab" };
  if (waitingRoutineJobs > 0) return { action: "kept", session: pool.session, reason: "routine job waiting for Colab" };
  const session = pool.session;
  const res = stopSession(session);
  if (!res.ok) {
    return { action: "stop-failed", session, reason: res.reason };
  }
  pool.session = null;
  pool.activeJob = null;
  pool.starting = null;
  return { action: "stopped", session };
}
export {
  COLAB_COOLDOWN_MS,
  emptyColabPool,
  isColabCandidate,
  nonColabCandidates,
  planColabRoutine,
  provisionColabRoutine,
  reapIdleColabSession,
  syncColabPool
};
