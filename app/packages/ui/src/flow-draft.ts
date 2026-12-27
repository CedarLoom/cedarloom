import { ChoiceRisk, FlowShow, type JsonValue } from '@cedarloom/core';
import type { Api } from './api.ts';
import { cloneQuery } from './config-clone.ts';
import { type FlowStep, freeOutcomes, stepField, transitionsOf } from './flow-step.ts';
import { refusalText } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';

export type FlowShowResult = components['schemas']['FlowShowResult'];
export type FlowUses = FlowShowResult['usedBy'];
export type FlowTemplate = FlowShowResult['template'];
export type FlowPreview = components['schemas']['FlowPreviewResult'];
type FlowSave = components['schemas']['FlowSaveResult'];
type FlowDelete = components['schemas']['FlowDeleteResult'];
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

/** What the live check and a save send of a draft, a template's or a chain's. */
export type SentDraft = Omit<FlowDraft, 'template'> & { template: object };

/** The palette's groups: the steps that run something, then the control steps around them. */
export const STEP_GROUPS = {
  steps: ['script', 'skill', 'instruction'],
  control: ['gate', 'parallel', 'fanOut', 'merge', 'end'],
} as const;
export const STEP_KINDS = [...STEP_GROUPS.steps, ...STEP_GROUPS.control] as const;
/** The message of each step kind's name, and of each palette group's. */
export const KIND_LABELS = {
  script: 'ui.flows.kind.script',
  skill: 'ui.flows.kind.skill',
  instruction: 'ui.flows.kind.instruction',
  gate: 'ui.flows.kind.gate',
  parallel: 'ui.flows.kind.parallel',
  fanOut: 'ui.flows.kind.fanOut',
  merge: 'ui.flows.kind.merge',
  end: 'ui.flows.kind.end',
} as const satisfies Record<(typeof STEP_KINDS)[number], string>;
export const GROUP_LABELS = { steps: 'ui.flows.palette.steps', control: 'ui.flows.palette.control' } as const;
/** Whether the format knows a step's kind. */
export const isKind = (kind: string): kind is keyof typeof KIND_LABELS => Object.hasOwn(KIND_LABELS, kind);
/** The name of a step's kind as the editor shows it; a kind the format does not know shows as it is. */
export const kindLabel = (kind: string): string => (isKind(kind) ? text(KIND_LABELS[kind]) : kind);

/** A script step's form: a registered CedarLoom script, or the owner's command (run), which the other form's keys leave. */
export const scriptMode = (command: boolean): Record<string, unknown> =>
  command ? { script: undefined, args: undefined, run: [''] } : { run: undefined, exits: undefined, script: '' };

/** An instruction step's form: a file of its layer's instructions folder, or inline text, which the other form's key leaves. */
export const instructionMode = (file: boolean): Record<string, unknown> =>
  file ? { text: undefined, file: '' } : { file: undefined, text: '' };

/** The steps of template that always run before stepId: stepId cannot be reached from the entry without passing them. */
const earlierSteps = (template: FlowTemplate, stepId: string): string[] => {
  const byId = new Map(template.steps.map((s) => [s.id, s]));
  const reachesWithout = (blocked: string): boolean => {
    const seen = new Set<string>();
    const queue = [template.entry];
    while (queue.length > 0) {
      const id = queue.shift() ?? '';
      if (id === blocked || seen.has(id)) continue;
      if (id === stepId) return true;
      seen.add(id);
      const step = byId.get(id);
      if (step) queue.push(...transitionsOf(step).map(([, to]) => to));
    }
    return false;
  };
  return template.steps.filter((s) => s.id !== stepId && !reachesWithout(s.id)).map((s) => s.id);
};

/** A variable a step's placeholder may name there, and whether it is untrusted, reaching a worker as data alone. */
export interface StepVariable {
  name: string;
  untrusted: boolean;
}

// The step kinds that record each field a later step may name, as packages/config/src/flow-placeholders.mts FIELD_KINDS checks them: a parallel or fanOut step's
// branches and targets end on their own, so it records none.
const FIELD_KINDS = {
  outcome: new Set(['skill', 'instruction', 'script', 'gate', 'merge']),
  output: new Set(['script']),
  summary: new Set(['skill', 'instruction', 'merge']),
};

// The variables of an earlier step of kind that a placeholder may name where it sits.
const stepVariables = (id: string, kind: string, where: 'run' | 'text'): StepVariable[] => [
  ...(FIELD_KINDS.outcome.has(kind) ? [{ name: `steps.${id}.outcome`, untrusted: false }] : []),
  ...(FIELD_KINDS.output.has(kind) ? [{ name: `steps.${id}.output`, untrusted: false }] : []),
  ...(FIELD_KINDS.summary.has(kind) && where === 'text' ? [{ name: `steps.${id}.summary`, untrusted: true }] : []),
];

/**
 * The variables a placeholder of stepId may name in its command's arguments (`run`: safe ones alone) or in its text (`text`): the
 * catalog's run variables, then each earlier step's outcome, a script step's output and, in text, a worker step's summary.
 */
export const variablesAt = (
  template: FlowTemplate,
  stepId: string,
  catalog: FlowCatalog | null,
  where: 'run' | 'text',
): StepVariable[] => {
  const own = (catalog?.variables ?? [])
    .filter((v) => !v.name.startsWith('steps.'))
    .map((v) => ({ name: v.name, untrusted: v.class === 'untrusted' }));
  const earlier = earlierSteps(template, stepId).flatMap((id) =>
    stepVariables(id, template.steps.find((s) => s.id === id)?.kind ?? '', where),
  );
  return [...own, ...earlier].filter((v) => where === 'text' || !v.untrusted);
};

export const WRITE_ACCESS = ['read-only', 'workspace'] as const;
export const GATE_KINDS = ['owner', 'checks', 'review', 'spec', 'merged'] as const;
export const TERMINAL_OUTCOMES = [
  'done',
  'merged',
  'stopped',
  'failed',
  'escalated',
  'proposals-only',
  'not-ready',
] as const;
export const RISK_CLASSES = ChoiceRisk.options;

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const cloneTemplate = (template: FlowTemplate): FlowTemplate => structuredClone(template);

/** Whether CedarLoom or an extension ships the flows of a layer: they are read-only. */
export const isShipped = (layer: FlowShowResult['layer']): layer is 'builtin' | 'extension' =>
  layer === 'builtin' || layer === 'extension';

/** Builds an editable or read-only draft from a `GET /api/flows/show` answer. */
export const draftFromShown = (shown: FlowShowResult): FlowDraft => ({
  template: cloneTemplate(shown.template),
  scope: shown.layer === 'project' ? 'project' : 'user',
  expect: shown.planHash,
  readOnly: isShipped(shown.layer),
  dirty: false,
});

/** Duplicates a template (such as a builtin starter) into a new editable draft with `expect: 'none'`. */
export const duplicateDraft = (shown: FlowShowResult, scope: FlowScope, copyName: string): FlowDraft => {
  const base = shown.id.replace(/^.*\//, '');
  return {
    template: { ...cloneTemplate(shown.template), id: `${base}-copy`.slice(0, 64), name: copyName },
    scope,
    expect: 'none',
    readOnly: false,
    dirty: true,
  };
};

/** A new draft with `expect: 'none'` that is valid as it is: a work step, then the end, under an id `taken` does not have. */
export const newDraft = (
  scope: FlowScope,
  name: string,
  description: string,
  taken: readonly string[] = [],
): FlowDraft => {
  let id = 'custom-flow';
  for (let n = 2; taken.includes(id); n += 1) id = `custom-flow-${String(n)}`;
  return {
    template: {
      schemaVersion: 1,
      id,
      name,
      description,
      entry: 'work',
      steps: [
        { id: 'work', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', transitions: { ok: 'done' } },
        { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'done' },
      ],
    },
    scope,
    expect: 'none',
    readOnly: false,
    dirty: true,
  };
};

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
  skill: [
    'stage',
    'role',
    'modelRole',
    'agent',
    'model',
    'effort',
    'skill',
    'text',
    'reviewCommand',
    'when',
    'loop',
    'transitions',
  ],
  instruction: ['stage', 'role', 'modelRole', 'agent', 'model', 'effort', 'text', 'file', 'when', 'transitions'],
  script: ['stage', 'role', 'script', 'args', 'run', 'exits', 'when', 'transitions'],
  gate: ['stage', 'role', 'gateKind', 'transitions'],
  end: ['role', 'outcome'],
  parallel: ['stage', 'role', 'branches', 'transitions'],
  fanOut: ['stage', 'role', 'skill', 'text', 'targets', 'transitions'],
  merge: ['stage', 'role', 'from', 'strategy', 'modelRole', 'agent', 'model', 'effort', 'skill', 'text', 'transitions'],
};

/** Whether a step of kind may name the labels its ticket needs to run it. */
export const takesWhen = (kind: string): boolean => KIND_FIELDS[kind]?.includes('when') ?? false;

/** The rounds a review loop may have, and those of one that names none. */
export const LOOP_ROUNDS = { max: 10, default: 3 } as const;

/** The rounds of the review loop a step starts, null for a step that starts none. */
export const loopRounds = (step: FlowStep): number | null => {
  const loop = step['loop'];
  if (!isRecord(loop)) return null;
  return typeof loop['rounds'] === 'number' ? loop['rounds'] : LOOP_ROUNDS.default;
};

export type WhenKey = 'has' | 'lacks';

/** The labels the ticket must have or must lack for the step to run; none for a step that always runs. */
export const whenLabels = (step: FlowStep, key: WhenKey): string[] => {
  const when = step['when'];
  const labels = isRecord(when) && isRecord(when['labels']) ? when['labels'][key] : undefined;
  return Array.isArray(labels) ? labels.filter((label): label is string => typeof label === 'string') : [];
};

/** The patch that sets the labels under key; a step left without any label always runs. */
export const whenPatch = (step: FlowStep, key: WhenKey, labels: readonly string[]): Record<string, unknown> => {
  const next = { has: whenLabels(step, 'has'), lacks: whenLabels(step, 'lacks'), [key]: labels };
  const named = Object.entries(next).filter(([, list]) => list.length > 0);
  return { when: named.length > 0 ? { labels: Object.fromEntries(named) } : undefined };
};

export const MERGE_STRATEGIES = ['pick', 'combine'] as const;

/** The format's bounds on a parallel step's branches and a fanOut step's targets. */
export const LIST_BOUNDS = { min: 2, max: 16 } as const;

// A branch that runs one read-only skill step and succeeds: the smallest branch the format accepts.
const branchOf = (id: string): Record<string, unknown> => ({
  id,
  entry: 'run',
  steps: [
    { id: 'run', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', transitions: { ok: 'done' } },
    { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'done' },
  ],
});

/** A new branch for a parallel step, with the first `branch-<n>` id its branches do not use. */
export const newBranch = (branches: readonly Record<string, unknown>[]): Record<string, unknown> => {
  const ids = new Set(branches.map((b) => b['id']));
  let n = 1;
  while (ids.has(`branch-${String(n)}`)) n += 1;
  return branchOf(`branch-${String(n)}`);
};

/** Returns `list` with item `index` patched; a key patched to an empty value is dropped. */
export const patchItem = (
  list: readonly Record<string, unknown>[],
  index: number,
  patch: Record<string, unknown>,
): Record<string, unknown>[] =>
  list.map((item, i) =>
    i === index ? Object.fromEntries(Object.entries({ ...item, ...patch }).filter(([, v]) => v !== '')) : item,
  );

// The fields a step of each kind starts with; a fanOut step's targets wait for the user's agent and model.
const KIND_DEFAULTS: Record<string, () => Record<string, unknown>> = {
  skill: () => ({ skill: 'workflow' }),
  gate: () => ({ gateKind: 'owner' }),
  end: () => ({ outcome: 'done' }),
  parallel: () => ({ branches: [branchOf('branch-1'), branchOf('branch-2')] }),
  fanOut: () => ({ targets: [{}, {}] }),
  merge: () => ({ strategy: 'pick' }),
};

const withKindDefaults = (step: FlowStep, kind: string): FlowStep => {
  const next: FlowStep = { ...step };
  for (const [key, value] of Object.entries(KIND_DEFAULTS[kind]?.() ?? {})) next[key] ??= value;
  // A parallel step's write access follows its branches, which start read-only.
  if (kind === 'end' || kind === 'gate' || kind === 'parallel') next.writeAccess = 'read-only';
  if (kind !== 'end' && !isRecord(next['transitions'])) next['transitions'] = {};
  return next;
};

// The roles a step of these kinds may take, as the format checks them; skill, fanOut and merge steps take any role but gate.
const KIND_ROLES: Record<string, readonly string[]> = {
  instruction: ['spec', 'build', 'fix', 'triage', 'judge', 'analyze'],
  script: ['triage', 'judge', 'analyze'],
  end: ['triage', 'judge', 'analyze'],
  parallel: ['triage', 'judge', 'analyze'],
  gate: ['gate'],
};

const pruneKindFields = (step: FlowStep, kind: string): FlowStep => {
  const allowed = new Set([...REQUIRED_STEP_KEYS, ...(KIND_FIELDS[kind] ?? [])]);
  const next: FlowStep = { id: step.id, kind, writeAccess: step.writeAccess };
  for (const [key, value] of Object.entries(step)) {
    if (!REQUIRED_STEP_KEYS.has(key) && allowed.has(key)) next[key] = value;
  }
  // A role the new kind refuses goes, so a kind switch leaves no draft only switching back could fix.
  const role = next['role'];
  const roles = KIND_ROLES[kind];
  if (typeof role === 'string' && (roles === undefined ? role === 'gate' : !roles.includes(role))) delete next['role'];
  return withKindDefaults(next, kind);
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

/** The first unused step id of the form `<kind>-<n>`. */
export const nextStepId = (steps: readonly { id: string }[], kind: string): string => {
  const used = new Set(steps.map((s) => s.id));
  let index = 1;
  while (used.has(`${kind.toLowerCase()}-${String(index)}`)) index++;
  return `${kind.toLowerCase()}-${String(index)}`;
};

/** Adds a step of `kind` with the fields that kind always has, in `stage` where one is given. */
export const addStep = (template: FlowTemplate, id: string, kind: string, stage?: string): FlowTemplate => ({
  ...template,
  steps: [
    ...template.steps,
    pruneKindFields({ id, kind, writeAccess: 'read-only', ...(stage !== undefined && { stage }) }, kind),
  ],
});

// The step a new one goes after: the picked one, else the last one before an end on the way from the entry.
const anchorOf = (template: FlowTemplate, picked: string | undefined): FlowStep | undefined => {
  const byId = new Map<string, FlowStep>(template.steps.map((s) => [s.id, s]));
  const chosen = byId.get(picked ?? '');
  if (chosen !== undefined && chosen.kind !== 'end') return chosen;
  const seen = new Set<string>();
  let last: FlowStep | undefined;
  let at = byId.get(template.entry);
  while (at !== undefined && at.kind !== 'end' && !seen.has(at.id)) {
    seen.add(at.id);
    last = at;
    const to = Object.fromEntries(transitionsOf(at));
    at = byId.get(to['ok'] ?? to['approved'] ?? '');
  }
  return last;
};

const passOf = (kind: string): 'ok' | 'approved' => (kind === 'gate' ? 'approved' : 'ok');

// Leads a way of the step that is free and does not pass to the end step `id`: its way of failing first.
const failInto = (template: FlowTemplate, from: FlowStep, id: string): FlowTemplate => {
  const free = freeOutcomes(from).filter((outcome) => outcome !== 'ok' && outcome !== 'approved');
  const failing = from.kind === 'gate' ? 'rejected' : 'fail';
  const way = free.includes(failing) ? failing : free[0];
  return way === undefined
    ? template
    : setTransition(updateStep(template, id, { outcome: 'failed' }), from.id, way, id);
};

/**
 * Adds a step of `kind` connected after `picked`, in its stage: it takes over where that step went on. A new end step
 * takes a free way of that step that does not pass, its failing first.
 */
export const insertStep = (
  template: FlowTemplate,
  id: string,
  kind: string,
  picked: string | undefined,
): FlowTemplate => {
  const anchor = anchorOf(template, picked);
  if (anchor === undefined) return addStep(template, id, kind);
  const added = addStep(template, id, kind, stepField(anchor, 'stage'));
  const to = Object.fromEntries(transitionsOf(anchor));
  if (kind === 'end') return failInto(added, anchor, id);
  const pass = passOf(anchor.kind);
  const next = to[pass] ?? to['ok'] ?? to['approved'] ?? template.steps.find((s) => s.kind === 'end')?.id;
  const moved = [pass, ...['ok', 'approved'].filter((outcome) => next !== undefined && to[outcome] === next)];
  const connected = moved.reduce((t, outcome) => setTransition(t, anchor.id, outcome, id), added);
  return next === undefined ? connected : setTransition(connected, id, passOf(kind), next);
};

const dropTarget = (step: FlowStep, stepId: string): FlowStep => {
  const raw = step['transitions'];
  const next: FlowStep = isRecord(raw)
    ? Object.assign({}, step, { transitions: Object.fromEntries(Object.entries(raw).filter(([, v]) => v !== stepId)) })
    : { ...step };
  if (next['from'] === stepId) delete next['from'];
  return next;
};

/** Removes a step and drops transitions targeting it. */
export const removeStep = (template: FlowTemplate, stepId: string): FlowTemplate => {
  const steps = template.steps.filter((step) => step.id !== stepId).map((step) => dropTarget(step, stepId));
  return { ...template, entry: template.entry === stepId ? (steps[0]?.id ?? '') : template.entry, steps };
};

/** Sets or removes (`target === ''`) a transition on `stepId`; returns `template` itself when that changes nothing. */
export const setTransition = (
  template: FlowTemplate,
  stepId: string,
  outcome: string,
  target: string,
): FlowTemplate => {
  const trimmed = outcome.trim();
  const transitions = template.steps.find((step) => step.id === stepId)?.['transitions'];
  const current = isRecord(transitions) ? transitions[trimmed] : undefined;
  if (trimmed === '' || current === (target === '' ? undefined : target)) return template;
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

const toBodyTemplate = (template: object): Record<string, JsonValue> => {
  const out: Record<string, JsonValue> = {};
  for (const [k, v] of Object.entries(template)) if (v !== undefined) out[k] = toJsonValue(v);
  return out;
};

type ApiOutcome<T> =
  { ok: true; data: T } | { ok: false; error: string; code?: string; step?: string; reason?: string };
type FlowValidation = components['schemas']['FlowValidateResult'];

/** Minimal POST surface needed by `validateFlow`, `previewFlow`, `saveFlow` and `deleteFlow`. */
type FlowClient = Pick<Api, 'POST'>;

const unwrap = <T>(
  res: { data: T; error?: undefined } | { data?: undefined; error: components['schemas']['Refusal'] },
): ApiOutcome<T> =>
  res.error === undefined
    ? { ok: true, data: res.data }
    : {
        ok: false,
        error: refusalText(res.error),
        code: res.error.code,
        ...(typeof res.error.params['step'] === 'string' && { step: res.error.params['step'] }),
        ...(typeof res.error.params['reason'] === 'string' && { reason: res.error.params['reason'] }),
      };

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

/** Calls `POST /api/flows/validate` with the draft template or chain and its scope; a refusal names the step it is about, if any. */
export const validateFlow = (
  client: FlowClient,
  clone: string | undefined,
  draft: SentDraft,
): Promise<ApiOutcome<FlowValidation>> =>
  callFlow(() =>
    client.POST('/api/flows/validate', {
      params: { query: cloneQuery(clone) },
      body: { scope: draft.scope, template: toBodyTemplate(draft.template) },
    }),
  );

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
  draft: SentDraft,
): Promise<ApiOutcome<FlowSave>> =>
  callFlow(() =>
    client.POST('/api/flows/save', {
      params: { query: cloneQuery(clone) },
      body: { scope: draft.scope, expect: draft.expect, template: toBodyTemplate(draft.template) },
    }),
  );

/** Calls `POST /api/flows/delete` for a shown user or project template, or a user's chain, at its shown `planHash`; a stale one is refused. */
export const deleteFlow = (
  client: FlowClient,
  clone: string | undefined,
  shown: { id: string; layer: 'user' | 'project'; planHash: string },
): Promise<ApiOutcome<FlowDelete>> =>
  callFlow(() =>
    client.POST('/api/flows/delete', {
      params: { query: cloneQuery(clone) },
      body: { scope: shown.layer, id: shown.id, expect: shown.planHash },
    }),
  );
