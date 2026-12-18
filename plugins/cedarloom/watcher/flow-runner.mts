// The watcher's flow runner (docs/watcher/index.md#flow-runs, ADR 0013): runs a flow template step by step across polls, each run in a
// worktree of its own, from its run journal. startFlowRun compiles the template for the run's risk class, creates the worktree, detached
// at the default branch, and records run.started with the template's planHash and the step it starts at; advanceFlowRun, on each poll, replays the
// steps that ended (step.ended with its transition) through core/flow-exec.mts advanceFlow and runs the rest as far as they go: a script
// step to its end, under a time limit, a gate step until its gate.resolved, and a terminal step ends the run (run.ended, folded into the
// indexes) and removes its worktree. A read-only script that changed the worktree ends with the transition fail. Agent, parallel, fanOut
// and merge steps, checks and review gates, and scripts that read a pull request or an agent's output need a worker, which this runner
// does not start yet (CedarLoom/cedarloom#2089): a template with one is refused at start. Its git calls go through hookFreeGit, which
// guards the watcher's own calls only; a script's own git and commits run as the repository sets them.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gitEnv, resolveConfig } from '../core/config.mts';
import { advanceFlow, type CompletedStep, type LeafFlowStep, STEP_PENDING, type StepRunContext } from '../core/flow-exec.mts';
import { compileFlow, type FlowPlan } from '../core/flow-plan.mts';
import { FlowAccessError, FlowValidationError, type FlowStep, resolveStaticScript, type Risk, type TransitionOutcome } from '../core/flow.mts';
import { loadFlowById } from '../core/flows.mts';
import { hookFreeGit } from '../core/git.mts';
import { appendEvent, foldRunToIndexes, listRuns, readArtifact, readJournal, recordArtifact, reduceRun, runDir, type RunState } from '../core/journal.mts';
import { snapshotWorktree, verifyWriteAccess } from './write-access.mts';

// The plugin's folder, which a static script's path is relative to.
const PLUGIN = fileURLToPath(new URL('..', import.meta.url));
// The longest a script step runs: the poll waits for it.
export const SCRIPT_MS = 5 * 60_000;
const ISSUE_BODY = 'issue-body';

export const isFlowRun = (runId: string) => runId.startsWith('flow-');
// The run's worktree, in its run folder.
export const flowWorktree = (runId: string) => join(runDir(runId), 'worktree');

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
    const { context } = resolveStaticScript(step.scriptId);
    if (context === 'pr' || context === 'agent-output') return `script ${step.scriptId}, which reads ${context === 'pr' ? 'a pull request' : "an agent's output"}`;
  }
  return null;
}

// The plan of template for a run of risk under project's config, refused where entry names no step of it or where the runner cannot
// run a step of it.
function planOf(template: string, project: string, risk: Risk, entry: string | undefined): { plan: FlowPlan; planHash: string } {
  const loaded = loadFlowById(template, { project, owner: true });
  const plan = compileFlow(loaded.template, resolveConfig({ project }).flow, risk);
  if (entry !== undefined && !plan.steps.some((s) => s.id === entry && s.kind !== 'terminal')) throw new FlowValidationError(`template ${template} has no step ${entry} to start at in a ${risk} run`);
  for (const step of plan.steps) {
    const why = unsupported(step);
    if (why) throw new FlowValidationError(`template ${template}: step ${step.id} is ${why}, which the watcher's flow runs do not run yet (CedarLoom/cedarloom#2089)`);
  }
  return { plan, planHash: loaded.planHash };
}

// Starts a flow run of start's issue, which advanceFlowRun runs; gives its id. A template it cannot run throws before anything is
// created; a run whose worktree or issue body is not set up ends failed.
export function startFlowRun(start: FlowStart, ended?: (state: RunState) => void): string {
  const { planHash } = planOf(start.template, start.clone, start.risk, start.step);
  const runId = `flow-${Date.now()}-${randomBytes(4).toString('hex')}`;
  appendEvent(runId, { event: 'run.started', repo: start.repo, template: start.template, risk: start.risk, issue: start.issue, pr: null, branch: start.branch, taskKeys: start.taskKeys, planHash, ...(start.step === undefined ? {} : { entry: start.step }) });
  try {
    const tmp = mkdtempSync(join(tmpdir(), 'cedarloom-flow-'));
    try {
      writeFileSync(join(tmp, 'issue.md'), start.body);
      recordArtifact(runId, { sourcePath: join(tmp, 'issue.md'), name: 'issue.md', kind: ISSUE_BODY });
    } finally { rmSync(tmp, { recursive: true, force: true }); }
    const git = hookFreeGit(start.clone);
    git('fetch', '--quiet', 'origin', `+refs/heads/${start.base}:refs/remotes/origin/${start.base}`);
    git('worktree', 'add', '--detach', flowWorktree(runId), `refs/remotes/origin/${start.base}`);
  } catch (e) {
    endRun(runId, 'failed', `the run's worktree or issue body was not set up: ${(e as Error).message.split('\n')[0] ?? ''}`, ended);
  }
  return runId;
}

// The steps of state that ended, as advanceFlow replays them: a step that ended without a transition threw.
const completedOf = (state: RunState): CompletedStep[] => state.steps.filter((s) => s.status !== 'running').map((s) => (s.transition !== undefined ? { step: s.step, branchPath: [], outcome: s.transition } : { step: s.step, branchPath: [], error: s.reason ?? `step ${s.step} failed` }));

// Records step's start, unless a start of it is still open (a poll that stopped while it ran).
function started(runId: string, step: StepRunContext['step']) {
  const state = reduceRun(runId, readJournal(runId).events);
  if (state.steps.findLast((s) => s.step === step.id)?.status === 'running') return;
  appendEvent(runId, { event: 'step.started', step: step.id, kind: step.kind });
}

// The args a script's context takes from the run, and the files to remove after it.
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

// Runs a script step in the run's worktree: its exit status's transition, else fail; a read-only one that changed the worktree fails.
function runScript(runId: string, state: RunState, step: Extract<LeafFlowStep, { kind: 'script' }>): { outcome: TransitionOutcome; output?: unknown } {
  const desc = resolveStaticScript(step.scriptId);
  const tree = flowWorktree(runId);
  const before = step.writeAccess === 'read-only' ? snapshotWorktree(tree) : null;
  const { args, tmp } = contextArgs(runId, state, desc.context);
  let r;
  try {
    r = spawnSync(process.execPath, [join(PLUGIN, desc.scriptPath), ...desc.fixedArgs, ...(step.args ?? []), ...args], { cwd: tree, env: gitEnv(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: SCRIPT_MS, killSignal: 'SIGKILL', maxBuffer: 1 << 20, windowsHide: true });
  } finally { if (tmp) rmSync(tmp, { recursive: true, force: true }); }
  if (before) {
    try { verifyWriteAccess(tree, 'read-only', before); } catch (e) {
      if (e instanceof FlowAccessError) return { outcome: 'fail', output: e.message };
      throw e;
    }
  }
  const outcome = r.status === null ? undefined : desc.exits[r.status];
  return { outcome: outcome ?? 'fail', output: (r.stderr || r.stdout).trim().split('\n').at(-1) ?? '' };
}

// A gate step: opens its gate once, on the worktree's head, and waits until a person resolves it.
function runGate(runId: string, state: RunState, step: Extract<LeafFlowStep, { kind: 'gate' }>, occurrence: number): { outcome: TransitionOutcome } | typeof STEP_PENDING {
  const gateId = `${step.id}.${occurrence}`;
  const gate = state.gates[gateId];
  if (!gate) {
    const head = hookFreeGit(flowWorktree(runId))('rev-parse', '--verify', 'HEAD').trim();
    appendEvent(runId, { event: 'gate.opened', gateId, kind: step.gateKind, headSha: head, step: step.id });
    return STEP_PENDING;
  }
  if (gate.status !== 'resolved') return STEP_PENDING;
  return { outcome: gate.decision === 'approved' ? 'approved' : 'rejected' };
}

// Ends the run with outcome, folds it into the indexes and removes its worktree; ended then gets the run's state.
function endRun(runId: string, outcome: string, reason: string | undefined, ended?: (state: RunState) => void) {
  appendEvent(runId, { event: 'run.ended', outcome, ...(reason === undefined ? {} : { reason }) });
  foldRunToIndexes(runId);
  const tree = flowWorktree(runId);
  try {
    const common = hookFreeGit(tree)('rev-parse', '--path-format=absolute', '--git-common-dir').trim();
    hookFreeGit(dirname(common))('worktree', 'remove', '--force', tree);
  } catch { rmSync(tree, { recursive: true, force: true }); }
  ended?.(reduceRun(runId, readJournal(runId).events));
}

// Runs an open flow run as far as it goes from its journal: the steps that ended replay, the rest run. A run whose template changed
// since its start (another planHash), or whose journal does not fit its plan, ends failed. Gives the run's state.
export async function advanceFlowRun(runId: string, ended?: (state: RunState) => void): Promise<RunState> {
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
          return runGate(runId, now, ctx.step, ctx.occurrence);
        }
        if (ctx.step.kind !== 'script') throw new FlowValidationError(`step ${ctx.step.id}: a ${ctx.step.kind} step, which the watcher's flow runs do not run yet`);
        started(runId, ctx.step);
        return runScript(runId, now, ctx.step);
      },
    });
    if (out.status === 'done') endRun(runId, out.terminalOutcome, undefined, ended);
  } catch (e) {
    // A run its own end failed to fold or clean up stays ended: the error goes to the poll.
    if (reduceRun(runId, readJournal(runId).events).status === 'ended') throw e;
    endRun(runId, 'failed', (e as Error).message.split('\n')[0] ?? '', ended);
  }
  return reduceRun(runId, readJournal(runId).events);
}

// Advances every open flow run, one after another; a run that fails to advance is logged by say and tried again on the next poll.
export async function advanceFlowRuns(ended: (state: RunState) => void, say: (line: string) => void): Promise<void> {
  const { runs, unreadable } = listRuns({ only: isFlowRun });
  for (const u of unreadable) say(`flow run ${u.runId} unreadable: ${u.error}`);
  for (const run of runs.filter((r) => r.status === 'open')) {
    try { await advanceFlowRun(run.runId, ended); } catch (e) { say(`flow run ${run.runId} not advanced: ${(e as Error).message.split('\n')[0] ?? ''}`); }
  }
}

// The open flow run of a task (its key, <owner/repo#n> in lowercase), if any.
export const openFlowRun = (key: string): RunState | undefined => listRuns({ only: isFlowRun }).runs.find((r) => r.status === 'open' && r.taskKeys.includes(key));
