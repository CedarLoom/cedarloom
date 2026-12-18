import { FlowShow, type JsonValue } from '@cedarloom/core';
import type { Api } from './api.ts';
import { cloneQuery } from './config-clone.ts';
import type { FlowStep } from './flow-layout.ts';
import { refusalText } from './load.tsx';
import type { components } from './openapi.d.ts';

export type FlowShowResult = components['schemas']['FlowShowResult'];
export type FlowTemplate = FlowShowResult['template'];
export type FlowPreview = components['schemas']['FlowPreviewResult'];
type FlowSave = components['schemas']['FlowSaveResult'];
export type FlowCatalog = components['schemas']['FlowCatalog'];
export type FlowScope = 'user' | 'project';
export type KnownModels = components['schemas']['AgentSetup']['knownModels'];

export interface FlowDraft {
  template: FlowTemplate;
  scope: FlowScope;
  expect: string;
  readOnly: boolean;
  dirty: boolean;
}

export const STEP_KINDS = ['agent', 'script', 'gate', 'terminal', 'parallel', 'fanOut', 'merge'] as const;
export const WRITE_ACCESS = ['read-only', 'workspace'] as const;
export const GATE_KINDS = ['owner', 'checks', 'review', 'spec'] as const;
export const TERMINAL_OUTCOMES = [
  'done',
  'merged',
  'stopped',
  'failed',
  'escalated',
  'proposals-only',
  'refine',
] as const;
export const RISK_CLASSES = ['routine', 'elevated', 'critical'] as const;

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const cloneTemplate = (template: FlowTemplate): FlowTemplate => structuredClone(template);

/** Builds an editable or read-only draft from a `GET /api/flows/show` answer. */
export const draftFromShown = (shown: FlowShowResult): FlowDraft => ({
  template: cloneTemplate(shown.template),
  scope: shown.layer === 'project' ? 'project' : 'user',
  expect: shown.planHash,
  readOnly: shown.layer === 'builtin',
  dirty: false,
});

/** Duplicates a template (such as a builtin starter) into a new editable draft with `expect: 'none'`. */
export const duplicateDraft = (shown: FlowShowResult, scope: FlowScope, copyName: string): FlowDraft => {
  const base = shown.id.replace(/^builtin\//, '');
  return {
    template: { ...cloneTemplate(shown.template), id: `${base}-copy`.slice(0, 64), name: copyName },
    scope,
    expect: 'none',
    readOnly: false,
    dirty: true,
  };
};

/** Creates a minimal valid new draft with `expect: 'none'`. */
export const newDraft = (scope: FlowScope, name: string, id = 'custom-flow'): FlowDraft => ({
  template: {
    schemaVersion: 1,
    id,
    name,
    description: '',
    entry: 'start',
    steps: [{ id: 'start', kind: 'terminal', writeAccess: 'read-only', outcome: 'done' }],
  },
  scope,
  expect: 'none',
  readOnly: false,
  dirty: true,
});

const renameTarget = (step: FlowStep, oldId: string, nextId: string): FlowStep => {
  const raw = step['transitions'];
  const entries = isRecord(raw) ? Object.entries(raw) : [];
  const hasTransition = entries.some(([, target]) => target === oldId);
  const hasFrom = step.kind === 'merge' && step['from'] === oldId;
  if (!hasTransition && !hasFrom) return step;
  const patch: Record<string, unknown> = {};
  if (hasTransition) patch['transitions'] = Object.fromEntries(entries.map(([k, v]) => [k, v === oldId ? nextId : v]));
  if (hasFrom) patch['from'] = nextId;
  return Object.assign({}, step, patch);
};

const REQUIRED_STEP_KEYS = new Set(['id', 'kind', 'writeAccess']);
const KIND_FIELDS: Record<string, readonly string[]> = {
  agent: ['role', 'modelRole', 'agent', 'model', 'effort', 'skill', 'prompt', 'transitions'],
  script: ['role', 'scriptId', 'args', 'transitions'],
  gate: ['role', 'gateKind', 'transitions'],
  terminal: ['role', 'outcome'],
  parallel: ['role', 'branches', 'transitions'],
  fanOut: ['role', 'skill', 'prompt', 'targets', 'transitions'],
  merge: ['role', 'from', 'strategy', 'skill', 'prompt', 'transitions'],
};

const pruneKindFields = (step: FlowStep, kind: string): FlowStep => {
  const allowed = new Set([...REQUIRED_STEP_KEYS, ...(KIND_FIELDS[kind] ?? [])]);
  const next: FlowStep = { id: step.id, kind, writeAccess: step.writeAccess };
  for (const [key, value] of Object.entries(step)) {
    if (!REQUIRED_STEP_KEYS.has(key) && allowed.has(key)) next[key] = value;
  }
  if (kind === 'terminal') {
    next.writeAccess = 'read-only';
    if (typeof next['outcome'] !== 'string') next['outcome'] = 'done';
  } else if (kind === 'gate') {
    next.writeAccess = 'read-only';
    if (!isRecord(next['transitions'])) next['transitions'] = {};
  } else if (!isRecord(next['transitions'])) {
    next['transitions'] = {};
  }
  return next;
};

const stripEmpty = (step: FlowStep, patch: Record<string, unknown>): FlowStep => {
  const next: FlowStep = { ...step };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined || value === '') {
      if (!REQUIRED_STEP_KEYS.has(key)) delete next[key];
    } else {
      next[key] = value;
    }
  }
  const nextKind = patch['kind'];
  return typeof nextKind === 'string' && nextKind !== step.kind ? pruneKindFields(next, nextKind) : next;
};

/** Whether `nextId` is non-empty and unused by any other step in `template`. */
export const canRenameStep = (template: FlowTemplate, oldId: string, nextId: string): boolean => {
  const trimmed = nextId.trim();
  return trimmed !== '' && (trimmed === oldId || !template.steps.some((step) => step.id === trimmed));
};

/** Returns a new template with `stepId` patched; rejects empty or duplicate renames and rewires references. */
export const updateStep = (template: FlowTemplate, stepId: string, patch: Record<string, unknown>): FlowTemplate => {
  const rawId = patch['id'];
  const wantsRename = typeof rawId === 'string';
  const nextId = wantsRename ? rawId.trim() : stepId;
  if (wantsRename && !canRenameStep(template, stepId, nextId)) return template;
  const safePatch = wantsRename ? { ...patch, id: nextId } : patch;
  const renamed = nextId !== stepId;
  const steps = template.steps.map((step) => {
    const updated = step.id === stepId ? stripEmpty(step, safePatch) : step;
    return renamed ? renameTarget(updated, stepId, nextId) : updated;
  });
  return { ...template, entry: renamed && template.entry === stepId ? nextId : template.entry, steps };
};

/** Adds a new agent step with a unique id. */
export const addStep = (template: FlowTemplate, id: string): FlowTemplate => ({
  ...template,
  steps: [...template.steps, { id, kind: 'agent', writeAccess: 'read-only', transitions: {} }],
});

const dropTarget = (step: FlowStep, stepId: string): FlowStep => {
  const raw = step['transitions'];
  if (!isRecord(raw)) return step;
  return Object.assign({}, step, {
    transitions: Object.fromEntries(Object.entries(raw).filter(([, v]) => v !== stepId)),
  });
};

/** Removes a step and drops transitions targeting it. */
export const removeStep = (template: FlowTemplate, stepId: string): FlowTemplate => {
  const steps = template.steps.filter((step) => step.id !== stepId).map((step) => dropTarget(step, stepId));
  return { ...template, entry: template.entry === stepId ? (steps[0]?.id ?? '') : template.entry, steps };
};

/** Moves `stepId` directly before `targetId` (or to the end when `targetId` is `null`) in `template.steps`. */
export const reorderStep = (template: FlowTemplate, stepId: string, targetId: string | null): FlowTemplate => {
  if (stepId === targetId) return template;
  const from = template.steps.findIndex((s) => s.id === stepId);
  if (from === -1) return template;
  const moved = template.steps[from];
  if (moved === undefined) return template;
  const rest = template.steps.filter((_, i) => i !== from);
  const at = targetId === null ? rest.length : rest.findIndex((s) => s.id === targetId);
  if (at === -1 || at === from) return template;
  rest.splice(at, 0, moved);
  return { ...template, steps: rest };
};

/** Shifts `stepId` one slot earlier (`-1`) or later (`1`) within `columnIds` (or `template.steps` when omitted). */
export const shiftStep = (
  template: FlowTemplate,
  stepId: string,
  delta: -1 | 1,
  columnIds?: readonly string[],
): FlowTemplate => {
  const ids = columnIds ?? template.steps.map((s) => s.id);
  const pos = ids.indexOf(stepId);
  const neighborId = pos === -1 ? undefined : ids[pos + delta];
  if (neighborId === undefined) return template;
  const from = template.steps.findIndex((s) => s.id === stepId);
  const to = template.steps.findIndex((s) => s.id === neighborId);
  if (from === -1 || to === -1) return template;
  const steps = [...template.steps];
  const [moved, neighbor] = [steps[from], steps[to]];
  if (moved === undefined || neighbor === undefined) return template;
  steps[from] = neighbor;
  steps[to] = moved;
  return { ...template, steps };
};

const TRANSITION_OUTCOMES = ['ok', 'fail', 'findings', 'approved', 'rejected', 'escalated', 'retry'] as const;
const AGGREGATE_OUTCOMES = ['ok', 'fail'] as const;

const pickOutcome = (used: ReadonlySet<string>, kind: string): string | null => {
  const allowed = kind === 'parallel' || kind === 'fanOut' ? AGGREGATE_OUTCOMES : TRANSITION_OUTCOMES;
  return allowed.find((name) => !used.has(name)) ?? null;
};

/** Adds a transition from `fromId` to `toId` using the next unused schema outcome, ignoring terminals, duplicates, or full maps. */
export const connectStep = (template: FlowTemplate, fromId: string, toId: string): FlowTemplate => {
  const src = template.steps.find((s) => s.id === fromId);
  const dst = template.steps.find((s) => s.id === toId);
  if (src === undefined || dst === undefined || src.kind === 'terminal') return template;
  const raw = src['transitions'];
  const current: Record<string, unknown> = isRecord(raw) ? raw : {};
  if (Object.values(current).includes(toId)) return template;
  const outcome = pickOutcome(new Set(Object.keys(current)), src.kind);
  return outcome === null ? template : setTransition(template, fromId, outcome, toId);
};

/** Sets or removes (`target === ''`) a transition on `stepId`. */
export const setTransition = (
  template: FlowTemplate,
  stepId: string,
  outcome: string,
  target: string,
): FlowTemplate => {
  const trimmed = outcome.trim();
  if (trimmed === '') return template;
  const steps = template.steps.map((step) => {
    if (step.id !== stepId) return step;
    const raw = step['transitions'];
    const next: Record<string, unknown> = isRecord(raw) ? { ...raw } : {};
    if (target === '') delete next[trimmed];
    else next[trimmed] = target;
    return Object.assign({}, step, { transitions: next });
  });
  return { ...template, steps };
};

/** Updates top-level template metadata (`id`, `name`, `description`, `entry`). */
export const updateMeta = (
  template: FlowTemplate,
  patch: Partial<Pick<FlowTemplate, 'id' | 'name' | 'description' | 'entry'>>,
): FlowTemplate => ({ ...template, ...patch });

/** Updates a numeric gate field under `template.gates[risk]`. */
export const updateGate = (
  template: FlowTemplate,
  risk: (typeof RISK_CLASSES)[number],
  field: 'review' | 'fixRounds',
  value: number | undefined,
): FlowTemplate => {
  const raw = template['gates'];
  const gates: Record<string, unknown> = isRecord(raw) ? { ...raw } : {};
  const existing = gates[risk];
  const entry: Record<string, unknown> = isRecord(existing) ? { ...existing } : {};
  if (value === undefined || Number.isNaN(value)) delete entry[field];
  else entry[field] = value;
  if (Object.keys(entry).length === 0) delete gates[risk];
  else gates[risk] = entry;
  const next: FlowTemplate = { ...template };
  if (Object.keys(gates).length === 0) delete next['gates'];
  else next['gates'] = gates;
  return next;
};

/** Parses raw JSON edited in the `Definition` tab into a `FlowTemplate` shape. */
export const parseDefinitionJson = (
  raw: string,
): { ok: true; template: FlowTemplate } | { ok: false; error: string } => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Invalid JSON.' };
  }
  const checked = FlowShow.shape.template.safeParse(parsed);
  if (!checked.success) return { ok: false, error: checked.error.issues[0]?.message ?? 'Invalid flow template.' };
  return { ok: true, template: checked.data };
};

const toJsonValue = (value: unknown): JsonValue => {
  if (value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean')
    return value;
  if (Array.isArray(value)) return value.map(toJsonValue);
  if (isRecord(value)) {
    const out: Record<string, JsonValue> = {};
    for (const [k, v] of Object.entries(value)) if (v !== undefined) out[k] = toJsonValue(v);
    return out;
  }
  return null;
};

const toBodyTemplate = (template: FlowTemplate): Record<string, JsonValue> => {
  const out: Record<string, JsonValue> = {};
  for (const [k, v] of Object.entries(template)) if (v !== undefined) out[k] = toJsonValue(v);
  return out;
};

type ApiOutcome<T> = { ok: true; data: T } | { ok: false; error: string; code?: string };

/** Minimal POST surface needed by `previewFlow` and `saveFlow`. */
type FlowClient = Pick<Api, 'POST'>;

const unwrap = <T>(
  res: { data: T; error?: undefined } | { data?: undefined; error: components['schemas']['Refusal'] },
): ApiOutcome<T> =>
  res.error === undefined
    ? { ok: true, data: res.data }
    : { ok: false, error: refusalText(res.error), code: res.error.code };

const callFlow = async <T>(
  run: () => Promise<{ data: T; error?: undefined } | { data?: undefined; error: components['schemas']['Refusal'] }>,
): Promise<ApiOutcome<T>> => {
  try {
    return unwrap(await run());
  } catch (error) {
    reportError(error);
    return { ok: false, error: refusalText(undefined) };
  }
};

/** Calls `POST /api/flows/preview` with the draft template and scope. */
export const previewFlow = (
  client: FlowClient,
  clone: string | undefined,
  draft: FlowDraft,
): Promise<ApiOutcome<FlowPreview>> =>
  callFlow(() =>
    client.POST('/api/flows/preview', {
      params: { query: cloneQuery(clone) },
      body: { scope: draft.scope, template: toBodyTemplate(draft.template) },
    }),
  );

/** Calls `POST /api/flows/save` with `expect` `planHash` (or `'none'`), returning typed refusal info on conflict. */
export const saveFlow = (
  client: FlowClient,
  clone: string | undefined,
  draft: FlowDraft,
): Promise<ApiOutcome<FlowSave>> =>
  callFlow(() =>
    client.POST('/api/flows/save', {
      params: { query: cloneQuery(clone) },
      body: { scope: draft.scope, expect: draft.expect, template: toBodyTemplate(draft.template) },
    }),
  );
