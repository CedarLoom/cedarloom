// The watcher's flow runner (docs/watcher/index.md#flow-runs, ADR 0013): runs a flow template step by step across polls, each run in a
// worktree of its own, from its run journal. startFlowRun fetches the default branch, adds the run's worktree detached at it, compiles
// the template for the run's risk class under that worktree's config, and records run.started with the template's planHash and the step
// it starts at; advanceFlowRun, on each poll, replays the steps that ended (step.ended with its transition) through core/flow-exec.mts
// advanceFlow and runs the rest as far as they go: a read-only script step to its end, under a time limit, a gate step until its
// gate.resolved, and a terminal step ends the run (run.ended, folded into the indexes) and removes its worktree. A read-only script that
// changed the worktree ends with the transition fail. Agent, parallel, fanOut and merge steps, checks and review gates, workspace scripts
// and scripts that read a pull request or an agent's output need a sandboxed worker, which this runner does not start yet
// (CedarLoom/cedarloom#2089): a template with one is refused at start. Its own git calls go through hookFreeGit; a script's git and any
// commit made in the worktree run as the repository sets them.
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { gitEnv, resolveConfig } from '../core/config.mts';
import { advanceFlow, type CompletedStep, type LeafFlowStep, STEP_PENDING } from '../core/flow-exec.mts';
import { compileFlow, type FlowPlan } from '../core/flow-plan.mts';
import { FlowAccessError, FlowValidationError, type FlowStep, resolveStaticScript, type Risk, type TransitionOutcome } from '../core/flow.mts';
import { loadFlowById } from '../core/flows.mts';
import { hookFreeGit } from '../core/git.mts';
import { appendEvent, foldRunToIndexes, listRuns, readArtifact, readJournal, recordArtifact, reduceRun, runsRoot, type RunState } from '../core/journal.mts';
import { snapshotWorktree, verifyWriteAccess } from './write-access.mts';

// The plugin's folder, which a static script's path is relative to.
const PLUGIN = fileURLToPath(new URL('..', import.meta.url));
// The longest a script step runs.
const SCRIPT_MS = 5 * 60_000;
const ISSUE_BODY = 'issue-body';
const run = promisify(execFile);

export const isFlowRun = (runId: string) => runId.startsWith('flow-');
// The run's worktree, beside the runs folder, so a worker in it never reaches the run's journal.
export const flowWorktree = (runId: string) => join(dirname(runsRoot()), 'flow-worktrees', runId);

// Hooks of a run's advance: ended gets the state of a run that ended; untrusted says why a gate's decision in the journal may not be the
// owner's alone (a worker that could write the journal ran without a sandbox since the run started), or null.
export type FlowHooks = { ended?: ((state: RunState) => void) | undefined; untrusted?: ((state: RunState) => string | null) | undefined };

export type FlowStart = {
  repo: string;
  // The repository's clone, which the run's worktree is added to, and its default branch, fetched, which the worktree starts at.
  clone: string;
  base: string;
  branch: string;
  issue: number;
  body: string;
  risk: Risk;
  taskKeys: string[];
  // The template's id, picked by the owner's config, and the step to start at instead of its entry.
  template: string;
  step?: string | undefined;
};

// Why this runner cannot run step yet, or null.
function unsupported(step: FlowStep): string | null {
  if (step.kind === 'agent' || step.kind === 'parallel' || step.kind === 'fanOut' || step.kind === 'merge') return `${step.kind === 'agent' ? 'an' : 'a'} ${step.kind} step`;
  if (step.kind === 'gate' && (step.gateKind === 'checks' || step.gateKind === 'review')) return `a ${step.gateKind} gate, which reads a pull request`;
  if (step.kind === 'script') {
    const { context, requiredWriteAccess } = resolveStaticScript(step.scriptId);
    // A workspace script runs what the repository's config names (git-bisect its gate.before steps): only a sandboxed worker runs one.
    if (requiredWriteAccess !== 'read-only') return `script ${step.scriptId}, which writes the workspace`;
    if (context === 'pr' || context === 'agent-output') return `script ${step.scriptId}, which reads ${context === 'pr' ? 'a pull request' : "an agent's output"}`;
  }
  return null;
}

// The plan of template for a run of risk under project's config, refused where entry names no step of it, where the runner cannot run a
// step of it, or where a script step has no transition for an outcome its script gives.
function planOf(template: string, project: string, risk: Risk, entry: string | undefined): { plan: FlowPlan; planHash: string } {
  const loaded = loadFlowById(template, { project, owner: true });
  const plan = compileFlow(loaded.template, resolveConfig({ project }).flow, risk);
  if (entry !== undefined && !plan.steps.some((s) => s.id === entry && s.kind !== 'terminal')) throw new FlowValidationError(`template ${template} has no step ${entry} to start at in a ${risk} run`);
  for (const step of plan.steps) {
    const why = unsupported(step);
    if (why) throw new FlowValidationError(`template ${template}: step ${step.id} is ${why}, which the watcher's flow runs do not run yet (CedarLoom/cedarloom#2089)`);
    if (step.kind !== 'script') continue;
    const missing = [...new Set([...Object.values(resolveStaticScript(step.scriptId).exits), 'fail' as const])].filter((o) => step.transitions[o] === undefined);
    if (missing.length) throw new FlowValidationError(`template ${template}: step ${step.id} has no transition for ${missing.join(', ')}, which script ${step.scriptId} gives`);
  }
  return { plan, planHash: loaded.planHash };
}

// Starts a flow run of start's issue, which advanceFlowRun runs; gives its id. A template it cannot run, or a worktree it cannot add,
// throws with no run recorded; a run whose issue body is not recorded ends failed.
export function startFlowRun(start: FlowStart, hooks: FlowHooks = {}): string {
  const runId = `flow-${Date.now()}-${randomBytes(4).toString('hex')}`;
  const tree = flowWorktree(runId);
  const git = hookFreeGit(start.clone);
  git('fetch', '--quiet', 'origin', `+refs/heads/${start.base}:refs/remotes/origin/${start.base}`);
  git('worktree', 'add', '--detach', tree, `refs/remotes/origin/${start.base}`);
  let planHash: string;
  try {
    ({ planHash } = planOf(start.template, tree, start.risk, start.step));
  } catch (e) {
    removeWorktree(tree);
    throw e;
  }
  appendEvent(runId, { event: 'run.started', repo: start.repo, template: start.template, risk: start.risk, issue: start.issue, pr: null, branch: start.branch, taskKeys: start.taskKeys, planHash, ...(start.step === undefined ? {} : { entry: start.step }) });
  try {
    const tmp = mkdtempSync(join(tmpdir(), 'cedarloom-flow-'));
    try {
      writeFileSync(join(tmp, 'issue.md'), start.body);
      recordArtifact(runId, { sourcePath: join(tmp, 'issue.md'), name: 'issue.md', kind: ISSUE_BODY });
    } finally { rmSync(tmp, { recursive: true, force: true }); }
  } catch (e) {
    endRun(runId, 'failed', `the issue body was not recorded: ${(e as Error).message.split('\n')[0] ?? ''}`, hooks);
  }
  return runId;
}

// The steps of state that ended, as advanceFlow replays them: a step that ended without a transition threw.
const completedOf = (state: RunState): CompletedStep[] => state.steps.filter((s) => s.status !== 'running').map((s) => (s.transition !== undefined ? { step: s.step, branchPath: [], outcome: s.transition } : { step: s.step, branchPath: [], error: s.reason ?? `step ${s.step} failed` }));

// Records step's start, unless a start of it is still open (a poll that stopped while it ran).
function started(runId: string, step: LeafFlowStep) {
  const state = reduceRun(runId, readJournal(runId).events);
  if (state.steps.findLast((s) => s.step === step.id)?.status === 'running') return;
  appendEvent(runId, { event: 'step.started', step: step.id, kind: step.kind });
}

// The args a script's context takes from the run, and the folder to remove after it.
function contextArgs(runId: string, state: RunState, context: string | null): { args: string[]; tmp: string | null } {
  if (context === 'issue') return { args: [`${state.repo}#${state.issue}`], tmp: null };
  if (context === 'repo') return { args: [state.repo ?? ''], tmp: null };
  if (context === 'issue-body') {
    const art = state.artifacts.find((a) => a.kind === ISSUE_BODY);
    if (!art) throw new Error('the run recorded no issue body');
    const tmp = mkdtempSync(join(tmpdir(), 'cedarloom-flow-'));
    writeFileSync(join(tmp, 'issue.md'), readArtifact(runId, art.id));
    return { args: [join(tmp, 'issue.md')], tmp };
  }
  return { args: [], tmp: null };
}

// Runs a read-only script step in the run's worktree, without holding the poll's event loop: its exit status's transition, else fail
// with the last line it wrote, or why it did not end; one that changed the worktree fails, naming the change.
async function runScript(runId: string, state: RunState, step: Extract<LeafFlowStep, { kind: 'script' }>): Promise<{ outcome: TransitionOutcome; output?: unknown }> {
  const desc = resolveStaticScript(step.scriptId);
  const tree = flowWorktree(runId);
  const before = snapshotWorktree(tree);
  const { args, tmp } = contextArgs(runId, state, desc.context);
  let status: number | null = 0, said = '';
  try {
    const child = run(process.execPath, [join(PLUGIN, desc.scriptPath), ...desc.fixedArgs, ...(step.args ?? []), ...args], { cwd: tree, env: gitEnv(), encoding: 'utf8', timeout: SCRIPT_MS, killSignal: 'SIGKILL', maxBuffer: 1 << 20, windowsHide: true });
    child.child.stdin?.end();
    await child;
  } catch (e) {
    const x = e as { code?: unknown; signal?: unknown; stdout?: string; stderr?: string; message: string };
    status = typeof x.code === 'number' ? x.code : null;
    said = x.signal ? `ended by ${String(x.signal)}${x.signal === 'SIGKILL' ? `, past ${SCRIPT_MS / 60_000} minutes` : ''}` : (x.stderr || x.stdout || x.message).trim().split('\n').at(-1) ?? '';
  } finally { if (tmp) rmSync(tmp, { recursive: true, force: true }); }
  try { verifyWriteAccess(tree, 'read-only', before); } catch (e) {
    if (e instanceof FlowAccessError) return { outcome: 'fail', output: e.message };
    throw e;
  }
  const outcome = status === null ? undefined : desc.exits[status];
  return { outcome: outcome ?? 'fail', output: said };
}

// A gate step: opens its gate once, on the worktree's head, and waits until a person resolves it. A run whose gate decision may not be
// the owner's alone (untrusted) fails: that stays true for the rest of the run.
function runGate(runId: string, state: RunState, step: Extract<LeafFlowStep, { kind: 'gate' }>, occurrence: number, hooks: FlowHooks): { outcome: TransitionOutcome } | typeof STEP_PENDING {
  const gateId = `${step.id}.${occurrence}`;
  const why = hooks.untrusted?.(state);
  if (why) throw new FlowValidationError(`gate ${gateId}: ${why}, so its decision would not be the owner's alone`);
  const gate = state.gates[gateId];
  if (!gate) {
    const head = hookFreeGit(flowWorktree(runId))('rev-parse', '--verify', 'HEAD').trim();
    appendEvent(runId, { event: 'gate.opened', gateId, kind: step.gateKind, headSha: head, step: step.id });
    return STEP_PENDING;
  }
  if (gate.status !== 'resolved') return STEP_PENDING;
  return { outcome: gate.decision === 'approved' ? 'approved' : 'rejected' };
}

function removeWorktree(tree: string) {
  try {
    const common = hookFreeGit(tree)('rev-parse', '--path-format=absolute', '--git-common-dir').trim();
    hookFreeGit(dirname(common))('worktree', 'remove', '--force', tree);
  } catch { rmSync(tree, { recursive: true, force: true }); }
}

// Ends the run with outcome, removes its worktree, settles its issue (ended), then folds it into the indexes.
function endRun(runId: string, outcome: string, reason: string | undefined, hooks: FlowHooks) {
  appendEvent(runId, { event: 'run.ended', outcome, ...(reason === undefined ? {} : { reason }) });
  removeWorktree(flowWorktree(runId));
  hooks.ended?.(reduceRun(runId, readJournal(runId).events));
  foldRunToIndexes(runId);
}

// Runs an open flow run as far as it goes from its journal: the steps that ended replay, the rest run. A run whose template changed
// since its start (another planHash), or whose journal does not fit its plan, ends failed; any other error leaves it open for the next
// poll and throws. Gives the run's state.
export async function advanceFlowRun(runId: string, hooks: FlowHooks = {}): Promise<RunState> {
  const state = reduceRun(runId, readJournal(runId).events);
  if (state.status === 'ended') return state;
  try {
    const { plan, planHash } = planOf(state.template ?? '', flowWorktree(runId), state.risk ?? 'critical', state.entry ?? undefined);
    if (planHash !== state.planHash) throw new FlowValidationError(`template ${state.template} changed since the run started`);
    const out = await advanceFlow(plan, {
      completed: completedOf(state),
      ...(state.entry === null ? {} : { entry: state.entry }),
      onComplete: (done) => {
        if ('error' in done) appendEvent(runId, { event: 'step.ended', step: done.step, outcome: 'failed', reason: done.error });
        else appendEvent(runId, { event: 'step.ended', step: done.step, outcome: done.outcome === 'fail' ? 'failed' : 'ok', transition: done.outcome, ...(done.outcome === 'fail' && typeof done.output === 'string' && done.output ? { reason: done.output } : {}) });
      },
      runStep: (ctx) => {
        const now = reduceRun(runId, readJournal(runId).events);
        if (ctx.step.kind === 'gate') {
          if (!now.gates[`${ctx.step.id}.${ctx.occurrence}`]) started(runId, ctx.step);
          return runGate(runId, now, ctx.step, ctx.occurrence, hooks);
        }
        if (ctx.step.kind !== 'script') throw new FlowValidationError(`step ${ctx.step.id}: a ${ctx.step.kind} step, which the watcher's flow runs do not run yet`);
        started(runId, ctx.step);
        return runScript(runId, now, ctx.step);
      },
    });
    if (out.status === 'done') endRun(runId, out.terminalOutcome, undefined, hooks);
  } catch (e) {
    if (!(e instanceof FlowValidationError) || reduceRun(runId, readJournal(runId).events).status === 'ended') throw e;
    endRun(runId, 'failed', e.message.split('\n')[0] ?? '', hooks);
  }
  return reduceRun(runId, readJournal(runId).events);
}

// Ends an open flow run as stopped, at the owner's cancel; a poll that advances it meanwhile fails to record its step and logs it.
export const stopFlowRun = (runId: string, hooks: FlowHooks = {}) => endRun(runId, 'stopped', 'cancelled by the owner', hooks);

// The open flow runs, newest first.
export const openFlowRuns = (): RunState[] => listRuns({ only: isFlowRun }).runs.filter((r) => r.status === 'open').sort((a, b) => (b.startedAt ?? '').localeCompare(a.startedAt ?? ''));

// Advances every open flow run, one after another; a run that fails to advance is logged by say and tried again on the next poll.
export async function advanceFlowRuns(hooks: FlowHooks, say: (line: string) => void): Promise<void> {
  for (const u of listRuns({ only: isFlowRun }).unreadable) say(`flow run ${u.runId} unreadable: ${u.error}`);
  for (const r of openFlowRuns()) {
    try { await advanceFlowRun(r.runId, hooks); } catch (e) { say(`flow run ${r.runId} not advanced: ${(e as Error).message.split('\n')[0] ?? ''}`); }
  }
}
