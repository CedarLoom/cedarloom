// The watcher's flow runner (docs/watcher/index.md#flow-runs, ADR 0013): runs a flow template step by step across polls, each run in a
// worktree of its own, from its run journal. startFlowRun fetches the default branch, adds the run's worktree detached at it, compiles
// the template for the run's risk class under that worktree's config, and records run.started with the template's planHash and the step
// it starts at; advanceFlowRun, on each poll, replays the steps that ended (step.ended with its transition) through packages/flow/src/flow-exec.mts
// advanceFlow and runs the rest as far as they go: a read-only script step to its end, under a time limit, a gate step until its
// gate.resolved, a checks, review or merged gate until the run's pull request decides it (pullRequestGate), an agent step until the worker the
// poll starts for it in the worktree ends (queueFlowSteps, flowStepEnded), a parallel step's branches and a fanOut step's targets side by
// side, each target in a worktree of its own and each read-only branch too (side worktrees), a merge step until its worker, given its
// fanOut's targets fetched into its worktree, ends (a pick's head moves to the target it picks), and an end step ends the run (run.ended,
// folded into the indexes) and removes its worktrees. A read-only script or agent step that changed its worktree ends with the
// transition fail. The first step that reads a pull request pushes the worktree's head to the run's branch and opens its pull request
// (pushPullRequest). Workspace scripts, scripts that read an agent's output, and gates or pull request steps inside a parallel branch
// are refused at start. Its own git calls go through
// hookFreeGit, its push too, so no hook of the worktree runs; a script's or worker's git and any commit made in the worktree run as the
// repository sets them.
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { configFacts } from '@cedarloom/config/config';
import { gradeOf } from '@cedarloom/config/model-override';
import { BRANCH_SUCCESS_OUTCOMES, type FlowStep, FlowValidationError, isAgentStep, loopOf, namedOutputs, whenOf } from '@cedarloom/config/flow';
import type { Status } from '@cedarloom/contracts/session';
import type { TerminalOutcome } from '@cedarloom/contracts/trigger-events';
import { GitFailed } from '@cedarloom/extensions/verify';
import { DECISION_CHANGE_QUESTION, isApprovedDecisionAnswer } from '@cedarloom/flow/decisions';
import { advanceFlow, type LeafFlowStep, STEP_PENDING } from '@cedarloom/flow/flow-exec';
import { appendEvent, listRuns, readJournal, reduceRun, type RunState } from '@cedarloom/flow/journal';
import { loadPictures } from '@cedarloom/providers/registry';
import { workerTools } from '@cedarloom/providers/session/registry';
import { hookFreeGit } from '@cedarloom/shared/git';
import { sessionOf } from '@cedarloom/shared/order';
import { sameRepo } from '@cedarloom/shared/repository';
import { isTaken, branchKey, type Candidate, cleaned, type Cleaned, cloneOf, type Job, labelsOf, live, log, message, missingJob, note, noteHeld, ownerLift, ownerStep, type Poll, readJobs, repositoryOf, type Role, trackerOf, writeJobs } from './common.mts';
import { answered, briefOf, plansOf, candidatesOf, criticalModels, defaultConfig, type Resolved, retried, reviewHow, type ReviewHow, threadOf, topLevel } from './runs/briefs.mts';
import { pullRequestGate } from './runs/checks-gate.mts';
import { checkDecisionChange, pollDecisionAnswer } from './runs/decisions.mts';
import { endFlowRun, stopFlowRun, unkept } from './runs/end.mts';
import { bodyOf, type FlowHooks, flowWorktree, isFlowRun, issueHome, lastPush, openFlowRuns, outputsRoot, read, Unread } from './runs/facts.mts';
import { type AgentStep, agentStepsOf, branchTree, completedOf, mergeTargets, type Place, placeFields, placeName, placeOf, placeSide, planStep, running, samePlace, started, targetTree } from './runs/places.mts';
import { buildWaits, classUnread, readClass, settlesFirst, settleTicket } from './runs/class.mts';
import { instructionOf, readsPr, runPlan } from './runs/plan.mts';
import { dropHandOff, handOff, handOffBranch, holdHandOff, pushPullRequest } from './runs/push.mts';
import { loopEnd, nextRound, postAnswers, postFindings, readThreads, roundOf } from './runs/review-loop.mts';
import { runGate, runScript, staleWork } from './runs/scripts.mts';
import { Skipped, skipWhy } from './runs/skips.mts';
import { flowStepEnded, recordStart } from './runs/step-ends.mts';
import { recordRead, writeTicket } from './runs/ticket.mts';
import { atStep, failsAt, forgeHolds, topStep } from './runs/trust.mts';
import { runTriage } from './runs/triage.mts';
import { heldByHooks } from './starts/branch-hooks.mts';
import { lacksRights } from './token-rights.mts';
import { admitted, capabilitiesOf, endWaits, faulted, HostFault, pluginArgs, provider, queue, resolveRoomBeforeStart, scopeHeld, startWorker } from './starts.mts';

export { alertsOf, type FlowHooks, flowWorktree, openFlowRuns, RERUN_ASKED } from './runs/facts.mts';
export { startFlowRun } from './runs/start.mts';
export { raisedWhy } from './runs/briefs.mts';
export { stopFlowRun } from './runs/end.mts';
export { pickAt, pickTemplate } from './runs/plan.mts';
export { runDraft } from './runs/draft.mts';
const { excludeIn, clearRun, writeBrief, excluded: EXCLUDED } = workerTools;

// Runs an open flow run as far as it goes from its journal: the steps that ended replay, the rest run. A run whose plan fails (runPlan),
// whose journal does not fit its plan, or one of whose steps threw (a step.ended without a transition, which every replay throws again),
// ends failed; any other error leaves it open for the next poll and throws. Gives the run's state.
export async function advanceFlowRun(runId: string, hooks: FlowHooks = {}): Promise<RunState> {
  let state = reduceRun(runId, readJournal(runId).events);
  if (state.status === 'ended') return state;
  if (classUnread(state, hooks)) {
    readClass(state);
    state = reduceRun(runId, readJournal(runId).events);
  }
  let decisionQuestion = state.questions[DECISION_CHANGE_QUESTION];
  if (decisionQuestion?.status === 'open') {
    const why = hooks.untrusted?.(state);
    if (why) {
      endFlowRun(runId, 'failed', `decision change: ${why}, so its decision would not be the owner's alone`, hooks);
      return reduceRun(runId, readJournal(runId).events);
    }
    if (pollDecisionAnswer(runId, state)) {
      state = reduceRun(runId, readJournal(runId).events);
      decisionQuestion = state.questions[DECISION_CHANGE_QUESTION];
    }
  }
  if (decisionQuestion?.status === 'open') return state;
  if (decisionQuestion?.status === 'answered') {
    const why = hooks.untrusted?.(state);
    if (why) {
      endFlowRun(runId, 'failed', `decision change: ${why}, so its decision would not be the owner's alone`, hooks);
      return reduceRun(runId, readJournal(runId).events);
    }
    if (!isApprovedDecisionAnswer(decisionQuestion.answer)) {
      endFlowRun(runId, 'failed', 'the owner kept the existing group decision', hooks);
      return reduceRun(runId, readJournal(runId).events);
    }
  }
  // A ticket closed while a worker's question waits leaves nobody to answer it, so the run ends as at a later step (staleWork). The ticket
  // is read first, as that check also ends a run whose open ticket another pull request takes, which keeps waiting here.
  const waiting = readJobs().jobs.find((j) => j.flow?.run === runId && j.asked && !j.handled && !isTaken(j));
  if (waiting && state.issue !== null) {
    let why: string | null = null;
    try {
      const home = issueHome(state), ticket = trackerOf(home).closing(home, state.issue);
      if (ticket && ticket.state !== 'OPEN') why = await staleWork(runId, state, waiting.flow!.step, flowWorktree(runId));
      if (why !== null) ownerLift(home, state.issue, 'issue');
    } catch (e) {
      log(`${state.repo} flow run ${runId}: its ticket not checked while its question waits, tried again next poll: ${message(e)}`, 'warn');
      return state;
    }
    if (why !== null) {
      endFlowRun(runId, state.pr === null ? 'stopped' : 'escalated', `already done: ${why}`, hooks);
      return reduceRun(runId, readJournal(runId).events);
    }
  }
  let settled: ReturnType<typeof settleTicket> = null;
  // Why the run's ticket is done or taken elsewhere (staleWork), which ends the run.
  let stale = null as string | null;
  try {
    const plan = runPlan(state), loop = loopOf(plan.steps);
    const start = (step: FlowStep, place: Place) => started(runId, step, place, nextRound(reduceRun(runId, readJournal(runId).events), loop, step));
    // Sets up a step's occurrence before its start is recorded; one that throws records the start first, so the step's end with the
    // error closes it.
    const settingUp = (step: FlowStep, place: Place, setUp: () => void) => {
      try { setUp(); } catch (e) {
        start(step, place);
        throw e;
      }
    };
    // An untrusted run ends well only while the forge gives each checks, review and merged gate it passed (trust.mts).
    const endsNow = (outcome: TerminalOutcome, id: string) => {
      const now = reduceRun(runId, readJournal(runId).events), why = BRANCH_SUCCESS_OUTCOMES.has(outcome) ? hooks.untrusted?.(now) : null;
      if (!why) return true;
      const fails = failsAt(now, plan, why, atStep(id));
      if (fails) throw new FlowValidationError(fails);
      return forgeHolds(now, plan, atStep(id));
    };
    // Pushes the run's head to its pull request for step and gives the run's state after it; null where the run ends, as its ticket is done
    // or taken elsewhere, which each push of a new head asks first, or where it waits for the answer on a group decision.
    const pushHead = async (step: FlowStep): Promise<RunState | null> => {
      const tree = flowWorktree(runId), now = () => reduceRun(runId, readJournal(runId).events);
      if (lastPush(runId)?.headSha !== hookFreeGit(tree)('rev-parse', '--verify', 'HEAD^{commit}').trim()) {
        stale = await staleWork(runId, now(), step.id, tree);
        if (stale !== null) return null;
      }
      const decisionCheck = checkDecisionChange(runId, now(), tree, step.id, hooks);
      if (decisionCheck === 'pending') return null;
      if (decisionCheck === 'rejected') throw new FlowValidationError('the owner kept the existing group decision');
      pushPullRequest(runId, now());
      return now();
    };
    // Brings the run's pull request to where the review loop's next step starts: before a round's review the head is pushed and the answers of the
    // round before are posted, before its fix the round's findings. False where the forge does not give an untrusted run its gates; a pull
    // request that is no longer open ends the run.
    const postRound = async (step: FlowStep): Promise<boolean> => {
      const now = reduceRun(runId, readJournal(runId).events), why = hooks.untrusted?.(now);
      if (why) {
        // It pushes as a gate does, so an untrusted run fails here as it would at a gate.
        const fails = failsAt(now, plan, why, (s) => s.kind === 'gate');
        if (fails) throw new FlowValidationError(fails);
        if (!forgeHolds(now, plan, atStep(step.id))) return false;
      }
      if (now.pr !== null) {
        const pr = now.pr, { state: is } = read(`pull request #${pr}`, () => repositoryOf(now.repo ?? '').pullRequest(now.repo ?? '', pr));
        if (is !== 'OPEN') throw new FlowValidationError(`pull request #${pr} was ${is === 'MERGED' ? 'merged' : 'closed'} while its review loop ran`);
      }
      if (step.id === loop?.fix.id) { postFindings(now); return true; }
      const pushed = await pushHead(step);
      if (pushed !== null) postAnswers(pushed);
      return pushed !== null;
    };
    const unread = (id: string, e: unknown) => {
      if (!(e instanceof Unread || e instanceof GitFailed)) throw e;
      log(`${state.repo} flow run ${runId} step ${id}: ${e.message}, tried again next poll`, 'warn');
      return false;
    };
    const out = await advanceFlow(plan, {
      completed: completedOf(state),
      ...(state.entry === null ? {} : { entry: state.entry }),
      onComplete: (done) => {
        const at = placeOf(done);
        if ('output' in done && done.output instanceof Skipped) appendEvent(runId, { event: 'step.ended', step: done.step, outcome: 'skipped', transition: 'ok', reason: done.output.why, ...placeFields(at) });
        else if ('error' in done) appendEvent(runId, { event: 'step.ended', step: done.step, outcome: 'failed', reason: done.error, ...placeFields(at) });
        else appendEvent(runId, { event: 'step.ended', step: done.step, outcome: done.outcome === 'fail' ? 'failed' : 'ok', transition: done.outcome, ...((done.outcome === 'fail' || done.outcome === 'rejected') && typeof done.output === 'string' && done.output ? { reason: done.output } : {}), ...placeFields(at) });
      },
      // Each target in a side worktree of its own, made at the run worktree's head as the target starts and kept until the run ends.
      createWorkspace: (step, _target, index, _branch, occurrence) => targetTree(runId, step.id, occurrence, index),
      // A target waits for its worker, which queueFlowSteps starts in its worktree. Its worktree is made before its start
      // is recorded, so never while its worker may run; one that cannot be made fails the target.
      runFanOutTarget: (ctx) => {
        const place: Place = { branchPath: [...ctx.branchPath], target: ctx.index }, now = reduceRun(runId, readJournal(runId).events);
        if (!running(now, ctx.step.id, place)) settingUp(ctx.step, place, () => placeSide(now, ctx.workspace));
        started(runId, ctx.step, place);
        return STEP_PENDING;
      },
      // A merge waits for its worker in the worktree of its place, which queueFlowSteps starts, once the workers of its
      // fanOut's targets are cleaned up, so no process of theirs still runs, and the heads of its targets that ended well are fetched
      // there (mergeTargets). One whose targets' workers are not cleaned up in LINGER_MS, or whose targets cannot be fetched, fails.
      runMerge: (ctx) => {
        const place: Place = { branchPath: [...ctx.branchPath] }, now = reduceRun(runId, readJournal(runId).events);
        if (!running(now, ctx.step.id, place)) {
          const left = readJobs().jobs.filter((j) => j.flow?.run === runId && j.flow.step === ctx.fromStep.id && j.flow.target !== undefined).map((j) => j.job);
          if (left.length && Date.now() - lastEnd(now) < LINGER_MS) return STEP_PENDING;
          settingUp(ctx.step, place, () => {
            if (left.length) throw new FlowValidationError(`the workers of its targets (${left.join(', ')}) were not cleaned up in ${LINGER_MS / 60_000} minutes`);
            const tree = branchTree(runId, plan, place.branchPath);
            if (tree !== flowWorktree(runId)) placeSide(now, tree);
            mergeTargets(now, ctx, tree);
          });
        }
        started(runId, ctx.step, place);
        return STEP_PENDING;
      },
      runStep: async (ctx) => {
        let now = reduceRun(runId, readJournal(runId).events);
        const step = ctx.step, place: Place = { branchPath: [...ctx.branchPath] }, when = whenOf(step);
        // Once settled otherwise, the run starts no other step of this plan.
        if (settled !== null || stale !== null) return STEP_PENDING;
        // A step whose when the ticket's labels do not meet as its turn comes is skipped; one that started runs on, whatever they are now.
        if (when && !running(now, step.id, place)) {
          let why: string | null;
          try { why = skipWhy(now, when); } catch (e) {
            log(`${now.repo} flow run ${runId} step ${step.id}: the ticket's labels were not read, tried again next poll: ${message(e)}`, 'warn');
            return STEP_PENDING;
          }
          if (why !== null) {
            start(step, place);
            return { outcome: 'ok', output: new Skipped(why) };
          }
        }
        if (settlesFirst(step)) settled = settleTicket(runId, now, plan, hooks);
        if (settled !== null) return STEP_PENDING;
        const onPr = readsPr(step);
        if (step.kind === 'gate' && !onPr) {
          if (!now.gates[`${step.id}.${ctx.occurrence}`]) started(runId, step, place);
          return runGate(runId, now, step, ctx.occurrence, hooks);
        }
        if (!hooks.pullRequest && (step.id === loop?.first.id || step.id === loop?.fix.id) && !running(now, step.id, place)) {
          let posted = false;
          try { posted = await postRound(step); } catch (e) { settingUp(step, place, () => { posted = unread(step.id, e); }); }
          if (!posted) return STEP_PENDING;
        }
        start(step, place);
        // An agent step waits for its worker, which queueFlowSteps starts and whose end records the step's (flowStepEnded).
        if (isAgentStep(step)) return STEP_PENDING;
        // An untrusted run with a gate a person decides fails at its first gate, before that gate pushes, or behind one whose answer does
        // not count, and the journal's word that a gate the forge decides passed runs nothing (trust.mts). A merged gate asks for no earlier one: it waits for the forge's own merge.
        const why = hooks.untrusted?.(now);
        if (why) try {
          const at = atStep(topStep(step.id, place)), fails = failsAt(now, plan, why, at);
          if (fails) throw new FlowValidationError(fails);
          if (!(step.kind === 'gate' && step.gateKind === 'merged') && !forgeHolds(now, plan, at)) return STEP_PENDING;
        } catch (e) {
          if (!(e instanceof Unread)) throw e;
          log(`${now.repo} flow run ${runId} step ${step.id}: ${e.message}, tried again next poll`, 'warn');
          return STEP_PENDING;
        }
        if (step.kind === 'script' && step.script === 'triage') return runTriage(runId, now, step.id, hooks.appBot);
        if (step.kind === 'script' && step.script === 'write-ticket') return writeTicket(now, step.id, hooks.appBot);
        if (onPr && hooks.pullRequest) return hooks.pullRequest(now, step);
        if (onPr) {
          try {
            const pushed = await pushHead(step);
            if (pushed === null) return STEP_PENDING;
            now = pushed;
            if (step.kind === 'gate') return pullRequestGate(runId, now, step);
          } catch (e) {
            unread(step.id, e);
            return STEP_PENDING;
          }
        }
        const tree = branchTree(runId, plan, place.branchPath);
        if (tree !== flowWorktree(runId)) placeSide(now, tree);
        return inTurn(() => runScript(runId, now, step as Extract<LeafFlowStep, { kind: 'script' }>, tree, place, namedOutputs(plan.steps, (file) => instructionOf(now, file)).has(step.id)));
      },
    });
    if (settled === 'returned') endFlowRun(runId, 'done', undefined, hooks);
    // A pull request the run opened before goes to the owner, as an escalated run's does (runs/ended.mts leavePullRequest).
    else if (stale !== null) endFlowRun(runId, state.pr === null ? 'stopped' : 'escalated', `already done: ${stale}`, hooks);
    // A run that ends not ready says what the ready check found, and one its review loop ended why, which `cedarloom run show` prints. The loop's last
    // findings are on the pull request before the run ends.
    else if (out.status === 'done' && endsNow(out.terminalOutcome, out.terminalStepId)) {
      const now = reduceRun(runId, readJournal(runId).events);
      let posted = true;
      // Findings the host refuses end the run failed.
      if (loop && !hooks.pullRequest) try { postFindings(now); } catch (e) {
        if (e instanceof Unread) posted = unread(out.terminalStepId, e);
        else throw new FlowValidationError(message(e));
      }
      if (posted) endFlowRun(runId, out.terminalOutcome, out.terminalOutcome === 'not-ready' ? now.steps.at(-1)?.reason : loop && out.terminalOutcome === 'escalated' ? loopEnd(now, plan, loop, out.terminalStepId) : undefined, hooks);
    }
  } catch (e) {
    const now = reduceRun(runId, readJournal(runId).events);
    // A step that threw in a parallel branch or as a fanOut target fails its branch or target alone (packages/flow/src/flow-exec.mts).
    const threw = now.steps.find((s) => s.status === 'failed' && s.transition === undefined && !s.textRefused && s.branchPath === undefined && s.target === undefined);
    if (now.status === 'ended' || (!(e instanceof FlowValidationError) && !threw)) throw e;
    endFlowRun(runId, 'failed', (e instanceof FlowValidationError ? e.message : `step ${threw!.step} failed: ${threw!.reason ?? message(e)}`).split('\n')[0] ?? '', hooks);
  }
  return settled === 'again' ? advanceFlowRun(runId, hooks) : reduceRun(runId, readJournal(runId).events);
}

// The key of the owner's note (common.mts Hold) of each run that waits at a gate a person answers and has no pull request to show it.
const askedAt = new Map<string, string>();
const endNote = (runId: string, at: string) => {
  log(`${at}: flow run ${runId} waits for your answer no more`);
  askedAt.delete(runId);
};
// Notes that state's run waits there, once, with a notice (ownerStep), or that it waits no more.
function noteGate(state: RunState) {
  const { runId, repo, issue } = state, noted = askedAt.get(runId);
  const gate = state.status === 'open' && state.pr === null ? Object.values(state.gates).findLast((g) => g.status === 'open' && g.step !== undefined) : undefined;
  if (!gate && noted !== undefined) endNote(runId, noted);
  else if (gate && noted === undefined && repo !== null) {
    const home = issueHome(state), task = state.taskKeys[0], at = `${issue === null ? `${repo} flow run ${runId}` : `${home}#${issue}`} gate`;
    const url = issue === null || state.tracker !== null ? '' : ` ${repositoryOf(repo).webUrl(repo, { kind: 'issue', number: issue })}`;
    log(`${at}: flow run ${runId} waits for your answer at its step ${gate.step}: \`cedarloom run show ${runId}\` says what it did${task === undefined ? '' : `, \`cedarloom gate approve ${task}\` or \`reject\` answers`}${url}`, 'info', 'owner');
    askedAt.set(runId, at);
    // Once per gate: no label of the issue settles it.
    if (issue !== null) ownerStep('needs-human', home, issue, 'issue', `${runId} ${gate.gateId}`);
  }
}
// A run whose host refused the token a right waits for a new token.
const rightsHold = ({ repo, tracker }: Pick<RunState, 'repo' | 'tracker'>) => repo !== null && lacksRights(repo, tracker ?? undefined);
// The runs that advance now, beside the loop: none is advanced twice at once.
const advancing = new Set<string>();
// The script steps that run at once: each may run a project's whole suite.
const SCRIPTS_AT_ONCE = 3;
let scripts = 0;
const queuedScripts: (() => void)[] = [];
async function inTurn<T>(script: () => Promise<T>): Promise<T> {
  while (scripts >= SCRIPTS_AT_ONCE) await new Promise<void>((go) => queuedScripts.push(go));
  scripts++;
  try { return await script(); } finally {
    scripts--;
    queuedScripts.shift()?.();
  }
}
// Advances the open flow runs beside each other, those of only where given; a run that fails to advance is logged by say and tried again on
// the next poll. moved is called as each run ends its own advance, if its journal changed: a step of it may wait for its worker. A run whose
// repository's host has not answered (late) waits.
export async function advanceFlowRuns(hooks: FlowHooks, say: (line: string) => void, { moved = () => {}, only, late }: { moved?: () => void; only?: Set<string>; late?: Set<string> | undefined } = {}): Promise<void> {
  if (!only) for (const u of listRuns({ only: isFlowRun }).unreadable) say(`flow run ${u.runId} unreadable: ${u.error}`);
  const events = (runId: string) => readJournal(runId).events.length;
  await Promise.all(openFlowRuns().map(async (r) => {
    const { runId } = r;
    if ((only && !only.has(runId)) || advancing.has(runId) || rightsHold(r) || late?.has(r.repo?.toLowerCase() ?? '')) return;
    // A run whose task a person took goes on after the handback: no script, gate or push meanwhile.
    if (readJobs().jobs.some((j) => j.flow?.run === runId && isTaken(j))) return;
    advancing.add(runId);
    try {
      // The timers get their turn between two runs, whose own calls hold the loop.
      await new Promise((go) => { setImmediate(go); });
      const before = events(runId);
      noteGate(await advanceFlowRun(runId, hooks));
      if (events(runId) !== before) moved();
    } catch (e) { say(`flow run ${runId} not advanced: ${(e as Error).message.split('\n')[0] ?? ''}`); } finally { advancing.delete(runId); }
  }));
  // One the owner cancelled meanwhile is no longer open.
  const open = new Set(openFlowRuns().map((r) => r.runId));
  for (const [runId, at] of askedAt) if (!open.has(runId)) endNote(runId, at);
}

// How long a step waits for an ended worker of its run to be cleaned up: the plain provider's cleanup refuses about 70 seconds after a
// worker's result, while its processes end.
const LINGER_MS = 10 * 60_000;
// When the last step of state ended, 0 for none.
const lastEnd = (state: RunState) => Math.max(0, ...state.steps.map((s) => Date.parse(s.endedAt ?? '') || 0));
// Ends a step a worker runs with the transition fail and why.
const failStep = ({ state, step, place }: AgentStep, reason: string) => appendEvent(state.runId, { event: 'step.ended', step: step.id, outcome: 'failed', transition: 'fail', reason, ...placeFields(place) });

// Each flow job whose end is recorded goes through its provider's cleanup, which keeps the run's worktree, and leaves jobs.json: a
// provider starts no worker in a worktree that another job's folder names. One the provider keeps stays, for the next poll. The last
// hand-off job of its run leaves once its run's hand-off branch is deleted (dropHandOff), as its worker pushes no more: a run's next
// hand-off waits for it (queueFlowSteps).
function retireFlowJobs(poll: Poll) {
  for (const job of poll.jobs.filter((j) => j.flow !== undefined && j.handled)) {
    const run = job.flow!.run, at = `${job.repo} flow run ${run}`;
    // The run whose hand-off branch goes with this job.
    let handed: RunState | undefined;
    try {
      if (job.flow!.handOff && !poll.jobs.some((j) => j !== job && j.flow?.run === run && j.flow.handOff)) {
        handed = reduceRun(run, readJournal(run).events);
        // Before the cleanup, as a provider may not know the job after it. An open run's drop holds what no step landed itself.
        if (handed.status === 'ended' && unkept(run)) holdHandOff(handed, flowWorktree(run));
      }
      const out = provider(job.sessionProvider, 'cleanup', job.job) as Cleaned;
      if (!out.removed) { note(poll, at, `worker ${job.job} not cleaned up, tried again next poll: ${cleaned(out)}`, 'warn'); continue; }
    } catch (e) {
      if (!missingJob(e)) { note(poll, at, `worker ${job.job} not cleaned up, tried again next poll: ${message(e)}`, 'warn'); continue; }
    }
    if (handed && !dropHandOff(handed, handOffBranch(run))) continue;
    poll.jobs.splice(poll.jobs.indexOf(job), 1);
    writeJobs(poll.jobs);
  }
}

// Queues the start of a worker for each step that runs in an open flow run without one (agentStepsOf), in the flow work class: on the
// step's candidates (candidatesOf) under the run's risk class, in the worktree of its place (startWorker's --worktree), with the clone of
// the run's repository that repos names, once the jobs of ended steps in that worktree are cleaned up (retireFlowJobs); steps in other
// worktrees start beside each other, each under the worker cap. A step an earlier call of this poll found is left to the next poll. Its StartState is recorded first. A step
// whose worker ended without its end recorded fails, or its run stops where `cedarloom cancel` ended the worker; so does a step whose
// worker cannot start: its brief or candidates cannot be made, or its start fails other than by an agent's refusal (exit 3, which tries
// the next candidate), a continue whose old processes may still run (exit 4), a take or a
// fault of the computer (HostFault).
export function queueFlowSteps(poll: Poll, repos: [string, string | undefined][], hooks: FlowHooks) {
  let pending: (AgentStep & { asked?: Job })[] = [];
  for (const state of openFlowRuns()) {
    if (state.questions[DECISION_CHANGE_QUESTION]?.status === 'open' || rightsHold(state)) continue;
    try {
      for (const p of agentStepsOf(state)) {
        const found = JSON.stringify([state.runId, p.step.id, p.occurrence, p.place]), taken = (poll.readySteps ??= new Set());
        if (taken.has(found)) continue;
        taken.add(found);
        // The newest: a worker that continues an asked one comes after it.
        const linked = poll.jobs.findLast((j) => samePlace(j, p));
        // A start behind a gate the forge decides, which a worker outside a sandbox could have written, waits for the forge's word.
        // One a gate can pass no more, or behind a person's answer that does not count, ends the run, which waits for this start alone.
        const why = linked ? null : hooks.untrusted?.(state);
        let waits: string | null = null;
        if (why) try {
          const plan = runPlan(state), at = atStep(topStep(p.step.id, p.place)), fails = failsAt(state, plan, why, at);
          if (fails) throw new FlowValidationError(fails);
          waits = classUnread(state, hooks) ? 'its class was not read' : forgeHolds(state, plan, at) ? null : 'a gate before it does not pass at the forge now';
        } catch (e) {
          if (!(e instanceof FlowValidationError)) throw e;
          pending = pending.filter((q) => q.state.runId !== state.runId);
          endFlowRun(state.runId, 'failed', e.message, hooks);
          break;
        }
        if (waits) noteHeld(poll, `${state.repo} flow run ${state.runId}`, `step ${placeName(p.step.id, p.place)} waits for its worker: ${waits}`);
        else if (!linked) pending.push(p);
        else if (linked.asked && !linked.handled && !isTaken(linked) && answered(linked, p.state, poll, repos)) pending.push({ ...p, asked: linked });
        else if (linked.handled && linked.cancelled) stopFlowRun(state.runId, hooks);
        else if (linked.handled) failStep(p, `its worker ${linked.job} ended without its end recorded`);
      }
    } catch (e) { note(poll, `${state.repo} flow run ${state.runId}`, `its steps were not read, tried again next poll: ${message(e)}`, 'warn'); }
  }
  retireFlowJobs(poll);
  // The runs a start of this poll gave back (buildWaits), whose other steps start no worker.
  const returned = new Set<string>();
  for (const p of pending) {
    const { state, step, place, occurrence, tree, asked } = p;
    const runId = state.runId, repo = state.repo ?? '';
    const at = `${repo} flow run ${runId}`, what = `step ${placeName(step.id, place)}`;
    // A run whose task a person took starts no step worker until the handback.
    if (poll.jobs.some((j) => j.flow?.run === runId && isTaken(j))) { noteHeld(poll, at, `${what} waits for its worker: skip: taken`); continue; }
    // The provider would refuse the worktree while a job of the run names it, as one whose cleanup failed, and where a step may hand off,
    // an earlier step's hand-off job's processes could still push to the branch the next hand-off pushes over: the step
    // waits, and fails once the run's last step ended LINGER_MS ago, so a job folder its worker made unremovable cannot hold the run.
    // One that runs in another branch of the step's parallel step is asked at the start, below.
    const beside = (j: Job) => !j.handled && place.branchPath.length > 0 && topStep(j.flow!.step, placeOf(j.flow!)) === topStep(step.id, place);
    const held = poll.jobs.find((j) => j.flow?.run === runId && (j.worktree === tree || (place.target === undefined && j.flow.handOff !== undefined && !beside(j))) && j !== asked);
    if (held) {
      if (Date.now() - lastEnd(state) < LINGER_MS) { noteHeld(poll, at, `${what} waits for its worker: worker ${held.job} of the run is not cleaned up yet`); continue; }
      const why = `its worker did not start: worker ${held.job} of the run was not cleaned up in ${LINGER_MS / 60_000} minutes`;
      failStep(p, why);
      // The line replaces the held one, which would else stand for the run.
      note(poll, at, `${what} failed: ${why}`, 'warn');
      continue;
    }
    const watched = repos.find(([r]) => sameRepo(r, repo));
    let clone: string | undefined;
    try { clone = watched && cloneOf(watched[0], watched[1], false); } catch (e) { noteHeld(poll, at, `${what} waits for its worker: ${message(e)}`, 'start', 'warn'); continue; }
    if (!clone) { noteHeld(poll, at, `${what} waits for its worker: ${repo} is not watched, or has no clone`); continue; }
    const from = clone;
    const giveBack = (why: string) => {
      returned.add(runId);
      appendEvent(runId, { event: 'run.returned', reason: why });
      endFlowRun(runId, 'done', undefined, hooks);
    };
    queue(poll, { repo, work: 'flow', at, title: `flow run ${runId} ${what}`, ...(state.issue === null ? {} : { number: state.issue }) }, async (held) => {
      // A start held keeps the asked worker's slot, which its continue would take, but for one set aside, which holds none, and the run's own (holdRunSlots), which its step takes.
      const own = state.pr === null && poll.running.has(branchKey(repo, state.branch ?? runId)) ? branchKey(repo, state.branch ?? runId) : null;
      const hold = (...a: Parameters<typeof held>) => {
        if (asked && !asked.waitedOut) poll.running.add(live(asked));
        if (own) poll.running.add(own);
        return held(...a);
      };
      if (returned.has(runId)) return hold(`${what} not started: its run ended`, null);
      // A step of a run whose ticket has no class yet reads or refines it, so it takes the class of a ticket without a label.
      const risk = state.risk ?? (step.writeAccess === 'read-only' ? 'high' : 'critical');
      const fail = (why: string) => {
        failStep(p, `its worker did not start: ${why}`);
        hold(`${what} failed: its worker did not start: ${why}`, null);
      };
      // A failed git of an extension's store or a fault of the computer says nothing of the step, which waits for the next poll.
      const failed = (e: unknown) => (e instanceof HostFault ? hold(`${what} waits for its worker: ${faulted(poll, e)}`) : e instanceof GitFailed ? hold(`${what} waits for its worker: ${message(e)}`) : fail(message(e)));
      // The repository's config as its default branch sets it: a repos entry's clone is the owner's checkout, whose config no run reads.
      let cfg: Resolved;
      try { cfg = defaultConfig(poll, repo); } catch (e) { return hold(`${what} waits for its worker: ${repo}'s config was not read: ${message(e)}`); }
      let candidates: Candidate[], override: boolean, effort: string | undefined;
      try { ({ candidates, override, effort } = candidatesOf(p, cfg, risk, !asked)); } catch (e) { return failed(e); }
      const read = threadOf(state, cfg, poll.appBot);
      if ('hold' in read) return hold(`${what} waits for its worker: ${read.hold}`);
      if ('fail' in read) return fail(read.fail);
      let yes: ReturnType<typeof buildWaits>;
      try { yes = asked ? null : buildWaits(state, step, read, cfg, poll.jobs); } catch (e) { return hold(`${what} waits for its worker: whether its ticket's text is accepted was not read: ${message(e)}`); }
      if (yes?.returns) {
        giveBack(yes.why);
        return hold(`${what} not started: ${yes.why}`, null);
      }
      if (yes) return fail(yes.why);
      // The asked worker's own slot is the one its continue takes, as the run's is its step's while no other step of it runs.
      if (asked) poll.running.delete(live(asked));
      if (own && !poll.jobs.some((j) => j.flow?.run === runId && !j.handled && j !== asked && poll.running.has(live(j)))) poll.running.delete(own);
      // A low or medium step may run on a model server (resolveRoomBeforeStart), unless it
      // continues an asked worker, whose continue no model server takes.
      const role: Role = { build: { candidates }, risk, ...(asked ? { noModelServer: true as const } : {}), ...(risk === 'critical' ? { critical: true as const } : {}), ...(state.retry && retried(p) ? { retry: true as const } : {}), ...(override ? { override: true as const } : {}) };
      const admittedRoom = admitted(poll, role);
      if (!admittedRoom.fits) return hold(`held: ${admittedRoom.line}`);
      const limit = scopeHeld(poll, repo, false);
      if (limit) return hold(`held: ${limit}`);
      const room = resolveRoomBeforeStart(poll, admittedRoom, role);
      if (!room.fits || !room.candidate) return hold(`held: ${room.line}`);
      // A session provider that takes no worktree of its caller's for the step's agent starts its worker on the run's hand-off branch
      // (handOff), in the run's own worktree or a parallel branch's alone; a worker continued keeps its asked one's.
      let hands: boolean, canRead: boolean;
      const session = sessionOf(poll.cfg, repo, poll.cfg.session);
      try {
        const caps = capabilitiesOf(session, room.candidate.agent);
        hands = asked ? asked.flow?.handOff !== undefined : !caps.worktree;
        canRead = caps.read === true;
        // Asked before the step's start is recorded and its hand-off branch pushed, as startWorker asks again.
        pluginArgs(caps);
      } catch (e) { return failed(e); }
      if (hands && place.target !== undefined) return fail(`its session provider takes no worktree its caller made for ${room.candidate.agent}, which a fanOut target needs`);
      // The run's steps hand off on one branch: beside a branch that writes they take turns, so no start pushes over a commit.
      const other = hands ? poll.jobs.find((j) => j.flow?.run === runId && j.flow.handOff !== undefined && beside(j) && j !== asked) : undefined;
      if (other && planStep(runPlan(state).steps, topStep(step.id, place))?.writeAccess !== 'read-only') return hold(`${what} waits for its worker: worker ${other.job} of another branch runs on the run's hand-off branch`);
      // Before the step's start is recorded: a side worktree is put at the head of the run's own then.
      const on = state.issue !== null ? { home: issueHome(state), n: state.issue, on: 'issue' as const } : state.pr !== null ? { home: repo, n: state.pr, on: 'pull request' as const } : null;
      let hooks: string | null;
      try { hooks = heldByHooks(poll, { repo, clone: from, agent: room.candidate.agent, tree: asked?.worktree ?? (place.target === undefined ? flowWorktree(runId) : tree), place: on }); } catch (e) { return hold(`${what} waits for its worker: the hook files of its branch were not read: ${message(e)}`); }
      if (hooks) return hold(`${what} ${hooks}`);
      // A top-level step asks its owner where a reply continues it (resumeOnReply, as answered reads it); the cycle takes its question
      // as one only then (flow.asks). An outside tracker's issue takes none, as its comments by the watcher's own account there are not
      // told from others' (ends.mts retryOnce).
      let text: string, asks: boolean, how: ReviewHow;
      const outputs = join(outputsRoot(runId), ...place.branchPath, placeName(step.id, place));
      // The fix of a review loop's round also gets the open review threads of people, read as it starts.
      const round = step.role === 'fix' ? roundOf(state, step.id) : undefined;
      let briefed: AgentStep = p;
      if (round !== undefined) try {
        readThreads(state, round, step.id, cfg.trustedAuthors);
        briefed = { ...p, state: reduceRun(runId, readJournal(runId).events) };
      } catch (e) { return hold(`${what} waits for its worker: ${message(e)}`); }
      try {
        // First: it puts a branch's side worktree at the run's head, which reviewHow reads.
        recordStart(p);
        how = reviewHow(p, cfg, room.candidate, asked?.sessionProvider ?? session);
        asks = topLevel(p) && cfg.resumeOnReply && state.tracker === null;
        // The step's own outputs folder, made anew: only the outputs its text names (valueOf) and the ticket's pictures go in.
        rmSync(outputs, { recursive: true, force: true });
        // A worker that may ask gets the folder in any case: its continue reads no other, and the owner's reply may hold a picture.
        if (asks && canRead) mkdirSync(outputs, { recursive: true, mode: 0o700 });
        const home = issueHome(state), pictures = read.thread === null ? [] : loadPictures(trackerOf(home), home, read.thread.replace(/^> ?/gm, ''), canRead ? outputs : null);
        text = briefOf(briefed, read.thread, 'usage' in room && room.usage ? configFacts(cfg, room.candidate.agent, room.usage, runPlan(state).risk, step.role ?? '') : '', asks, hands ? handOffBranch(runId) : null, outputs, canRead, how, gradeOf(cfg.grades, room.candidate) === 'frontier', pictures, plansOf(cfg, read.items));
      } catch (e) { return failed(e); }
      let pushed = false;
      try {
        if (read.ticket) recordRead(state, step.id, read.ticket);
        const handed = asked?.flow?.handOff ?? (hands ? handOff(state) : undefined);
        pushed = !asked && handed !== undefined;
        const job = await startWorker(from, text, { repo, branch: state.branch ?? runId, ...(state.issue === null ? {} : { issue: state.issue }), ...(state.tracker === null ? {} : { tracker: state.tracker, ...(state.key ? { key: true as const } : {}) }), ...(state.queued ? { queued: true as const } : {}), ...(handed ? {} : { worktree: tree }), flow: { run: runId, step: step.id, occurrence, ...placeFields(place), kind: step.role === 'fix' ? 'follow-up' : step.writeAccess === 'workspace' ? 'build' : 'review', ...(risk !== 'critical' && step.role === 'build' ? { critical: criticalModels(p, cfg) } : {}), ...(asks ? { asks: true as const } : {}), ...(how.command === null ? {} : { reviewCommand: { against: how.command.against } }), ...(handed ? { handOff: handed } : {}) } }, undefined, { ...room, ...(existsSync(outputs) ? { reads: [outputs] } : {}) }, poll, asked ?? null);
        poll.running.add(live(job));
        // The asked worker ends with its continue: one set aside, in startWorker's swap.
        if (asked && !asked.waitedOut) {
          asked.handled = true;
          endWaits(asked, Date.now());
          writeJobs(poll.jobs);
        }
        if (asked && state.issue !== null) {
          try { ownerLift(issueHome(state), state.issue, 'issue'); } catch (e) { note(poll, at, `${labelsOf(repo).needsHuman} not removed: ${message(e)}`, 'warn'); }
        }
        note(poll, at, `${what} ${asked ? `continued worker ${asked.job}, answered, as` : 'started worker'} ${job.job}${effort ? `, ${effort}` : ''}`);
      } catch (e) {
        // A hand-off branch no worker took goes again.
        if (pushed && !poll.jobs.some((j) => j.flow?.run === runId && j.flow.handOff)) dropHandOff(state, handOffBranch(runId));
        if (e instanceof GitFailed || e instanceof HostFault) return failed(e);
        if (e instanceof Unread) return hold(`${what} waits for its worker: ${message(e)}`);
        if (message(e) === 'skip: taken') return hold('skip: taken');
        if ((e as { status?: unknown }).status === 3) return hold(`not started, tried again on the next candidate: ${message(e)}`, null);
        // Exit 4: a process the asked worker left may still run: it keeps its slot, and the next poll tries again.
        if (asked && (e as { status?: unknown }).status === 4) {
          poll.running.add(live(asked));
          return hold(`not continued, tried again at the next poll: ${message(e)}`, null);
        }
        // An asked worker whose continue failed ends with its step.
        if (asked) {
          asked.handled = true;
          endWaits(asked, Date.now());
          writeJobs(poll.jobs);
        }
        fail(message(e));
      }
    });
  }
}

// The agent steps an open flow run waits for, for a caller that runs their workers itself, as the bench does with no watcher: each with
// its worktree, its brief, the candidates it runs on under cfg, and end, which records how its worker ended as a worker's end does
// (flowStepEnded). Each start is recorded as it is returned, after its worktree is readied as a session provider readies a job's: the
// worker files excluded from git, the last worker's brief and result gone and the step's own brief in its worktree, where its skill reads it. The run's model overrides take no floor: the bench measures
// models below one.
export function localSteps(runId: string, cfg: Resolved, hooks: FlowHooks): { step: string; role: string | null; tree: string; brief: string; candidates: Candidate[]; end: (s: Pick<Status, 'status' | 'result' | 'reason'>) => string }[] {
  const state = reduceRun(runId, readJournal(runId).events);
  return agentStepsOf(state).map((p) => {
    const { candidates } = candidatesOf(p, cfg, state.risk ?? 'critical', true, false);
    if (!existsSync(p.tree)) placeSide(state, p.tree);
    excludeIn(p.tree, EXCLUDED);
    clearRun(p.tree);
    recordStart(p);
    const how = reviewHow(p, cfg, candidates[0]!, 'plain'), brief = briefOf(p, null, '', false, null, null, true, how, gradeOf(cfg.grades, candidates[0]!) === 'frontier', [], plansOf(cfg, [{ body: bodyOf(state) }]));
    writeBrief(p.tree, brief);
    const job = { job: `${runId}-${p.step.id}-${p.occurrence}`, flow: { run: runId, step: p.step.id, occurrence: p.occurrence, ...placeFields(p.place), ...(how.command === null ? {} : { reviewCommand: { against: how.command.against } }) } } as Job & { flow: NonNullable<Job['flow']> };
    return { step: p.step.id, role: isAgentStep(p.step) || p.step.kind === 'merge' ? (p.step.role ?? null) : null, tree: p.tree, brief, candidates, end: (s) => flowStepEnded(job, s, hooks) };
  });
}
