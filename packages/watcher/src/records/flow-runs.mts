// The flow runs of this poll, read once, and those of one pull request.
import { closeSync, openSync, readSync } from 'node:fs';
import { journalPath, listRuns, reduceRun, type RunState, validateJournalEvent } from '@cedarloom/flow/journal';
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
// The run as its journal's first line, run.started, starts it, whatever follows and however long the journal is.
function startOf(runId: string): RunState {
  const fd = openSync(journalPath(runId), 'r'), head = Buffer.alloc(1 << 20);
  try { return reduceRun(runId, [validateJournalEvent(JSON.parse(head.toString('utf8', 0, readSync(fd, head)).split('\n')[0] ?? ''))]); } finally { closeSync(fd); }
}
// Every flow run of repo that could have built pull request pr, ended ones too: by the number it recorded or by the branch it started on,
// which no later entry changes. A run whose journal cannot be read counts by its start alone, the journal's first line.
export function runsBehind(poll: Poll, repo: string, pr: { number: number; headRefName: string; isCrossRepository?: boolean }): RunState[] {
  const { runs, unreadable } = listedOf(poll);
  const lost = unreadable.flatMap(({ runId }) => { try { return [startOf(runId)]; } catch { return []; } });
  return [...runs, ...lost].filter((r) => isFlowRun(r.runId) && sameRepo(r.repo, repo) && (r.pr === pr.number || (!pr.isCrossRepository && r.branch === pr.headRefName)));
}
