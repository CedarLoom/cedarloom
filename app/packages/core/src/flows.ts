import { z } from 'zod';
import { JsonObject } from './canonical-json.ts';
import { Refusal } from './finding.ts';

/** Maximum serialized UTF-8 size of a flow template JSON file accepted by `cedarloom flow`. */
export const MAX_FLOW_BYTES = 256 * 1024;

/** The layer a flow template lives in. */
const FlowLayer = z.enum(['builtin', 'extension', 'user', 'project']);

/** A writable flow template scope. */
const FlowScope = z.enum(['user', 'project']);
export type FlowScope = z.infer<typeof FlowScope>;

/** The layer a skill resolves from. */
const SkillLayer = z.enum(['project', 'user', 'external', 'extension', 'core']);

/** A SHA-256 plan hash of a canonical flow template. */
const PlanHash = z.string().regex(/^[0-9a-f]{64}$/);

/** The expected plan hash for an atomic flow save, or `'none'` when creating a new template. */
const FlowExpect = z.string().regex(/^(?:none|[0-9a-f]{64})$/);

/** Any flow template identifier: `builtin/<name>` and an extension's `<extension id>/<name>` are read-only. */
export const FlowId = z.string().regex(/^(?:[a-z][a-z0-9-]{0,62}[a-z0-9]\/)?[a-z][a-z0-9-]{0,62}[a-z0-9]$/);

/** A writable (user or project) flow template identifier. */
const EditableFlowId = z.string().regex(/^[a-z][a-z0-9-]{0,62}[a-z0-9]$/);

/** A skill, or `<extension id>/<skill>` of one an extension ships. */
const SkillName = z.string().regex(/^(?:(?!builtin\/)[a-z][a-z0-9-]{0,62}[a-z0-9]\/)?[a-z0-9]+(?:-[a-z0-9]+)*$/);
const WriteAccess = z.enum(['read-only', 'workspace']);

/** A valid entry of `cedarloom flow list --json`. */
const FlowListValid = z.object({
  id: FlowId,
  name: z.string(),
  layer: FlowLayer,
  file: z.string(),
  planHash: PlanHash,
  steps: z.array(z.object({ id: z.string(), kind: z.string() })),
});

/** An invalid entry of `cedarloom flow list --json`. */
const FlowListInvalid = z.object({
  id: z.string(),
  layer: FlowLayer,
  file: z.string(),
  error: z.string(),
});

/** A valid flow chain of `cedarloom flow list --json`: the flows its runs follow one after another. */
const FlowChainValid = z.object({
  id: FlowId,
  name: z.string(),
  layer: z.enum(['builtin', 'user']),
  file: z.string(),
  chain: z.array(FlowId).min(2).max(3),
});

/** An invalid flow chain of `cedarloom flow list --json`. */
const FlowChainInvalid = z.object({
  id: z.string(),
  layer: z.enum(['builtin', 'user']),
  file: z.string(),
  error: z.string(),
});

/** `cedarloom flow list --json`. */
export const FlowList = z.object({
  templates: z.array(z.union([FlowListValid, FlowListInvalid])),
  chains: z.array(z.union([FlowChainValid, FlowChainInvalid])).optional(),
});
export type FlowList = z.infer<typeof FlowList>;

/** `cedarloom flow catalog --json`. */
export const FlowCatalog = z.object({
  skills: z.array(z.object({ name: SkillName, layer: SkillLayer })),
  scripts: z.array(z.object({ id: z.string(), writeAccess: WriteAccess, watcherSafe: z.boolean() })),
  modelRoles: z.array(z.string()),
  /** The instruction files below each layer's `flows/instructions` folder an instruction step may name. */
  instructions: z.array(z.object({ file: z.string(), layer: FlowLayer, sha256: PlanHash })),
  /** Each variable a step's placeholders may name: a safe one is checked when filled, an untrusted one reaches a worker as data. */
  variables: z.array(z.object({ name: z.string(), class: z.enum(['safe', 'untrusted']) })),
});
export type FlowCatalog = z.infer<typeof FlowCatalog>;

/** An extension check attached at a flow point, from `cedarloom flow show --json`. */
const FlowExtensionCheck = z.object({
  point: z.string(),
  extension: z.string(),
  check: z.string(),
  layer: z.enum(['user', 'owner', 'local', 'project']),
  attached: z.boolean(),
  why: z.string().nullable(),
});

/** One step inside a flow template document; kind-specific fields pass through unchanged. */
const FlowStepDocument = z.looseObject({
  id: z.string(),
  kind: z.string(),
  writeAccess: z.string(),
});

/** The parsed flow template document; optional fields such as `gates`, `followUps` and `$schema` pass through. */
const FlowTemplateDocument = z.looseObject({
  schemaVersion: z.literal(1),
  id: FlowId,
  name: z.string(),
  description: z.string(),
  entry: z.string(),
  steps: z.array(FlowStepDocument),
});

/** What uses a flow, by name: chains, triggers and config keys that pick it, and the configs that could not be read. */
const FlowUses = z.object({
  chains: z.array(z.string()),
  triggers: z.array(z.string()),
  defaults: z.array(z.string()),
  unread: z.array(z.string()),
});

/** `cedarloom flow show --json` of a template. */
export const FlowShow = z.object({
  id: FlowId,
  layer: FlowLayer,
  file: z.string(),
  planHash: PlanHash,
  template: FlowTemplateDocument,
  extensionChecks: z.array(FlowExtensionCheck),
  usedBy: FlowUses,
});
export type FlowShow = z.infer<typeof FlowShow>;

/** `cedarloom flow show --json` of a chain; `error` says why it cannot run, such as a flow of it that is gone. */
export const FlowChainShow = z.object({
  id: FlowId,
  layer: z.enum(['builtin', 'user']),
  file: z.string(),
  planHash: PlanHash,
  chain: z.looseObject({
    schemaVersion: z.literal(1),
    id: FlowId,
    name: z.string(),
    description: z.string(),
    chain: z.array(FlowId).min(2).max(3),
  }),
  error: z.string().nullable(),
  usedBy: FlowUses,
});
export type FlowChainShow = z.infer<typeof FlowChainShow>;

/** One resolved skill binding from `cedarloom flow resolve --json`. */
const FlowResolvedStep = z.object({
  step: z.string(),
  skill: z.string(),
  layer: SkillLayer,
  path: z.string(),
  sha256: PlanHash,
});

/** One instruction file an instruction step names, as `cedarloom flow resolve --json` reads it. */
const FlowResolvedInstruction = z.object({
  step: z.string(),
  file: z.string(),
  layer: FlowLayer,
  path: z.string(),
  sha256: PlanHash,
});

/** `cedarloom flow resolve --json`. */
export const FlowResolve = z.object({
  id: FlowId,
  steps: z.array(FlowResolvedStep),
  instructions: z.array(FlowResolvedInstruction),
});
export type FlowResolve = z.infer<typeof FlowResolve>;

/** Combined `show` and `resolve` payload returned by `GET /api/flows/show`. */
export const FlowShowResult = FlowShow.extend({
  resolvedSteps: z.array(FlowResolvedStep).nullable(),
  resolvedInstructions: z.array(FlowResolvedInstruction).nullable(),
  resolveError: Refusal.nullable(),
});
export type FlowShowResult = z.infer<typeof FlowShowResult>;

/** `cedarloom flow validate --json`. */
export const FlowValidateResult = z.object({
  valid: z.literal(true),
  id: EditableFlowId,
  scope: FlowScope,
  planHash: PlanHash,
});
export type FlowValidateResult = z.infer<typeof FlowValidateResult>;

/** `cedarloom flow preview --json`. */
export const FlowPreviewResult = z.object({
  id: EditableFlowId,
  file: z.string(),
  previousPlanHash: PlanHash.nullable(),
  nextPlanHash: PlanHash,
  changed: z.boolean(),
  stepsAdded: z.array(z.string()),
  stepsRemoved: z.array(z.string()),
  stepsChanged: z.array(z.string()),
});
export type FlowPreviewResult = z.infer<typeof FlowPreviewResult>;

/** `cedarloom flow save --json`. */
export const FlowSaveResult = z.object({
  id: EditableFlowId,
  file: z.string(),
  previousPlanHash: PlanHash.nullable(),
  planHash: PlanHash,
});
export type FlowSaveResult = z.infer<typeof FlowSaveResult>;

/** A draft flow template or chain object; `JsonObject` refuses `"__proto__"` members and emits `type: "object"` in OpenAPI. */
const FlowTemplateDraft = JsonObject;

/** Request body for `POST /api/flows/validate` and `POST /api/flows/preview`. */
export const FlowDraftBody = z.strictObject({
  scope: FlowScope,
  template: FlowTemplateDraft,
});
export type FlowDraftBody = z.infer<typeof FlowDraftBody>;

/** Request body for `POST /api/flows/save`. */
export const FlowSaveBody = z.strictObject({
  scope: FlowScope,
  expect: FlowExpect,
  template: FlowTemplateDraft,
});
export type FlowSaveBody = z.infer<typeof FlowSaveBody>;

/** `cedarloom flow delete --json`. */
export const FlowDeleteResult = z.object({
  id: EditableFlowId,
  scope: FlowScope,
  file: z.string(),
  deletedPlanHash: PlanHash,
});
export type FlowDeleteResult = z.infer<typeof FlowDeleteResult>;

/** Request body for `POST /api/flows/delete`: the template of `id` in `scope`'s folder, deleted only at the `planHash` `expect`. */
export const FlowDeleteBody = z.strictObject({
  scope: FlowScope,
  id: EditableFlowId,
  expect: PlanHash,
});
export type FlowDeleteBody = z.infer<typeof FlowDeleteBody>;
