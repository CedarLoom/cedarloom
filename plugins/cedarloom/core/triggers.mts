// Flow triggers (flow.triggers, docs/decisions/0018-declarative-flow-triggers.md): each named trigger starts a run of a flow template, or of one step of it, on
// an event. issue.labeled matches an issue carrying a label of filter.labels, also one that carried it before the trigger was on;
// pr.merged a pull request merged into a branch of filter.branches and carrying a label of filter.labels, each where set; schedule a
// time (at), as the watcher's clock tells it. activeHours and maxRunsPerWindow hold a start back.
//
// The layers merge in order (user, local, project) by mergeTriggers: a trigger an earlier layer switched off stays off, and the project
// config, which comes with the repository, only narrows. validateTrigger checks a merged trigger against the providers that report
// its event.
import { STEP_ID, TEMPLATE_ID } from './flow.mts';
import { TRIGGER_NAME } from './journal.mts';
import { supportsEvent, type TriggerEvent } from './registry.mts';
import { HOURS, inHours } from '../watcher/grade.mts';

const TRIGGER_KINDS = ['issue.labeled', 'pr.merged', 'schedule'] as const;
type TriggerKind = (typeof TRIGGER_KINDS)[number];
type TriggerFilter = { labels?: string[]; branches?: string[] };
type RunWindow = { runs: number; minutes: number };
export type TriggerSpec = {
  enabled: boolean;
  trigger: TriggerKind;
  at?: string;
  filter?: TriggerFilter;
  template: string;
  step?: string;
  activeHours?: string;
  maxRunsPerWindow?: RunWindow;
};
export type TriggerLayer = 'user' | 'local' | 'project';
// The provider of each capability, whose supportedEvents (core/registry.mts) say which events it reports.
export type EventProviders = { issues: string; repository: string };

// The provider capability that reports each event; a schedule comes from the watcher's clock.
const REPORTED_BY: Record<TriggerEvent, keyof EventProviders> = { 'issue.labeled': 'issues', 'pr.merged': 'repository' };

// A time: a weekday (Mon 04:00), every 2 weeks on a weekday (2w Tue 04:00) or a day of the month from 1 to 28 (1st 04:00), in the
// watcher machine's local time.
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
export const AT = /^(?:(2w )?(Mon|Tue|Wed|Thu|Fri|Sat|Sun)|(1st|2nd|3rd|[4-9]th|1\dth|20th|21st|22nd|23rd|2[4-8]th)) ([01]\d|2[0-3]):([0-5]\d)$/;
export const AT_RULE = 'must be a weekday and time as "Mon 04:00", every 2 weeks as "2w Tue 04:00", or a day of the month from 1st to 28th as "1st 04:00", time 00:00 to 23:59';

// A checked time's frequency (0 weekly, 1 every 2 weeks, 2 monthly) and its place in its period in minutes, Monday or the 1st first.
function placed(at: string): { kind: number; place: number } {
  const [, twice, day = '', date, hours, minutes] = AT.exec(at) ?? [];
  const time = Number(hours) * 60 + Number(minutes);
  return date ? { kind: 2, place: parseInt(date, 10) * 1440 + time } : { kind: twice ? 1 : 0, place: DAYS.indexOf(day) * 1440 + time };
}
// Whether time at comes more often than, or earlier in the period than, time than: what a project config may not name.
export function sooner(at: string, than: string): boolean {
  const a = placed(at), b = placed(than);
  return a.kind < b.kind || (a.kind === b.kind && a.place < b.place);
}

const FIELDS = ['enabled', 'trigger', 'at', 'filter', 'template', 'step', 'activeHours', 'maxRunsPerWindow'];
const REQUIRED = ['enabled', 'trigger', 'template'] as const;
const FILTER_KEYS = ['labels', 'branches'] as const;
// A label or branch name: 1 to 255 characters, no control or format character but the zero-width joiner inside a name (emoji such as
// U+1F468 U+200D U+1F4BB), no space at either end.
const FILTER_NAME = /^[^\s\p{Cc}\p{Cf}\p{Zl}\p{Zp}](?:(?:[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]|\u200d){0,253}[^\s\p{Cc}\p{Cf}\p{Zl}\p{Zp}])?$/u;
const MAX_FILTER = 50;
const RANGE = { runs: [1, 100], minutes: [1, 10_080] } as const;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isWhole = (v: unknown, [min, max]: readonly [number, number]) => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;
// A trigger map without its comment keys (`//`) at any depth, as every config section takes them.
const bare = (o: Record<string, unknown>): Record<string, unknown> => Object.fromEntries(Object.entries(o).filter(([k]) => !k.startsWith('//')).map(([k, v]) => [k, isObject(v) ? bare(v) : v]));
const unknownKeys = (value: Record<string, unknown>, path: string, allowed: readonly string[]) =>
  Object.keys(value).filter((k) => !allowed.includes(k)).map((k) => `${path}.${JSON.stringify(k)}: unknown key, expected one of ${allowed.join(', ')}`);

// The errors of each field entry sets, at path; a field it leaves out is no error here.
function fieldErrors(entry: Record<string, unknown>, path: string): string[] {
  const found = unknownKeys(entry, path, FIELDS);
  const { enabled, trigger, at, filter, template, step, activeHours, maxRunsPerWindow } = entry;
  if (enabled !== undefined && typeof enabled !== 'boolean') found.push(`${path}.enabled: must be true or false`);
  if (trigger !== undefined && !TRIGGER_KINDS.includes(trigger as TriggerKind)) found.push(`${path}.trigger: must be one of ${TRIGGER_KINDS.join(', ')}`);
  if (at !== undefined && !(typeof at === 'string' && AT.test(at))) found.push(`${path}.at: ${AT_RULE}`);
  if (filter !== undefined) {
    if (!isObject(filter)) found.push(`${path}.filter: must be an object`);
    else {
      found.push(...unknownKeys(filter, `${path}.filter`, FILTER_KEYS));
      for (const key of FILTER_KEYS) {
        const names = filter[key];
        if (names === undefined) continue;
        if (!Array.isArray(names) || names.length < 1 || names.length > MAX_FILTER || !names.every((n) => typeof n === 'string' && FILTER_NAME.test(n)) || new Set(names).size !== names.length) {
          found.push(`${path}.filter.${key}: must be a list of 1 to ${MAX_FILTER} different names, each 1 to 255 characters without a control or format character (but a zero-width joiner inside it) or a space at either end`);
        }
      }
    }
  }
  if (template !== undefined && !(typeof template === 'string' && TEMPLATE_ID.test(template))) found.push(`${path}.template: must be a flow template id`);
  if (step !== undefined && !(typeof step === 'string' && STEP_ID.test(step))) found.push(`${path}.step: must be a step id`);
  if (activeHours !== undefined && !(typeof activeHours === 'string' && HOURS.test(activeHours) && activeHours.slice(0, 5) !== activeHours.slice(6))) {
    found.push(`${path}.activeHours: must be a window of local time as HH:MM-HH:MM, its start and end different`);
  }
  if (maxRunsPerWindow !== undefined) {
    if (!isObject(maxRunsPerWindow)) found.push(`${path}.maxRunsPerWindow: must be an object`);
    else {
      found.push(...unknownKeys(maxRunsPerWindow, `${path}.maxRunsPerWindow`, Object.keys(RANGE)));
      for (const [key, range] of Object.entries(RANGE)) {
        if (!isWhole(maxRunsPerWindow[key], range)) found.push(`${path}.maxRunsPerWindow.${key}: must be a whole number from ${range[0]} to ${range[1]}`);
      }
    }
  }
  return found;
}

// Whether the configured providers report spec.trigger; schedules come from the watcher's clock.
export function eventSupport(spec: TriggerSpec, providers: EventProviders): { supported: boolean; reason: string | null } {
  if (spec.trigger === 'schedule') return { supported: true, reason: null };
  const capability = REPORTED_BY[spec.trigger];
  if (supportsEvent(capability, providers[capability], spec.trigger)) return { supported: true, reason: null };
  return { supported: false, reason: `the ${capability} provider ${providers[capability]} does not report ${spec.trigger}` };
}

// The structural errors of a merged trigger at path, independent of whether the configured provider reports its event.
export function triggerShapeErrors(spec: unknown, path: string): string[] {
  if (!isObject(spec)) return [`${path}: must be an object`];
  const found = fieldErrors(spec, path);
  for (const key of REQUIRED) if (spec[key] === undefined) found.push(`${path}.${key}: required`);
  if (found.length) return found;
  const { trigger, at, filter } = spec as TriggerSpec;
  if (trigger === 'schedule') {
    if (at === undefined) found.push(`${path}.at: required for a schedule trigger`);
    if (filter !== undefined) found.push(`${path}.filter: a schedule trigger takes none`);
    return found;
  }
  if (at !== undefined) found.push(`${path}.at: only for a schedule trigger`);
  // Without labels an issue.labeled trigger would start a run for every labeled issue.
  if (trigger === 'issue.labeled' && filter?.labels === undefined) found.push(`${path}.filter.labels: required for an issue.labeled trigger`);
  if (trigger === 'issue.labeled' && filter?.branches !== undefined) found.push(`${path}.filter.branches: only for a pr.merged trigger`);
  return found;
}

// The errors of a merged trigger at path: each field, the fields its kind needs and takes, and an event the provider that would
// report it does not declare (fail closed).
export function validateTrigger(spec: unknown, path: string, providers: EventProviders): string[] {
  const found = triggerShapeErrors(spec, path);
  if (found.length) return found;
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

// The errors of a project config's change to trigger prior at path: it may switch it off, name a later or rarer time, drop names
// from a filter list or add a list, narrow activeHours, and lower runs or raise minutes of maxRunsPerWindow.
function widening(prior: TriggerSpec, given: Partial<TriggerSpec>, path: string): string[] {
  const found: string[] = [];
  if (given.enabled === true) found.push(`${path}.enabled: a project config may only switch a trigger off; switch it on in the user or local config`);
  for (const key of ['trigger', 'template', 'step'] as const) {
    if (given[key] !== undefined && given[key] !== prior[key]) found.push(`${path}.${key}: a project config may not change it; set it in the user or local config`);
  }
  if (given.at !== undefined && prior.at === undefined) found.push(`${path}.at: only for a schedule trigger`);
  else if (given.at !== undefined && prior.at !== undefined && sooner(given.at, prior.at)) found.push(`${path}.at: ${given.at} is earlier or more often than ${prior.at} from the layers before it; a project config may only name a later or rarer time`);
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
// list by list; one that changes its kind drops the fields the new kind does not take. A trigger switched off stays off. A new trigger,
// from the user or local config only, names enabled, trigger and template.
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
    errors.push(...bad);
    const prior = Object.hasOwn(triggers, name) ? triggers[name] : undefined;
    // Off wins on every path: an entry refused for another field still switches its trigger off.
    const off = () => { if (prior && entry['enabled'] === false) triggers[name] = { ...prior, enabled: false }; };
    if (bad.length) { off(); continue; }
    const given = entry as Partial<TriggerSpec>;
    if (!prior) {
      if (layer === 'project') { errors.push(`${at}: a project config may not add a trigger; add it in the user or local config`); continue; }
      const missing = REQUIRED.filter((key) => given[key] === undefined);
      if (missing.length) { errors.push(...missing.map((key) => `${at}.${key}: required for a new trigger`)); continue; }
      triggers[name] = structuredClone(given) as TriggerSpec;
      continue;
    }
    if (layer === 'project') {
      const wider = widening(prior, given, at);
      if (wider.length) { errors.push(...wider); off(); continue; }
    }
    const filter = prior.filter || given.filter ? { ...prior.filter, ...given.filter } : undefined;
    const merged: TriggerSpec = structuredClone({ ...prior, ...given, ...(filter ? { filter } : {}), enabled: prior.enabled && (given.enabled ?? true) });
    if (given.trigger !== undefined && given.trigger !== prior.trigger) {
      if (merged.trigger !== 'schedule' && given.at === undefined) delete merged.at;
      if (merged.trigger === 'schedule' && given.filter === undefined) delete merged.filter;
      if (merged.trigger === 'issue.labeled' && given.filter?.branches === undefined) delete merged.filter?.branches;
    }
    triggers[name] = merged;
  }
  return { triggers, errors };
}

// The default triggers, the default layer's: the ready label starts flow.defaultTemplate, the shape label builtin/shape. The watcher's
// labelled-issue read starts them (watcher/issues.mts), which the worker cap and limits pace, so a layer sets only their switch and
// activeHours; their event, label and template come from labels and flow.defaultTemplate, each set in one place.
export const DEFAULT_TRIGGERS = ['ready', 'shape'] as const;
const DEFAULT_FIELDS = ['enabled', 'activeHours'];
const BOUND: Record<string, string> = { trigger: 'is issue.labeled', filter: 'comes from labels.ready or labels.shape', template: 'comes from flow.defaultTemplate for ready and is builtin/shape for shape', step: 'is the template\'s entry', maxRunsPerWindow: 'is the worker cap and limits\'' };
// Each starts on: resolveConfig switches off the ones no layer switches (defaultsOff), so this layer's on is no off vote under mergeTriggers.
export function defaultTriggers(labels: { ready: string; shape: string }, template: string): Record<string, TriggerSpec> {
  return {
    ready: { enabled: true, trigger: 'issue.labeled', filter: { labels: [labels.ready] }, template },
    shape: { enabled: true, trigger: 'issue.labeled', filter: { labels: [labels.shape] }, template: 'builtin/shape' },
  };
}
// The errors of a layer's flow.triggers (override) at path against the default triggers: a field of one besides its switch and
// activeHours. The names whose switch it sets go into switched.
export function defaultTriggerErrors(override: unknown, path: string, switched: Set<string>): string[] {
  if (!isObject(override)) return [];
  const found: string[] = [];
  for (const name of DEFAULT_TRIGGERS) {
    const entry = override[name];
    if (!isObject(entry)) continue;
    if (typeof entry['enabled'] === 'boolean') switched.add(name);
    for (const key of Object.keys(entry).filter((k) => !DEFAULT_FIELDS.includes(k) && !k.startsWith('//'))) {
      found.push(`${path}.${name}.${key}: a default trigger takes only enabled and activeHours; its ${key} ${BOUND[key] ?? 'is not a trigger field'}`);
    }
  }
  return found;
}

// Whether now lies in the trigger's activeHours, the watcher machine's local time; always without any.
export const inActiveHours = (spec: TriggerSpec, now: Date): boolean => spec.activeHours === undefined || inHours(spec.activeHours, now);

// Whether the trigger may start another run now: fewer than maxRunsPerWindow.runs of its recent starts lie in the minutes before now,
// a start exactly that long ago outside them; always without a maximum.
export function withinRunWindow(spec: TriggerSpec, recent: readonly Date[], now: Date): boolean {
  if (!spec.maxRunsPerWindow) return true;
  const end = now.getTime(), start = end - spec.maxRunsPerWindow.minutes * 60_000;
  return recent.filter((t) => t.getTime() > start && t.getTime() <= end).length < spec.maxRunsPerWindow.runs;
}

export const TRIGGERS_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  patternProperties: {
    '^//': {},
    [TRIGGER_NAME.source]: {
      type: 'object',
      description: 'Definition of one declarative flow trigger.',
      additionalProperties: false,
      patternProperties: { '^//': {} },
      properties: {
        enabled: { type: 'boolean', description: 'true switches the trigger on; off in an earlier layer wins.' },
        trigger: { enum: [...TRIGGER_KINDS], description: 'The event kind that fires this trigger.' },
        at: { type: 'string', pattern: AT.source, description: `Schedule time (${AT_RULE}).` },
        filter: {
          type: 'object',
          additionalProperties: false,
          patternProperties: { '^//': {} },
          properties: {
            labels: { type: 'array', minItems: 1, maxItems: MAX_FILTER, uniqueItems: true, items: { type: 'string', pattern: FILTER_NAME.source }, description: 'Issue labels that match issue.labeled events.' },
            branches: { type: 'array', minItems: 1, maxItems: MAX_FILTER, uniqueItems: true, items: { type: 'string', pattern: FILTER_NAME.source }, description: 'Target branch names that match pr.merged events.' },
          },
          description: 'Event filters for issue.labeled or pr.merged.',
        },
        template: { type: 'string', pattern: TEMPLATE_ID.source, description: 'Flow template id to run.' },
        step: { type: 'string', pattern: STEP_ID.source, description: 'Optional step id to start at.' },
        activeHours: { type: 'string', pattern: HOURS.source, description: 'Local time window as HH:MM-HH:MM.' },
        maxRunsPerWindow: {
          type: 'object',
          description: 'Rate limit for how many runs this trigger may start within a rolling window.',
          additionalProperties: false,
          required: ['runs', 'minutes'],
          properties: {
            runs: { type: 'integer', minimum: RANGE.runs[0], maximum: RANGE.runs[1], description: 'Maximum runs allowed in the window.' },
            minutes: { type: 'integer', minimum: RANGE.minutes[0], maximum: RANGE.minutes[1], description: 'Rolling window length in minutes.' },
          },
        },
      },
    },
  },
  description: 'Named declarative flow triggers merged across user, local and project layers (off wins; project config only narrows).',
} as const;
