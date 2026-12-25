// What the run journal counts for once a worker outside a sandbox could have written it (FlowHooks untrusted). An owner or spec gate's
// answer is an entry of that journal, so a run with such a gate fails at its first gate, before that gate pushes, and behind one whose
// answer does not count (answerCounts). A checks, review or merged gate's answer is the forge's: the run passes it, and goes on past it
// only while the forge gives the answer its journal holds (forgeHolds), and what follows its end starts by the same rules (endHolds).
// The poll, which merges, reads the checks itself, and the approval of a review gate too (unapproved); class.mts readClass reads its class.
import { BRANCH_SUCCESS_OUTCOMES, canReach, canReachInclusive, extensionOf, type FlowStep, FlowValidationError, GATE_PASS_OUTCOMES, type GateFlowStep, reachableIds, stepWorkerDemand } from '@cedarloom/config/flow';
import type { FlowPlan } from '@cedarloom/flow/flow-plan';
import type { RunState } from '@cedarloom/flow/journal';
import type { Risk } from '@cedarloom/shared/ranks';
import { log, message, readJobs } from '../common.mts';
import { approvedAt, forgePasses } from './checks-gate.mts';
import { endedByWatcher, runStart, startedOf, Unread } from './facts.mts';
import type { Place } from './places.mts';
import { plansAt } from './plan.mts';

const isGate = (s: FlowStep): s is GateFlowStep => s.kind === 'gate';
const byForge = (g: GateFlowStep) => g.gateKind !== 'owner' && g.gateKind !== 'spec';
const passed = (state: RunState, g: GateFlowStep) => state.steps.some((s) => s.step === g.id && s.transition !== undefined && GATE_PASS_OUTCOMES.has(s.transition));
const stepsById = (plan: Pick<FlowPlan, 'steps'>) => new Map(plan.steps.map((s) => [s.id, s]));
const reached = (plan: FlowPlan, entry: string) => { const ids = reachableIds(stepsById(plan), entry); return plan.steps.filter((s) => ids.has(s.id)); };

// The plan of each template the run had at risk, as of the commit the run started on, under the gates config of its start (plansAt). An
// extension's folder holds the version approved last alone: a run that followed another one has no plan to be judged by.
function plansHad(state: RunState, risk: Risk): FlowPlan[] {
  const { clone, base, review } = runStart(state), started = startedOf(state.runId), repo = state.repo ?? '';
  if (clone === null || base === null || review === null || started === undefined) throw new FlowValidationError('its start was not recorded');
  const had = [started, ...state.escalations].flatMap(({ template, planHash }) => (template === undefined ? [] : [{ template, planHash }]));
  const plans = plansAt(had.map((h) => h.template), { clone, ref: base, repo, gates: review.gates }, risk);
  const other = had.find((h) => extensionOf(h.template) !== null && plans.find((p) => p.template === h.template)?.planHash !== h.planHash);
  if (other) throw new FlowValidationError(`flow ${other.template} is no longer at the version the run followed`);
  return plans;
}
// The gates of every template the run had: a forged escalation can name a template without a gate that the run's own has. A run that
// started without a class is judged at critical, as its class is an entry of the journal too.
const gatesHad = (state: RunState): GateFlowStep[] => plansHad(state, startedOf(state.runId)?.risk === null ? 'critical' : state.risk ?? 'critical')
  .flatMap((plan) => reached(plan, plan.steps.some((s) => s.id === state.entry) ? state.entry! : plan.entry).filter(isGate));

// A place in a plan: the step a run is at, or each end it may have come to.
type At = (step: FlowStep) => boolean;
export const atStep = (id: string): At => (s) => s.id === id;
// The gates the run went past on its way to at: each its journal says it passed, and each that every way there passes, as a forged start
// names none.
function gatesBefore(state: RunState, plan: FlowPlan, at: At): GateFlowStep[] {
  const byId = stepsById(plan), entry = state.entry ?? plan.entry;
  return plan.steps.filter(isGate).filter((g) => !at(g) && (passed(state, g) || !canReachInclusive(byId, entry, at, undefined, (from, outcome) => from.id === g.id && GATE_PASS_OUTCOMES.has(outcome))));
}
// Whether the journal's answer to an owner or spec gate counts in an untrusted run: no worker of the run comes before the gate, and one
// behind it started or ended, before whose start the run was still trusted, or it failed there (failsAt).
function answerCounts(state: RunState, plan: FlowPlan, gate: GateFlowStep): boolean {
  const byId = stepsById(plan), workers = plan.steps.filter((s) => stepWorkerDemand(s) > 0);
  const behind = (step: string, branchPath: string[] = []) => workers.some((w) => w.id === topStep(step, { branchPath }) && canReach(byId, gate.id, atStep(w.id)));
  return !workers.some((w) => canReach(byId, w.id, atStep(gate.id)))
    && (readJobs().jobs.some((j) => j.flow?.run === state.runId && behind(j.flow.step, j.flow.branchPath)) || state.steps.some((s) => (s.status === 'ok' || s.status === 'failed') && behind(s.step, s.branchPath)));
}

// Why a run untrusted for the reason why fails at a step, or as it ends well, or null: at a gate an owner or spec gate of its plan or of
// any template it had, elsewhere one it went past whose answer does not count, or a gate of a kind its plan no longer
// has, as the watcher itself changes no run to a template that lacks one (plan.mts looserThan).
export function failsAt(state: RunState, plan: FlowPlan, why: string, at: At): string | null {
  const own = reached(plan, state.entry ?? plan.entry).filter(isGate), had = gatesHad(state);
  const person = own.some(at) ? [...own, ...had].find((g) => !byForge(g)) : gatesBefore(state, plan, at).find((g) => !byForge(g) && !answerCounts(state, plan, g));
  if (person) return `gate ${person.id}: ${why}, so its decision would not be the owner's alone`;
  const lost = state.escalations.some((e) => e.template !== undefined) && had.find((g) => !own.some((o) => o.gateKind === g.gateKind));
  return lost ? `gate ${lost.id}: ${why}, and only the run journal says the run changed to template ${plan.template}, which has none of its kind` : null;
}

// The id of the top-level step that a step at place belongs to: its outermost parallel step, else itself.
export const topStep = (id: string, place: Pick<Place, 'branchPath'>) => place.branchPath[0]?.split(':')[0] ?? id;

// The gate each run was last said to wait for, so a wait is logged once.
const waits = new Map<string, string>();
// Whether the forge gives now the pass of each checks, review and merged gate that an untrusted run went past on its way to at
// (gatesBefore). A gate the forge does not pass now holds the run until it does; one it can pass no more (forgePasses) fails the run
// (FlowValidationError).
export function forgeHolds(state: RunState, plan: FlowPlan, at: At): boolean {
  return gatesBefore(state, plan, at).filter(byForge).every((g) => {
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

// Whether the end the journal gives a run untrusted for the reason why counts for what follows it: a good end is false while the forge does
// not pass a gate on the way there now, and a FlowValidationError where it can count no more. An end without success, which no gate of the
// forge shows, counts where the watcher's own record has it (endedByWatcher).
export function endHolds(state: RunState, why: string): boolean {
  if (!(BRANCH_SUCCESS_OUTCOMES as ReadonlySet<string | null>).has(state.outcome)) {
    if (endedByWatcher(state.runId) === state.outcome) return true;
    throw new FlowValidationError('the watcher did not end it so');
  }
  const plan = plansHad(state, state.risk ?? 'critical').find((p) => p.template === state.template);
  if (!plan) throw new FlowValidationError(`its template ${state.template} was not read`);
  const at: At = (s) => s.kind === 'end' && s.outcome === state.outcome, fails = failsAt(state, plan, why, at);
  if (fails) throw new FlowValidationError(fails);
  return forgeHolds(state, plan, at);
}

// Why a run of plan from entry whose workers run outside a sandbox passes no gate of it, or null: it has an owner or spec gate, and a
// worker before one of its gates (failsAt).
export function unpassable(plan: FlowPlan, entry: string): string | null {
  const byId = stepsById(plan), steps = reached(plan, entry), gate = steps.filter(isGate).find((g) => !byForge(g));
  return gate && steps.some((w) => stepWorkerDemand(w) > 0 && canReach(byId, w.id, isGate)) ? `flow ${plan.template} has the ${gate.gateKind} gate ${gate.id}, which no run passes here: its workers run without a sandbox (sandbox "none") and could write that decision themselves` : null;
}

// Why the poll merges pull request n at head not yet, or null: a run of it that a worker outside a sandbox could have written the journal
// of (untrusted) has a review gate, or gates that cannot be read, or a run's journal cannot be read (flow-runs.mts lostOf, which knows no
// template), and the forge holds no approval of head.
export function unapproved(runs: RunState[], untrusted: (state: RunState) => string | null, repo: string, n: number, head: string): string | null {
  for (const run of runs) {
    if (run.template !== null && untrusted(run) === null) continue;
    let why: string;
    try {
      if (!gatesHad(run).some((g) => g.gateKind === 'review')) continue;
      why = `the review gate of its flow run ${run.runId}`;
    } catch (e) { why = `its flow run ${run.runId}, whose gates were not read (${message(e)}),`; }
    return approvedAt(repo, n, head) ? null : `${why} waits for an approval of ${head}`;
  }
  return null;
}
