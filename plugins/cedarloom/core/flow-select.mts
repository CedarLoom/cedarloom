// flow.select (docs/watcher/config.md#flowselect): rules that pick the flow template a run follows, and the step it starts at, by the
// run's risk class, repository, changed paths and labels. Each layer's rules come before the ones of the layers before it, and the
// first that matches wins: a project rule, else the user's or local config's, else flow.defaultTemplate. A project rule only tightens:
// the template it picks may not run looser gates or more follow-ups than the one the owner's rules or default pick for the same run.
import { effectiveGateFor, FlowValidationError, GATE_FIELDS, looser, RISKS, STEP_ID, TEMPLATE_ID, type FlowFloor, type FlowTemplate, type Risk } from './flow.mts';
import { globMatcher } from './instruction-files.mts';
import { REPO_NAME } from './registry.mts';

export type SelectLayer = 'user' | 'local' | 'project';
export type FlowSelectRule = { when: { risk?: Risk[]; repo?: string[]; paths?: string[]; labels?: string[] }; template: string; step?: string };
export type LayeredRule = FlowSelectRule & { layer: SelectLayer };
export type SelectInput = { risk: Risk; repo: string; paths: readonly string[]; labels: readonly string[] };
export type Selected = { template: string; step?: string; layer: SelectLayer | 'default' };
// The floor a pick is held to: the config's flow.gates and followUps, and the template of an id (core/flows.mts loadFlowById).
export type SelectFloor = { flow: FlowFloor; load: (id: string) => FlowTemplate };

const MAX_RULES = 50;
const MAX_LIST = 50;
// A paths glob: from the repository root, no leading /, no \, control or format character.
const GLOB = /^(?!\/)[^\\\p{Cc}\p{Cf}\p{Zl}\p{Zp}]{1,200}$/u;
const LABEL = /^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]{1,100}$/u;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const unknownKeys = (value: Record<string, unknown>, path: string, allowed: readonly string[]) =>
  Object.keys(value).filter((k) => !allowed.includes(k)).map((k) => `${path}.${JSON.stringify(k)}: unknown key, expected one of ${allowed.join(', ')}`);

// Labels as rules compare them: NFKC, trimmed, lowercase, each once, none empty.
export const normalizeLabels = (labels: readonly string[]): string[] => [...new Set(labels.map((l) => l.normalize('NFKC').trim().toLowerCase()).filter(Boolean))];

// The conditions of when, each a list of 1 to MAX_LIST different values, and how each is checked.
const WHEN: Record<keyof FlowSelectRule['when'], { valid: (v: string) => boolean; rule: string }> = {
  risk: { valid: (v) => (RISKS as readonly string[]).includes(v), rule: `a risk class (${RISKS.join(', ')})` },
  repo: { valid: (v) => REPO_NAME.test(v), rule: 'a repository as owner/repo' },
  paths: { valid: (v) => GLOB.test(v), rule: 'a path glob from the repository root (* within a folder, ** across), without a leading /' },
  labels: { valid: (v) => LABEL.test(v) && normalizeLabels([v]).length === 1, rule: 'a label of 1 to 100 characters' },
};

// flow.select's JSON schema (config schema, core/cedarloom.schema.json), as ruleErrors checks it.
const list = (items: Record<string, unknown>, description: string) => ({ type: 'array', minItems: 1, maxItems: MAX_LIST, uniqueItems: true, items, description });
export const SELECT_SCHEMA = {
  type: 'array',
  maxItems: MAX_RULES,
  items: {
    type: 'object',
    additionalProperties: false,
    required: ['when', 'template'],
    properties: {
      when: {
        type: 'object',
        additionalProperties: false,
        properties: {
          risk: list({ enum: [...RISKS] }, 'The risk classes the rule picks for.'),
          repo: list({ type: 'string', pattern: REPO_NAME.source }, 'The repositories, as owner/repo, the rule picks for.'),
          paths: list({ type: 'string', pattern: GLOB.source }, 'Path globs from the repository root: the rule picks for a change to a path one matches.'),
          labels: list({ type: 'string', pattern: LABEL.source }, 'Labels: the rule picks for an issue or pull request with one of them, compared in lowercase.'),
        },
        description: 'What a run must match, each list by any of its values; none matches every run.',
      },
      template: { type: 'string', pattern: TEMPLATE_ID.source, description: 'The flow template the run follows.' },
      step: { type: 'string', pattern: STEP_ID.source, description: 'The step of the template the run starts at.' },
    },
  },
  description: 'Rules that pick the flow template a run follows, the first that matches winning, each layer\'s before the ones of the layers before it; a project rule may pick only a template that runs the same or tighter gates and fewer follow-ups than the owner\'s pick.',
};

function ruleErrors(rule: unknown, path: string): string[] {
  if (!isObject(rule)) return [`${path}: must be an object`];
  const found = unknownKeys(rule, path, ['when', 'template', 'step']);
  const { when, template, step } = rule;
  if (!isObject(when)) found.push(`${path}.when: must be an object`);
  else {
    found.push(...unknownKeys(when, `${path}.when`, Object.keys(WHEN)));
    for (const [key, { valid, rule: what }] of Object.entries(WHEN)) {
      const values = when[key];
      if (values === undefined) continue;
      if (!Array.isArray(values) || values.length < 1 || values.length > MAX_LIST || !values.every((v) => typeof v === 'string' && valid(v)) || new Set(values).size !== values.length) {
        found.push(`${path}.when.${key}: must be a list of 1 to ${MAX_LIST} different values, each ${what}`);
      }
    }
  }
  if (!(typeof template === 'string' && TEMPLATE_ID.test(template))) found.push(`${path}.template: must be a flow template id`);
  if (step !== undefined && !(typeof step === 'string' && STEP_ID.test(step))) found.push(`${path}.step: must be a step id`);
  return found;
}

// The rules of base with layer's flow.select (override) before them, and the errors of override at path; with an error, base alone.
export function mergeSelectRules(base: readonly LayeredRule[], override: unknown, layer: SelectLayer, path = 'flow.select'): { rules: LayeredRule[]; errors: string[] } {
  if (override === undefined) return { rules: [...base], errors: [] };
  if (!Array.isArray(override) || override.length > MAX_RULES) return { rules: [...base], errors: [`${path}: must be a list of at most ${MAX_RULES} rules`] };
  const errors = override.flatMap((rule, i) => ruleErrors(rule, `${path}[${i}]`));
  if (errors.length) return { rules: [...base], errors };
  const rules = (override as FlowSelectRule[]).map(({ when, template, step }): LayeredRule => ({
    when: { ...when, ...(when.labels ? { labels: normalizeLabels(when.labels) } : {}) },
    template,
    ...(step !== undefined ? { step } : {}),
    layer,
  }));
  return { rules: [...rules, ...base], errors: [] };
}

// Whether every condition of when holds for input, whose labels are normalized: each list matches by any of its values.
function matches(when: FlowSelectRule['when'], input: SelectInput): boolean {
  if (when.risk && !when.risk.includes(input.risk)) return false;
  if (when.repo && !when.repo.some((r) => r.toLowerCase() === input.repo.toLowerCase())) return false;
  if (when.paths) {
    const globs = when.paths.map(globMatcher);
    if (!input.paths.some((p) => globs.some((glob) => glob(p)))) return false;
  }
  return !when.labels || when.labels.some((l) => input.labels.includes(l));
}

// The template, and step, a run follows. Throws FlowValidationError when the template picked loosens the config's gates, names a step
// it lacks, or, picked by a project rule, runs looser gates for the run's risk class or more follow-ups than the owner's pick.
export function selectTemplate(rules: readonly LayeredRule[], defaultTemplate: string, input: SelectInput, floor: SelectFloor): Selected {
  const run = { ...input, labels: normalizeLabels(input.labels) };
  const pick = (r: LayeredRule): Selected => ({ template: r.template, ...(r.step !== undefined ? { step: r.step } : {}), layer: r.layer });
  const ownerRule = rules.find((r) => r.layer !== 'project' && matches(r.when, run));
  const projectRule = rules.find((r) => r.layer === 'project' && matches(r.when, run));
  const owner: Selected = ownerRule ? pick(ownerRule) : { template: defaultTemplate, layer: 'default' };
  const checked = (s: Selected) => {
    const template = floor.load(s.template);
    if (s.step !== undefined && !template.steps.some((step) => step.id === s.step)) throw new FlowValidationError(`flow.select: template ${s.template} has no step ${s.step}`);
    return { template, gate: effectiveGateFor(template, input.risk, floor.flow), followUps: template.followUps ?? floor.flow.followUps };
  };
  const own = checked(owner);
  if (!projectRule) return owner;
  const chosen = pick(projectRule), mine = checked(chosen);
  const from = `as ${owner.template} runs it for ${input.risk} work`;
  for (const field of GATE_FIELDS) {
    const problem = looser(input.risk, field, mine.gate[field], own.gate[field], 'a project rule of flow.select', from);
    if (problem !== null) throw new FlowValidationError(`flow.select: the project rule picking ${chosen.template}: gates.${input.risk}.${field}: ${String(mine.gate[field])} ${problem}`);
  }
  if (mine.followUps > own.followUps) throw new FlowValidationError(`flow.select: the project rule picking ${chosen.template}: followUps ${mine.followUps} is looser than ${own.followUps} ${from}; a project rule may only pick fewer`);
  return chosen;
}
