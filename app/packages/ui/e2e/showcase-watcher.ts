import { usageAccount, usageAgent } from './fixtures.ts';
import { NOW, MINUTE, iso, minutesBefore, FIELD, TIDE, APP, CLI } from './showcase-tasks.ts';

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
export const proposals = [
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
    ...proposal('e90d5a3c4f18', CLI, 'kaizen', 50),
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
export const benchRuns = BENCH.flatMap(([task, outcomes], taskIndex) => {
  const runs = outcomes.split(' ');
  // Each configuration ran its tasks in the hour after the one before it.
  return CONFIGURATIONS.flatMap((configuration, index) =>
    (runs[index] ?? '').split('').map(benchRun(task, taskIndex, configuration, 7 + index)),
  );
});

const pull = (repo: string, number: number) => `https://github.com/${repo}/pull/${number}`;

export const overview = {
  since: '2026-12-10T14:20:00.000Z',
  reads: [],
  health: {
    running: true,
    pid: 48213,
    polled: minutesBefore(2),
    began: null,
    beat: null,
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
export const queue = {
  starts: [
    start([APP, 91, 'Keyboard shortcut to switch views', 'ready', 'high']),
    start([FIELD, 57, 'Sort notes by distance from here', 'queue', 'normal']),
    start([TIDE, 109, 'Rate-limit anonymous reads per key', 'label', 'low']),
  ],
  unreached: [],
  findings: [],
};

export const todo = {
  reads: [],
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

// The warnings and errors of the watcher's log in the last hours, oldest first, as Home shows the newest.
const logLine = (minutes: number, level: 'warn' | 'error', ref: string | null, text: string) => ({
  time: minutesBefore(minutes),
  level,
  ref,
  text,
});
const SCANNING = `${FIELD} code-scanning alerts: not read: gh: no analysis found (HTTP 404)`;
export const logs = {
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

const showcaseAccount = (id: string, fiveHour: number, sevenDay: number, extra: object = {}) =>
  usageAccount(id, fiveHour, sevenDay, {
    readAt: usagePast.at(-1)?.at,
    fiveHour: { pct: fiveHour, resetsAt: minutesBefore(-130) },
    sevenDay: { pct: sevenDay, resetsAt: minutesBefore(-3 * DAY) },
    lines: { fiveHour: 90, weekly: 95, from: 'default' },
    ...extra,
  });
const quota = (group: string, fiveHour: number, sevenDay: number) => {
  const { fiveHour: five, sevenDay: seven } = showcaseAccount('1', fiveHour, sevenDay);
  return { fiveHour: five, sevenDay: seven, others: [], group };
};
const noWindow = { fiveHour: null, sevenDay: null };

// Claude with a third account at its 7-day line, Codex on a plan with one 30-day window, Antigravity with a quota per model
// group, and OpenCode with its API keys.
export const usage = {
  agents: [
    usageAgent('claude', [showcaseAccount('1', 44, 62), showcaseAccount('2', 33, 38), showcaseAccount('3', 12, 97)]),
    usageAgent('codex', [
      showcaseAccount('signed-in', 0, 0, {
        ...noWindow,
        others: [{ minutes: 43_200, pct: 21, resetsAt: minutesBefore(-19 * DAY) }],
      }),
    ]),
    usageAgent('antigravity', [
      showcaseAccount('signed-in', 0, 0, {
        ...noWindow,
        models: { 'gemini-pro': quota('Gemini Models', 0, 12), opus: quota('Claude and GPT models', 35, 40) },
      }),
    ]),
    usageAgent('opencode', [showcaseAccount('api-keys', 0, 0, { ...noWindow, kind: 'api-key' })]),
  ],
  past: usagePast,
};

// A crash three days ago that the supervisor restarted after 25 minutes, and an update the day after.
export const watcherRuns = {
  running: true,
  started: minutesBefore(2 * DAY - 1),
  polled: minutesBefore(1),
  began: null,
  beat: null,
  waiting: 3,
  scopes: [{ name: 'host', workers: 2 }],
  runs: [
    { start: minutesBefore(9 * DAY), end: minutesBefore(3 * DAY + 25), cause: 'exit code 1', planned: false },
    { start: minutesBefore(3 * DAY), end: minutesBefore(2 * DAY), cause: 'update', planned: true },
    { start: minutesBefore(2 * DAY - 1), end: null, cause: null, planned: null },
  ],
  findings: [],
};

// The rubric scores, ranked causes and mishap log of the invented week up to NOW.
const kaizenWindow = { since: '2026-12-04T14:20:00.000Z', until: NOW.toISOString() };
export const scores = {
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
      job: 'web-84-1',
      judged: false,
      wrong: false,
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
      job: 'cli-131-1',
      judged: false,
      wrong: false,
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
      job: null,
      judged: false,
      wrong: false,
    },
  ],
  mine: [],
  judges: [{ judge: 'claude sonnet', tasks: 14, agreement: 0.86 }],
};
// What waits on Kaizen: two finished tasks no one scored, and failures in two repositories.
export const unscored = {
  tasks: [
    {
      task: `${TIDE}#95`,
      jobs: [{ job: 'tide-95-1', scorers: ['efficiency'], tokens: 14_200 }],
      unreadable: [],
      tokens: 14_200,
    },
    {
      task: `${FIELD}#47`,
      jobs: [{ job: 'field-47-1', scorers: ['efficiency'], tokens: 9_800 }],
      unreadable: [],
      tokens: 9_800,
    },
  ],
  tokens: 24_000,
};
export const causesPlan = {
  projects: [
    { repo: TIDE, failures: 5, waiting: 3, tokens: 31_000 },
    { repo: FIELD, failures: 2, waiting: 1, tokens: 18_500 },
  ],
};
export const improvements = {
  window: kaizenWindow,
  causes: [
    {
      repo: null,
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
      repo: null,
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
      repo: null,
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
export const mishaps = {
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
