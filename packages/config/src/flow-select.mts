// flow.select (docs/watcher/config.md#flowselect): rules that pick the flow template a run follows, and the step it starts at, by the
// run's risk class, repository, changed paths and labels. Each layer's rules come before the ones of the layers before it, and the
// first that matches wins: a project rule, else the user's or local config's, else flow.default. A project rule only tightens:
// the template it picks may not run looser gates, for any risk class, or more follow-ups than the one the owner's rules or default pick
// for the same run, and it names no step, so a cloned repository never starts a run past its reviews.
import { effectiveGateFor, extensionOf, FlowValidationError, GATE_FIELDS, looser, STEP_ID, TEMPLATE_ID, type FlowFloor, type FlowTemplate } from './flow.mts';
import { RISKS, type Risk } from '@cedarloom/shared/ranks';
import { globMatcher } from '@cedarloom/shared/glob';
import { REPO_NAME } from '@cedarloom/contracts/names';
import { sameRepo } from '@cedarloom/shared/repository';
import { formErrors } from './check.mts';
import { fields, isStrings, ownRule, pattern, ruled, type Schema } from './values.mts';
import { isObject } from '@cedarloom/shared/is-object';

export type SelectLayer = 'user' | 'owner' | 'local' | 'project';
type FlowSelectRule = { when: { risk?: Risk[]; repo?: string[]; paths?: string[]; labels?: string[] }; template: string; step?: string };
export type LayeredRule = FlowSelectRule & { layer: SelectLayer };
export type SelectInput = { risk: Risk; repo: string; paths: readonly string[]; labels: readonly string[] };
export type Selected = { template: string; step?: string; layer: SelectLayer | 'default' };
// The floor a pick is held to: the config's flow.gates and followUps, and the template of an id as the run that follows it loads it
// (packages/watcher/src/runs/plan.mts pickTemplate: a builtin one, else the repository's or the user's), for a project rule's pick as for the owner's.
export type SelectFloor = { flow: FlowFloor; load: (id: string) => FlowTemplate };
const MAX_RULES = 50;
const MAX_LIST = 50;
const RULES = `must be a list of at most ${MAX_RULES} rules`;
// A paths glob: from the repository root, no leading /, no \, control or format character.
const GLOB = /^(?!\/)[^\\\p{Cc}\p{Cf}\p{Zl}\p{Zp}]{1,200}$/u;
const LABEL = /^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]{1,100}$/u;

// Labels as rules compare them: NFKC, trimmed, lowercase, each once, none empty.
export const normalizeLabels = (labels: readonly string[]): string[] => [...new Set(labels.map((l) => l.normalize('NFKC').trim().toLowerCase()).filter(Boolean))];

// The form of flow.select. Each condition of when is a list of 1 to MAX_LIST different values, what each of them is.
const list = (what: string, items: Schema, description: string) => ruled(`must be a list of 1 to ${MAX_LIST} different values, each ${what}`, { type: 'array', minItems: 1, maxItems: MAX_LIST, uniqueItems: true, items: { type: 'string', ...items }, description });
const A_LABEL = 'a label of 1 to 100 characters';
const WHEN: Record<keyof FlowSelectRule['when'], Schema> = {
  risk: list(`a risk class (${RISKS.join(', ')})`, { enum: [...RISKS] }, 'The risk classes the rule picks for.'),
  repo: list('a repository as owner/repo, group/team/project on GitLab or org/project/repo on Azure DevOps', { pattern: REPO_NAME.source }, 'The repositories the rule picks for, as owner/repo, group/team/project on GitLab or org/project/repo on Azure DevOps.'),
  paths: list('a path glob from the repository root (* within a folder, ** across), without a leading /', { pattern: GLOB.source }, 'Path globs from the repository root: the rule picks for a change to a path one matches.'),
  labels: list(A_LABEL, { pattern: LABEL.source }, 'Labels: the rule picks for an issue or pull request with one of them, compared in lowercase.'),
};
export const SELECT_SCHEMA = ownRule(RULES, {
  type: 'array',
  maxItems: MAX_RULES,
  items: {
    ...fields({
      when: fields(WHEN, 'What a run must match, each list by any of its values; none matches every run.'),
      template: ruled('must be a flow template id', pattern(TEMPLATE_ID, 'The flow template the run follows.')),
      step: ruled('must be a step id', pattern(STEP_ID, 'The step of the template the run starts at; not in the project config.')),
    }, 'One rule.'),
    required: ['when', 'template'],
  },
  description: 'Rules that pick the flow template a run follows, the first that matches winning, each layer\'s before the ones of the layers before it; a project rule may pick only a template that runs the same or tighter gates and no more follow-ups than the owner\'s pick, and names no step and no extension\'s flow.',
});

// What the form cannot state of the rule at path: a label of characters that count for nothing, and who picks the step.
function ruleErrors(rule: unknown, path: string, layer: SelectLayer): string[] {
  if (!isObject(rule)) return [];
  const labels = isObject(rule['when']) ? rule['when']['labels'] : undefined;
  return [
    ...(isStrings(labels) && (labels as string[]).some((label) => !normalizeLabels([label]).length) ? [`${path}.when.labels: must be a list of 1 to ${MAX_LIST} different values, each ${A_LABEL}`] : []),
    // A run started at a later step would skip the reviews before it.
    // An approved extension's flow still runs on the owner's pick alone: a repository starts none of an outsider's.
    ...(layer === 'project' && typeof rule['template'] === 'string' && extensionOf(rule['template']) !== null ? [`${path}.template: only the user's, owner's or local config picks an extension's flow`] : []),
    ...(rule['step'] !== undefined && layer === 'project' ? [`${path}.step: only the user's or local config picks the step a run starts at`] : []),
  ];
}

// The rules of base with layer's flow.select (override) before them, and the errors of override at path; with an error, base alone.
// ignored takes the project config's unknown keys (packages/config/src/values.mts unknownKeys).
export function mergeSelectRules(base: readonly LayeredRule[], override: unknown, layer: SelectLayer, ignored?: string[], path = 'flow.select'): { rules: LayeredRule[]; errors: string[] } {
  if (override === undefined) return { rules: [...base], errors: [] };
  if (Array.isArray(override) && override.length > MAX_RULES) return { rules: [...base], errors: [`${path}: ${RULES}`] };
  const errors = [...new Set([
    ...(Array.isArray(override) ? override.flatMap((rule, i) => ruleErrors(rule, `${path}[${i}]`, layer)) : []),
    ...formErrors('flow.select', SELECT_SCHEMA, override, path, { ignored }),
  ])];
  if (errors.length) return { rules: [...base], errors };
  // A rule with a key this version does not know, which the project config sets aside, picks no run: its condition may narrow it.
  const known = (o: object, allowed: string[]) => Object.keys(o).every((k) => k.startsWith('//') || allowed.includes(k));
  const kept = (override as FlowSelectRule[]).filter((r) => known(r, ['when', 'template', 'step']) && known(r.when, Object.keys(WHEN)));
  const rules = kept.map(({ when, template, step }): LayeredRule => ({
    // The conditions alone: a comment key stays out.
    when: Object.fromEntries((Object.keys(WHEN) as (keyof FlowSelectRule['when'])[]).filter((k) => when[k] !== undefined).map((k) => [k, k === 'labels' ? normalizeLabels(when.labels ?? []) : when[k]])),
    template,
    ...(step !== undefined ? { step } : {}),
    layer,
  }));
  return { rules: [...rules, ...base], errors: [] };
}

// Whether every condition of when holds for input, whose labels are normalized: each list matches by any of its values.
function matches(when: FlowSelectRule['when'], input: SelectInput): boolean {
  if (when.risk && !when.risk.includes(input.risk)) return false;
  if (when.repo && !when.repo.some((r) => sameRepo(r, input.repo))) return false;
  if (when.paths) {
    const globs = when.paths.map(globMatcher);
    if (!input.paths.some((p) => globs.some((glob) => glob(p)))) return false;
  }
  return !when.labels || when.labels.some((l) => input.labels.includes(l));
}

// The template, and step, a run follows. Throws FlowValidationError when the template picked loosens the config's gates, names a step
// it lacks, or, picked by a project rule, runs looser gates for any risk class, as a run's class can rise after its pick, or more
// follow-ups than the owner's pick.
export function selectTemplate(rules: readonly LayeredRule[], defaultFlow: string, input: SelectInput, floor: SelectFloor): Selected {
  const run = { ...input, labels: normalizeLabels(input.labels) };
  const pick = (r: LayeredRule): Selected => ({ template: r.template, ...(r.step !== undefined ? { step: r.step } : {}), layer: r.layer });
  const ownerRule = rules.find((r) => r.layer !== 'project' && matches(r.when, run));
  const projectRule = rules.find((r) => r.layer === 'project' && matches(r.when, run));
  const owner: Selected = ownerRule ? pick(ownerRule) : { template: defaultFlow, layer: 'default' };
  const checked = (s: Selected) => {
    const template = floor.load(s.template);
    if (s.step !== undefined && !template.steps.some((step) => step.id === s.step)) throw new FlowValidationError(`flow.select: template ${s.template} has no step ${s.step}`);
    // effectiveGateFor holds the template to the config's floor for each class.
    const gates = Object.fromEntries(RISKS.map((risk) => [risk, effectiveGateFor(template, risk, floor.flow)]));
    return { gates, followUps: template.followUps ?? floor.flow.followUps, noReviews: template.noReviews === true };
  };
  const own = checked(owner);
  if (!projectRule) return owner;
  const chosen = pick(projectRule), mine = checked(chosen);
  for (const risk of RISKS) {
    for (const field of GATE_FIELDS) {
      const problem = looser(risk, field, mine.gates[risk]![field], own.gates[risk]![field], 'a project rule of flow.select', `as ${owner.template} runs it for ${risk} work`);
      if (problem !== null) throw new FlowValidationError(`flow.select: the project rule picking ${chosen.template}: gates.${risk}.${field}: ${String(mine.gates[risk]![field])} ${problem}`);
    }
  }
  if (mine.noReviews && !own.noReviews) throw new FlowValidationError(`flow.select: the project rule picking ${chosen.template}: it runs no reviews, which ${owner.template} does not; a project rule may pick no looser`);
  if (mine.followUps > own.followUps) throw new FlowValidationError(`flow.select: the project rule picking ${chosen.template}: followUps ${mine.followUps} is more than ${own.followUps}, as ${owner.template} runs it; a project rule may pick no more`);
  return chosen;
}
