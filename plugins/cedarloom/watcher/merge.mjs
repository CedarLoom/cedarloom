// The check states of a pull request head, as the watcher reads them (docs/watcher/follow-ups.md#merge).
const GOOD = ['SUCCESS', 'SKIPPED', 'NEUTRAL'];
// The conclusions of a check that failed; a cancelled, stale or action-required one is red too, but leaves nothing to fix.
export const FAILED = ['FAILURE', 'TIMED_OUT', 'STARTUP_FAILURE', 'ERROR'];
// { name, state, conclusion } of each check of a statusCheckRollup, state 'green', 'red' or 'pending': check runs carry status and conclusion, commit statuses a state, which conclusion gives for them.
// The rollup lists every run of a check; as gh pr checks does, only the newest of each (by name and workflow, or a status's context) counts.
export function checkStates(rollup) {
  // gh prints a missing time as the zero time. A skipped run has an end but no start; a run that has not started has neither and is newer than every other.
  const startOf = (c) => [c.startedAt, c.completedAt].map(Date.parse).find((at) => at > 0) ?? Infinity;
  const done = (c) => (c.status === undefined ? !['PENDING', 'EXPECTED'].includes(c.state) : c.status === 'COMPLETED');
  const stateOf = (c) => (!done(c) ? 'pending' : GOOD.includes(c.conclusion ?? c.state) ? 'green' : 'red');
  const RANK = { green: 0, pending: 1, red: 2 };
  const rank = (c) => (stateOf(c) === 'red' && FAILED.includes(c.conclusion ?? c.state) ? 3 : RANK[stateOf(c)]);
  const newest = new Map();
  for (const c of rollup ?? []) {
    const key = c.context ?? `${c.name}\n${c.workflowName}`;
    const kept = newest.get(key);
    // Of runs that started in the same second the list order says nothing: the one furthest from green counts, a failed one before another red one.
    if (!kept || startOf(kept) < startOf(c) || (startOf(kept) === startOf(c) && rank(kept) < rank(c))) newest.set(key, c);
  }
  return [...newest.values()].map((c) => ({ name: c.context ?? c.name, state: stateOf(c), conclusion: c.conclusion ?? c.state }));
}

// The checks of rollup that repo's own GitHub Actions runs report: a fork pull request at the same commit starts runs in repo whose head
// repository is the fork, and those are left out. headOf(run id) gives a run's head repository, null while it cannot be read: such a run
// counts as pending. An Actions check that names no run is no fork's (a fork's token cannot create checks) and stays as GitHub reports it.
// links: the repository provider's, which reads a check's run from its link.
export function ownChecks(rollup, repo, headOf, links) {
  return (rollup ?? []).flatMap((c) => {
    if (!c.workflowName) return [c];
    const run = links.parseWebUrl(c.detailsUrl ?? '');
    if (run?.kind !== 'run') return [c];
    const head = headOf(run.number);
    if (head === null) return [{ ...c, status: 'IN_PROGRESS', conclusion: null }];
    return head.toLowerCase() === repo.toLowerCase() ? [c] : [];
  });
}
