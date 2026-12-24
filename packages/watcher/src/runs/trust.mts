// What the run journal counts for at a flow run's gates once a worker outside a sandbox could have written it (FlowHooks untrusted).
// An owner or spec gate's answer is an entry of that journal, so a run with such a gate fails at its first gate, before that gate pushes. A
// checks, review or merged gate's answer is the forge's: the run passes it, and goes on past it only while the forge gives the answer
// its journal holds (forgeHolds). The poll, which merges, reads the checks itself, and the approval of a review gate too (unapproved).
import { resolveConfig } from '@cedarloom/config/config';
import { canReach, canReachInclusive, type FlowStep, FlowValidationError, GATE_PASS_OUTCOMES, type GateFlowStep, reachableIds, stepWorkerDemand } from '@cedarloom/config/flow';
import { compileFlow, type FlowPlan } from '@cedarloom/flow/flow-plan';
import { readJournal, type RunState } from '@cedarloom/flow/journal';
import { log, message } from '../common.mts';
import { approvedAt, forgePasses } from './checks-gate.mts';
import { runStart, Unread } from './facts.mts';
import type { Place } from './places.mts';
import { pickable, pickAt } from './plan.mts';

const isGate = (s: FlowStep): s is GateFlowStep => s.kind === 'gate';
const byForge = (g: GateFlowStep) => g.gateKind !== 'owner' && g.gateKind !== 'spec';
const passed = (state: RunState, g: GateFlowStep) => state.steps.some((s) => s.step === g.id && s.transition !== undefined && GATE_PASS_OUTCOMES.has(s.transition));
const stepsById = (plan: Pick<FlowPlan, 'steps'>) => new Map(plan.steps.map((s) => [s.id, s]));
const reached = (plan: FlowPlan, entry: string) => { const ids = reachableIds(stepsById(plan), entry); return plan.steps.filter((s) => ids.has(s.id)); };

// The gates of every template the run had, as the clone holds each at the commit the run started on, under the gates config of its start: a forged
// escalation can name a template without a gate that the run's own has, and a worker writes the worktree's templates and config. A run that
// started without a class is judged at critical, as its class is an entry of the journal too.
function gatesHad(state: RunState): GateFlowStep[] {
  const { clone, base, review } = runStart(state), started = readJournal(state.runId).events.find((e) => e.event === 'run.started');
  if (clone === null || base === null || review === null || started?.event !== 'run.started') throw new FlowValidationError('its start was not recorded');
  const risk = started.risk === null ? 'critical' : state.risk ?? 'critical', repo = state.repo ?? '';
  const flow = { ...resolveConfig({ project: null, repo, skipProject: true }).flow, gates: review.gates }, { git, modelFloor } = pickAt(clone, base, repo);
  return [...new Set([started.template, ...state.escalations.flatMap((e) => e.template ?? [])])].flatMap((id) => {
    const plan = compileFlow(pickable(id, flow, { git, ref: base, modelFloor }).template, flow, risk);
    return reached(plan, plan.steps.some((s) => s.id === state.entry) ? state.entry! : plan.entry).filter(isGate);
  });
}

// Why a run untrusted for the reason why fails at a gate step, or as it ends well (end), or null: an owner or spec gate of its plan or of
// any template it had, whose answer a worker could have written, which holds at gates alone, or a gate of a kind its plan no longer
// has, as the watcher itself changes no run to a template that lacks one (plan.mts looserThan).
export function failsAt(state: RunState, plan: FlowPlan, why: string, end = false): string | null {
  const own = reached(plan, state.entry ?? plan.entry).filter(isGate), had = gatesHad(state);
  const person = end ? undefined : [...own, ...had].find((g) => !byForge(g));
  if (person) return `gate ${person.id}: ${why}, so its decision would not be the owner's alone`;
  const lost = state.escalations.some((e) => e.template !== undefined) && had.find((g) => !own.some((o) => o.gateKind === g.gateKind));
  return lost ? `gate ${lost.id}: ${why}, and only the run journal says the run changed to template ${plan.template}, which has none of its kind` : null;
}

// The id of the top-level step that a step at place belongs to: its outermost parallel step, else itself.
export const topStep = (id: string, place: Place) => place.branchPath[0]?.split(':')[0] ?? id;

// The gate each run was last said to wait for, so a wait is logged once.
const waits = new Map<string, string>();
// Whether the forge gives now the pass of each checks, review and merged gate that an untrusted run went past on its way to
// step id: each its journal says it passed, and each that every way to the step passes, as a forged start names none. A gate the forge
// does not pass now holds the run until it does; one it can pass no more (forgePasses) fails the run (FlowValidationError).
export function forgeHolds(state: RunState, plan: FlowPlan, id: string): boolean {
  const byId = stepsById(plan), entry = state.entry ?? plan.entry;
  const before = (g: GateFlowStep) => passed(state, g) || !canReachInclusive(byId, entry, (s) => s.id === id, undefined, (from, outcome) => from.id === g.id && GATE_PASS_OUTCOMES.has(outcome));
  return plan.steps.filter(isGate).filter((g) => byForge(g) && g.id !== id && before(g)).every((g) => {
    try {
      const passes = forgePasses(state, g);
      if (!passes && waits.get(state.runId) !== g.id) log(`${state.repo} flow run ${state.runId} waits: its gate ${g.id} does not pass at the forge now`);
      if (passes) waits.delete(state.runId);
      else waits.set(state.runId, g.id);
      return passes;
    } catch (e) {
      if (!(e instanceof Unread)) throw new FlowValidationError(`gate ${g.id}: only the run journal says it passed: ${message(e)}`);
      log(`${state.repo} flow run ${state.runId} gate ${g.id}: ${e.message}, tried again next poll`, 'warn');
      return false;
    }
  });
}

// Why a run of plan from entry whose workers run outside a sandbox passes no gate of it, or null: it has an owner or spec gate, and a
// worker before one of its gates (failsAt).
export function unpassable(plan: FlowPlan, entry: string): string | null {
  const byId = stepsById(plan), steps = reached(plan, entry), gate = steps.filter(isGate).find((g) => !byForge(g));
  return gate && steps.some((w) => stepWorkerDemand(w) > 0 && canReach(byId, w.id, isGate)) ? `flow ${plan.template} has the ${gate.gateKind} gate ${gate.id}, which no run passes here: its workers run without a sandbox (sandbox "none") and could write that decision themselves` : null;
}

// Why the poll merges pull request n at head not yet, or null: a run of it that a worker outside a sandbox could have written the journal
// of (untrusted) has a review gate, or gates that cannot be read, and the forge holds no approval of head.
export function unapproved(runs: RunState[], untrusted: (state: RunState) => string | null, repo: string, n: number, head: string): string | null {
  for (const run of runs) {
    if (untrusted(run) === null) continue;
    let why: string;
    try {
      if (!gatesHad(run).some((g) => g.gateKind === 'review')) continue;
      why = `the review gate of its flow run ${run.runId}`;
    } catch (e) { why = `its flow run ${run.runId}, whose gates were not read (${message(e)}),`; }
    return approvedAt(repo, n, head) ? null : `${why} waits for an approval of ${head}`;
  }
  return null;
}
