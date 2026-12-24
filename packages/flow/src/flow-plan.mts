// A flow template compiled for one run (docs/decisions/0013-flow-templates-and-run-journal.md): the config's flow.gates, flow.followUps and
// flow.points applied to a template's steps for the run's risk class. A step the gates leave out passes its run on: a spec step without
// gates.spec, a review step at gates.review 0, a securityReview step without gates.securityReview, a fix step at gates.fixRounds 0, and a
// recheck step at recheck never or without fix rounds. The fix step of a review loop runs wherever its reviews do, as the loop's rounds
// count it, not gates.fixRounds. Review 0 also leaves out the security review, fix and recheck, as review.mts refuses
// them. Each transition to such a step goes to that step's approved target, else its ok target; steps no transition reaches then drop.
// Every kept step must still reach an end, and the plan is checked as 0010's dominance rule asks for that risk class.
import { type Flow, FLOW, type FlowStep, type FlowTemplate, FlowValidationError, type Gate, effectiveGateFor, loopOf, runHashOf, skipsReview, stepAt, type Points, verifyWriteDominance } from '@cedarloom/config/flow';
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
};

// Whether a step runs in a run of risk under gate; loopFix: the id of the fix step of the template's review loop.
function runs(step: FlowStep, risk: Risk, gate: Gate, loopFix: string | undefined): boolean {
  if (step.kind === 'script' && step.script === 'behavior-free') return skipsReview(risk, gate);
  if (step.role === 'spec' || (step.kind === 'gate' && step.gateKind === 'spec')) return gate.spec;
  if (step.role === 'review') return gate.review > 0;
  if (step.role === 'securityReview') return gate.securityReview;
  if (step.role === 'fix') return step.id === loopFix ? gate.review > 0 : gate.fixRounds > 0;
  if (step.role === 'recheck') return gate.recheck !== 'never' && gate.fixRounds > 0;
  return true;
}

// The plan of template for a run of risk under the config's flow. A template only tightens the config's gates (effectiveGateFor refuses
// a looser one) and follow-up cap.
export function compileFlow(template: FlowTemplate, flow: Flow, risk: Risk): FlowPlan {
  const own = effectiveGateFor(template, risk, flow);
  const gate: Gate = own.review === 0 ? { ...own, fixRounds: 0, recheck: 'never', securityReview: false } : own;
  // The steps as a run of risk follows them, in parallel branches too, as templateAt gives them.
  const at = (s: FlowStep): FlowStep => {
    const step = stepAt(s, risk, gate);
    return step.kind === 'parallel' ? { ...step, branches: step.branches.map((b) => ({ ...b, steps: b.steps.map(at) })) } : step;
  };
  const byId = new Map(template.steps.map((s) => [s.id, at(s)]));
  const loopFix = loopOf(template.steps)?.fix.id;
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
  const entry = landing(template.entry);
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
  };
}
