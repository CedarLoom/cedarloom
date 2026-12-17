// A flow template compiled for one run (docs/decisions/0013-flow-templates-and-run-journal.md): the config's flow.gates, flow.followUps and
// flow.points applied to a template's steps for the run's risk class. A step the gates leave out passes its run on: a spec step without
// gates.spec, a review step at gates.review 0, a securityReview step without gates.securityReview, a fix step at gates.fixRounds 0, and a
// recheck step at recheck never or without fix rounds. Review 0 also leaves out the security review, fix and recheck, as review.mts refuses
// them. Each transition to such a step goes to that step's approved target, else its ok target; steps no transition reaches then drop.
// Every kept step must still reach an end, and the plan is checked as 0010's dominance rule asks for that risk class.
import { readFileSync } from 'node:fs';
import { LABELS } from './config.mts';
import { BUILTIN_TEMPLATES, type Flow, FLOW, type FlowStep, type FlowTemplate, FlowValidationError, type Gate, effectiveGateFor, fixAt, nextStep, planHashOf, type Points, type Risk, validateFlowTemplate, verifyWriteDominance } from './flow.mts';
import { ready } from '../skills/workflow/scripts/text.mts';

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
  const tightened = effectiveGateFor(template, risk, flow, true);
  // Routine and elevated fix rounds stay the config's, as looser() in core/flow.mts keeps them from a project layer.
  const own = risk === 'critical' ? tightened : { ...tightened, fixRounds: flow.gates[risk].fixRounds };
  const gate: Gate = own.review === 0 ? { ...own, fixRounds: 0, recheck: 'never', securityReview: false } : own;
  const byId = new Map(template.steps.map((s) => [s.id, fixAt(s, gate.recheck)]));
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
  const kept = [...byId.values()].filter((s) => runs(s, gate)).map((s): FlowStep => (s.kind === 'terminal' ? s : { ...s, transitions: Object.fromEntries(Object.entries(s.transitions).map(([outcome, to]) => [outcome, landing(to)])) }));
  const entry = landing(template.entry);
  const reached = new Set([entry]);
  for (const id of reached) {
    const step = kept.find((s) => s.id === id);
    if (step && step.kind !== 'terminal') for (const to of Object.values(step.transitions)) reached.add(to);
  }
  const steps = kept.filter((s) => reached.has(s.id));
  const ending = new Set(steps.filter((s) => s.kind === 'terminal').map((s) => s.id));
  for (let grew = true; grew; ) {
    grew = false;
    for (const s of steps) if (!ending.has(s.id) && s.kind !== 'terminal' && Object.values(s.transitions).some((to) => ending.has(to))) {
      ending.add(s.id);
      grew = true;
    }
  }
  const stuck = steps.filter((s) => !ending.has(s.id)).map((s) => s.id);
  if (stuck.length > 0) throw new FlowValidationError(`steps ${stuck.join(', ')} cannot reach an end at ${risk}`);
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

type DeliverRoute =
  | {
      action: 'send-back';
      template: string;
      terminal: string;
      addLabel: string;
      dropLabel: string;
      problems: string[];
    }
  | {
      action: 'deliver';
      template: string;
      skipsShape: boolean;
      plan: FlowPlan;
    };

function hasShapeStep(steps: readonly FlowStep[]): boolean {
  for (const s of steps) {
    if (s.role === 'spec' || (s.kind === 'gate' && s.gateKind === 'spec') || (s.kind === 'agent' && s.modelRole === 'shape')) return true;
    if (s.kind === 'parallel' && s.branches.some((b) => hasShapeStep(b.steps))) return true;
  }
  return false;
}

export function loadBuiltinFlow(id: string): FlowTemplate {
  if (!BUILTIN_TEMPLATES.includes(id)) throw new FlowValidationError(`unknown builtin flow template: ${id}`);
  const name = id.slice('builtin/'.length);
  const raw: unknown = JSON.parse(readFileSync(new URL(`../skills/workflow/assets/flows/${name}.flow.json`, import.meta.url), 'utf8'));
  const template = validateFlowTemplate(raw, { layer: 'builtin' });
  if (template.id !== id) throw new FlowValidationError(`builtin flow template ${id}: file declares id ${template.id}`);
  return template;
}

// Routes an issue entering builtin/deliver: a body that fails the ready check stops at needs-refinement and is sent back with the
// refinement label; a passing body compiles builtin/deliver for its risk class, skipping shape (spec) at routine and elevated gates.
export function routeDeliverIssue(
  issue: { body: string; risk: Risk },
  opts: {
    flow?: Flow | undefined;
    labels?: { ready: string; refinement: string } | undefined;
    template?: FlowTemplate | undefined;
  } = {},
): DeliverRoute {
  const template = opts.template ?? loadBuiltinFlow('builtin/deliver');
  const problems = ready(issue.body);
  if (problems.length > 0) {
    const labels = opts.labels ?? LABELS;
    const stop = nextStep(template, template.entry, 'rejected');
    if (stop.kind !== 'terminal') {
      throw new FlowValidationError(`deliver template ${template.id}: ${template.entry}.rejected must target a terminal step, got ${stop.id}`);
    }
    return {
      action: 'send-back',
      template: template.id,
      terminal: stop.id,
      addLabel: labels.refinement,
      dropLabel: labels.ready,
      problems,
    };
  }
  const plan = compileFlow(template, opts.flow ?? FLOW, issue.risk);
  return {
    action: 'deliver',
    template: template.id,
    skipsShape: !hasShapeStep(plan.steps),
    plan,
  };
}
