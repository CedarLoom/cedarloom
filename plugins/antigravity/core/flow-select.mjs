import { effectiveGateFor, FlowValidationError, GATE_FIELDS, looser, RISKS, STEP_ID, TEMPLATE_ID } from "./flow.mjs";
import { globMatcher } from "./glob.mjs";
import { REPO_NAME } from "./registry.mjs";
const MAX_RULES = 50;
const MAX_LIST = 50;
const GLOB = /^(?!\/)[^\\\p{Cc}\p{Cf}\p{Zl}\p{Zp}]{1,200}$/u;
const LABEL = /^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]{1,100}$/u;
const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const normalizeLabels = (labels) => [...new Set(labels.map((l) => l.normalize("NFKC").trim().toLowerCase()).filter(Boolean))];
const WHEN = {
  risk: { valid: (v) => RISKS.includes(v), rule: `a risk class (${RISKS.join(", ")})` },
  repo: { valid: (v) => REPO_NAME.test(v), rule: "a repository as owner/repo, or org/project/repo for Azure DevOps" },
  paths: { valid: (v) => GLOB.test(v), rule: "a path glob from the repository root (* within a folder, ** across), without a leading /" },
  labels: { valid: (v) => LABEL.test(v) && normalizeLabels([v]).length === 1, rule: "a label of 1 to 100 characters" }
};
const list = (items, description) => ({ type: "array", minItems: 1, maxItems: MAX_LIST, uniqueItems: true, items, description });
const COMMENTS = { "^//": {} };
const SELECT_SCHEMA = {
  type: "array",
  maxItems: MAX_RULES,
  items: {
    type: "object",
    additionalProperties: false,
    patternProperties: COMMENTS,
    required: ["when", "template"],
    properties: {
      when: {
        type: "object",
        additionalProperties: false,
        patternProperties: COMMENTS,
        properties: {
          risk: list({ enum: [...RISKS] }, "The risk classes the rule picks for."),
          repo: list({ type: "string", pattern: REPO_NAME.source }, "The repositories the rule picks for, as owner/repo, or org/project/repo for Azure DevOps."),
          paths: list({ type: "string", pattern: GLOB.source }, "Path globs from the repository root: the rule picks for a change to a path one matches."),
          labels: list({ type: "string", pattern: LABEL.source }, "Labels: the rule picks for an issue or pull request with one of them, compared in lowercase.")
        },
        description: "What a run must match, each list by any of its values; none matches every run."
      },
      template: { type: "string", pattern: TEMPLATE_ID.source, description: "The flow template the run follows." },
      step: { type: "string", pattern: STEP_ID.source, description: "The step of the template the run starts at; not in the project config." }
    }
  },
  description: "Rules that pick the flow template a run follows, the first that matches winning, each layer's before the ones of the layers before it, and a shipped rule last that picks builtin/build for critical work; a project rule may pick only a template that runs the same or tighter gates and no more follow-ups than the owner's pick, and names no step."
};
function ruleErrors(rule, path, layer, keys) {
  if (!isObject(rule)) return [`${path}: must be an object`];
  const found = keys(rule, path, ["when", "template", "step"]);
  const { when, template, step } = rule;
  if (!isObject(when)) found.push(`${path}.when: must be an object`);
  else {
    found.push(...keys(when, `${path}.when`, Object.keys(WHEN)));
    for (const [key, { valid, rule: what }] of Object.entries(WHEN)) {
      const values = when[key];
      if (values === void 0) continue;
      if (!Array.isArray(values) || values.length < 1 || values.length > MAX_LIST || !values.every((v) => typeof v === "string" && valid(v)) || new Set(values).size !== values.length) {
        found.push(`${path}.when.${key}: must be a list of 1 to ${MAX_LIST} different values, each ${what}`);
      }
    }
  }
  if (!(typeof template === "string" && TEMPLATE_ID.test(template))) found.push(`${path}.template: must be a flow template id`);
  if (step !== void 0 && layer === "project") found.push(`${path}.step: only the user's or local config picks the step a run starts at`);
  else if (step !== void 0 && !(typeof step === "string" && STEP_ID.test(step))) found.push(`${path}.step: must be a step id`);
  return found;
}
function mergeSelectRules(base, override, layer, keys, path = "flow.select") {
  if (override === void 0) return { rules: [...base], errors: [] };
  if (!Array.isArray(override) || override.length > MAX_RULES) return { rules: [...base], errors: [`${path}: must be a list of at most ${MAX_RULES} rules`] };
  const errors = override.flatMap((rule, i) => ruleErrors(rule, `${path}[${i}]`, layer, keys));
  if (errors.length) return { rules: [...base], errors };
  const known = (o, allowed) => Object.keys(o).every((k) => k.startsWith("//") || allowed.includes(k));
  const kept = override.filter((r) => known(r, ["when", "template", "step"]) && known(r.when, Object.keys(WHEN)));
  const rules = kept.map(({ when, template, step }) => ({
    // The conditions alone: a comment key stays out.
    when: Object.fromEntries(Object.keys(WHEN).filter((k) => when[k] !== void 0).map((k) => [k, k === "labels" ? normalizeLabels(when.labels ?? []) : when[k]])),
    template,
    ...step !== void 0 ? { step } : {},
    layer
  }));
  return { rules: [...rules, ...base], errors: [] };
}
function matches(when, input) {
  if (when.risk && !when.risk.includes(input.risk)) return false;
  if (when.repo && !when.repo.some((r) => r.toLowerCase() === input.repo.toLowerCase())) return false;
  if (when.paths) {
    const globs = when.paths.map(globMatcher);
    if (!input.paths.some((p) => globs.some((glob) => glob(p)))) return false;
  }
  return !when.labels || when.labels.some((l) => input.labels.includes(l));
}
function selectTemplate(rules, defaultFlow, input, floor) {
  const run = { ...input, labels: normalizeLabels(input.labels) };
  const pick = (r) => ({ template: r.template, ...r.step !== void 0 ? { step: r.step } : {}, layer: r.layer });
  const ownerRule = rules.find((r) => r.layer !== "project" && matches(r.when, run));
  const projectRule = rules.find((r) => r.layer === "project" && matches(r.when, run));
  const owner = ownerRule ? pick(ownerRule) : { template: defaultFlow, layer: "default" };
  const checked = (s) => {
    const template = floor.load(s.template);
    if (s.step !== void 0 && !template.steps.some((step) => step.id === s.step)) throw new FlowValidationError(`flow.select: template ${s.template} has no step ${s.step}`);
    const gates = Object.fromEntries(RISKS.map((risk) => [risk, effectiveGateFor(template, risk, floor.flow)]));
    return { gates, followUps: template.followUps ?? floor.flow.followUps, watcherReviews: template.watcherReviews === true };
  };
  const own = checked(owner);
  if (!projectRule) return owner;
  const chosen = pick(projectRule), mine = checked(chosen);
  for (const risk of RISKS) {
    for (const field of GATE_FIELDS) {
      const problem = looser(risk, field, mine.gates[risk][field], own.gates[risk][field], "a project rule of flow.select", `as ${owner.template} runs it for ${risk} work`);
      if (problem !== null) throw new FlowValidationError(`flow.select: the project rule picking ${chosen.template}: gates.${risk}.${field}: ${String(mine.gates[risk][field])} ${problem}`);
    }
  }
  if (mine.watcherReviews && !own.watcherReviews) throw new FlowValidationError(`flow.select: the project rule picking ${chosen.template}: it leaves its reviews to the watcher, as ${owner.template} does not; a project rule may pick no looser`);
  if (mine.followUps > own.followUps) throw new FlowValidationError(`flow.select: the project rule picking ${chosen.template}: followUps ${mine.followUps} is more than ${own.followUps}, as ${owner.template} runs it; a project rule may pick no more`);
  return chosen;
}
export {
  SELECT_SCHEMA,
  mergeSelectRules,
  normalizeLabels,
  selectTemplate
};
