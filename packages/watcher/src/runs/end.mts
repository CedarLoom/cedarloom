// A flow run's end: its worktrees go and its hooks run.
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { BRANCH_SUCCESS_OUTCOMES } from '@cedarloom/config/flow';
import { fingerprintOf } from '@cedarloom/flow/fingerprint';
import { appendEvent, foldRunToIndexes, listRuns, readJournal, reduceRun, type RunState } from '@cedarloom/flow/journal';
import { hookFreeGit } from '@cedarloom/shared/git';
import { log, type Memory, message, missingJob, note, readJobs } from '../common.mts';
import { provider } from '../starts.mts';
import { CANCELLED, type FlowHooks, flowWorktree, isFlowRun, lastPush, outputsRoot, recordEnd, runSandbox, runStart, sideRoot } from './facts.mts';
import { ownGit } from './places.mts';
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

// Clears each ended run whose worktrees or outputs its end left, or which has a worker still running, as one whose start was under way when
// the run was cancelled.
export function clearEndedRuns(memory: Memory) {
  const working = new Set(readJobs().jobs.flatMap((j) => (j.flow && !j.handled && !j.stopped && !j.limited ? [j.flow.run] : [])));
  for (const { runId } of listRuns({ only: isFlowRun }).runs.filter((r) => r.status === 'ended')) {
    if (!working.has(runId) && ![flowWorktree, sideRoot, outputsRoot].some((folder) => existsSync(folder(runId)))) continue;
    try { clearRun(runId); } catch (e) { note(memory, `flow run ${runId} worktrees`, message(e), 'warn'); }
  }
}

// The branch of the watcher's clone that holds the commits of the ended run runId, which its worktree's removal would lose.
const keptBranch = (runId: string) => `cedarloom/kept/${runId}`;
// Fetches the head of the run's worktree there where the run committed since its start and pushed it nowhere.
function keepCommits(state: RunState) {
  const { runId } = state, tree = flowWorktree(runId), { clone, base, continued } = runStart(state);
  if (clone === null || !existsSync(tree)) return;
  try {
    if (runSandbox(state) !== 'none') ownGit(join(tree, '.git'), "the run's worktree");
    const head = hookFreeGit(tree)('rev-parse', '--verify', 'HEAD^{commit}').trim();
    if (head === (continued ?? base) || head === lastPush(runId)?.headSha) return;
    hookFreeGit(clone)('fetch', '--quiet', '--no-tags', '--no-write-fetch-head', tree, `+HEAD:refs/heads/${keptBranch(runId)}`);
  } catch (e) { log(`${state.repo} flow run ${runId}: its commits not kept: ${message(e)}`, 'warn'); }
}
// Where the commits of a run that ended without success are, as a clause for the comment on its issue; empty where it made none.
export function keptAt(state: RunState): string {
  const { clone } = runStart(state), kept = keptBranch(state.runId);
  try {
    if (clone !== null && hookFreeGit(clone)('for-each-ref', `refs/heads/${kept}`).trim()) return `, and its commits are on the branch \`${kept}\` of the watcher's clone: check them, and once you push them as \`${state.branch}\`, a retry goes on from there`;
  } catch (e) { log(`${state.repo} flow run ${state.runId}: its kept branch not read: ${message(e)}`, 'warn'); }
  return state.prHead === null ? '' : `, and its commits are on the branch \`${state.branch}\``;
}

// Ends the run with outcome, keeps its commits unless it ended well (keepCommits), records an end without success outside the journal too (recordEnd), settles its issue (ended), folds it into the indexes and clears it (clearRun). ending runs before the end is
// recorded, so a settlement a stop between the two would lose is recorded first.
export function endFlowRun(runId: string, outcome: string, reason: string | undefined, hooks: FlowHooks) {
  const state = reduceRun(runId, readJournal(runId).events);
  if (!(BRANCH_SUCCESS_OUTCOMES as ReadonlySet<string>).has(outcome)) {
    keepCommits(state);
    recordEnd(runId, outcome);
  }
  hooks.ending?.(state);
  appendEvent(runId, { event: 'run.ended', outcome, ...(reason === undefined ? {} : { reason }), ...fingerprintOf(reduceRun(runId, readJournal(runId).events).repo ?? null) });
  hooks.ended?.(reduceRun(runId, readJournal(runId).events));
  foldRunToIndexes(runId);
  clearRun(runId);
}
export const stopFlowRun = (runId: string, hooks: FlowHooks = {}) => endFlowRun(runId, 'stopped', CANCELLED, hooks);
