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

/** Where a setting is saved: a config scope, or `host`, the limits of this computer in the watcher's host.json. */
export const SettingScope = z.enum([...ConfigScope.options, 'host']);
export type SettingScope = z.infer<typeof SettingScope>;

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
 * When Home marks the watcher and a task that gave up red: past these minutes without a sign of life, within these hours; and an
 * account's use amber: within these points of its usage line; and when a running task is stuck: past these minutes without output.
 */
export const AttentionThresholds = z.strictObject({
  stalePollMinutes: z.int().positive(),
  failedTaskHours: z.int().positive(),
  usageNearPoints: z.number().nonnegative(),
  stuckMinutes: z.int().positive(),
});
export type AttentionThresholds = z.infer<typeof AttentionThresholds>;

/** The thresholds `cedarloom config show --json` prints under `app`, each its user setting or its default. */
export const ConfigThresholds = z.object({ app: z.object(AttentionThresholds.shape) }).transform(({ app }) => app);

/** A feature switch's name, the key segment after `features.` that `cedarloom config set` writes. */
const FeatureName = z.string().regex(/^[a-z][A-Za-z]{0,31}$/);

/** What a change of a setting affects beyond itself, as cedarloom's config schema marks it. */
export const SettingEffect = z.enum(['security', 'merging']);
export type SettingEffect = z.infer<typeof SettingEffect>;

/** A feature or part's config key, such as `features.bench`, `alerts.enabled` or `flow.triggers.alerts.enabled`. */
const PartKey = z.string().regex(/^[a-z][A-Za-z0-9-]{0,31}(?:\.[a-z][A-Za-z0-9-]{0,31}){1,3}$/);

/** The direction a project config (`cedarloom.json`) may move a switch, or null when it may not set it. */
const ProjectRule = z.enum(['on-only', 'off-only']).nullable();

// Shared metadata fields of every feature and part switch.
const SwitchFields = {
  default: z.boolean(),
  layer: ConfigLayer,
  model: z.boolean(),
  scopes: z.array(ConfigScope),
  project: ProjectRule,
  offWins: z.boolean(),
};

// A feature's part: whether it is on, its default, the config layer that set it, whether it calls a model, the scopes it
// accepts, any project-layer direction rule and whether false in any layer overrides true.
const FeaturePart = z.strictObject({ key: PartKey, on: z.boolean(), ...SwitchFields });

// A feature: its config key (null when only its parts switch), whether it is on, its default, the config layer that set it,
// whether it calls a model, spending usage, the scopes it accepts, any project-layer rule, whether false in any layer wins,
// what a change of it affects, and its parts.
const FeatureStateSchema = z.strictObject({
  key: PartKey.nullable(),
  on: z.boolean(),
  ...SwitchFields,
  effects: z.array(SettingEffect),
  parts: z.array(FeaturePart),
});

/**
 * Each feature switch cedarloom knows, with its state, the path of the user config (null without one) and the watched
 * repository whose clone the read ran in, whose owner, local and project configs `--scope` writes (null without one).
 */
export const FeatureStates = z.strictObject({
  user: z.string().nullable(),
  repo: z.string().nullable(),
  features: z.record(FeatureName, FeatureStateSchema),
});
export type FeatureStates = z.infer<typeof FeatureStates>;
type SwitchMeta = Pick<z.infer<typeof FeaturePart>, 'on' | 'layer' | 'model' | 'scopes' | 'project' | 'offWins'>;

/** A feature a view shows a notice for while it is off. */
export const ShownFeature = z.enum(['bench', 'kaizen']);
export type ShownFeature = z.infer<typeof ShownFeature>;

/**
 * The features of `cedarloom config show --json`, whose featureDetails gives each feature's config key,
 * value, default, the layer that set it, whether it calls a model, its allowed scopes, any project direction rule and its parts,
 * the repository of the local layer, and the user config's path only where the file exists.
 */
export const ConfigFeatures = z
  .object({
    files: z.object({ user: z.string().optional() }),
    featureDetails: z.record(
      FeatureName,
      z.object({
        key: PartKey.nullable(),
        value: z.boolean(),
        ...SwitchFields,
        parts: z.array(z.object({ key: PartKey, value: z.boolean(), ...SwitchFields })),
      }),
    ),
    repo: z.string().nullable(),
  })
  .transform(({ files, featureDetails, repo }) => ({
    user: files.user ?? null,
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

// Whether a project config's direction rule refuses switching to `on`, else null.
const projectDirectionReason = (project: 'on-only' | 'off-only' | null, on: boolean): string | null => {
  if (project === 'on-only' && !on) return 'on_only';
  return project === 'off-only' && on ? 'off_only' : null;
};

// Whether a scope itself allows changing a switch to `on`, by its allowed scopes and project-layer direction rule.
const scopeAllowedReason = (
  { model, scopes, project }: Pick<SwitchMeta, 'model' | 'scopes' | 'project'>,
  scope: ConfigScope,
  on: boolean,
): string | null => {
  if (!scopes.includes(scope)) {
    if (scopes.length === 1 && scopes[0] === 'user') return 'user_only';
    return scope === 'project' && model ? 'spends' : 'schema';
  }
  return scope === 'project' ? projectDirectionReason(project, on) : null;
};

// Whether another layer overrides writing `on` in `scope`: for an off-wins switch, false in any other layer blocks turning it
// on (while turning it off always wins); otherwise a more specific layer setting it overrides a less specific scope.
const overriddenReason = (
  { on: current, layer, offWins }: Pick<SwitchMeta, 'on' | 'layer' | 'offWins'>,
  scope: ConfigScope,
  on: boolean,
): string | null => {
  if (offWins) return on && !current && layer !== 'default' && layer !== scope ? 'overridden' : null;
  return ConfigLayer.options.indexOf(layer) > ConfigLayer.options.indexOf(scope) ? 'overridden' : null;
};

// The reason the loader refuses changing a switch to `on` in `scope`, else null.
const switchScopeReason = (meta: SwitchMeta, repo: string | null, scope: ConfigScope, on: boolean): string | null =>
  scopeAllowedReason(meta, scope, on) ??
  overriddenReason(meta, scope, on) ??
  (scope !== 'user' && repo === null ? 'no_repo' : null);

/**
 * Why a feature may not change to `on` in a scope, or null, as cedarloom's loader rules: its allowed scopes, any project-layer
 * direction rule, a layer over the scope that sets it, and an owner, local or project config needing a repository.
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
  if (state.key === null) return { code: 'config.feature', params: { key: feature } };
  const reason = switchScopeReason(state, repo, scope, on);
  return reason === null
    ? null
    : { code: 'config.scope', params: { key: state.key, scope, reason, layer: state.layer } };
};

/**
 * Why a feature's part may not change to `on` in a scope, or null, by the part's allowed scopes, project-layer direction rule,
 * overriding layer and repository requirement.
 */
export const partRefusal = (
  { repo, features }: FeatureStates,
  { feature, part, scope, on }: { feature: string; part: string; scope: ConfigScope; on: boolean },
): Refusal | null => {
  const state = Object.hasOwn(features, feature) ? features[feature] : undefined;
  if (state === undefined) return { code: 'config.feature', params: { key: `features.${feature}` } };
  const entry = state.parts.find(({ key }) => key === part);
  if (entry === undefined) return { code: 'config.feature', params: { key: part } };
  const reason = switchScopeReason(entry, repo, scope, on);
  return reason === null
    ? null
    : { code: 'config.scope', params: { key: entry.key, scope, reason, layer: entry.layer } };
};

/** The features after a change switched one, with a warning when the watcher was not woken to read it. */
export const FeatureSwitched = FeatureStates.extend({ findings: z.array(Finding) });
export type FeatureSwitched = z.infer<typeof FeatureSwitched>;
