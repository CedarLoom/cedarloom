// A flow template compiled for one run (docs/decisions/0013-flow-templates-and-run-journal.md): the config's flow.gates, flow.followUps and
// flow.points applied to a template's steps for the run's risk class. A step the gates leave out passes its run on: a spec step without
// gates.spec, a review step at gates.review 0, a securityReview step without gates.securityReview, a fix step at gates.fixRounds 0, and a
// recheck step at recheck never or without fix rounds. Each transition to such a step goes to that step's approved target, else its ok
// target; steps no transition reaches then drop. The plan is checked as 0010's dominance rule asks for that risk class.
import { type Flow, FLOW, type FlowStep, type FlowTemplate, FlowValidationError, type Gate, effectiveGateFor, planHashOf, type Points, type Risk, verifyWriteDominance } from './flow.mts';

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
};

// Whether a step runs under gate.
function runs(step: FlowStep, gate: Gate): boolean {
  if (step.role === 'spec' || (step.kind === 'gate' && step.gateKind === 'spec')) return gate.spec;
  if (step.role === 'review') return gate.review > 0;
  if (step.role === 'securityReview') return gate.securityReview;
  if (step.role === 'fix') return gate.fixRounds > 0;
  if (step.role === 'recheck') return gate.recheck !== 'never' && gate.fixRounds > 0;
  return true;
}

// The plan of template for a run of risk under the config's flow. A template only tightens the config's gates and follow-up cap.
export function compileFlow(template: FlowTemplate, flow: Flow, risk: Risk): FlowPlan {
  const gate = effectiveGateFor(template, risk, flow, true);
  const byId = new Map(template.steps.map((s) => [s.id, s]));
  // The step a transition to id lands on: id itself when it runs, else where it passes the run on.
  const landing = (id: string, seen: string[] = []): string => {
    const step = byId.get(id);
    if (!step) throw new FlowValidationError(`unknown transition target ${id}`);
    if (runs(step, gate)) return id;
    if (seen.includes(id)) throw new FlowValidationError(`steps ${seen.join(', ')} pass the run on in a circle at ${risk}`);
    const on = step.kind === 'terminal' ? undefined : (step.transitions.approved ?? step.transitions.ok);
    if (on === undefined) throw new FlowValidationError(`step ${id} cannot be left out at ${risk}: it has no approved or ok transition`);
    return landing(on, [...seen, id]);
  };
  const kept = template.steps.filter((s) => runs(s, gate)).map((s): FlowStep => (s.kind === 'terminal' ? s : { ...s, transitions: Object.fromEntries(Object.entries(s.transitions).map(([outcome, to]) => [outcome, landing(to)])) }));
  const entry = landing(template.entry);
  const reached = new Set([entry]);
  for (const id of reached) {
    const step = kept.find((s) => s.id === id);
    if (step && step.kind !== 'terminal') for (const to of Object.values(step.transitions)) reached.add(to);
  }
  const steps = kept.filter((s) => reached.has(s.id));
  verifyWriteDominance({ ...template, gates: undefined, followUps: undefined, entry, steps }, { risk, baseFloor: { followUps: flow.followUps, gates: { ...flow.gates, [risk]: gate } } });
  return {
    template: template.id,
    planHash: planHashOf(template),
    risk,
    gate,
    followUps: Math.min(template.followUps ?? flow.followUps, flow.followUps),
    conflictFollowUps: FLOW.conflictFollowUps,
    points: flow.points,
    entry,
    steps,
  };
}
