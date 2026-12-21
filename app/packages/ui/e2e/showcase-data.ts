import { readFileSync } from 'node:fs';
import {
  AttentionMarks,
  AttentionThresholds,
  ChoicesMade,
  CliCompat,
  CostReport,
  DoctorResult,
  FeatureStates,
  Flow,
  Improvements,
  LogRead,
  MishapLog,
  NeedsHumanNever,
  OwnerStepsResult,
  ProposalList,
  ProjectStates,
  Change,
  ChangeDiff,
  ChangeList,
  RubricScores,
  RunListResult,
  SettingsRead,
  SetupChecks,
  WatchedRepos,
  StartQueueResult,
  TaskList,
  UndoPreview,
  UsageResult,
  WatcherOverviewResult,
  WatcherRunsResult,
  BenchPlan,
  BenchPromote,
  BenchRuns,
  BenchSuites,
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
  rows,
  DAYS,
  onDay,
  periodOf,
  flow,
} from './showcase-tasks.ts';
import {
  proposals,
  benchRuns,
  overview,
  queue,
  todo,
  logs,
  usage,
  watcherRuns,
  scores,
  improvements,
  mishaps,
} from './showcase-watcher.ts';

// The local changes of the project: notes workflows added and changed, a bot install that failed, and an undo.
const CHANGE = '3f6c2a91-5d0e-4b7a-9c1f-8e2d4a6b0c13';
const HASH = (seed: string): string => seed.repeat(64).slice(0, 64);
const edited = {
  id: CHANGE,
  kind: 'apply',
  action: 'workflow.edit',
  subject: 'release-notes',
  status: 'done',
  startedAt: '2026-12-09T10:31:02.000Z',
  endedAt: '2026-12-09T10:31:03.000Z',
  undoes: null,
  undoneBy: null,
} as const;
const changes = [
  {
    id: '9a41e7c2-0b3d-4f58-a6e9-1c7d2b5f8e04',
    kind: 'undo',
    action: 'undo',
    subject: '71d0b5e3-2c9a-4e16-8f4b-a3e5c7d9b210',
    status: 'done',
    startedAt: '2026-12-11T13:58:04.000Z',
    endedAt: '2026-12-11T13:58:05.000Z',
    undoes: '71d0b5e3-2c9a-4e16-8f4b-a3e5c7d9b210',
    undoneBy: null,
  },
  {
    id: '71d0b5e3-2c9a-4e16-8f4b-a3e5c7d9b210',
    kind: 'apply',
    action: 'workflow.off',
    subject: 'nightly-triage',
    status: 'done',
    startedAt: '2026-12-11T09:12:40.000Z',
    endedAt: '2026-12-11T09:12:41.000Z',
    undoes: null,
    undoneBy: '9a41e7c2-0b3d-4f58-a6e9-1c7d2b5f8e04',
  },
  {
    id: 'c25e8f17-6a4b-4d93-b0e2-5f9a1c3d7e68',
    kind: 'apply',
    action: 'bot.install',
    subject: 'reviewer',
    status: 'failed',
    startedAt: '2026-12-10T16:44:19.000Z',
    endedAt: '2026-12-10T16:44:21.000Z',
    undoes: null,
    undoneBy: null,
  },
  edited,
  {
    id: 'e8b39d24-7f1c-4a05-9d6e-2b8c0a4f1d57',
    kind: 'apply',
    action: 'workflow.new',
    subject: 'release-notes',
    status: 'done',
    startedAt: '2026-12-04T15:07:55.000Z',
    endedAt: '2026-12-04T15:07:56.000Z',
    undoes: null,
    undoneBy: null,
  },
];
const WORKFLOW = '.claude/workflows/release-notes.md';
const BEFORE = `# Release notes

Collect the merged pull requests since the last tag and group them by label.
Write the notes to CHANGELOG.md.
`;
const AFTER = `# Release notes

Collect the merged pull requests since the last tag and group them by label.
Name each contributor once, under the change they made.
Write the notes to CHANGELOG.md and open a pull request with them.
`;
const change = {
  ...edited,
  planHash: HASH('7c'),
  operations: [
    {
      kind: 'replace',
      path: WORKFLOW,
      beforeHash: HASH('a1'),
      afterHash: HASH('b2'),
      status: 'done',
      entries: null,
      mode: null,
      madeFolders: 0,
    },
    {
      kind: 'create',
      path: '.claude/workflows/release-notes.schedule.json',
      beforeHash: null,
      afterHash: HASH('c3'),
      status: 'done',
      entries: null,
      mode: null,
      madeFolders: 0,
    },
  ],
  generatedFrom: [],
};
const SCHEDULE = '{\n  "cron": "0 7 * * MON",\n  "branch": "main"\n}\n';
const diff = {
  steps: [
    {
      path: WORKFLOW,
      diff: `--- a/${WORKFLOW}\n+++ b/${WORKFLOW}\n@@ -1,4 +1,5 @@\n # Release notes\n \n Collect the merged pull requests since the last tag and group them by label.\n-Write the notes to CHANGELOG.md.\n+Name each contributor once, under the change they made.\n+Write the notes to CHANGELOG.md and open a pull request with them.\n`,
    },
    {
      path: '.claude/workflows/release-notes.schedule.json',
      diff: `--- /dev/null\n+++ b/.claude/workflows/release-notes.schedule.json\n@@ -0,0 +1,4 @@\n${SCHEDULE.trimEnd()
        .split('\n')
        .map((line) => `+${line}`)
        .join('\n')}\n`,
    },
  ],
};
const undo = {
  planHash: HASH('d4'),
  plan: {
    planHash: HASH('d4'),
    operations: [
      { kind: 'replace', path: WORKFLOW, beforeHash: HASH('b2'), afterHash: HASH('a1'), before: AFTER, after: BEFORE },
      {
        kind: 'delete',
        path: '.claude/workflows/release-notes.schedule.json',
        beforeHash: HASH('c3'),
        afterHash: null,
        before: SCHEDULE,
        after: null,
      },
    ],
    skipped: [],
  },
  refusals: [],
  findings: [],
};

// What the projects read adds to each repository: its default branch, a merged pull request and a clean clone in step.
const REPO_STATUS = {
  defaultBranch: 'main',
  latestMerged: {
    number: 212,
    title: 'fix: keep the queue order',
    author: 'ada',
    merged: '2026-12-10T09:20:00Z',
    url: 'https://github.com/example/example/pull/212',
  },
  unreleased: 4,
  clone: { branch: 'main', behind: 0, ahead: 0, dirty: false },
};

/** Each answer of the app's API, by method and path, that the showcase views ask for. */
export const ANSWERS: Record<string, unknown> = {
  'GET /api/session': { csrf: 'showcase' },
  'GET /api/doctor': DoctorResult.parse({
    checks: [{ id: 'node', status: 'pass' }],
    findings: [],
  }),
  'GET /api/overview': WatcherOverviewResult.parse(overview),
  'GET /api/queue': StartQueueResult.parse(queue),
  'GET /api/todo': OwnerStepsResult.parse(todo),
  'GET /api/setup': SetupChecks.parse({
    checks: [
      { id: 'plugin', status: 'pass', text: 'cedarloom plugin installed' },
      { id: 'gh', status: 'pass', text: 'gh: logged in' },
      { id: 'disk', status: 'pass', text: 'free disk 112 GiB' },
      { id: 'watcher', status: 'pass', text: 'watcher running' },
    ],
  }),
  'GET /api/thresholds': AttentionThresholds.parse({ stalePollMinutes: 10, failedTaskHours: 24, usageNearPoints: 5 }),
  'GET /api/attention': AttentionMarks.parse({ marks: [] }),
  'GET /api/usage': UsageResult.parse(usage),
  'GET /api/watcher/runs': WatcherRunsResult.parse(watcherRuns),
  'GET /api/tasks': TaskList.parse({ tasks }),
  'GET /api/task-runs': taskRuns,
  // A text answer goes out as text/plain, as the server sends a text artifact.
  'GET /api/artifact': ARTIFACT,
  // The ended runs of the last 7 days that the Tasks view groups by template.
  'GET /api/runs': RunListResult.parse({
    runs: [
      endedRun('run-90', 'builtin/build', 52, 'done'),
      endedRun('run-91', 'builtin/build', 38, 'failed'),
      endedRun('run-92', 'builtin/build', 61, 'done'),
      endedRun('run-93', 'builtin/build', 44, 'done'),
      endedRun('run-94', 'builtin/shape', 12, 'done'),
      endedRun('run-95', 'builtin/shape', 18, 'failed'),
    ],
    findings: [],
  }),
  // The runs of the overview's two running jobs, each at its job's step, and the owner gate of the green pull request 89.
  'GET /api/journal': RunListResult.parse({
    runs: [
      { runId: 'run-52', repo: FIELD, tracker: null, issue: 52, pr: null, risk: 'elevated', step: 'build', gates: {} },
      {
        runId: 'run-106',
        repo: TIDE,
        tracker: null,
        issue: null,
        pr: 106,
        risk: 'routine',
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
  'GET /api/cost': CostReport.parse({
    periods: DAYS.map(periodOf),
    rows,
    // The tasks that ended in the window, as the server sends them.
    tasks: tasks.filter(({ end }) => DAYS.some((day) => onDay(day, end))),
    repos: flow.repos,
  }),
  'GET /api/metrics': Flow.parse(flow),
  'GET /api/scores': RubricScores.parse(scores),
  'GET /api/improvements': Improvements.parse(improvements),
  'GET /api/mishaps': MishapLog.parse(mishaps),
  'GET /api/proposals': ProposalList.parse({ proposals }),
  'GET /api/logs': LogRead.parse(logs),
  'GET /api/choices': ChoicesMade.parse({ choices: [] }),
  'GET /api/needs-human-never': NeedsHumanNever.parse({ never: false }),
  'GET /api/cli/compat': CliCompat.parse({ status: 'ok', version: '0.12.0', app: '0.12.0' }),
  'GET /api/bench': BenchRuns.parse({ runs: benchRuns, state: null, findings: [] }),
  'POST /api/bench/plan': BenchPlan.parse({
    suite: 'default',
    tasks: ['acme/site#7', 'acme/site#9'],
    configurations: ['claude:claude-sonnet-5-5:medium'],
    k: 5,
    runs: 10,
    estimate: { tokens: 2_400_000, unestimated: [] },
  }),
  'GET /api/bench/promote': BenchPromote.parse({
    suite: 'default',
    margin: 0.05,
    classes: [
      {
        risk: 'routine',
        configurations: [
          {
            configuration: 'claude/claude-opus-5-5/high/full',
            tasks: 12,
            runs: 36,
            solved: 33,
            rate: 0.92,
            low: 0.78,
            high: 0.97,
            tokensPerSolved: 410_000,
            minutesPerSolved: 14,
            roundsPerRun: null,
            verdict: 'best',
            k: null,
          },
          {
            configuration: 'claude/claude-sonnet-5-5/medium/full',
            tasks: 12,
            runs: 36,
            solved: 32,
            rate: 0.89,
            low: 0.74,
            high: 0.96,
            tokensPerSolved: 160_000,
            minutesPerSolved: 9,
            roundsPerRun: null,
            verdict: 'as good',
            k: null,
          },
        ],
        pick: 'claude/claude-sonnet-5-5/medium/full',
        decided: true,
        undecided: null,
        k: null,
        changes: [
          {
            scope: 'user',
            key: 'models.build.routine',
            current: [{ agent: 'claude', model: 'claude-opus-5-5', effort: 'high' }],
            value: [{ agent: 'claude', model: 'claude-sonnet-5-5', effort: 'medium' }],
          },
        ],
        held: [],
      },
      {
        risk: 'elevated',
        configurations: [
          {
            configuration: 'claude/claude-opus-5-5/high/full',
            tasks: 8,
            runs: 24,
            solved: 20,
            rate: 0.83,
            low: 0.64,
            high: 0.93,
            tokensPerSolved: 520_000,
            minutesPerSolved: 18,
            roundsPerRun: null,
            verdict: 'best',
            k: null,
          },
          {
            configuration: 'claude/claude-sonnet-5-5/medium/full',
            tasks: 8,
            runs: 24,
            solved: 17,
            rate: 0.71,
            low: 0.5,
            high: 0.85,
            tokensPerSolved: 210_000,
            minutesPerSolved: 11,
            roundsPerRun: null,
            verdict: 'undecided',
            k: 9,
          },
        ],
        pick: 'claude/claude-opus-5-5/high/full',
        decided: false,
        undecided: 'cheaper',
        k: 9,
        changes: [],
        held: [],
      },
    ],
  }),
  'GET /api/bench/suites': BenchSuites.parse({
    suites: [
      {
        name: 'default',
        scope: 'user',
        tasks: ['acme/site#7', 'acme/site#9'],
        configurations: [{ agent: 'claude', model: 'claude-sonnet-5-5', effort: 'medium', variant: 'full' }],
      },
    ],
    findings: [],
  }),
  'GET /api/features': FeatureStates.parse({
    user: '/home/sam/.config/cedarloom/cedarloom.json',
    repo: 'acme/app',
    features: {
      rules: { on: true, default: true, layer: 'default', model: false, effects: ['security'], parts: [] },
      guard: { on: true, default: true, layer: 'default', model: false, effects: ['security'], parts: [] },
      away: { on: true, default: true, layer: 'default', model: false, effects: [], parts: [] },
      scores: { on: true, default: true, layer: 'default', model: false, effects: [], parts: [] },
      judge: {
        on: true,
        default: false,
        layer: 'local',
        model: true,
        effects: [],
        parts: [{ key: 'scoring.auto', on: false, default: false, layer: 'default' }],
      },
      bench: {
        on: true,
        default: false,
        layer: 'user',
        model: true,
        effects: [],
        parts: [{ key: 'bench.auto', on: true, default: false, layer: 'user' }],
      },
      kaizen: { on: false, default: false, layer: 'default', model: true, effects: ['security'], parts: [] },
    },
  }),
  // The settings of cedarloom's config schema, the fixture the fake cedarloom answers with, in the user config.
  'GET /api/settings': SettingsRead.parse({
    schema: JSON.parse(
      readFileSync(new URL('../../use-cases/src/fixtures/config-schema.json', import.meta.url), 'utf8'),
    ),
    values: {
      user: { merge: true, mode: 'away', maxWorkers: 3, workerPermissionMode: 'auto', watch: { logLevel: 'info' } },
      owner: {},
      local: { daysKept: 14 },
      project: { merge: true, priority: 'high' },
    },
    hidden: { user: ['notify.ntfy'], owner: [], local: [], project: [] },
    sources: {
      merge: 'user',
      mode: 'user',
      maxWorkers: 'user',
      workerPermissionMode: 'user',
      levels: 'default',
    },
    resolved: { actions: { removals: { routine: 'notify', elevated: 'ask', critical: 'ask' } } },
    repo: APP,
  }),
  'GET /api/watcher/repos': WatchedRepos.parse({
    repos: [FIELD, TIDE, APP, CLI].map((repo) => ({
      repo,
      paused: false,
      clone: repo === CLI ? null : `/home/owner/src/${repo.split('/')[1]}`,
    })),
    findings: [],
  }),
  'GET /api/projects': ProjectStates.parse({
    projects: [
      { repo: FIELD, openIssues: 7, release: null, checks: 'SUCCESS', ...REPO_STATUS },
      {
        repo: TIDE,
        openIssues: 23,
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
        openIssues: 14,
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
        openIssues: 3,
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
  'GET /api/changes': ChangeList.parse({ changes, repo: APP }),
  [`GET /api/changes/${CHANGE}`]: Change.parse(change),
  [`GET /api/changes/${CHANGE}/diff`]: ChangeDiff.parse(diff),
  [`GET /api/changes/${CHANGE}/undo`]: UndoPreview.parse(undo),
};

/** The task the task screenshot opens, and the change the change screenshot opens. */
export const SHOWN = { task: `${TIDE}#101`, change: CHANGE, repo: TIDE, app: APP };
