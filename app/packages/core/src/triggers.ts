import { z } from 'zod';
import { ConfigScope } from './cedarloom.ts';

// Valid declarative flow trigger name: 2 to 64 lowercase letters, digits and hyphens.
const TriggerName = z.string().regex(/^[a-z][a-z0-9-]{0,62}[a-z0-9]$/);

// Event kinds supported by `flow.triggers.<name>.trigger`.
const TriggerKind = z.enum(['issue.labeled', 'pr.merged', 'schedule']);

// Config layers that may define or narrow a trigger.
const TriggerLayer = z.enum(['user', 'local', 'project']);

const TemplateId = z.string().regex(/^(?:builtin\/)?[a-z][a-z0-9-]{0,62}[a-z0-9]$/);
const StepId = z.string().regex(/^[a-z][a-z0-9-]{0,62}[a-z0-9]$/);
const TriggerAt = z
  .string()
  .regex(
    /^(?:(2w )?(Mon|Tue|Wed|Thu|Fri|Sat|Sun)|(1st|2nd|3rd|[4-9]th|1\dth|20th|21st|22nd|23rd|2[4-8]th)) ([01]\d|2[0-3]):([0-5]\d)$/,
  );
const ActiveHours = z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)-([01]\d|2[0-3]):([0-5]\d)$/);
// Printable non-control text without leading or trailing whitespace; `cedarloom config set` enforces full Unicode rules.
// eslint-disable-next-line no-control-regex
const FilterEntry = z.string().regex(/^[^\s\x00-\x1f\x7f](?:[^\x00-\x1f\x7f]{0,253}[^\s\x00-\x1f\x7f])?$/);

const RunWindow = z.strictObject({
  runs: z.int().min(1).max(100),
  minutes: z.int().min(1).max(10_080),
});

const TriggerFilter = z.strictObject({
  labels: z.array(z.string()).optional(),
  branches: z.array(z.string()).optional(),
});

const TriggerFilterInput = z.strictObject({
  labels: z.array(FilterEntry).min(1).max(50).optional(),
  branches: z.array(FilterEntry).min(1).max(50).optional(),
});

// One merged declarative flow trigger row printed by `cedarloom triggers list --json`: layer is the last layer that sets it, default
// for a default trigger no layer changed; builtin marks the default triggers (ready and shape).
const TriggerRow = z.object({
  name: TriggerName,
  layer: z.enum(['default', ...TriggerLayer.options]),
  builtin: z.boolean(),
  enabled: z.boolean(),
  supported: z.boolean(),
  unsupportedReason: z.string().nullable(),
  cursor: z.string().nullable(),
  trigger: TriggerKind,
  template: z.string(),
  step: z.string().nullable(),
  at: z.string().nullable(),
  filter: TriggerFilter.nullable(),
  activeHours: z.string().nullable(),
  maxRunsPerWindow: RunWindow.nullable(),
});

/** `cedarloom triggers list --json`. */
export const TriggerList = z.object({
  repo: z.string().nullable(),
  triggers: z.array(TriggerRow),
});
export type TriggerList = z.infer<typeof TriggerList>;

/** `cedarloom triggers enable <name> --json`. */
export const TriggerEnabled = z.object({
  name: TriggerName,
  scope: TriggerLayer,
  enabled: z.literal(true),
  effective: z.boolean(),
});
export type TriggerEnabled = z.infer<typeof TriggerEnabled>;

/** `cedarloom triggers disable <name> --json`. */
export const TriggerDisabled = z.object({
  name: TriggerName,
  scope: TriggerLayer,
  enabled: z.literal(false),
  effective: z.boolean(),
});
export type TriggerDisabled = z.infer<typeof TriggerDisabled>;

/** `cedarloom triggers remove <name> --json`. */
export const TriggerRemoved = z.object({
  name: TriggerName,
  scope: TriggerLayer,
  removed: z.literal(true),
});
export type TriggerRemoved = z.infer<typeof TriggerRemoved>;

/** `cedarloom triggers test <name> --json`. */
export const TriggerTestResult = z.object({
  name: TriggerName,
  repo: z.string().nullable(),
  dryRun: z.literal(true),
  wouldRun: z.boolean(),
  reasons: z.array(z.string()),
  readyChecks: z.int().min(0),
  trigger: TriggerKind,
  template: z.string(),
  step: z.string().nullable(),
  cursor: z.string().nullable(),
  supported: z.boolean(),
  enabled: z.boolean(),
});
export type TriggerTestResult = z.infer<typeof TriggerTestResult>;

/** `cedarloom triggers run <name> --json`. */
export const TriggerRunResult = z.object({
  name: TriggerName,
  repo: z.string(),
  started: z.boolean(),
  runId: z.string(),
  template: z.string(),
  step: z.string().nullable(),
  cursor: z.string().nullable(),
});
export type TriggerRunResult = z.infer<typeof TriggerRunResult>;

/** Request body for `POST /api/triggers/:name/enable`, `/disable` and `/remove`. */
export const TriggerToggleBody = z.strictObject({
  scope: ConfigScope,
});
export type TriggerToggleBody = z.infer<typeof TriggerToggleBody>;

/** Request body for `PUT /api/triggers/:name`: full definition in user/local scope, narrowing override in project scope. */
export const TriggerPutBody = z.union([
  z.strictObject({
    scope: z.enum(['user', 'local']),
    enabled: z.boolean(),
    trigger: TriggerKind,
    template: TemplateId,
    step: StepId.optional(),
    at: TriggerAt.optional(),
    filter: TriggerFilterInput.optional(),
    activeHours: ActiveHours.optional(),
    maxRunsPerWindow: RunWindow.optional(),
  }),
  // A default trigger's override at user or local scope: its switch and hours alone (plugins/cedarloom/core/triggers.mts).
  z.strictObject({
    scope: z.enum(['user', 'local']),
    enabled: z.boolean(),
    activeHours: ActiveHours.optional(),
  }),
  z
    .strictObject({
      scope: z.literal('project'),
      enabled: z.literal(false).optional(),
      at: TriggerAt.optional(),
      filter: TriggerFilterInput.optional(),
      activeHours: ActiveHours.optional(),
      maxRunsPerWindow: RunWindow.optional(),
    })
    .meta({ minProperties: 2 })
    .refine(
      (v) =>
        v.enabled !== undefined ||
        v.at !== undefined ||
        v.filter !== undefined ||
        v.activeHours !== undefined ||
        v.maxRunsPerWindow !== undefined,
      'at least one narrowing field is required',
    ),
]);
export type TriggerPutBody = z.infer<typeof TriggerPutBody>;

/** Path parameter for `/api/triggers/:name/*`. */
export const TriggerNameParam = z.strictObject({
  name: TriggerName,
});
