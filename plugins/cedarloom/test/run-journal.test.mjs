import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

// One state folder per test file: the watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'run-journal-'));
process.env.XDG_STATE_HOME = join(root, 'state');
const dir = join(root, 'state', 'cedarloom', 'watcher');
mkdirSync(dir, { recursive: true, mode: 0o700 });
const { acquireClaim, activeClaims, foldRunToIndexes, listRuns, readJournal, releaseClaim } = await import('../core/journal.mts');
const { runEnded, runStarted } = await import('../watcher/run-journal.mts');
const { expiredRuns, sweepRuns } = await import('../watcher/cleanup.mts');

const started = '2026-12-16T10:00:00.000Z';
const job = (id, over = {}) => ({ job: id, sessionProvider: 'plain', repo: 'o/r', branch: 'feat/5-x', issue: 5, started, agent: 'claude', model: 'opus', ...over });
const ended = (id, over = {}) => ({ event: 'ended', at: '2026-12-16T11:00:00.000Z', repo: 'o/r', issue: 5, pr: null, job: id, kind: 'build', start: started, exitAt: null, active: 60, waits: { owner: 0, limit: 0, unwatched: 0, ci: 0 }, ownerWaits: [], outcome: null, sessionProvider: 'plain', agent: 'claude', model: 'opus', effort: null, tokens: 'unreadable', sessions: 'unreadable', calls: null, ...over });
const tasks = () => (existsSync(join(dir, 'tasks.jsonl')) ? readFileSync(join(dir, 'tasks.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const kinds = (id) => readJournal(id).events.map((e) => e.event);
const quiet = (f) => { const log = console.log; console.log = () => {}; try { return f(); } finally { console.log = log; } };

test("run journal: a job's start and end are its run on builtin/default, whose end folds its ended event into tasks.jsonl once", () => {
  const worktree = join(root, 'wt-a');
  mkdirSync(join(worktree, '.cedarloom'), { recursive: true });
  writeFileSync(join(worktree, '.cedarloom', 'result.json'), '{"pr":null,"summary":"done","reason":null}\n');
  const a = job('a', { worktree });
  runStarted(a, 'build', [a]);
  const [run] = readJournal('a').events;
  assert.deepEqual([run.event, run.template, run.risk, run.taskKeys, run.jobId, run.at], ['run.started', 'builtin/default', 'routine', ['o/r#5'], 'a', started]);
  assert.ok(quiet(() => runEnded(a, ended('a'), false)));
  assert.deepEqual(kinds('a'), ['run.started', 'step.started', 'step.ended', 'artifact.recorded', 'run.ended']);
  const { events } = readJournal('a');
  assert.deepEqual([events[2].step, events[2].outcome, events[3].name, events.at(-1).taskEvent], ['build', 'ok', 'result.json', ended('a')]);
  assert.deepEqual(tasks().filter((e) => e.job === 'a'), [ended('a')]);
  // A second end with the same outcome, as a retry after a write that failed, and a second fold, add no row.
  assert.ok(quiet(() => runEnded(a, ended('a', { at: '2026-12-16T11:05:00.000Z' }), false)));
  foldRunToIndexes('a');
  assert.deepEqual(tasks().filter((e) => e.job === 'a'), [ended('a')]);
});

test('run journal: a job started before the run journal gets its run at its end; a critical start runs as critical', () => {
  const b = job('b', { role: { build: { agent: 'claude', model: 'opus' }, critical: true } });
  assert.ok(quiet(() => runEnded(b, ended('b', { outcome: 'stopped' }), false)));
  const { events } = readJournal('b');
  assert.deepEqual([events.map((e) => e.event), events[0].risk, events[2].outcome], [['run.started', 'step.started', 'step.ended', 'run.ended'], 'critical', 'stopped']);
  assert.deepEqual(tasks().filter((e) => e.job === 'b').length, 1);
});

test('run journal: a journal that cannot be written leaves the ended event to tasks.jsonl itself, written once', () => {
  mkdirSync(join(dir, 'runs', 'c'), { recursive: true, mode: 0o700 });
  writeFileSync(join(dir, 'runs', 'c', 'journal.jsonl'), '{"seq":1,"event":"bad"}\n');
  const lines = [];
  const log = console.log;
  console.log = (line) => lines.push(String(line));
  try { assert.ok(runEnded(job('c'), ended('c'), true)); } finally { console.log = log; }
  assert.deepEqual(tasks().filter((e) => e.job === 'c'), [ended('c')]);
  assert.ok(lines.some((l) => l.includes('job c: run journal not ended, its ended event written to tasks.jsonl itself')), lines.join('\n'));
});

test('run journal: the cleanup removes ended runs and released takes after daysKept, folded first, and keeps open, held and claimed ones', () => {
  const d = job('d');
  runStarted(d, 'build', [d]);
  acquireClaim('d.take', { holder: 'owner', taskKeys: ['o/r#5'], repo: 'o/r' }, { at: started });
  acquireClaim('e.take', { holder: 'owner', taskKeys: ['o/r#6'], repo: 'o/r' }, { at: started });
  releaseClaim('e.take', { holder: 'owner' }, { at: started });
  const day = 86_400_000, now = Date.parse('2026-12-30T00:00:00.000Z');
  // d runs and holds its take; e's take was released and its job is gone; a and b ended; c is unreadable.
  assert.deepEqual(expiredRuns([d], now, 7 * day).sort(), ['a', 'b', 'e.take']);
  assert.deepEqual(expiredRuns([d], Date.parse('2026-12-17T00:00:00.000Z'), 7 * day), []);
  // Once jobs.json no longer holds d, its open run without an end goes too; its take, still claimed, stays.
  assert.deepEqual(expiredRuns([], now, 7 * day).sort(), ['a', 'b', 'd', 'e.take']);
  const rows = tasks().length;
  assert.deepEqual(sweepRuns(['a', 'b', 'e.take']), { removed: ['a', 'b', 'e.take'], kept: [] });
  assert.deepEqual([existsSync(join(dir, 'runs', 'a')), existsSync(join(dir, 'runs', 'd')), existsSync(join(dir, 'runs', 'c')), tasks().length], [false, true, true, rows]);
});

test("run journal: a later end with another outcome replaces the run's end in tasks.jsonl", () => {
  const r = job('r');
  runStarted(r, 'build', [r]);
  assert.ok(quiet(() => runEnded(r, ended('r', { outcome: 'limit' }), false)));
  assert.ok(quiet(() => runEnded(r, ended('r', { at: '2026-12-16T12:00:00.000Z', outcome: 'failed' }), false)));
  // The run keeps its first end; the job's last row in tasks.jsonl is the one that counts (tasks.mts).
  assert.equal(readJournal('r').events.at(-1).taskEvent.outcome, 'limit');
  assert.deepEqual(tasks().filter((e) => e.job === 'r').map((e) => e.outcome), ['limit', 'failed']);
});

test('run journal: listRuns and activeClaims read only the runs only names', () => {
  mkdirSync(join(dir, 'runs', 'bad.take'), { recursive: true, mode: 0o700 });
  writeFileSync(join(dir, 'runs', 'bad.take', 'journal.jsonl'), 'not json\n');
  const take = (id) => id.endsWith('.take');
  const read = listRuns({ only: take });
  assert.deepEqual(read.unreadable.map((u) => u.runId), ['bad.take']);
  assert.ok(read.runs.every((r) => take(r.runId)));
  assert.ok(listRuns().runs.some((r) => r.runId === 'r'));
  assert.deepEqual(activeClaims({ only: (id) => id === 'nothing' }), { claims: {}, runs: [], unreadable: [] });
  rmSync(join(dir, 'runs', 'bad.take'), { recursive: true });
});
