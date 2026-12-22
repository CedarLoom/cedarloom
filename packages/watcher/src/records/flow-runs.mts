// The flow runs of this poll, read once, and those of one pull request.
import { listRuns, type RunState } from '@cedarloom/flow/journal';
import { sameRepo } from '@cedarloom/shared/repository';
import type { Poll } from '../common.mts';
import { isFlowRun } from '../runs/facts.mts';

// The run journals, read once per poll.
const runsRead = new WeakMap<Poll, ReturnType<typeof listRuns>>();
// The runs of the journal as this poll first read them, and those it could not read.
export const listedOf = (poll: Poll): ReturnType<typeof listRuns> => {
  if (!runsRead.has(poll)) runsRead.set(poll, listRuns());
  return runsRead.get(poll) ?? { runs: [], unreadable: [] };
};
export const runsOf = (poll: Poll): RunState[] => listedOf(poll).runs;
// The flow runs of repo whose pull request is pr, as this poll read the journals, and an open one on its branch that recorded no pull
// request yet (one it opened before the record), never for a fork's pull request; oldest first. critical: one ran at class critical.
export const flowRunsOf = (poll: Poll, repo: string, pr: { number: number; headRefName: string; isCrossRepository?: boolean }): RunState[] & { critical: boolean } => {
  const runs = runsOf(poll).filter((r) => isFlowRun(r.runId) && sameRepo(r.repo, repo) && (r.pr === pr.number || (r.pr === null && r.status === 'open' && !pr.isCrossRepository && r.branch === pr.headRefName))).sort((a, b) => (a.startedAt ?? '').localeCompare(b.startedAt ?? ''));
  return Object.assign(runs, { critical: runs.some((r) => r.risk === 'critical') });
};
