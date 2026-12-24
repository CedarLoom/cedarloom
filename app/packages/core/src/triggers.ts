import { HOURS } from '@cedarloom/config/grade';
import { TRIGGER_NAME } from '@cedarloom/shared/run-files';
import { SCHEDULE_AT } from '@cedarloom/shared/schedule-time';
import { z } from 'zod';
import { ConfigScope } from './config.ts';
import { WorkMode } from './watcher-control.ts';

const TriggerName = z.string().regex(TRIGGER_NAME);

// An event of the plugin's trigger event catalog, as `flow.triggers.<name>.trigger` names it; `cedarloom triggers events` lists them.
const TriggerKind = z.string().regex(/^[a-z]+(?:\.[a-z]+(?:-[a-z]+)*)?$/);

// Config layers that may define or narrow a trigger.
const TriggerLayer = z.enum(['user', 'owner', 'local', 'project']);

const FlowId = z.string().regex(/^(?:builtin\/)?[a-z][a-z0-9-]{0,62}[a-z0-9]$/);
const StepId = z.string().regex(/^[a-z][a-z0-9-]{0,62}[a-z0-9]$/);
const TriggerAt = z.string().regex(SCHEDULE_AT);
// An IANA time zone name for `at` and `activeHours`; `cedarloom config set` checks that the runtime knows it.
const Timezone = z.string().regex(/^[A-Za-z][A-Za-z0-9_+\-/]{0,63}$/);
const ActiveHours = z.string().regex(HOURS);
// Printable non-control text without leading or trailing whitespace; `cedarloom config set` enforces full Unicode rules.
// eslint-disable-next-line no-control-regex
const FilterEntry = z.string().regex(/^[^\s\x00-\x1f\x7f](?:[^\x00-\x1f\x7f]{0,253}[^\s\x00-\x1f\x7f])?$/);

// The merges to the default branch since the watcher last fired it that fire a merges trigger.
const MergeCount = z.int().min(1).max(100);

// A precheck: a program on PATH and its arguments, which only the user config sets. The plugin checks the program's name
// (packages/config/src/triggers.mts PROGRAM) and refuses another, as the OpenAPI schema states no rule for the first entry alone.
const Precheck = z
  .array(
    z
      .string()
      .max(1000)
      .regex(/^[^\0]*$/),
  )
  .min(1)
  .max(50);

// A candidate its runs' build steps run on: agent, model and optional effort, as models.build takes it.
const TriggerModel = z.strictObject({
  agent: z.string().regex(/^[a-z]+$/),
  model: z.string().min(1).max(200),
  effort: z.string().min(1).max(32).optional(),
});

const RunWindow = z.strictObject({
  runs: z.int().min(1).max(100),
  minutes: z.int().min(1).max(10_080),
});

// A filter field's key, as an event of the catalog declares it (`cedarloom triggers events`): labels, branches, query, ...
const FilterKey = z.string().regex(/^[a-z]{1,32}$/);
const TriggerFilter = z.record(FilterKey, z.array(z.string()));
const TriggerFilterInput = z.record(FilterKey, z.array(FilterEntry).min(1).max(50));

// One merged declarative flow trigger row printed by `cedarloom triggers list --json`: layer is the last layer that sets it, default
// for a default trigger no layer changed; enabledLayer and flowLayer are the layers that decide its switch and its flow; builtin marks the
// default triggers (implement and shape).
const TriggerRow = z.object({
  name: TriggerName,
  layer: z.enum(['default', ...TriggerLayer.options]),
  builtin: z.boolean(),
  enabled: z.boolean(),
  enabledLayer: z.enum(['default', ...TriggerLayer.options]),
  // The repository's work mode where it alone keeps the trigger off, else null.
  workMode: WorkMode.nullable(),
  flowLayer: z.enum(['default', ...TriggerLayer.options]),
  supported: z.boolean(),
  unsupportedReason: z.string().nullable(),
  cursor: z.string().nullable(),
  trigger: TriggerKind,
  flow: z.string(),
  // The flow's display name, null when the flow does not load.
  flowName: z.string().nullable(),
  step: z.string().nullable(),
  at: z.string().nullable(),
  count: z.int().nullable(),
  filter: TriggerFilter.nullable(),
  activeHours: z.string().nullable(),
  // Of the trigger alerts, null for the others: the hours Dependabot has to open its own fix first.
  waitHours: z.int().nullable(),
  timezone: z.string().nullable(),
  maxRunsPerWindow: RunWindow.nullable(),
  // The candidates its runs' build steps run on, null where it names none.
  models: z.array(TriggerModel).nullable(),
  // The command it runs in the repository's clone before a run starts, null where it names none.
  precheck: z.array(z.string()).nullable(),
  // A schedule trigger's next time (ISO 8601), else null.
  nextDue: z.string().nullable(),
  // A merges trigger's merges still to come before it fires, else null, also where the default branch was not read.
  mergesLeft: z.int().nullable(),
});

/** `cedarloom triggers list --json`. */
export const TriggerList = z.object({
  repo: z.string().nullable(),
  triggers: z.array(TriggerRow),
});
export type TriggerList = z.infer<typeof TriggerList>;

// A filter field an event declares: its key in `filter`, whether the event needs it, where its names come from (the repository's
// labels, branch names, logins, other names, or one query in the provider's search syntax), and the closed set it takes, if any.
const EventFilterField = z.object({
  key: FilterKey,
  required: z.boolean(),
  values: z.enum(['labels', 'branches', 'logins', 'names', 'query']),
  options: z.array(z.string()).optional(),
});

// One event of the catalog, with whether the providers configured here report it.
const TriggerEventRow = z.object({
  name: TriggerKind,
  category: z.string(),
  capability: z.enum(['issues', 'repository', 'clock', 'watcher']),
  // Whether the event matches what holds now (an issue carrying a label), also before the trigger was switched on.
  state: z.boolean(),
  description: z.string(),
  filter: z.array(EventFilterField),
  supported: z.boolean(),
  unsupportedReason: z.string().nullable(),
});

/** `cedarloom triggers events --json`: the event catalog, and the repository's labels (null with no repository, an issues provider that keeps no label list, or a failed read, which labelsError names). */
export const TriggerEvents = z.object({
  repo: z.string().nullable(),
  providers: z.object({ issues: z.string(), repository: z.string() }),
  events: z.array(TriggerEventRow),
  labels: z.array(z.string()).nullable(),
  labelsError: z.string().nullable(),
});
export type TriggerEvents = z.infer<typeof TriggerEvents>;

// What a trigger event happened to; number null for a branch, title null where the read gives none.
const EventSubject = z.object({
  kind: z.enum(['issue', 'pull-request', 'release', 'run', 'branch']),
  number: z.int().nullable(),
  title: z.string().nullable(),
  url: z.string(),
});

/** `cedarloom triggers preview <file|-> --json`: a draft trigger's matches, each with the dedup key a run starts once for; since is
 * null for a state event, a schedule and merges, nextDue (ISO 8601) set for a schedule alone, mergesLeft for a merges trigger alone. */
export const TriggerPreview = z.object({
  repo: z.string().nullable(),
  trigger: TriggerKind,
  state: z.boolean(),
  since: z.string().nullable(),
  matches: z.array(z.object({ key: z.string(), at: z.string(), subject: EventSubject })),
  nextDue: z.string().nullable(),
  mergesLeft: z.int().nullable(),
});
export type TriggerPreview = z.infer<typeof TriggerPreview>;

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
  flow: z.string(),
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
  flow: z.string(),
  step: z.string().nullable(),
  cursor: z.string().nullable(),
});
export type TriggerRunResult = z.infer<typeof TriggerRunResult>;

/** Request body for `POST /api/triggers/:name/enable`, `/disable` and `/remove`. */
export const TriggerToggleBody = z.strictObject({
  scope: ConfigScope,
});
export type TriggerToggleBody = z.infer<typeof TriggerToggleBody>;

// A trigger's full definition, as one `flow.triggers` entry holds it.
const TriggerDefinition = z.strictObject({
  enabled: z.boolean(),
  trigger: TriggerKind,
  flow: FlowId,
  step: StepId.optional(),
  at: TriggerAt.optional(),
  count: MergeCount.optional(),
  filter: TriggerFilterInput.optional(),
  activeHours: ActiveHours.optional(),
  timezone: Timezone.optional(),
  maxRunsPerWindow: RunWindow.optional(),
  models: z.array(TriggerModel).min(1).optional(),
  precheck: Precheck.optional(),
});

/** The keys of a trigger the app knows; an entry of a config file may hold others, which a write keeps. */
export const TRIGGER_KEYS: ReadonlySet<string> = new Set(TriggerDefinition.keyof().options);

/** What one config scope sets on a trigger: any of its fields, with the entry's other keys. */
export const TriggerOverride = z.looseObject(TriggerDefinition.partial().shape);
export type TriggerOverride = z.infer<typeof TriggerOverride>;

const SetTriggers = z.object({ flow: z.object({ triggers: z.record(z.string(), z.unknown()) }) });

/** What a scope's settings set on trigger `name`, empty for nothing; null for an entry the app cannot read. */
export const triggerOverride = (settings: unknown, name: string): TriggerOverride | null => {
  const triggers = SetTriggers.safeParse(settings).data?.flow.triggers ?? {};
  return Object.hasOwn(triggers, name) ? (TriggerOverride.safeParse(triggers[name]).data ?? null) : {};
};

/** Request body for `POST /api/triggers/preview`: the draft trigger `cedarloom triggers preview` dry-runs. */
export const TriggerPreviewBody = TriggerDefinition;
export type TriggerPreviewBody = z.infer<typeof TriggerPreviewBody>;

/** Request body for `PUT /api/triggers/:name`: full definition in user, owner or local scope, a default trigger's override there, narrowing override in project scope. */
export const TriggerPutBody = z.union([
  TriggerDefinition.extend({ scope: z.enum(['user', 'owner', 'local']) }),
  // A default trigger's override at user, owner or local scope, a field left out inherited from the layers before it: a label or fix
  // trigger's switch, flow and hours, a run trigger's also its time or count, zone, run limit and models (packages/config/src/triggers.mts).
  z.strictObject({
    scope: z.enum(['user', 'owner', 'local']),
    enabled: z.boolean().optional(),
    flow: FlowId.optional(),
    activeHours: ActiveHours.optional(),
    timezone: Timezone.optional(),
    at: TriggerAt.optional(),
    count: MergeCount.optional(),
    maxRunsPerWindow: RunWindow.optional(),
    models: z.array(TriggerModel).min(1).optional(),
    precheck: Precheck.optional(),
  }),
  z
    .strictObject({
      scope: z.literal('project'),
      enabled: z.literal(false).optional(),
      at: TriggerAt.optional(),
      count: MergeCount.optional(),
      filter: TriggerFilterInput.optional(),
      activeHours: ActiveHours.optional(),
      maxRunsPerWindow: RunWindow.optional(),
    })
    .meta({ minProperties: 2 })
    .refine(
      (v) =>
        v.enabled !== undefined ||
        v.at !== undefined ||
        v.count !== undefined ||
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
