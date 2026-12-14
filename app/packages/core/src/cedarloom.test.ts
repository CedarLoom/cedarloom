import { describe, expect, it } from 'vitest';
import { type FeatureStates, Measures, scopeRefusal, WatcherOverview } from './cedarloom.ts';

const limits = [
  { name: 'host', workers: 2, open: 3, starting: 1, maxOpenPullRequests: 10 },
  { name: 'repo acme/site', workers: 1, open: 1, starting: 0, maxWorkers: 2, maxOpenPullRequests: 3 },
];

const overview = {
  since: '2026-11-19T05:00:00.000Z',
  health: {
    running: true,
    pid: 4242,
    polled: '2026-11-19T05:58:00.000Z',
    ended: null,
    sessionProvider: 'plain',
    maxWorkers: 'auto',
  },
  limits,
  inProgress: [],
  pullRequests: [],
  merged: [],
  held: [],
  ready: [],
  next: [],
};

const measures = {
  merges: 4,
  firstTryRate: 0.75,
  ownerStops: 1,
  heldStarts: 5,
  heldByReason: { 'worker cap': 3, blocked: 2 },
  medianHours: { claimToPr: 1.5, prToOwner: 2, ownerToMerge: 3, claimToMerge: 6.5 },
  ownerTouchesPerMerge: 1.25,
  runs: { withOwner: 2 },
  window: { since: '2026-11-26T12:00:00.000Z', until: '2026-12-03T12:00:00.000Z' },
};

describe('the cedarloom JSON', () => {
  it('kept fields: the limits of each scope and the held starts, first tries and owner stops of the measures', () => {
    expect(WatcherOverview.parse(overview).limits).toEqual([
      { name: 'host', workers: 2, open: 3, starting: 1, maxOpenPullRequests: 10 },
      { name: 'repo acme/site', workers: 1, open: 1, starting: 0, maxWorkers: 2, maxOpenPullRequests: 3 },
    ]);
    const kept = Measures.parse(measures);
    expect([kept.firstTryRate, kept.ownerStops, kept.heldStarts, kept.heldByReason]).toEqual([
      0.75,
      1,
      5,
      { 'worker cap': 3, blocked: 2 },
    ]);
  });
});

// The features with bench off as the layer set it, in the repository repo or outside one.
const benchOff = (layer: FeatureStates['features']['bench']['layer'], repo: string | null): FeatureStates => ({
  user: '/home/me/.config/cedarloom/cedarloom.json',
  repo,
  features: { bench: { on: false, layer } },
});

describe('the scopes a feature change may use', () => {
  it('scope picker: refuses the project scope for bench, a scope under the layer that set it, and local outside a repository', () => {
    const refusal = (layer: 'default' | 'local', repo: string | null, scope: 'user' | 'local' | 'project') =>
      scopeRefusal(benchOff(layer, repo), 'bench', scope)?.params['reason'] ?? null;
    expect(refusal('default', 'acme/app', 'user')).toBeNull();
    expect(refusal('default', 'acme/app', 'local')).toBeNull();
    expect(refusal('default', 'acme/app', 'project')).toBe('spends');
    expect(refusal('local', 'acme/app', 'user')).toBe('overridden');
    expect(refusal('local', 'acme/app', 'local')).toBeNull();
    expect(refusal('default', null, 'local')).toBe('no_repo');
    expect(scopeRefusal(benchOff('local', 'acme/app'), 'bench', 'user')).toEqual({
      code: 'config.scope',
      params: { key: 'features.bench', scope: 'user', reason: 'overridden', layer: 'local' },
    });
  });
});
