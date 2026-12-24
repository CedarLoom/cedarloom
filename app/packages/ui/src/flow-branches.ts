import type { FlowTemplate } from './flow-draft.ts';
import { branchesOf, type FlowStep } from './flow-step.ts';

// A step's place in the flow: its id, and for a step of a branch `<parallel step>/<branch>/<step>`, as deep as the branches go.
// Its scope is what comes before its own id: '' for a step of the flow itself.
const splitPlace = (place: string): { scope: string; id: string } => {
  const at = place.lastIndexOf('/') + 1;
  return { scope: place.slice(0, at), id: place.slice(at) };
};

/** The place of step `id` in branch `branchId` of the parallel step at `parallel`. */
export const branchPlace = (parallel: string, branchId: string, id: string): string => `${parallel}/${branchId}/${id}`;

// The template as the branch of `scope` holds it: its first step and its steps.
const branchTemplate = (template: FlowTemplate, scope: string): FlowTemplate | undefined => {
  if (scope === '') return template;
  const [parallel, branchId, ...rest] = scope.split('/');
  const step = template.steps.find((one) => one.id === parallel);
  const branch = step === undefined ? undefined : branchesOf(step).find((one) => one.id === branchId);
  return branch && branchTemplate({ ...template, entry: branch.entry, steps: branch.steps }, rest.join('/'));
};

export interface FoundStep {
  step: FlowStep;
  scope: string;
  /** The flow, or for a step of a branch that branch as a flow of its own, so every edit works on it as on the flow. */
  template: FlowTemplate;
}

/** The step at `place`, undefined where the flow has none. */
export const stepAt = (template: FlowTemplate, place: string | undefined): FoundStep | undefined => {
  if (place === undefined) return undefined;
  const { scope, id } = splitPlace(place);
  const inside = branchTemplate(template, scope);
  const step = inside?.steps.find((one) => one.id === id);
  return inside && step && { step, scope, template: inside };
};

/** The write access of a parallel step: that of its branches, as the format asks. */
export const branchesAccess = (branches: readonly { steps?: unknown }[]): FlowStep['writeAccess'] =>
  branchesOf({ branches }).some((branch) => branch.steps.some((step) => step.writeAccess === 'workspace'))
    ? 'workspace'
    : 'read-only';

/** Makes `change` in the branch of `scope`, or in the flow itself where it is ''; returns `template` when nothing changed. */
export const changeIn = (
  template: FlowTemplate,
  scope: string,
  change: (inside: FlowTemplate) => FlowTemplate,
): FlowTemplate => {
  if (scope === '') return change(template);
  const [parallel = '', branchId = '', ...rest] = scope.split('/');
  const inside = branchTemplate(template, `${parallel}/${branchId}/`);
  const next = inside && changeIn(inside, rest.join('/'), change);
  if (next === undefined || next === inside) return template;
  const steps = template.steps.map((step) => {
    if (step.id !== parallel) return step;
    const branches = branchesOf(step).map((branch) =>
      branch.id === branchId ? { id: branchId, entry: next.entry, steps: next.steps } : branch,
    );
    return Object.assign({}, step, { branches, writeAccess: branchesAccess(branches) });
  });
  return { ...template, steps };
};
