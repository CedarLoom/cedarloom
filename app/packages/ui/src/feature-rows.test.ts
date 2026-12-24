import type { FeatureStates } from '@cedarloom/core';
import { describe, expect, it } from 'vitest';
import { featureGroups, featureSource, needsSecurityConfirm } from './feature-rows.ts';

type Features = FeatureStates['features'];

const ALL = ['user', 'owner', 'local', 'project'] as const;
const OWNER = ['user', 'owner', 'local'] as const;
const USER = ['user'] as const;

const sample = {
  rules: {
    key: 'features.rules',
    on: true,
    default: true,
    layer: 'default',
    model: false,
    scopes: [...ALL],
    project: 'on-only',
    offWins: false,
    effects: ['security'],
    parts: [],
  },
  guard: {
    key: 'features.guard',
    on: true,
    default: true,
    layer: 'default',
    model: false,
    scopes: [...ALL],
    project: 'on-only',
    offWins: false,
    effects: ['security'],
    parts: [],
  },
  away: {
    key: 'features.away',
    on: true,
    default: true,
    layer: 'default',
    model: false,
    scopes: [...ALL],
    project: 'on-only',
    offWins: false,
    effects: [],
    parts: [],
  },
  alerts: {
    key: 'alerts.enabled',
    on: true,
    default: true,
    layer: 'default',
    model: false,
    scopes: [...ALL],
    project: 'off-only',
    offWins: true,
    effects: [],
    parts: [
      {
        key: 'flow.triggers.alerts.enabled',
        on: false,
        default: false,
        layer: 'owner',
        model: true,
        scopes: [...ALL],
        project: 'off-only',
        offWins: true,
      },
    ],
  },
  scores: {
    key: 'features.scores',
    on: false,
    default: true,
    layer: 'project',
    model: false,
    scopes: [...ALL],
    project: 'on-only',
    offWins: false,
    effects: [],
    parts: [],
  },
  judge: {
    key: 'features.judge',
    on: true,
    default: false,
    layer: 'user',
    model: true,
    scopes: [...OWNER],
    project: null,
    offWins: false,
    effects: [],
    parts: [
      {
        key: 'scoring.auto',
        on: false,
        default: false,
        layer: 'default',
        model: true,
        scopes: [...USER],
        project: null,
        offWins: false,
      },
    ],
  },
  bench: {
    key: 'features.bench',
    on: false,
    default: false,
    layer: 'default',
    model: true,
    scopes: [...OWNER],
    project: null,
    offWins: false,
    effects: [],
    parts: [
      {
        key: 'bench.auto',
        on: false,
        default: false,
        layer: 'user',
        model: true,
        scopes: [...USER],
        project: null,
        offWins: false,
      },
    ],
  },
  kaizen: {
    key: 'features.kaizen',
    on: false,
    default: false,
    layer: 'default',
    model: true,
    scopes: [...USER],
    project: null,
    offWins: false,
    effects: ['security'],
    parts: [],
  },
  monitor: {
    key: 'monitor.scripts',
    on: true,
    default: true,
    layer: 'default',
    model: false,
    scopes: [...USER],
    project: null,
    offWins: false,
    effects: ['security'],
    parts: [
      {
        key: 'monitor.analyze',
        on: false,
        default: false,
        layer: 'default',
        model: true,
        scopes: [...USER],
        project: null,
        offWins: false,
      },
    ],
  },
  schedules: {
    key: null,
    on: true,
    default: false,
    layer: 'default',
    model: false,
    scopes: [],
    project: null,
    offWins: false,
    effects: [],
    parts: [
      {
        key: 'flow.triggers.maintain.enabled',
        on: true,
        default: false,
        layer: 'owner',
        model: true,
        scopes: [...ALL],
        project: 'off-only',
        offWins: false,
      },
    ],
  },
} satisfies Features;

// The rows of sample, by area.
const grouped = [
  {
    area: 'sessions',
    rows: [
      {
        feature: 'rules',
        key: 'features.rules',
        on: true,
        source: null,
        model: false,
        effects: ['security'],
        confirmOff: true,
        parts: [],
      },
      {
        feature: 'guard',
        key: 'features.guard',
        on: true,
        source: null,
        model: false,
        effects: ['security'],
        confirmOff: true,
        parts: [],
      },
      {
        feature: 'away',
        key: 'features.away',
        on: true,
        source: null,
        model: false,
        effects: [],
        confirmOff: false,
        parts: [],
      },
      {
        feature: 'alerts',
        key: 'alerts.enabled',
        on: true,
        source: null,
        model: false,
        effects: [],
        confirmOff: false,
        parts: [{ key: 'flow.triggers.alerts.enabled', on: false, source: 'owner', model: true }],
      },
    ],
  },
  {
    area: 'scoring',
    rows: [
      {
        feature: 'scores',
        key: 'features.scores',
        on: false,
        source: 'project',
        model: false,
        effects: [],
        confirmOff: false,
        parts: [],
      },
      {
        feature: 'judge',
        key: 'features.judge',
        on: true,
        source: 'user',
        model: true,
        effects: [],
        confirmOff: false,
        parts: [{ key: 'scoring.auto', on: false, source: null, model: true }],
      },
    ],
  },
  {
    area: 'improvement',
    rows: [
      {
        feature: 'bench',
        key: 'features.bench',
        on: false,
        source: null,
        model: true,
        effects: [],
        confirmOff: false,
        parts: [{ key: 'bench.auto', on: false, source: 'user', model: true }],
      },
      {
        feature: 'kaizen',
        key: 'features.kaizen',
        on: false,
        source: null,
        model: true,
        effects: ['security'],
        confirmOff: true,
        parts: [],
      },
      {
        feature: 'monitor',
        key: 'monitor.scripts',
        on: true,
        source: null,
        model: false,
        effects: ['security'],
        confirmOff: true,
        parts: [{ key: 'monitor.analyze', on: false, source: null, model: true }],
      },
      {
        feature: 'schedules',
        key: null,
        on: true,
        source: null,
        model: false,
        effects: [],
        confirmOff: false,
        parts: [{ key: 'flow.triggers.maintain.enabled', on: true, source: 'owner', model: true }],
      },
    ],
  },
];

const withUnknown: Features = {
  guard: sample.guard,
  nightly: {
    key: 'features.nightly',
    on: true,
    default: false,
    layer: 'project',
    model: false,
    scopes: [...ALL],
    project: 'on-only',
    offWins: false,
    effects: [],
    parts: [],
  },
};

const groupedUnknown = [
  {
    area: 'sessions',
    rows: [
      {
        feature: 'guard',
        key: 'features.guard',
        on: true,
        source: null,
        model: false,
        effects: ['security'],
        confirmOff: true,
        parts: [],
      },
    ],
  },
  {
    area: 'other',
    rows: [
      {
        feature: 'nightly',
        key: 'features.nightly',
        on: true,
        source: 'project',
        model: false,
        effects: [],
        confirmOff: false,
        parts: [],
      },
    ],
  },
];

describe('features rows', () => {
  it('groups features by area in order and omits empty areas', () => {
    expect(featureGroups(sample)).toEqual(grouped);
  });

  it('places features of no known area in other', () => {
    expect(featureGroups(withUnknown)).toEqual(groupedUnknown);
  });
});

describe('features source', () => {
  it('names the config layer only when a config sets the feature, never for default', () => {
    expect(featureSource('default')).toBeNull();
    expect(featureSource('user')).toBe('user');
    expect(featureSource('owner')).toBe('owner');
    expect(featureSource('local')).toBe('local');
    expect(featureSource('project')).toBe('project');

    const sources = Object.fromEntries(
      featureGroups(sample)
        .flatMap(({ rows }) => rows)
        .map(({ feature, source }) => [feature, source]),
    );
    expect(sources).toEqual({
      rules: null,
      guard: null,
      away: null,
      alerts: null,
      scores: 'project',
      judge: 'user',
      bench: null,
      kaizen: null,
      monitor: null,
      schedules: null,
    });
  });
});

describe('features security confirm', () => {
  it('asks for confirmation only when turning off a feature marked as affecting security', () => {
    expect(needsSecurityConfirm({ effects: ['security'] }, false)).toBe(true);
    expect(needsSecurityConfirm({ effects: ['merging', 'security'] }, false)).toBe(true);
    expect(needsSecurityConfirm({ effects: ['security'] }, true)).toBe(false);
    expect(needsSecurityConfirm({ effects: ['merging'] }, false)).toBe(false);
    expect(needsSecurityConfirm({ effects: [] }, false)).toBe(false);
    expect(needsSecurityConfirm({ effects: [] }, true)).toBe(false);
  });
});
