import { FLOW, FlowValidationError, effectiveGateFor, planHashOf, skipsReview, stepAt, verifyWriteDominance } from "./flow.mjs";
function runs(step, risk, gate) {
  if (step.kind === "script" && step.script === "behavior-free") return skipsReview(risk, gate);
  if (step.role === "spec" || step.kind === "gate" && step.gateKind === "spec") return gate.spec;
  if (step.role === "review") return gate.review > 0;
  if (step.role === "securityReview") return gate.securityReview;
  if (step.role === "fix") return gate.fixRounds > 0;
  if (step.role === "recheck") return gate.recheck !== "never" && gate.fixRounds > 0;
  return true;
}
function compileFlow(template, flow, risk) {
  const own = effectiveGateFor(template, risk, flow);
  const gate = own.review === 0 ? { ...own, fixRounds: 0, recheck: "never", securityReview: false } : own;
  const at = (s) => {
    const step = stepAt(s, risk, gate);
    return step.kind === "parallel" ? { ...step, branches: step.branches.map((b) => ({ ...b, steps: b.steps.map(at) })) } : step;
  };
  const byId = new Map(template.steps.map((s) => [s.id, at(s)]));
  const landing = (id, seen = []) => {
    const step = byId.get(id);
    if (!step) throw new FlowValidationError(`unknown transition target ${id}`);
    if (runs(step, risk, gate)) return id;
    if (seen.includes(id)) throw new FlowValidationError(`steps ${seen.join(", ")} pass the run on in a circle at ${risk}`);
    const on = step.kind === "end" ? void 0 : step.transitions.approved ?? step.transitions.ok;
    if (on === void 0) throw new FlowValidationError(`step ${id} cannot be left out at ${risk}: it has no approved or ok transition`);
    return landing(on, [...seen, id]);
  };
  const kept = [...byId.values()].filter((s) => runs(s, risk, gate)).map((s) => s.kind === "end" ? s : { ...s, transitions: Object.fromEntries(Object.entries(s.transitions).map(([outcome, to]) => [outcome, landing(to)])) });
  const entry = landing(template.entry);
  const reached = /* @__PURE__ */ new Set([entry]);
  for (const id of reached) {
    const step = kept.find((s) => s.id === id);
    if (step && step.kind !== "end") for (const to of Object.values(step.transitions)) reached.add(to);
  }
  const steps = kept.filter((s) => reached.has(s.id));
  const ending = new Set(steps.filter((s) => s.kind === "end").map((s) => s.id));
  for (let grew = true; grew; ) {
    grew = false;
    for (const s of steps) if (!ending.has(s.id) && s.kind !== "end" && Object.values(s.transitions).some((to) => ending.has(to))) {
      ending.add(s.id);
      grew = true;
    }
  }
  const stuck = steps.filter((s) => !ending.has(s.id)).map((s) => s.id);
  if (stuck.length > 0) throw new FlowValidationError(`steps ${stuck.join(", ")} cannot reach an end at ${risk}`);
  verifyWriteDominance({ ...template, gates: void 0, followUps: void 0, entry, steps }, { risk, baseFloor: { followUps: flow.followUps, gates: { ...flow.gates, [risk]: gate } } });
  return {
    template: template.id,
    planHash: planHashOf(template),
    risk,
    gate,
    followUps: Math.min(template.followUps ?? flow.followUps, flow.followUps),
    conflictFollowUps: FLOW.conflictFollowUps,
    points: flow.points,
    entry,
    steps
  };
}
export {
  compileFlow
};
