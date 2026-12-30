import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { gone } from '../../shared/test/leftovers.mts';
import { forgejoIssues, giteaIssues } from '@cedarloom/tracker-gitea/issues';
import type { PullRequest, Item } from '@cedarloom/contracts/tracker';
import type { EventMatch } from '@cedarloom/contracts/trigger-events';
import type { TrackerEntry } from '@cedarloom/config/config';
import type { Config, Poll } from '../src/common.mts';
import type { FlowStart } from '../src/runs/facts.mts';
import type { TriggerIo } from '../src/trigger-runner.mts';
import { pollOf } from './poll-memory.mts';

// One state and config folder per test file: the watcher reads them once, on import.
const root = mkdtempSync(join(tmpdir(), 'trigger-runner-'));
Object.assign(process.env, { XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: join(root, 'config'), HOME: root });
mkdirSync(join(root, 'config', 'cedarloom'), { recursive: true });
const { resolveConfig } = await import('@cedarloom/config/config');
const { readJournal, reduceRun } = await import('@cedarloom/flow/journal');
const { appendEvent } = await import('@cedarloom/flow/journal');
const { fireTriggers } = await import('../src/trigger-runner.mts');
const { triggerCursor } = await import('../src/trigger-state.mts');

// The resolved config of o/r with the user's triggers and the rest of user.
const configure = (triggers: Record<string, object>, user: { flow?: object; [key: string]: unknown } = {}) => {
  writeFileSync(join(root, 'config', 'cedarloom', 'cedarloom.json'), JSON.stringify({ repos: { 'o/r': { workMode: 'active' } }, ...user, flow: { ...user.flow, triggers } }));
  return resolveConfig({ project: null, repo: 'o/r' });
};
// Times in minutes from a fixed time: the tests run at the poll's simulated time, never the real clock.
const BASE = Date.parse('2026-12-01T10:00:00Z');
const T = (minutes: number) => new Date(BASE + minutes * 60_000);
const issueEvent = (n: number, minutes: number, key = `o/r#${n}@${minutes}`): EventMatch => ({ key, at: T(minutes).toISOString(), subject: { kind: 'issue', number: n, title: null, url: `https://github.com/o/r/issues/${n}` } });
const pullEvent = (n: number, minutes: number): EventMatch => ({ key: `o/r!${n}@${minutes}`, at: T(minutes).toISOString(), subject: { kind: 'pull-request', number: n, title: null, url: `https://github.com/o/r/pull/${n}` } });
type Given = {
  issue?: Partial<Item>; pull?: Partial<PullRequest>; trackers?: [string, TrackerEntry][]; head?: string | null; start?: (s: FlowStart) => void; strict?: boolean;
  history?: () => ReturnType<TriggerIo['history']>; room?: ReturnType<TriggerIo['room']>; precheck?: TriggerIo['precheck']; changed?: () => boolean;
};
// The I/O of the triggers: the provider gives events whatever the cursor, as a replay would, or with strict those after it, as GitHub's do; the issues and pull requests read as
// given; start records the run's run.started as startFlowRun does, and each start.
const io = (events: EventMatch[] | ((repo: string) => EventMatch[]), { issue = {}, pull = {}, trackers = [], head = null, start, strict = false, history = () => null, room = { fits: true, line: '', room: null }, precheck = () => ({ status: 0, error: null }), changed = () => false }: Given = {}): { starts: FlowStart[]; io: TriggerIo } => {
  const starts: FlowStart[] = [];
  return {
    starts,
    io: {
      events: (_capability, repo, _event, _filter, since) => { const list = typeof events === 'function' ? events(repo) : events; return strict ? list.filter((e) => Date.parse(e.at) > Date.parse(since)) : list; },
      issue: (repo, n) => ({ number: n, repo, at: T(0).toISOString(), url: `https://github.com/${repo}/issues/${n}`, state: 'OPEN', pullRequest: false, author: 'writer', association: 'MEMBER', editors: [], body: 'Fix the thing.\n', title: `Issue ${n}`, labels: [{ name: 'bug' }], ...issue }),
      pull: (repo, n) => ({ number: n, url: `https://github.com/${repo}/pull/${n}`, title: `Change ${n}`, headRefOid: 'a'.repeat(40), isDraft: false, mergeStateStatus: 'CLEAN', reviewDecision: '', autoMerge: false, createdAt: T(0).toISOString(), closedAt: null, mergedAt: null, mergeCommit: null, state: 'OPEN', author: { login: 'watcher' }, body: 'A change.\n', headRefName: `feat/${n}-x`, baseRefName: 'main', isCrossRepository: false, labels: [], ...pull }),
      trackers: () => trackers,
      head: () => head,
      history: () => history(),
      room: () => room,
      precheck,
      changed: () => changed(),
      updated: () => [],
      later: (_poll, _repo, _title, run) => { run(); },
      start: (s) => {
        if (start) start(s);
        starts.push(s);
        appendEvent(s.runId!, { event: 'run.started', repo: s.repo, template: s.template, risk: s.risk, issue: s.issue, pr: null, branch: s.branch, taskKeys: s.taskKeys, ...(s.tracker ? { tracker: s.tracker, ...(s.key ? { key: true } : {}) } : {}), trigger: s.trigger!.name, dedupKey: s.trigger!.dedupKey, triggerEvent: s.trigger!.event, ...(s.chain ? { parentRunId: s.chain.parentRunId, chainDepth: s.chain.depth } : {}) }, { at: clock.toISOString() });
      },
    },
  };
};
const poll = () => pollOf({ ...resolveConfig({ project: null, repo: 'o/r' }), sandbox: 'none' }, { self: 'watcher' });
const writes = (login: string | undefined) => login === 'writer';
// The poll's time of the last fire: a run it starts or ends in a test is recorded then, so fixed test times never meet the real clock.
let clock = new Date();
const endRun = (runId: string, outcome: string) => appendEvent(runId, { event: 'run.ended', outcome }, { at: clock.toISOString() });
// fireTriggers at now, with the log lines it wrote.
const fire = (cfg: Config, p: Poll, now: Date, given: TriggerIo) => {
  clock = now;
  const lines: string[] = [];
  const log = console.log;
  console.log = (line: unknown) => lines.push(String(line));
  try { fireTriggers('o/r', () => join(root, 'clone'), 'main', cfg, writes, p, now, given); } finally { console.log = log; }
  return lines;
};

test('trigger runner fires: a matching issue event starts one flow run of the trigger\'s flow, a replay none, and the cursor moves', () => {
  const cfg = configure({ opened: { enabled: true, trigger: 'issue.opened', flow: 'builtin/implement-review' } });
  const p = poll();
  const { starts, io: given } = io([issueEvent(4, 5)]);
  // Seen the first time, it fires on no earlier event.
  fire(cfg, p, T(0), given);
  assert.equal(starts.length, 0);
  assert.equal(triggerCursor('o/r', 'opened', 'issue.opened'), T(0).toISOString());
  fire(cfg, p, T(10), given);
  assert.deepEqual(starts.map((s) => [s.issue, s.branch, s.template, s.trigger!.name, s.trigger!.dedupKey, s.taskKeys, s.continues]), [[4, 'cedarloom/opened-4', 'builtin/implement-review', 'opened', 'o/r#4@5', ['o/r#4'], false]]);
  assert.match(starts[0]!.runId!, /^flow-/);
  const run = reduceRun(starts[0]!.runId!, readJournal(starts[0]!.runId!).events);
  assert.deepEqual([run.trigger, run.dedupKey], ['opened', 'o/r#4@5']);
  assert.equal(triggerCursor('o/r', 'opened', 'issue.opened'), T(5).toISOString());
  // The provider gives the event again: it starts nothing.
  fire(cfg, p, T(20), given);
  assert.equal(starts.length, 1);
});

test('trigger runner holds: outside activeHours, at maxRunsPerWindow, under a ready.before hold, at a reached weekly token limit or with an event its provider does not report, no run starts and the reason is logged once', () => {
  const triage = { enabled: true, trigger: 'issue.labeled', filter: { labels: ['bug'] }, flow: 'builtin/implement-review' };
  const held = (cfg: Config, events: EventMatch[], name: string, p = poll()) => {
    const { starts, io: given } = io(events);
    const lines = [...fire(cfg, p, T(30), given), ...fire(cfg, p, T(40), given)];
    return { starts, said: lines.filter((l) => l.includes(`o/r trigger ${name}: held`)) };
  };
  const hour = (h: number) => `${String((T(30).getUTCHours() + h) % 24).padStart(2, '0')}:00`;
  const hours = `${hour(2)}-${hour(3)}`;
  let { starts, said } = held(configure({ hours: { ...triage, activeHours: hours, timezone: 'UTC' } }), [issueEvent(5, 1)], 'hours');
  assert.equal(starts.length, 0);
  assert.equal(said.length, 1);
  assert.match(said[0]!, new RegExp(`outside its activeHours ${hours}`));
  // At one run an hour, the second event waits.
  ({ starts, said } = held(configure({ capped: { ...triage, maxRunsPerWindow: { runs: 1, minutes: 60 } } }), [issueEvent(6, 1), issueEvent(7, 2)], 'capped'));
  assert.deepEqual(starts.map((s) => s.issue), [6]);
  assert.equal(said.length, 1);
  assert.match(said[0]!, /1 runs in 60 minutes \(maxRunsPerWindow\)/);
  assert.equal(triggerCursor('o/r', 'capped', 'issue.labeled'), T(1).toISOString());
  const freeze = { run: ['node', '-e', 'console.log(JSON.stringify({ pass: false, text: "release freeze" }))'] };
  ({ starts, said } = held(configure({ frozen: triage }, { flow: { points: { ready: { before: [freeze] } } } }), [issueEvent(8, 1)], 'frozen'));
  assert.equal(starts.length, 0);
  assert.equal(said.length, 1);
  assert.match(said[0]!, /release freeze/);
  const spent = poll();
  ({ starts, said } = held(configure({ week: triage }), [issueEvent(10, 1)], 'week', { ...spent, cfg: { ...spent.cfg, maxTokensPerWeek: 100 }, week: [{ repo: 'o/x', tokens: 100, leaves: T(60).getTime() }] }));
  assert.equal(starts.length, 0);
  assert.equal(said.length, 1);
  // Its event stays due.
  assert.equal(triggerCursor('o/r', 'week', 'issue.labeled'), null);
  const cfg = configure({ pulls: { enabled: true, trigger: 'pr.opened', flow: 'builtin/implement-review' } });
  ({ starts, said } = held({ ...cfg, providers: { ...cfg.providers, repository: 'none' } }, [pullEvent(9, 1)], 'pulls'));
  assert.equal(starts.length, 0);
  assert.equal(said.length, 1);
});

test('trigger runner pull request: a pull request event\'s run continues its head branch, only for an open one the watcher opened into the default branch; a fork\'s, another author\'s or one into another branch starts nothing', () => {
  const cfg = configure({ reviewing: { enabled: true, trigger: 'pr.ready', flow: 'builtin/implement-review' } });
  const p = poll();
  let { starts, io: given } = io([pullEvent(9, 5)], { head: 'a'.repeat(40) });
  fire(cfg, p, T(0), given);
  fire(cfg, p, T(10), given);
  assert.deepEqual(starts.map((s) => [s.issue, s.branch, s.continues, s.taskKeys]), [[null, 'feat/9-x', true, ['o/r#9']]]);
  const others: [number, Partial<PullRequest>][] = [[15, { isCrossRepository: true }], [16, { author: { login: 'writer' } }], [17, { baseRefName: 'release' }], [18, { headRefName: 'main' }], [19, { labels: [{ name: 'cl:needs-human' }] }]];
  for (const [minutes, pull] of others) {
    ({ starts, io: given } = io([pullEvent(10, minutes)], { pull }));
    fire(cfg, p, T(20), given);
    assert.equal(starts.length, 0, JSON.stringify(pull));
    assert.equal(triggerCursor('o/r', 'reviewing', 'pr.ready'), T(minutes).toISOString());
  }
});

test('trigger runner past pull request: a merged one starts a run on a branch of its own, with its description only from an author with write access, and one a stranger closed starts nothing', () => {
  const cfg = configure({ after: { enabled: true, trigger: 'pr.merged', flow: 'builtin/implement-review' }, gone: { enabled: true, trigger: 'pr.closed', flow: 'builtin/implement-review' } });
  const stranger = { author: { login: 'stranger' }, isCrossRepository: true };
  const p = poll();
  const cases: [Partial<PullRequest>, [string, string][]][] = [
    [{ state: 'MERGED' }, [['cedarloom/after-9', 'A change.\n'], ['cedarloom/gone-9', 'A change.\n']]],
    [{ state: 'MERGED', ...stranger }, [['cedarloom/after-9', ''], ['cedarloom/gone-9', '']]],
    [{ state: 'CLOSED', ...stranger }, []],
    [{ state: 'OPEN' }, []],
  ];
  fire(cfg, p, T(0), io([]).io);
  cases.forEach(([pull, want], i) => {
    const { starts, io: given } = io([pullEvent(9, i + 1)], { pull });
    fire(cfg, p, T(10 + i), given);
    assert.deepEqual(starts.map((s) => [s.branch, s.body]), want, JSON.stringify(pull));
  });
});

test('trigger runner past pull request loop: one that a run of any pr.merged trigger opened, itself or through a run after it, or whose run has no record, starts none of them', () => {
  const merged = { enabled: true, trigger: 'pr.merged', flow: 'builtin/implement-review' };
  const cfg = configure({ one: merged, two: merged, next: { enabled: true, trigger: 'run.ended', flow: 'builtin/implement-review' }, ticket: { enabled: true, trigger: 'issue.opened', flow: 'builtin/implement-review' } });
  const p = poll();
  // The poll at `minute`, where pull request n from a branch was merged.
  const merge = (n: number, minute: number, headRefName: string) => {
    const { starts, io: given } = io([], { pull: { state: 'MERGED', headRefName } });
    const lines = fire(cfg, p, T(minute), { ...given, events: (_capability, _repo, event) => (event === 'pr.merged' ? [pullEvent(n, minute)] : []) });
    return { starts, lines };
  };
  fire(cfg, p, T(0), io([]).io);
  // A person's pull request starts both.
  const first = merge(50, 1, 'feat/50-x');
  assert.deepEqual(first.starts.map((s) => s.branch), ['cedarloom/one-50', 'cedarloom/two-50']);
  // The pull request of a run of `one` starts neither.
  const second = merge(51, 2, 'cedarloom/one-50');
  assert.deepEqual(second.starts, []);
  assert.equal(second.lines.filter((l) => /no run: flow run flow-\S+ opened it, which trigger one started on pr\.merged/.test(l)).length, 2, second.lines.join('\n'));
  // Nor does that of the run that `next` starts after it.
  endRun(first.starts[0]!.runId!, 'done');
  const chained = io([]);
  fire(cfg, p, T(3), chained.io);
  assert.deepEqual(chained.starts.map((s) => s.trigger!.name), ['next']);
  const third = merge(52, 4, chained.starts[0]!.branch);
  assert.deepEqual(third.starts, []);
  // Without a record the branch decides; a run that another event started has one, so its pull request starts both.
  const gone = merge(53, 5, 'cedarloom/deleted-7');
  assert.deepEqual(gone.starts, []);
  const issue = io([]);
  fire(cfg, p, T(6), { ...issue.io, events: (_capability, _repo, event) => (event === 'issue.opened' ? [issueEvent(7, 6)] : []) });
  assert.deepEqual(issue.starts.map((s) => s.branch), ['cedarloom/ticket-7']);
  const last = merge(54, 7, 'cedarloom/ticket-7');
  assert.deepEqual(last.starts.map((s) => s.branch), ['cedarloom/one-54', 'cedarloom/two-54']);
});

test('trigger runner same second: an event held after another of the same second started fires once the hold lifts', () => {
  const cfg = configure({ tied: { enabled: true, trigger: 'issue.opened', flow: 'builtin/implement-review' } });
  const p = poll();
  fire(cfg, p, T(0), io([]).io);
  // #12's body is a bot's while the App bot login is unread: it waits, though #11 of its second started.
  const events = [issueEvent(11, 5), issueEvent(12, 5)];
  const unread = io(events, { issue: { author: 'helper[bot]', association: 'NONE' }, strict: true });
  const read = io(events, { strict: true });
  fire(cfg, { ...p, appBot: undefined }, T(10), { ...unread.io, issue: (repo: string, n: number) => (n === 11 ? read.io.issue(repo, n) : unread.io.issue(repo, n)) });
  assert.deepEqual(unread.starts.map((s) => s.issue), [11]);
  fire(cfg, p, T(20), read.io);
  assert.deepEqual(read.starts.map((s) => s.issue), [12]);
});

test('trigger runner failed start: a start the flow refuses passes its event, another failure retries it next poll, and neither holds back a later event', async () => {
  const { FlowValidationError } = await import('@cedarloom/config/flow');
  const cfg = configure({ flaky: { enabled: true, trigger: 'issue.opened', flow: 'builtin/implement-review' } });
  const p = poll();
  fire(cfg, p, T(0), io([]).io);
  const refused = io([issueEvent(13, 5), issueEvent(14, 6)], { start: (s) => { if (s.issue === 13) throw new FlowValidationError('its branch shares no commit with main'); } });
  fire(cfg, p, T(10), refused.io);
  assert.deepEqual(refused.starts.map((s) => s.issue), [14]);
  let fail = true;
  const flaky = io([issueEvent(15, 7), issueEvent(16, 8)], { start: (s) => { if (s.issue === 15 && fail) throw new Error('fetch failed'); } });
  const lines = fire(cfg, p, T(20), flaky.io);
  assert.deepEqual(flaky.starts.map((s) => s.issue), []);
  assert.ok(lines.some((l) => /trigger flaky: not fired: fetch failed/.test(l)), lines.join('\n'));
  fail = false;
  fire(cfg, p, T(30), flaky.io);
  assert.deepEqual(flaky.starts.map((s) => s.issue), [15, 16]);
  // An event that started, read again from the cursor's second once its run ended, holds back no retry of a later failed start.
  const stalled = configure({ stalled: { enabled: true, trigger: 'issue.opened', flow: 'builtin/implement-review' } });
  fire(stalled, p, T(0), io([]).io);
  fail = true;
  const again = io([issueEvent(17, 9), issueEvent(18, 11)], { strict: true, start: (s) => { if (s.issue === 18 && fail) throw new Error('fetch failed'); } });
  fire(stalled, p, T(40), again.io);
  endRun(again.starts[0]!.runId!, 'done');
  fail = false;
  fire(stalled, p, T(41), again.io);
  assert.deepEqual(again.starts.map((s) => s.issue), [17, 18]);
  // An event whose start failed, then closed before the next poll, is given up and holds back no later event.
  const closing = configure({ closing: { enabled: true, trigger: 'issue.opened', flow: 'builtin/implement-review' } });
  fire(closing, p, T(0), io([]).io);
  const failing = io([issueEvent(19, 12)], { start: () => { throw new Error('fetch failed'); } });
  fire(closing, p, T(42), failing.io);
  const after = io([issueEvent(19, 12), issueEvent(20, 13)], { issue: { state: 'CLOSED' } });
  fire(closing, p, T(43), { ...after.io, issue: (repo: string, n: number) => (n === 19 ? after.io.issue(repo, n) : io([]).io.issue(repo, n)) });
  assert.deepEqual(after.starts.map((s) => s.issue), [20]);
});

test('trigger runner skips: an issue with cl:session or cl:needs-human, or one an untrusted author wrote, starts nothing, and the cursor moves past it', () => {
  const cfg = configure({ skipping: { enabled: true, trigger: 'issue.opened', flow: 'builtin/implement-review' } });
  const p = poll();
  fire(cfg, p, T(0), io([]).io);
  const others: [number, Partial<Item>][] = [[5, { labels: [{ name: 'cl:session' }] }], [6, { labels: [{ name: 'cl:needs-human' }] }], [7, { author: 'stranger', association: 'NONE' }], [7, { editors: [{ author: 'stranger', association: 'NONE' }] }]];
  for (const [minutes, issue] of others) {
    const { starts, io: given } = io([issueEvent(20 + minutes, minutes)], { issue });
    fire(cfg, p, T(10), given);
    assert.equal(starts.length, 0, JSON.stringify(issue));
    assert.equal(triggerCursor('o/r', 'skipping', 'issue.opened'), T(minutes).toISOString());
  }
});

test('trigger runner on Forgejo and Gitea: a ticket labelled, and one refined or corrected, since its creation builds, and one of an outside tracker does not', () => {
  // Forgejo gives no content_version, and a label alone moves updated_at; Gitea counts the edits of the body.
  const ticket = (edits: object) => ({ user: { login: 'writer' }, title: 'Fix', body: 'Fix the thing.', state: 'open', labels: [{ id: 1, name: 'cl:p1' }], html_url: 'https://code.example.org/o/r/issues/1', created_at: '2026-06-05T08:30:15Z', updated_at: '2026-06-06T08:30:15Z', ...edits });
  const labelled = { enabled: true, trigger: 'issue.labeled', filter: { labels: ['cl:p1'] }, flow: 'builtin/implement-review' };
  for (const [n, issues, repository, edits, started] of [
    [941, 'forgejo', 'forgejo', {}, [941]], [942, 'gitea', 'gitea', { content_version: 1 }, [942]],
    [943, 'forgejo', 'github', {}, []], [944, 'gitea', 'github', { content_version: 1 }, []],
  ] as const) {
    const tracker = (issues === 'gitea' ? giteaIssues : forgejoIssues)((args) => JSON.stringify({ status: 200, headers: {}, body: JSON.stringify(args[1]!.includes('/timeline') ? [] : { number: n, ...ticket(edits) }) }));
    const cfg = configure({ [`forge-${n}`]: labelled }, { trustedAuthors: ['writer'], providers: { issues, repository } });
    const p = poll();
    fire(cfg, p, T(0), io([]).io);
    const { starts, io: given } = io([issueEvent(n, 6)]);
    fire(cfg, p, T(10), { ...given, issue: (repo, number) => tracker.read(repo, number) });
    assert.deepEqual(starts.map((s) => s.issue), started, `${issues} issues, ${repository} repository`);
    for (const s of starts) endRun(s.runId!, 'done');
  }
});

test('trigger runner gone issue: an event of a deleted issue is passed over and a later one starts its run, while a failed read waits for the next poll', () => {
  const cfg = configure({ vanished: { enabled: true, trigger: 'issue.opened', flow: 'builtin/implement-review' } });
  const p = poll();
  fire(cfg, p, T(0), io([]).io);
  const { starts, io: given } = io([issueEvent(31, 5), issueEvent(32, 6)]);
  const read = (stderr: string): TriggerIo => ({ ...given, issue: (repo, n) => { if (n === 31) throw Object.assign(new Error('Command failed: gh api'), { stderr }); return given.issue(repo, n); } });
  fire(cfg, p, T(10), read('gh: Bad gateway (HTTP 502)'));
  assert.deepEqual([starts.length, triggerCursor('o/r', 'vanished', 'issue.opened')], [0, '2026-12-01T10:00:00.000Z']);
  fire(cfg, p, T(11), read('gh: This issue was deleted (HTTP 410)'));
  assert.deepEqual([starts.map((s) => s.issue), triggerCursor('o/r', 'vanished', 'issue.opened')], [[32], '2026-12-01T10:06:00.000Z']);
});

// A flow run of o/r of template on issue (null for none) that ended with outcome, depth deep in its chain.
const endedRun = (runId: string, template: string, outcome: string, issue: number | null = null, depth = 0) => {
  appendEvent(runId, { event: 'run.started', repo: 'o/r', template, risk: 'medium', issue, pr: null, branch: `b/${runId}`, taskKeys: issue === null ? [] : [`o/r#${String(issue)}`], ...(depth ? { parentRunId: 'flow-1-root0000', chainDepth: depth } : {}) });
  appendEvent(runId, { event: 'run.ended', outcome });
};
const chained = { enabled: true, trigger: 'run.ended', filter: { templates: ['builtin/shape'], outcomes: ['done'] }, flow: 'builtin/implement-review' };

test('flow chain starts: a run of a template and outcome the trigger names that ends starts its flow after it, on its issue, with parentRunId and the next chainDepth', () => {
  const cfg = configure({ chained });
  const p = poll();
  fire(cfg, p, T(0), io([]).io);
  endedRun('flow-2-shape001', 'builtin/shape', 'done', 21, 1);
  endedRun('flow-3-other001', 'builtin/implement-review', 'done', 22);
  endedRun('flow-4-shape002', 'builtin/shape', 'failed', 23);
  const { starts, io: given } = io([]);
  fire(cfg, p, T(40), given);
  assert.deepEqual(starts.map((s) => [s.issue, s.branch, s.template, s.chain, s.trigger!.dedupKey]), [[21, 'cedarloom/chained-21', 'builtin/implement-review', { parentRunId: 'flow-2-shape001', depth: 2 }, 'flow-2-shape001:chained']]);
  const run = reduceRun(starts[0]!.runId!, readJournal(starts[0]!.runId!).events);
  assert.deepEqual([run.parentRunId, run.chainDepth], ['flow-2-shape001', 2]);
});

test('flow chain depth limit: a run 3 deep in its chain starts no chained run, and the refusal is logged', () => {
  const cfg = configure({ deep: { ...chained } });
  const p = poll();
  fire(cfg, p, T(0), io([]).io);
  endedRun('flow-5-shape003', 'builtin/shape', 'done', null, 3);
  const { starts, io: given } = io([]);
  const lines = fire(cfg, p, T(40), given);
  assert.equal(starts.length, 0);
  assert.ok(lines.some((l) => /trigger deep flow-5-shape003: no run: flow run flow-5-shape003 is 3 deep in its chain, and a chain goes 3 deep at most/.test(l)), lines.join('\n'));
});

test('flow chain dedup: a run.ended read again starts no second chained run', () => {
  const cfg = configure({ once: { ...chained } });
  const p = poll();
  fire(cfg, p, T(0), io([]).io);
  endedRun('flow-6-shape004', 'builtin/shape', 'done');
  const { starts, io: given } = io([]);
  fire(cfg, p, T(40), given);
  fire(cfg, p, T(41), given);
  assert.deepEqual(starts.map((s) => [s.issue, s.branch, s.chain]), [[null, 'cedarloom/once-flow-6-shape004', { parentRunId: 'flow-6-shape004', depth: 1 }]]);
});

test('flow chain stopped: a stopped run starts no chained run, a merged run on its closed issue does, and a failed one on its closed issue does not', () => {
  const cfg = configure({ stops: { enabled: true, trigger: 'run.ended', filter: { templates: ['t/stop'] }, flow: 'builtin/implement-review' } });
  const p = poll();
  fire(cfg, p, T(0), io([]).io);
  endedRun('flow-7-stop0001', 't/stop', 'stopped');
  endedRun('flow-8-stop0002', 't/stop', 'merged', 25);
  endedRun('flow-9-stop0003', 't/stop', 'failed', 26);
  const { starts, io: given } = io([], { issue: { state: 'CLOSED' } });
  fire(cfg, p, T(40), given);
  assert.deepEqual(starts.map((s) => [s.issue, s.chain]), [[25, { parentRunId: 'flow-8-stop0002', depth: 1 }]]);
});

test('schedule trigger fires: a due schedule starts one flow run of no issue, none again before its next due time or while its run is open, and only the latest of the times it missed', () => {
  const cfg = configure({ hourly: { enabled: true, trigger: 'schedule', at: 'every 1h', timezone: 'UTC', flow: 'builtin/implement-review' } });
  const p = poll();
  const { starts, io: given } = io([]);
  fire(cfg, p, new Date('2026-12-20T10:10:00Z'), given);
  fire(cfg, p, new Date('2026-12-20T11:05:00Z'), given);
  fire(cfg, p, new Date('2026-12-20T11:50:00Z'), given);
  // While its run is open it starts none; once it ended, the latest time due.
  fire(cfg, p, new Date('2026-12-20T13:30:00Z'), given);
  assert.equal(starts.length, 1);
  endRun(starts[0]!.runId!, 'done');
  fire(cfg, p, new Date('2026-12-20T14:30:00Z'), given);
  assert.deepEqual(starts.map((s) => [s.issue, s.taskKeys, s.branch === `cedarloom/${s.runId}`, s.trigger!.dedupKey, s.body]), [
    [null, [], true, 'schedule:2026-12-20T11:00:00.000Z', 'Flow trigger hourly fired on schedule: every 1h came due at 2026-12-20T11:00:00.000Z\n'],
    [null, [], true, 'schedule:2026-12-20T14:00:00.000Z', 'Flow trigger hourly fired on schedule: every 1h came due at 2026-12-20T14:00:00.000Z\n'],
  ]);
  assert.equal(triggerCursor('o/r', 'hourly', 'schedule'), '2026-12-20T14:00:00.000Z');
});

test('subjectless trigger fires: a release.published event starts one flow run of no issue whose body holds the release link, a replay none', () => {
  const cfg = configure({ released: { enabled: true, trigger: 'release.published', flow: 'builtin/implement-review' } });
  const p = poll();
  const release: EventMatch = { key: 'o/r@v1.0.0', at: T(5).toISOString(), subject: { kind: 'release', number: null, title: 'v1.0.0', url: 'https://github.com/o/r/releases/tag/v1.0.0' } };
  const { starts, io: given } = io([release]);
  fire(cfg, p, T(0), given);
  fire(cfg, p, T(10), given);
  fire(cfg, p, T(20), given);
  assert.deepEqual(starts.map((s) => [s.issue, s.taskKeys, s.branch === `cedarloom/${s.runId}`, s.trigger!.dedupKey, s.body]), [
    [null, [], true, 'o/r@v1.0.0', 'Flow trigger released fired on release.published: https://github.com/o/r/releases/tag/v1.0.0\n'],
  ]);
});

test('triage trigger fires: a new ticket, also an outsider\'s, starts one run of no ticket, and an open one takes the next ticket', () => {
  const cfg = configure({ 'triage-opened': { enabled: true } });
  const p = poll();
  const { starts, io: given } = io([issueEvent(41, 5), issueEvent(42, 6)], { issue: { author: 'stranger', association: 'NONE' } });
  fire(cfg, p, T(0), given);
  fire(cfg, p, T(10), given);
  assert.deepEqual(starts.map((s) => [s.issue, s.template, s.taskKeys, s.trigger!.name]), [[null, 'builtin/triage', [], 'triage-opened']]);
  assert.equal(triggerCursor('o/r', 'triage-opened', 'issue.opened'), T(6).toISOString());
  endRun(starts[0]!.runId!, 'done');
  const next = io([issueEvent(43, 15)]);
  fire(cfg, p, T(20), next.io);
  assert.deepEqual(next.starts.map((s) => s.issue), [null]);
});

test('triage trigger with a flow a layer set: it starts that flow on the new ticket, and nothing on an outsider\'s', () => {
  const cfg = configure({ 'triage-opened': { enabled: true, flow: 'builtin/implement-review' } });
  const p = poll();
  const outside = io([issueEvent(51, 5)], { issue: { author: 'stranger', association: 'NONE' } });
  fire(cfg, p, T(0), outside.io);
  fire(cfg, p, T(10), outside.io);
  assert.deepEqual(outside.starts, []);
  const own = io([issueEvent(52, 15)]);
  fire(cfg, p, T(20), own.io);
  assert.deepEqual(own.starts.map((s) => [s.issue, s.template]), [[52, 'builtin/implement-review']]);
});

test('schedule trigger failed start: a due time whose start failed is given up once a later one comes due, which starts its run', () => {
  const cfg = configure({ 'flaky-due': { enabled: true, trigger: 'schedule', at: 'every 1h', timezone: 'UTC', flow: 'builtin/implement-review' } });
  const p = poll();
  let fail = true;
  const { starts, io: given } = io([], { start: () => { if (fail) throw new Error('fetch failed'); } });
  fire(cfg, p, new Date('2026-12-20T10:10:00Z'), given);
  fire(cfg, p, new Date('2026-12-20T11:05:00Z'), given);
  fail = false;
  const lines = fire(cfg, p, new Date('2026-12-20T12:05:00Z'), given);
  assert.deepEqual(starts.map((s) => s.trigger!.dedupKey), ['schedule:2026-12-20T12:00:00.000Z']);
  assert.ok(lines.some((l) => /trigger flaky-due schedule:2026-12-20T11:00:00\.000Z: no run: its start failed, and its event is past/.test(l)), lines.join('\n'));
  assert.equal(triggerCursor('o/r', 'flaky-due', 'schedule'), '2026-12-20T12:00:00.000Z');
});

test('merges trigger fires: a merges trigger with count 3 fires once after the third merge to the default branch since the watcher last fired it, bots\' merges left out', () => {
  const cfg = configure({ merged: { enabled: true, trigger: 'merges', count: 3, flow: 'builtin/implement-review' } });
  const p = poll();
  const commit = (oid: string, bot = false) => ({ oid, bot });
  let commits = [commit('0000000000000000000000000000000000000000')];
  const { starts, io: given } = io([], { history: () => ({ oid: commits[0]!.oid, history: commits }) });
  // Seen the first time, it counts from the head.
  fire(cfg, p, T(0), given);
  assert.equal(triggerCursor('o/r', 'merged', 'merges'), '0000000000000000000000000000000000000000');
  commits = [commit('2222222222222222222222222222222222222222'), commit('1111111111111111111111111111111111111111'), ...commits];
  fire(cfg, p, T(1), given);
  commits = [commit('3333333333333333333333333333333333333333', true), ...commits];
  fire(cfg, p, T(2), given);
  assert.equal(starts.length, 0);
  commits = [commit('4444444444444444444444444444444444444444'), ...commits];
  fire(cfg, p, T(3), given);
  fire(cfg, p, T(4), given);
  assert.deepEqual(starts.map((s) => [s.issue, s.trigger!.dedupKey, s.body]), [[null, `merges:${'4'.repeat(40)}`, `Flow trigger merged fired on merges: 3 merges came to the default branch, up to ${'4'.repeat(40)}\n`]]);
  assert.equal(triggerCursor('o/r', 'merged', 'merges'), '4444444444444444444444444444444444444444');
});

test('merges trigger cursor: a trigger whose event changes counts its old event\'s cursor as none, so it neither fires at once nor stops', () => {
  const p = poll();
  const commits = Array.from({ length: 20 }, (_, i) => ({ oid: String(i % 10).repeat(40).slice(0, 39) + 'a', bot: false }));
  const { starts, io: given } = io([], { history: () => ({ oid: commits[0]!.oid, history: commits }) });
  // A schedule's time cursor, then the trigger becomes a merges trigger: it counts from the head, starting nothing.
  fire(configure({ moved: { enabled: true, trigger: 'schedule', at: 'every 1h', timezone: 'UTC', flow: 'builtin/implement-review' } }), p, new Date('2026-12-20T10:10:00Z'), given);
  fire(configure({ moved: { enabled: true, trigger: 'merges', count: 3, flow: 'builtin/implement-review' } }), p, new Date('2026-12-20T10:20:00Z'), given);
  assert.equal(starts.length, 0);
  assert.equal(triggerCursor('o/r', 'moved', 'merges'), commits[0]!.oid);
  // Back to a schedule: the head cursor counts as none, and the next due time fires.
  const back = configure({ moved: { enabled: true, trigger: 'schedule', at: 'every 1h', timezone: 'UTC', flow: 'builtin/implement-review' } });
  fire(back, p, new Date('2026-12-20T10:30:00Z'), given);
  fire(back, p, new Date('2026-12-20T11:05:00Z'), given);
  assert.deepEqual(starts.map((s) => s.trigger!.dedupKey), ['schedule:2026-12-20T11:00:00.000Z']);
});

test('merges trigger past: a cursor past the newest 100 commits, bots\' among them, fires a count of 100', () => {
  const cfg = configure({ far: { enabled: true, trigger: 'merges', count: 100, flow: 'builtin/implement-review' } });
  const p = poll();
  const oid = (n: number) => n.toString(16).padStart(40, '0');
  let commits = [{ oid: oid(1), bot: false }];
  const { starts, io: given } = io([], { history: () => ({ oid: commits[0]!.oid, history: commits }) });
  fire(cfg, p, T(0), given);
  commits = Array.from({ length: 100 }, (_, i) => ({ oid: oid(1000 - i), bot: i % 10 === 0 }));
  fire(cfg, p, T(1), given);
  assert.deepEqual(starts.map((s) => s.trigger!.dedupKey), [`merges:${oid(1000)}`]);
});

test('trigger switch of time events: a trigger moved from one time-cursor event to another fires on no earlier event of the new one', () => {
  const p = poll();
  const { starts, io: given } = io([issueEvent(31, 5)]);
  fire(configure({ switched: { enabled: true, trigger: 'release.published', flow: 'builtin/implement-review' } }), p, T(0), io([]).io);
  fire(configure({ switched: { enabled: true, trigger: 'issue.opened', flow: 'builtin/implement-review' } }), p, T(10), given);
  assert.equal(starts.length, 0);
  assert.equal(triggerCursor('o/r', 'switched', 'issue.opened'), T(10).toISOString());
});

test('trigger models: a default run trigger switched on fires on its schedule, its models the build models of its run', () => {
  const models = [{ agent: 'claude', model: 'opus', effort: 'high' }];
  const cfg = configure({ maintain: { enabled: true, at: 'every 1h', timezone: 'UTC', models } });
  const p = poll();
  const { starts, io: given } = io([]);
  fire(cfg, p, new Date('2026-12-20T10:10:00Z'), given);
  fire(cfg, p, new Date('2026-12-20T11:05:00Z'), given);
  assert.deepEqual(starts.map((s) => [s.template, s.models]), [['builtin/maintain', { build: { candidates: models, from: 'trigger', by: 'maintain', asked: [] } }]]);
  endRun(starts[0]!.runId!, 'done');
});

test('trigger models floor: a trigger whose models run below the build floor starts no run of critical work, and its event passes', () => {
  const cfg = configure({ floored: { enabled: true, trigger: 'issue.opened', flow: 'builtin/implement-review', models: [{ agent: 'claude', model: 'haiku', effort: 'high' }] } });
  const p = poll();
  const { starts, io: given } = io([issueEvent(41, 5)], { issue: { labels: [{ name: 'cl:risk:critical' }] } });
  fire(cfg, p, T(0), given);
  const lines = fire(cfg, p, T(10), given);
  assert.equal(starts.length, 0);
  assert.ok(lines.some((l) => l.includes('o/r#41 trigger floored: no run: the trigger\'s models run below the floor')), lines.join('\n'));
  assert.equal(triggerCursor('o/r', 'floored', 'issue.opened'), T(5).toISOString());
});

test('default run triggers skip without change: a due maintain time with no merge since the pair\'s last start starts nothing, a merge starts it, and a run of its -merges twin counts as its last', () => {
  const p = poll();
  let head = { oid: 'a', history: [{ oid: 'a', bot: false }] };
  const { starts, io: given } = io([], { history: () => head });
  const ended = () => endRun(starts.at(-1)!.runId!, 'done');
  const cfg = configure({ maintain: { enabled: true, at: 'every 1h', timezone: 'UTC' }, 'maintain-merges': { enabled: true, count: 1 } });
  // Seen the first time, or due at once after the time an earlier test left: one run either way.
  fire(cfg, p, new Date('2026-12-21T10:10:00Z'), given);
  const lines = fire(cfg, p, new Date('2026-12-21T11:05:00Z'), given);
  assert.deepEqual(starts.map((s) => s.trigger!.name), ['maintain']);
  ended();
  // No merge since: the next due time passes.
  lines.push(...fire(cfg, p, new Date('2026-12-21T12:05:00Z'), given));
  assert.equal(starts.length, 1);
  assert.ok(lines.some((l) => l.includes('o/r trigger maintain: no run: nothing changed since its last run')), lines.join('\n'));
  // A merge: the twin fires on it, and the next due time finds no merge since the twin's run.
  head = { oid: 'b', history: [{ oid: 'b', bot: false }, { oid: 'a', bot: false }] };
  fire(cfg, p, new Date('2026-12-21T12:10:00Z'), given);
  assert.deepEqual(starts.map((s) => s.trigger!.name), ['maintain', 'maintain-merges']);
  ended();
  fire(cfg, p, new Date('2026-12-21T13:05:00Z'), given);
  assert.equal(starts.length, 2);
  // Another merge: the due time starts its run, and the twin then counts from it.
  head = { oid: 'c', history: [{ oid: 'c', bot: false }, { oid: 'b', bot: false }, { oid: 'a', bot: false }] };
  fire(cfg, p, new Date('2026-12-21T14:05:00Z'), given);
  assert.deepEqual(starts.map((s) => s.trigger!.name), ['maintain', 'maintain-merges', 'maintain']);
  ended();
  fire(cfg, p, new Date('2026-12-21T14:10:00Z'), given);
  assert.equal(starts.length, 3);
});

test('default run triggers skip without change: backlog with no merge starts on an issue change and passes its time without one', () => {
  const p = poll();
  let change = true;
  const { starts, io: given } = io([], { history: () => ({ oid: 'a', history: [{ oid: 'a', bot: false }] }), changed: () => change });
  const cfg = configure({ backlog: { enabled: true, at: 'every 1h', timezone: 'UTC' } });
  fire(cfg, p, new Date('2026-12-22T10:10:00Z'), given);
  fire(cfg, p, new Date('2026-12-22T11:05:00Z'), given);
  endRun(starts[0]!.runId!, 'done');
  fire(cfg, p, new Date('2026-12-22T12:05:00Z'), given);
  assert.equal(starts.length, 2);
  endRun(starts[1]!.runId!, 'done');
  change = false;
  fire(cfg, p, new Date('2026-12-22T13:05:00Z'), given);
  assert.equal(starts.length, 2);
});

test('background trigger holds: a schedule trigger starts nothing while a ready issue of its repository waits, another schedule or merges trigger\'s run there is open, or its usage room is 30% or less', () => {
  const daily = { enabled: true, trigger: 'schedule', at: 'every 1h', timezone: 'UTC', flow: 'builtin/implement-review' };
  const cfg = configure({ first: daily, second: daily });
  const p = poll();
  const fires = (now: string, given: TriggerIo) => fire(cfg, p, new Date(now), given);
  const quiet = io([]);
  fires('2026-12-20T10:10:00Z', quiet.io);
  p.readyWaits.set('o/r', true);
  fires('2026-12-20T11:05:00Z', quiet.io);
  assert.equal(quiet.starts.length, 0);
  p.readyWaits.clear();
  const low = io([], { room: { fits: true, line: '', room: 30 } });
  fires('2026-12-20T11:06:00Z', low.io);
  assert.equal(low.starts.length, 0);
  // With room, one of the two starts; the other waits for its run's end.
  fires('2026-12-20T11:07:00Z', quiet.io);
  assert.deepEqual(quiet.starts.map((s) => s.trigger!.name), ['first']);
  fires('2026-12-20T11:08:00Z', quiet.io);
  assert.equal(quiet.starts.length, 1);
  endRun(quiet.starts[0]!.runId!, 'done');
  fires('2026-12-20T11:09:00Z', quiet.io);
  assert.deepEqual(quiet.starts.map((s) => s.trigger!.name), ['first', 'second']);
});

test('weekly analysis trigger: off it starts nothing; on for one repository it starts one run there at its time, none in another repository, and none again after a restart', () => {
  const analyze = { enabled: true, at: 'Sat 04:00', timezone: 'UTC' };
  const onFor = (repo: string) => { configure({}, { repos: { 'o/r': { workMode: 'active' }, [repo]: { workMode: 'active', flow: { triggers: { analyze } } } } }); return resolveConfig({ project: null, repo: 'o/r' }); };
  const run = io([]);
  // 19 and 26 December 2026 are Saturdays. Each poll has a new memory, as after a restart.
  const week = (cfg: Config, friday: string, saturday: string) => { for (const at of [`${friday}T12:00:00Z`, `${saturday}T03:59:00Z`, `${saturday}T04:01:00Z`, `${saturday}T04:06:00Z`]) fire(cfg, poll(), new Date(at), run.io); };
  week(configure({}), '2026-12-18', '2026-12-19');
  week(onFor('o/other'), '2026-12-18', '2026-12-19');
  assert.equal(run.starts.length, 0);
  week(onFor('o/r'), '2026-12-25', '2026-12-26');
  assert.deepEqual(run.starts.map((s) => [s.repo, s.template, s.issue, s.trigger!.name, s.trigger!.dedupKey]), [['o/r', 'builtin/analyze', null, 'analyze', 'schedule:2026-12-26T04:00:00.000Z']]);
  // Also once its run ended.
  endRun(run.starts[0]!.runId!, 'done');
  fire(onFor('o/r'), poll(), new Date('2026-12-26T05:00:00Z'), run.io);
  assert.equal(run.starts.length, 1);
});

test('background room by risk: a schedule trigger without models checks room on its risk class\'s build candidates', () => {
  const cfg = configure({ nightly: { enabled: true, trigger: 'schedule', at: 'every 1h', timezone: 'UTC', flow: 'builtin/maintain' } }, { models: { build: { low: [{ agent: 'claude', model: 'haiku', effort: 'medium' }], medium: [{ agent: 'claude', model: 'haiku', effort: 'medium' }], high: [{ agent: 'claude', model: 'sonnet', effort: 'medium' }], critical: [{ agent: 'claude', model: 'opus', effort: 'high' }] } } });
  const asked: string[][] = [];
  const run = io([]);
  run.io.room = (_p, { build }) => { asked.push(build.candidates.map((c: { model: string }) => c.model)); return { fits: true, line: '', room: 80 }; };
  const p = poll();
  fire(cfg, p, new Date('2026-12-20T10:10:00Z'), run.io);
  fire(cfg, p, new Date('2026-12-20T11:05:00Z'), run.io);
  assert.deepEqual([asked, run.starts.map((s) => s.risk)], [[['sonnet']], ['high']]);
});

test('trigger precheck: exit 1 starts no session and logs skip, and the skipped event stays skipped; exit 0 and exit 2 start the run', () => {
  const cfg = configure({ checked: { enabled: true, trigger: 'issue.opened', flow: 'builtin/implement-review', precheck: ['check-it', '--fast'] } });
  const p = poll();
  const statuses = [1, 0, 2, 0];
  const ran: string[][] = [];
  const { starts, io: given } = io([issueEvent(41, 5), issueEvent(42, 6), issueEvent(43, 7)], { precheck: (run) => { ran.push(run); return { status: statuses.shift()!, error: null }; } });
  fire(cfg, p, T(0), io([]).io);
  const lines = fire(cfg, p, T(10), given);
  assert.deepEqual(starts.map((s) => s.issue), [42, 43]);
  assert.deepEqual(ran[0], ['check-it', '--fast']);
  for (const said of ['precheck skip', 'precheck run', 'precheck error: exit 2, so it runs']) assert.ok(lines.some((l) => l.includes(said)), `${said}: ${lines.join('\n')}`);
  // Read again, the skipped event passes: a later precheck that would start it is never asked.
  fire(cfg, p, T(20), given);
  assert.deepEqual(starts.map((s) => s.issue), [42, 43]);
});

test('trigger backoff: two failed runs in a row double the due times skipped, capped at every 8th, and a completed run resets it', () => {
  const cfg = configure({ backing: { enabled: true, trigger: 'schedule', at: 'every 1h', timezone: 'UTC', flow: 'builtin/implement-review' } });
  const p = poll();
  const { starts, io: given } = io([]);
  fire(cfg, p, new Date('2026-12-21T00:10:00.000Z'), given);
  const hours: number[] = [];
  for (let h = 1; h <= 17; h++) {
    const before = starts.length;
    fire(cfg, p, new Date(`2026-12-21T${String(h).padStart(2, '0')}:05:00.000Z`), given);
    if (starts.length === before) continue;
    hours.push(h);
    endRun(starts.at(-1)!.runId!, h === 16 ? 'done' : 'failed');
  }
  // Two failures: every 2nd due time; three: every 4th; four or more: every 8th; then a done run starts the next due time.
  assert.deepEqual(hours, [1, 2, 4, 8, 16, 17]);
});

test('precheck runs: its exit status in the clone, and no process it started outlives it', async () => {
  const { runPrecheck } = await import('../src/trigger-runner.mts');
  const dir = mkdtempSync(join(tmpdir(), 'precheck-'));
  assert.deepEqual(runPrecheck(['sh', '-c', 'test -f marker'], dir), { status: 1, error: null });
  writeFileSync(join(dir, 'marker'), '');
  assert.deepEqual(runPrecheck(['sh', '-c', 'test -f marker'], dir), { status: 0, error: null });
  assert.equal(runPrecheck(['no-such-precheck-program'], dir).status, null);
  // A background process it left is killed with its group.
  runPrecheck(['sh', '-c', 'sleep 60 & echo $! > pid; exit 2'], dir);
  const pid = Number(readFileSync(join(dir, 'pid'), 'utf8'));
  assert.ok(await gone(pid), `the background process ${pid} still runs`);
});

// An issue event of the outside tracker home, whose number is n there.
const trackerEvent = (home: string, n: number, minutes: number): EventMatch => ({ key: `${home}#${n}@${minutes}`, at: T(minutes).toISOString(), subject: { kind: 'issue', number: n, title: null, url: `https://tracker.example/${home}/${n}` } });

test('trigger runner outside tracker: its issue event starts one flow run in the mapped repository, a replay none, and its cursor moves apart from the repository\'s', () => {
  const user = { trustedAuthors: ['writer'] };
  const trigger = (name: string) => ({ [name]: { enabled: true, trigger: 'issue.opened', flow: 'builtin/implement-review' } });
  // A tracker named by a path and one named by a key, each mapped to o/r in turn, with its own trigger.
  const cases = [
    ['tracked', 'o/tracker', { issues: 'github', repo: 'o/r' }, 172, [undefined, 'cedarloom/tracked/o-tracker-172', ['o/tracker#172']]],
    ['keyed', 'PROJ', { issues: 'jira', repo: 'o/r' }, 183, [true, 'cedarloom/keyed/proj-183', ['proj#183']]],
  ] as const;
  const p = poll();
  for (const [name, home, entry, n, [key, branch, taskKeys]] of cases) {
    const events = (at: string) => (at === 'o/r' ? [issueEvent(n - 60, 3)] : [trackerEvent(home, n, 5)]);
    const { starts, io: given } = io(events, { trackers: [[home, entry]], issue: { editors: [] } });
    const own = configure(trigger(name), user);
    fire(own, p, T(0), given);
    assert.equal(starts.length, 0);
    fire(own, p, T(10), given);
    assert.deepEqual(starts.map((s) => [s.repo, s.issue, s.tracker, s.key, s.branch, s.taskKeys, s.trigger!.dedupKey]), [
      ['o/r', n - 60, undefined, undefined, `cedarloom/${name}-${n - 60}`, [`o/r#${n - 60}`], `o/r#${n - 60}@3`],
      ['o/r', n, home, key, branch, taskKeys, `${home}#${n}@5`],
    ]);
    assert.deepEqual([triggerCursor('o/r', name, 'issue.opened'), triggerCursor(home, name, 'issue.opened')], [T(3).toISOString(), T(5).toISOString()]);
    fire(own, p, T(20), given);
    assert.equal(starts.length, 2);
  }
  // A tracker's text counts by trustedAuthors alone: write access to the repository, an author outside the list or an editor outside it starts nothing, and its cursor passes the event.
  const others: [number, { trustedAuthors: string[] }, Partial<Item>][] = [[11, { trustedAuthors: [] }, {}], [12, { trustedAuthors: ['writer'] }, { author: 'stranger' }], [13, { trustedAuthors: ['writer'] }, { editors: [{ author: 'stranger', association: 'NONE' }] }], [14, { trustedAuthors: ['writer'] }, { labels: [{ name: 'cl:session' }] }]];
  for (const [minutes, user, issue] of others) {
    const given = io((home) => (home === 'o/tracker' ? [trackerEvent('o/tracker', 20 + minutes, minutes)] : []), { trackers: [[cases[0][1], cases[0][2]]], issue: { editors: [], ...issue } });
    fire(configure({ tracked: { enabled: true, trigger: 'issue.opened', flow: 'builtin/implement-review' } }, user), p, T(30), given.io);
    assert.equal(given.starts.length, 0, JSON.stringify([user, issue]));
    assert.equal(triggerCursor('o/tracker', 'tracked', 'issue.opened'), T(minutes).toISOString());
  }
});

test('trigger runner outside tracker holds: a trigger whose event the mapped tracker\'s provider does not report starts no run there, and the reason is logged once', () => {
  // The repository's own issue provider reports a status change; the tracker's, Gitea's, does not.
  const cfg = configure({ assigned: { enabled: true, trigger: 'issue.status-changed', flow: 'builtin/implement-review' } }, { trustedAuthors: ['writer'], providers: { issues: 'gitlab' } });
  const p = poll();
  const { starts, io: given } = io((home) => (home === 'o/r' ? [issueEvent(74, 5)] : [trackerEvent('o/tracker', 75, 5)]), { trackers: [['o/tracker', { issues: 'gitea', repo: 'o/r' }]], issue: { editors: [] } });
  const said = [...fire(cfg, p, T(0), given), ...fire(cfg, p, T(10), given), ...fire(cfg, p, T(20), given)].filter((l) => l.includes('o/tracker trigger assigned'));
  assert.deepEqual(starts.map((s) => [s.issue, s.tracker]), [[74, undefined]]);
  assert.equal(said.length, 1);
  assert.equal(triggerCursor('o/tracker', 'assigned', 'issue.status-changed'), null);
});

test('trigger runner ready waits: a schedule trigger is held by a waiting ready issue only once it is due', () => {
  const cfg = configure({ due: { enabled: true, trigger: 'schedule', at: 'daily 11:00', timezone: 'UTC', flow: 'builtin/implement-review' } });
  const p = poll();
  p.readyWaits.set('o/r', true);
  const { starts, io: given } = io([]);
  const held = (minutes: number) => fire(cfg, p, T(minutes), given).filter((l) => l.includes('held:')).length;
  assert.deepEqual([held(0), held(30), held(65), starts.length], [0, 0, 1, 0]);
});

test('trigger runner outside line: a marked issue starts nothing and holds back no other, and its event starts one run once the line is gone', () => {
  const cfg = configure({ outside: { enabled: true, trigger: 'issue.labeled', filter: { labels: ['bug'] }, flow: 'builtin/implement-review' } });
  const p = poll(), line = 'Text of a customer.\n\n<!-- cedarloom: outside -->\n';
  const bodies: Record<number, string> = { 80: line, 81: line, 82: 'Fix the thing.\n' }, labels: Record<number, string[]> = { 80: ['bug'], 81: ['bug'], 82: ['bug'] };
  // changed: the issues the tracker lists as changed; asked: since when.
  let changed: number[] | null = [];
  const asked: string[] = [], read: number[] = [];
  const { starts, io: given } = io([issueEvent(80, 1), issueEvent(81, 2), issueEvent(82, 5)], { strict: true });
  const { issue } = given;
  given.issue = (repo, n) => { read.push(n); return { ...issue(repo, n), body: bodies[n]!, labels: labels[n]!.map((name) => ({ name })) }; };
  given.updated = (_repo, since) => { asked.push(since); return changed; };
  const said = fire(cfg, p, T(10), given);
  assert.deepEqual(starts.map((s) => s.issue), [82]);
  assert.equal(said.filter((l) => /#8[01] trigger outside: no run: it holds the line `<!-- cedarloom: outside -->`.* remove the line yourself/.test(l)).length, 2);
  assert.equal(triggerCursor('o/r', 'outside', 'issue.labeled'), T(5).toISOString());
  // An issue that did not change is not read again, and one that changed and still holds the line starts nothing.
  read.length = 0;
  fire(cfg, p, T(20), given);
  assert.deepEqual([read, asked], [[], [T(5).toISOString()]]);
  changed = [80];
  fire(cfg, p, T(30), given);
  assert.deepEqual([read, starts.length], [[80], 1]);
  // The line is gone. A start that fails keeps the event for the next poll; then it runs once, and the cursor stays.
  bodies[80] = 'Text of a customer.\n';
  const { start } = given;
  given.start = () => { throw new Error('no network'); };
  fire(cfg, p, T(40), given);
  given.start = start;
  fire(cfg, p, T(50), given);
  fire(cfg, p, T(60), given);
  assert.deepEqual(starts.map((s) => [s.issue, s.trigger!.dedupKey]), [[82, 'o/r#82@5'], [80, 'o/r#80@1']]);
  assert.equal(triggerCursor('o/r', 'outside', 'issue.labeled'), T(5).toISOString());
  // The owner took the label off before the line; more changed than one read lists.
  Object.assign(bodies, { 81: 'Text of a customer.\n' });
  labels[81] = [];
  changed = null;
  assert.equal(fire(cfg, p, T(70), given).filter((l) => l.includes('#81 trigger outside: no run: it has none of the labels bug any more')).length, 1);
  read.length = 0;
  fire(cfg, p, T(80), given);
  assert.deepEqual([read, starts.length], [[], 2]);
});
