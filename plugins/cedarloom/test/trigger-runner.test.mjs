import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

// One state and config folder per test file: the watcher reads them once, on import.
const root = mkdtempSync(join(tmpdir(), 'trigger-runner-'));
Object.assign(process.env, { XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: join(root, 'config'), HOME: root });
mkdirSync(join(root, 'config', 'cedarloom'), { recursive: true });
const { resolveConfig } = await import('../core/config.mts');
const { readJournal, reduceRun } = await import('../core/journal.mts');
const { appendEvent } = await import('../core/journal.mts');
const { fireTriggers } = await import('../watcher/trigger-runner.mts');
const { triggerCursor } = await import('../watcher/trigger-state.mts');

// The resolved config of o/r with the user's triggers and the rest of user.
const configure = (triggers, user = {}) => {
  writeFileSync(join(root, 'config', 'cedarloom', 'cedarloom.json'), JSON.stringify({ ...user, flow: { ...user.flow, triggers } }));
  return resolveConfig({ project: null, repo: 'o/r' });
};
// Times in minutes from 31 minutes ago, so a run's start, which its journal records at the real time, lies between T(31) and T(40).
const BASE = Date.now() - 31 * 60_000;
const T = (minutes) => new Date(BASE + minutes * 60_000);
const issueEvent = (n, minutes, key = `o/r#${n}@${minutes}`) => ({ key, at: T(minutes).toISOString(), subject: { kind: 'issue', number: n, title: null, url: `https://github.com/o/r/issues/${n}` } });
const pullEvent = (n, minutes) => ({ key: `o/r!${n}@${minutes}`, at: T(minutes).toISOString(), subject: { kind: 'pull-request', number: n, title: null, url: `https://github.com/o/r/pull/${n}` } });
// The I/O of the triggers: the provider gives events whatever the cursor, as a replay would; the issues and pull requests read as
// given; start records the run's run.started as startFlowRun does, and each start.
const io = (events, { issue = {}, pull = {}, head = null } = {}) => {
  const starts = [];
  return {
    starts,
    io: {
      events: () => events,
      issue: (repo, n) => ({ number: n, repo, state: 'OPEN', pullRequest: false, author: 'writer', association: 'MEMBER', body: 'Fix the thing.\n', title: `Issue ${n}`, labels: [{ name: 'bug' }], ...issue }),
      pull: (repo, n) => ({ number: n, state: 'OPEN', author: { login: 'writer' }, body: 'A change.\n', headRefName: `feat/${n}-x`, isCrossRepository: false, labels: [], ...pull }),
      head: () => head,
      start: (s) => {
        starts.push(s);
        appendEvent(s.runId, { event: 'run.started', repo: s.repo, template: s.template, risk: s.risk, issue: s.issue, pr: null, branch: s.branch, taskKeys: s.taskKeys, trigger: s.trigger.name, dedupKey: s.trigger.dedupKey });
      },
    },
  };
};
const poll = () => ({ seen: new Map(), appBot: null, self: 'watcher', cfg: { sandbox: 'none' } });
const writes = (login) => login === 'writer';
// fireTriggers at now, with the log lines it wrote.
const fire = (cfg, p, now, given) => {
  const lines = [];
  const log = console.log;
  console.log = (line) => lines.push(String(line));
  try { fireTriggers('o/r', () => join(root, 'clone'), 'main', cfg, writes, p, now, given); } finally { console.log = log; }
  return lines;
};

test('trigger runner fires: a matching issue event starts one flow run of the trigger\'s flow, a replay none, and the cursor moves', () => {
  const cfg = configure({ triage: { enabled: true, trigger: 'issue.opened', flow: 'builtin/default' } });
  const p = poll();
  const { starts, io: given } = io([issueEvent(4, 5)]);
  // Seen the first time, it fires on no earlier event.
  fire(cfg, p, T(0), given);
  assert.equal(starts.length, 0);
  assert.equal(triggerCursor('o/r', 'triage'), T(0).toISOString());
  fire(cfg, p, T(10), given);
  assert.deepEqual(starts.map((s) => [s.issue, s.branch, s.template, s.trigger.name, s.trigger.dedupKey, s.taskKeys, s.continues]), [[4, 'cedarloom/triage-4', 'builtin/default', 'triage', 'o/r#4@5', ['o/r#4'], false]]);
  assert.match(starts[0].runId, /^flow-/);
  const run = reduceRun(starts[0].runId, readJournal(starts[0].runId).events);
  assert.deepEqual([run.trigger, run.dedupKey], ['triage', 'o/r#4@5']);
  assert.equal(triggerCursor('o/r', 'triage'), T(5).toISOString());
  // The provider gives the event again: it starts nothing.
  fire(cfg, p, T(20), given);
  assert.equal(starts.length, 1);
});

test('trigger runner holds: outside activeHours, at maxRunsPerWindow, under a ready.before hold or with an event its provider does not report, no run starts and the reason is logged once', () => {
  const triage = { enabled: true, trigger: 'issue.labeled', filter: { labels: ['bug'] }, flow: 'builtin/default' };
  const held = (cfg, events, name) => {
    const p = poll();
    const { starts, io: given } = io(events);
    const lines = [...fire(cfg, p, T(30), given), ...fire(cfg, p, T(40), given)];
    return { starts, said: lines.filter((l) => l.includes(`o/r trigger ${name}: held`)) };
  };
  const hour = (h) => `${String((T(30).getUTCHours() + h) % 24).padStart(2, '0')}:00`;
  const hours = `${hour(2)}-${hour(3)}`;
  let { starts, said } = held(configure({ hours: { ...triage, activeHours: hours, timezone: 'UTC' } }), [issueEvent(5, 1)], 'hours');
  assert.equal(starts.length, 0);
  assert.equal(said.length, 1);
  assert.match(said[0], new RegExp(`outside its activeHours ${hours}`));
  // At one run an hour, the second event waits.
  ({ starts, said } = held(configure({ capped: { ...triage, maxRunsPerWindow: { runs: 1, minutes: 60 } } }), [issueEvent(6, 1), issueEvent(7, 2)], 'capped'));
  assert.deepEqual(starts.map((s) => s.issue), [6]);
  assert.equal(said.length, 1);
  assert.match(said[0], /1 runs in 60 minutes \(maxRunsPerWindow\)/);
  assert.equal(triggerCursor('o/r', 'capped'), T(1).toISOString());
  const freeze = { run: ['node', '-e', 'console.log(JSON.stringify({ pass: false, text: "release freeze" }))'] };
  ({ starts, said } = held(configure({ frozen: triage }, { flow: { points: { ready: { before: [freeze] } } } }), [issueEvent(8, 1)], 'frozen'));
  assert.equal(starts.length, 0);
  assert.equal(said.length, 1);
  assert.match(said[0], /release freeze/);
  const cfg = configure({ pulls: { enabled: true, trigger: 'pr.opened', flow: 'builtin/default' } });
  ({ starts, said } = held({ ...cfg, providers: { ...cfg.providers, repository: 'none' } }, [pullEvent(9, 1)], 'pulls'));
  assert.equal(starts.length, 0);
  assert.equal(said.length, 1);
});

test('trigger runner pull request: a pull request event\'s run continues its head branch; a fork\'s starts nothing', () => {
  const cfg = configure({ reviewing: { enabled: true, trigger: 'pr.ready', flow: 'builtin/default' } });
  const p = poll();
  let { starts, io: given } = io([pullEvent(9, 5)], { head: 'a'.repeat(40) });
  fire(cfg, p, T(0), given);
  fire(cfg, p, T(10), given);
  assert.deepEqual(starts.map((s) => [s.issue, s.branch, s.continues, s.taskKeys]), [[null, 'feat/9-x', true, ['o/r#9']]]);
  ({ starts, io: given } = io([pullEvent(10, 15)], { pull: { isCrossRepository: true } }));
  fire(cfg, p, T(20), given);
  assert.equal(starts.length, 0);
  assert.equal(triggerCursor('o/r', 'reviewing'), T(15).toISOString());
});
