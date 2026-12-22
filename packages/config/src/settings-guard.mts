// Guard-related settings: the features and the mode a hook reads first (features, mode), the workflows a session may dispatch
// (dispatchWorkflows), the label names (labels), and which labels and settings are the owner's.
import { fold } from '@cedarloom/shared/fold';
import { type Risk, RISKS } from '@cedarloom/shared/ranks';
import { readJson, userFile } from './files.mts';
import { issueRisk } from './flow.mts';
import { REPO_KEYS } from './setting-keys.mts';
import { addedUp, bool, type Effect, entries, type Env, fields, isObject, lastOf, type Layer, type Layers, pattern, Refused, type Schema, unknownKeys } from './values.mts';

// The label of each role by default (docs/watcher/config.md#labels): ready marks an issue a build worker may start, session an item a
// worker holds, needsHuman one that waits for the owner, decision an issue whose question waits for the owner's answer, triage one
// filed through the issue template, shape one a shape run may plan and refine, plan one CedarLoom may plan but not start, planAccepted the owner's acceptance of a plan, deferred
// one the owner parked, followUp one found during other work, removalOk the owner's consent to a removal, fromBacklog, fromMaintain
// and fromImprove a plan's source, and uncapped the lift of a task's usage caps. model, effort and vendor are prefixes: a label <prefix>:<value>
// overrides a task's models (model-override.mts).
export const LABELS = {
  ready: 'cl:ready-for-agent',
  session: 'cl:session',
  needsHuman: 'cl:needs-human',
  decision: 'cl:needs-decision',
  triage: 'cl:needs-triage',
  shape: 'cl:shape',
  plan: 'cl:plan',
  planAccepted: 'cl:plan-accepted',
  deferred: 'cl:deferred',
  followUp: 'cl:follow-up',
  removalOk: 'cl:removal-ok',
  fromBacklog: 'cl:from-backlog',
  fromMaintain: 'cl:from-maintain',
  fromImprove: 'cl:from-improve',
  uncapped: 'cl:uncapped',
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
// featureDetails gives them; parts: the sub switches of what the watcher starts by itself with the feature on, each off by default
// (bench.auto: its leftover and new-model bench runs; scoring.auto: its leftover scoring batches); the schema's features are the ones that call none (.github/scripts/skills-doc.mjs checks it). A project
// config may turn a feature on, never off: a cloned repository must not weaken a check or what the owner set on this machine. A feature
// that calls a model spends this machine's usage: only the user or local config sets it; a userOnly one, kaizen, which files issues
// from this machine, only the user config.
export const FEATURES = {
  rules: { default: true, model: false },
  guard: { default: true, model: false },
  away: { default: true, model: false },
  scores: { default: true, model: false },
  judge: { default: false, model: true, parts: ['scoring.auto'] },
  bench: { default: false, model: true, parts: ['bench.auto'] },
  kaizen: { default: false, model: true, userOnly: true },
};
// How a session starts: here (the user answers its questions) or away.
const MODES = ['here', 'away'];
// A workflow file name as gh workflow run takes it: no folder, no leading - or ., no character a shell expands.
const WORKFLOW_FILE = /^[A-Za-z0-9_][A-Za-z0-9._-]*\.ya?ml$/;
// A GitHub label name: at most 50 characters, no comma (gh's --label splits on it), no space at either end, no leading - (gh would
// read an option), no control or format character.
const LABEL = /^(?![\s-])(?!.*\s$)[^,\p{Cc}\p{Cf}\p{Zl}\p{Zp}]{1,50}$/u;
const LABEL_RULE = 'must be a label name of 1 to 50 characters, without a comma, a control character, a leading - or a space at either end';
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
};
export const FEATURE_SOURCES = Object.keys(FEATURES).map((k) => `features.${k}`);
export const LABEL_SOURCES = LABEL_ROLES.map((r) => `labels.${r}`);
export const GUARD_EFFECTS: Record<string, Effect[]> = { 'features.guard': ['security'], 'features.rules': ['security'], 'features.kaizen': ['security'], labels: ['security'], dispatchWorkflows: ['security'] };

// The errors of features and mode.
export function featureErrors(section: Record<string, unknown>, prefix: string, layer: Layer, ignored?: string[]): string[] {
  const found: string[] = [];
  const features = section['features'];
  if (features !== undefined) {
    // features.improve refuses no file and is never read: its error in errors (resolveConfig) names features.kaizen.
    const bad = unknownKeys(features, `${prefix}features`, [...Object.keys(FEATURES), 'improve'], ignored);
    if (bad.length || !isObject(features)) found.push(...bad);
    else for (const [key, on] of entries(features).filter(([k]) => Object.hasOwn(FEATURES, k))) {
      if (typeof on !== 'boolean') found.push(`${prefix}features.${key}: must be true or false`);
      else if (layer !== 'user' && 'userOnly' in FEATURES[key as keyof Features]) found.push(`${prefix}features.${key}: only the user config may set it, as it files issues from this machine`);
      else if (layer === 'project' && FEATURES[key as keyof Features].model) found.push(`features.${key}: a project config may not set it, as it spends this machine's usage; set it in the user or local config`);
      else if (layer === 'project' && !on) found.push(`features.${key}: a project config may only turn a feature on; turn it off in the user or local config`);
    }
  }
  if (section['mode'] !== undefined && !MODES.includes(section['mode'] as string)) found.push(`${prefix}mode: must be one of ${MODES.join(', ')}`);
  return found;
}
export function dispatchErrors(dispatch: unknown, prefix: string): string[] {
  const found: string[] = [];
  if (dispatch !== undefined && !(Array.isArray(dispatch) && dispatch.every((f) => typeof f === 'string' && WORKFLOW_FILE.test(f)))) found.push(`${prefix}dispatchWorkflows: must be a list of workflow file names as snapshots.yml, without a folder`);
  return found;
}
export function labelErrors(labels: unknown, prefix: string, layer: Layer, ignored?: string[]): string[] {
  if (labels === undefined || layer === 'project') return [];
  const found: string[] = [];
  const bad = unknownKeys(labels, `${prefix}labels`, LABEL_ROLES, ignored);
  if (bad.length || !isObject(labels)) found.push(...bad);
  else {
    for (const r of LABEL_ROLES) if (labels[r] !== undefined && !(typeof labels[r] === 'string' && LABEL.test(labels[r]))) found.push(`${prefix}labels.${r}: ${LABEL_RULE}`);
    for (const pair of sharedLabels(labels)) found.push(`${prefix}labels: ${pair} share a name: each role needs its own`);
  }
  return found;
}

export function resolveGuard({ found, owners }: Layers): GuardSettings {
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
  return { features, mode: lastOf(found, ['mode'], 'here'), dispatchWorkflows: addedUp(found, ['dispatchWorkflows']), labels };
}

export const guardForms = (d: GuardSettings): Record<string, Schema> => ({
  features: fields(Object.fromEntries(Object.entries(FEATURES).map(([name, f]) => [name, {
    ...bool(`The ${name} feature.`, f.default),
    'x-scopes': ['user', ...('userOnly' in f ? [] : ['owner', 'local']), ...(f.model ? [] : ['project'])],
    ...(f.model ? {} : { 'x-on-only': true }),
    ...(GUARD_EFFECTS[`features.${name}`] ? { 'x-effect': GUARD_EFFECTS[`features.${name}`] } : {}),
  }])), 'The hooks and features, each on or off.'),
  mode: { enum: [...MODES], default: d.mode, description: 'How a session starts: here (you answer its questions) or away.' },
  labels: fields(Object.fromEntries(LABEL_ROLES.map((r) => [r, { ...pattern(LABEL, `The name of the ${r} label.`), default: d.labels[r] }])), 'The name of each label role, each unique, case aside; the user and local configs set them.'),
  dispatchWorkflows: { type: 'array', items: pattern(WORKFLOW_FILE, 'A workflow file name, as snapshots.yml.'), default: d.dispatchWorkflows, description: 'The workflows the guard lets a session dispatch; they add up over the layers.' },
});

// The owner's labels by role, folded (packages/shared/src/fold.mts): each name the defaults, the user config or any of its owners and repos sections give the
// role, so a session cannot add one in any repository whatever folder it runs in.
// model, effort and vendor hold prefixes: any label <prefix>:<value> is the owner's (overrideLabel). risk holds prefixes too: a label
// <prefix>:<class> sets a task's risk class (riskLabel), so a session may add only <prefix>:critical, which lowers nothing, and remove none.
// ready holds the ready label, which a session adds only where actions.ready passes it (not an owner's label).
export type OwnerLabels = Record<'removalOk' | 'planAccepted' | 'uncapped' | 'ready' | 'model' | 'effort' | 'vendor' | 'risk', string[]>;
export const overrideLabel = (o: Pick<OwnerLabels, 'model' | 'effort' | 'vendor'>, name: string) => [...o.model, ...o.effort, ...o.vendor].some((prefix) => fold(name).startsWith(`${prefix}:`));
export const riskLabel = (o: OwnerLabels, name: string) => o.risk.some((prefix) => fold(name).startsWith(`${prefix}:`));
// The classes an issue's risk labels (<prefix>:<class>) name, as indexes of RISKS.
const riskIndexes = (o: OwnerLabels | null, labels: string[]) => labels.flatMap((l) => (o?.risk ?? []).map((p) => (fold(l).startsWith(`${p}:`) ? RISKS.indexOf(fold(l).slice(p.length + 1) as Risk) : -1))).filter((i) => i >= 0);
// The class the guard judges a ready label at: the highest risk label, raised to the class the issue's Risk line names where a label gives less, critical without a risk label or where the owner's labels are unread. The
// watcher's class is the Risk line's (elevated without one) over which a risk label counts, a lower one only where the watcher's login
// added it, as the guard cannot see who did: so the guard never judges an issue lower than the watcher runs it.
export const readyClass = (o: OwnerLabels | null, labels: string[], body: string): Risk => {
  const found = riskIndexes(o, labels);
  return found.length ? RISKS[Math.max(...found, RISKS.indexOf(issueRisk(body)))]! : 'critical';
};
// Whether a session may not add a label, its name folded.
export const ownerOnlyLabel = (o: OwnerLabels, name: string) =>
  [...o.removalOk, ...o.planAccepted, ...o.uncapped].includes(name) || overrideLabel(o, name) || (riskLabel(o, name) && !o.risk.some((prefix) => name === `${prefix}:critical`));
export function ownersOf(env: Env): OwnerLabels {
  type Sections = Record<string, { labels?: Partial<Labels> } | undefined>;
  const doc = (readJson(userFile(env)) ?? {}) as { labels?: Partial<Labels>; owners?: Sections; repos?: Sections };
  const sections = [doc.labels, ...[...Object.values(doc.owners ?? {}), ...Object.values(doc.repos ?? {})].map((entry) => entry?.labels)];
  const names = (role: keyof OwnerLabels) => [...new Set([LABELS[role], ...sections.map((l) => l?.[role])].filter((n) => typeof n === 'string').map(fold))];
  // The hook reads the user file only, so it guards the yielded vendor name too, whichever layer makes the vendor role yield.
  return { removalOk: names('removalOk'), planAccepted: names('planAccepted'), uncapped: names('uncapped'), ready: names('ready'), model: names('model'), effort: names('effort'), vendor: [...names('vendor'), VENDOR_YIELDS], risk: names('risk') };
}

// The settings only the owner changes, as dotted paths: what CedarLoom may do without the owner, what it spends, whose work it takes and
// what steers its sessions; the keys with an effect (config-schema.mts) but models, monitor, rules (a rules file only adds instructions) and the flows a session picks. The guard refuses a session's cedarloom
// config set of one, or of a key above one, in the user, owner and local scopes (packages/guard/src/guard-core.mts); a project config, a file
// the owner merges unless actions.trustPaths passes it (packages/contracts/src/owner-paths.mts), may change them only through a pull request. The watcher notes each change.
const OWNER_SETTINGS = ['needsHuman', 'levels', 'actions', 'merge', 'mergeHours', 'trustedAuthors', 'reviewBots', 'resumeOnReply', 'stacks', 'sensitivePaths', 'generated', 'ownerPaths', 'dispatchWorkflows', 'reviewFindings', 'labels', 'providers', 'agents', 'session', 'extensions', 'workerPermissionMode', 'sandbox', 'sandboxDomains', 'sandboxNetwork', 'terminalCommand', 'workers', 'notify', 'caps', 'usage', 'watch', 'features.guard', 'features.rules', 'features.kaizen', 'flow.gates', 'flow.points'];
const OWNER_PATHS = OWNER_SETTINGS.map((s) => s.split('.'));
// A path below a repos or owners entry, from its first repository-level key: a repository name may hold dots.
export function settingPath(path: string[]): string[] {
  const rest = path[0] === 'owners' ? path.slice(2) : path;
  if (rest[0] !== 'repos') return rest;
  const at = rest.findIndex((part, i) => i > 0 && REPO_KEYS.includes(part));
  return at < 0 ? [] : rest.slice(at);
}
const startsWith = (path: string[], prefix: string[]) => prefix.every((part, i) => path[i] === part);
// Whether a config path (its dotted segments relative to its scope's section) is an owner setting or lies inside one.
export const ownerPath = (path: string[]): boolean => OWNER_PATHS.some((p) => startsWith(settingPath(path), p));
// Whether config set of key changes an owner setting: key is one or lies inside one, or lies above one, whose value then replaces or
// deletes it. A repository named like a setting refuses more, never less.
export const ownerSetting = (key: string[]): boolean => ownerPath(key) || OWNER_PATHS.some((p) => startsWith(p, settingPath(key)));
