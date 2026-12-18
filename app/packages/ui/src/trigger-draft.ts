import type { ConfigScope } from '@cedarloom/core';
import type { Api } from './api.ts';
import { cloneQuery } from './config-clone.ts';
import { refusalText } from './load.tsx';
import type { components } from './openapi.d.ts';

export type TriggerList = components['schemas']['TriggerList'];
export type TriggerRow = TriggerList['triggers'][number];
export type TriggerKind = TriggerRow['trigger'];
export type TriggerPutBody = components['schemas']['TriggerPutBody'];
export type TriggerTestResult = components['schemas']['TriggerTestResult'];
export type TriggerRunResult = components['schemas']['TriggerRunResult'];

/** Supported trigger event kinds offered by the editor. */
export const TRIGGER_KINDS: readonly TriggerKind[] = ['schedule', 'issue.labeled', 'pr.merged'];

/** Form state for adding or editing a flow trigger definition or project override. */
export interface TriggerDraft {
  isNew: boolean;
  // A default trigger (ready, shape): a layer sets only its switch and activeHours.
  builtin: boolean;
  name: string;
  scope: ConfigScope;
  enabled: boolean;
  trigger: TriggerKind;
  template: string;
  step: string;
  at: string;
  labels: string;
  branches: string;
  activeHours: string;
  timezone: string;
  runs: string;
  minutes: string;
}

const NAME_RE = /^[a-z][a-z0-9-]{0,62}[a-z0-9]$/;
const linesOf = (items: readonly string[] | undefined): string => (items ?? []).join('\n');
const splitLines = (raw: string): string[] =>
  raw
    .split('\n')
    .map((part) => part.trim())
    .filter((part) => part !== '');

/** Initial draft for creating a new trigger, pre-filling `template` when filtered. */
export const emptyDraft = (template = 'builtin/default', scope: ConfigScope = 'user'): TriggerDraft => ({
  isNew: true,
  builtin: false,
  name: '',
  scope: scope === 'project' ? 'user' : scope,
  enabled: true,
  trigger: 'schedule',
  template,
  step: '',
  at: 'Mon 04:00',
  labels: '',
  branches: '',
  activeHours: '',
  timezone: '',
  runs: '',
  minutes: '',
});

/** Validation error message keys returned by `buildPutBody`. */
type DraftErrorKey =
  'ui.triggers.err.name' | 'ui.triggers.err.window' | 'ui.triggers.err.project-empty' | 'ui.triggers.err.template';

/** Shared TanStack Query key for `/api/triggers` in `clone` (or user-only when undefined). */
export const triggersQueryKey = (clone: string | undefined): readonly ['triggers', 'list', string | null] => [
  'triggers',
  'list',
  clone ?? null,
];

/** Draft populated from an existing trigger row for editing in `scope`. Project scope starts empty so only newly entered
 * narrowing fields are written and `enabled` defaults to true (disable switch off). */
export const draftFromRow = (row: TriggerRow, scope: ConfigScope): TriggerDraft => {
  const full: TriggerDraft = {
    isNew: false,
    builtin: row.builtin,
    name: row.name,
    scope,
    enabled: row.enabled,
    trigger: row.trigger,
    template: row.template,
    step: row.step ?? '',
    at: row.at ?? '',
    labels: linesOf(row.filter?.labels),
    branches: linesOf(row.filter?.branches),
    activeHours: row.activeHours ?? '',
    timezone: row.timezone ?? '',
    runs: row.maxRunsPerWindow === null ? '' : String(row.maxRunsPerWindow.runs),
    minutes: row.maxRunsPerWindow === null ? '' : String(row.maxRunsPerWindow.minutes),
  };
  return scope === 'project'
    ? {
        ...full,
        enabled: true,
        step: '',
        at: '',
        labels: '',
        branches: '',
        activeHours: '',
        timezone: '',
        runs: '',
        minutes: '',
      }
    : full;
};

/** Switches the edit draft to `next`, reusing any previously edited draft for that scope or rebuilding from `sourceRow`. */
export const switchDraftScope = (
  draft: TriggerDraft,
  sourceRow: TriggerRow | null,
  next: ConfigScope,
  saved?: Partial<Record<ConfigScope, TriggerDraft>>,
): TriggerDraft => saved?.[next] ?? (sourceRow !== null ? draftFromRow(sourceRow, next) : { ...draft, scope: next });

/** Filters `triggers` to those targeting `template` when `template` is set. */
export const filterByTemplate = (triggers: readonly TriggerRow[], template: string | undefined): TriggerRow[] =>
  template === undefined || template === '' ? [...triggers] : triggers.filter((row) => row.template === template);

/** Human-readable summary of a trigger's event filter, or null when absent. */
export const formatFilter = (filter: TriggerRow['filter']): string | null => {
  if (filter === null) return null;
  const parts: string[] = [];
  if (filter.labels !== undefined && filter.labels.length > 0) parts.push(`labels: ${filter.labels.join(', ')}`);
  if (filter.branches !== undefined && filter.branches.length > 0)
    parts.push(`branches: ${filter.branches.join(', ')}`);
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

const parseFilter = (draft: TriggerDraft): { labels?: string[]; branches?: string[] } | undefined => {
  const labels = splitLines(draft.labels);
  const branches = splitLines(draft.branches);
  if (labels.length === 0 && branches.length === 0) return undefined;
  return { ...(labels.length > 0 ? { labels } : {}), ...(branches.length > 0 ? { branches } : {}) };
};

const buildProjectBody = (
  draft: TriggerDraft,
  filter: { labels?: string[]; branches?: string[] } | undefined,
  maxRunsPerWindow: { runs: number; minutes: number } | undefined,
): { ok: true; body: TriggerPutBody } | { ok: false; errorKey: DraftErrorKey } => {
  const at = draft.at.trim();
  const activeHours = draft.activeHours.trim();
  const body: TriggerPutBody = {
    scope: 'project',
    ...(!draft.enabled ? { enabled: false as const } : {}),
    ...(at !== '' ? { at } : {}),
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

// A default trigger's override: its switch and active hours alone, which is all a layer may set on it.
const builtinBody = (
  draft: TriggerDraft,
): { ok: true; body: TriggerPutBody } | { ok: false; errorKey: DraftErrorKey } => {
  if (draft.scope === 'project') return buildProjectBody(draft, undefined, undefined);
  const activeHours = draft.activeHours.trim();
  return {
    ok: true,
    body: { scope: draft.scope, enabled: draft.enabled, ...(activeHours !== '' ? { activeHours } : {}) },
  };
};

/** Validates and converts a `TriggerDraft` into the request body for `PUT /api/triggers/:name`. */
export const buildPutBody = (
  draft: TriggerDraft,
): { ok: true; body: TriggerPutBody } | { ok: false; errorKey: DraftErrorKey } =>
  draft.builtin ? builtinBody(draft) : definitionBody(draft);

const definitionBody = (
  draft: TriggerDraft,
): { ok: true; body: TriggerPutBody } | { ok: false; errorKey: DraftErrorKey } => {
  const name = draft.name.trim();
  if (!NAME_RE.test(name)) {
    return { ok: false, errorKey: 'ui.triggers.err.name' };
  }
  const win = parseWindow(draft.runs, draft.minutes);
  if (!win.ok) return win;
  const filter = parseFilter(draft);
  if (draft.scope === 'project') return buildProjectBody(draft, filter, win.value);
  const template = draft.template.trim();
  if (template === '') return { ok: false, errorKey: 'ui.triggers.err.template' };
  const texts: Partial<Record<(typeof TEXT_FIELDS)[number], string>> = {};
  for (const key of TEXT_FIELDS) if (draft[key].trim() !== '') texts[key] = draft[key].trim();
  return {
    ok: true,
    body: {
      scope: draft.scope,
      enabled: draft.enabled,
      trigger: draft.trigger,
      template,
      ...texts,
      ...(filter !== undefined ? { filter } : {}),
      ...(win.value !== undefined ? { maxRunsPerWindow: win.value } : {}),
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
