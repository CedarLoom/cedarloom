import { CostReport, flowWaits, TaskRuns, TaskList } from '@cedarloom/core';

// The invented week of a small team that the showcase screenshots show: realistic, but no real person, task or account.
// Each answer passes the schema the app's server answers with, so the screenshots show what the app could.

type Task = TaskList['tasks'][number];
type Phases = Task['phases'];
type Row = CostReport['rows'][number];

/** The moment every screenshot shows: a Friday afternoon. */
export const NOW = new Date('2026-12-11T14:20:00.000Z');

export const MINUTE = 60_000;
export const iso = (ms: number): string => new Date(ms).toISOString();
export const minutesBefore = (minutes: number): string => iso(NOW.getTime() - minutes * MINUTE);

export const FIELD = 'larkspur-studio/field-notes';
export const TIDE = 'larkspur-studio/tidepool-api';
export const APP = 'larkspur-studio/tidepool-web';
export const CLI = 'larkspur-studio/survey-cli';
// The head of tidepool-web pull request 89, which its owner gate holds.
export const GATE_HEAD = 'c4f1a9e07b3d52e8916f0a4c7d2b5e8f1a3c6d90';

type Job = { kind: string; agent: string; model: string; tokens: number; reason?: Task['jobs'][number]['reason'] };
type Story = {
  repo: string;
  issue: number;
  pr: number | null;
  title: string;
  // The issue's author: one of the team, an outside contributor or a bot.
  by: 'mara' | 'jonas' | 'wren-k' | 'renovate[bot]';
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

const GROUPS = { mara: 'team', jonas: 'team', 'wren-k': 'outside', 'renovate[bot]': 'bot' } as const;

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
    title: "Keep a note's draft when the app closes",
    by: 'mara',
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
    title: 'Cache the tide table per station',
    by: 'jonas',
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
    title: 'Show the tide height on hover',
    by: 'mara',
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
    title: 'Resume an interrupted sync',
    by: 'wren-k',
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
    title: 'Import notes from a spreadsheet',
    by: 'wren-k',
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
    title: 'Update the time zone data',
    by: 'renovate[bot]',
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
    title: "Print a station's week on one page",
    by: 'jonas',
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
    title: 'Store repeated answers of one question',
    by: 'wren-k',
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
    title: 'Attach several photos at once',
    by: 'mara',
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
    title: "Answer in the caller's time zone",
    by: 'jonas',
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
    title: 'Remember the last station',
    by: 'mara',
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
    title: 'Name the failed row in an upload error',
    by: 'wren-k',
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
    title: 'Show who last changed a note',
    by: 'jonas',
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
    title: 'Return 404 for a retired station instead of 500',
    by: 'mara',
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
    title: 'Name the station in the browser tab title',
    by: 'jonas',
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
    title: 'Show the week number in the readings date picker',
    by: 'jonas',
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
    title: 'Keep the map position when a note is reopened',
    by: 'mara',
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
    title: story.title,
    author: story.by,
    authorGroup: GROUPS[story.by],
    priority: story.score !== null && story.score < 90 ? 'p1' : 'p2',
    flow: 'builtin/implement-review',
    risk: story.jobs.length > 1 ? 'elevated' : 'routine',
    outcome: story.outcome,
    start: story.start,
    end,
    reverted: null,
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
      ownerWaits: [],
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

export const tasks = STORIES.map(taskOf);

// The runs of the task the Task view shows: its build and its fix of the red check, each step as its phase spans it, and
// the reviews of its head, one current and one left stale by the fix.
const shownTask = tasks.find(({ repo, issue }) => repo === TIDE && issue === 101);
const shownBuild = shownTask?.phases.build;
const shownFix = shownTask?.phases.fix[0];
if (shownBuild === null || shownBuild === undefined || shownFix === undefined)
  throw new Error('story 101 has no build or fix');
// The result file the build of task 101 recorded, which the Task view opens as text.
export const ARTIFACT = `${JSON.stringify(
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
export const taskRuns = TaskRuns.parse({
  runs: [
    {
      runId: 'run-101-build',
      repo: TIDE,
      outcome: 'done',
      trigger: 'implement',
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
          items: [
            {
              severity: 'Important',
              file: 'src/stations.ts',
              line: 42,
              text: 'A retired station is looked up twice, so it can change between the reads.',
              taken: true,
            },
            {
              severity: 'Minor',
              file: 'test/stations.test.ts',
              line: 18,
              text: 'The test names the old status code.',
              taken: true,
            },
            {
              severity: 'Important',
              file: 'src/readings.ts',
              line: 88,
              text: 'The page size has no upper bound.',
              taken: false,
            },
            {
              severity: 'Minor',
              file: 'README.md',
              line: null,
              text: 'The status code is not documented.',
              taken: false,
            },
          ],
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
          items: [
            {
              severity: 'Minor',
              file: 'src/stations.ts',
              line: 44,
              text: 'The comment repeats the line below it.',
              taken: false,
            },
          ],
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
export const endedRun = (runId: string, template: string, minutes: number, outcome: string) => ({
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
export const rows = STORIES.flatMap((story, index) => rowsOf(story, tasks[index] ?? taskOf(story)));

// The last 7 UTC days to NOW, oldest first.
export const DAYS = Array.from({ length: 7 }, (_, index) => iso(Date.UTC(2026, 11, 5 + index)).slice(0, 10));
export const onDay = (day: string, at: string | null | undefined): boolean => at?.startsWith(day) === true;
const mergedOn = (day: string): Task[] => tasks.filter((task) => task.outcome === 'merged' && onDay(day, task.end));

export const periodOf = (day: string) => {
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
export const flow = {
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
