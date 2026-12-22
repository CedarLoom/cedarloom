// How a pull request stands to its base's merge queue or train: in it, or turned away at its head, and whether by a failure of its own.
import type { BranchRules, QueueRemoval } from '@cedarloom/contracts/tracker';
import { repositoryOf } from '../common.mts';
import type { Pr } from '../records/pull-request.mts';
import { failedRuns, newestRuns, withLogs } from '../select/red.mts';
import { failedStep, infrastructure, type WorkflowRun } from '../starts/failed-runs.mts';
import { NextPoll } from './land.mts';

// away: read at its first call, as only a merge asks for it: the queue or a person took the pull request out at its current head, at
// which it is not enqueued again: the host's reason, and the runs of its merge group that failed on its own change, with their logs,
// none where something else ended them.
type Away = { reason: string | null; runs: WorkflowRun[] };
export type QueueState = { required: boolean; queued: boolean; away: () => Away | null };

// The runs that failed on pr's own change in the merge group removed names: none where the group stood on another pull request that did
// not land, whose failure it may be, nor a run that ended outside the code (a lost runner, a cancelled run). A run of the group that
// goes on throws: which of its jobs failed shows once it ends.
function ownFailures(repo: string, pr: Pr, { commit }: QueueRemoval, rulesOf: (branch: string) => BranchRules): WorkflowRun[] {
  if (commit === null) return [];
  const newest = newestRuns(repo, commit);
  if (newest.some((r) => r.status !== 'completed')) throw new NextPoll(`wait: it left the merge queue of ${pr.baseRefName}, and the checks of its merge group run on`);
  const runs = withLogs(repo, failedRuns(repo, newest)).filter((r) => r.jobs.some(failedStep) && !infrastructure(r));
  if (!runs.length) return [];
  // The commit the group stood on: below its one merge or squash commit, or below each commit of it a rebase queue wrote.
  const own = rulesOf(pr.baseRefName).queue?.method === 'rebase' ? repositoryOf(repo).commitVerifications(repo, pr.number).length : 1;
  let under: string | undefined = commit;
  for (let i = 0; i < own && under !== undefined; i++) under = repositoryOf(repo).commitParents(repo, under)[0];
  return under !== undefined && ['ahead', 'identical'].includes(repositoryOf(repo).compareStatus(repo, under, pr.baseRefName, true)) ? runs : [];
}
// pr's standing to its base's queue, read from the host. enqueued: the head the watcher last enqueued of it. A removal is of the current
// head where the watcher enqueued that head, or where a run of that head started before the removal: commit dates tell no push.
export function queueState(repo: string, pr: Pr, enqueued: string | undefined, rulesOf: (branch: string) => BranchRules): QueueState {
  const { required, queued, removed } = repositoryOf(repo).mergeQueue(repo, pr.number);
  let away: Away | null | undefined;
  const read = (): Away | null => {
    if (!required || queued) return null;
    const here = enqueued === pr.headRefOid || (removed !== null && repositoryOf(repo).headRuns(repo, pr.headRefOid).some((r) => Date.parse(r.createdAt) < Date.parse(removed.at)));
    return here ? { reason: removed?.reason ?? null, runs: removed ? ownFailures(repo, pr, removed, rulesOf) : [] } : null;
  };
  return { required, queued, away: () => (away === undefined ? (away = read()) : away) };
}
// The jobs of runs that failed, by name.
export const failedJobs = (runs: WorkflowRun[]) => [...new Set(runs.flatMap((r) => r.jobs.filter(failedStep).map((j) => j.name)))].sort();
