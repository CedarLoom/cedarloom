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

// The features with bench off as the layer set it, scores on by default, and the automatic-run features, in repo or outside one.
const ALL_SCOPES = ['user', 'owner', 'local', 'project'] as const;
const OWNER_SCOPES = ['user', 'owner', 'local'] as const;
const USER_SCOPE = ['user'] as const;
type Layer = FeatureStates['features'][string]['layer'];
type ScopeList = readonly ('user' | 'owner' | 'local' | 'project')[];
type PartState = FeatureStates['features'][string]['parts'][number];
type FeatureEntry = FeatureStates['features'][string];

const partOf = (
  key: string,
  scopes: ScopeList,
  project: 'on-only' | 'off-only' | null,
  extra: Partial<PartState> = {},
): PartState => ({
  key,
  on: false,
  default: false,
  layer: 'default',
  model: true,
  scopes: [...scopes],
  project,
  offWins: false,
  ...extra,
});

const featOf = (entry: Partial<FeatureEntry> & { key: string | null }): FeatureEntry => ({
  on: false,
  default: false,
  layer: 'default',
  model: false,
  scopes: [...ALL_SCOPES],
  project: 'on-only',
  offWins: false,
  effects: [],
  parts: [],
  ...entry,
});

const featuresIn = (layer: Layer, repo: string | null): FeatureStates => ({
  user: '/home/me/.config/cedarloom/cedarloom.json',
  repo,
  features: {
    bench: featOf({
      key: 'features.bench',
      layer,
      model: true,
      scopes: [...OWNER_SCOPES],
      project: null,
      parts: [partOf('bench.auto', USER_SCOPE, null)],
    }),
    scores: featOf({ key: 'features.scores', on: true, default: true }),
    judge: featOf({
      key: 'features.judge',
      model: true,
      scopes: [...OWNER_SCOPES],
      project: null,
      parts: [partOf('scoring.auto', USER_SCOPE, null)],
    }),
    kaizen: featOf({ key: 'features.kaizen', model: true, scopes: [...USER_SCOPE], project: null }),
    alerts: featOf({
      key: 'alerts.enabled',
      on: true,
      default: true,
      project: 'off-only',
      offWins: true,
      parts: [partOf('alerts.fix', ALL_SCOPES, 'off-only', { layer, offWins: true })],
    }),
    monitor: featOf({
      key: 'monitor.scripts',
      on: true,
      default: true,
      scopes: [...USER_SCOPE],
      project: null,
      effects: ['security'],
      parts: [partOf('monitor.analyze', USER_SCOPE, null)],
    }),
    schedules: featOf({
      key: null,
      scopes: [],
      project: null,
      parts: [partOf('flow.triggers.maintain.enabled', ALL_SCOPES, 'off-only', { layer })],
    }),
  },
});

describe('the scopes a feature change may use', () => {
  it('scope picker: refuses invalid scopes, project direction, overriding layers, missing repos and unknown features', () => {
    type Change = { layer?: 'default' | 'owner' | 'local'; repo?: string | null; feature?: string; on?: boolean };
    const refusal = (scope: 'user' | 'owner' | 'local' | 'project', change: Change = {}) => {
      const { layer = 'default', repo = 'acme/app', feature = 'bench', on = true } = change;
      return scopeRefusal(featuresIn(layer, repo), feature, scope, on)?.params['reason'] ?? null;
    };
    expect(refusal('user')).toBeNull();
    expect(refusal('owner')).toBeNull();
    expect(refusal('local')).toBeNull();
    expect(refusal('project')).toBe('spends');
    expect(refusal('project', { feature: 'judge' })).toBe('spends');
    expect(refusal('owner', { feature: 'kaizen' })).toBe('user_only');
    expect(refusal('local', { feature: 'kaizen' })).toBe('user_only');
    expect(refusal('project', { feature: 'kaizen' })).toBe('user_only');
    expect(refusal('user', { feature: 'kaizen' })).toBeNull();
    expect(refusal('owner', { feature: 'monitor' })).toBe('user_only');
    expect(refusal('user', { feature: 'monitor' })).toBeNull();
    expect(refusal('project', { feature: 'scores' })).toBeNull();
    expect(refusal('project', { feature: 'scores', on: false })).toBe('on_only');
    expect(refusal('user', { feature: 'scores', on: false })).toBeNull();
    expect(refusal('project', { feature: 'alerts', on: false })).toBeNull();
    expect(refusal('project', { feature: 'alerts', on: true })).toBe('off_only');
    expect(refusal('owner', { feature: 'alerts', on: false })).toBeNull();
    expect(refusal('user', { layer: 'owner' })).toBe('overridden');
    expect(refusal('owner', { layer: 'owner' })).toBeNull();
    expect(refusal('owner', { layer: 'local' })).toBe('overridden');
    expect(refusal('user', { layer: 'local' })).toBe('overridden');
    expect(refusal('local', { layer: 'local' })).toBeNull();
    expect(refusal('owner', { repo: null })).toBe('no_repo');
    expect(refusal('local', { repo: null })).toBe('no_repo');
    expect(scopeRefusal(featuresIn('local', 'acme/app'), 'bench', 'user', true)).toEqual({
      code: 'config.scope',
      params: { key: 'features.bench', scope: 'user', reason: 'overridden', layer: 'local' },
    });
    expect(scopeRefusal(featuresIn('default', 'acme/app'), 'schedules', 'user', true)).toEqual({
      code: 'config.feature',
      params: { key: 'schedules' },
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
});

const partReason = (
  s: FeatureStates,
  req: { feature: string; part: string; scope: 'user' | 'owner' | 'local' | 'project'; on?: boolean },
) => partRefusal(s, { on: true, ...req })?.params['reason'] ?? null;

describe('the scopes a feature part may use', () => {
  it('part switch: respects each part scope list, project direction, overriding layer, and repository requirement', () => {
    const states = featuresIn('local', 'acme/app');
    expect(partReason(states, { feature: 'bench', part: 'bench.auto', scope: 'user' })).toBeNull();
    expect(partReason(states, { feature: 'bench', part: 'bench.auto', scope: 'owner' })).toBe('user_only');
    expect(partReason(states, { feature: 'bench', part: 'bench.auto', scope: 'local' })).toBe('user_only');
    expect(partReason(states, { feature: 'bench', part: 'bench.auto', scope: 'project' })).toBe('user_only');
    expect(partReason(states, { feature: 'monitor', part: 'monitor.analyze', scope: 'owner' })).toBe('user_only');
    expect(partRefusal(states, { feature: 'bench', part: 'merge.auto', scope: 'user', on: true })).toEqual({
      code: 'config.feature',
      params: { key: 'merge.auto' },
    });
    const fresh = featuresIn('default', 'acme/app');
    expect(partReason(fresh, { feature: 'alerts', part: 'alerts.fix', scope: 'owner' })).toBeNull();
    expect(partReason(fresh, { feature: 'alerts', part: 'alerts.fix', scope: 'project', on: false })).toBeNull();
    expect(partReason(fresh, { feature: 'alerts', part: 'alerts.fix', scope: 'project', on: true })).toBe('off_only');
    expect(
      partReason(fresh, { feature: 'schedules', part: 'flow.triggers.maintain.enabled', scope: 'owner' }),
    ).toBeNull();
    expect(
      partReason(fresh, { feature: 'schedules', part: 'flow.triggers.maintain.enabled', scope: 'project', on: true }),
    ).toBe('off_only');
    expect(partReason(states, { feature: 'alerts', part: 'alerts.fix', scope: 'owner' })).toBe('overridden');
    expect(partReason(featuresIn('user', 'acme/app'), { feature: 'alerts', part: 'alerts.fix', scope: 'owner' })).toBe(
      'overridden',
    );
    expect(
      partReason(featuresIn('user', 'acme/app'), { feature: 'alerts', part: 'alerts.fix', scope: 'user' }),
    ).toBeNull();
    const base = featuresIn('default', 'acme/app');
    const ownerOn: FeatureStates = {
      ...base,
      features: {
        ...base.features,
        alerts: featOf({
          key: 'alerts.enabled',
          on: true,
          default: true,
          project: 'off-only',
          offWins: true,
          parts: [partOf('alerts.fix', ALL_SCOPES, 'off-only', { on: true, layer: 'owner', offWins: true })],
        }),
      },
    };
    expect(partReason(ownerOn, { feature: 'alerts', part: 'alerts.fix', scope: 'user', on: false })).toBeNull();
    expect(partReason(featuresIn('default', null), { feature: 'alerts', part: 'alerts.fix', scope: 'owner' })).toBe(
      'no_repo',
    );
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
