// A flow run's end: its worktrees go and its hooks run.
import { closeSync, constants, existsSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { BRANCH_SUCCESS_OUTCOMES } from '@cedarloom/config/flow';
import { fingerprintOf } from '@cedarloom/flow/fingerprint';
import { appendEvent, foldRunToIndexes, listRuns, readJournal, reduceRun, type RunState } from '@cedarloom/flow/journal';
import { hookFreeGit } from '@cedarloom/shared/git';
import { log, type Memory, message, missingJob, note, readJobs } from '../common.mts';
import { provider } from '../starts.mts';
import { refOf } from '../queue.mts';
import { CANCELLED, type FlowHooks, flowWorktree, isFlowRun, issueHome, lastPush, outputsRoot, recordEnd, runSandbox, runStart, sideRoot } from './facts.mts';
import { ownGit } from './places.mts';
import { dropHandOff, handOffBranch, holdHandOff, NOT_PUSHED, pushBranch, UNLANDED } from './push.mts';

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
// Whether the worktree of the ended run runId is left with commits its end may not have kept yet.
export const unkept = (runId: string) => existsSync(flowWorktree(runId)) && !existsSync(removing(runId));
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
// The branches there that hold commits of the run runId, among them those beside keptBranch.
const keptBranches = (git: Git, runId: string, ...contains: string[]) => git('for-each-ref', '--format=%(refname:lstrip=2)', ...contains, `refs/heads/${keptBranch(runId)}`, `refs/heads/${keptBranch(runId)}-*`).split('\n').filter(Boolean);
type Git = ReturnType<typeof hookFreeGit>;
// The commit a rebase under way in tree, by git, started from, as its folder dir says; null for none, or where dir names none git has.
function rebasedFrom(git: Git, dir: string): string | null {
  const path = git('rev-parse', '--path-format=absolute', '--git-path', `${dir}/orig-head`).trim();
  let tip: string;
  try {
    // Not blocking: a worker may have put a FIFO there, whose read would never end.
    const file = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK);
    try { tip = readFileSync(file, 'utf8').trim(); } finally { closeSync(file); }
  } catch (e) { if (['ENOENT', 'ENOTDIR', 'EISDIR'].includes((e as NodeJS.ErrnoException).code ?? '')) return null; throw e; }
  if (!/^[0-9a-f]{40,64}$/.test(tip)) return null;
  try { return git('rev-parse', '--verify', `${tip}^{commit}`).trim(); } catch (e) { if ((e as { status?: unknown }).status === 128) return null; throw e; }
}
// The commits only tree, the worktree of state's run, may lead to, the fullest first: the tip a rebase under way there started from, the
// head, but not one of origin's that rebase applied nothing on yet, and what the hand-off branch holds that no step landed (holdHandOff),
// which is read last, so a failed read of origin leaves the others kept.
function* tipsOf(state: RunState, tree: string) {
  const git = hookFreeGit(tree), head = git('rev-parse', '--verify', 'HEAD^{commit}').trim();
  const beside = (tip: string | null): tip is string => { if (!tip) return false; try { git('merge-base', '--is-ancestor', tip, head); return false; } catch { return true; } };
  const rebased = ['rebase-merge', 'rebase-apply'].map((dir) => rebasedFrom(git, dir)).filter(beside);
  yield* rebased;
  if (!rebased.length || !git('for-each-ref', '--contains', head, 'refs/remotes').trim()) yield head;
  if (readJobs().jobs.some((j) => j.flow?.run === state.runId && j.flow.handOff)) holdHandOff(state, tree);
  const unlanded = git('for-each-ref', '--format=%(objectname)', UNLANDED).trim();
  if (beside(unlanded)) yield unlanded;
}
// Fetches there what the run, ended with outcome, committed since its start and pushed nowhere (tipsOf); a run that ended well keeps none.
// Throws where the commits are not kept: the worktree then has the only copy. No fetch is forced, as the owner may work on the branch an
// earlier keep of this run made: commits it does not take go on a branch of their own beside it.
function keepCommits(state: RunState, outcome: string | null) {
  const { runId } = state, tree = flowWorktree(runId), kept = keptBranch(runId), { clone, base, continued } = runStart(state);
  if ((BRANCH_SUCCESS_OUTCOMES as ReadonlySet<string | null>).has(outcome) || !existsSync(tree)) return;
  // A run whose start was not recorded ran no step, so it committed nothing.
  if (clone === null && !state.steps.length) return;
  try {
    if (runSandbox(state) !== 'none') ownGit(join(tree, '.git'), "the run's worktree");
    const known = [continued ?? base, lastPush(runId)?.headSha];
    for (const tip of tipsOf(state, tree)) {
      if (known.includes(tip)) continue;
      if (clone === null) throw new Error('its start names no clone');
      const git = hookFreeGit(clone);
      const keep = (branch: string) => {
        // Protocol 2 gives a commit that no ref of the worktree names.
        git('-c', 'protocol.version=2', 'fetch', '--quiet', '--no-tags', '--no-write-fetch-head', tree, `${tip}:refs/heads/${branch}`);
        // git leaves out the commits of a shallow worktree with a warning and exit 0.
        git('merge-base', '--is-ancestor', tip, `refs/heads/${branch}`);
        log(`${state.repo} flow run ${runId}: its commits are on the branch ${branch} of the watcher's clone`);
      };
      const made = keptBranches(git, runId);
      if (made.length) try { if (keptBranches(git, runId, '--contains', tip).length) continue; } catch { /* the clone does not have it */ }
      try { keep(kept); } catch (e) {
        if (!made.length) throw e;
        keep(`${kept}-${tip.slice(0, 12)}`);
      }
    }
  } catch (e) { throw new Error(`its commits not kept on ${kept}, its worktree ${tree} stays until they are: ${message(e)}`); }
}
// What only the owner can do with the commits of state's run on the branch kept, as a push the watcher never makes.
const byHand = (state: RunState, kept: string) => `The watcher never pushes a change of a file that defines the checks, as those in \`.github/workflows/\`, or of a path no command can quote, so a retry would end the same way: check the commits, then push ${kept}${state.pr === null ? ' and open the pull request yourself' : ''}`;
const pushOf = (state: RunState, kept: string) => `them from that clone with \`git push origin ${kept}:${state.branch}\``;
// Pushes the commits state's ended run kept to its branch on origin, which its retry goes on from, as pushBranch pushes a run's. Gives the
// commit now there and the kept branches beside it, which hold other commits; null where the run kept none. A push that is refused or fails throws
// what the owner can do.
export function pushKept(state: RunState): { head: string; beside: string[] } | null {
  const { clone, origin } = runStart(state);
  if (clone === null) {
    if (!state.steps.length) return null;
    throw new Error(`the start of flow run ${state.runId} names no clone, so its commits were not found`);
  }
  const git = hookFreeGit(clone), [kept, ...beside] = keptBranches(git, state.runId);
  if (kept === undefined) return null;
  const head = git('rev-parse', '--verify', `refs/heads/${kept}^{commit}`).trim();
  try { pushBranch(state, clone, head, origin ?? 'origin'); } catch (e) {
    const why = message(e);
    throw new Error(`nothing pushed: ${why}. The commits are on the branch \`${kept}\` of ${clone}. ${why.endsWith(NOT_PUSHED) ? byHand(state, pushOf(state, kept)) : 'Once that is settled, run the command again, or start without them with `--fresh`'}`);
  }
  return { head, beside };
}
// Where the commits of a run that ended without success are, as a clause for the comment on its issue; empty where it made none.
export function keptAt(state: RunState): string {
  const { clone } = runStart(state), others = state.prHead === null ? 'its commits are' : `its commits are on the branch \`${state.branch}\`, and others, which it did not push or no step took, are`;
  try {
    const kept = clone === null ? [] : keptBranches(hookFreeGit(clone), state.runId), many = kept.length > 1;
    const at = `, and ${others} on the ${many ? 'branches' : 'branch'} ${kept.map((branch) => `\`${branch}\``).join(' and ')} of the watcher's clone`;
    const push = many ? `those to go on from, from that clone with \`git push origin <branch>:${state.branch}\`` : pushOf(state, kept[0] ?? '');
    // A retry would meet the same refusal, also once the branch is on origin.
    if (kept.length && state.reason?.endsWith(NOT_PUSHED)) return `${at}. ${byHand(state, push)}`;
    // The runs whose kept commits `cedarloom retry` pushes (commands/retry.mts): with a pull request it retries that one.
    if (kept.length && state.pr === null && state.issue !== null && state.trigger === null && state.batch === null) return `${at}: check them, then \`cedarloom retry ${refOf(issueHome(state), state.issue, state.key)}\` goes on from there`;
    if (kept.length) return `${at}: check them, and once you push ${push}, a retry goes on from there`;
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
