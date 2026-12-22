// A flow run's end: its worktrees go and its hooks run.
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fingerprintOf } from '@cedarloom/flow/fingerprint';
import { appendEvent, foldRunToIndexes, readJournal, reduceRun } from '@cedarloom/flow/journal';
import { hookFreeGit } from '@cedarloom/shared/git';
import { log, message, readJobs } from '../common.mts';
import { provider } from '../starts.mts';
import { CANCELLED, type FlowHooks, flowWorktree, outputsRoot, sideRoot } from './facts.mts';
import { dropHandOff, handOffBranch } from './push.mts';

export function removeWorktree(tree: string) {
  try {
    const common = hookFreeGit(tree)('rev-parse', '--path-format=absolute', '--git-common-dir').trim();
    hookFreeGit(dirname(common))('worktree', 'remove', '--force', tree);
  } catch { rmSync(tree, { recursive: true, force: true }); }
}

// Ends the run with outcome, settles its issue (ended), folds it into the indexes, stops each worker of the run still running, as in
// its other branches and targets, deletes its hand-off branch, which a start may have pushed without recording its job, then removes its
// worktrees: one a worker made unremovable throws, after the others are removed. ending runs before the end is recorded, so a settlement
// a stop between the two would lose is recorded first.
export function endFlowRun(runId: string, outcome: string, reason: string | undefined, hooks: FlowHooks) {
  hooks.ending?.(reduceRun(runId, readJournal(runId).events));
  appendEvent(runId, { event: 'run.ended', outcome, ...(reason === undefined ? {} : { reason }), ...fingerprintOf(reduceRun(runId, readJournal(runId).events).repo ?? null) });
  hooks.ended?.(reduceRun(runId, readJournal(runId).events));
  foldRunToIndexes(runId);
  const jobs = readJobs().jobs.filter((j) => j.flow?.run === runId);
  for (const job of jobs.filter((j) => !j.handled)) {
    try { provider(job.sessionProvider, 'stop', job.job); } catch (e) { log(`${job.repo} flow run ${runId}: worker ${job.job} not stopped: ${message(e)}`, 'warn'); }
  }
  dropHandOff(reduceRun(runId, readJournal(runId).events), handOffBranch(runId));
  // The side worktrees first: under no sandbox they are linked worktrees beside the run's.
  const sides = sideRoot(runId), failed: string[] = [];
  const remove = (tree: string) => { try { removeWorktree(tree); } catch (e) { failed.push(`${tree}: ${message(e)}`); } };
  for (const side of existsSync(sides) ? readdirSync(sides) : []) remove(join(sides, side));
  if (!failed.length) rmSync(sides, { recursive: true, force: true });
  remove(flowWorktree(runId));
  rmSync(outputsRoot(runId), { recursive: true, force: true });
  if (failed.length) throw new Error(`flow run ${runId}: worktrees not removed: ${failed.join('; ')}`);
}
export const stopFlowRun = (runId: string, hooks: FlowHooks = {}) => endFlowRun(runId, 'stopped', CANCELLED, hooks);
