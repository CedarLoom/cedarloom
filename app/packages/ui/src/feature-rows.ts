import type { ConfigScope, FeatureStates } from '@cedarloom/core';

type FeatureState = FeatureStates['features'][string];
type FeatureLayer = FeatureState['layer'];
type FeatureEffect = FeatureState['effects'][number];

// A functional area grouping features on the Settings Features tab; unknown features fall into `other`.
type FeatureArea = 'sessions' | 'scoring' | 'improvement' | 'extensions' | 'other';

// Display order of areas on the Features tab, and which known features belong to each.
const AREAS: readonly FeatureArea[] = ['sessions', 'scoring', 'improvement', 'extensions', 'other'];
const FEATURE_AREA: Record<string, FeatureArea> = {
  rules: 'sessions',
  guard: 'sessions',
  away: 'sessions',
  alerts: 'sessions',
  scores: 'scoring',
  judge: 'scoring',
  bench: 'improvement',
  kaizen: 'improvement',
  monitor: 'improvement',
  schedules: 'improvement',
  cswap: 'extensions',
  ponytail: 'extensions',
};

/** One feature row of the Settings Features tab. */
export interface FeatureRow {
  feature: string;
  /** The config key switched by this row, or null when only its parts switch. */
  key: string | null;
  on: boolean;
  /** The config layer that sets this feature, or null when only CedarLoom's default applies. */
  source: ConfigScope | null;
  model: boolean;
  effects: FeatureEffect[];
  /** Whether turning this feature off requires explicit confirmation. */
  confirmOff: boolean;
  /** Its parts: the sub switches of what the watcher starts by itself, each with its model use and source layer, or null. */
  parts: { key: string; on: boolean; source: ConfigScope | null; model: boolean }[];
}

/** A non-empty group of feature rows under one area. */
export interface FeatureGroup {
  area: FeatureArea;
  rows: FeatureRow[];
}

/** The config layer that sets a feature, or null when no config sets it (`default`). */
export const featureSource = (layer: FeatureLayer): ConfigScope | null => (layer === 'default' ? null : layer);

/** Whether switching a feature to `nextOn` requires security confirmation first: only when turning off a security-affecting feature. */
export const needsSecurityConfirm = (state: Pick<FeatureState, 'effects'>, nextOn: boolean): boolean =>
  !nextOn && state.effects.includes('security');

/** Groups every feature switch by area in display order, omitting empty areas and preserving feature order within each area. */
export const featureGroups = (features: FeatureStates['features']): FeatureGroup[] => {
  const buckets: Record<FeatureArea, FeatureRow[]> = {
    sessions: [],
    scoring: [],
    improvement: [],
    extensions: [],
    other: [],
  };
  for (const [feature, state] of Object.entries(features)) {
    const area = (Object.hasOwn(FEATURE_AREA, feature) ? FEATURE_AREA[feature] : undefined) ?? 'other';
    buckets[area].push({
      feature,
      key: state.key,
      on: state.on,
      source: featureSource(state.layer),
      model: state.model,
      effects: state.effects,
      confirmOff: needsSecurityConfirm(state, false),
      parts: state.parts.map(({ key, on, layer, model }) => ({ key, on, source: featureSource(layer), model })),
    });
  }
  return AREAS.map((area) => ({ area, rows: buckets[area] })).filter(({ rows }) => rows.length > 0);
};
