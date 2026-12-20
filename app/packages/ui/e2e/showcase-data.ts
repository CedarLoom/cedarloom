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
  flowWaits,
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
  TaskRuns,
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

// The invented week of a small team that the showcase screenshots show: realistic, but no real person, task or account.
// Each answer passes the schema the app's server answers with, so the screenshots show what the app could.

type Task = TaskList['tasks'][number];
type Phases = Task['phases'];
type Row = CostReport['rows'][number];

/** The moment every screenshot shows: a Friday afternoon. */
export const NOW = new Date('2026-12-11T14:20:00.000Z');

const MINUTE = 60_000;
const iso = (ms: number): string => new Date(ms).toISOString();
const minutesBefore = (minutes: number): string => iso(NOW.getTime() - minutes * MINUTE);

const FIELD = 'larkspur-studio/field-notes';
const TIDE = 'larkspur-studio/tidepool-api';
const APP = 'larkspur-studio/tidepool-web';
const CLI = 'larkspur-studio/survey-cli';
// The head of tidepool-web pull request 89, which its owner gate holds.
const GATE_HEAD = 'c4f1a9e07b3d52e8916f0a4c7d2b5e8f1a3c6d90';

type Job = { kind: string; agent: string; model: string; tokens: number; reason?: Task['jobs'][number]['reason'] };
type Story = {
  repo: string;
  issue: number;
  pr: number | null;
  start: string;
  queued: number;
  // Minutes of the build; null while it still runs.
  build: number | null;
  ci?: ('red' | 'green')[];
  // Hours the pull request waited for the owner; 'open' while it still waits.
  owner?: number | 'open';
  merge?: number;
  outcome: 'merged' | 'closed' | 'failed' | null;
  score: number | null;
  jobs: Job[];
};

const opus = (kind: string, thousands: number): Job => ({
  kind,
  agent: 'claude-code',
  model: 'claude-opus-5-5',
  tokens: thousands * 1000,
});
const sonnet = (kind: string, thousands: number): Job => ({
  kind,
  agent: 'claude-code',
  model: 'claude-sonnet-5-5',
  tokens: thousands * 1000,
});
const codex = (kind: string, thousands: number): Job => ({
  kind,
  agent: 'codex',
  model: 'gpt-6',
  tokens: thousands * 1000,
});

const STORIES: Story[] = [
  {
    repo: FIELD,
    issue: 31,
    pr: 33,
    start: '2026-11-23T08:05:00.000Z',
    queued: 12,
    build: 74,
    ci: ['green'],
    merge: 95,
    outcome: 'merged',
    score: 97,
    jobs: [opus('build', 1840)],
  },
  {
    repo: TIDE,
    issue: 82,
    pr: 84,
    start: '2026-11-24T09:40:00.000Z',
    queued: 25,
    build: 118,
    ci: ['red', 'green'],
    owner: 3,
    merge: 40,
    outcome: 'merged',
    score: 81,
    jobs: [opus('build', 2610), sonnet('fix', 420)],
  },
  {
    repo: APP,
    issue: 64,
    pr: 67,
    start: '2026-11-25T13:10:00.000Z',
    queued: 6,
    build: 52,
    ci: ['green'],
    merge: 30,
    outcome: 'merged',
    score: 99,
    jobs: [sonnet('build', 960)],
  },
  {
    repo: CLI,
    issue: 112,
    pr: 115,
    start: '2026-11-26T07:30:00.000Z',
    queued: 40,
    build: 136,
    ci: ['green'],
    owner: 20,
    merge: 15,
    outcome: 'merged',
    score: 72,
    jobs: [codex('build', 3120), codex('follow-up', 880)],
  },
  {
    repo: FIELD,
    issue: 36,
    pr: 38,
    start: '2026-11-27T10:00:00.000Z',
    queued: 15,
    build: 210,
    ci: ['red', 'red'],
    outcome: 'closed',
    score: 18,
    jobs: [opus('build', 4380), opus('fix', 1290)],
  },
  {
    repo: TIDE,
    issue: 90,
    pr: 91,
    start: '2026-11-30T08:15:00.000Z',
    queued: 9,
    build: 64,
    ci: ['green'],
    merge: 50,
    outcome: 'merged',
    score: 95,
    jobs: [sonnet('build', 1120)],
  },
  {
    repo: APP,
    issue: 71,
    pr: 74,
    start: '2026-12-01T09:20:00.000Z',
    queued: 18,
    build: 95,
    ci: ['green'],
    owner: 5,
    merge: 20,
    outcome: 'merged',
    score: 88,
    jobs: [opus('build', 2030), opus('follow-up', 610)],
  },
  {
    repo: CLI,
    issue: 124,
    pr: null,
    start: '2026-12-02T11:45:00.000Z',
    queued: 5,
    build: 31,
    outcome: 'failed',
    score: 0,
    jobs: [
      {
        ...codex('build', 540),
        reason: { class: 'other', text: 'the survey format needs a decision on how to store repeated answers' },
      },
    ],
  },
  {
    repo: FIELD,
    issue: 41,
    pr: 44,
    start: '2026-12-04T08:00:00.000Z',
    queued: 22,
    build: 88,
    ci: ['green'],
    merge: 60,
    outcome: 'merged',
    score: 96,
    jobs: [opus('build', 1760)],
  },
  {
    repo: TIDE,
    issue: 95,
    pr: 97,
    start: '2026-12-04T10:30:00.000Z',
    queued: 14,
    build: 142,
    ci: ['red', 'green'],
    merge: 35,
    outcome: 'merged',
    score: 84,
    jobs: [opus('build', 2890), sonnet('fix', 380)],
  },
  {
    repo: APP,
    issue: 79,
    pr: 82,
    start: '2026-12-07T08:50:00.000Z',
    queued: 8,
    build: 47,
    ci: ['green'],
    merge: 25,
    outcome: 'merged',
    score: 100,
    jobs: [sonnet('build', 840)],
  },
  {
    repo: CLI,
    issue: 131,
    pr: 133,
    start: '2026-12-08T07:10:00.000Z',
    queued: 30,
    build: 121,
    ci: ['green'],
    owner: 26,
    merge: 10,
    outcome: 'merged',
    score: 69,
    jobs: [codex('build', 2460), codex('follow-up', 720), codex('conflict', 310)],
  },
  {
    repo: FIELD,
    issue: 47,
    pr: 49,
    start: '2026-12-08T09:00:00.000Z',
    queued: 11,
    build: 69,
    ci: ['green'],
    merge: 45,
    outcome: 'merged',
    score: 98,
    jobs: [opus('build', 1390)],
  },
  {
    repo: TIDE,
    issue: 101,
    pr: 103,
    start: '2026-12-10T08:25:00.000Z',
    queued: 16,
    build: 103,
    ci: ['red', 'green'],
    merge: 30,
    outcome: 'merged',
    score: 86,
    jobs: [opus('build', 2240), sonnet('fix', 450)],
  },
  {
    repo: APP,
    issue: 84,
    pr: 87,
    start: '2026-12-11T07:40:00.000Z',
    queued: 10,
    build: 44,
    ci: ['green'],
    merge: 35,
    outcome: 'merged',
    score: 94,
    jobs: [sonnet('build', 720)],
  },
  {
    repo: APP,
    issue: 86,
    pr: 89,
    start: '2026-12-10T13:00:00.000Z',
    queued: 7,
    build: 58,
    ci: ['green'],
    owner: 'open',
    outcome: null,
    score: null,
    jobs: [opus('build', 1180)],
  },
  {
    repo: FIELD,
    issue: 52,
    pr: null,
    start: '2026-12-11T13:35:00.000Z',
    queued: 4,
    build: null,
    outcome: null,
    score: null,
    jobs: [opus('build', 640)],
  },
];

type Span = { start: string; end: string };
type Open = { start: string; end: string | null };

// A clock that hands out back-to-back spans from the start of a story.
const timeline = (from: string) => {
  let at = Date.parse(from);
  return {
    span: (minutes: number): Span => {
      const start = iso(at);
      at += minutes * MINUTE;
      return { start, end: iso(at) };
    },
    now: (): string => iso(at),
    wait: (until: string): void => {
      at = Math.max(at, Date.parse(until));
    },
  };
};

// One job's tokens as the agent reports them: input, output and cache writes.
const tokensOf = (model: string, tokens: number) => {
  const output = Math.round(tokens * 0.12);
  const cache = Math.round(tokens * 0.31);
  return [
    {
      model,
      account: null,
      input_tokens: tokens - output - cache,
      output_tokens: output,
      cache_creation_input_tokens: cache,
    },
  ];
};

// The pull request's rounds: CI after each push, the review beside the first, a fix after each red CI.
const rounds = (clock: ReturnType<typeof timeline>, results: Story['ci'] = []) => {
  const ci: Phases['ci'] = [];
  const review: Span[] = [];
  const fix: Span[] = [];
  for (const result of results) {
    const round = clock.span(18);
    ci.push({ ...round, result });
    if (review.length === 0) review.push({ start: round.start, end: iso(Date.parse(round.start) + 40 * MINUTE) });
    if (result === 'red') fix.push(clock.span(26));
  }
  for (const { end } of review) clock.wait(end);
  return { ci, review, fix };
};

const ownerWait = (clock: ReturnType<typeof timeline>, owner: Story['owner']): Open[] => {
  if (owner === undefined) return [];
  if (owner === 'open') return [{ start: clock.now(), end: null }];
  return [clock.span(owner * 60)];
};

const phasesOf = (story: Story): Phases => {
  const clock = timeline(story.start);
  const queued = clock.span(story.queued);
  if (story.build === null) {
    const claimed = { start: clock.now(), end: null };
    return { queued, claimed, build: claimed, push: null, ci: [], review: [], fix: [], owner: [], merge: null };
  }
  const build = clock.span(story.build);
  const push = story.pr === null ? null : clock.span(3);
  const { ci, review, fix } = rounds(clock, story.ci);
  const owner = ownerWait(clock, story.owner);
  const merge = story.merge === undefined ? null : clock.span(story.merge);
  return {
    queued,
    claimed: { start: build.start, end: push?.end ?? build.end },
    build,
    push,
    ci,
    review,
    fix,
    owner,
    merge,
  };
};

// Each phase's share of the task's time, and each job kind's share of its tokens.
const sharesOf = (phases: Phases, start: string, end: string, jobs: Job[]): Task['shares'] => {
  const total = Date.parse(end) - Date.parse(start);
  const share = (spans: (Open | null)[]): number =>
    Math.round(
      (spans.reduce(
        (sum, span) => (span === null ? sum : sum + Date.parse(span.end ?? end) - Date.parse(span.start)),
        0,
      ) /
        total) *
        1000,
    ) / 1000;
  const { queued, build, ci, review, fix, owner, merge } = phases;
  const time = Object.fromEntries(
    Object.entries({ queued: [queued], build: [build], ci, review, fix, owner, merge: [merge] })
      .map(([phase, spans]) => [phase, share(spans)] as const)
      .filter(([, value]) => value > 0),
  );
  const spent = jobs.reduce((sum, { tokens }) => sum + tokens, 0);
  const tokens: Record<string, number> = {};
  for (const job of jobs) tokens[job.kind] = Math.round(((tokens[job.kind] ?? 0) + job.tokens / spent) * 1000) / 1000;
  return { time, tokens };
};

const spanHours = (spans: (Open | null)[]): number =>
  Math.round(
    (spans.reduce(
      (sum, span) => (span === null || span.end === null ? sum : sum + (Date.parse(span.end) - Date.parse(span.start))),
      0,
    ) /
      (60 * MINUTE)) *
      100,
  ) / 100;

const taskOf = (story: Story): Task => {
  const phases = phasesOf(story);
  const last = [phases.merge, ...phases.owner, ...phases.fix, ...phases.ci, phases.push, phases.build].find(
    (span) => span !== null && span !== undefined,
  );
  const end = story.outcome === null ? null : (last?.end ?? null);
  return {
    repo: story.repo,
    issue: story.issue,
    pr: story.pr,
    outcome: story.outcome,
    start: story.start,
    end,
    phases,
    counts: {
      ciRed: phases.ci.filter(({ result }) => result === 'red').length,
      ciGreen: phases.ci.filter(({ result }) => result === 'green').length,
      findings: { blocking: 0, important: 0, minor: 0 },
      followUps: story.jobs.filter(({ kind }) => kind === 'follow-up').length,
      conflicts: story.jobs.filter(({ kind }) => kind === 'conflict').length,
      questions: 0,
    },
    jobs: story.jobs.map(({ kind, agent, model, tokens, reason = null }) => ({
      kind,
      agent,
      outcome: null,
      tokens: tokensOf(model, tokens),
      calls: null,
      reason,
    })),
    score: story.score,
    shares: sharesOf(phases, story.start, end ?? NOW.toISOString(), story.jobs),
    waits: {
      queue: spanHours([phases.queued]),
      owner: spanHours(phases.owner),
      ci: spanHours(phases.ci),
      limit: story.repo === TIDE && story.issue === 101 ? 1.5 : 0,
    },
  };
};

// The jobs of a story as `cedarloom measures --json` lists them: the build, then each later job at the last fix or wait.
const rowsOf = (story: Story, task: Task): Row[] => {
  const { build, fix, owner } = task.phases;
  if (build?.end === null || build === null) return [];
  const later = fix.at(-1) ?? owner.at(-1) ?? build;
  return story.jobs.map((job, index) => ({
    repo: story.repo,
    issue: story.issue,
    pr: story.pr,
    job: `${job.kind}-${story.repo.replace('/', '-')}-${story.issue}`,
    kind: job.kind,
    agent: job.agent,
    start: index === 0 ? build.start : later.start,
    end: (index === 0 ? build.end : later.end) ?? NOW.toISOString(),
    outcome: story.outcome === 'failed' ? 'failed' : null,
    tokens: job.tokens,
    calls: { failed: index + ((story.score ?? 100) < 50 ? 4 : 0), repeated: (story.issue % 3) + index },
    taskOutcome: story.outcome,
    taskScore: story.score,
  }));
};

const tasks = STORIES.map(taskOf);

// The runs of the task the Task view shows: its build and its fix of the red check, each step as its phase spans it, and
// the reviews of its head, one current and one left stale by the fix.
const shownTask = tasks.find(({ repo, issue }) => repo === TIDE && issue === 101);
const shownBuild = shownTask?.phases.build;
const shownFix = shownTask?.phases.fix[0];
if (shownBuild === null || shownBuild === undefined || shownFix === undefined)
  throw new Error('story 101 has no build or fix');
// The result file the build of task 101 recorded, which the Task view opens as text.
const ARTIFACT = `${JSON.stringify(
  {
    outcome: 'ready',
    summary: 'The readings endpoint pages by station and time, 500 rows a page.',
    checks: ['pnpm run check'],
    note: '<b>Markup in a worker file shows as text.</b>',
  },
  null,
  2,
)}\n`;
const stepOf = (step: string, { start, end }: { start: string; end: string | null }) => ({
  step,
  status: 'ok',
  startedAt: start,
  endedAt: end,
});
const taskRuns = TaskRuns.parse({
  runs: [
    {
      runId: 'run-101-build',
      repo: TIDE,
      outcome: 'done',
      trigger: 'ready',
      agent: 'claude',
      models: null,
      headSha: '4be1c0a9d3f27e5b8a6c1d0e9f8a7b6c5d4e3f21',
      startedAt: shownBuild.start,
      endedAt: shownBuild.end,
      steps: [stepOf('build', shownBuild)],
      artifacts: [{ id: 'art-101-result', name: 'result.json', kind: 'result', bytes: ARTIFACT.length, step: 'build' }],
      verdicts: [
        {
          step: 'build',
          reviewer: 'claude opus',
          verdict: 'pass',
          treeSha: '4be1c0a9d3f27e5b8a6c1d0e9f8a7b6c5d4e3f21',
          current: false,
          findings: { blocking: 0, important: 1, minor: 1 },
          raised: { blocking: 0, important: 2, minor: 2 },
        },
      ],
    },
    {
      runId: 'run-101-fix',
      repo: TIDE,
      outcome: 'done',
      trigger: 'ci-red',
      agent: 'claude',
      models: null,
      headSha: '9c3e7a1b5d2f4e6a8c0b2d4f6e8a0c2e4b6d8f1a',
      startedAt: shownFix.start,
      endedAt: shownFix.end,
      steps: [stepOf('fix', shownFix)],
      artifacts: [{ id: 'art-101-red-ci', name: 'followUp.redCi.1.json', kind: 'point', bytes: 1874, step: 'fix' }],
      verdicts: [
        {
          step: 'fix',
          reviewer: 'claude opus',
          verdict: 'pass',
          treeSha: '9c3e7a1b5d2f4e6a8c0b2d4f6e8a0c2e4b6d8f1a',
          current: true,
          findings: { blocking: 0, important: 0, minor: 0 },
          raised: { blocking: 0, important: 0, minor: 1 },
        },
        {
          step: 'fix',
          reviewer: 'antigravity gemini-4-neon-high',
          verdict: 'pass',
          treeSha: '9c3e7a1b5d2f4e6a8c0b2d4f6e8a0c2e4b6d8f1a',
          current: true,
          findings: { blocking: 0, important: 0, minor: 0 },
        },
      ],
    },
  ],
  findings: [],
});
// A run of the last 7 days that ended `minutes` after it started, of the template `template`.
const endedRun = (runId: string, template: string, minutes: number, outcome: string) => ({
  runId,
  repo: TIDE,
  tracker: null,
  issue: null,
  pr: null,
  template,
  risk: 'routine',
  step: null,
  status: 'ended',
  outcome,
  startedAt: minutesBefore(minutes + 600),
  endedAt: minutesBefore(600),
  gates: {},
});
const rows = STORIES.flatMap((story, index) => rowsOf(story, tasks[index] ?? taskOf(story)));

// The last 7 UTC days to NOW, oldest first.
const DAYS = Array.from({ length: 7 }, (_, index) => iso(Date.UTC(2026, 11, 5 + index)).slice(0, 10));
const onDay = (day: string, at: string | null | undefined): boolean => at?.startsWith(day) === true;
const mergedOn = (day: string): Task[] => tasks.filter((task) => task.outcome === 'merged' && onDay(day, task.end));

const periodOf = (day: string) => {
  const merged = mergedOn(day);
  const jobs = rows.filter((row) => onDay(day, row.end));
  const perMerge = (picked: Row[]): number =>
    merged.length === 0 ? 0 : Math.round(picked.reduce((sum, row) => sum + (row.tokens ?? 0), 0) / merged.length);
  const agents = [...new Set(jobs.map(({ agent }) => agent ?? ''))];
  const green = merged.filter((task) => task.phases.ci[0]?.result === 'green').length;
  return {
    tokensPerMerge: perMerge(jobs),
    tokensPerMergeByAgent: Object.fromEntries(
      agents.map((agent) => [agent, perMerge(jobs.filter((row) => row.agent === agent))]),
    ),
    merges: merged.length,
    firstTryRate: merged.length === 0 ? 0 : Math.round((green / merged.length) * 1000) / 1000,
    runs: { tasks: new Set(jobs.map(({ repo, issue }) => `${repo}#${issue}`)).size },
    window: { since: `${day}T00:00:00.000Z`, until: iso(Date.parse(`${day}T00:00:00.000Z`) + 24 * 60 * MINUTE) },
  };
};

// The merged change a commit reverted.
const REVERTED = `${CLI}#131`;

const jobsOn = (day: string, kind: string): number =>
  rows.filter((row) => row.kind === kind && onDay(day, row.end)).length;
const flow = {
  medianHours: { claimToPr: 1.6, prToOwner: 2.4, ownerToMerge: 0.7, claimToMerge: 4.9 },
  ownerTouchesPerMerge: 1.3,
  fixedAfterRate: 0.08,
  heldByReason: { blocked: 4, 'worker cap': 9, usage: 2 },
  bots: [
    { bot: 'review-bot[bot]', threads: 18, rate: 0.67 },
    { bot: 'lint-bot[bot]', threads: 7, rate: 0.43 },
  ],
  roundGate: { threads: 9, wouldSkipShare: 0.33 },
  days: DAYS.map((day) => ({
    day,
    opened: tasks.filter((task) => onDay(day, task.phases.push?.start)).length,
    merged: mergedOn(day).length,
    reverted: mergedOn(day).filter(({ repo, issue }) => `${repo}#${issue}` === REVERTED).length,
    jobs: {
      build: jobsOn(day, 'build'),
      fix: jobsOn(day, 'fix'),
      'follow-up': jobsOn(day, 'follow-up'),
      conflict: jobsOn(day, 'conflict'),
    },
  })),
  waits: flowWaits(
    tasks,
    DAYS.map((day) => ({
      since: `${day}T00:00:00.000Z`,
      until: iso(Date.parse(`${day}T00:00:00.000Z`) + 24 * 60 * MINUTE),
    })),
  ),
  repos: [...new Set(rows.map(({ repo }) => repo))],
};

// The local proposals, each open: one from kaizen, one from a backlog run, one that drops scope.
const proposal = (id: string, repo: string, origin: string, hoursAgo: number) => ({
  id,
  origin,
  repo,
  removal: false,
  status: 'open' as const,
  createdAt: iso(NOW.getTime() - hoursAgo * 60 * MINUTE),
  updatedAt: iso(NOW.getTime() - hoursAgo * 60 * MINUTE),
});
const proposals = [
  {
    ...proposal('a41c09e27b5d', TIDE, 'kaizen', 5),
    title: 'Run the flaky sync test once more before a fix job starts',
    why: 'Three fix jobs this week started on a sync test that passed on its second run.',
    impact: 'Saves about 40 minutes of fix work and 1.2M tokens a week.',
    evidence: `${TIDE}#95, ${TIDE}#90 and ${TIDE}#82 each passed on a rerun.`,
    body: '## Goal\n\nRun the sync integration test a second time before a fix job starts on its failure.',
  },
  {
    ...proposal('7be3f0d81c62', FIELD, 'backlog', 26),
    title: 'Group the survey export by site, as the field teams ask',
    why: 'Two issues and one discussion ask for an export per site.',
    impact: 'One export instead of four manual filters for each field team.',
    evidence: `${FIELD}#41 and ${FIELD}#47 ask for it.`,
    body: '## Goal\n\nThe survey export groups its rows by site.',
  },
  {
    ...proposal('e90d5a3c4f18', CLI, 'maintain', 50),
    removal: true,
    title: 'Drop the legacy XML import that no command reads',
    why: 'No command has read the XML import since the JSON format arrived.',
    impact: 'Removes 420 lines and one dependency.',
    evidence: 'Nothing calls importXml; the last use was in release 1.4.',
    body: '## Goal\n\nRemove the legacy XML import.',
  },
];

// The bench: four tasks, four configurations, three runs each; a capped run, a timeout and a crash among them.
const CONFIGURATIONS = [
  { agent: 'claude', model: 'claude-opus-5-5', effort: 'high', variant: 'full', version: 'v0.32.0', scale: 1.25 },
  { agent: 'claude', model: 'claude-opus-5-5', effort: 'high', variant: 'no-review', version: 'v0.32.0', scale: 0.8 },
  { agent: 'claude', model: 'claude-sonnet-5-5', effort: 'medium', variant: 'full', version: 'v0.32.0', scale: 0.55 },
  { agent: 'codex', model: 'gpt-6', effort: 'high', variant: 'full', version: 'v0.32.0', scale: 1.05 },
];
// Per task, its runs in the order of CONFIGURATIONS: solved (s), not solved (x), capped (c), timed out (t), crashed (e).
const BENCH: [string, string][] = [
  [`${FIELD}#41`, 'sss sss ssx sxs'],
  [`${TIDE}#95`, 'ssx sxc xsx sts'],
  [`${APP}#79`, 'sss sss sss sss'],
  [`${CLI}#131`, 'sxs xxs xex ssx'],
];
const benchRun =
  (
    task: string,
    taskIndex: number,
    { scale: configScale, ...configuration }: (typeof CONFIGURATIONS)[number],
    hour: number,
  ) =>
  (outcome: string, run: number) => {
    const scale = (1 + taskIndex * 0.45) * configScale * (1 + run * 0.06);
    const input = Math.round(18_000 * scale);
    return {
      at: iso(Date.UTC(2026, 11, 9, hour, taskIndex * 12 + run * 4)),
      repo: task.split('#')[0] ?? null,
      suite: 'default',
      task,
      configuration,
      run: run + 1,
      solved: outcome === 's',
      capped: outcome === 'c',
      timedOut: outcome === 't',
      error: outcome === 'e' ? 'codex exited with code 1' : null,
      tokens: {
        input_tokens: input,
        output_tokens: Math.round(input * 2.6),
        cache_creation_input_tokens: Math.round(input * 9),
        cache_read_input_tokens: Math.round(input * 44),
      },
      wallMs: Math.round(14 * scale * 60_000),
    };
  };
const benchRuns = BENCH.flatMap(([task, outcomes], taskIndex) => {
  const runs = outcomes.split(' ');
  // Each configuration ran its tasks in the hour after the one before it.
  return CONFIGURATIONS.flatMap((configuration, index) =>
    (runs[index] ?? '').split('').map(benchRun(task, taskIndex, configuration, 7 + index)),
  );
});

const pull = (repo: string, number: number) => `https://github.com/${repo}/pull/${number}`;

const overview = {
  since: '2026-12-10T14:20:00.000Z',
  health: {
    running: true,
    pid: 48213,
    polled: minutesBefore(2),
    ended: null,
    sessionProvider: 'plain',
    maxWorkers: 3,
  },
  limits: [
    { name: 'host', workers: 2, open: 4, starting: 0, maxOpenPullRequests: 10 },
    { name: `repo ${TIDE}`, workers: 1, open: 2, starting: 0, maxWorkers: 1, maxOpenPullRequests: 3 },
    { name: `repo ${FIELD}`, workers: 1, open: 0, starting: 1, maxOpenPullRequests: 3 },
  ],
  actions: {
    days: [
      { day: '2026-12-10', counts: { unclassified: 14, dependencies: 2, merge: 1 } },
      { day: '2026-12-09', counts: { unclassified: 21, removals: 1 } },
    ],
  },
  inProgress: [
    {
      kind: 'worker',
      repo: FIELD,
      numbers: [52],
      titles: ['Keep the map position when a note is reopened'],
      sessionProvider: 'plain',
      started: minutesBefore(45),
      status: 'running',
      job: `build-${FIELD.replace('/', '-')}-52`,
      metrics: { tokens: { used: 1_640_000, cap: 2_000_000 } },
    },
    {
      kind: 'follow_up',
      repo: TIDE,
      numbers: [106],
      titles: ['Paginate the station readings endpoint'],
      sessionProvider: 'plain',
      started: minutesBefore(12),
      status: 'running',
      job: `follow-up-${TIDE.replace('/', '-')}-106`,
      metrics: { tokens: { used: 310_000, cap: 2_000_000 } },
    },
  ],
  pullRequests: [
    {
      repo: APP,
      number: 89,
      title: 'Show the week number in the readings date picker',
      url: pull(APP, 89),
      checks: 'success',
      botChecks: [],
      mergeState: 'blocked',
      review: null,
      watcher: null,
      followUps: 0,
      needsOwner: 'question: keep the old week start on Sunday for US locales?',
      capped: false,
    },
    {
      repo: TIDE,
      number: 106,
      title: 'Paginate the station readings endpoint',
      url: pull(TIDE, 106),
      checks: 'failure',
      botChecks: [],
      mergeState: 'unstable',
      review: null,
      watcher: 'follow-up worker runs',
      followUps: 1,
      needsOwner: null,
      capped: false,
    },
    {
      repo: CLI,
      number: 138,
      title: 'Explain a skipped upload in survey-cli sync',
      url: pull(CLI, 138),
      checks: 'pending',
      botChecks: [],
      mergeState: 'blocked',
      review: null,
      watcher: 'waits for checks',
      followUps: 0,
      needsOwner: null,
      capped: false,
    },
  ],
  merged: [
    {
      repo: APP,
      number: 87,
      title: 'Name the station in the browser tab title',
      url: pull(APP, 87),
      mergedAt: '2026-12-11T09:31:00.000Z',
    },
    {
      repo: TIDE,
      number: 103,
      title: 'Return 404 for a retired station instead of 500',
      url: pull(TIDE, 103),
      mergedAt: '2026-12-10T15:02:00.000Z',
    },
  ],
  held: [
    { at: `${FIELD}#55`, time: minutesBefore(2), reason: 'not picked: blocked by larkspur-studio/field-notes#52' },
    { at: `${APP}#91`, time: minutesBefore(2), reason: 'not picked: it waits for room under the worker cap' },
  ],
  ready: [
    {
      repo: FIELD,
      issues: [
        {
          number: 55,
          title: 'Offline tiles for the last viewed area',
          priority: 'cl:p1',
          size: 'M',
          blockers: ['#52'],
          blocks: 1,
          blocking: ['#900'],
          labels: null,
          assignees: null,
          hold: null,
          risk: null,
          goal: null,
          done: null,
        },
        {
          number: 57,
          title: 'Sort notes by distance from here',
          priority: 'cl:p2',
          size: 'S',
          blockers: [],
          blocks: 0,
          blocking: [],
          labels: null,
          assignees: null,
          hold: null,
          risk: null,
          goal: null,
          done: null,
        },
      ],
    },
    {
      repo: APP,
      issues: [
        {
          number: 91,
          title: 'Keyboard shortcut to switch views',
          priority: 'cl:p1',
          size: 'S',
          blockers: [],
          blocks: 2,
          blocking: ['#900', '#901'],
          labels: null,
          assignees: null,
          hold: null,
          risk: null,
          goal: null,
          done: null,
        },
      ],
    },
    {
      repo: TIDE,
      issues: [
        {
          number: 109,
          title: 'Rate-limit anonymous reads per key',
          priority: 'cl:p2',
          size: 'L',
          blockers: [],
          blocks: 0,
          blocking: [],
          labels: null,
          assignees: null,
          hold: null,
          risk: null,
          goal: null,
          done: null,
        },
      ],
    },
  ],
  next: [
    {
      class: 'issue',
      source: 'ready',
      repo: APP,
      number: 91,
      issue: `${APP}#91`,
      title: 'Keyboard shortcut to switch views',
      priority: 'high',
      held: null,
    },
  ],
  findings: [],
};

const start = ([repo, number, title, source, priority]: [string, number, string, string, string]) => ({
  class: 'issue',
  source,
  repo,
  number,
  issue: `${repo}#${number}`,
  title,
  priority,
  held: 'held: no room under the worker cap',
});
const queue = {
  starts: [
    start([APP, 91, 'Keyboard shortcut to switch views', 'ready', 'high']),
    start([FIELD, 57, 'Sort notes by distance from here', 'queue', 'normal']),
    start([TIDE, 109, 'Rate-limit anonymous reads per key', 'label', 'low']),
  ],
  unreached: [],
  findings: [],
};

const todo = {
  steps: [
    {
      kind: 'needs-owner',
      target: `${APP}#89`,
      reason: 'question: keep the old week start on Sunday for US locales?',
      page: pull(APP, 89),
    },
    {
      kind: 'merge',
      target: `${FIELD}#50`,
      reason: 'green and clean',
      command: ['gh', 'pr', 'merge', '50', '--squash'],
    },
  ],
  findings: [],
};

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

// The warnings and errors of the watcher's log in the last hours, oldest first, as Home shows the newest.
const logLine = (minutes: number, level: 'warn' | 'error', ref: string | null, text: string) => ({
  time: minutesBefore(minutes),
  level,
  ref,
  text,
});
const SCANNING = `${FIELD} code-scanning alerts: not read: gh: no analysis found (HTTP 404)`;
const logs = {
  lines: [
    logLine(250, 'warn', FIELD, SCANNING),
    logLine(
      190,
      'error',
      `${TIDE}#98`,
      `${TIDE}#98: not merged: GitHub's test merge 4c1d2e9 is not of the head into the base's tip`,
    ),
    logLine(130, 'warn', FIELD, SCANNING),
    logLine(95, 'warn', null, 'machine check: Podman answers failed (no answer in time)'),
    logLine(70, 'warn', FIELD, SCANNING),
    logLine(
      35,
      'error',
      `${APP}#57`,
      `${APP}#57: gh: No server is currently available to service your request. (HTTP 503)`,
    ),
    logLine(10, 'warn', FIELD, SCANNING),
  ],
  cut: false,
};

const HALF_HOUR = 30 * MINUTE;
const DAY = 24 * 60;

// The 5-hour use of three accounts every half hour of the last day, each climbing through its window until it resets.
const usagePast = Array.from({ length: 48 }, (_, index) => ({
  agent: 'claude',
  at: iso(NOW.getTime() - (47 - index) * HALF_HOUR - 4 * MINUTE),
  fiveHour: [
    { account: 1, pct: ((index + 5) * 7) % 80 },
    { account: 2, pct: ((index + 9) * 3) % 45 },
    { account: 3, pct: ((index + 2) * 2) % 30 },
  ],
}));

const usageAccount = (account: number, fiveHour: number, sevenDay: number) => ({
  account,
  fiveHour: { pct: fiveHour, resetsAt: minutesBefore(-130) },
  sevenDay: { pct: sevenDay, resetsAt: minutesBefore(-3 * DAY) },
  lines: { fiveHour: 90, weekly: 95 },
});

// Claude with a third account at its 7-day line; three more agents, which show whether they may run.
const usage = {
  agents: [
    {
      agent: 'claude',
      readAt: usagePast.at(-1)?.at,
      accounts: [usageAccount(1, 44, 62), usageAccount(2, 33, 38), usageAccount(3, 12, 97)],
    },
    ...['codex', 'antigravity', 'opencode'].map((agent, index) => ({
      agent,
      readAt: usagePast.at(-1)?.at,
      accounts: [usageAccount(1, 20 + index * 15, 30 + index * 10)],
    })),
  ],
  past: usagePast,
};

// A crash three days ago that the supervisor restarted after 25 minutes, and an update the day after.
const watcherRuns = {
  running: true,
  started: minutesBefore(2 * DAY - 1),
  runs: [
    { start: minutesBefore(9 * DAY), end: minutesBefore(3 * DAY + 25), cause: 'exit code 1', planned: false },
    { start: minutesBefore(3 * DAY), end: minutesBefore(2 * DAY), cause: 'update', planned: true },
    { start: minutesBefore(2 * DAY - 1), end: null, cause: null, planned: null },
  ],
  findings: [],
};

// The rubric scores, ranked causes and mishap log of the invented week up to NOW.
const kaizenWindow = { since: '2026-12-04T14:20:00.000Z', until: NOW.toISOString() };
const scores = {
  window: kaizenWindow,
  tokens: {
    judge: { input: 42_600, output: 1_240, cacheWrite: 5_800, unread: 0 },
    kaizen: { input: 16_400, output: 1_850, cacheWrite: 1_500, unread: 0 },
  },
  scorers: [
    {
      scorer: 'efficiency',
      days: [
        { day: '2026-12-07', graded: 3, passed: 3 },
        { day: '2026-12-08', graded: 4, passed: 3 },
        { day: '2026-12-10', graded: 3, passed: 3 },
        { day: '2026-12-11', graded: 2, passed: 1 },
      ],
    },
    {
      scorer: 'procedure-compliance',
      days: [
        { day: '2026-12-07', graded: 3, passed: 2 },
        { day: '2026-12-08', graded: 4, passed: 3 },
        { day: '2026-12-10', graded: 3, passed: 3 },
        { day: '2026-12-11', graded: 2, passed: 2 },
      ],
    },
  ],
  failed: [
    {
      at: '2026-12-11T09:12:40.000Z',
      scorer: 'efficiency',
      label: 'wasteful',
      score: 0,
      reason: 'The worker ran the same failing test command five times without changing its approach.',
      repo: APP,
      issue: 84,
      pr: 87,
    },
    {
      at: '2026-12-08T15:05:10.000Z',
      scorer: 'procedure-compliance',
      label: 'skipped-gate',
      score: 0,
      reason: 'The pull request was opened before the full check ran after the last edit.',
      repo: CLI,
      issue: 131,
      pr: 133,
    },
    {
      at: '2026-12-07T11:30:00.000Z',
      scorer: 'procedure-compliance',
      label: 'skipped-gate',
      score: 0,
      reason: 'The session pushed without running the checks of the changed files.',
      repo: null,
      issue: null,
      pr: null,
    },
  ],
};
const improvements = {
  window: kaizenWindow,
  causes: [
    {
      cause: 'gate skipped before push',
      surface: 'skills/workflow/SKILL.md',
      runs: 3,
      severity: 3,
      score: 9,
      proposal: true,
      reason: 'seen in 3 runs at severity 3',
      issue: { number: 58, url: `https://github.com/${FIELD}/issues/58`, state: 'open' },
    },
    {
      cause: 'repeated failing command',
      surface: 'instructions/working-rules.md',
      runs: 2,
      severity: 3,
      score: 6,
      proposal: true,
      reason: 'seen in 2 runs at severity 3',
      issue: { number: 51, url: `https://github.com/${FIELD}/issues/51`, state: 'closed' },
    },
    {
      cause: 'unchanged files reread',
      surface: 'instructions/working-rules.md',
      runs: 1,
      severity: 1,
      score: 1,
      proposal: false,
      reason: 'seen in 1 run, a proposal needs 2',
      issue: null,
    },
  ],
  counts: { open: 1, closed: 1 },
};
const place = (date: string, repo: string | null) => ({ date, repo });
const mishaps = {
  schema_version: 1,
  causes: [
    {
      slug: 'ci-job-red-on-three-pull-requests',
      kind: 'failure',
      status: 'new',
      status_date: null,
      places: [
        place('2026-12-07', APP),
        place('2026-12-08', TIDE),
        place('2026-12-08', APP),
        place('2026-12-09', FIELD),
        place('2026-12-10', APP),
        place('2026-12-10', TIDE),
        place('2026-12-11', APP),
      ],
    },
    {
      slug: 'background-timeout-default',
      kind: 'waste',
      status: 'proposed',
      status_date: '2026-12-09',
      places: [
        place('2026-12-02', FIELD),
        place('2026-12-05', CLI),
        place('2026-12-08', APP),
        place('2026-12-10', FIELD),
      ],
    },
    {
      slug: 'issue-started-before-precondition-met',
      kind: 'failure',
      status: 'accepted',
      status_date: '2026-12-04',
      places: [place('2026-11-26', TIDE), place('2026-12-01', FIELD), place('2026-12-08', CLI)],
    },
    {
      slug: 'test-timeouts-under-host-load',
      kind: 'failure',
      status: 'done',
      status_date: '2026-11-18',
      places: [
        place('2026-11-02', APP),
        place('2026-11-08', TIDE),
        place('2026-11-14', APP),
        place('2026-11-17', FIELD),
        place('2026-12-06', APP),
      ],
    },
    {
      slug: 'spec-allows-stopgap-over-native',
      kind: 'correction',
      status: 'declined',
      status_date: '2026-12-01',
      places: [place('2026-11-29', null), place('2026-12-03', null)],
    },
  ],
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
      endedRun('run-90', 'builtin/default', 52, 'done'),
      endedRun('run-91', 'builtin/default', 38, 'failed'),
      endedRun('run-92', 'builtin/default', 61, 'done'),
      endedRun('run-93', 'builtin/default', 44, 'done'),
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
      { repo: FIELD, openIssues: 7, release: null, checks: 'SUCCESS' },
      {
        repo: TIDE,
        openIssues: 23,
        release: {
          tag: 'v3.8.0',
          published: '2026-12-09T16:05:00Z',
          url: `https://github.com/${TIDE}/releases/tag/v3.8.0`,
        },
        checks: 'FAILURE',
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
