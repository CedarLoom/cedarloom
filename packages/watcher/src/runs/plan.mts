// A flow run's compiled plan and the template picked for it.
import { modelFloors, Refused, resolveConfig } from '@cedarloom/config/config';
import { type Selected, type SelectInput, selectTemplate } from '@cedarloom/config/flow-select';
import { type PickedTrigger, triggerState } from '@cedarloom/config/triggers';
import { effectiveGateFor, everyStep, exitsOf, labelRisk, type Flow, type FlowLayer, type FlowStep, type FlowTemplate, FlowValidationError, GATE_FIELDS, type InstructionFile, isAgentStep, looser, loopOf, type ModelFloor, resolveStaticScript, type TransitionOutcome, verifyPlaceholders, whenUnmet } from '@cedarloom/config/flow';
import { type OverrideStep, overrideSteps, REVIEWS } from '@cedarloom/config/model-override';
import { compileFlow, type FlowPlan } from '@cedarloom/flow/flow-plan';
import { FlowNotFoundError, loadFlowAtRef, loadFlowById } from '@cedarloom/flow/flows';
import { readArtifact, type RunState } from '@cedarloom/flow/journal';
import { hookFreeGit } from '@cedarloom/shared/git';
import { type Risk, RISKS } from '@cedarloom/shared/ranks';
import { type Config, labelsOf, message } from '../common.mts';
import { flowWorktree, rethrowGit, runSandbox, Unread } from './facts.mts';

// The instruction files a run's steps name, as its start read them: { "<file>": { "sha256", "text" } }. Steps are briefed from it, never
// from the file, which a worker or the owner may change while the run goes on.
export const INSTRUCTIONS = 'instructions.json';
// Whether a step reads the run's pull request: a checks, review or merged gate, or a script whose context is pr.
export const readsPr = (s: FlowStep) => (s.kind === 'gate' ? s.gateKind === 'checks' || s.gateKind === 'review' || s.gateKind === 'merged' : s.kind === 'script' && s.run === undefined && resolveStaticScript(s.script).context === 'pr');
// Whether steps, in parallel branches too, compare with the run's base: a script that does, a step that reads a pull request, whose
// push checks what the run changed since it, an agent step that writes, after which the run's changes may escalate it (changesOf), or a
// review step, whose standing reads the head from it (reviewStanding).
// The run then records the base's tree at its start.
export const comparesBase = (steps: readonly FlowStep[]): boolean => steps.some((s) => (s.kind === 'parallel' ? s.branches.some((b) => comparesBase(b.steps)) : readsPr(s) || ((isAgentStep(s) || s.kind === 'merge') && (s.writeAccess === 'workspace' || REVIEWS.has(s.role ?? ''))) || (s.kind === 'script' && s.run === undefined && resolveStaticScript(s.script).context === 'base')));
// Whether step, running in tree, writes the text of the run's pull request (PR_FIELDS): a build or fix agent step that may write, in the
// run's worktree, whose head the pull request carries, of a run whose plan reads a pull request, which opens it.
export const authors = (state: RunState, step: FlowStep, tree: string) => isAgentStep(step) && step.writeAccess === 'workspace' && (step.role === 'build' || step.role === 'fix') && tree === flowWorktree(state.runId) && runPlan(state).steps.some(readsPr);

// Why this runner cannot run step yet, or null; inBranch: the step is inside a parallel branch, whose pull request steps and gates would
// read or push a worktree other than the run's. sandbox: the run's sandbox, which a command step runs in (runCommand).
function unsupported(step: FlowStep, inBranch: boolean, sandbox: string | null): string | null {
  if (inBranch && (step.kind === 'gate' || readsPr(step))) return `a ${step.kind === 'gate' ? `${step.gateKind} gate` : `script ${step.kind === 'script' ? step.script : ''}`} inside a parallel branch`;
  if (step.kind === 'script' && step.run !== undefined) {
    // As a registered script that writes, a command that writes runs only in a worker's session; and only srt runs a command step
    // without a worker's tokens.
    if (step.writeAccess !== 'read-only') return 'a command that writes the workspace';
    if (sandbox !== 'none' && sandbox !== 'srt') return `a command in a ${sandbox ?? 'unrecorded'} sandbox, which runs no command step`;
    return null;
  }
  if (step.kind === 'script') {
    const { context, requiredWriteAccess, scriptPath } = resolveStaticScript(step.script);
    if (inBranch && scriptPath === null) return `script ${step.script} inside a parallel branch`;
    // A workspace script writes the checkout: only a sandboxed worker runs one.
    if (requiredWriteAccess !== 'read-only') return `script ${step.script}, which writes the workspace`;
    if (context === 'agent-output') return `script ${step.script}, which reads an agent's output`;
  }
  return null;
}

// Throws where the runner cannot run one of steps, a plan of template's.
export function verifyRunnable(template: string, steps: readonly FlowStep[], sandbox: string | null, inBranch = false): void {
  for (const step of steps) {
    const why = unsupported(step, inBranch, sandbox);
    if (why) throw new FlowValidationError(`template ${template}: step ${step.id} is ${why}, which the watcher's flow runs do not run`);
    if (step.kind === 'parallel') step.branches.forEach((b) => verifyRunnable(template, b.steps, sandbox, true));
    if (step.kind === 'end') continue;
    // A parallel or fanOut step goes on by ok where every branch, or one target, ends well, else by fail.
    const gives: TransitionOutcome[] = step.kind === 'script' ? [...new Set([...Object.values(exitsOf(step)).filter((o): o is TransitionOutcome => o !== undefined), 'fail' as const])] : (isAgentStep(step) || step.kind === 'merge') && REVIEWS.has(step.role ?? '') ? ['approved', 'findings', 'fail'] : step.kind === 'gate' ? [] : ['ok', 'fail'];
    const missing = gives.filter((o) => step.transitions[o] === undefined);
    if (missing.length) throw new FlowValidationError(`template ${template}: step ${step.id} has no transition for ${missing.join(', ')}, which ${step.kind === 'script' ? (step.run !== undefined ? `command ${step.run[0]}` : `script ${step.script}`) : isAgentStep(step) ? 'its worker' : `a ${step.kind} step`} gives`);
  }
}

// The plan of template, a builtin, extension, user or project one (the worktree's, held to the config's gates and the watcher's points: it may only add or tighten steps), for a run of repo at risk under project's config, refused where entry names no step of
// it, where the runner cannot run a step of it, or where a script or agent step has no transition for an outcome its script or worker
// gives. Of the worktree it reads the project config alone: a worker of the run writes the rest, as its git folder.
export function planOf(template: string, project: string, repo: string, risk: Risk, entry: string | undefined, sandbox: string | null, instructions = false): { plan: FlowPlan; planHash: string; layer: FlowLayer; instructions: InstructionFile[] } {
  const loaded = loadFlowById(template, { project, instructions });
  const plan = compileFlow(loaded.template, resolveConfig({ project, repo }).flow, risk);
  if (entry !== undefined && !plan.steps.some((s) => s.id === entry && s.kind !== 'end')) throw new FlowValidationError(`template ${template} has no step ${entry} to start at in a ${risk} run`);
  verifyRunnable(template, plan.steps, sandbox);
  // The placeholders hold for the plan the run follows, from its own entry: its risk drops steps, and a start past the entry skips some.
  verifyPlaceholders(plan.steps, entry ?? plan.entry, `template ${template}: `, new Map(), new Map(loaded.instructions.map((i) => [i.step, i.text])));
  return { plan, planHash: loaded.planHash, layer: loaded.layer, instructions: loaded.instructions };
}

// Where a pick reads a project template: the commit ref of the repository in git's folder, held to flow's gates (packages/flow/src/flows.mts loadFlowAtRef).
type PickAt = { git: (...args: string[]) => string; ref: string; modelFloor: ModelFloor; fetch?: () => void };
// Where the clone holds base, fetched when a pick reaches for a project template.
export const pickAt = (clone: string, base: string, repo: string): PickAt => {
  const git = hookFreeGit(clone);
  return { git, ref: `refs/remotes/origin/${base}`, modelFloor: modelFloors(resolveConfig({ project: null, repo, skipProject: true }).models), fetch: () => { git('fetch', '--quiet', 'origin', `+refs/heads/${base}:refs/remotes/origin/${base}`); } };
};

// The template of id a flow run follows (planOf), as the repository's commit holds it; one it cannot load throws FlowValidationError,
// but a failed git of its extension's (GitFailed), which would else pass for a template that is gone or looser.
export function pickable(id: string, flow: Flow, at: PickAt): { template: FlowTemplate; planHash: string } {
  try { return loadFlowAtRef(id, { ...at, flow }); } catch (e) { rethrowGit(e); throw new FlowValidationError(`template ${id}: ${message(e).split('\n')[0] ?? ''}`); }
}

// The plan of each template of ids, once each and in their order, at risk, as commit ref of repo's clone holds it, under gates: a worker
// writes the worktree's templates and config. Each has the planHash a run of it records. A template that does not load throws
// FlowValidationError, a failed read Unread.
export function plansAt(ids: readonly string[], { clone, ref, repo, gates }: { clone: string; ref: string; repo: string; gates: Flow['gates'] }, risk: Risk): FlowPlan[] {
  try {
    const { flow: own, models } = resolveConfig({ project: null, repo, skipProject: true }), flow = { ...own, gates };
    return [...new Set(ids)].map((id) => {
      const { template, planHash } = loadFlowAtRef(id, { git: hookFreeGit(clone), ref, flow, modelFloor: modelFloors(models) });
      return { ...compileFlow(template, flow, risk), planHash };
    });
  } catch (e) {
    if (e instanceof FlowValidationError) throw e;
    throw e instanceof FlowNotFoundError ? new FlowValidationError(e.message) : new Unread(`the flows at ${ref} not read: ${message(e)}`);
  }
}

// The template and step a run of the repository whose config is flow follows (packages/config/src/flow-select.mts selectTemplate). Every rule's pick,
// a project rule's too, loads as the run follows it: a builtin id as the plugin's, any other as the repository's at at.ref, else the user's.
export function pickTemplate(flow: Flow, input: SelectInput, at: PickAt): Selected {
  return selectTemplate(flow.select, flow.default, input, { flow, load: (id) => pickable(id, flow, at).template });
}

// The template and step a run that trigger starts follows: the flow a layer set on the trigger, held to flow's gates as a rule's pick is,
// else pickTemplate's.
export function pickFlow(cfg: Pick<Config, 'flow' | 'sources'>, trigger: PickedTrigger, input: SelectInput, at: PickAt): Selected {
  const { setFlow, flowLayer } = triggerState(cfg, trigger);
  if (setFlow === null) return pickTemplate(cfg.flow, input, at);
  return { ...selectTemplate([], setFlow, input, { flow: cfg.flow, load: (id) => pickable(id, cfg.flow, at).template }), layer: flowLayer };
}

// Whether template id triages a ticket itself, by a triage step.
export const triages = (id: string, flow: Flow, at: PickAt): boolean => pickable(id, flow, at).template.steps.some((s) => s.kind === 'script' && s.script === 'triage');

// The template and step the run of a ready ticket of home starts on: pickFlow's, but builtin/implement for a ticket without a risk label where
// that pick would not triage it first: its template's entry is no triage step with a when, which the run settles its class after
// (class.mts settleTicket), or the ticket does not meet that when, or the pick starts at a step of its own. Once the class is set, the run goes back to its start for the flow that
// class picks (returnWhy).
export function pickReadyFlow(cfg: Pick<Config, 'flow' | 'sources'>, home: string, input: SelectInput, at: PickAt): Selected {
  const picked = pickFlow(cfg, 'implement', input, at);
  const names = labelsOf(home);
  if (labelRisk(input.labels, [names.risk]) !== null) return picked;
  const { entry, steps } = pickable(picked.template, cfg.flow, at).template;
  const first = steps.find((s) => s.id === entry);
  return picked.step === undefined && first?.kind === 'script' && first.script === 'triage' && first.when !== undefined && whenUnmet(first.when, input.labels, names) === null ? picked : { template: 'builtin/implement', layer: 'default' };
}

// The steps a plan runs that check a write: its reviews, fixes, rechecks and specs by role, and its gates by kind. A review loop rechecks each fix.
const checks = (plan: FlowPlan) => new Set([...everyStep(plan.steps).flatMap((s) => (s.kind === 'gate' ? [`gate ${s.gateKind}`] : isAgentStep(s) && s.role ? [s.role] : [])), ...(loopOf(plan.steps) ? ['recheck'] : [])]);

// The step roles a ready issue's run in the repository whose config is cfg takes an override on: those of the plan of the template pickFlow picks.
export const flowOverrideSteps = (cfg: Pick<Config, 'flow' | 'sources'>, input: SelectInput, at: PickAt): OverrideStep[] => overrideSteps(compileFlow(pickable(pickFlow(cfg, 'implement', input, at).template, cfg.flow, at).template, cfg.flow, input.risk));

// Whether template a runs looser than template b under flow's floor: a looser gate for a risk class, more follow-ups, or a plan of a class
// that lacks a kind of check b's plan of that class runs (a template that does not compile at a class b compiles at is looser).
export function looserThan(a: string, b: string, flow: Flow, at: PickAt): boolean {
  const [ta, tb] = [pickable(a, flow, at).template, pickable(b, flow, at).template];
  return (ta.followUps ?? flow.followUps) > (tb.followUps ?? flow.followUps) || RISKS.some((risk) => {
    const [ga, gb] = [effectiveGateFor(ta, risk, flow), effectiveGateFor(tb, risk, flow)];
    // Fewer fix rounds are looser at any class; looser() holds a low, medium or high count the user's alone.
    if (GATE_FIELDS.some((field) => (field === 'fixRounds' ? ga.fixRounds < gb.fixRounds : looser(risk, field, ga[field], gb[field]) !== null))) return true;
    let had: Set<string>;
    try { had = checks(compileFlow(tb, flow, risk)); } catch { return false; }
    try {
      const has = checks(compileFlow(ta, flow, risk));
      return [...had].some((c) => !has.has(c));
    } catch { return true; }
  });
}

// The plan of a run that started. One that a template changed or deleted since its start (another planHash, or none), that does not
// compile, or that the worktree's project config refuses, which a worker of the run can write, ends failed (FlowValidationError). Any other error, as of a
// user config saved with a mistake or a slow git, throws, and the next poll tries again.
export function runPlan(state: RunState): FlowPlan {
  let planned: { plan: FlowPlan; planHash: string };
  try { planned = planOf(state.template ?? '', flowWorktree(state.runId), state.repo ?? '', state.risk ?? 'critical', state.entry ?? undefined, runSandbox(state)); } catch (e) {
    if (e instanceof FlowNotFoundError) throw new FlowValidationError(`template ${state.template} was deleted since the run started`);
    throw e instanceof Refused && e.file === 'project' ? new FlowValidationError(`the worktree's project config: ${e.message}`) : e;
  }
  if (planned.planHash !== state.planHash) throw new FlowValidationError(`template ${state.template} changed since the run started`);
  return planned.plan;
}

// The text of an instruction file as the run's start recorded it; a run without that record throws, which fails its step.
export function instructionOf(state: RunState, file: string): string {
  const art = state.artifacts.find((a) => a.name === INSTRUCTIONS);
  if (!art) throw new Error(`the run recorded no instruction file ${file}`);
  const text = (JSON.parse(readArtifact(state.runId, art.id).toString('utf8')) as Record<string, { text?: unknown } | undefined>)[file]?.text;
  if (typeof text !== 'string') throw new Error(`the run recorded no instruction file ${file}`);
  return text;
}
