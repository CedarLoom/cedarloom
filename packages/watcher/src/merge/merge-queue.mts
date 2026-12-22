// How a pull request stands to its base's merge queue or train: in it, or turned away at its head, and whether by a failure of its own.
import type { QueueRemoval } from '@cedarloom/contracts/tracker';
import { repositoryOf } from '../common.mts';
import type { Pr } from '../records/pull-request.mts';
import { failedRuns, newestRuns, withLogs } from '../select/red.mts';
import { failedStep, infrastructure, type WorkflowRun } from '../starts/failed-runs.mts';

// away: the queue or a person took it out at its current head, at which it is not enqueued again: the host's reason, and the runs of its
// merge group that failed on its own change, with their logs, none where something else ended them.
export type QueueState = { required: boolean; queued: boolean; away: { reason: string | null; runs: WorkflowRun[] } | null };

// The runs that failed on the pull request's own change in the merge group removed names: none where the group stood on another pull
// request that did not land in base, whose failure it may be, nor a run that ended outside the code (a lost runner, a cancelled run).
function ownFailures(repo: string, base: string, { commit }: QueueRemoval): WorkflowRun[] {
  if (commit === null) return [];
  const runs = withLogs(repo, failedRuns(repo, newestRuns(repo, commit))).filter((r) => r.jobs.some(failedStep) && !infrastructure(r));
  if (!runs.length) return [];
  const under = repositoryOf(repo).commitParents(repo, commit)[0];
  return under !== undefined && ['ahead', 'identical'].includes(repositoryOf(repo).compareStatus(repo, under, base, true)) ? runs : [];
}
// pr's standing to its base's queue, read from the host. enqueued: the head the watcher last enqueued of it. A removal is of the current
// head where the watcher enqueued that head, or where a run of that head started before the removal: commit dates tell no push.
export function queueState(repo: string, pr: Pr, enqueued: string | undefined): QueueState {
  const { required, queued, removed } = repositoryOf(repo).mergeQueue(repo, pr.number);
  if (!required || queued) return { required, queued, away: null };
  const here = enqueued === pr.headRefOid || (removed !== null && repositoryOf(repo).headRuns(repo, pr.headRefOid).some((r) => Date.parse(r.createdAt) < Date.parse(removed.at)));
  return { required, queued, away: here ? { reason: removed?.reason ?? null, runs: removed ? ownFailures(repo, pr.baseRefName, removed) : [] } : null };
}
// The jobs of runs that failed, by name.
export const failedJobs = (runs: WorkflowRun[]) => [...new Set(runs.flatMap((r) => r.jobs.filter(failedStep).map((j) => j.name)))].sort();
