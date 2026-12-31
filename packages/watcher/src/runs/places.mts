// Where a step runs: its place in parallel branches and fanOut targets, its worktree, and what a merge step takes from them.
import { existsSync, lstatSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import { type AgentFlowStep, type FanOutFlowStep, type FlowStep, FlowValidationError, isAgentStep, type MergeFlowStep } from '@cedarloom/config/flow';
import type { CompletedStep, MergeRunContext } from '@cedarloom/flow/flow-exec';
import type { FlowPlan } from '@cedarloom/flow/flow-plan';
import { appendEvent, atPlace, readArtifact, readJournal, reduceRun, type RunState } from '@cedarloom/flow/journal';
import { hookFreeGit } from '@cedarloom/shared/git';
import type { Job } from '../common.mts';
import { flowWorktree, recordJson, runSandbox, runStart, sideRoot } from './facts.mts';
import { runPlan } from './plan.mts';

// Where a step occurrence runs (packages/flow/src/flow-exec.mts WaitingStep): the parallel branches it runs in, each "<parallel>:<branch>", and a
// fanOut target's index; the journal's step events carry the same (StepPlace).
export type Place = { branchPath: string[]; target?: number | undefined };
export const placeOf = (s: { branchPath?: string[] | undefined; target?: number | undefined }): Place => ({ branchPath: s.branchPath ?? [], ...(s.target === undefined ? {} : { target: s.target }) });
export const placeFields = (p: Place) => ({ ...(p.branchPath.length ? { branchPath: p.branchPath } : {}), ...(p.target === undefined ? {} : { target: p.target }) });
// A step's id, unique in its template, and a target's index name its place in file names.
export const placeName = (step: string, p: Place) => `${step}${p.target === undefined ? '' : `.t${p.target}`}`;

// The step of a plan with id, in parallel branches too: a template's step ids are unique across its branches.
export function planStep(steps: readonly FlowStep[], id: string): FlowStep | undefined {
  for (const s of steps) {
    if (s.id === id) return s;
    const inner = s.kind === 'parallel' ? s.branches.map((b) => planStep(b.steps, id)).find((x) => x !== undefined) : undefined;
    if (inner) return inner;
  }
  return undefined;
}
const writes = (steps: readonly FlowStep[]): boolean => steps.some((s) => s.writeAccess === 'workspace');

// The worktree of a step in the parallel branches of branchPath: the run's for a branch that writes, and for the first branch of a top-level
// parallel step that writes nothing, as nothing changes the run's worktree meanwhile. Any other branch reads only and runs in a side
// worktree of its own, so its steps never see another branch's writes in the middle of a step and run beside them.
export function branchTree(runId: string, plan: FlowPlan, branchPath: readonly string[]): string {
  const innermost = branchPath.at(-1);
  if (innermost === undefined) return flowWorktree(runId);
  const [parallel = '', branch = ''] = innermost.split(':');
  const step = planStep(plan.steps, parallel);
  const branches = step?.kind === 'parallel' ? step.branches : [], steps = branches.find((b) => b.id === branch)?.steps;
  if (!steps) throw new FlowValidationError(`no parallel branch ${innermost} in the run's plan`);
  const first = branchPath.length === 1 && branches[0]?.id === branch && !branches.some((b) => writes(b.steps));
  return first || writes(steps) ? flowWorktree(runId) : join(sideRoot(runId), `branch-${parallel}.${branch}`);
}
export const targetTree = (runId: string, step: string, occurrence: number, index: number) => join(sideRoot(runId), `${step}.${occurrence}.t${index}`);

// Puts side, a side worktree of the run, at the run worktree's head: made where it holds no worktree yet, else checked out there with
// its changes and untracked files dropped. Under a sandbox it is a repository of its own, as the run's worktree is, with the origin the
// run recorded at its start and the head's objects fetched from the run's worktree, so a sandboxed worker in it reaches no git folder
// outside it; else a linked worktree. A side whose worker removed or replaced its .git, or moved its work tree, is refused
// (FlowValidationError), as git there would find another repository; so is a run worktree whose objects lean on another's (alternates).
export function placeSide(state: RunState, side: string) {
  const { sandbox, origin } = runStart(state), own = sandbox !== 'none';
  const runTree = flowWorktree(state.runId), runGit = hookFreeGit(runTree);
  let head = runGit('rev-parse', '--verify', 'HEAD^{commit}').trim();
  if (!lstatSync(join(side, '.git'), { throwIfNoEntry: false })) {
    if (existsSync(side) && readdirSync(side).length) throw new FlowValidationError(`side worktree ${side} holds files but no repository`);
    if (!own) { runGit('worktree', 'add', '--detach', side, head); return; }
    if (origin === null) throw new FlowValidationError('the run recorded no origin for its side worktrees');
    runGit('init', '--quiet', side);
    try { sideGitOf(side, own)('remote', 'add', 'origin', origin); } catch (e) { rmSync(side, { recursive: true, force: true }); throw e; }
  }
  const git = checkedSide(side, own);
  if (own) {
    ownGit(join(runTree, '.git'), "the run's worktree");
    // The run worktree's head as it is now: a worker in it may have committed since.
    git('fetch', '--quiet', '--no-tags', runTree, 'HEAD');
    head = git('rev-parse', '--verify', 'FETCH_HEAD^{commit}').trim();
  }
  git('checkout', '--quiet', '--force', '--detach', head);
  git('clean', '--quiet', '-ffdx');
}

// git in a side worktree; in a side of its own, with its git folder and work tree set (GIT_DIR, GIT_WORK_TREE), which win over a
// core.worktree a worker still running there writes between a check and the next call.
const sideGitOf = (side: string, own: boolean) => hookFreeGit(side, undefined, undefined, own ? { GIT_DIR: join(side, '.git'), GIT_WORK_TREE: side } : {});

// git in a side worktree the watcher made (placeSide), refused (FlowValidationError) where its .git is gone or replaced (a folder in a
// side of its own, own, else a linked worktree's file), where its work tree lies elsewhere, or where its git folder could reach another
// repository (ownGit): git there would read or write another repository.
function checkedSide(side: string, own: boolean) {
  const made = lstatSync(join(side, '.git'), { throwIfNoEntry: false });
  if (!made) throw new FlowValidationError(`side worktree ${side}: its .git was removed`);
  if (own ? !made.isDirectory() : !made.isFile()) throw new FlowValidationError(`side worktree ${side}: its .git was replaced`);
  const git = sideGitOf(side, own);
  if (realpathSync(git('rev-parse', '--show-toplevel').trim()) !== realpathSync(side)) throw new FlowValidationError(`side worktree ${side}: its repository's work tree lies elsewhere`);
  if (own) ownGit(join(side, '.git'), `side worktree ${side}`);
  return git;
}

// Refuses the git folder of a repository of its own, which a worker can write, where git could read or write another repository
// through it: a link anywhere in it (objects/pack or packed-refs naming another repository's), a commondir, or objects/info's
// alternates or http-alternates. A fetch from or into it would read or write that repository.
export function ownGit(gitDir: string, what: string) {
  const refuse = (why: string) => { throw new FlowValidationError(`${what} could reach another repository: ${why}`); };
  if (!lstatSync(gitDir, { throwIfNoEntry: false })?.isDirectory()) refuse('its .git is no folder');
  for (const name of ['commondir', join('objects', 'info', 'alternates'), join('objects', 'info', 'http-alternates')]) {
    if (lstatSync(join(gitDir, name), { throwIfNoEntry: false })) refuse(`its .git holds ${name}`);
  }
  const link = readdirSync(gitDir, { recursive: true, withFileTypes: true }).find((e) => e.isSymbolicLink());
  if (link) refuse(`its .git holds a link, ${relative(gitDir, join(link.parentPath, link.name))}`);
}

// The commit a fanOut target's worktree held at its end (recordTargetHead), which a merge takes it at.
const targetHeadName = (side: string) => `target-${basename(side)}.json`;
// Records the head of a fanOut target's worktree as its worker ended well, read through checkedSide.
export function recordTargetHead(state: RunState, { step, tree }: AgentStep) {
  const head = checkedSide(tree, runSandbox(state) !== 'none')('rev-parse', '--verify', 'HEAD^{commit}').trim();
  recordJson(state.runId, targetHeadName(tree), 'target-head', step.id, { head });
}

// The targets of a merge step's occurrence: each target of its fanOut that ended well, with the commit its worktree held at its end,
// fetched into the worktree the merge runs in as a ref of that worktree alone.
export type MergeTarget = { index: number; agent: string; model: string; effort?: string; head: string; ref: string };
const mergeName = (step: string, place: Place, occurrence: number) => `merge-${placeName(step, place)}-${occurrence}.json`;

// Fetches into tree, the worktree a merge's occurrence runs in, the head of each target of its fanOut that ended well, from the
// target's worktree (checkedSide), as refs/worktree/cedarloom/<merge>/<occurrence>/t<index>, and records them (MergeTarget) as an
// artifact of the run, once: the merge's brief lists them, and a pick moves to the commit recorded here, not to a ref its worker can move.
// A target whose worktree's head is not the commit it ended at (recordTargetHead) is refused, as is a worktree that could reach another
// repository (ownGit).
export function mergeTargets(state: RunState, ctx: MergeRunContext, tree: string) {
  const place: Place = { branchPath: [...ctx.branchPath] }, name = mergeName(ctx.step.id, place, ctx.occurrence);
  if (state.artifacts.some((a) => a.name === name)) return;
  const own = runSandbox(state) !== 'none', git = hookFreeGit(tree);
  if (own) ownGit(join(tree, '.git'), `the worktree of merge ${ctx.step.id}`);
  const targets: MergeTarget[] = ctx.results.filter((r) => r.status === 'ok').map((r) => {
    const art = state.artifacts.findLast((a) => a.name === targetHeadName(r.workspace));
    if (!art) throw new FlowValidationError(`target ${r.index} of ${ctx.fromStep.id}: the commit it ended at was not recorded`);
    const ended = (JSON.parse(readArtifact(state.runId, art.id).toString('utf8')) as { head: string }).head;
    checkedSide(r.workspace, own);
    const ref = `refs/worktree/cedarloom/${ctx.step.id}/${ctx.occurrence}/t${r.index}`;
    git('fetch', '--quiet', '--no-tags', r.workspace, `+HEAD:${ref}`);
    const head = git('rev-parse', '--verify', `${ref}^{commit}`).trim();
    if (head !== ended) throw new FlowValidationError(`target ${r.index} of ${ctx.fromStep.id}: its worktree's head moved from ${ended}, the commit it ended at, to ${head}`);
    return { index: r.index, agent: r.agent, model: r.model, ...(r.effort === undefined ? {} : { effort: r.effort }), head, ref };
  });
  recordJson(state.runId, name, 'merge-targets', ctx.step.id, { targets });
}

// The targets mergeTargets recorded for a merge's occurrence.
export function mergeTargetsOf(state: RunState, step: string, place: Place, occurrence: number): MergeTarget[] {
  const art = state.artifacts.find((a) => a.name === mergeName(step, place, occurrence));
  if (!art) throw new Error('its targets were not recorded');
  return (JSON.parse(readArtifact(state.runId, art.id).toString('utf8')) as { targets: MergeTarget[] }).targets;
}

// The steps of state that ended, as advanceFlow replays them: a step that ended without a transition threw.
export const completedOf = (state: RunState): CompletedStep[] => state.steps.filter((s) => s.status !== 'running' && !s.textRefused).map((s) => ({ step: s.step, ...placeOf(s), ...(s.round === undefined ? {} : { round: s.round }), ...(s.transition !== undefined ? { outcome: s.transition, ...(s.selectedIndex === undefined ? {} : { selectedIndex: s.selectedIndex }) } : { error: s.reason ?? `step ${s.step} failed` }) }));

// Whether the last start of step at place in state is still open.
export const running = (state: RunState, step: string, place: Place) => state.steps.findLast((s) => s.step === step && atPlace(s, place))?.status === 'running';

// The end of the start of step at place before its last one, where that refused the pull request's text: the last one writes the text alone.
export const refusedBefore = (state: RunState, step: string, place: Place) => {
  const before = state.steps.filter((s) => s.step === step && atPlace(s, place)).at(-2);
  return before?.textRefused ? before : undefined;
};

// Records the start of step at place, in round of the review loop where it stands in one, unless a start of it there is still open (a poll that
// stopped while it ran); gives whether it did.
export function started(runId: string, step: FlowStep, place: Place, round?: number): boolean {
  if (running(reduceRun(runId, readJournal(runId).events), step.id, place)) return false;
  appendEvent(runId, { event: 'step.started', step: step.id, kind: step.kind, ...(round === undefined ? {} : { round }), ...placeFields(place) });
  return true;
}


// A step a worker runs in an open flow run: an agent or merge step, or a fanOut step's target, at its place, with its occurrence there (the nth
// start of the step at that place) and the worktree it runs in.
export type AgentStep = { state: RunState; step: AgentFlowStep | FanOutFlowStep | MergeFlowStep; place: Place; occurrence: number; tree: string };

// The steps workers run in state, an open flow run. A run whose plan fails (runPlan) has none: its advance ends it. Any other error
// throws.
export function agentStepsOf(state: RunState): AgentStep[] {
  const running = state.steps.filter((s, i) => (isAgentStep(s) || s.kind === 'merge' || (s.kind === 'fanOut' && s.target !== undefined)) && s.status === 'running' && !state.steps.slice(i + 1).some((t) => t.step === s.step && atPlace(t, s)));
  if (!running.length) return [];
  let plan: FlowPlan;
  try { plan = runPlan(state); } catch (e) {
    if (e instanceof FlowValidationError) return [];
    throw e;
  }
  return running.flatMap((r): AgentStep[] => {
    const step = planStep(plan.steps, r.step), place = placeOf(r);
    const occurrence = state.steps.filter((s) => s.step === r.step && atPlace(s, place)).length;
    if ((step !== undefined && isAgentStep(step)) || step?.kind === 'merge') return [{ state, step, place, occurrence, tree: branchTree(state.runId, plan, place.branchPath) }];
    return step?.kind === 'fanOut' && place.target !== undefined && place.target < step.targets.length ? [{ state, step, place, occurrence, tree: targetTree(state.runId, step.id, occurrence, place.target) }] : [];
  });
}
export const samePlace = (job: Job, p: AgentStep) => job.flow?.run === p.state.runId && job.flow.step === p.step.id && job.flow.occurrence === p.occurrence && atPlace(job.flow, p.place);

// Whether the step occurrence job's worker runs is still open: its run is open, and the occurrence is its step's last start there and runs.
export function stepRuns(job: Job & { flow: NonNullable<Job['flow']> }): boolean {
  const state = reduceRun(job.flow.run, readJournal(job.flow.run).events), at = placeOf(job.flow);
  const starts = state.steps.filter((x) => x.step === job.flow.step && atPlace(x, at));
  return state.status === 'open' && starts.length === job.flow.occurrence && starts.at(-1)?.status === 'running';
}
