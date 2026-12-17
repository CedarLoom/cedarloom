// The check states of a pull request head, as the watcher reads them (docs/watcher/follow-ups.md#merge).
const GOOD = ['SUCCESS', 'SKIPPED', 'NEUTRAL'];
// The conclusions of a check that failed; a cancelled, stale or action-required one is red too, but leaves nothing to fix.
export const FAILED = ['FAILURE', 'TIMED_OUT', 'STARTUP_FAILURE', 'ERROR'];
// { name, state, conclusion } of each check of a head (providers/repository/contract.mts Check), state 'green', 'red' or 'pending'.
// The checks list every run of a check; as gh pr checks does, only the newest of each (by checkKey) counts.
export function checkStates(checks) {
  // A missing time may come as the zero time. A skipped run has an end but no start; a run that has not started has neither and is newer than every other.
  const startOf = (c) => [c.startedAt, c.completedAt].map(Date.parse).find((at) => at > 0) ?? Infinity;
  const stateOf = (c) => (c.state === 'pending' ? 'pending' : GOOD.includes(c.conclusion ?? '') ? 'green' : 'red');
  const RANK = { green: 0, pending: 1, red: 2 };
  const rank = (c) => (stateOf(c) === 'red' && FAILED.includes(c.conclusion ?? '') ? 3 : RANK[stateOf(c)]);
  const newest = new Map();
  for (const c of checks) {
    const key = checkKey(c);
    const kept = newest.get(key);
    // Of runs that started in the same second the list order says nothing: the one furthest from green counts, a failed one before another red one.
    if (!kept || startOf(kept) < startOf(c) || (startOf(kept) === startOf(c) && rank(kept) < rank(c))) newest.set(key, c);
  }
  return [...newest.values()].map((c) => ({ name: c.name, state: stateOf(c), conclusion: c.conclusion ?? '' }));
}

// A check's identity, as checkStates tells runs apart: a commit status by its name, any other check by its name and workflow.
export const checkKey = (c) => (c.workflow === null ? `status\n${c.name}` : `run\n${c.name}\n${c.workflow}`);

// A cancelled check of a run whose workflow ran again on the same head for the same event since (a concurrency group's next run, say,
// whose jobs may show minutes later) counts as pending: the newer run decides. runs: the head's CI runs.
export function superseded(checks, runs) {
  const byId = new Map(runs.map((r) => [r.id, r]));
  return checks.map((c) => {
    const run = c.conclusion === 'CANCELLED' && c.runId !== null ? byId.get(c.runId) : undefined;
    const newer = run && runs.some((r) => r.workflowId === run.workflowId && r.event === run.event && r.id !== run.id && r.createdAt > run.createdAt);
    return newer ? { ...c, state: 'pending', conclusion: null } : c;
  });
}

// The checks that repo's own CI runs report: a fork pull request at the same commit starts runs in repo whose head repository is the
// fork, and those are left out. headOf(run id) gives a run's head repository, null while it cannot be read: such a check counts as
// pending. A check that names no run is no fork's (a fork's token cannot create checks) and stays as reported.
export function ownChecks(checks, repo, headOf) {
  return checks.flatMap((c) => {
    if (!c.workflow || c.runId === null) return [c];
    const head = headOf(c.runId);
    if (head === null) return [{ ...c, state: 'pending', conclusion: null }];
    return head.toLowerCase() === repo.toLowerCase() ? [c] : [];
  });
}
