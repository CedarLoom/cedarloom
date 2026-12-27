import { NO_WAITS, QUIET_COUNTS, UNREAD } from './task-samples.ts';
import { describe, expect, it } from 'vitest';
import { type Entry, type EntryReads, entryState, itemEntry } from './attention-entries.ts';
import { type AttentionReads, attentionItems } from './attention.ts';
import { ConfigThresholds } from './config.ts';
import type { Finding } from './finding.ts';

const NOW = Date.parse('2026-12-14T12:00:00.000Z');
const ago = (minutes: number): string => new Date(NOW - minutes * 60_000).toISOString();

const health = {
  running: true,
  pid: 4242,
  polled: ago(2),
  began: null,
  beat: null,
  ended: null,
  sessionProvider: 'claude',
  maxWorkers: 2,
};
const pull = {
  repo: 'acme/app',
  number: 20,
  title: 'Add the export',
  url: 'https://github.com/acme/app/pull/20',
  checks: 'success',
  botChecks: [],
  mergeState: 'clean',
  review: null,
  watcher: null,
  followUps: 0,
  needsOwner: null,
  capped: false,
};
const job = {
  kind: 'build',
  repo: 'acme/app',
  numbers: [14],
  titles: ['Sort the list'],
  sessionProvider: 'claude',
  started: ago(30),
  status: 'running',
  job: 'job-1',
  metrics: {},
  lastOutput: null,
};
const task = {
  repo: 'acme/app',
  issue: 13,
  pr: null,
  outcome: 'failed',
  start: ago(120),
  end: ago(60),
  phases: { queued: null, claimed: null, build: null, push: null, ci: [], review: [], fix: [], owner: [], merge: null },
  counts: QUIET_COUNTS,
  jobs: [],
  score: null,
  shares: { time: {}, tokens: null },
  waits: NO_WAITS,
  ...UNREAD,
};
const thresholds = { stalePollMinutes: 10, failedTaskHours: 24, usageNearPoints: 5, stuckMinutes: 30 };
// The watcher in one run since two days, and an account well under its lines.
const runs = {
  running: true,
  started: ago(48 * 60),
  runs: [{ start: ago(48 * 60), end: null, cause: null, planned: null }],
};
const account = (fiveHour: number, sevenDay: number) => ({
  id: '1',
  name: null,
  active: true,
  disabled: false,
  kind: 'subscription' as const,
  status: 'ok',
  readAt: ago(5),
  models: {},
  others: [],
  fiveHour: { pct: fiveHour, resetsAt: ago(-60) },
  sevenDay: { pct: sevenDay, resetsAt: ago(-3 * 24 * 60) },
  lines: { fiveHour: 95, weekly: 95, from: 'default' as const },
});
const usageOf = (fiveHour: number, sevenDay: number) => ({
  agents: [
    {
      agent: 'claude',
      provider: 'signed-in',
      reader: 'claude',
      vendor: 'anthropic',
      signIn: null,
      listed: true,
      state: 'read' as const,
      accounts: [account(fiveHour, sevenDay)],
    },
  ],
});

// A check of cedarloom health, whose status last changed at 12:00 on the 20th.
const checkOf = (id: string, status: 'ok' | 'warn' | 'fail', value: number, threshold: number) => ({
  id,
  area: 'queue',
  status,
  value,
  threshold,
  command: 'cedarloom status',
  since: '2026-12-20T12:00:00.000Z',
  fix: null,
});

const SINCE = '2026-12-20T12:00:00.000Z';

// cedarloom health with these checks.
const healthOf = (...checks: ReturnType<typeof checkOf>[]) => ({ schema_version: 1 as const, at: ago(1), checks });

// The row of a health check that is failed or warned.
const healthRow = (severity: 'error' | 'warning', check: string, value: string, threshold: string) => ({
  code: 'attention.health',
  severity,
  params: { check, value, threshold, since: SINCE },
});

// Every read answered, with nothing that needs the owner.
const calm: AttentionReads = {
  overview: { health, pullRequests: [pull], inProgress: [job] },
  setup: { checks: [{ id: 'gh', status: 'pass', text: 'gh: logged in' }] },
  health: healthOf(checkOf('queue-depth', 'ok', 2, 30)),
  tasks: [{ ...task, outcome: 'merged' }],
  steps: { steps: [], reads: [] },
  thresholds,
  usage: usageOf(40, 60),
  usageShows: 'used',
  runs,
  choices: [],
  kaizen: { waits: null },
  bench: null,
  marks: [],
};

// A read of each kind that needs the owner, beside ones that do not.
const troubled: AttentionReads = {
  overview: {
    health: { ...health, running: false, pid: null },
    pullRequests: [pull, { ...pull, number: 21, needsOwner: 'a question for you' }],
    inProgress: [job, { ...job, job: 'job-2', numbers: [15, 16], status: 'capped' }],
  },
  setup: {
    checks: [
      { id: 'gh', status: 'pass', text: 'gh: logged in' },
      { id: 'disk', status: 'warn', text: 'free disk 30 GiB' },
      // The overview's stopped watcher says it already, as the needs-human pull request below.
      { id: 'watcher', status: 'fail', text: 'watcher not running' },
      { id: 'ruleset:acme/app', status: 'fail', text: 'no ruleset on main' },
    ],
  },
  health: healthOf(
    checkOf('watcher-alive', 'fail', 0, 1),
    checkOf('leftover-containers', 'fail', 3, 0),
    checkOf('queue-depth', 'warn', 40, 30),
    checkOf('merges-per-day', 'ok', 4, 1),
  ),
  tasks: [
    { ...task, issue: null, pr: 30, outcome: 'timed out' },
    { ...task, outcome: 'merged' },
    // A failed job the watcher retries leaves the task open; one that ended before the window stays calm.
    { ...task, issue: 14, outcome: null, end: null },
    { ...task, issue: 15, end: ago(25 * 60) },
    { ...task, issue: 16, outcome: 'stopped' },
  ],
  steps: {
    reads: [],
    steps: [
      { kind: 'merge', target: 'acme/app#12', reason: 'checks passed', command: ['gh', 'pr', 'merge', '12'] },
      { kind: 'login', target: '', reason: 'gh is logged out', command: ['gh', 'auth', 'login'] },
      { kind: 'watcher', target: '', reason: 'the watcher is not running', command: ['cedarloom', 'start'] },
      {
        kind: 'needs-human',
        target: 'acme/app#21',
        reason: 'labeled cl:needs-human: checks still run',
        page: 'https://github.com/acme/app/pull/21',
      },
    ],
  },
  thresholds,
  usage: usageOf(40, 60),
  usageShows: 'used',
  runs,
  choices: [],
  kaizen: { waits: null },
  bench: null,
  marks: [],
};

// The red row of a task that gave up, with its failure reason.
const gaveUp = (ref: string, outcome: string, reason: string | null = null) => ({
  code: 'attention.task-gave-up',
  severity: 'error',
  params: { task: ref, outcome, reason },
});

describe('attention items', () => {
  it('lists the red items before the amber ones, each read in its order', () => {
    const items = attentionItems(troubled, NOW);
    expect(items).toEqual([
      { code: 'attention.watcher-stopped', severity: 'error', params: {} },
      gaveUp('acme/app#30', 'timed out'),
      {
        code: 'attention.check-failed',
        severity: 'error',
        params: { check: 'ruleset:acme/app', detail: 'no ruleset on main' },
      },
      healthRow('error', 'leftover-containers', '3', '0'),
      {
        code: 'attention.pull-needs-owner',
        severity: 'warning',
        params: { pull: 'acme/app#21', reason: 'a question for you' },
      },
      {
        code: 'attention.owner-step',
        severity: 'warning',
        params: { step: 'merge acme/app#12', reason: 'checks passed' },
      },
      { code: 'attention.owner-step', severity: 'warning', params: { step: 'login', reason: 'gh is logged out' } },
      { code: 'attention.check-warned', severity: 'warning', params: { check: 'disk', detail: 'free disk 30 GiB' } },
      healthRow('warning', 'queue-depth', '40', '30'),
      { code: 'attention.job-capped', severity: 'warning', params: { job: 'job-2', at: 'acme/app #15 #16' } },
    ]);
  });
});

describe('attention without a problem', () => {
  it('lists nothing for calm reads, also while a read is missing', () => {
    expect(attentionItems(calm, NOW)).toEqual([]);
    expect(attentionItems({ ...calm, setup: null }, NOW)).toEqual([]);
  });
});

describe('attention rows of jobs', () => {
  it("gives a failed task's row the failure reason of its last job, and none where it has none", () => {
    const reason = { class: 'no result', text: 'ended failed without a pull request' };
    const ended = {
      kind: 'build',
      step: 'build',
      start: '2026-12-08T08:00:00.000Z',
      agent: 'codex',
      outcome: null,
      tokens: null,
      calls: null,
      reason: null,
      ownerWaits: [],
    };
    const tasks = [
      {
        ...task,
        jobs: [{ ...ended, reason }],
      },
      {
        ...task,
        issue: 14,
        jobs: [ended],
      },
    ];
    expect(attentionItems({ ...calm, tasks }, NOW)).toEqual([
      gaveUp('acme/app#13', 'failed', 'ended failed without a pull request'),
      gaveUp('acme/app#14', 'failed'),
    ]);
  });

  it('gives a set-aside job an amber row that names its task', () => {
    const aside = { ...job, job: 'job-3', numbers: [17], status: 'waited out' };
    const overview = { health, pullRequests: [], inProgress: [job, aside] };
    expect(attentionItems({ ...calm, overview }, NOW)).toEqual([
      { code: 'attention.job-set-aside', severity: 'warning', params: { job: 'job-3', task: 'acme/app#17' } },
    ]);
  });
});

// The calm reads with a last poll `minutes` ago and the thresholds of `config`, the JSON of config show.
const polled = (minutes: number, config: unknown): AttentionReads => ({
  ...calm,
  overview: { health: { ...health, polled: ago(minutes) }, pullRequests: [], inProgress: [] },
  thresholds: ConfigThresholds.parse(config),
});

// A config show document whose app holds these thresholds over the defaults 10, 24 and 5.
const shown = (app: object) => ({
  models: {},
  app: { stalePollMinutes: 10, failedTaskHours: 24, usageNearPoints: 5, stuckMinutes: 30, ...app },
});

// A last poll 40 minutes ago and a sign of life `beat` minutes ago, with the health checks of the last poll beside them.
const signed = (beat: number, began: string | null): AttentionReads => {
  const overview = {
    health: { ...health, polled: ago(40), began, beat: ago(beat) },
    pullRequests: [],
    inProgress: [],
  };
  return {
    ...polled(40, shown({})),
    overview,
    health: healthOf(checkOf('watcher-poll-age', 'warn', 40, 15), checkOf('watcher-poll-duration', 'fail', 900, 120)),
  };
};

describe('attention thresholds', () => {
  it('keeps a 20-minute-old poll calm with app.stalePollMinutes at 30, and marks it red at 31 minutes', () => {
    const config = shown({ stalePollMinutes: 30 });
    expect(ConfigThresholds.parse(config)).toEqual({
      stalePollMinutes: 30,
      failedTaskHours: 24,
      usageNearPoints: 5,
      stuckMinutes: 30,
    });
    expect(attentionItems(polled(20, config), NOW)).toEqual([]);
    expect(attentionItems(polled(31, config), NOW)).toEqual([
      { code: 'attention.poll-stale', severity: 'error', params: { minutes: 31, limit: 30 } },
    ]);
  });

  it('marks a round or an old last poll red only once the sign of life is past the limit', () => {
    expect(attentionItems(signed(1, ago(35)), NOW)).toEqual([]);
    expect(attentionItems(signed(1, null), NOW)).toEqual([]);
    expect(attentionItems({ ...signed(1, ago(35)), thresholds: null }, NOW)).toEqual([]);
    expect(attentionItems(signed(11, ago(35)), NOW)).toEqual([
      { code: 'attention.round-long', severity: 'error', params: { minutes: 35, limit: 10 } },
    ]);
    expect(attentionItems(signed(11, null), NOW)).toEqual([
      { code: 'attention.poll-stale', severity: 'error', params: { minutes: 40, limit: 10 } },
    ]);
  });

  it('marks a poll past app.stalePollMinutes red and a task that gave up within app.failedTaskHours', () => {
    // Past the limit by half a minute is stale; at the limit exactly stays calm.
    expect(attentionItems(polled(10.5, shown({})), NOW)).toEqual([
      { code: 'attention.poll-stale', severity: 'error', params: { minutes: 10, limit: 10 } },
    ]);
    expect(attentionItems(polled(10, shown({})), NOW)).toEqual([]);
    const tasks = [
      { ...task, end: ago(23 * 60) },
      { ...task, issue: 14, end: ago(25 * 60) },
    ];
    expect(attentionItems({ ...calm, tasks, thresholds: ConfigThresholds.parse(shown({})) }, NOW)).toEqual([
      gaveUp('acme/app#13', 'failed'),
    ]);
  });

  it('refuses a config show document without app', () => {
    expect(ConfigThresholds.safeParse({ models: {} }).success).toBe(false);
  });
});

describe('usage thresholds', () => {
  it('usage threshold: with app.usageNearPoints at 10 an account 8 points below its line is amber, with the default 5 calm', () => {
    const near = { ...calm, usage: usageOf(40, 87) };
    expect(
      attentionItems({ ...near, thresholds: ConfigThresholds.parse(shown({ usageNearPoints: 10 })) }, NOW),
    ).toEqual([
      {
        code: 'attention.usage-near',
        severity: 'warning',
        params: {
          agent: 'claude',
          account: 1,
          window: 'sevenDay',
          used: 87,
          usedLine: 95,
          over: false,
          pct: 87,
          line: 95,
          shows: 'used',
        },
      },
    ]);
    expect(attentionItems({ ...near, thresholds: ConfigThresholds.parse(shown({})) }, NOW)).toEqual([]);
    // Past its line, an account is amber whatever the points.
    expect(attentionItems({ ...calm, usage: usageOf(96, 60) }, NOW)).toEqual([
      {
        code: 'attention.usage-near',
        severity: 'warning',
        params: {
          agent: 'claude',
          account: 1,
          window: 'fiveHour',
          used: 96,
          usedLine: 95,
          over: true,
          pct: 96,
          line: 95,
          shows: 'used',
        },
      },
    ]);
    // Once its window reset, a reading from before it holds no use.
    expect(attentionItems({ ...calm, overview: null, usage: usageOf(96, 60) }, NOW + 2 * 60 * 60_000)).toEqual([]);
  });
});

const mark = (id: string, state: 'seen' | 'resolved', minutesAgo: number) => ({ id, state, at: ago(minutesAgo) });

// The entry an item stands for, failing the test where it stands for none.
const entryOf = (item: Finding | undefined, reads: EntryReads): Entry => {
  const entry = item === undefined ? null : itemEntry(item, reads);
  if (entry === null) throw new Error('no entry');
  return entry;
};

describe('attention entries', () => {
  it('keeps a task that gave up resolved until it gives up again after the mark', () => {
    const [item] = attentionItems({ ...calm, tasks: [task] }, NOW);
    const entry = entryOf(item, { overview: null, tasks: [task], runs: null, steps: null });
    expect(entry).toEqual({ id: 'task-gave-up:acme/app#13', event: ago(60) });
    expect(entryState(entry, [mark('task-gave-up:acme/app#13', 'resolved', 30)])).toBe('resolved');
    const again = entryOf(item, { overview: null, tasks: [task, { ...task, end: ago(10) }], runs: null, steps: null });
    expect(entryState(again, [mark('task-gave-up:acme/app#13', 'resolved', 30)])).toBe('new');
    // A retry that merged gives up nothing, so the mark holds.
    const merged = entryOf(item, {
      overview: null,
      tasks: [task, { ...task, outcome: 'merged', end: ago(10) }],
      runs: null,
      steps: null,
    });
    expect(entryState(merged, [mark('task-gave-up:acme/app#13', 'resolved', 30)])).toBe('resolved');
    expect(entryState(entry, [mark('task-gave-up:acme/app#9', 'resolved', 30)])).toBe('new');
  });

  it('keeps an entry without an event marked, and names a step with a space as one argument', () => {
    const check = { code: 'attention.check-failed', severity: 'error', params: { check: 'ruleset:acme/app' } } as const;
    expect(
      entryState(entryOf(check, { overview: null, tasks: null, runs: null, steps: null }), [
        mark('check-failed:ruleset:acme/app', 'seen', 9_000),
      ]),
    ).toBe('seen');
    const step = { code: 'attention.owner-step', severity: 'warning', params: { step: 'login', reason: 'x' } } as const;
    expect(
      itemEntry(
        { ...step, params: { step: 'merge acme/app#12' } },
        { overview: null, tasks: null, runs: null, steps: null },
      )?.id,
    ).toBe('owner-step:merge%20acme/app#12');
  });

  it('shows an owner step again once a new question on its target is newer than the one marked, also one asked before the mark', () => {
    const step = { kind: 'owner-issue', target: 'acme/app#12', reason: 'x', page: 'https://example.com/12' };
    const stateAt = (at: string): string => {
      const steps = { steps: [{ ...step, at }], reads: [] };
      const [item] = attentionItems({ ...calm, steps }, NOW);
      const entry = entryOf(item, { overview: null, tasks: null, runs: null, steps });
      return entryState(entry, [{ ...mark('owner-step:owner-issue%20acme/app#12', 'seen', 10), event: ago(30) }]);
    };
    expect([stateAt(ago(30)), stateAt(ago(29)), stateAt(ago(5))]).toEqual(['seen', 'new', 'new']);
  });
});

describe('the choices rows', () => {
  it('counts only the new choices made for the owner in the choices rows', () => {
    const choice = (ref: string, risk: 'medium' | 'critical') =>
      ({
        at: ago(60),
        task: ref,
        reason: 'r',
        ask: 'high',
        asks: 'medium',
        choice: 'merge',
        url: null,
        risk,
      }) as const;
    const reads = {
      ...calm,
      choices: [choice('acme/app#1', 'critical'), choice('acme/app#2', 'critical'), choice('acme/app#3', 'medium')],
    };
    const seen = [
      mark(`choice:acme/app#1@${ago(60)}`, 'seen', 30),
      mark(`choice:acme/app#3@${ago(60)}`, 'resolved', 30),
    ];
    expect(attentionItems({ ...reads, marks: seen }, NOW)).toEqual([
      { code: 'attention.choices-critical', severity: 'error', params: { count: 1 } },
    ]);
  });
});

const seen = (at: string) => [{ id: 'health:leftover-containers', state: 'seen' as const, at }];

describe('watcher entries', () => {
  it('shows a dismissed round again once it fell silent after a newer sign of life', () => {
    const stateAt = (beat: number, began: string | null): string => {
      const reads = signed(beat, began);
      const [item] = attentionItems(reads, NOW);
      const id = began === null ? 'poll-stale' : 'round-long';
      return entryState(entryOf(item, reads), [{ ...mark(id, 'resolved', 12), event: ago(30) }]);
    };
    expect([stateAt(30, ago(35)), stateAt(11, ago(35))]).toEqual(['resolved', 'new']);
    expect([stateAt(30, null), stateAt(11, null)]).toEqual(['resolved', 'new']);
  });
});

// The entry of a watcher that stopped, resolved 30 minutes ago.
const stoppedState = (ended: string | null, polledAt: string, start = ago(50)): string => {
  const item: Finding = { code: 'attention.watcher-stopped', severity: 'error', params: {} };
  const overview = { health: { ended, polled: polledAt, beat: null }, inProgress: [] };
  const history = { running: false, started: null, runs: [{ start, end: null, cause: null, planned: false }] };
  const entry = entryOf(item, { overview, tasks: null, runs: history, steps: null });
  return entryState(entry, [mark('watcher-stopped', 'resolved', 30)]);
};
const endLine = (minutes: number): string => `${ago(minutes)} error ended: planned (stop) after 3 min, 0 workers`;

describe('a watcher that stopped', () => {
  it('is new again once it stops after the mark, also where a kill left no end line', () => {
    expect([stoppedState(endLine(40), ago(5)), stoppedState(endLine(10), ago(41))]).toEqual(['resolved', 'new']);
    expect([stoppedState(null, ago(40)), stoppedState(null, ago(10))]).toEqual(['resolved', 'new']);
    // Killed before its first poll ended.
    expect(stoppedState(null, ago(40), ago(5))).toBe('new');
  });
});

describe('health entries', () => {
  it('makes a failed check an entry that a mark covers until its status changes', () => {
    const [item] = attentionItems({ ...calm, health: healthOf(checkOf('leftover-containers', 'fail', 3, 0)) }, NOW);
    const entry = entryOf(item, { overview: null, tasks: null, runs: null, steps: null });
    expect(entry).toEqual({ id: 'health:leftover-containers', event: SINCE });
    expect(entryState(entry, seen('2026-12-20T13:00:00.000Z'))).toBe('seen');
    expect(entryState(entry, seen('2026-12-20T11:00:00.000Z'))).toBe('new');
  });
});

const waitingAt = (waits: { score: number; causes: number } | null, now: number) =>
  attentionItems({ ...calm, kaizen: { waits } }, now).filter(({ code }) => code === 'attention.kaizen-waits');

describe('what waits for Kaizen', () => {
  it('kaizen auto: is an entry only while Kaizen does nothing by itself and something waits, and one marked is new again next Monday', () => {
    expect(waitingAt(null, NOW)).toEqual([]);
    expect(waitingAt({ score: 0, causes: 0 }, NOW)).toEqual([]);
    const stateAt = (now: string): string => {
      const [item] = waitingAt({ score: 2, causes: 0 }, Date.parse(now));
      const entry = item === undefined ? null : itemEntry(item, calm);
      const marks = [{ id: 'kaizen-waits', state: 'resolved' as const, at: '2026-12-15T08:00:00.000Z' }];
      return entry === null ? 'none' : entryState(entry, marks);
    };
    expect(stateAt('2026-12-20T23:59:00.000Z')).toBe('resolved');
    expect(stateAt('2026-12-21T00:00:00.000Z')).toBe('new');
  });
});

// The stuck agents of one running job silent for `silent` minutes.
const stuckAgents = (running: boolean, silent: number): Finding[] => {
  const inProgress = [{ ...job, lastOutput: ago(silent) }];
  const overview = { health: { ...health, running }, pullRequests: [], inProgress };
  const reads = { ...calm, overview, thresholds };
  return attentionItems(reads, NOW).filter(({ code }) => code === 'attention.agent-stuck');
};

describe('a running agent', () => {
  it('is a problem past app.stuckMinutes without output, not while the watcher is stopped', () => {
    expect(stuckAgents(true, 30)).toEqual([
      { code: 'attention.agent-stuck', severity: 'error', params: { job: 'job-1', task: 'acme/app#14', minutes: 30 } },
    ]);
    expect([stuckAgents(true, 29), stuckAgents(false, 90)]).toEqual([[], []]);
  });
});
