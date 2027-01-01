// Guard-related settings: the features and the mode a hook reads first (features, mode), the workflows a session may dispatch
// (dispatchWorkflows), the label names (labels), what is set of each guard rule (guard.rules), the MCP tools the guard is told of (guard.tools), and which labels and settings are the owner's.
import { exampleErrors } from '@cedarloom/guard/own-rules';
import { fold } from '@cedarloom/shared/fold';
import { type Risk, RISKS } from '@cedarloom/shared/ranks';
import { readJson, userFile } from './files.mts';
import { labelRisk } from './flow.mts';
import { type GuardRules, type GuardTool, isOwn, type OwnRule, type OwnText, RULE_ACTIONS, type RuleAction, type RuleId, RULES, shippedAnswer, type ToolInputs } from './guard-rules.mts';
import { MACHINE_LIMITS, REPO_KEYS } from './setting-keys.mts';
import { addedUp, bool, type Effect, entries, type Env, fields, inCode, keyed, lastOf, type Layer, type Layers, named, ownRule, pattern, Refused, ruled, type Schema, shown, unknownKeys } from './values.mts';
import { isObject } from '@cedarloom/shared/is-object';

// The label of each role by default (docs/watcher/config.md#labels): ready marks an issue a build worker may start, session an item a
// worker holds, needsHuman one that waits for the owner, decision an issue whose question waits for the owner's answer, triage one
// filed through the issue template, shape one a shape run may plan and refine, refine one whose text a refine step may rewrite, plan one CedarLoom may plan but not start, planAccepted the owner's acceptance of a plan, deferred
// one the owner parked, followUp one found during other work, removalOk the owner's consent to a removal, fromBacklog, fromMaintain
// and fromImprove a plan's source, uncapped the lift of a task's usage caps, and hooksOk the owner's word that workers may start with the hook files a branch changed. model, effort and vendor are prefixes: a label <prefix>:<value>
// overrides a task's models (model-override.mts).
export const LABELS = {
  ready: 'cl:ready-for-agent',
  session: 'cl:session',
  needsHuman: 'cl:needs-human',
  decision: 'cl:needs-decision',
  triage: 'cl:needs-triage',
  shape: 'cl:shape',
  refine: 'cl:refine',
  plan: 'cl:plan',
  planAccepted: 'cl:plan-accepted',
  deferred: 'cl:deferred',
  followUp: 'cl:follow-up',
  removalOk: 'cl:removal-ok',
  fromBacklog: 'cl:from-backlog',
  fromMaintain: 'cl:from-maintain',
  fromImprove: 'cl:from-improve',
  uncapped: 'cl:uncapped',
  hooksOk: 'cl:hooks-ok',
  model: 'cl:model',
  effort: 'cl:effort',
  vendor: 'cl:vendor',
  risk: 'cl:risk',
} as const;
// The vendor role's name while another role's explicit name takes its default: an explicit setting wins over a default.
const VENDOR_YIELDS = 'cl:vendor-pick';
export type LabelRole = keyof typeof LABELS;
export type Labels = Record<LabelRole, string>;
export const LABEL_ROLES = Object.keys(LABELS) as LabelRole[];
// The features each hook (scores: the usage scan and the task score; judge: the rubric scorers of score.mts; bench: bench.mts;
// kaizen: the kaizen skill's improvement step) checks first, with their defaults and whether they call a model, as config show's
// featureDetails gives them; the schema's features are the ones that call none (.github/scripts/skills-doc.mjs checks it). A project
// config may turn a feature on, never off: a cloned repository must not weaken a check or what the owner set on this machine. A feature
// that calls a model spends this machine's usage: only the user or local config sets it; one with userOnly, what it does on this
// machine, only the user config. cswap and ponytail switch the extensions that ship with CedarLoom (packages/extensions/src/built-in.mts).
export const FEATURES = {
  rules: { default: true, model: false },
  guard: { default: true, model: false },
  away: { default: true, model: false },
  scores: { default: true, model: false },
  judge: { default: false, model: true },
  bench: { default: false, model: true },
  kaizen: { default: false, model: true, userOnly: 'files issues' },
  cswap: { default: false, model: false, userOnly: 'runs an extension' },
  ponytail: { default: false, model: false, userOnly: 'runs an extension' },
};
// How a session starts: here (the user answers its questions) or away.
const MODES = ['here', 'away'];
// A workflow file name as gh workflow run takes it: no folder, no leading - or ., no character a shell expands.
const WORKFLOW_FILE = /^[A-Za-z0-9_][A-Za-z0-9._-]*\.ya?ml$/;
// A GitHub label name: at most 50 characters, no comma (gh's --label splits on it), no space at either end, no leading - (gh would
// read an option), no control or format character.
const LABEL = /^(?![\s-])(?!.*\s$)[^,\p{Cc}\p{Cf}\p{Zl}\p{Zp}]{1,50}$/u;
const LABEL_RULE = 'must be a label name of 1 to 50 characters, without a comma, a control character, a leading - or a space at either end';
// The owner's own reason of a guard rule, a line an agent reads.
const REASON = /^(?=.*\S)[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]{1,500}$/u;
const REASON_RULE = 'must be one line of 1 to 500 characters';
const DESCRIPTION = /^(?=.*\S)[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]{1,200}$/u;
// An own rule: its id, how many a section holds, and what an entry of its match names. A command's words are globs without an option; a path's segments
// too, without . and .., and it leads from the root, the home folder or the repository.
const OWN_ID = /^custom-[a-z0-9-]{1,57}$/;
const OWN_MATCH = ['command', 'option', 'path'];
const OWN_RULES = 200, OWN_ENTRIES = 50, OWN_EXAMPLES = 20;
const OWN_COMMAND = /^(?=.{1,200}$)(?![-!])[^\s\\/$`'"{}[\]()=\p{Cc}\p{Cf}]+(?: (?!-)[^\s\\$`'"{}[\]()\p{Cc}\p{Cf}]+)*$/u;
const OWN_OPTION = /^(?=.{1,200}$)--?[^\s=\p{Cc}\p{Cf}-][^\s=\p{Cc}\p{Cf}]*(?:=[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]*)?$/u;
const OWN_PATH = /^(?=.{1,200}$)(?:~?\/)?(?![/~!])(?!(?:.*\/)?\.{1,2}(?:\/|$))(?!.*\/(?:\/|$))[^\\{}\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+$/u;
const EXAMPLE = /^(?=[^]*\S)[^\0]{1,1000}$/;
// A tool of guard.tools, its server before a / where the entry is for that one alone, and an input of it, a . before a field inside it.
const TOOL_NAME = /^[\w.-]{1,128}(?:\/[\w.-]{1,128})?$/;
const TOOL_INPUT = /^(?=.{1,200}$)[\w$-]+(?:\.[\w$-]+)*$/;
const TOOLS = 200, TOOL_INPUTS = 20;
// The roles of labels that share a name, case aside, in pairs.
// A name that is no string is the label rule's to refuse.
const sharedLabels = (labels: Partial<Record<LabelRole, unknown>>) => LABEL_ROLES.flatMap((a, i) => LABEL_ROLES.slice(i + 1).flatMap((b) => {
  const [x, y] = [labels[a], labels[b]];
  return typeof x === 'string' && typeof y === 'string' && x.toLowerCase() === y.toLowerCase() ? [`${a} and ${b}`] : [];
}));
export type Features = Record<keyof typeof FEATURES, boolean>;
export const featureDefaults = () => Object.fromEntries(Object.entries(FEATURES).map(([key, f]) => [key, f.default])) as Features;
export type GuardSettings = {
  features: Features;
  mode: string;
  dispatchWorkflows: string[];
  // The name of each label role (LABELS), each from the last layer that sets it.
  labels: Labels;
  // own: the rules the config adds (guard.rules.custom-<name>); tools: its MCP tools; each in the order of their layers.
  guard: { rules: GuardRules; own: OwnRule[]; tools: GuardTool[] };
};
export const FEATURE_SOURCES = Object.keys(FEATURES).map((k) => `features.${k}`);
export const LABEL_SOURCES = LABEL_ROLES.map((r) => `labels.${r}`);
export const GUARD_EFFECTS: Record<string, Effect[]> = { 'features.guard': ['security'], 'features.rules': ['security'], 'features.kaizen': ['security'], labels: ['security'], dispatchWorkflows: ['security'], guard: ['security'] };

// What a feature only the user config sets does on this machine, else undefined.
const userOnly = (key: string) => (FEATURES as Record<string, { userOnly?: string }>)[key]?.userOnly;

// The errors of features.
export function featureErrors(section: Record<string, unknown>, prefix: string, layer: Layer, ignored?: string[]): string[] {
  const found: string[] = [];
  const features = section['features'];
  if (features !== undefined) {
    const bad = unknownKeys(features, `${prefix}features`, Object.keys(FEATURES), ignored);
    if (bad.length || !isObject(features)) found.push(...bad);
    else for (const [key, on] of entries(features).filter(([k]) => Object.hasOwn(FEATURES, k))) {
      if (typeof on !== 'boolean') found.push(`${prefix}features.${key}: must be true or false`);
      else if (layer !== 'user' && userOnly(key)) found.push(`${prefix}features.${key}: only the user config may set it, as it ${userOnly(key)} on this machine`);
      else if (layer === 'project' && FEATURES[key as keyof Features].model) found.push(`features.${key}: a project config may not set it, as it spends this machine's usage; set it in the user or local config`);
      else if (layer === 'project' && !on) found.push(`features.${key}: a project config may only turn a feature on; turn it off in the user or local config`);
    }
  }
  return found;
}
// What the form cannot state: two roles with one name.
export const labelErrors = (labels: unknown, prefix: string): string[] => (isObject(labels) ? sharedLabels(labels).map((pair) => `${prefix}labels: ${pair} share a name: each role needs its own`) : []);

// The edits that make b of a: a character added, taken away or changed.
function editsTo(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 0; i < a.length; i += 1) {
    const next = [i + 1];
    for (let j = 0; j < b.length; j += 1) next.push(Math.min(next[j]! + 1, row[j + 1]! + 1, row[j]! + (a[i] === b[j] ? 0 : 1)));
    row = next;
  }
  return row[b.length]!;
}
// The ids of the own rules a guard section gives whole, which a section after it may make stricter by enabled and action alone.
export const ownIds = (guard: unknown): string[] => (isObject(guard) && isObject(guard['rules']) ? entries(guard['rules']).flatMap(([id, entry]) => (isOwn(id) && givesRule(entry) ? [id] : [])) : []);
const givesRule = (entry: unknown) => isObject(entry) && entries(entry).some(([key]) => key !== 'enabled' && key !== 'action');
// The errors of an own rule at at that its form cannot state: its id, and a field it lacks. before: the own rules of the sections before.
function ownErrors(id: string, entry: Record<string, unknown>, at: string, layer: Layer, before: string[]): string[] {
  if (!OWN_ID.test(id)) return [`${at}: the id of an own rule is custom- with 1 to 57 lowercase letters, digits or hyphens`];
  const { enabled, match } = entry;
  const lacks = before.includes(id) && !givesRule(entry) ? [] : ['description', 'match', 'reason', 'examples'].filter((key) => entry[key] === undefined);
  return [
    ...(layer !== 'user' && enabled === false ? [`${at}.enabled: only the user config's top level switches a guard rule off; here it may only be true`] : []),
    ...lacks.map((key) => `${at}.${key}: an own guard rule needs one`),
    // A key left out of an entry would make the rule wider than its text says, in a project config too.
    ...(Array.isArray(match) ? match.flatMap((one, i) => (!isObject(one) ? [] : [
      ...(!OWN_MATCH.some((key) => one[key] !== undefined) ? [`${at}.match[${i}]: must name a command, an option or a path`] : []),
      ...(layer === 'project' ? unknownKeys(one, `${at}.match[${i}]`, OWN_MATCH) : []),
    ])) : []),
  ];
}
// What the form of guard cannot state: an entry names a rule a setting may change, or is an own rule; only the user config's top level switches one off or lets its
// calls pass, as a layer after it may only make the guard stricter; and a project config, the repository's text, words no refusal but its own rules'. A rule the
// project config names and this version does not know goes to ignored (unknownKeys). before: ownErrors.
export function guardRuleErrors(guard: unknown, prefix: string, layer: Layer, ignored?: string[], before: string[] = []): string[] {
  const rules = isObject(guard) ? guard['rules'] : undefined;
  if (!isObject(rules)) return [];
  const own = entries(rules).filter(([id]) => isOwn(id)).length;
  return [...(own > OWN_RULES ? [`${prefix}guard.rules: a section holds at most ${OWN_RULES} own rules, this one has ${own}`] : []), ...entries(rules).flatMap(([id, entry]) => {
    const at = `${prefix}guard.rules.${shown(id)}`;
    if (isOwn(id)) return isObject(entry) ? ownErrors(id, entry, at, layer, before) : [];
    if (!Object.hasOwn(RULES, id)) {
      if (ignored) { ignored.push(at); return []; }
      const closest = Object.keys(RULES).map((known) => ({ known, edits: editsTo(id, known) })).sort((a, b) => a.edits - b.edits).slice(0, 3);
      return [`${at}: no guard rule has this id, the closest are ${closest.map(({ known }) => known).join(', ')}; cedarloom guard list prints them all, and the id of an own rule starts with custom-`];
    }
    const { locked, action: row } = RULES[id as RuleId];
    if (locked) return [`${at}: this guard rule guards the guard itself, so no setting changes it`];
    if (!isObject(entry)) return [];
    const { enabled, action, reason } = entry;
    return [
      ...(layer !== 'user' && enabled === false ? [`${at}.enabled: only the user config's top level switches a guard rule off; here it may only be true`] : []),
      ...(row && action !== undefined ? [`${at}.action: autonomy.actions.${row} decides what this guard rule does, set it there`] : []),
      ...(layer !== 'user' && !row && action === 'allow' ? [`${at}.action: only the user config's top level lets the calls of a guard rule pass; here it may be refuse or ask`] : []),
      ...(layer === 'project' && reason !== undefined ? [`${at}.reason: only the user config words the refusal of a guard rule`] : []),
    ];
  })];
}
// What the form of guard.tools cannot state: an entry says what its tool does, and only the user config's top level says that one changes nothing, as a
// layer after it may only make the guard stricter.
export function guardToolErrors(guard: unknown, prefix: string, layer: Layer): string[] {
  const tools = isObject(guard) ? guard['tools'] : undefined;
  if (!isObject(tools)) return [];
  const count = entries(tools).length;
  return [...(count > TOOLS ? [`${prefix}guard.tools: a section holds at most ${TOOLS} tools, this one has ${count}`] : []), ...entries(tools).flatMap(([name, entry]) => {
    if (!isObject(entry)) return [];
    const at = `${prefix}guard.tools[${JSON.stringify(shown(name))}]`, judged = entry['command'] !== undefined || entry['path'] !== undefined;
    return [
      ...(!judged && entry['reads'] !== true ? [`${at}: must name the inputs of a command or of a path, or say reads: true`] : []),
      ...(judged && entry['reads'] === true ? [`${at}.reads: a tool with a command or a path input does more than read`] : []),
      ...(entry['folder'] !== undefined && entry['command'] === undefined ? [`${at}.folder: is the folder of a command, so it needs a command input`] : []),
      ...(layer !== 'user' && entry['reads'] === true ? [`${at}.reads: only the user config's top level says that a tool only reads`] : []),
    ];
  })];
}
// The examples the own rules of a config file without another error get wrong. sections: each section that may hold rules with its key, a . behind it.
export const ownExampleErrors = (sections: [at: string, section: unknown][]): string[] => exampleErrors(sections.flatMap(([at, section]) => {
  const guard = isObject(section) ? section['guard'] : undefined;
  return isObject(guard) && isObject(guard['rules']) ? entries(guard['rules']).flatMap(([id, entry]): [string, OwnText][] => (isOwn(id) && givesRule(entry) ? [[`${at}guard.rules.${id}`, entry as OwnText]] : [])) : [];
}));

// The section without the entries of rules this version does not know, whose form a newer version may have changed.
export const knownRules = (guard: unknown): unknown => (isObject(guard) && isObject(guard['rules']) ? { ...guard, rules: Object.fromEntries(Object.entries(guard['rules']).filter(([id]) => Object.hasOwn(RULES, id) || isOwn(id))) } : guard);

/** What layers, in their order, set of the rules built in; the locked settings come alone. */
export function rulesOf(layers: { layer: Layer | 'lock'; settings: { guard?: unknown } }[]): GuardRules {
  const rules: GuardRules = {};
  // The top of its layers, whose word may loosen a rule: the user config's top level, or the locked settings alone.
  const top = layers.some(({ layer }) => layer === 'lock') ? 'lock' : 'user';
  for (const { layer, settings } of layers) {
    const { rules: set = {} } = (knownRules(settings.guard) ?? {}) as { rules?: Record<string, { enabled?: boolean; action?: RuleAction; reason?: string }> };
    for (const [id, { enabled, action, reason }] of Object.entries(set)) {
      if (isOwn(id)) continue;
      const rule = rules[id as RuleId] ?? { layers: {} }, { layers: by } = rule;
      if (enabled !== undefined) { rule.enabled = enabled; by.enabled = layer; }
      // After the top an action only tightens: one looser than what holds changes nothing, and any is stricter than off.
      const off = layer !== top && rule.enabled === false;
      if (action !== undefined && (layer === top || off || RULE_ACTIONS.indexOf(action) <= RULE_ACTIONS.indexOf(rule.action ?? shippedAnswer(id as RuleId)))) {
        rule.action = action;
        by.action = layer;
        if (off) { delete rule.enabled; delete by.enabled; }
      }
      if (reason !== undefined) { rule.reason = reason; by.reason = layer; }
      if (Object.keys(by).length) rules[id as RuleId] = rule;
    }
  }
  return rules;
}

// The own rules of layers in their order. A section that gives a rule whole adds it, beside one of the same id before it; one with enabled or action alone
// makes the rules of that id before it stricter, and loosens none.
export function ownRules(layers: { layer: Layer | 'lock'; settings: { guard?: unknown } }[]): OwnRule[] {
  const own: OwnRule[] = [];
  for (const { layer, settings } of layers) {
    const { rules = {} } = (settings.guard ?? {}) as { rules?: Record<string, Partial<OwnRule>> };
    for (const [id, entry] of entries(rules) as [string, Partial<OwnRule>][]) {
      if (!isOwn(id)) continue;
      const { enabled, action, description, reason, match, examples } = entry;
      if (description !== undefined && reason !== undefined && match && examples) { own.push({ id, enabled: enabled ?? true, action: action ?? 'refuse', origin: layer, layer, description, reason, match, examples }); continue; }
      for (const rule of own.filter((one) => one.id === id)) {
        // Any action is stricter than off, as for a built-in rule.
        if (action !== undefined && (!rule.enabled || (action === 'refuse' && rule.action === 'ask'))) Object.assign(rule, { enabled: true, action, layer });
        else if (enabled && !rule.enabled) Object.assign(rule, { enabled, layer });
      }
    }
  }
  return own;
}
// The MCP tools of layers in their order. Entries add up, also two of one tool; that a tool only reads counts from the top of the layers alone, as in rulesOf.
export function guardTools(layers: { layer: Layer | 'lock'; settings: { guard?: unknown } }[]): GuardTool[] {
  const top = layers.some(({ layer }) => layer === 'lock') ? 'lock' : 'user';
  return layers.flatMap(({ layer, settings }) => {
    const { tools = {} } = (settings.guard ?? {}) as { tools?: Record<string, ToolInputs> };
    return (entries(tools) as [string, ToolInputs][]).flatMap(([tool, { command, folder, path, reads }]): GuardTool[] =>
      (command || path || (reads && layer === top) ? [{ tool, ...(command && { command }), ...(folder && { folder }), ...(path && { path }), ...(reads && { reads }), layer }] : []));
  });
}
// lock: the locked settings of the guard, which alone say what holds of its built-in rules on a machine that has them. The own rules and tools of every layer hold there too.
export function resolveGuard({ found, owners }: Layers, lock?: { guard?: unknown }): GuardSettings {
  const labels = Object.fromEntries(LABEL_ROLES.map((r) => [r, lastOf<string>(owners, ['labels', r], LABELS[r])])) as Labels;
  // A role holds a name when it is the name, or model or effort holds a prefix of it: the vendor's longer prefix would else take the labels that role's prefix took before.
  const named = (name: string, prefixed = true) => LABEL_ROLES.some((r) => r !== 'vendor' && typeof labels[r] === 'string' && (labels[r].toLowerCase() === name || (prefixed && ['model', 'effort'].includes(r) && name.startsWith(`${labels[r].toLowerCase()}:`))));
  if (named(LABELS.vendor) && !named(VENDOR_YIELDS, false) && lastOf<string | undefined>(owners, ['labels', 'vendor'], undefined) === undefined) labels.vendor = VENDOR_YIELDS;
  const shared = sharedLabels(labels);
  if (shared.length) throw new Refused(shared.map((pair) => `labels: ${pair} share a name over the layers: each role needs its own`).join('\n'), 'user');
  const features = featureDefaults();
  for (const key of Object.keys(FEATURES) as (keyof Features)[]) {
    const on = found.findLast(({ settings }) => typeof (settings['features'] as Partial<Features> | undefined)?.[key] === 'boolean')?.settings['features'] as Features | undefined;
    if (on) features[key] = on[key];
  }
  const locked = lock && [{ layer: 'lock' as const, settings: lock }];
  return { features, mode: lastOf(found, ['mode'], 'here'), dispatchWorkflows: addedUp(found, ['dispatchWorkflows']), labels, guard: { rules: rulesOf(locked ?? found), own: ownRules([...locked ?? [], ...found]), tools: guardTools([...locked ?? [], ...found]) } };
}

const FEATURE_TITLES: Record<keyof Features, string> = {
  rules: 'Working rules in sessions', guard: 'Command guard', away: 'Away mode', scores: 'Score each task', judge: 'Grade finished jobs',
  bench: 'Model benchmarks', kaizen: 'Kaizen improvements', cswap: 'Switch Claude accounts', ponytail: 'Ponytail (less code)',
};
const LABEL_TITLES: Record<LabelRole, string> = {
  ready: 'Ready for an agent', session: 'A worker is on it', needsHuman: 'Waiting for you', decision: 'Question for you', triage: 'Needs sorting',
  shape: 'Needs shaping', refine: 'Text may be rewritten', plan: 'Plan without starting', planAccepted: 'Plan you accepted', deferred: 'Parked for later',
  followUp: 'Found during other work', removalOk: 'Removal allowed', fromBacklog: 'Planned from backlog', fromMaintain: 'Planned from maintenance',
  fromImprove: 'Planned from Kaizen', uncapped: 'No usage caps', hooksOk: 'Changed hooks may run', model: 'Model override prefix', effort: 'Effort override prefix',
  vendor: 'Vendor override prefix', risk: 'Risk level prefix',
};
const word = (re: RegExp, rule: string, description: string) => ruled(rule, pattern(re, description));
const examplesOf = (title: string, description: string) => named(title, ownRule(`must be a list of 1 to ${OWN_EXAMPLES} examples`, {
  type: 'array', minItems: 1, maxItems: OWN_EXAMPLES, items: ruled('must be a command of 1 to 1000 characters, or {"path": "<file>"} for a write of a file', { anyOf: [pattern(EXAMPLE, 'A shell command.'), { ...fields({ path: named('File', pattern(EXAMPLE, 'The file a session writes.')) }, 'A write of a file.'), required: ['path'] }] }), description,
}));
const OWN_RULE_FORM = fields({
  enabled: named('Rule is on', { ...bool('A rule that is off refuses nothing. Only the top level of the user config switches it off.', true), 'x-on-only': true }),
  description: named('What it is about', word(DESCRIPTION, 'must be one line of 1 to 200 characters', 'What the rule is about, as a refusal names it: "a shell on the production database".')),
  match: named('What it matches', ownRule(`must be a list of 1 to ${OWN_ENTRIES} entries`, { type: 'array', minItems: 1, maxItems: OWN_ENTRIES, items: fields({
    command: named('Command', word(OWN_COMMAND, 'must be a program without its folder and its first words, one blank between two, without an option, at most 200 characters', 'The program and its first words, one glob for each: "terraform destroy". Further words may follow.')),
    option: named('Option', word(OWN_OPTION, 'must be one option, with = and a glob for its value where it has one, at most 200 characters', 'One option, with a glob for its value: "--force", "--host=*.prod.example.com".')),
    path: named('File', word(OWN_PATH, 'must be a path or a glob from the repository root, / or ~/, without a . or .. folder or a / at its end, at most 200 characters', 'A file a tool or a command writes, as a glob: "infra/**", "~/.aws/*", "/etc/hosts". Without a leading / or ~/ it starts at the repository root.')),
  }, 'A call matches where it fits every field the entry names.'), description: 'What the rule matches: a call that fits one of the entries.' })),
  action: named('What the rule does', { enum: ['refuse', 'ask'], default: 'refuse', description: 'refuse: the call does not run. ask: Claude Code asks you in its permission prompt; a session that cannot ask you, and every other agent, refuses the call.' }),
  reason: named('Your reason', word(REASON, REASON_RULE, 'What the agent reads on a refusal: what to do instead.')),
  examples: named('Examples', { ...fields({
    refused: examplesOf('Calls it refuses', 'Calls the rule matches: a shell command, or {"path": "<file>"} for a write of a file.'),
    passes: examplesOf('Calls it lets pass', 'Calls close to these that the rule does not match.'),
  }, 'Calls the rule is tried on when the config is read. A config whose rule gets one wrong is refused.'), required: ['refused', 'passes'] }),
}, 'A rule of your own, by an id that starts with custom-.');
const inputsOf = (title: string, description: string) => named(title, ruled(`must be a list of 1 to ${TOOL_INPUTS} input names, as path or files.path`, { type: 'array', minItems: 1, maxItems: TOOL_INPUTS, items: pattern(TOOL_INPUT, 'The name of an input, a . before a field inside it: "files.path".'), description }));
const TOOL_FORM = fields({
  command: inputsOf('Command inputs', 'The inputs that hold a shell command, judged as one of the shell tool. Several make up one command line, in their order.'),
  folder: inputsOf('Folder inputs', 'The inputs that hold the folder the command runs in. The first absolute one counts.'),
  path: inputsOf('File inputs', 'The inputs that hold a file or folder the tool writes, moves or removes, judged as a write of the file tool.'),
  reads: named('It only reads', bool('On: the tool changes nothing, so its calls pass. Only the top level of the user config sets it.')),
}, 'An MCP tool: the inputs the guard judges, or that it only reads.');
const BUILT_IN = /^(?!\/\/|custom-)/;
// The entries of the built-in rules, and of the own ones beside them.
function ruleMap(builtIn: Schema, description: string): Schema {
  const map = keyed(BUILT_IN, builtIn, description);
  return { ...map, patternProperties: { ...(map['patternProperties'] as object), '^custom-': OWN_RULE_FORM } };
}
export const guardForms = (d: GuardSettings): Record<string, Schema> => ({
  features: named('Hooks and features', inCode('the layer that sets a feature decides', fields(Object.fromEntries(Object.entries(FEATURES).map(([name, f]) => [name, named(FEATURE_TITLES[name as keyof Features], {
    ...bool(`The ${name} feature.`, f.default),
    'x-scopes': ['user', ...('userOnly' in f ? [] : ['owner', 'local', ...(f.model ? [] : ['project'])])],
    ...(f.model || 'userOnly' in f ? {} : { 'x-on-only': true }),
    ...(GUARD_EFFECTS[`features.${name}`] ? { 'x-effect': GUARD_EFFECTS[`features.${name}`] } : {}),
  })])), 'The hooks and features, each on or off.'))),
  mode: named('How sessions start', { enum: [...MODES], default: d.mode, description: 'How a session starts: here (you answer its questions) or away.' }),
  labels: named('Issue label names', fields(Object.fromEntries(LABEL_ROLES.map((r) => [r, named(LABEL_TITLES[r], ruled(LABEL_RULE, { ...pattern(LABEL, `The name of the ${r} label.`), default: d.labels[r] }))])), 'The name of each label role, each unique, case aside; the user and local configs set them.')),
  guard: named('Guard rules', fields({
    rules: named('Guard rules by id', ruleMap(fields({
      enabled: named('Rule is on', { ...bool('Off: the guard no longer refuses what this rule matches. Only the top level of the user config switches it off.', true), 'x-on-only': true }),
      action: named('What the rule does', { enum: [...RULE_ACTIONS], default: 'refuse', description: 'What the guard does with a call this rule matches. refuse: the call does not run. ask: Claude Code asks you in its permission prompt; a session that cannot ask you, and every other agent, refuses the call. allow: the call runs, and the action log names the rule. Only the top level of the user config sets allow. After it, a stricter action counts and a looser one changes nothing. A rule that a row of autonomy.actions decides takes no action here.' }),
      reason: named('Your reason', ruled(REASON_RULE, pattern(REASON, 'What a refusal by this rule tells the agent as your reason, in place of the reason of the rule. Only the user config sets it.'))),
    }, 'A guard rule by its id, as cedarloom guard list prints it.'), 'What you change of the built-in guard rules, by id, and the rules you add, as custom-<name>. A locked rule takes no entry.')),
    tools: named('MCP tools by name', keyed(TOOL_NAME, TOOL_FORM, 'The MCP tools you tell the guard of, by the name of the tool or <server>/<tool>. Entries add up over the layers and with the built-in table, so none takes an input out of the guard\'s sight.')),
  }, 'What the guard refuses or asks about; features.guard switches the whole guard.')),
  dispatchWorkflows: named('Workflows sessions may start', ruled('must be a list of workflow file names as snapshots.yml, without a folder', { type: 'array', items: pattern(WORKFLOW_FILE, 'A workflow file name, as snapshots.yml.'), default: d.dispatchWorkflows, description: 'The workflows the guard lets a session dispatch; they add up over the layers.' })),
});

// The owner's labels by role, folded (packages/shared/src/fold.mts): each name the defaults, the user config or any of its owners and repos sections give the
// role, so a session cannot add one in any repository whatever folder it runs in.
// model, effort and vendor hold prefixes: any label <prefix>:<value> is the owner's (overrideLabel). risk holds prefixes too: a label
// <prefix>:<class> sets a task's risk class (riskLabel), the highest one counting, so a session may add one (sessionRisks) and remove none.
// ready holds the ready label, which a session adds only where autonomy.actions.ready passes it (not an owner's label).
export type OwnerLabels = Record<'removalOk' | 'planAccepted' | 'uncapped' | 'hooksOk' | 'ready' | 'model' | 'effort' | 'vendor' | 'risk', string[]>;
export const overrideLabel = (o: Pick<OwnerLabels, 'model' | 'effort' | 'vendor'>, name: string) => [...o.model, ...o.effort, ...o.vendor].some((prefix) => fold(name).startsWith(`${prefix}:`));
export const riskLabel = (o: OwnerLabels, name: string) => o.risk.some((prefix) => fold(name).startsWith(`${prefix}:`));
// The risk labels a session may add: of a prefix whose labels hold a double colon critical alone, as GitLab keeps one label of a scope (scope::value) and drops the other.
export const sessionRisks = (o: OwnerLabels) => o.risk.flatMap((prefix) => (`${prefix}:`.includes('::') ? ['critical'] : RISKS).map((risk) => `${prefix}:${risk}`));
// The class the guard judges a ready label at: the highest of the risk labels the issue has and those the command adds, critical where the issue
// has none or the owner's labels are unread.
export const readyClass = (o: OwnerLabels | null, labels: string[], added: string[]): Risk =>
  (o && labelRisk(labels, o.risk) && labelRisk([...labels, ...added], o.risk)) ?? 'critical';
// Whether a session may not add a label, its name folded.
export const ownerOnlyLabel = (o: OwnerLabels, name: string) =>
  [...o.removalOk, ...o.planAccepted, ...o.uncapped, ...o.hooksOk].includes(name) || overrideLabel(o, name) || (riskLabel(o, name) && !sessionRisks(o).includes(name));
export function ownersOf(env: Env): OwnerLabels {
  type Sections = Record<string, { labels?: Partial<Labels> } | undefined>;
  const doc = (readJson(userFile(env)) ?? {}) as { labels?: Partial<Labels>; owners?: Sections; repos?: Sections };
  const sections = [doc.labels, ...[...Object.values(doc.owners ?? {}), ...Object.values(doc.repos ?? {})].map((entry) => entry?.labels)];
  const names = (role: keyof OwnerLabels) => [...new Set([LABELS[role], ...sections.map((l) => l?.[role])].filter((n) => typeof n === 'string').map(fold))];
  // The hook reads the user file only, so it guards the yielded vendor name too, whichever layer makes the vendor role yield.
  return { removalOk: names('removalOk'), planAccepted: names('planAccepted'), uncapped: names('uncapped'), hooksOk: names('hooksOk'), ready: names('ready'), model: names('model'), effort: names('effort'), vendor: [...names('vendor'), VENDOR_YIELDS], risk: names('risk') };
}

// The settings only the owner changes, as dotted paths: what CedarLoom may do without the owner, what it spends, whose work it takes and
// what steers its sessions; the keys with an effect (config-schema.mts) but models, monitor and the flows a session picks. The guard refuses a session's cedarloom
// config set of one, or of a key above one, in the user, owner and local scopes (packages/guard/src/cedarloom.mts); a project config, a file
// the owner merges unless autonomy.actions.trustPaths passes it (packages/contracts/src/owner-paths.mts), may change them only through a pull request. The watcher notes each change.
// merge is no setting: a session that took it out of a config the loader refuses for it would let the merge row merge there.
const OWNER_SETTINGS = ['guard', 'rules', 'autonomy', 'merge', 'mergeHours', 'trustedAuthors', 'reviewBots', 'branchRules', 'resumeOnReply', 'stacks', 'sensitivePaths', 'generated', 'ownerPaths', 'dispatchWorkflows', 'reviewFindings', 'labels', 'providers', 'agents', 'session', 'extensions', 'workerPermissionMode', 'sandbox', 'sandboxDomains', 'sandboxNetwork', 'sandboxRuntime', 'terminalCommand', 'workers', 'notify', 'caps', 'usage', 'watch', 'path', 'watched', 'workMode', 'whoseWork', 'priority', 'areas', 'try', 'features.guard', 'features.rules', 'features.kaizen', 'features.cswap', 'features.ponytail', 'flow.gates', 'flow.points', 'flow.reviewCommand', 'flow.triggers.pull-requests'];
const OWNER_PATHS = OWNER_SETTINGS.map((s) => s.split('.'));
// In an owners or repos entry its limits are the owner's too; the machine's, at the top level, are not.
const ownerPathsOf = (path: string[]) => (['owners', 'repos'].includes(path[0] ?? '') ? [...OWNER_PATHS, ...MACHINE_LIMITS.map((key) => [key])] : OWNER_PATHS);
// A path below a repos or owners entry, from its first repository-level key: a repository name may hold dots.
export function settingPath(path: string[]): string[] {
  const rest = path[0] === 'owners' ? path.slice(2) : path;
  if (rest[0] !== 'repos') return rest;
  const at = rest.findIndex((part, i) => i > 0 && REPO_KEYS.includes(part));
  return at < 0 ? [] : rest.slice(at);
}
const startsWith = (path: string[], prefix: string[]) => prefix.every((part, i) => path[i] === part);
// Whether a config path (its dotted segments relative to its scope's section) is an owner setting or lies inside one.
export const ownerPath = (path: string[]): boolean => ownerPathsOf(path).some((p) => startsWith(settingPath(path), p));
// Whether config set of key changes an owner setting: key is one or lies inside one, or lies above one, whose value then replaces or
// deletes it. A repository named like a setting refuses more, never less.
export const ownerSetting = (key: string[]): boolean => ownerPath(key) || ownerPathsOf(key).some((p) => startsWith(p, settingPath(key)));
// Whether config set of key changes a setting of the guard itself, in the same way.
const GUARD_PATHS = [['guard'], ['features', 'guard']];
export const guardSetting = (key: string[]): boolean => { const path = settingPath(key); return GUARD_PATHS.some((p) => startsWith(path, p) || startsWith(p, path)); };
