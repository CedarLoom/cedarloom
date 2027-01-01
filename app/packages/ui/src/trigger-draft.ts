import type { ConfigScope, TriggerOverride } from '@cedarloom/core';
import type { Api } from './api.ts';
import { cloneQuery } from './config-clone.ts';
import { refusalText } from './load.tsx';
import type { components } from './openapi.d.ts';
import type { CandidateItem } from './role-candidates.tsx';
import { isStepFlow, type OneStep, type ReadStep } from './trigger-step.ts';

export type TriggerList = components['schemas']['TriggerList'];
export type TriggerRow = TriggerList['triggers'][number];
export type TriggerPutBody = components['schemas']['TriggerPutBodyInput'];
export type TriggerPreviewBody = components['schemas']['TriggerPreviewBodyInput'];
export type TriggerPreview = components['schemas']['TriggerPreview'];
export type TriggerTestResult = components['schemas']['TriggerTestResult'];
export type TriggerEvent = components['schemas']['TriggerEvents']['events'][number];
export type TriggerRunResult = components['schemas']['TriggerRunResult'];

/** Form state for adding or editing a flow trigger definition or project override. */
export interface TriggerDraft extends OneStep {
  isNew: boolean;
  // A default trigger: outside the project scope its draft holds only what the scope itself sets, blank for what it inherits.
  builtin: boolean;
  name: string;
  scope: ConfigScope;
  // Null where a default trigger's scope inherits the switch.
  enabled: boolean | null;
  trigger: TriggerRow['trigger'];
  flow: string;
  step: string;
  at: string;
  // A merges trigger's count of merges, empty for another.
  count: string;
  // Each filter field the event declares, by its key, with the names it lists.
  filter: Record<string, string[]>;
  activeHours: string;
  timezone: string;
  runs: string;
  minutes: string;
  // The candidates its runs' build steps run on, in order; none: the build role's.
  models: CandidateItem[];
  // The command run in the clone before a run starts, a program and its arguments; user config only.
  precheck: string[];
}

const NO_STEP: OneStep = { run: 'flow', skill: '', text: '', writes: false };

const NAME_RE = /^[a-z][a-z0-9-]{0,62}[a-z0-9]$/;

/** Initial draft for creating a new trigger, pre-filling `flow` when filtered. */
export const emptyDraft = (flow = 'builtin/implement', scope: ConfigScope = 'user'): TriggerDraft => ({
  isNew: true,
  builtin: false,
  name: '',
  scope: scope === 'project' ? 'user' : scope,
  enabled: true,
  trigger: 'schedule',
  flow,
  step: '',
  at: 'Mon 04:00',
  count: '',
  filter: {},
  activeHours: '',
  timezone: '',
  runs: '',
  minutes: '',
  models: [],
  precheck: [],
  ...NO_STEP,
});

/** Validation error message keys returned by `buildPutBody`. */
type DraftErrorKey =
  | 'ui.triggers.err.name'
  | 'ui.triggers.err.window'
  | 'ui.triggers.err.count'
  | 'ui.triggers.err.project-empty'
  | 'ui.triggers.err.flow'
  | 'ui.triggers.err.skill'
  | 'ui.triggers.err.text';

/** The form field a draft error belongs to; `form` for one that belongs to no single field. */
export type DraftField = 'name' | 'flow' | 'step' | 'count' | 'limits' | 'form';
const FIELD_OF: Partial<Record<DraftErrorKey, DraftField>> = {
  'ui.triggers.err.name': 'name',
  'ui.triggers.err.flow': 'flow',
  'ui.triggers.err.skill': 'step',
  'ui.triggers.err.text': 'step',
  'ui.triggers.err.window': 'limits',
  'ui.triggers.err.count': 'count',
};
export const fieldOf = (key: DraftErrorKey): DraftField => FIELD_OF[key] ?? 'form';

/** Shared TanStack Query key for `/api/triggers` in `clone` (or user-only when undefined). */
export const triggersQueryKey = (clone: string | undefined): readonly ['triggers', 'list', string | null] => [
  'triggers',
  'list',
  clone ?? null,
];

// The fields a trigger row and a scope's own entry both name, as the draft holds them: blank for one not set.
type SetFields = {
  [K in 'step' | 'at' | 'count' | 'filter' | 'activeHours' | 'timezone' | 'maxRunsPerWindow' | 'models' | 'precheck']?:
    | TriggerRow[K]
    | TriggerOverride[K];
};
const listsOf = ({ filter, models, precheck }: SetFields) => ({
  filter: Object.fromEntries(Object.entries(filter ?? {}).map(([key, names]) => [key, [...(names ?? [])]])),
  models: (models ?? []).map((m) => ({ agent: m.agent, model: m.model, effort: m.effort ?? null })),
  precheck: [...(precheck ?? [])],
});
const fieldsOf = (set: SetFields) => ({
  step: set.step ?? '',
  at: set.at ?? '',
  count: String(set.count ?? ''),
  activeHours: set.activeHours ?? '',
  timezone: set.timezone ?? '',
  runs: String(set.maxRunsPerWindow?.runs ?? ''),
  minutes: String(set.maxRunsPerWindow?.minutes ?? ''),
  ...listsOf(set),
});

/** Whether the config switches a trigger on, also while the project's work mode holds it. */
export const isSwitchedOn = ({ enabled, workMode }: Pick<TriggerRow, 'enabled' | 'workMode'>): boolean =>
  enabled || workMode !== null;

/** What each config scope sets on one trigger. */
export type TriggerSets = Record<ConfigScope, TriggerOverride>;

/** Draft of an existing trigger row for editing in `scope`. Project scope starts empty so only newly entered narrowing fields are
 * written and `enabled` defaults to true (disable switch off); a default trigger's other scopes start from what `sets` holds. */
export const draftFromRow = (
  row: TriggerRow,
  scope: ConfigScope,
  sets?: TriggerSets | null,
  own: ReadStep | null = null,
): TriggerDraft => {
  const { builtin, name, trigger } = row;
  const head = { isNew: false, builtin, name, scope, trigger, ...(builtin || own === null ? NO_STEP : own.step) };
  if (scope === 'project') return { ...head, enabled: true, flow: row.flow, ...fieldsOf({}) };
  if (!builtin) return { ...head, enabled: isSwitchedOn(row), flow: row.flow, ...fieldsOf(row) };
  const set = sets?.[scope] ?? {};
  return { ...head, enabled: set.enabled ?? null, flow: set.flow ?? '', ...fieldsOf(set) };
};

/** The draft with event `event`: the filter fields it does not declare dropped, a time only for a clock event, and a count only for
 * merges. */
export const withEvent = (draft: TriggerDraft, event: TriggerEvent): TriggerDraft => {
  const declared = new Set(event.filter.map((f) => f.key));
  const clock = event.capability === 'clock';
  return {
    ...draft,
    trigger: event.name,
    filter: Object.fromEntries(Object.entries(draft.filter).filter(([key]) => declared.has(key))),
    at: clock ? draft.at || 'Mon 04:00' : '',
    count: event.name === 'merges' ? draft.count || '10' : '',
  };
};

/** A new trigger's draft with every field of `row`, named `<name>-copy`, switched on, in the user or local config. */
export const duplicateDraft = (row: TriggerRow, scope: ConfigScope, own: ReadStep | null = null): TriggerDraft => ({
  ...draftFromRow(row, scope === 'project' ? 'user' : scope, null, own),
  isNew: true,
  enabled: true,
  name: `${row.name.slice(0, 59)}-copy`,
});

/** The trigger an open form edits: its row, what each scope sets on it, null while unread, which only a default trigger's form needs,
 * and the one-step flow it runs, if any. */
export type TriggerSource = { row: TriggerRow; sets: TriggerSets | null; own: ReadStep | null };

/** The one-step flow a save of the draft replaces: the trigger's, where the draft's scope is the one that names it. Another scope gets a
 * flow of its own, as the trigger's holds for each scope that names it. */
export const replacedStep = (draft: TriggerDraft, source: TriggerSource | null): ReadStep | null =>
  source !== null && source.row.flowLayer === draft.scope ? source.own : null;

/** The draft with run `run`: a pick of a flow starts blank where the draft's is a one-step flow, and a step is only a flow's. */
export const withRun = (draft: TriggerDraft, run: TriggerDraft['run']): TriggerDraft => ({
  ...draft,
  run,
  step: '',
  flow: run === 'flow' && isStepFlow(draft.flow) ? '' : draft.flow,
});

/** Switches the edit draft to `next`, reusing any previously edited draft for that scope or rebuilding from `source`. */
export const switchDraftScope = (
  draft: TriggerDraft,
  source: TriggerSource | null,
  next: ConfigScope,
  saved?: Partial<Record<ConfigScope, TriggerDraft>>,
): TriggerDraft =>
  saved?.[next] ??
  (source !== null ? draftFromRow(source.row, next, source.sets, source.own) : { ...draft, scope: next });

/** Filters `triggers` to those targeting `flow` when `flow` is set. */
export const filterByFlow = (triggers: readonly TriggerRow[], flow: string | undefined): TriggerRow[] =>
  flow === undefined || flow === '' ? [...triggers] : triggers.filter((row) => row.flow === flow);

/** Human-readable summary of a trigger's event filter, or null when absent. */
export const formatFilter = (filter: TriggerRow['filter']): string | null => {
  if (filter === null) return null;
  const parts = Object.entries(filter)
    .filter(([, names]) => names !== undefined && names.length > 0)
    .map(([key, names]) => `${key}: ${(names ?? []).join(', ')}`);
  return parts.length === 0 ? null : parts.join(' | ');
};

/** Human-readable summary of a trigger's rate limit window, or null when unset. */
export const formatWindow = (window: TriggerRow['maxRunsPerWindow']): string | null =>
  window === null ? null : `${String(window.runs)} / ${String(window.minutes)} min`;

const parseWindow = (
  runsRaw: string,
  minutesRaw: string,
): { ok: true; value: { runs: number; minutes: number } | undefined } | { ok: false; errorKey: DraftErrorKey } => {
  const r = runsRaw.trim();
  const m = minutesRaw.trim();
  if (r === '' && m === '') return { ok: true, value: undefined };
  const runs = Number(r);
  const minutes = Number(m);
  if (!Number.isInteger(runs) || runs < 1 || !Number.isInteger(minutes) || minutes < 1) {
    return { ok: false, errorKey: 'ui.triggers.err.window' };
  }
  return { ok: true, value: { runs, minutes } };
};

// A merges trigger's count, 1 to 100; undefined when empty.
const parseCount = (raw: string): { ok: true; value: number | undefined } | { ok: false; errorKey: DraftErrorKey } => {
  const c = raw.trim();
  if (c === '') return { ok: true, value: undefined };
  const count = Number(c);
  return Number.isInteger(count) && count >= 1 && count <= 100
    ? { ok: true, value: count }
    : { ok: false, errorKey: 'ui.triggers.err.count' };
};

type BodyFilter = Record<string, string[]>;
// The filter fields that list a name, trimmed; undefined when none does.
const parseFilter = (draft: TriggerDraft): BodyFilter | undefined => {
  const out: BodyFilter = {};
  for (const [key, list] of Object.entries(draft.filter)) {
    const names = list.map((n) => n.trim()).filter((n) => n !== '');
    if (names.length > 0) out[key] = names;
  }
  return Object.keys(out).length === 0 ? undefined : out;
};

const buildProjectBody = (
  draft: TriggerDraft,
  filter: BodyFilter | undefined,
  maxRunsPerWindow: { runs: number; minutes: number } | undefined,
  count?: number,
): { ok: true; body: TriggerPutBody } | { ok: false; errorKey: DraftErrorKey } => {
  const at = draft.at.trim();
  const activeHours = draft.activeHours.trim();
  const body: TriggerPutBody = {
    scope: 'project',
    ...(draft.enabled === false ? { enabled: false as const } : {}),
    ...(at !== '' ? { at } : {}),
    ...(count !== undefined ? { count } : {}),
    ...(filter !== undefined ? { filter } : {}),
    ...(activeHours !== '' ? { activeHours } : {}),
    ...(maxRunsPerWindow !== undefined ? { maxRunsPerWindow } : {}),
  };
  if (Object.keys(body).length === 1) {
    return { ok: false, errorKey: 'ui.triggers.err.project-empty' };
  }
  return { ok: true, body };
};

// The optional text fields of a full definition, each written only when set.
const TEXT_FIELDS = ['step', 'at', 'activeHours', 'timezone'] as const;

// The events of the default triggers the watcher's own reads start; `cedarloom triggers run` refuses those.
const READ_EVENTS: ReadonlySet<string> = new Set(['issue.labeled', 'pr.needs-care', 'branch.red', 'alert.opened']);

/** Whether `cedarloom triggers run` starts the trigger. */
export const runsByHand = (row: Pick<TriggerRow, 'builtin' | 'trigger'>): boolean =>
  !(row.builtin && READ_EVENTS.has(row.trigger));

// The default triggers whose flow flow.select picks first while no layer sets it.
const PICKED: ReadonlySet<string> = new Set(['implement', 'red-main', 'alerts']);

/** Whether a flow.select rule may pick another flow than the row's. */
export const flowMayDiffer = (row: Pick<TriggerRow, 'builtin' | 'name' | 'flowLayer'>): boolean =>
  row.builtin && row.flowLayer === 'default' && PICKED.has(row.name);

/** Whether the draft is a default run trigger (maintain, backlog and their merges twins): one a layer sets more of than its switch. */
export const isRunDefault = (draft: Pick<TriggerDraft, 'builtin' | 'trigger'>): boolean =>
  draft.builtin && (draft.trigger === 'schedule' || draft.trigger === 'merges');

// The draft's precheck as a trigger takes it, user config only; none where it names none.
const precheckOf = (draft: TriggerDraft): { precheck?: string[] } =>
  draft.scope === 'user' && draft.precheck.length > 0 ? { precheck: [...draft.precheck] } : {};

/** Whether a run trigger takes models of its own: triage and analyze run on the models of their role. */
export const takesModels = ({ name }: Pick<TriggerDraft, 'name'>): boolean => name !== 'triage' && name !== 'analyze';

// The draft's models as a trigger takes them; undefined for none.
const modelsOf = (draft: TriggerDraft) =>
  draft.models.length === 0
    ? undefined
    : draft.models.map((c) => ({ agent: c.agent, model: c.model, ...(c.effort ? { effort: c.effort } : {}) }));

// A default trigger's override: the fields the draft holds, each other one inherited.
const builtinBody = (
  draft: TriggerDraft,
): { ok: true; body: TriggerPutBody } | { ok: false; errorKey: DraftErrorKey } => {
  const win = parseWindow(draft.runs, draft.minutes);
  if (!win.ok) return win;
  const count = parseCount(draft.count);
  if (!count.ok) return count;
  if (draft.scope === 'project') return buildProjectBody(draft, undefined, win.value, count.value);
  const activeHours = draft.activeHours.trim();
  return {
    ok: true,
    body: {
      scope: draft.scope,
      ...(draft.enabled !== null ? { enabled: draft.enabled } : {}),
      ...(draft.flow !== '' ? { flow: draft.flow } : {}),
      ...(activeHours !== '' ? { activeHours } : {}),
      ...runFields(draft, count.value, win.value),
      ...precheckOf(draft),
    },
  };
};

// A run trigger's own fields of draft that are set: its zone, time, count, run limit and models.
const runFields = (
  draft: TriggerDraft,
  count: number | undefined,
  win: { runs: number; minutes: number } | undefined,
) => {
  const at = draft.at.trim();
  const timezone = draft.timezone.trim();
  const models = modelsOf(draft);
  return {
    ...(timezone !== '' ? { timezone } : {}),
    ...(at !== '' ? { at } : {}),
    ...(count !== undefined ? { count } : {}),
    ...(win !== undefined ? { maxRunsPerWindow: win } : {}),
    ...(models !== undefined ? { models } : {}),
  };
};

/** Validates and converts a `TriggerDraft` into the request body for `PUT /api/triggers/:name`. */
export const buildPutBody = (
  draft: TriggerDraft,
): { ok: true; body: TriggerPutBody } | { ok: false; errorKey: DraftErrorKey } =>
  draft.builtin ? builtinBody(draft) : definitionBody(draft);

// The draft's text fields that are not blank, trimmed.
const textsOf = (draft: TriggerDraft): Partial<Record<(typeof TEXT_FIELDS)[number], string>> =>
  Object.fromEntries(TEXT_FIELDS.flatMap((key) => (draft[key].trim() === '' ? [] : [[key, draft[key].trim()]])));

// What a definition runs that the draft leaves blank.
const missingOf = ({ run, skill, text, flow }: TriggerDraft): DraftErrorKey | null => {
  if (run === 'skill' && skill === '') return 'ui.triggers.err.skill';
  if (run === 'instruction' && text.trim() === '') return 'ui.triggers.err.text';
  return flow.trim() === '' ? 'ui.triggers.err.flow' : null;
};

const definitionBody = (
  draft: TriggerDraft,
): { ok: true; body: TriggerPutBody } | { ok: false; errorKey: DraftErrorKey } => {
  const name = draft.name.trim();
  if (!NAME_RE.test(name)) {
    return { ok: false, errorKey: 'ui.triggers.err.name' };
  }
  const win = parseWindow(draft.runs, draft.minutes);
  if (!win.ok) return win;
  const count = parseCount(draft.count);
  if (!count.ok) return count;
  const filter = parseFilter(draft);
  if (draft.scope === 'project') return buildProjectBody(draft, filter, win.value, count.value);
  const missing = missingOf(draft);
  if (missing !== null) return { ok: false, errorKey: missing };
  const models = modelsOf(draft);
  return {
    ok: true,
    body: {
      scope: draft.scope,
      enabled: draft.enabled !== false,
      trigger: draft.trigger,
      flow: draft.flow.trim(),
      ...textsOf(draft),
      ...(count.value !== undefined ? { count: count.value } : {}),
      ...(filter !== undefined ? { filter } : {}),
      ...(win.value !== undefined ? { maxRunsPerWindow: win.value } : {}),
      ...(models !== undefined ? { models } : {}),
      ...precheckOf(draft),
    },
  };
};

type CallResult<T> = { ok: true; data: T } | { ok: false; error: string };

const unwrap = <T>(res: { data?: T | undefined; error?: unknown }): CallResult<T> =>
  res.data === undefined ? { ok: false, error: refusalText(res.error) } : { ok: true, data: res.data };

const callTrigger = async <T>(pending: Promise<{ data?: T | undefined; error?: unknown }>): Promise<CallResult<T>> => {
  try {
    return unwrap<T>(await pending);
  } catch (err) {
    reportError(err);
    return { ok: false, error: refusalText(undefined) };
  }
};

const triggerParams = (name: string, clone: string | undefined) => ({ path: { name }, query: cloneQuery(clone) });

/** Calls `POST /api/triggers/:name/enable` or `/disable`. */
export const toggleTrigger = (
  client: Api,
  clone: string | undefined,
  name: string,
  next: { enabled: boolean; scope: ConfigScope },
): Promise<CallResult<{ effective: boolean }>> => {
  const params = triggerParams(name, clone);
  return callTrigger<{ effective: boolean }>(
    next.enabled
      ? client.POST('/api/triggers/{name}/enable', { params, body: { scope: next.scope } })
      : client.POST('/api/triggers/{name}/disable', { params, body: { scope: next.scope } }),
  );
};

/** Calls `POST /api/triggers/:name/remove`, deleting the trigger's entry from the `scope` config file. */
export const removeTrigger = (
  client: Api,
  clone: string | undefined,
  name: string,
  scope: ConfigScope,
): Promise<CallResult<{ removed: true }>> =>
  callTrigger(client.POST('/api/triggers/{name}/remove', { params: triggerParams(name, clone), body: { scope } }));

/** Calls `POST /api/triggers/:name/test`. */
export const testTrigger = (
  client: Api,
  clone: string | undefined,
  name: string,
): Promise<CallResult<TriggerTestResult>> =>
  callTrigger(client.POST('/api/triggers/{name}/test', { params: triggerParams(name, clone) }));

/** Calls `POST /api/triggers/:name/run`. */
export const runTrigger = (
  client: Api,
  clone: string | undefined,
  name: string,
): Promise<CallResult<TriggerRunResult>> =>
  callTrigger(client.POST('/api/triggers/{name}/run', { params: triggerParams(name, clone) }));

/** Calls `PUT /api/triggers/:name` and returns the refreshed trigger list. */
export const saveTrigger = (
  client: Api,
  clone: string | undefined,
  name: string,
  body: TriggerPutBody,
): Promise<CallResult<TriggerList>> =>
  callTrigger(client.PUT('/api/triggers/{name}', { params: triggerParams(name, clone), body }));

/** The draft as `POST /api/triggers/preview` takes it: a full definition, whatever its name; null for a project override, a default
 * trigger, or a draft not yet complete. */
export const previewBody = (draft: TriggerDraft): TriggerPreviewBody | null => {
  if (draft.builtin || draft.scope === 'project') return null;
  // What it matches does not hang on the one step, whose flow is written only by a save.
  const flow = draft.run === 'flow' ? draft.flow : 'preview';
  const built = buildPutBody({ ...draft, name: 'preview', scope: 'user', run: 'flow', flow });
  if (!built.ok || !('trigger' in built.body)) return null;
  const { scope: _, ...definition } = built.body;
  return definition;
};
