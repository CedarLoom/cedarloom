// A flow run's end: its worktrees go and its hooks run.
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fingerprintOf } from '@cedarloom/flow/fingerprint';
import { appendEvent, foldRunToIndexes, listRuns, readJournal, reduceRun } from '@cedarloom/flow/journal';
import { hookFreeGit } from '@cedarloom/shared/git';
import { log, type Memory, message, missingJob, note, readJobs } from '../common.mts';
import { provider } from '../starts.mts';
import { CANCELLED, type FlowHooks, flowWorktree, isFlowRun, outputsRoot, sideRoot } from './facts.mts';
import { dropHandOff, handOffBranch } from './push.mts';

export function removeWorktree(tree: string) {
  try {
    const common = hookFreeGit(tree)('rev-parse', '--path-format=absolute', '--git-common-dir').trim();
    hookFreeGit(dirname(common))('worktree', 'remove', '--force', tree);
  } catch { rmSync(tree, { recursive: true, force: true }); }
}

// Stops each worker of the ended run runId still running, as in its other branches and targets, deletes its hand-off branch, which a start
// may have pushed without recording its job, then removes its worktrees: one a worker made unremovable throws, after the others are
// removed. Where a stop fails its worker may still write there, so all of it stays for a later poll (clearEndedRuns).
function clearRun(runId: string) {
  let left = false;
  for (const job of readJobs().jobs.filter((j) => j.flow?.run === runId && !j.handled)) {
    try { provider(job.sessionProvider, 'stop', job.job); } catch (e) {
      if (missingJob(e)) continue;
      left = true;
      log(`${job.repo} flow run ${runId}: worker ${job.job} not stopped, the run's worktrees stay until it is: ${message(e)}`, 'warn');
    }
  }
  if (left) return;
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

// Clears each ended run whose worktrees or outputs its end left.
export function clearEndedRuns(memory: Memory) {
  for (const { runId } of listRuns({ only: isFlowRun }).runs.filter((r) => r.status === 'ended')) {
    if (![flowWorktree, sideRoot, outputsRoot].some((folder) => existsSync(folder(runId)))) continue;
    try { clearRun(runId); } catch (e) { note(memory, `flow run ${runId} worktrees`, message(e), 'warn'); }
  }
}

// Ends the run with outcome, settles its issue (ended), folds it into the indexes and clears it (clearRun). ending runs before the end is
// recorded, so a settlement a stop between the two would lose is recorded first.
export function endFlowRun(runId: string, outcome: string, reason: string | undefined, hooks: FlowHooks) {
  hooks.ending?.(reduceRun(runId, readJournal(runId).events));
  appendEvent(runId, { event: 'run.ended', outcome, ...(reason === undefined ? {} : { reason }), ...fingerprintOf(reduceRun(runId, readJournal(runId).events).repo ?? null) });
  hooks.ended?.(reduceRun(runId, readJournal(runId).events));
  foldRunToIndexes(runId);
  clearRun(runId);
}
export const stopFlowRun = (runId: string, hooks: FlowHooks = {}) => endFlowRun(runId, 'stopped', CANCELLED, hooks);
