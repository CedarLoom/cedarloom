// A flow template compiled for one run (docs/decisions/0013-flow-templates-and-run-journal.md): the config's flow.gates, flow.followUps and
// flow.points applied to a template's steps for the run's risk class. A step the gates leave out passes its run on: a spec step without
// gates.spec, a review step at gates.review 0, a securityReview step without gates.securityReview, a fix step at gates.fixRounds 0, and a
// recheck step at recheck never or without fix rounds. The fix step of a review loop runs wherever its reviews do, as the loop's rounds
// count it, not gates.fixRounds. Review 0 also leaves out the security review, fix and recheck, as review.mts refuses
// them. Each transition to such a step goes to that step's approved target, else its ok target; steps no transition reaches then drop, and
// so do a parallel step's branches with no step left and the parallel step with no branch left.
// Every kept step must still reach an end, and the plan is checked as 0010's dominance rule asks for that risk class.
import { BRANCH_SUCCESS_OUTCOMES, type Flow, FLOW, type FlowStep, type FlowTemplate, FlowValidationError, type Gate, effectiveGateFor, placedSteps, loopOf, runHashOf, skipsReview, stepAt, type Points, verifyWriteDominance } from '@cedarloom/config/flow';
import { type Risk } from '@cedarloom/shared/ranks';

export type FlowPlan = {
  template: string;
  planHash: string;
  risk: Risk;
  gate: Gate;
  followUps: number;
  conflictFollowUps: number;
  points: Points;
  entry: string;
  steps: FlowStep[];
  // The ids of the template's steps the plan leaves out, those of its branches too.
  leftOut: string[];
};

const placesOf = (steps: readonly FlowStep[]): string[] => placedSteps(steps).map((s) => s.at);

// Whether a step runs in a run of risk under gate; loopFix: the id of the fix step of the template's review loop.
function runs(step: FlowStep, risk: Risk, gate: Gate, loopFix: string | undefined): boolean {
  if (step.kind === 'script' && step.script === 'behavior-free') return skipsReview(risk, gate);
  if (step.kind === 'parallel') return step.branches.length > 0;
  if (step.role === 'spec' || (step.kind === 'gate' && step.gateKind === 'spec')) return gate.spec;
  if (step.role === 'review') return gate.review > 0;
  if (step.role === 'securityReview') return gate.securityReview;
  if (step.role === 'fix') return step.id === loopFix ? gate.review > 0 : gate.fixRounds > 0;
  if (step.role === 'recheck') return gate.recheck !== 'never' && gate.fixRounds > 0;
  return true;
}

// The entry and steps of a graph, a template's or a parallel branch's, as a run of risk under gate follows them (stepAt), without the steps
// it leaves out. A parallel step keeps the branches with a step left to run.
function graphOf(graph: { entry: string; steps: readonly FlowStep[] }, risk: Risk, gate: Gate, loopFix: string | undefined): { entry: string; steps: FlowStep[] } {
  const at = (s: FlowStep): FlowStep => {
    const step = stepAt(s, risk, gate);
    if (step.kind !== 'parallel') return step;
    const branches = step.branches.flatMap((b) => {
      const kept = graphOf(b, risk, gate, loopFix), first = kept.steps.find((x) => x.id === kept.entry);
      return kept.entry !== b.entry && first?.kind === 'end' && BRANCH_SUCCESS_OUTCOMES.has(first.outcome) ? [] : [{ ...b, ...kept }];
    });
    return { ...step, writeAccess: branches.some((b) => b.steps.some((x) => x.writeAccess === 'workspace')) ? 'workspace' : 'read-only', branches };
  };
  const byId = new Map(graph.steps.map((s) => [s.id, at(s)]));
  // The step a transition to id lands on: id itself when it runs, else where it passes the run on.
  const landing = (id: string, seen: string[] = []): string => {
    const step = byId.get(id);
    if (!step) throw new FlowValidationError(`unknown transition target ${id}`);
    if (runs(step, risk, gate, loopFix)) return id;
    if (seen.includes(id)) throw new FlowValidationError(`steps ${seen.join(', ')} pass the run on in a circle at ${risk}`);
    const on = step.kind === 'end' ? undefined : (step.transitions.approved ?? step.transitions.ok);
    if (on === undefined) throw new FlowValidationError(`step ${id} cannot be left out at ${risk}: it has no approved or ok transition`);
    return landing(on, [...seen, id]);
  };
  const kept = [...byId.values()].filter((s) => runs(s, risk, gate, loopFix)).map((s): FlowStep => (s.kind === 'end' ? s : { ...s, transitions: Object.fromEntries(Object.entries(s.transitions).map(([outcome, to]) => [outcome, landing(to)])) }));
  const entry = landing(graph.entry);
  const reached = new Set([entry]);
  for (const id of reached) {
    const step = kept.find((s) => s.id === id);
    if (step && step.kind !== 'end') for (const to of Object.values(step.transitions)) reached.add(to);
  }
  const steps = kept.filter((s) => reached.has(s.id));
  const ending = new Set(steps.filter((s) => s.kind === 'end').map((s) => s.id));
  for (let grew = true; grew; ) {
    grew = false;
    for (const s of steps) if (!ending.has(s.id) && s.kind !== 'end' && Object.values(s.transitions).some((to) => ending.has(to))) {
      ending.add(s.id);
      grew = true;
    }
  }
  const stuck = steps.filter((s) => !ending.has(s.id)).map((s) => s.id);
  if (stuck.length > 0) throw new FlowValidationError(`steps ${stuck.join(', ')} cannot reach an end at ${risk}`);
  return { entry, steps };
}

// The plan of template for a run of risk under the config's flow. A template only tightens the config's gates (effectiveGateFor refuses
// a looser one) and follow-up cap.
export function compileFlow(template: FlowTemplate, flow: Flow, risk: Risk): FlowPlan {
  const own = effectiveGateFor(template, risk, flow);
  const gate: Gate = own.review === 0 ? { ...own, fixRounds: 0, recheck: 'never', securityReview: false } : own;
  const loopFix = loopOf(template.steps)?.fix.id;
  const { entry, steps } = graphOf(template, risk, gate, loopFix), kept = new Set(placesOf(steps));
  verifyWriteDominance({ ...template, gates: undefined, followUps: undefined, entry, steps }, { risk, baseFloor: { followUps: flow.followUps, gates: { ...flow.gates, [risk]: gate } } });
  return {
    template: template.id,
    planHash: runHashOf(template),
    risk,
    gate,
    followUps: Math.min(template.followUps ?? flow.followUps, flow.followUps),
    conflictFollowUps: FLOW.conflictFollowUps,
    points: flow.points,
    entry,
    steps,
    leftOut: placesOf(template.steps).filter((at) => !kept.has(at)),
  };
}
