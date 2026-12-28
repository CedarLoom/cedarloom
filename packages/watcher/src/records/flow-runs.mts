// The flow runs of this poll, read once, and those of one pull request.
import { closeSync, openSync, readSync } from 'node:fs';
import { journalPath, listRuns, reduceRun, type RunState, validateJournalEvent } from '@cedarloom/flow/journal';
import { storedRisks } from '@cedarloom/shared/ranks';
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
// A run whose journal has a line that cannot be read, as its first line, run.started, starts it, however long the journal is. What the
// other lines say is unknown, so such a run counts as ended critical work of an unknown flow; one whose first line cannot be read names
// no pull request, and gives none.
const lostRun = (runId: string): RunState[] => {
  try {
    const fd = openSync(journalPath(runId), 'r'), head = Buffer.alloc(1 << 20);
    try { return [{ ...reduceRun(runId, [validateJournalEvent(storedRisks(JSON.parse(head.toString('utf8', 0, readSync(fd, head)).split('\n')[0] ?? '')))]), status: 'ended' as const, risk: 'critical' as const, template: null }]; } finally { closeSync(fd); }
  } catch { return []; }
};
const lostOf = (poll: Poll): RunState[] => listedOf(poll).unreadable.filter((u) => isFlowRun(u.runId)).flatMap((u) => lostRun(u.runId));
// The first run that may hold a verdict on pr and whose journal cannot be read: by its first line, else by the job of the pull request it
// is the run of; undefined without one.
export function unreadOf(poll: Poll, repo: string, pr: { number: number; headRefName: string; isCrossRepository?: boolean }): { runId: string; error: string } | undefined {
  const jobs = new Set(poll.jobs.flatMap((j) => (sameRepo(j.repo, repo) && j.pr === pr.number ? [j.flow?.run ?? j.job] : [])));
  return listedOf(poll).unreadable.find(({ runId }) => jobs.has(runId) || lostRun(runId).some((r) => sameRepo(r.repo, repo) && (r.pr === pr.number || onBranch(r, pr))));
}
const onBranch = (r: RunState, pr: { headRefName: string; isCrossRepository?: boolean }) => !pr.isCrossRepository && r.branch === pr.headRefName;
// The flow runs of repo whose pull request is pr, as this poll read the journals, an open one on its branch that recorded no pull
// request yet (one it opened before the record), never for a fork's pull request, and one on its branch whose journal cannot be read
// (lostOf); oldest first. critical: one ran at class critical.
export const flowRunsOf = (poll: Poll, repo: string, pr: { number: number; headRefName: string; isCrossRepository?: boolean }): RunState[] & { critical: boolean } => {
  const lost = lostOf(poll).filter((r) => r.pr === pr.number || onBranch(r, pr));
  const runs = [...runsOf(poll).filter((r) => isFlowRun(r.runId) && (r.pr === pr.number || (r.pr === null && r.status === 'open' && onBranch(r, pr)))), ...lost].filter((r) => sameRepo(r.repo, repo)).sort((a, b) => (a.startedAt ?? '').localeCompare(b.startedAt ?? ''));
  return Object.assign(runs, { critical: runs.some((r) => r.risk === 'critical') });
};
// Every flow run of repo that could have built pull request pr, ended ones too: by the number it recorded or by the branch it started on,
// which no later entry changes, those whose journal cannot be read too (lostOf).
export function runsBehind(poll: Poll, repo: string, pr: { number: number; headRefName: string; isCrossRepository?: boolean }): RunState[] {
  return [...runsOf(poll), ...lostOf(poll)].filter((r) => isFlowRun(r.runId) && sameRepo(r.repo, repo) && (r.pr === pr.number || onBranch(r, pr)));
}
