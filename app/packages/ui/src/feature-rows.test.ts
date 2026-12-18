import type { FeatureStates } from '@cedarloom/core';
import { describe, expect, it } from 'vitest';
import { featureGroups, featureSource, needsSecurityConfirm } from './feature-rows.ts';

type Features = FeatureStates['features'];

const sample = {
  rules: { on: true, default: true, layer: 'default', model: false, effects: ['security'] },
  guard: { on: true, default: true, layer: 'default', model: false, effects: ['security'] },
  away: { on: true, default: true, layer: 'default', model: false, effects: [] },
  scores: { on: false, default: true, layer: 'local', model: false, effects: [] },
  judge: { on: true, default: false, layer: 'user', model: true, effects: [] },
  bench: { on: false, default: false, layer: 'default', model: true, effects: [] },
  kaizen: { on: false, default: false, layer: 'default', model: true, effects: ['security'] },
} satisfies Features;

describe('features rows', () => {
  it('groups features by area in order, omits empty areas, and places unknown features in other', () => {
    expect(featureGroups(sample)).toEqual([
      {
        area: 'sessions',
        rows: [
          { feature: 'rules', on: true, source: null, model: false, effects: ['security'], confirmOff: true },
          { feature: 'guard', on: true, source: null, model: false, effects: ['security'], confirmOff: true },
          { feature: 'away', on: true, source: null, model: false, effects: [], confirmOff: false },
        ],
      },
      {
        area: 'scoring',
        rows: [
          { feature: 'scores', on: false, source: 'local', model: false, effects: [], confirmOff: false },
          { feature: 'judge', on: true, source: 'user', model: true, effects: [], confirmOff: false },
        ],
      },
      {
        area: 'improvement',
        rows: [
          { feature: 'bench', on: false, source: null, model: true, effects: [], confirmOff: false },
          { feature: 'kaizen', on: false, source: null, model: true, effects: ['security'], confirmOff: true },
        ],
      },
    ]);

    const withUnknown: Features = {
      guard: sample.guard,
      nightly: { on: true, default: false, layer: 'project', model: false, effects: [] },
    };
    expect(featureGroups(withUnknown)).toEqual([
      {
        area: 'sessions',
        rows: [{ feature: 'guard', on: true, source: null, model: false, effects: ['security'], confirmOff: true }],
      },
      {
        area: 'other',
        rows: [{ feature: 'nightly', on: true, source: 'project', model: false, effects: [], confirmOff: false }],
      },
    ]);
  });
});

describe('features source', () => {
  it('names the config layer only when a config sets the feature, never for default', () => {
    expect(featureSource('default')).toBeNull();
    expect(featureSource('user')).toBe('user');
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
      scores: 'local',
      judge: 'user',
      bench: null,
      kaizen: null,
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
