import { readFileSync } from 'node:fs';
import { githubPages } from '../src/fixtures/pages.ts';
import { healthReport, recordedRead, resources } from './fixtures.ts';
import { agentsRead } from './view-fixtures.ts';
import {
  AgentSetup,
  AttentionMarks,
  TaskEvents,
  AttentionThresholds,
  ChoicesMade,
  ChoicesReplayed,
  CliCompat,
  FeatureStates,
  Flow,
  History,
  Improvements,
  LogRead,
  MergeCosts,
  MishapLog,
  Report,
  AutonomyFull,
  OwnerStepsResult,
  ProposalList,
  ProjectSettings,
  ProjectStates,
  PullView,
  Resources,
  RubricScores,
  RunListResult,
  SettingsRead,
  HealthReport,
  SetupChecks,
  WatchedRepos,
  StartQueueResult,
  TaskRecords,
  UsageResult,
  WatcherOverviewResult,
  WatcherRunsResult,
  BenchPlan,
  BenchDiff,
  BenchRunList,
  BenchShow,
  BenchShowTry,
  BenchSuggested,
  BenchSuites,
  BenchToday,
  BenchUse,
  CausesPlan,
  KaizenAutoState,
  ScoreUnscored,
} from '@cedarloom/core';
import {
  minutesBefore,
  FIELD,
  TIDE,
  APP,
  CLI,
  GATE_HEAD,
  tasks,
  ARTIFACT,
  taskRuns,
  endedRun,
  flow,
} from './showcase-tasks.ts';
import {
  proposals,
  overview,
  queue,
  todo,
  logs,
  usage,
  watcherRuns,
  scores,
  unscored,
  causesPlan,
  improvements,
  mishaps,
} from './showcase-watcher.ts';

// The recorded bench run the showcase opens.
const benchRun = '20261209070000000';
// The tasks of its suite.
const benchTasks: BenchSuites['suites'][number]['tasks'] = [
  { title: `${TIDE}#61`, heading: 'Export a survey as CSV', risk: 'medium', size: 'S' },
  { title: `${TIDE}#64`, heading: 'Correct the year in the footer', risk: 'medium', size: 'XS' },
  { title: `${TIDE}#70`, heading: 'Retry a failed upload twice', risk: 'high', size: 'M' },
  { title: `${TIDE}#73`, heading: 'Keep a draft while offline', risk: 'high', size: 'L' },
  { title: `${TIDE}#75`, heading: 'Sign in with a passkey', risk: 'critical', size: 'M' },
];
const mergeCosts: object = JSON.parse(
  readFileSync(new URL('../../use-cases/src/fixtures/measures-cost.json', import.meta.url), 'utf8'),
);

// What the projects read adds to each repository: its default branch and a clean clone in step.
const REPO_STATUS = {
  defaultBranch: 'main',
  unreleased: 4,
  clone: { branch: 'main', behind: 0, ahead: 0, dirty: false },
};

// The pull request the open owner gate holds, at the gate's commit, with its checks passed and one review.
const recordedPull = PullView.parse(recordedRead('pr.json'));
const heldPull = PullView.parse({
  ...recordedPull,
  repo: APP,
  number: 89,
  title: 'Show the week number in the readings date picker',
  head: GATE_HEAD,
  status: 'open',
  runs: recordedPull.runs.map((run) => Object.assign({}, run, { state: 'completed', conclusion: 'SUCCESS' })),
  reviews: [{ start: minutesBefore(70), end: minutesBefore(58), findings: { blocking: 0, important: 0, minor: 1 } }],
  task: { issue: 86, tracker: null, title: null, outcome: null, risk: 'critical', score: null, cost_usd: 2.31 },
});

/** Each answer of the app's API, by method and path, that the showcase views ask for. */
export const ANSWERS: Record<string, unknown> = {
  'GET /api/session': { csrf: 'showcase', readOnly: false },
  'GET /api/flows': { templates: [] },
  'GET /api/settings/overrides': { overrides: [{ key: 'daysKept', by: [APP] }], findings: [] },
  'GET /api/overview': WatcherOverviewResult.parse(overview),
  'GET /api/queue': StartQueueResult.parse(queue),
  'GET /api/todo': OwnerStepsResult.parse(todo),
  'GET /api/health': HealthReport.parse(healthReport),
  'GET /api/setup': SetupChecks.parse({
    checks: [
      { id: 'plugin', status: 'pass', text: 'cedarloom plugin installed' },
      { id: 'gh', status: 'pass', text: 'gh: logged in' },
      { id: 'disk', status: 'pass', text: 'free disk 112 GiB' },
      { id: 'watcher', status: 'pass', text: 'watcher running' },
    ],
  }),
  'GET /api/thresholds': AttentionThresholds.parse({
    stalePollMinutes: 10,
    failedTaskHours: 24,
    usageNearPoints: 5,
    stuckMinutes: 30,
  }),
  'GET /api/attention': AttentionMarks.parse({ marks: [] }),
  'GET /api/resources': Resources.parse(resources),
  'GET /api/accounts': UsageResult.parse(usage),
  'GET /api/watcher/runs': WatcherRunsResult.parse(watcherRuns),
  'GET /api/tasks': { tasks: TaskRecords.parse(tasks) },
  // What the last days cost, the most for the API.
  'GET /api/report': Report.parse({
    sessions: [],
    tokens: [
      { repo: TIDE, day: minutesBefore(0).slice(0, 10), model: 'opus', tokens: 9_400_000, costUsd: 14.8 },
      { repo: APP, day: minutesBefore(0).slice(0, 10), model: 'sonnet', tokens: 3_100_000, costUsd: 4.1 },
      { repo: TIDE, day: minutesBefore(2 * 24 * 60).slice(0, 10), model: 'opus', tokens: 41_000_000, costUsd: 63.5 },
    ],
    calls: [],
    tasks: [],
    held: [],
    mishaps: [],
  }),
  'GET /api/task-runs': taskRuns,
  'GET /api/task-events': TaskEvents.parse({
    goneBefore: null,
    goneFrom: '2027-03-08T10:40:00.000Z',
    unread: 0,
    events: [
      ['2026-12-08T08:00', 'step', 'build', 'claude opus', 'ok', 2.1],
      ['2026-12-08T08:20', 'refusal', 'build', 'claude', 'gh-merge: gh pr merge'],
      ['2026-12-08T08:55', 'push', null, 'watcher', '4f2a9c1'],
      ['2026-12-08T09:05', 'ci', null, 'CI', 'red'],
      ['2026-12-08T09:10', 'step', 'review', 'codex gpt-6', 'ok', 0.6],
      ['2026-12-08T09:30', 'review', 'review', 'codex', 'pass'],
      ['2026-12-08T09:35', 'question', 'review', 'watcher', 'Keep the old status code for retired stations?'],
      ['2026-12-08T10:05', 'answer', null, 'owner', 'No, answer 404'],
      ['2026-12-08T10:20', 'approval', null, 'owner', 'approved'],
      ['2026-12-08T10:40', 'merge', null, null, ''],
    ].map(([at, kind, step, by, detail, cost_usd]) => ({
      at: `${String(at)}:00.000Z`,
      kind,
      step,
      by,
      detail,
      cost_usd,
    })),
  }),
  // A text answer goes out as text/plain, as the server sends a text artifact.
  'GET /api/artifact': ARTIFACT,
  // The ended runs of the last 7 days that the Tasks view groups by template.
  'GET /api/runs': RunListResult.parse({
    runs: [
      endedRun('run-90', 'builtin/implement-review', 52, 'done'),
      endedRun('run-91', 'builtin/implement-review', 38, 'failed'),
      endedRun('run-92', 'builtin/implement-review', 61, 'done'),
      endedRun('run-93', 'builtin/implement-review', 44, 'done'),
      endedRun('run-94', 'builtin/shape', 12, 'done'),
      endedRun('run-95', 'builtin/shape', 18, 'failed'),
    ],
    findings: [],
  }),
  // The runs of the overview's two running jobs, each at its job's step, and the owner gate of the green pull request 89.
  'GET /api/held': { answers: [] },
  'GET /api/journal': RunListResult.parse({
    runs: [
      { runId: 'run-52', repo: FIELD, tracker: null, issue: 52, pr: null, risk: 'high', step: 'build', gates: {} },
      {
        runId: 'run-106',
        repo: TIDE,
        tracker: null,
        issue: null,
        pr: 106,
        risk: 'medium',
        step: 'follow-up',
        gates: {},
      },
      {
        runId: 'flow-89',
        repo: APP,
        tracker: null,
        issue: null,
        pr: 89,
        risk: 'critical',
        step: null,
        gates: {
          [`owner-${GATE_HEAD}`]: { kind: 'owner', status: 'open', headSha: GATE_HEAD, openedAt: minutesBefore(35) },
        },
      },
    ],
    findings: [],
  }),
  'GET /api/pulls/view': { ...heldPull, findings: [] },
  'GET /api/cost': MergeCosts.parse({ ...mergeCosts, repos: flow.repos }),
  'GET /api/metrics': Flow.parse(flow),
  'GET /api/scores': RubricScores.parse(scores),
  'GET /api/score/unscored': ScoreUnscored.parse(unscored),
  'GET /api/causes/plan': CausesPlan.parse(causesPlan),
  'GET /api/kaizen-auto': KaizenAutoState.parse({
    auto: { tokensPerWeek: 2_000_000, actions: ['score', 'causes'], repos: null, hours: '20:00-06:00' },
    spent: 640_000,
    limited: false,
    waits: null,
  }),
  'GET /api/kaizen-runs/score': { running: false, of: [], lines: [] },
  'GET /api/kaizen-runs/causes': { running: false, of: [], lines: [] },
  'GET /api/improvements': Improvements.parse(improvements),
  'GET /api/mishaps': MishapLog.parse(mishaps),
  'GET /api/proposals': ProposalList.parse({ proposals }),
  'GET /api/logs': LogRead.parse(logs),
  'GET /api/choices': ChoicesMade.parse({ choices: [] }),
  'GET /api/autonomy-full': AutonomyFull.parse({ full: false }),
  'GET /api/cli/compat': CliCompat.parse({ status: 'ok', version: '0.12.0', app: '0.12.0' }),
  'GET /api/bench/runs': BenchRunList.parse(recordedRead('bench-runs.json')),
  'GET /api/bench/diff': BenchDiff.parse(recordedRead('bench-diff.json')),
  [`GET /api/bench/runs/${benchRun}`]: BenchShow.parse(recordedRead('bench-show.json')),
  // The run before, which the page of a run is read against.
  'GET /api/bench/runs/20261208130000000': BenchShow.parse(recordedRead('bench-show-earlier.json')),
  [`GET /api/bench/runs/${benchRun}/tries/1`]: BenchShowTry.parse(recordedRead('bench-show-try.json')),
  'POST /api/bench/plan': BenchPlan.parse({
    suite: 'default',
    tasks: benchTasks.map(({ title }) => title),
    configurations: ['claude/opus/high/full', 'claude/sonnet/medium/full', 'codex/gpt-6/high/full'],
    k: 2,
    runs: 30,
    estimate: { tokens: 24_600_000, usd: 61.4, ms: 27_000_000, unestimated: ['codex/gpt-6/high/full'] },
  }),
  'GET /api/bench/today': BenchToday.parse({
    suite: 'default',
    today: { agent: 'claude', model: 'opus', effort: 'high', variant: 'full' },
    models: [
      { agent: 'claude', model: 'opus', effort: 'high' },
      { agent: 'claude', model: 'sonnet', effort: 'medium' },
      { agent: 'codex', model: 'gpt-6', effort: 'high' },
    ],
    k: 2,
  }),
  'GET /api/bench/suggested': BenchSuggested.parse([
    {
      task: `${TIDE}#88`,
      title: 'feat(map): Show the tide at a tapped spot',
      kind: 'feat',
      size: 'M',
      risk: 'high',
      reason: 'several tries, score 62, merged 2026-12-04',
    },
    {
      task: `${TIDE}#81`,
      title: 'fix(table): Keep the header while the list scrolls',
      kind: 'fix',
      size: 'S',
      risk: 'medium',
      reason: 'first try, score 96, merged 2026-12-02',
    },
  ]),
  [`GET /api/bench/runs/${benchRun}/use`]: BenchUse.parse({
    run: benchRun,
    classes: [
      {
        risk: 'medium',
        tasks: 8,
        pick: 'claude/sonnet/medium/full',
        configuration: { agent: 'claude', model: 'sonnet', effort: 'medium', variant: 'full' },
        undecided: null,
        k: null,
        changes: [
          {
            key: 'build',
            current: [{ agent: 'claude', model: 'opus', effort: 'high' }],
            value: [
              { agent: 'claude', model: 'sonnet', effort: 'medium' },
              { agent: 'codex', model: 'gpt-6', effort: 'high', size: 'XS' },
            ],
          },
          { key: 'flow', current: [{ flow: 'builtin/implement' }], value: [{ flow: 'builtin/implement-review' }] },
        ],
        held: [],
      },
      {
        risk: 'high',
        tasks: 2,
        pick: 'claude/opus/high/full',
        configuration: { agent: 'claude', model: 'opus', effort: 'high', variant: 'full' },
        undecided: 'tasks',
        k: null,
        changes: [],
        held: [],
      },
    ],
    set: [
      {
        key: 'models.build.medium',
        value: [
          { agent: 'claude', model: 'sonnet', effort: 'medium' },
          { agent: 'codex', model: 'gpt-6', effort: 'high', size: 'XS' },
        ],
      },
      { key: 'flow.select', value: [{ when: { risk: ['medium'] }, template: 'builtin/implement-review' }] },
    ],
  }),
  'GET /api/bench/suites': BenchSuites.parse({
    suites: [
      {
        name: 'default',
        scope: 'user',
        tasks: benchTasks,
        configurations: [
          { agent: 'claude', model: 'sonnet', effort: 'medium', variant: 'full' },
          {
            agent: 'codex',
            model: 'gpt-6',
            effort: 'high',
            variant: 'full',
            flow: 'builtin/implement-review',
            review: { agent: 'claude', model: 'opus', effort: 'high' },
          },
        ],
      },
    ],
    findings: [],
  }),
  'GET /api/features': FeatureStates.parse({
    user: '/home/sam/.config/cedarloom/cedarloom.json',
    repo: 'acme/app',
    features: {
      rules: {
        key: 'features.rules',
        on: true,
        default: true,
        layer: 'default',
        model: false,
        scopes: ['user', 'owner', 'local', 'project'],
        project: 'on-only',
        effects: ['security'],
        parts: [],
      },
      guard: {
        key: 'features.guard',
        on: true,
        default: true,
        layer: 'user',
        model: false,
        scopes: ['user', 'owner', 'local', 'project'],
        project: 'on-only',
        effects: ['security'],
        parts: [],
      },
      away: {
        key: 'features.away',
        on: true,
        default: true,
        layer: 'default',
        model: false,
        scopes: ['user', 'owner', 'local', 'project'],
        project: 'on-only',
        effects: [],
        parts: [],
      },
      alerts: {
        key: 'alerts.enabled',
        on: true,
        default: true,
        layer: 'default',
        model: false,
        scopes: ['user', 'owner', 'local', 'project'],
        project: 'off-only',
        effects: [],
        parts: [
          {
            key: 'flow.triggers.alerts.enabled',
            on: false,
            default: false,
            layer: 'default',
            model: true,
            scopes: ['user', 'owner', 'local', 'project'],
            project: 'off-only',
          },
        ],
      },
      scores: {
        key: 'features.scores',
        on: true,
        default: true,
        layer: 'default',
        model: false,
        scopes: ['user', 'owner', 'local', 'project'],
        project: 'on-only',
        effects: [],
        parts: [],
      },
      judge: {
        key: 'features.judge',
        on: true,
        default: false,
        layer: 'local',
        model: true,
        scopes: ['user', 'owner', 'local'],
        project: null,
        effects: [],
        parts: [],
      },
      bench: {
        key: 'features.bench',
        on: true,
        default: false,
        layer: 'user',
        model: true,
        scopes: ['user', 'owner', 'local'],
        project: null,
        effects: [],
        parts: [],
      },
      kaizen: {
        key: 'features.kaizen',
        on: false,
        default: false,
        layer: 'default',
        model: true,
        scopes: ['user'],
        project: null,
        effects: ['security'],
        parts: [],
      },
      monitor: {
        key: 'monitor.scripts',
        on: true,
        default: true,
        layer: 'default',
        model: false,
        scopes: ['user'],
        project: null,
        effects: ['security'],
        parts: [],
      },
      schedules: {
        key: null,
        on: false,
        default: false,
        layer: 'default',
        model: false,
        scopes: [],
        project: null,
        effects: [],
        parts: [
          {
            key: 'flow.triggers.maintain.enabled',
            on: false,
            default: false,
            layer: 'default',
            model: true,
            scopes: ['user', 'owner', 'local', 'project'],
            project: 'off-only',
          },
          {
            key: 'flow.triggers.backlog.enabled',
            on: false,
            default: false,
            layer: 'default',
            model: true,
            scopes: ['user', 'owner', 'local', 'project'],
            project: 'off-only',
          },
          {
            key: 'flow.triggers.maintain-merges.enabled',
            on: false,
            default: false,
            layer: 'default',
            model: true,
            scopes: ['user', 'owner', 'local', 'project'],
            project: 'off-only',
          },
          {
            key: 'flow.triggers.backlog-merges.enabled',
            on: false,
            default: false,
            layer: 'default',
            model: true,
            scopes: ['user', 'owner', 'local', 'project'],
            project: 'off-only',
          },
          {
            key: 'flow.triggers.triage.enabled',
            on: false,
            default: false,
            layer: 'default',
            model: true,
            scopes: ['user', 'owner', 'local', 'project'],
            project: 'off-only',
          },
          {
            key: 'flow.triggers.triage-opened.enabled',
            on: false,
            default: false,
            layer: 'default',
            model: true,
            scopes: ['user', 'owner', 'local', 'project'],
            project: 'off-only',
          },
          {
            key: 'flow.triggers.analyze.enabled',
            on: false,
            default: false,
            layer: 'default',
            model: true,
            scopes: ['user', 'owner', 'local', 'project'],
            project: 'off-only',
          },
        ],
      },
    },
  }),
  // The settings of cedarloom's config schema, the fixture the fake cedarloom answers with, in the user config.
  'GET /api/settings': SettingsRead.parse({
    schema: JSON.parse(
      readFileSync(new URL('../../use-cases/src/fixtures/config-schema.json', import.meta.url), 'utf8'),
    ),
    values: {
      user: { stacks: true, mode: 'away', maxWorkers: 3, workerPermissionMode: 'auto', watch: { logLevel: 'info' } },
      owner: {},
      local: { daysKept: 14 },
      project: { priority: 'high' },
    },
    hidden: { user: ['notify.ntfy'], owner: [], local: [], project: [] },
    sources: {
      stacks: 'user',
      mode: 'user',
      maxWorkers: 'user',
      workerPermissionMode: 'user',
    },
    resolved: { 'autonomy.actions': { removals: { low: 'notify', medium: 'notify', high: 'ask', critical: 'ask' } } },
    inEffect: { stacks: true, mode: 'away' },
    repo: APP,
    host: { file: '/state/host.json', values: {}, error: null },
  }),
  'GET /api/watcher/repos': WatchedRepos.parse({
    pages: githubPages(FIELD, TIDE, APP, CLI),
    repos: [FIELD, TIDE, APP, CLI].map((repo) => ({
      repo,
      workMode: 'build',
      clone: repo === CLI ? null : `/home/owner/src/${repo.split('/')[1]}`,
    })),
    findings: [],
  }),
  'GET /api/projects': ProjectStates.parse({
    reads: [],
    projects: [
      { repo: FIELD, release: null, checks: 'SUCCESS', ...REPO_STATUS },
      {
        repo: TIDE,
        release: {
          tag: 'v3.8.0',
          published: '2026-12-09T16:05:00Z',
          url: `https://github.com/${TIDE}/releases/tag/v3.8.0`,
        },
        checks: 'FAILURE',
        ...REPO_STATUS,
      },
      {
        repo: APP,
        release: {
          tag: 'v2.1.4',
          published: '2026-12-02T10:40:00Z',
          url: `https://github.com/${APP}/releases/tag/v2.1.4`,
        },
        checks: 'PENDING',
        ...REPO_STATUS,
      },
      {
        repo: CLI,
        release: {
          tag: 'v0.9.2',
          published: '2026-11-21T08:15:00Z',
          url: `https://github.com/${CLI}/releases/tag/v0.9.2`,
        },
        checks: 'SUCCESS',
        ...REPO_STATUS,
      },
    ],
    findings: [],
  }),
  'GET /api/history': History.parse({
    entries: [
      {
        at: minutesBefore(12),
        kind: 'action',
        task: null,
        actor: 'app',
        agent: null,
        session: null,
        repo: null,
        command: 'config set',
        target: 'user daysKept',
        outcome: 'ok',
        reason: null,
        config: { scope: 'user', key: 'daysKept', before: 14, after: 7, redacted: false },
      },
      {
        at: minutesBefore(95),
        kind: 'task',
        task: `${TIDE}#101`,
        actor: 'watcher',
        agent: null,
        session: null,
        repo: TIDE,
        command: 'closed',
        target: `${TIDE}#101`,
        outcome: 'merged',
        reason: null,
        config: null,
      },
      {
        at: minutesBefore(130),
        kind: 'action',
        task: `${APP}#91`,
        actor: 'cli',
        agent: null,
        session: null,
        repo: APP,
        command: 'cap',
        target: `${APP}#91`,
        outcome: 'refused',
        reason: 'no job of the task is running',
        config: null,
      },
      {
        at: minutesBefore(210),
        kind: 'choice',
        task: `${APP}#89`,
        actor: 'watcher',
        agent: null,
        session: null,
        repo: APP,
        command: 'default taken',
        target: `${APP}#89`,
        outcome: null,
        reason: 'a sensitive path changed',
        config: null,
      },
    ],
  }),
};

const features = FeatureStates.parse(ANSWERS['GET /api/features']);
/** Kaizen switched on, for its page. */
export const KAIZEN: Record<string, unknown> = {
  'GET /api/features': {
    ...features,
    features: { ...features.features, kaizen: { ...features.features['kaizen'], on: true, layer: 'user' } },
  },
};

// The organization is watched as a whole, with a limit for all its projects and their session provider, and the web app sets its own number of workers.
const OWNER = ['watch', 'owners', 'larkspur-studio'];
const settings = SettingsRead.parse(ANSWERS['GET /api/settings']);
const byUser = (name: string, value: unknown) => ({ value, layer: 'user', key: [...OWNER, 'repos', APP, name] });
const byDefault = (name: string, value: unknown) => ({ ...byUser(name, value), layer: 'default' });
/** What the settings of a project and of its organization ask for beside ANSWERS. */
export const PROJECT: Record<string, unknown> = {
  'GET /api/agents': AgentSetup.parse({ ...agentsRead, repo: APP }),
  'GET /api/settings': {
    ...settings,
    values: {
      ...settings.values,
      user: {
        stacks: true,
        mode: 'away',
        watch: {
          owners: {
            'larkspur-studio': {
              session: 'terminal',
              maxOpenPullRequests: 8,
              repos: { [APP]: { workMode: 'build', maxWorkers: 3 } },
            },
          },
        },
      },
    },
  },
  'GET /api/projects/settings': ProjectSettings.parse({
    repo: APP,
    acts: {
      holds: [],
      rows: (['low', 'medium', 'high', 'critical'] as const).map((risk) => ({
        risk,
        start: { auto: true, key: 'workMode' },
        build: { agent: 'claude', model: 'claude-opus-5', key: 'models.build' },
        review:
          risk === 'low' || risk === 'medium'
            ? { agent: null, model: null, key: 'flow.default', varies: false }
            : { agent: 'codex', model: 'gpt-6-codex', key: 'models.review', varies: false },
        merge: { auto: risk !== 'critical', key: 'autonomy.level' },
      })),
    },
    settings: {
      workMode: byUser('workMode', 'build'),
      whoseWork: byDefault('whoseWork', 'all'),
      priority: { value: 'high', layer: 'project', key: ['priority'] },
      'autonomy.level': byDefault('autonomy.level', 'high'),
      session: byUser('session', 'terminal'),
      maxWorkers: byUser('maxWorkers', 3),
      maxOpenPullRequests: byDefault('maxOpenPullRequests', 20),
      maxTokensPerWeek: byDefault('maxTokensPerWeek', false),
      areas: byDefault('areas', {}),
      'flow.default': { value: 'builtin/implement', layer: 'default', key: ['flow', 'default'] },
      'flow.select': { value: [], layer: 'default', key: ['flow', 'select'] },
    },
  }),
};

const DAY = 24 * 60;
/** What the level Medium would have done with the decisions of the last 30 days, beside ANSWERS. */
export const REPLAY: Record<string, unknown> = {
  'GET /api/choices/as': ChoicesReplayed.parse({
    as: 'medium',
    repo: null,
    since: minutesBefore(30 * DAY),
    changed: [
      {
        at: minutesBefore(DAY),
        task: `${TIDE}#103`,
        pull: 103,
        url: `https://github.com/${TIDE}/pull/103`,
        reason: 'a merge at medium risk',
        action: 'merge',
        risk: 'medium',
        answer: 'ask',
        would: 'notify',
      },
      {
        at: minutesBefore(3 * DAY),
        task: `${APP}#87`,
        pull: 87,
        url: `https://github.com/${APP}/pull/87`,
        reason: 'a merge at low risk',
        action: 'merge',
        risk: 'low',
        answer: 'ask',
        would: 'notify',
      },
    ],
    same: 24,
    notReplayable: 9,
  }),
};

/** The task the task screenshot opens. */
export const SHOWN = { task: 'Return 404 for a retired station instead of 500', repo: TIDE, app: APP, benchRun };
