import { NO_WAITS, QUIET_COUNTS } from './task-samples.ts';
import { describe, expect, it } from 'vitest';
import { type FeatureStates, partRefusal, scopeRefusal } from './config.ts';
import { IssueRef, RepoName, WatcherOverview } from './watcher-control.ts';
import { JobRows, Measures, TaskRecords } from './measures.ts';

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
  actions: null,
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
  reverts: 1,
  fixedAfterRate: 0.5,
  footprintThreshold: null,
  addressedRate: {},
  roundGate: { threads: 0, wouldSkip: 0, wouldSkipShare: 0 },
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

const emptyPhases = {
  queued: null,
  claimed: null,
  build: null,
  push: null,
  ci: [],
  review: [],
  fix: [],
  owner: [],
  merge: null,
};

it('null agent tasks: parses task jobs whose agent is null or omitted as null', () => {
  const tasks = TaskRecords.parse([
    {
      repo: 'acme/app',
      issue: null,
      pr: 1,
      outcome: 'merged',
      start: '2026-12-09T10:24:25.000Z',
      end: '2026-12-09T11:49:50.000Z',
      phases: emptyPhases,
      counts: QUIET_COUNTS,
      jobs: [
        { kind: 'follow-up', outcome: null, tokens: null, reason: null },
        { kind: 'build', agent: null, outcome: null, tokens: null, reason: null },
      ],
      score: 83,
      shares: { time: { fix: 1 }, tokens: null },
      waits: NO_WAITS,
    },
  ]);
  expect(tasks[0]?.jobs.map(({ agent }) => agent)).toEqual([null, null]);
});

it('null agent measures: parses measures rows whose agent is null or omitted as null', () => {
  const row = {
    repo: 'acme/app',
    issue: null,
    pr: 1,
    job: 'j1',
    kind: 'follow-up',
    start: '2026-12-09T10:24:25.000Z',
    end: '2026-12-09T11:49:50.000Z',
    outcome: null,
    tokens: null,
    taskOutcome: 'merged',
    taskScore: 83,
  };
  const rows = JobRows.parse([row, { ...row, job: 'j2', agent: null }]);
  expect(rows.map(({ agent }) => agent)).toEqual([null, null]);
});

// The features with bench off as the layer set it and scores on by default, in the repository repo or outside one.
const featuresIn = (layer: FeatureStates['features'][string]['layer'], repo: string | null): FeatureStates => ({
  user: '/home/me/.config/cedarloom/cedarloom.json',
  repo,
  features: {
    bench: {
      on: false,
      default: false,
      layer,
      model: true,
      effects: [],
      parts: [{ key: 'bench.auto', on: false, default: false, layer: 'default' }],
    },
    scores: { on: true, default: true, layer: 'default', model: false, effects: [], parts: [] },
    judge: { on: false, default: false, layer: 'default', model: true, effects: [], parts: [] },
    kaizen: { on: false, default: false, layer: 'default', model: true, effects: [], parts: [] },
  },
});

describe('the scopes a feature change may use', () => {
  it('scope picker: refuses the project scope for a feature that calls a model or to turn one off, kaizen outside the user config, a scope under the layer that set it, local outside a repository, and a name no feature has', () => {
    type Change = { layer?: 'default' | 'local'; repo?: string | null; feature?: string; on?: boolean };
    const refusal = (scope: 'user' | 'local' | 'project', change: Change = {}) => {
      const { layer = 'default', repo = 'acme/app', feature = 'bench', on = true } = change;
      return scopeRefusal(featuresIn(layer, repo), feature, scope, on)?.params['reason'] ?? null;
    };
    expect(refusal('user')).toBeNull();
    expect(refusal('local')).toBeNull();
    expect(refusal('project')).toBe('spends');
    expect(refusal('project', { feature: 'judge' })).toBe('spends');
    expect(refusal('local', { feature: 'kaizen' })).toBe('user_only');
    expect(refusal('project', { feature: 'kaizen' })).toBe('user_only');
    expect(refusal('user', { feature: 'kaizen' })).toBeNull();
    expect(refusal('project', { feature: 'scores' })).toBeNull();
    expect(refusal('project', { feature: 'scores', on: false })).toBe('on_only');
    expect(refusal('user', { feature: 'scores', on: false })).toBeNull();
    expect(refusal('user', { layer: 'local' })).toBe('overridden');
    expect(refusal('local', { layer: 'local' })).toBeNull();
    expect(refusal('local', { repo: null })).toBe('no_repo');
    expect(scopeRefusal(featuresIn('local', 'acme/app'), 'bench', 'user', true)).toEqual({
      code: 'config.scope',
      params: { key: 'features.bench', scope: 'user', reason: 'overridden', layer: 'local' },
    });
    expect(scopeRefusal(featuresIn('default', 'acme/app'), 'nightly', 'user', true)).toEqual({
      code: 'config.feature',
      params: { key: 'features.nightly' },
    });
    expect(scopeRefusal(featuresIn('default', 'acme/app'), 'constructor', 'user', true)).toEqual({
      code: 'config.feature',
      params: { key: 'features.constructor' },
    });
  });

  it('part switch: takes a part of the feature in the user config alone, also where a layer over it sets the feature, and refuses a key the feature does not list', () => {
    const states = featuresIn('local', 'acme/app');
    expect(partRefusal(states, 'bench', 'bench.auto', 'user')).toBeNull();
    expect(partRefusal(states, 'bench', 'bench.auto', 'local')?.params['reason']).toBe('user_only');
    expect(partRefusal(states, 'bench', 'bench.auto', 'project')?.params['reason']).toBe('user_only');
    expect(partRefusal(states, 'bench', 'merge.auto', 'user')).toEqual({
      code: 'config.feature',
      params: { key: 'merge.auto' },
    });
  });
});

describe('repo name azure', () => {
  it('reads GitHub and Azure DevOps repository names, and refuses a part that is a path step or starts with a dash', () => {
    for (const name of ['acme/app', 'contoso/fabrikam/web-app', 'fabrikam/web.app', 'contoso/Fabrikam_Fiber/repo.v2'])
      expect([name, RepoName.safeParse(name).success]).toEqual([name, true]);
    for (const name of [
      'acme',
      'a/b/c/d',
      'acme/..',
      'acme/./x',
      'contoso/../repo',
      '-x/app',
      'acme/-app',
      'acme/app/-x',
      'a b/c',
      'acme/',
    ])
      expect([name, RepoName.safeParse(name).success]).toEqual([name, false]);
    expect(IssueRef.safeParse('contoso/fabrikam/web#12').success).toBe(true);
    expect(IssueRef.safeParse('acme/..#12').success).toBe(false);
  });
});
