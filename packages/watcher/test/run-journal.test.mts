import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { initRepo } from '../../shared/test/git-repo.mts';
import type { JournalEvent, RunState } from '@cedarloom/flow/journal';
import type { Job } from '../src/common.mts';
import type { Ended } from '../src/run-journal.mts';

// One state folder per test file: the watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'run-journal-'));
process.env['XDG_STATE_HOME'] = join(root, 'state');
const dir = join(root, 'state', 'cedarloom', 'watcher');
mkdirSync(dir, { recursive: true, mode: 0o700 });
const { acquireClaim, activeClaims, appendEvent, foldRunToIndexes, listRuns, readJournal, releaseClaim } = await import('@cedarloom/flow/journal');
const { runEnded, runStarted } = await import('../src/run-journal.mts');
const { flowPart } = await import('../src/records/cause.mts');
const { markTaken, readActiveTakes, takenBeside } = await import('../src/records/takes.mts');
const { expiredRuns, sweepRuns } = await import('../src/cleanup.mts');
const { readJobs } = await import('../src/common.mts');
const { flowRunsOf } = await import('../src/records/flow-runs.mts');

const started = '2026-12-16T10:00:00.000Z';
const job = (id: string, over: Partial<Job> = {}): Job => ({ job: id, sessionProvider: 'plain', repo: 'o/r', branch: 'feat/5-x', issue: 5, started, agent: 'claude', model: 'opus', ...over });
const ended = (id: string, over: Partial<Ended> = {}): Ended => ({ event: 'ended', at: '2026-12-16T11:00:00.000Z', repo: 'o/r', issue: 5, pr: null, job: id, kind: 'build', start: started, exitAt: null, active: 60, waits: { owner: 0, limit: 0, unwatched: 0, ci: 0 }, ownerWaits: [], outcome: null, sessionProvider: 'plain', agent: 'claude', model: 'opus', effort: null, tokens: 'unreadable', sessions: 'unreadable', calls: null, ...over });
const tasks = () => (existsSync(join(dir, 'tasks.jsonl')) ? readFileSync(join(dir, 'tasks.jsonl'), 'utf8').split('\n').filter(Boolean).map((l): Ended => JSON.parse(l)) : []);
const kinds = (id: string) => readJournal(id).events.map((e) => e.event);
const is = <E extends JournalEvent['event']>(name: E) => (e: JournalEvent | undefined): e is Extract<JournalEvent, { event: E }> => e?.event === name;
const findingsFile = (folder: string, blocking: number, important: number, minor: number, text = 'a defect') => {
  const file = join(folder, `findings-${blocking}-${important}-${minor}.json`);
  const of = (severity: string, n: number) => Array.from({ length: n }, (_, i) => ({ id: `${severity}-${i}`, severity, file: 'README.md', line: 2, text, taken: true }));
  writeFileSync(file, JSON.stringify([...of('Blocking', blocking), ...of('Important', important), ...of('Minor', minor)]));
  return file;
};
// Starts job's run as a poll does, against the takes on disk now.
const startRun = (j: Job, step: string) => runStarted(j, step, [j], readActiveTakes());
const quiet = <T,>(f: () => T) => { const log = console.log; console.log = () => {}; try { return f(); } finally { console.log = log; } };

test("run journal: a job's start and end are its run on builtin/implement-review, whose end folds its ended event into tasks.jsonl once", () => {
  const worktree = join(root, 'wt-a');
  mkdirSync(join(worktree, '.cedarloom'), { recursive: true });
  writeFileSync(join(worktree, '.cedarloom', 'result.json'), '{"pr":null,"summary":"done","reason":null}\n');
  const a = job('a', { worktree });
  startRun(a, 'build');
  const [run] = readJournal('a').events;
  assert.ok(is('run.started')(run));
  assert.deepEqual([run.event, run.template, run.risk, run.taskKeys, run.jobId, run.at], ['run.started', 'builtin/implement-review', 'medium', ['o/r#5'], 'a', started]);
  assert.ok(quiet(() => runEnded(a, ended('a'), false)));
  assert.deepEqual(kinds('a'), ['run.started', 'step.started', 'step.ended', 'artifact.recorded', 'run.ended']);
  const { events } = readJournal('a');
  const [, , over, artifact] = events, last = events.at(-1);
  assert.ok(is('step.ended')(over) && is('artifact.recorded')(artifact) && is('run.ended')(last));
  assert.deepEqual([over.step, over.outcome, artifact.name, last.taskEvent], ['build', 'ok', 'result.json', ended('a')]);
  assert.deepEqual(tasks().filter((e) => e.job === 'a'), [ended('a')]);
  // A second end with the same outcome, as a retry after a write that failed, and a second fold, add no row.
  assert.ok(quiet(() => runEnded(a, ended('a', { at: '2026-12-16T11:05:00.000Z' }), false)));
  foldRunToIndexes('a');
  assert.deepEqual(tasks().filter((e) => e.job === 'a'), [ended('a')]);
});

test('run journal: a journal that cannot be written leaves the ended event to tasks.jsonl itself, written once', () => {
  mkdirSync(join(dir, 'runs', 'c'), { recursive: true, mode: 0o700 });
  writeFileSync(join(dir, 'runs', 'c', 'journal.jsonl'), '{"seq":1,"event":"bad"}\n');
  const lines: string[] = [];
  const log = console.log;
  console.log = (line: unknown) => lines.push(String(line));
  try { assert.ok(runEnded(job('c'), ended('c'), true)); assert.ok(runEnded(job('c'), ended('c'), true)); } finally { console.log = log; }
  // A retry finds the row written and writes it once.
  assert.deepEqual(tasks().filter((e) => e.job === 'c'), [ended('c')]);
  assert.ok(lines.some((l) => l.includes('job c: run journal not ended, its ended event written to tasks.jsonl itself')), lines.join('\n'));
});

test('run journal: the cleanup removes ended runs and released takes after daysKept, folded first, and keeps open, held and claimed ones', () => {
  const d = job('d');
  startRun(d, 'build');
  acquireClaim('d.take', { holder: 'owner', taskKeys: ['o/r#5'], repo: 'o/r' }, { at: started });
  acquireClaim('e.take', { holder: 'owner', taskKeys: ['o/r#6'], repo: 'o/r' }, { at: started });
  releaseClaim('e.take', { holder: 'owner' }, { at: started });
  // An open flow run, which waits on its gate however long.
  appendEvent('flow-f', { event: 'run.started', repo: 'o/r', template: 't', risk: 'medium', taskKeys: ['o/r#7'] }, { at: started });
  // An ended flow run whose pull request #8 is open, and one whose #9 is closed.
  for (const [runId, pr] of [['flow-g', 8], ['flow-h', 9]] as const) {
    appendEvent(runId, { event: 'run.started', repo: 'o/r', template: 't', risk: 'medium', taskKeys: ['o/r#7'] }, { at: started });
    appendEvent(runId, { event: 'pr.pushed', pr, headSha: 'a'.repeat(40) }, { at: started });
    appendEvent(runId, { event: 'run.ended', outcome: 'failed' }, { at: started });
  }
  // One that recorded no pull request, though its branch has an open one.
  appendEvent('flow-i', { event: 'run.started', repo: 'o/r', template: 't', risk: 'medium', branch: 'cedarloom/9-x', taskKeys: ['o/r#9'] }, { at: started });
  appendEvent('flow-i', { event: 'run.ended', outcome: 'failed' }, { at: started });
  const open = (r: RunState) => r.pr === 8 || r.branch === 'cedarloom/9-x';
  // a's end is written at the real time, so now counts from it.
  const day = 86_400_000, now = Date.now() + 8 * day;
  // d runs and holds its take; e's take was released and its job is gone; a ended; c is unreadable.
  assert.deepEqual(expiredRuns([d], now, 7 * day, open).runs.sort(), ['a', 'e.take', 'flow-h']);
  // An ended run whose job jobs.json still lists, as its pull request is open, keeps its review verdicts for the merge.
  assert.deepEqual(expiredRuns([d, job('a')], now, 7 * day, open).runs.sort(), ['e.take', 'flow-h']);
  assert.deepEqual(expiredRuns([d], now, 7 * day, open).unreadable.map((u) => u.runId), ['c']);
  assert.deepEqual(expiredRuns([d], Date.parse('2026-12-17T00:00:00.000Z'), 7 * day, open).runs, []);
  // Once jobs.json no longer holds d, its open run without an end goes too; its take, still claimed, stays.
  assert.deepEqual(expiredRuns([], now, 7 * day, open).runs.sort(), ['a', 'd', 'e.take', 'flow-h']);
  const rows = tasks().length;
  assert.deepEqual(sweepRuns(['a', 'e.take']), { removed: ['a', 'e.take'], kept: [] });
  assert.deepEqual([existsSync(join(dir, 'runs', 'a')), existsSync(join(dir, 'runs', 'd')), existsSync(join(dir, 'runs', 'c')), tasks().length], [false, true, true, rows]);
});

test("run journal: a later end with another outcome replaces the run's end in tasks.jsonl", () => {
  const r = job('r');
  startRun(r, 'build');
  assert.ok(quiet(() => runEnded(r, ended('r', { outcome: 'limit' }), false)));
  assert.ok(quiet(() => runEnded(r, ended('r', { at: '2026-12-16T12:00:00.000Z', outcome: 'failed' }), false)));
  // The run keeps its first end; the job's last row in tasks.jsonl is the one that counts (tasks.mts).
  const last = readJournal('r').events.at(-1);
  assert.ok(is('run.ended')(last));
  assert.equal(last.taskEvent?.['outcome'], 'limit');
  assert.deepEqual(tasks().filter((e) => e.job === 'r').map((e) => e.outcome), ['limit', 'failed']);
});

test('run journal: listRuns and activeClaims read only the runs only names', () => {
  mkdirSync(join(dir, 'runs', 'bad.take'), { recursive: true, mode: 0o700 });
  writeFileSync(join(dir, 'runs', 'bad.take', 'journal.jsonl'), 'not json\n');
  const take = (id: string) => id.endsWith('.take');
  const read = listRuns({ only: take });
  assert.deepEqual(read.unreadable.map((u) => u.runId), ['bad.take']);
  assert.ok(read.runs.every((r) => take(r.runId)));
  assert.ok(listRuns().runs.some((r) => r.runId === 'r'));
  assert.deepEqual(activeClaims({ only: (id) => id === 'nothing' }), { claims: {}, runs: [], all: [], unreadable: [] });
  rmSync(join(dir, 'runs', 'bad.take'), { recursive: true });
});

test("run journal: the verdicts a job's reviews wrote are recorded at its end, each bound to the job's head; a forged or earlier line is not", () => {
  const worktree = mkdtempSync(join(root, 'wt-v-'));
  const run = initRepo(worktree);
  const git = (...a: string[]) => run(...a).toString();
  // A commit off main's history, for a base that is no ancestor of the head.
  git('checkout', '-qb', 'other');
  writeFileSync(join(worktree, 'README.md'), '# P\nother\n');
  git('commit', '-qam', 'other');
  const other = git('rev-parse', 'HEAD').trim();
  git('checkout', '-qb', 'feature', 'main');
  writeFileSync(join(worktree, 'README.md'), '# P\nchanged\n');
  git('commit', '-qam', 'change');
  const review = fileURLToPath(new URL('../../../plugins/cedarloom/skills/workflow/scripts/review.mts', import.meta.url));
  const home = mkdtempSync(join(root, 'home-'));
  const verdict = (...args: string[]) => spawnSync(process.execPath, [review, 'verdict', 'main', '--risk', 'high', ...args], { cwd: worktree, encoding: 'utf8', env: { ...process.env, XDG_CONFIG_HOME: home, HOME: home } });
  const first = verdict('--reviewer', 'opus', '--findings', findingsFile(home, 1, 0, 2));
  assert.equal(first.status, 0, first.stderr);
  const line = JSON.parse(first.stdout);
  // The rule of the default high gates (packages/config/src/flow.mts), so a change to the hash's input shows.
  assert.deepEqual([line.verdict, line.headSha, line.treeSha, line.baseSha, line.round, line.ruleHash], ['fail', git('rev-parse', 'HEAD').trim(), git('rev-parse', 'HEAD^{tree}').trim(), git('rev-parse', 'main').trim(), 0, '105f5d297fa82cc8200079889383332a7dfbcd48e6646542bd5483570c20b4bf']);
  assert.equal(verdict('--reviewer', 'neon', '--round', '1', '--void').status, 0);
  // The file stays out of the worker's commits; a usage error writes nothing.
  assert.equal(git('status', '--porcelain').trim(), '');
  assert.equal(verdict('--reviewer', 'x', '--void', '--findings', findingsFile(home, 0, 0, 0)).status, 2);
  assert.equal(verdict('--reviewer', 'a\u001b[2Jb', '--void').status, 2);
  assert.equal(verdict('--reviewer', 'x', '--findings', 'missing.json').status, 2);
  const forged = [
    { ...line, reviewer: 'other tree', treeSha: 'a'.repeat(40) },
    { ...line, reviewer: 'other head', headSha: 'b'.repeat(40) },
    { ...line, reviewer: 'pass with findings', verdict: 'pass' },
    { ...line, reviewer: 'earlier job', at: '2026-12-16T09:00:00.000Z' },
    { ...line, reviewer: 'other rule', ruleHash: 'f'.repeat(64) },
    { ...line, reviewer: 'other base', baseSha: other },
    { ...line, reviewer: 'esc\u001b[2J' },
    { ...line, reviewer: '   ' },
    { ...line, reviewer: 'no change', baseSha: line.headSha },
  ];
  writeFileSync(join(worktree, '.cedarloom', 'verdicts.jsonl'), `${forged.map((f) => JSON.stringify(f)).join('\n')}\nnot json\n`, { flag: 'a' });
  const v = job('v', { worktree, started: '2026-12-16T10:00:00.000Z' });
  startRun(v, 'build');
  const lines: string[] = [];
  const log = console.log;
  console.log = (l: unknown) => lines.push(String(l));
  try { assert.ok(runEnded(v, ended('v'), false)); } finally { console.log = log; }
  const events = readJournal('v').events;
  const recorded = events.filter(is('verdict.recorded'));
  const artifact = events.filter(is('artifact.recorded')).find((e) => e.kind === 'verdicts');
  assert.ok(artifact);
  assert.deepEqual(recorded.map((e) => [e.reviewer, e.verdict, e.step, e.treeSha, e.baseSha, e.ruleHash, e.artifactId]), [['opus', 'fail', 'build', line.treeSha, line.baseSha, line.ruleHash, artifact.id], ['neon', 'void', 'build', line.treeSha, line.baseSha, line.ruleHash, artifact.id]]);
  assert.deepEqual(recorded[0]!.findings, { blocking: 1, important: 0, minor: 2 });
  const refused = lines.filter((l) => l.includes('not recorded'));
  assert.equal(refused.length, 9, lines.join('\n'));
  assert.ok(['is not the tree of', "is no commit of the job's head", 'does not match its findings', 'no JSON', 'is the gates of no risk level', 'is no ancestor of', 'without control characters', 'not all blank', 'no change to review'].every((why) => refused.some((l) => l.includes(why))), refused.join('\n'));
  assert.deepEqual(tasks().filter((e) => e.job === 'v').length, 1);
  // A review job certifies only the head it was started on, never a commit it made itself.
  const r = job('review', { worktree, started: '2026-12-16T10:00:00.000Z', review: true, head: git('rev-parse', 'main').trim() });
  startRun(r, 'build');
  console.log = () => {};
  try { assert.ok(runEnded(r, ended('review'), false)); } finally { console.log = log; }
  assert.equal(readJournal('review').events.filter((e) => e.event === 'verdict.recorded').length, 0);
});

test("run journal: a verdict's finding texts stay in the run journal: the task record and the run listing hold counts alone", async () => {
  const worktree = mkdtempSync(join(root, 'wt-r-'));
  const git = initRepo(worktree);
  git('checkout', '-qb', 'feature');
  writeFileSync(join(worktree, 'README.md'), '# P\nchanged\n');
  git('commit', '-qam', 'change');
  const review = fileURLToPath(new URL('../../../plugins/cedarloom/skills/workflow/scripts/review.mts', import.meta.url));
  const home = mkdtempSync(join(root, 'home-'));
  const file = findingsFile(home, 0, 1, 2, 'SENTINEL-TEXT');
  const verdict = spawnSync(process.execPath, [review, 'verdict', 'main', '--risk', 'high', '--reviewer', 'opus', '--findings', file], { cwd: worktree, encoding: 'utf8', env: { ...process.env, XDG_CONFIG_HOME: home, HOME: home } });
  assert.equal(verdict.status, 0, verdict.stderr);
  const r = job('raised', { worktree });
  startRun(r, 'build');
  assert.ok(quiet(() => runEnded(r, ended('raised'), false)));
  const recorded = readJournal('raised').events.filter(is('verdict.recorded'));
  assert.deepEqual(recorded.map((e) => [e.findings, e.raised, e.items?.map((f) => f.text)]), [[{ blocking: 0, important: 1, minor: 2 }, { blocking: 0, important: 1, minor: 2 }, ['SENTINEL-TEXT', 'SENTINEL-TEXT', 'SENTINEL-TEXT']]]);
  assert.deepEqual(tasks().find((e) => e.job === 'raised')!.reviews, [{ reviewer: 'opus', raised: 3, taken: 3 }]);
  // Every file of the watcher's state outside the run folders, and what `run list` prints.
  const leaked = (readdirSync(dir, { recursive: true, encoding: 'utf8' })).filter((name) => !name.startsWith('runs') && statSync(join(dir, name)).isFile() && readFileSync(join(dir, name), 'utf8').includes('SENTINEL'));
  assert.deepEqual(leaked, []);
  const listed = spawnSync(process.execPath, [fileURLToPath(new URL('../src/run-show.mts', import.meta.url)), 'list', '--since', '3650d', '--json'], { encoding: 'utf8', env: { ...process.env, XDG_CONFIG_HOME: home, HOME: home } });
  assert.equal(listed.status, 0, listed.stderr);
  assert.deepEqual(JSON.parse(listed.stdout).runs.find((l: { runId: string }) => l.runId === 'raised').steps.map((s: { step: string; kind: string }) => [s.step, s.kind]), [['build', 'skill']]);
  assert.doesNotMatch(listed.stdout, /SENTINEL/);
});

test("run journal: a flow run's step job names its flow, step and verdicts, and a fix step the findings since the fix before it, else the step that sent it back", () => {
  const verdict = (step: string, reviewer: string, important: number) => appendEvent('fixes', { event: 'verdict.recorded', step, reviewer, verdict: important ? 'fail' : 'pass', treeSha: 'a'.repeat(40), baseSha: 'b'.repeat(40), ruleHash: 'c'.repeat(64), findings: { blocking: 0, important, minor: 0 }, raised: { blocking: 0, important: important + 1, minor: 0 } });
  const step = (name: string, transition: 'ok' | 'findings', inside = () => {}) => { appendEvent('fixes', { event: 'step.started', step: name, kind: 'skill' }); inside(); appendEvent('fixes', { event: 'step.ended', step: name, outcome: 'ok', transition }); };
  appendEvent('fixes', { event: 'run.started', repo: 'o/r', template: 'builtin/implement-review', risk: 'high', taskKeys: ['o/r#8'] });
  step('build', 'ok');
  step('review', 'findings', () => { verdict('review', 'opus', 2); verdict('review', 'neon', 0); });
  step('fix', 'ok');
  step('gate', 'findings');
  step('fix', 'ok');
  const part = (name: string, occurrence: number, kind: NonNullable<Job['flow']>['kind']) => flowPart({ run: 'fixes', step: name, occurrence, kind });
  const flow = { flow: 'builtin/implement-review', risk: 'high' };
  assert.deepEqual(part('build', 1, 'build'), { ...flow, step: 'build' });
  assert.deepEqual(part('review', 1, 'review'), { ...flow, step: 'review', reviews: [{ reviewer: 'opus', raised: 3, taken: 2 }, { reviewer: 'neon', raised: 1, taken: 0 }] });
  assert.deepEqual(part('fix', 1, 'follow-up'), { ...flow, step: 'fix', causes: [{ kind: 'review', names: ['opus'] }] });
  assert.deepEqual(part('fix', 2, 'follow-up'), { ...flow, step: 'fix', causes: [{ kind: 'checks', names: ['gate'] }] });
});

test('run journal: a verdicts file the journal cannot copy leaves the job its end and its tasks.jsonl row', () => {
  const worktree = mkdtempSync(join(root, 'wt-w-'));
  mkdirSync(join(worktree, '.cedarloom', 'verdicts.jsonl'), { recursive: true });
  const w = job('w', { worktree });
  startRun(w, 'build');
  const lines: string[] = [];
  const log = console.log;
  console.log = (l: unknown) => lines.push(String(l));
  try { assert.ok(runEnded(w, ended('w'), false)); } finally { console.log = log; }
  assert.deepEqual([readJournal('w').events.at(-1)!.event, tasks().filter((e) => e.job === 'w').length], ['run.ended', 1]);
  assert.ok(lines.some((l) => l.includes('job w: verdicts not recorded')), lines.join('\n'));
});

test("run journal: a link in place of the worker's .cedarloom folder is not followed", () => {
  const worktree = mkdtempSync(join(root, 'wt-l-'));
  const elsewhere = mkdtempSync(join(root, 'elsewhere-'));
  writeFileSync(join(elsewhere, 'result.json'), '{}\n');
  writeFileSync(join(elsewhere, 'verdicts.jsonl'), '{}\n');
  symlinkSync(elsewhere, join(worktree, '.cedarloom'));
  const l = job('l', { worktree });
  startRun(l, 'build');
  const lines: string[] = [];
  const log = console.log;
  console.log = (line: unknown) => lines.push(String(line));
  try { assert.ok(runEnded(l, ended('l'), false)); } finally { console.log = log; }
  assert.deepEqual(kinds('l'), ['run.started', 'step.started', 'step.ended', 'run.ended']);
});

test("run journal: a link in place of the worktree's cedarloom.json leaves the verdicts unrecorded", () => {
  const worktree = mkdtempSync(join(root, 'wt-c-'));
  initRepo(worktree);
  const elsewhere = join(mkdtempSync(join(root, 'cfg-')), 'cedarloom.json');
  writeFileSync(elsewhere, '{}\n');
  symlinkSync(elsewhere, join(worktree, 'cedarloom.json'));
  mkdirSync(join(worktree, '.cedarloom'));
  writeFileSync(join(worktree, '.cedarloom', 'verdicts.jsonl'), '{}\n');
  const k = job('k', { worktree });
  startRun(k, 'build');
  const lines: string[] = [];
  const log = console.log;
  console.log = (line: unknown) => lines.push(String(line));
  try { assert.ok(runEnded(k, ended('k'), false)); } finally { console.log = log; }
  assert.equal(readJournal('k').events.filter((e) => e.event === 'verdict.recorded').length, 0);
  assert.ok(lines.some((line) => line.includes('job k: verdicts not recorded') && line.includes('cedarloom.json')), lines.join('\n'));
});

test('run journal: gate log artifact: the gate log the workflow kept in the worktree is recorded at the job\'s end as kind gate-log', () => {
  const worktree = mkdtempSync(join(root, 'wt-g-'));
  mkdirSync(join(worktree, '.cedarloom'));
  writeFileSync(join(worktree, '.cedarloom', 'gate.log'), 'PASS  tests\n');
  const g = job('g', { worktree });
  startRun(g, 'build');
  assert.ok(quiet(() => runEnded(g, ended('g'), false)));
  assert.deepEqual(readJournal('g').events.filter(is('artifact.recorded')).map((e) => [e.kind, e.name, e.bytes]), [['gate-log', 'gate.log', 12]]);
  // A continued job keeps the worktree: a log written before it started is the earlier job's.
  utimesSync(join(worktree, '.cedarloom', 'gate.log'), new Date('2026-12-15T00:00:00Z'), new Date('2026-12-15T00:00:00Z'));
  const h = job('h', { worktree });
  startRun(h, 'build');
  assert.ok(quiet(() => runEnded(h, ended('h'), false)));
  assert.deepEqual(readJournal('h').events.filter(is('artifact.recorded')).map((e) => e.kind), []);
});

test('run journal: run list says why an open gate takes no answer once a worker ran without a sandbox', () => {
  appendEvent('refused', { event: 'run.started', repo: 'o/r', template: 'builtin/implement-review', risk: 'high', taskKeys: ['o/r#9'] });
  appendEvent('refused', { event: 'gate.opened', gateId: 'owner-a', kind: 'owner', headSha: 'a'.repeat(40), summary: 's' });
  writeFileSync(join(dir, 'jobs.json'), JSON.stringify([job('loose')]));
  const home = mkdtempSync(join(root, 'home-'));
  const listed = spawnSync(process.execPath, [fileURLToPath(new URL('../src/run-show.mts', import.meta.url)), 'list', '--json'], { encoding: 'utf8', env: { ...process.env, XDG_CONFIG_HOME: home, HOME: home } });
  rmSync(join(dir, 'jobs.json'));
  assert.equal(listed.status, 0, listed.stderr);
  assert.equal(JSON.parse(listed.stdout).runs.find((l: { runId: string }) => l.runId === 'refused').gateRefusal, 'worker loose ran without a sandbox');
});

test("run journal: run list leaves out an open owner gate on a head that is no longer the pull request's", () => {
  const [older, head] = ['a'.repeat(40), 'b'.repeat(40)];
  appendEvent('pushed', { event: 'run.started', repo: 'o/r', template: 'builtin/implement-review', risk: 'high', pr: 12, taskKeys: ['o/r#12'] });
  for (const sha of [older, head]) appendEvent('pushed', { event: 'gate.opened', gateId: `owner-${sha}`, kind: 'owner', headSha: sha, summary: 's' });
  const home = mkdtempSync(join(root, 'home-'));
  const open = (sha: string) => {
    writeFileSync(join(dir, 'pulls.json'), JSON.stringify({ pulls: { 'o/r#12': { headRefOid: sha } } }));
    const listed = spawnSync(process.execPath, [fileURLToPath(new URL('../src/run-show.mts', import.meta.url)), 'list', '--json'], { encoding: 'utf8', env: { ...process.env, XDG_CONFIG_HOME: home, HOME: home } });
    assert.equal(listed.status, 0, listed.stderr);
    return Object.keys(JSON.parse(listed.stdout).runs.find((l: { runId: string }) => l.runId === 'pushed').gates);
  };
  assert.deepEqual(open(head), [`owner-${head}`]);
  assert.deepEqual(open('c'.repeat(40)), []);
  rmSync(join(dir, 'pulls.json'));
});

test('run journal: a job and a flow run of a class this version does not name count as critical, so nothing of theirs merges or answers by a looser one', () => {
  writeFileSync(join(dir, 'jobs.json'), JSON.stringify([{ ...job('severe-job'), role: { build: 'high', risk: 'severe' } }]));
  assert.equal(readJobs().jobs[0]?.role?.risk, 'critical');
  appendEvent('flow-severe', { event: 'run.started', repo: 'o/r', template: 'builtin/implement', risk: 'medium', issue: 5, branch: 'feat/5-severe' });
  const file = join(dir, 'runs', 'flow-severe', 'journal.jsonl');
  writeFileSync(file, readFileSync(file, 'utf8').replace('"risk":"medium"', '"risk":"severe"'));
  assert.equal(flowRunsOf({} as Parameters<typeof flowRunsOf>[0], 'o/r', { number: 9, headRefName: 'feat/5-severe' }).critical, true);
});

test('take beside: the release of a take continues the step job it stopped, and no job of a parallel branch, whose worker ran on', () => {
  const at = '2026-12-01T10:00:00.000Z', step = (job: string) => ({ job, takenAt: at, flow: { run: 'r', step: job, occurrence: 1, kind: 'build' } }) as unknown as Parameters<typeof markTaken>[0];
  const takes = { runs: [{ runId: 'a.take', jobId: 'a', claim: { active: false, acquiredAt: at } }] } as unknown as Parameters<typeof takenBeside>[0];
  const stage = (job: ReturnType<typeof step>) => { markTaken(job, null, false, Date.parse(at) + 60_000, undefined, takenBeside(takes, job)); return [job.stage, typeof job.released]; };
  assert.deepEqual([stage(step('a')), stage(step('b'))], [['build', 'string'], [undefined, 'string']]);
});
