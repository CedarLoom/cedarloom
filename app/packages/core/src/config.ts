import { z } from 'zod';
import { JsonValue } from './canonical-json.ts';
import { Finding, type Refusal } from './finding.ts';

// The JSON of the cedarloom command as its README documents it; z.object drops keys a newer command adds.

/** The config layers, each over the ones before it: CedarLoom's defaults, then the scopes. */
export const ConfigLayer = z.enum(['default', 'user', 'owner', 'local', 'project']);
export type ConfigLayer = z.infer<typeof ConfigLayer>;

/** The scopes `cedarloom config set --scope` writes: the user config, its entries of the owner and of the repository here, the repository's cedarloom.json. */
export const ConfigScope = ConfigLayer.exclude(['default']);
export type ConfigScope = z.infer<typeof ConfigScope>;

/** Structured `cedarloom config set` target emitted by `cedarloom config compare` on differing CedarLoom-owned rows. */
const ConfigCompareSet = z.object({
  scope: ConfigScope,
  key: z.string().min(1),
  value: JsonValue,
});

/** `cedarloom config compare`: each agent's config against CedarLoom's suggestions, with the fix of each row that differs. */
export const ConfigCompare = z.object({
  rows: z.array(
    z.object({
      agent: z.string(),
      key: z.string(),
      suggested: JsonValue.optional(),
      actual: JsonValue.optional(),
      state: z.enum(['match', 'differs', 'missing']),
      fix: z.string().optional(),
      set: ConfigCompareSet.optional(),
    }),
  ),
});
export type ConfigCompare = z.infer<typeof ConfigCompare>;

/**
 * When Home marks the watcher's last poll and a task that gave up red: past these minutes, within these hours; and an
 * account's use amber: within these points of its usage line.
 */
export const AttentionThresholds = z.strictObject({
  stalePollMinutes: z.int().positive(),
  failedTaskHours: z.int().positive(),
  usageNearPoints: z.number().nonnegative(),
});
export type AttentionThresholds = z.infer<typeof AttentionThresholds>;

/** The thresholds `cedarloom config show --json` prints under `app`, each its user setting or its default. */
export const ConfigThresholds = z.object({ app: z.object(AttentionThresholds.shape) }).transform(({ app }) => app);

/** A feature switch's name, the key segment after `features.` that `cedarloom config set` writes. */
const FeatureName = z.string().regex(/^[a-z][A-Za-z]{0,31}$/);

/** What a change of a setting affects beyond itself, as cedarloom's config schema marks it. */
export const SettingEffect = z.enum(['security', 'merging']);
export type SettingEffect = z.infer<typeof SettingEffect>;

/** A feature's part: the config key of a sub switch, such as `bench.auto`, of what the watcher starts by itself. */
const PartKey = z.string().regex(/^[a-z][A-Za-z]{0,31}\.[a-z][A-Za-z]{0,31}$/);

// A feature's part: whether it is on, its default and the config layer that set it.
const FeaturePart = z.strictObject({ key: PartKey, on: z.boolean(), default: z.boolean(), layer: ConfigLayer });

// A feature: whether it is on, its default, the config layer that set it, whether it calls a model, spending usage, what
// a change of it affects, and its parts.
const FeatureStateSchema = z.strictObject({
  on: z.boolean(),
  default: z.boolean(),
  layer: ConfigLayer,
  model: z.boolean(),
  effects: z.array(SettingEffect),
  parts: z.array(FeaturePart),
});

/**
 * Each feature switch cedarloom knows, with its state, the path of the user config and the watched repository whose clone
 * the read ran in, whose local and project configs `--scope local` and `--scope project` write (null without one).
 */
export const FeatureStates = z.strictObject({
  user: z.string(),
  repo: z.string().nullable(),
  features: z.record(FeatureName, FeatureStateSchema),
});
export type FeatureStates = z.infer<typeof FeatureStates>;
type FeatureState = z.infer<typeof FeatureStateSchema>;

/** A feature a view shows a notice for while it is off. */
export const ShownFeature = z.enum(['bench']);
export type ShownFeature = z.infer<typeof ShownFeature>;

// The features cedarloom's loader takes from the user config alone: kaizen files issues from this machine's usage.
const USER_ONLY_FEATURES: ReadonlySet<string> = new Set(['kaizen']);

/**
 * The features of `cedarloom config show --json`, whose featureDetails gives each feature's
 * value, default, the layer that set it, whether it calls a model and its parts, and the repository of the local layer.
 */
export const ConfigFeatures = z
  .object({
    files: z.object({ user: z.string() }),
    featureDetails: z.record(
      FeatureName,
      z.object({
        value: z.boolean(),
        default: z.boolean(),
        layer: ConfigLayer,
        model: z.boolean(),
        parts: z.array(z.object({ key: PartKey, value: z.boolean(), default: z.boolean(), layer: ConfigLayer })),
      }),
    ),
    repo: z.string().nullable(),
  })
  .transform(({ files, featureDetails, repo }) => ({
    user: files.user,
    repo,
    features: Object.fromEntries(
      Object.entries(featureDetails).map(([name, { value, parts, ...state }]) => [
        name,
        { on: value, ...state, parts: parts.map(({ value: on, ...part }) => ({ on, ...part })) },
      ]),
    ),
  }));

/** Turns a feature, or one of its parts, on or off in a config scope. */
export const FeatureSwitch = z.strictObject({
  feature: FeatureName,
  part: PartKey.optional(),
  scope: ConfigScope,
  on: z.boolean(),
});
export type FeatureSwitch = z.infer<typeof FeatureSwitch>;

// The reason the loader refuses a feature, its state `state`, changed to `on` in a scope, else null.
const loaderReason = (feature: string, { model }: FeatureState, scope: ConfigScope, on: boolean): string | null => {
  if (scope !== 'user' && USER_ONLY_FEATURES.has(feature)) return 'user_only';
  if (scope === 'project' && model) return 'spends';
  if (scope === 'project' && !on) return 'on_only';
  return null;
};

/**
 * Why a feature may not change to `on` in a scope, or null, as cedarloom's loader rules: a project config, which a merged pull
 * request can change, only turns a feature on and never sets one that calls a model; kaizen only in the user config; a layer
 * over the scope sets it; a local or project config needs a repository.
 */
export const scopeRefusal = (
  { repo, features }: FeatureStates,
  feature: string,
  scope: ConfigScope,
  on: boolean,
): Refusal | null => {
  // An own key only: a name such as constructor is no feature.
  const state = Object.hasOwn(features, feature) ? features[feature] : undefined;
  if (state === undefined) return { code: 'config.feature', params: { key: `features.${feature}` } };
  const { layer } = state;
  const reason =
    loaderReason(feature, state, scope, on) ??
    (ConfigLayer.options.indexOf(layer) > ConfigLayer.options.indexOf(scope) ? 'overridden' : null) ??
    (scope !== 'user' && repo === null ? 'no_repo' : null);
  return reason === null
    ? null
    : { code: 'config.scope', params: { key: `features.${feature}`, scope, reason, layer } };
};

/** Why a feature's part may not change in a scope, or null: the watcher reads a part from the user config alone. */
export const partRefusal = (
  states: FeatureStates,
  feature: string,
  part: string,
  scope: ConfigScope,
): Refusal | null => {
  const state = Object.hasOwn(states.features, feature) ? states.features[feature] : undefined;
  if (state === undefined) return { code: 'config.feature', params: { key: `features.${feature}` } };
  if (!state.parts.some(({ key }) => key === part)) return { code: 'config.feature', params: { key: part } };
  return scope === 'user'
    ? null
    : { code: 'config.scope', params: { key: part, scope, reason: 'user_only', layer: null } };
};

/** The features after a change switched one, with a warning when the watcher was not woken to read it. */
export const FeatureSwitched = FeatureStates.extend({ findings: z.array(Finding) });
export type FeatureSwitched = z.infer<typeof FeatureSwitched>;
