import type { Check, CiRun } from '@cedarloom/contracts/tracker';
import { authorLogin } from '@cedarloom/shared/precheck';
import { sameRepo } from '@cedarloom/shared/repository';

// The check states of a pull request head, as the watcher reads them (docs/watcher/follow-ups.md#merge).
const GOOD = ['SUCCESS', 'SKIPPED', 'NEUTRAL'];
// The conclusions of a check that failed; a cancelled, stale or action-required one is red too, but leaves nothing to fix.
export const FAILED: string[] = ['FAILURE', 'TIMED_OUT', 'STARTUP_FAILURE', 'ERROR'];
type CheckColor = 'green' | 'red' | 'pending';
const stateOf = (c: Check): CheckColor => (c.state === 'pending' ? 'pending' : GOOD.includes(c.conclusion ?? '') ? 'green' : 'red');
// { name, state, conclusion } of each check of a head (packages/contracts/src/tracker.mts Check), state 'green', 'red' or 'pending'.
export const checkStates = (checks: Check[]): { name: string; state: CheckColor; conclusion: string }[] => newestChecks(checks).map((c) => ({ name: c.name, state: stateOf(c), conclusion: c.conclusion ?? '' }));
// The red checks of a head, as checkStates tells them.
export const redChecks = <C extends Check>(checks: C[]): C[] => newestChecks(checks).filter((c) => stateOf(c) === 'red');
// The checks list every run of a check; as gh pr checks does, only the newest of each (by checkKey) counts.
function newestChecks<C extends Check>(checks: C[]): C[] {
  // A missing time may come as the zero time. A skipped run has an end but no start; a run that has not started has neither and is newer than every other.
  const startOf = (c: Check): number => [c.startedAt, c.completedAt].map(Date.parse).find((at) => at > 0) ?? Infinity;
  const RANK: Record<CheckColor, number> = { green: 0, pending: 1, red: 2 };
  const rank = (c: Check): number => (stateOf(c) === 'red' && FAILED.includes(c.conclusion ?? '') ? 3 : RANK[stateOf(c)]);
  const newest = new Map<string, C>();
  for (const c of checks) {
    const key = checkKey(c);
    const kept = newest.get(key);
    // Of runs that started in the same second the list order says nothing: the one furthest from green counts, a failed one before another red one.
    if (!kept || startOf(kept) < startOf(c) || (startOf(kept) === startOf(c) && rank(kept) < rank(c))) newest.set(key, c);
  }
  return [...newest.values()];
}

// A check's identity, as checkStates tells runs apart: a commit status by its name, any other check by its name and workflow.
export const checkKey = (c: Check): string => (c.workflow === null ? `status\n${c.name}` : `run\n${c.name}\n${c.workflow}`);

// A check of a run whose workflow has a newer run on the same head for the same event that has not completed (a concurrency group's next
// run, say, whose jobs may show minutes later) counts as pending, whatever it concluded, as the cancelled run's summary job fails: the
// newer run decides. Once that run completes, its own checks start later and count (checkStates). runs: the head's CI runs, of which
// those a fork started are left out; run ids only grow.
export function superseded(checks: Check[], runs: CiRun[], repo: string): Check[] {
  const mine = runs.filter((r) => sameRepo(r.headRepository, repo));
  const byId = new Map(mine.map((r) => [r.id, r]));
  return checks.map((c) => {
    const run = c.runId === null ? undefined : byId.get(c.runId);
    const newer = run && mine.some((r) => r.workflowId === run.workflowId && r.event === run.event && r.id > run.id && r.status !== 'completed');
    return newer ? { ...c, state: 'pending' as const, conclusion: null } : c;
  });
}

// The checks that repo's own CI runs report: a fork pull request at the same commit starts runs in repo whose head repository is the
// fork, and those are left out. headOf(run id) gives a run's head repository, null while it cannot be read: such a check counts as
// pending. A check that names no run is no fork's (a fork's token cannot create checks) and stays as reported.
export function ownChecks(checks: Check[], repo: string, headOf: (run: number) => string | null): Check[] {
  return checks.flatMap((c) => {
    if (!c.workflow || c.runId === null) return [c];
    const head = headOf(c.runId);
    if (head === null) return [{ ...c, state: 'pending' as const, conclusion: null }];
    return sameRepo(head, repo) ? [c] : [];
  });
}

// checks without those a review bot of bots wrote (by, else the authored read, made only where a read does not say), and their names:
// none holds a pull request, pending, failed or missing, as a bot's findings come as texts and threads, which follow-ups fix. Only a check
// outside a workflow that is not green is asked about, and bots is read only for one.
export function withoutBots(checks: Check[], bots: () => string[], authored: () => Check[]): { checks: Check[]; bots: string[] } {
  const open = new Set(checkStates(checks.filter((x) => !x.workflow)).filter((x) => x.state !== 'green').map((x) => x.name));
  const logins = open.size ? bots().map(authorLogin) : [];
  if (!logins.length) return { checks, bots: [] };
  const asked = (from: Check[]) => from.filter((x) => !x.workflow && open.has(x.name));
  const from = asked(checks).some((x) => x.by === null) ? authored() : checks;
  const names = new Set(asked(from).filter((x) => logins.includes(authorLogin(x.by))).map((x) => x.name));
  return { checks: checks.filter((x) => x.workflow || !names.has(x.name)), bots: [...names].sort() };
}
// GitHub's merge state lets a merge through: CLEAN, or UNSTABLE where only review bots' checks (bots) are not green.
export const mergeable = (state: string, bots: string[]) => state === 'CLEAN' || (state === 'UNSTABLE' && bots.length > 0);
