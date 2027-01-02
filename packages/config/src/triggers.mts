// Flow triggers (flow.triggers, docs/decisions/0018-declarative-flow-triggers.md): each named trigger starts a run of a flow template, or of one step of it, on
// an event of the catalog (packages/contracts/src/trigger-events.mts), narrowed by the filter fields the event declares; schedule fires at a time (at,
// packages/shared/src/schedule-time.mts), as the watcher's clock tells it in timezone, else in its machine's local time. activeHours, in the same
// zone, and maxRunsPerWindow hold a start back.
//
// The layers merge in order (user, owner, local, project) by mergeTriggers: the owner's own layers (user, owner, local) each switch a
// trigger on or off over the ones before them, and the project config, which comes with the repository, only narrows and switches off. validateTrigger checks a merged trigger against the providers that report
// its event.
import { PROGRAM, STEP_ID, TEMPLATE_ID } from './flow.mts';
import { TRIGGER_NAME } from '@cedarloom/shared/run-files';
import { supportsEvent } from '@cedarloom/contracts/names';
import { type EventDeclaration, FILTER_KEYS, type FilterField, type FilterKey, TRIGGER_EVENTS, TRIGGER_KINDS, type TriggerKind } from '@cedarloom/contracts/trigger-events';
import type { Mode } from '@cedarloom/shared/order';
import { isTimezone, SCHEDULE_AT, SCHEDULE_AT_RULE, sooner, wallClock } from '@cedarloom/shared/schedule-time';
import { formErrors } from './check.mts';
import { HOURS, HOURS_RULE, inHours } from './grade.mts';
import { bool, fields, inCode, keyed, type Layer, named, pattern, ruled, type Schema, whole } from './values.mts';
import { isObject } from '@cedarloom/shared/is-object';

type TriggerFilter = Partial<Record<FilterKey, string[]>>;
type RunWindow = { runs: number; minutes: number };
export type TriggerSpec = {
  enabled: boolean;
  trigger: TriggerKind;
  at?: string;
  count?: number;
  filter?: TriggerFilter;
  flow: string;
  step?: string;
  activeHours?: string;
  timezone?: string;
  maxRunsPerWindow?: RunWindow;
  // The candidates its runs' build steps run on, as a model override (packages/config/src/model-override.mts); the config loader checks each.
  models?: TriggerModel[];
  // A command the watcher runs in the repository's clone before a run starts: exit 0 starts it, 1 skips it, anything else starts it.
  precheck?: string[];
  // For the trigger alerts: the hours Dependabot has to bring a fix of its own before a run starts (packages/watcher/src/alerts.mts turnOf).
  waitHours?: number;
};
type TriggerModel = { agent: string; model: string; effort?: string };
export type TriggerLayer = 'user' | 'owner' | 'local' | 'project';
// The provider of each capability, whose supportedEvents (packages/contracts/src/names.mts) say which events it reports.
export type EventProviders = { issues: string; repository: string };

const REQUIRED = ['enabled', 'trigger', 'flow'] as const;
// A label or branch name: 1 to 255 characters, no control or format character but the zero-width joiner inside a name (emoji such as
// U+1F468 U+200D U+1F4BB), no space at either end.
const FILTER_NAME = /^[^\s\p{Cc}\p{Cf}\p{Zl}\p{Zp}](?:(?:[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]|\u200d){0,253}[^\s\p{Cc}\p{Cf}\p{Zl}\p{Zp}])?$/u;
const MAX_FILTER = 50;
// A precheck's argument: at most 1000 characters, none of them NUL, which no program takes.
const ARGUMENT = /^[^\0]{0,1000}$/u;
const RANGE = { runs: [1, 100], minutes: [1, 10_080] } as const;
// The merges a merges trigger counts before it fires: no more than the newest 100 commits of the default branch, which the provider
// reads, can show.
const COUNT = [1, 100] as const;
const WAIT_HOURS = [0, 168] as const;

// A trigger map without its comment keys (`//`) at any depth, as every config section takes them.
const bare = (o: Record<string, unknown>): Record<string, unknown> => Object.fromEntries(Object.entries(o).filter(([k]) => !k.startsWith('//')).map(([k, v]) => [k, isObject(v) ? bare(v) : v]));
const MODELS_RULE = 'must be a non-empty list of candidates { agent, model, effort }';
// The errors of each field entry sets, at path; a field it leaves out is no error here. After its form: what the form cannot state.
function fieldErrors(entry: Record<string, unknown>, path: string): string[] {
  const { timezone, activeHours, models } = entry;
  return [
    ...formErrors('flow.triggers', TRIGGER, entry, path, { quoted: true }),
    ...(models !== undefined && !(Array.isArray(models) && models.length > 0 && models.every((m) => isObject(m) && typeof m['agent'] === 'string' && typeof m['model'] === 'string')) ? [`${path}.models: ${MODELS_RULE}`] : []),
    ...(timezone !== undefined && !isTimezone(timezone) ? [`${path}.timezone: must be a time zone name the runtime knows, as "Europe/Berlin" or "UTC"`] : []),
    ...(typeof activeHours === 'string' && HOURS.test(activeHours) && activeHours.slice(0, 5) === activeHours.slice(6) ? [`${path}.activeHours: ${HOURS_RULE}`] : []),
  ];
}

// Whether the configured providers report spec.trigger, as the catalog names its capability; the clock's events come from the watcher.
export function eventSupport(spec: Pick<TriggerSpec, 'trigger'>, providers: EventProviders): { supported: boolean; reason: string | null } {
  const { capability } = TRIGGER_EVENTS[spec.trigger];
  if (capability === 'clock' || capability === 'watcher') return { supported: true, reason: null };
  if (supportsEvent(capability, providers[capability], spec.trigger)) return { supported: true, reason: null };
  return { supported: false, reason: `the ${capability} provider ${providers[capability]} does not report ${spec.trigger}` };
}

// The structural errors of a merged trigger at path, independent of whether the configured provider reports its event.
export function triggerShapeErrors(spec: unknown, path: string): string[] {
  if (!isObject(spec)) return [`${path}: must be an object`];
  const found = fieldErrors(spec, path);
  for (const key of REQUIRED) if (spec[key] === undefined) found.push(`${path}.${key}: required`);
  if (found.length) return found;
  const { trigger, at, count, filter, waitHours } = spec as TriggerSpec;
  const event = TRIGGER_EVENTS[trigger];
  if (event.capability === 'clock' && at === undefined) found.push(`${path}.at: required for a trigger on ${trigger}`);
  if (event.capability !== 'clock' && at !== undefined) found.push(`${path}.at: only for a schedule trigger`);
  if (trigger === 'merges' && count === undefined) found.push(`${path}.count: required for a trigger on merges`);
  if (trigger !== 'merges' && count !== undefined) found.push(`${path}.count: only for a merges trigger`);
  if (trigger !== 'alert.opened' && waitHours !== undefined) found.push(`${path}.waitHours: only for the trigger alerts`);
  // Filter fields as the catalog declares them for the event: a required one, such as issue.labeled's labels, keeps a trigger from
  // starting a run for every such event.
  const declared: readonly string[] = event.filter.map((f) => f.key);
  for (const key of Object.keys(filter ?? {})) {
    if (!declared.includes(key)) found.push(`${path}.filter.${key}: a trigger on ${trigger} takes ${declared.length ? `only ${declared.join(', ')}` : 'no filter'}`);
  }
  const fields: readonly FilterField[] = event.filter;
  for (const field of fields) {
    const names = filter?.[field.key];
    if (names === undefined) {
      if (field.required) found.push(`${path}.filter.${field.key}: required for a trigger on ${trigger}`);
      continue;
    }
    if (field.values === 'query' && names.length !== 1) found.push(`${path}.filter.${field.key}: must hold one query`);
    const { options } = field;
    if (options !== undefined && names.some((n) => !options.includes(n))) found.push(`${path}.filter.${field.key}: must name only ${options.join(', ')}`);
  }
  return found;
}

// Why a trigger named name may not fire on event, which another, shipped trigger owns; null where it may.
const ownedEvent = (event: TriggerKind, name: string | null): string | null => {
  const { shipped }: EventDeclaration = TRIGGER_EVENTS[event];
  return shipped === undefined || shipped === name ? null : `${event} is for the shipped trigger ${shipped} alone, as a second trigger on it would start a second fix; set flow.triggers.${shipped}.flow to run another flow`;
};

// The errors of a trigger of your own at path: each field, the fields its kind needs and takes, an event a shipped trigger owns, and one
// the provider that would report it does not declare (fail closed).
export function validateTrigger(spec: unknown, path: string, providers: EventProviders): string[] {
  const found = triggerShapeErrors(spec, path);
  if (found.length) return found;
  const owned = ownedEvent((spec as TriggerSpec).trigger, null);
  if (owned !== null) return [`${path}.trigger: ${owned}`];
  const support = eventSupport(spec as TriggerSpec, providers);
  if (!support.supported && support.reason !== null) found.push(`${path}.trigger: ${support.reason}`);
  return found;
}

// Whether window inner (HH:MM-HH:MM) lies within window outer, minute by minute.
function within(inner: string, outer: string): boolean {
  for (let m = 0; m < 1440; m++) {
    const at = new Date(2000, 0, 1, 0, m);
    if (inHours(inner, at) && !inHours(outer, at)) return false;
  }
  return true;
}

// The errors of a project config's change to trigger prior at path: it may switch it off, name a later or rarer time, a higher count, drop names
// from a filter list or add a list, narrow activeHours, and lower runs or raise minutes of maxRunsPerWindow. shipped: a shipped trigger, whose
// flow it may not name at all, as a flow a layer set comes before flow.select (triggerState).
function widening(prior: TriggerSpec, given: Partial<TriggerSpec>, path: string, shipped: boolean): string[] {
  const found: string[] = [];
  if (given.enabled === true) found.push(`${path}.enabled: a project config may only switch a trigger off; switch it on in the user or local config`);
  for (const key of ['trigger', 'flow', 'step', 'timezone', 'waitHours'] as const) {
    if (given[key] !== undefined && (given[key] !== prior[key] || (shipped && key === 'flow'))) found.push(`${path}.${key}: a project config may not change it; set it in the user or local config`);
  }
  if (given.models !== undefined) found.push(`${path}.models: a project config may not set it, as its runs spend this machine's usage; set it in the user or local config`);
  if (given.at !== undefined && prior.at === undefined) found.push(`${path}.at: only for a schedule trigger`);
  else if (given.at !== undefined && prior.at !== undefined && sooner(given.at, prior.at)) found.push(`${path}.at: ${given.at} is earlier or more often than ${prior.at} from the layers before it; a project config may only name a later or rarer time`);
  if (given.count !== undefined && prior.count === undefined) found.push(`${path}.count: only for a merges trigger`);
  else if (given.count !== undefined && prior.count !== undefined && given.count < prior.count) found.push(`${path}.count: ${given.count} is lower than ${prior.count} from the layers before it; a project config may only raise it`);
  for (const key of FILTER_KEYS) {
    const names = given.filter?.[key], before = prior.filter?.[key];
    if (names && before && !names.every((n) => before.includes(n))) found.push(`${path}.filter.${key}: a project config may only drop names from the list the layers before it give`);
  }
  if (given.activeHours !== undefined && prior.activeHours !== undefined && !within(given.activeHours, prior.activeHours)) {
    found.push(`${path}.activeHours: ${given.activeHours} reaches outside ${prior.activeHours} from the layers before it; a project config may only narrow it`);
  }
  const runs = given.maxRunsPerWindow, before = prior.maxRunsPerWindow;
  if (runs && before && (runs.runs > before.runs || runs.minutes < before.minutes)) {
    found.push(`${path}.maxRunsPerWindow: a project config may only lower runs (${before.runs}) and raise minutes (${before.minutes})`);
  }
  return found;
}

// The triggers of base with layer's flow.triggers (override) merged in, and the errors of override at path; a trigger with an error
// keeps its value from base, switched off where the entry switches it off. A later layer changes a trigger field by field and its filter
// list by list; one that changes its kind drops the fields the new kind does not take. The user, owner and local configs switch a
// trigger on or off, the more specific winning; the project config only switches one off. A new trigger,
// from the user, owner or local config only, names enabled, trigger and flow.
export function mergeTriggers(base: Readonly<Record<string, TriggerSpec>>, override: unknown, layer: TriggerLayer, path = 'flow.triggers'): { triggers: Record<string, TriggerSpec>; errors: string[] } {
  // TRIGGER_NAME admits no __proto__; a name such as constructor is looked up as an own key only.
  const triggers: Record<string, TriggerSpec> = { ...base };
  if (override === undefined) return { triggers, errors: [] };
  if (!isObject(override)) return { triggers, errors: [`${path}: must be an object`] };
  const errors: string[] = [];
  for (const [name, entry] of Object.entries(bare(override))) {
    if (!TRIGGER_NAME.test(name)) { errors.push(`${path}.${JSON.stringify(name)}: a trigger name is 2 to 64 lowercase letters, digits and -, from a letter to a letter or digit`); continue; }
    const at = `${path}.${name}`;
    if (!isObject(entry)) { errors.push(`${at}: must be an object`); continue; }
    const bad = fieldErrors(entry, at);
    // A precheck runs a command on this machine: only the user config's own triggers name one.
    if (entry['precheck'] !== undefined && layer !== 'user') bad.push(`${at}.precheck: only the user config sets it, as it runs a command on this machine`);
    const owned = bad.length || entry['trigger'] === undefined ? null : ownedEvent(entry['trigger'] as TriggerKind, name);
    if (owned !== null) bad.push(`${at}.trigger: ${owned}`);
    errors.push(...bad);
    const prior = Object.hasOwn(triggers, name) ? triggers[name] : undefined;
    // An entry refused for another field still switches its trigger off.
    const off = () => { if (prior && entry['enabled'] === false) triggers[name] = { ...prior, enabled: false }; };
    if (bad.length) { off(); continue; }
    const given = entry as Partial<TriggerSpec>;
    if (!prior) {
      if (layer === 'project') { errors.push(`${at}: a project config may not add a trigger; add it in the user, owner or local config`); continue; }
      const missing = REQUIRED.filter((key) => given[key] === undefined);
      if (missing.length) {
        // An entry with neither trigger nor flow was meant for a shipped trigger: say which exist.
        const shipped = DEFAULT_TRIGGERS.join(', ');
        errors.push(...missing.map((key) => `${at}.${key}: required for a new trigger; no shipped trigger is named ${name} (${shipped})`));
        continue;
      }
      triggers[name] = structuredClone(given) as TriggerSpec;
      continue;
    }
    if (layer === 'project') {
      const wider = widening(prior, given, at, isShipped(name));
      if (wider.length) { errors.push(...wider); off(); continue; }
    }
    const filter = prior.filter || given.filter ? { ...prior.filter, ...given.filter } : undefined;
    const merged: TriggerSpec = structuredClone({ ...prior, ...given, ...(filter ? { filter } : {}), enabled: layer === 'project' ? prior.enabled && (given.enabled ?? true) : given.enabled ?? prior.enabled });
    if (given.trigger !== undefined && given.trigger !== prior.trigger) {
      const event = TRIGGER_EVENTS[merged.trigger];
      if (event.capability !== 'clock' && given.at === undefined) delete merged.at;
      if (merged.trigger !== 'merges' && given.count === undefined) delete merged.count;
      const declared: readonly string[] = event.filter.map((f) => f.key);
      for (const key of FILTER_KEYS) if (!declared.includes(key) && given.filter?.[key] === undefined) delete merged.filter?.[key];
      if (merged.filter && Object.keys(merged.filter).length === 0) delete merged.filter;
    }
    triggers[name] = merged;
  }
  return { triggers, errors };
}

// The default triggers, the default layer's. The label triggers: implement, where the ready label starts flow.default, refine, where
// the refine label without the ready one, or with it where the build waits for the owner's yes, starts builtin/refine, and shape, where the shape label starts builtin/shape; the watcher's labelled-issue read starts them (packages/watcher/src/issues.mts), which the worker cap and limits
// pace, so a layer sets only their switch, flow and activeHours, their event and label coming from labels. The fix triggers: red-main, where
// a red default branch, and alerts, where a fixable security alert, starts a fix; the poll starts them (packages/watcher/src/select/red.mts,
// alert-runs.mts) with safety rules of its own, so a layer sets the same three fields, and for alerts waitHours. Where no layer sets the flow of implement, red-main or
// alerts, flow.select and flow.default pick it (triggerState). pull-requests, the care of open pull requests, takes the three fields too: its
// switch and hours hold the fix and review workers of the poll (packages/watcher/src/poll/pull.mts), and its flow says whether a pull request
// no flow run built gets a review. The run triggers:
// maintain and backlog start builtin/maintain and builtin/backlog weekly, and their merges twins after 25 merges; the poll fires them
// (packages/watcher/src/trigger-runner.mts), and a layer sets their switch, flow, time or count, hours, zone, run limit, models and precheck.
// triage starts TRIAGE_FLOW every day, and triage-opened as a ticket opens; analyze starts ANALYZE_FLOW, the analysis of this machine's
// mishaps, every week. Their models come from models.triage and models.analyze, so none takes models.
const LABEL_TRIGGERS = ['implement', 'refine', 'shape'] as const;
// The default triggers that ship on; any other is off until a layer switches it.
export const ON_TRIGGERS: readonly string[] = ['implement', 'refine', 'red-main', 'pull-requests'];
// The shipped triggers of the repairs the watcher finds itself.
export const FIX_TRIGGERS = ['red-main', 'alerts'] as const;
// The shipped triggers the watcher's own reads start, not its event read (packages/watcher/src/trigger-runner.mts), so none starts by hand.
export const READ_TRIGGERS: readonly string[] = [...LABEL_TRIGGERS, ...FIX_TRIGGERS, 'pull-requests'];
// The shipped triggers whose flow flow.select and flow.default pick where no layer sets it.
export type PickedTrigger = 'implement' | (typeof FIX_TRIGGERS)[number];
const RUN_TRIGGERS = { maintain: 'builtin/maintain', backlog: 'builtin/backlog' } as const;
// The default run trigger a trigger name is or is the -merges twin of: the pair shares its last start; else null.
export const runPair = (name: string): keyof typeof RUN_TRIGGERS | null => {
  const base = name.replace(/-merges$/, '');
  return Object.hasOwn(RUN_TRIGGERS, base) ? base as keyof typeof RUN_TRIGGERS : null;
};
const RUN_TIMES = { maintain: 'Mon 04:00', backlog: 'Thu 04:00' } as const;
// The merges a run trigger's twin counts by default.
const RUN_MERGES = 25;
// The shipped flow that refines a ticket: every step of it is read-only.
export const REFINE_FLOW = 'builtin/refine';
// The flow that triages a repository's open tickets, whatever event starts it.
export const TRIAGE_FLOW = 'builtin/triage';
// The flow whose drafts, of this machine's mishaps, the watcher files as issues of the repository it runs in.
export const ANALYZE_FLOW = 'builtin/analyze';
const ROLE_TRIGGERS: Record<'triage' | 'triage-opened' | 'analyze', TriggerSpec> = {
  triage: { enabled: true, trigger: 'schedule', at: 'daily 05:00', flow: TRIAGE_FLOW },
  'triage-opened': { enabled: true, trigger: 'issue.opened', flow: TRIAGE_FLOW },
  analyze: { enabled: true, trigger: 'schedule', at: 'Sat 04:00', flow: ANALYZE_FLOW },
};
export const DEFAULT_TRIGGERS = [...LABEL_TRIGGERS, ...FIX_TRIGGERS, 'pull-requests', 'maintain', 'backlog', 'maintain-merges', 'backlog-merges', 'triage', 'triage-opened', 'analyze'] as const;
const isShipped = (name: string) => (DEFAULT_TRIGGERS as readonly string[]).includes(name);
const EVENT_FIELDS = ['enabled', 'flow', 'activeHours'];
const RUN_FIELDS = [...EVENT_FIELDS, 'timezone', 'maxRunsPerWindow', 'models', 'precheck'];
const BOUND: Record<string, string> = { trigger: 'is its own', filter: 'comes from labels.ready, labels.refine or labels.shape', step: 'is the flow\'s entry', maxRunsPerWindow: 'is the worker cap and limits\'' };
// Each starts on: resolveConfig switches off the ones no layer switches, ON_TRIGGERS aside, so this layer's on is no off vote under mergeTriggers.
export function defaultTriggers(labels: { ready: string; refine: string; shape: string }, flow: string): Record<string, TriggerSpec> {
  const runs = Object.entries(RUN_TRIGGERS).flatMap(([name, template]) => [
    [name, { enabled: true, trigger: 'schedule', at: RUN_TIMES[name as keyof typeof RUN_TIMES], flow: template }],
    [`${name}-merges`, { enabled: true, trigger: 'merges', count: RUN_MERGES, flow: template }],
  ] as [string, TriggerSpec][]);
  return {
    implement: { enabled: true, trigger: 'issue.labeled', filter: { labels: [labels.ready] }, flow },
    refine: { enabled: true, trigger: 'issue.labeled', filter: { labels: [labels.refine] }, flow: REFINE_FLOW },
    shape: { enabled: true, trigger: 'issue.labeled', filter: { labels: [labels.shape] }, flow: 'builtin/shape' },
    'red-main': { enabled: true, trigger: 'branch.red', flow },
    alerts: { enabled: true, trigger: 'alert.opened', flow, waitHours: 2 },
    'pull-requests': { enabled: true, trigger: 'pr.needs-care', flow: 'builtin/fix-pull-request' },
    ...Object.fromEntries(runs),
    ...structuredClone(ROLE_TRIGGERS),
  };
}
// The errors of a layer's flow.triggers (override) at path against the default triggers: a field a default trigger does not take, a
// trigger the watcher's own reads start only its switch, flow and activeHours, alerts waitHours too. The names whose switch it sets go into switched.
export function defaultTriggerErrors(override: unknown, path: string, switched: Set<string>): string[] {
  if (!isObject(override)) return [];
  const found: string[] = [];
  for (const name of DEFAULT_TRIGGERS) {
    const entry = override[name];
    if (!isObject(entry)) continue;
    if (typeof entry['enabled'] === 'boolean') switched.add(name);
    const label = (LABEL_TRIGGERS as readonly string[]).includes(name);
    const ownRole = Object.hasOwn(ROLE_TRIGGERS, name);
    const takes = name === 'alerts' ? [...EVENT_FIELDS, 'waitHours'] : READ_TRIGGERS.includes(name) ? EVENT_FIELDS
      : [...RUN_FIELDS.filter((f) => !ownRole || f !== 'models'), ...(name === 'triage-opened' ? [] : [name.endsWith('-merges') ? 'count' : 'at'])];
    for (const key of Object.keys(entry).filter((k) => !takes.includes(k) && !k.startsWith('//'))) {
      // A label trigger's filter comes from its label; a field another trigger takes does not apply to this one.
      const why = (label || key !== 'filter' ? BOUND[key] : undefined) ?? (Object.hasOwn(TRIGGER['properties'] as object, key) ? 'does not apply to it' : 'is not a trigger field');
      found.push(`${path}.${name}.${key}: the default trigger ${name} takes only ${takes.join(', ')}; its ${key} ${why}`);
    }
  }
  return found;
}

// The shipped triggers the mode maintain leaves on, the care of what exists; and refine while it starts REFINE_FLOW, as another flow may write code.
const MAINTAIN_MODE: readonly string[] = [...FIX_TRIGGERS, 'pull-requests'];
const inMaintainMode = (name: string, flow: string) => MAINTAIN_MODE.includes(name) || (name === 'refine' && flow === REFINE_FLOW);
// The mode where it takes trigger name, which starts flow, away: off every one, maintain all but inMaintainMode's; null where the mode, or no repository, leaves it.
const heldByMode = (mode: Mode | null, name: string, flow: string): Mode | null => (mode === null || mode === 'active' || (mode === 'maintain' && inMaintainMode(name, flow)) ? null : mode);
// Why a start in a repository does not come: its mode.
export const inMode = (mode: Mode) => `the repository is in work mode ${mode}`;
// Why work for the whole repository does not come where whoseWork is mine.
export const NOT_MINE = 'whoseWork mine leaves it to a watcher that does the shared work';
// Whether whoseWork mine keeps trigger name from starting anything: each but those that work on the watcher's own tickets and pull requests.
export const heldByMine = (name: string): boolean => !READ_TRIGGERS.includes(name) || (FIX_TRIGGERS as readonly string[]).includes(name);

// What the resolved config of a repository says of trigger name, the one place the watcher reads it from: whether it is on, the layer
// that set its switch and the repository's mode where the mode alone keeps a trigger off that its switch leaves on (else null), the layer that set its flow, default
// where none did, and the flow it set, null where none did.
// A config without its mode tells the flow alone.
export type TriggerState = { on: boolean; onLayer: Layer; mode: Mode | null } & TriggerFlow;
type TriggerFlow = { flowLayer: Layer; setFlow: string | null };
type TriggerConfig = { flow: { triggers: Record<string, TriggerSpec> }; sources: Record<string, Layer> };
export function triggerState(cfg: TriggerConfig & { workMode: Mode | null }, name: string): TriggerState;
export function triggerState(cfg: TriggerConfig, name: string): TriggerFlow;
export function triggerState({ flow, sources, workMode = null }: TriggerConfig & { workMode?: Mode | null }, name: string): TriggerState {
  const spec = Object.hasOwn(flow.triggers, name) ? flow.triggers[name] : undefined;
  const flowLayer = sources[`flow.triggers.${name}.flow`] ?? 'default';
  const mode = spec?.enabled === true ? heldByMode(workMode, name, spec.flow) : null;
  return { on: spec?.enabled === true && mode === null, onLayer: sources[`flow.triggers.${name}.enabled`] ?? 'default', mode, flowLayer, setFlow: flowLayer === 'default' ? null : spec?.flow ?? null };
}

// Whether now lies in the trigger's activeHours, by the clock in its timezone, else the watcher machine's local time; always without any.
export function inActiveHours(spec: TriggerSpec, now: Date): boolean {
  if (spec.activeHours === undefined) return true;
  const { h, mi } = wallClock(now.getTime(), spec.timezone);
  return inHours(spec.activeHours, new Date(2000, 0, 1, h, mi));
}

// Whether the trigger may start another run now: fewer than maxRunsPerWindow.runs of its recent starts lie in the minutes before now,
// a start exactly that long ago outside them; always without a maximum.
export function withinRunWindow(spec: TriggerSpec, recent: readonly Date[], now: Date): boolean {
  if (!spec.maxRunsPerWindow) return true;
  const end = now.getTime(), start = end - spec.maxRunsPerWindow.minutes * 60_000;
  return recent.filter((t) => t.getTime() > start && t.getTime() <= end).length < spec.maxRunsPerWindow.runs;
}

// The form of one trigger, and of flow.triggers, which holds them by name.
const FILTER_TITLES: Record<FilterKey, string> = {
  labels: 'Matching labels', branches: 'Matching branches', authors: 'Matching authors', assignees: 'Matching assignees', reviewers: 'Matching reviewers', states: 'Matching review states', statuses: 'Matching statuses', workflows: 'Matching workflows', conclusions: 'Matching run results', query: 'Tracker search query', templates: 'Matching flows', outcomes: 'Matching run outcomes',
};
export const TRIGGER: Schema = fields({
  enabled: named('Trigger is on', bool('On switches the trigger on: the user, owner and local configs each override the ones before them; a project config may only switch it off.')),
  trigger: named('Event that starts it', { enum: [...TRIGGER_KINDS], description: 'The event kind that fires this trigger.' }),
  at: named('When it runs', ruled(SCHEDULE_AT_RULE, pattern(SCHEDULE_AT, `Schedule time (${SCHEDULE_AT_RULE}), in timezone.`))),
  count: named('Merges before it fires', whole(COUNT, 'For a merges trigger: how many merges to the default branch since the watcher last fired it fire it, bots\' merges left out.')),
  filter: named('Which events count', fields(Object.fromEntries(FILTER_KEYS.map((key) => [key, named(FILTER_TITLES[key], ruled(`must be a list of 1 to ${MAX_FILTER} different names, each 1 to 255 characters without a control or format character (but a zero-width joiner inside it) or a space at either end`, {
    type: 'array', minItems: 1, maxItems: MAX_FILTER, uniqueItems: true, items: { type: 'string', pattern: FILTER_NAME.source },
    description: `Names that narrow the events of ${TRIGGER_KINDS.filter((kind) => TRIGGER_EVENTS[kind].filter.some((f) => f.key === key)).join(', ')} (the event catalog).`,
  }))])), 'Event filters: only the fields the event declares in the event catalog.')),
  flow: named('Flow it starts', ruled('must be a flow id, as builtin/implement-review', pattern(TEMPLATE_ID, 'The id of the flow to run, as builtin/implement-review.'))),
  step: named('Step to start at', ruled('must be a step id', pattern(STEP_ID, 'Optional step id to start at.'))),
  activeHours: named('Hours it may run', ruled(HOURS_RULE, pattern(HOURS, 'Time window as HH:MM-HH:MM, in timezone.'))),
  timezone: named('Time zone', inCode('the runtime says which zones it knows', { type: 'string', description: 'IANA time zone of at and activeHours, as Europe/Berlin; without it the watcher machine\'s local time.' })),
  maxRunsPerWindow: named('Limit on its runs', { ...fields({
    runs: named('Most runs', whole(RANGE.runs, 'Maximum runs allowed in the window.')),
    minutes: named('Within this many minutes', whole(RANGE.minutes, 'Rolling window length in minutes.')),
  }, 'Rate limit for how many runs this trigger may start within a rolling window.'), required: ['runs', 'minutes'] }),
  models: named('Models for its runs', inCode('candidateErrors holds each candidate to its agent, as models.build', {
    type: 'array',
    minItems: 1,
    description: 'The candidates its runs\' build steps run on, as a model override: each { agent, model, effort }, as models.build takes them.',
    items: { type: 'object', required: ['agent', 'model'], properties: { agent: { type: 'string' }, model: { type: 'string' }, effort: { type: 'string' } }, additionalProperties: false },
  })),
  precheck: named('Command that checks first', ruled(`must be a program on PATH and its arguments, as ["<program>", "<argument>", ...], at most ${MAX_FILTER} strings`, {
    type: 'array', minItems: 1, maxItems: MAX_FILTER, prefixItems: [{ type: 'string', pattern: PROGRAM.source }], items: { type: 'string', pattern: ARGUMENT.source },
    description: 'User config only: a program on PATH and its arguments the watcher runs in the repository\'s clone before a run starts. Exit 0 starts the run, exit 1 skips it, any other end starts it.',
  })),
  waitHours: named('Hours to wait first', whole(WAIT_HOURS, 'For the trigger alerts: the hours after an alert in which Dependabot may open its own fix pull request before a fix run starts; 0 waits for none.')),
}, 'Definition of one declarative flow trigger.');
export const TRIGGERS_SCHEMA = keyed(TRIGGER_NAME, TRIGGER, 'Named declarative flow triggers, the default triggers implement, refine, red-main and pull-requests on and the others off, merged across the user, owner, local and project layers: the most specific of user, owner and local sets the switch and the flow, and the project config only narrows and switches off.');
