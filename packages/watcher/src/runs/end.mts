// A flow run's end: its worktrees go and its hooks run.
import { existsSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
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

// Stops each worker of the run runId, as in its other branches and targets, but those in stopped, which gets each one it stops: a handled
// one too, as its step's end is recorded even where its stop failed. Throws where one is left, which may still write in the run's
// worktrees, as where its sandbox's containers still run.
function stopWorkers(runId: string, stopped: Set<string>) {
  const left: string[] = [];
  for (const { job, sessionProvider } of readJobs().jobs.filter((j) => j.flow?.run === runId && !stopped.has(j.job))) {
    try {
      const kept = (provider(sessionProvider, 'stop', job) as { containers?: { kept?: unknown } }).containers?.kept;
      if (Array.isArray(kept) && kept.length) throw new Error(`its containers not: ${kept.map(String).join('; ')}`);
    } catch (e) {
      if (!missingJob(e)) { left.push(`${job}: ${message(e)}`); continue; }
    }
    stopped.add(job);
  }
  if (left.length) throw new Error(`workers not stopped, the run's worktrees stay until they are: ${left.join('; ')}`);
}
// The file beside the run's worktree that says its commits are kept and its removal began: one broken off halfway leaves a worktree git
// cannot read.
const removing = (runId: string) => `${flowWorktree(runId)}.kept`;
// Stops the ended run's workers but those in stopped (stopWorkers), keeps its commits (keepCommits), deletes its hand-off branch, which a
// start may have pushed without recording its job, then removes its worktrees: one a worker made unremovable throws, after the others are
// removed. Where a stop or the keep fails, it throws and all of it stays for a later poll (clearEndedRuns).
function clearRun(runId: string, stopped = new Set<string>()) {
  stopWorkers(runId, stopped);
  const state = reduceRun(runId, readJournal(runId).events), mark = removing(runId);
  try {
    keepCommits(state, state.outcome);
    // A full disk may refuse the mark, and the removal is what frees it.
    try { writeFileSync(mark, ''); } catch { /* only a removal broken off halfway misses it */ }
  } catch (e) { if (!existsSync(mark)) throw e; }
  dropHandOff(state, handOffBranch(runId));
  // The side worktrees first: under no sandbox they are linked worktrees beside the run's.
  const sides = sideRoot(runId), failed: string[] = [];
  const remove = (tree: string) => { try { removeWorktree(tree); } catch (e) { failed.push(`${tree}: ${message(e)}`); } };
  for (const side of existsSync(sides) ? readdirSync(sides) : []) remove(join(sides, side));
  if (!failed.length) rmSync(sides, { recursive: true, force: true });
  remove(flowWorktree(runId));
  rmSync(outputsRoot(runId), { recursive: true, force: true });
  if (failed.length) throw new Error(`flow run ${runId}: worktrees not removed: ${failed.join('; ')}`);
  rmSync(mark, { force: true });
}

// Clears each ended run whose worktrees or outputs its end left, as where its commits were not kept, or which has a worker still running, as
// one whose start was under way when the run was cancelled.
export function clearEndedRuns(memory: Memory) {
  const working = new Set(readJobs().jobs.flatMap((j) => (j.flow && !j.handled && !j.stopped && !j.limited ? [j.flow.run] : [])));
  for (const { runId } of listRuns({ only: isFlowRun }).runs.filter((r) => r.status === 'ended')) {
    if (!working.has(runId) && ![flowWorktree, sideRoot, outputsRoot, removing].some((folder) => existsSync(folder(runId)))) continue;
    try { clearRun(runId); } catch (e) { note(memory, `flow run ${runId} worktrees`, message(e), 'warn'); }
  }
}

// The branch of the watcher's clone that holds the commits of the ended run runId, which its worktree's removal would lose.
const keptBranch = (runId: string) => `cedarloom/kept/${runId}`;
// Fetches the head of the run's worktree there where the run, ended with outcome, committed since its start and pushed it nowhere; a run
// that ended well keeps none. Throws where the commits are not kept: the worktree then has the only copy. No fetch is forced, as the owner
// may work on the branch an earlier keep of this run made: commits it does not take go on a branch of their own beside it.
function keepCommits(state: RunState, outcome: string | null) {
  const { runId } = state, tree = flowWorktree(runId), kept = keptBranch(runId), { clone, base, continued } = runStart(state);
  if ((BRANCH_SUCCESS_OUTCOMES as ReadonlySet<string | null>).has(outcome) || !existsSync(tree)) return;
  // A run whose start was not recorded ran no step, so it committed nothing.
  if (clone === null && !state.steps.length) return;
  try {
    if (runSandbox(state) !== 'none') ownGit(join(tree, '.git'), "the run's worktree");
    const head = hookFreeGit(tree)('rev-parse', '--verify', 'HEAD^{commit}').trim();
    if (head === (continued ?? base) || head === lastPush(runId)?.headSha) return;
    if (clone === null) throw new Error('its start names no clone');
    const git = hookFreeGit(clone), holds = (branch: string) => git('merge-base', '--is-ancestor', head, `refs/heads/${branch}`);
    const keep = (branch: string) => {
      git('fetch', '--quiet', '--no-tags', '--no-write-fetch-head', tree, `HEAD:refs/heads/${branch}`);
      // git leaves out the commits of a shallow worktree with a warning and exit 0.
      holds(branch);
      log(`${state.repo} flow run ${runId}: its commits are on the branch ${branch} of the watcher's clone`);
    };
    if (!git('for-each-ref', `refs/heads/${kept}`).trim()) return keep(kept);
    try { holds(kept); return; } catch { /* committed since that keep */ }
    try { keep(kept); } catch { keep(`${kept}-${head.slice(0, 12)}`); }
  } catch (e) { throw new Error(`its commits not kept on ${kept}, its worktree ${tree} stays until they are: ${message(e)}`); }
}
// Where the commits of a run that ended without success are, as a clause for the comment on its issue; empty where it made none.
export function keptAt(state: RunState): string {
  const { clone } = runStart(state), kept = keptBranch(state.runId);
  try {
    if (clone !== null && hookFreeGit(clone)('for-each-ref', `refs/heads/${kept}`).trim()) return `, and its commits are on the branch \`${kept}\` of the watcher's clone: check them, and once you push them as \`${state.branch}\`, a retry goes on from there`;
  } catch (e) { log(`${state.repo} flow run ${state.runId}: its kept branch not read: ${message(e)}`, 'warn'); }
  return state.prHead === null ? '' : `, and its commits are on the branch \`${state.branch}\``;
}

// Ends the run with outcome: stops its workers (stopWorkers), keeps its commits (keepCommits), which the hooks name (keptAt), records an end
// without success outside the journal too (recordEnd), settles its issue (ended), folds it into the indexes and clears it (clearRun), or
// leaves that to a later poll where a worker or its commits are left. ending runs before the end is recorded, so a settlement a stop
// between the two would lose is recorded first.
export function endFlowRun(runId: string, outcome: string, reason: string | undefined, hooks: FlowHooks) {
  const state = reduceRun(runId, readJournal(runId).events);
  const stopped = new Set<string>();
  let clear = true;
  for (const step of [() => stopWorkers(runId, stopped), () => keepCommits(state, outcome)]) try { step(); } catch (e) {
    clear = false;
    log(`${state.repo} flow run ${runId}: ${message(e)}`, 'warn');
  }
  if (!(BRANCH_SUCCESS_OUTCOMES as ReadonlySet<string>).has(outcome)) recordEnd(runId, outcome);
  hooks.ending?.(state);
  appendEvent(runId, { event: 'run.ended', outcome, ...(reason === undefined ? {} : { reason }), ...fingerprintOf(reduceRun(runId, readJournal(runId).events).repo ?? null) });
  hooks.ended?.(reduceRun(runId, readJournal(runId).events));
  foldRunToIndexes(runId);
  // Again with a stop and a keep: a poll may have started a worker while cedarloom cancel ended the run.
  if (clear) clearRun(runId, stopped);
}
export const stopFlowRun = (runId: string, hooks: FlowHooks = {}) => endFlowRun(runId, 'stopped', CANCELLED, hooks);
