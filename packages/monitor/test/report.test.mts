import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { SKILLS } from '../../shared/test/bundled.mts';

// The mishap log's list is the pinned skills' own script.
process.env['CEDARLOOM_SKILLS_DIR'] = SKILLS;

const SCRIPT = fileURLToPath(new URL('../src/report.mts', import.meta.url));
const FIXTURES = fileURLToPath(new URL('fixtures', import.meta.url));
// tasks.jsonl lines: a pull request of repo merged or closed at at, and a worker without one that ended at at.
const closed = (repo: string, pr: number, at: string, state = 'merged') => ({ event: 'closed', at, repo, issue: null, pr, state, pushed: at, opened: at, ci: [], reviews: [], questions: 0, owner: [] });
const failed = (repo: string, issue: number, at: string) => ({ event: 'ended', at, repo, issue, pr: null, job: `j${issue}`, kind: 'build', start: at, outcome: 'failed', sessionProvider: 'plain', agent: 'claude', tokens: 'unreadable' });
const lines = (events: object[]) => events.map((e) => `${JSON.stringify(e)}\n`).join('');

test('report: the data holds the scan and mishap data and each counted session\'s inventory hash, but none of the prompt text, paths or cause text in their sources', () => {
  const root = mkdtempSync(join(tmpdir(), 'report-'));
  const mishaps = join(root, 'state', 'cedarloom', 'mishaps');
  mkdirSync(mishaps, { recursive: true });
  mkdirSync(join(root, 'config', 'cedarloom'), { recursive: true });
  writeFileSync(join(root, 'config', 'cedarloom', 'cedarloom.json'), JSON.stringify({}));
  writeFileSync(join(mishaps, 'flaky-test.md'), '# Flaky test\n\n- When: 2026-11-01\n- Who: SECRET-WHO in /home/dev/alpha\n- Kind: failure\n- Cost: SECRET-COST\n- Status: accepted 2026-11-01\n\nSECRET-TEXT\n\n## Seen\n- 2026-11-01 SECRET-WHO: SECRET-COST\n');
  const alpha = '11111111-1111-4111-8111-111111111111';
  const session = (id: string, inventory: string | null) => ({ session: id, repo: null, at: '2026-11-30T08:00:00.000Z', inventory });
  writeFileSync(join(root, 'state', 'cedarloom', 'sessions.jsonl'), lines([session(alpha, 'aaaaaaaaaaaa'), session(alpha, 'bbbbbbbbbbbb'), session('22222222-2222-4222-8222-222222222222', '/home/dev/SECRET'), session('not-counted', 'cccccccccccc')]));
  const r = spawnSync(process.execPath, [SCRIPT, '--since', 'all'], { env: { ...process.env, CLAUDE_CONFIG_DIR: FIXTURES, CODEX_HOME: join(FIXTURES, 'codex'), HOME: root, XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: join(root, 'config') }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /"project":"-home-dev-alpha"/);
  assert.match(r.stdout, /"slug":"flaky-test"/);
  assert.deepEqual(JSON.parse(r.stdout).scan.inventories, [{ session: alpha, inventory: 'bbbbbbbbbbbb' }]);
  assert.doesNotMatch(r.stdout, /MARKER|SECRET|\/home\//);
});

test('report: the data holds each ended task of the watcher with its day, outcome, repository, score and splits', () => {
  const root = mkdtempSync(join(tmpdir(), 'report-'));
  const watcher = join(root, 'state', 'cedarloom', 'watcher');
  mkdirSync(watcher, { recursive: true });
  mkdirSync(join(root, 'config', 'cedarloom'), { recursive: true });
  writeFileSync(join(root, 'config', 'cedarloom', 'cedarloom.json'), JSON.stringify({}));
  // A task still open (its worker ended done, its pull request open) has no end; one that ended after today, on a clock ahead, is left out.
  writeFileSync(join(watcher, 'tasks.jsonl'), lines([
    failed('acme/widget', 12, '2999-01-01T10:00:00.000Z'),
    closed('Acme/Widget', 7, '2026-11-02T10:00:00.000Z'),
    failed('acme/widget', 8, '2026-11-01T10:00:00.000Z'),
    closed('acme/tool', 9, '2026-11-02T11:00:00.000Z', 'closed'),
    // A red branch's fix worker carries its owner issue, and is a fix.
    { ...failed('acme/tool', 20, '2026-11-01T12:00:00.000Z'), kind: 'fix' },
    { ...failed('acme/tool', 10, '2026-11-02T12:00:00.000Z'), outcome: null, pr: 11 },
  ]));
  const r = spawnSync(process.execPath, [SCRIPT, '--since', 'all'], { env: { ...process.env, CLAUDE_CONFIG_DIR: FIXTURES, CODEX_HOME: join(FIXTURES, 'codex'), HOME: root, XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: join(root, 'config') }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const data = JSON.parse(r.stdout);
  // Merged with nothing against it: 70 of the 70 known points. Not merged and without CI, tokens or calls: rounds 10 and owner 10 of 70.
  const row = { before: false, hours: null, lead: null, rounds: 0, shares: { time: {}, tokens: null }, model: null, agent: null, tokens: null, pr: null, issue: null };
  assert.deepEqual(data.tasks, [
    { ...row, day: '2026-11-01', outcome: 'failed', repo: 'acme/widget', score: 29, agent: 'claude', work: 'issue', issue: 8 },
    { ...row, day: '2026-11-01', outcome: 'failed', repo: 'acme/tool', score: 29, agent: 'claude', work: 'fix', issue: 20 },
    { ...row, day: '2026-11-02', outcome: 'merged', repo: 'acme/widget', score: 100, hours: 0, work: 'follow-up', pr: 7 },
    { ...row, day: '2026-11-02', outcome: 'closed', repo: 'acme/tool', score: 29, work: 'follow-up', pr: 9 },
  ]);
});

test('report: --hash-projects hashes the repository of each mishap Seen line as the scan hashes one', () => {
  const root = mkdtempSync(join(tmpdir(), 'report-'));
  const mishaps = join(root, 'state', 'cedarloom', 'mishaps');
  mkdirSync(mishaps, { recursive: true });
  writeFileSync(join(mishaps, 'flaky-test.md'), '# Flaky test\n\n- Kind: failure\n- Status: new\n\n## Seen\n- 2026-11-01 [Acme/Widget] w: c\n- 2026-11-02 w: c\n');
  const r = spawnSync(process.execPath, [SCRIPT, '--since', 'all', '--hash-projects'], { env: { ...process.env, CLAUDE_CONFIG_DIR: FIXTURES, CODEX_HOME: join(FIXTURES, 'codex'), HOME: root, XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: join(root, 'config') }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout).mishaps.causes[0].places, [{ date: '2026-11-01', repo: 'b9d71e86eeaf' }, { date: '2026-11-02', repo: null }]);
});

test('report: prints the scan, mishaps, tasks and held starts', () => {
  const root = mkdtempSync(join(tmpdir(), 'report-'));
  const watcher = join(root, 'state', 'cedarloom', 'watcher');
  mkdirSync(watcher, { recursive: true });
  mkdirSync(join(root, 'config', 'cedarloom'), { recursive: true });
  writeFileSync(join(root, 'config', 'cedarloom', 'cedarloom.json'), JSON.stringify({}));
  writeFileSync(join(watcher, 'tasks.jsonl'), lines([
    failed('acme/widget', 8, '2026-11-01T10:00:00.000Z'),
    // An issue that closed while it waited in the queue is no worker's task: no row.
    { event: 'queued', at: '2026-11-01T08:00:00.000Z', repo: 'acme/widget', issue: 9, pr: null },
    { event: 'dequeued', at: '2026-11-01T09:00:00.000Z', repo: 'acme/widget', issue: 9, pr: 19, state: 'closed' },
  ]));
  const r = spawnSync(process.execPath, [SCRIPT, '--since', 'all'], { env: { ...process.env, CLAUDE_CONFIG_DIR: FIXTURES, CODEX_HOME: join(FIXTURES, 'codex'), HOME: root, XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: join(root, 'config') }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const data = JSON.parse(r.stdout);
  assert.deepEqual(Object.keys(data), ['scan', 'mishaps', 'tasks', 'held']);
  assert.equal(data.scan.since, null);
  assert.ok(data.scan.usage.some((row: { project: string }) => row.project === '-home-dev-alpha'), r.stdout);
  assert.deepEqual(data.tasks.map(({ day, outcome, repo, issue }: Record<string, unknown>) => ({ day, outcome, repo, issue })), [{ day: '2026-11-01', outcome: 'failed', repo: 'acme/widget', issue: 8 }]);
  assert.deepEqual(data.held, []);
});

// The data of a period with two merged issues: acme/widget#5 with its tokens known and a ready label 12 hours before its merge, and
// acme/tool#6, whose label events gh cannot read and whose tokens are unknown; and a watcher log with held starts.
function throughput() {
  const root = mkdtempSync(join(tmpdir(), 'report-'));
  const watcher = join(root, 'state', 'cedarloom', 'watcher');
  const bin = join(root, 'bin');
  mkdirSync(watcher, { recursive: true });
  mkdirSync(bin);
  mkdirSync(join(root, 'config', 'cedarloom'), { recursive: true });
  writeFileSync(join(root, 'config', 'cedarloom', 'cedarloom.json'), JSON.stringify({ labels: { ready: 'cl:ready-for-agent' } }));
  // gh prints what its --jq keeps of the issue events: each event's name, label, actor and time; issue 6 cannot be read.
  writeFileSync(join(bin, 'gh'), `#!${process.execPath}
const path = process.argv[3];
if (path === 'repos/acme/widget/issues/5/events') process.stdout.write([['labeled', 'bug', '2026-11-01T20:00:00Z'], ['labeled', 'CL:Ready-For-Agent', '2026-11-01T21:00:00Z'], ['labeled', 'cl:ready-for-agent', '2026-11-01T22:00:00Z'], ['labeled', 'cl:ready-for-agent', '2026-11-03T08:00:00Z']].map(([event, label, at]) => JSON.stringify({ event, label, actor: 'o', at }) + '\\n').join(''));
else { process.stderr.write('HTTP 404: Not Found'); process.exit(1); }
`, { mode: 0o755 });
  const tokens = (agent: string, model: string, account: string | null, input: number) => ({ agent, model, account, input_tokens: input, output_tokens: 10, cache_creation_input_tokens: 5, cache_read_input_tokens: 1000 });
  const job = (repo: string, issue: number, pr: number | null, at: string, spent: unknown) => ({ event: 'ended', at, repo, issue, pr, job: `j${issue}`, kind: 'build', start: '2026-11-02T08:00:00.000Z', outcome: null, sessionProvider: 'plain', agent: 'claude', tokens: spent });
  writeFileSync(join(watcher, 'tasks.jsonl'), lines([
    job('acme/widget', 5, 7, '2026-11-02T09:00:00.000Z', [tokens('claude', 'opus', 'a1', 100), tokens('claude', 'opus', 'b2', 200), tokens('codex', 'gpt-5', null, 50)]),
    { ...closed('acme/widget', 7, '2026-11-02T10:00:00.000Z'), issue: 5 },
    job('acme/tool', 6, 8, '2026-11-02T09:00:00.000Z', null),
    { ...closed('acme/tool', 8, '2026-11-02T11:00:00.000Z'), issue: 6 },
  ]));
  // acme/widget#5 is held twice for a Starts after line with other texts (one start), then again after its worker's start; its repository's
  // ready issues held twice for usage around that start; a start waits behind a paused-looking key and the agent is at its ceiling:
  // worker cap both; a follow-up waits for the load: machine.
  writeFileSync(join(watcher, 'watcher.log'), [
    '2026-11-02T09:00:00.000Z info acme/widget#5: not picked: blocked by #4, behind acme/widget#3',
    '2026-11-02T09:05:00.000Z info acme/widget ready issues: held: host: claude opus: limit 2, full; claude usage unknown (x); usage-5h: claude 5-hour room 40 points',
    '2026-11-02T09:10:00.000Z info acme/widget#5: not picked: starts after acme/widget#9 merges',
    '2026-11-02T09:12:00.000Z info acme/widget#5: not picked: starts after acme/widget#9 merges, behind acme/widget#4',
    '2026-11-02T09:20:00.000Z info acme/widget ready issues: picked #5',
    '2026-11-02T09:20:00.000Z info acme/widget#5: build worker 1234 started on feat/5-x',
    '2026-11-02T09:30:00.000Z info acme/widget ready issues: held: host: claude opus: limit 2; usage-7d: claude 7-day room 1 points',
    '2026-11-02T09:40:00.000Z info acme/widget#5: not picked: starts after acme/widget#9 merges',
    '2026-11-02T09:50:00.000Z info acme/paused-tools#2: not picked: it waits for room under the worker cap, behind acme/paused-tools#1',
    '2026-11-02T09:55:00.000Z info acme/tool ready issues: held: ceiling: ceiling 2; 2 worker jobs running',
    '2026-11-02T09:56:00.000Z info acme/tool#8: follow-up held: load: load 27.0 at or above 18 cores; 1 worker jobs running',
    '2026-11-02T09:57:00.000Z info acme/tool#9: wait: no valid verdicts at abc1234: a recheck of a.ts, b.ts, review follow-up held: ceiling: ceiling 2; 2 worker jobs running',
    '2026-11-03T09:10:00.000Z info acme/tool#6: not picked: blocked by #4',
    'not a log line',
  ].join('\n'));
  const env = { ...process.env, PATH: `${bin}${delimiter}${process.env['PATH']}`, CLAUDE_CONFIG_DIR: FIXTURES, CODEX_HOME: join(FIXTURES, 'codex'), HOME: root, XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: join(root, 'config') };
  const r = spawnSync(process.execPath, [SCRIPT, '--since', 'all'], { env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return { bin, env, data: JSON.parse(r.stdout) };
}

test('report: a merged issue gets its hours from the ready label, its tokens per agent and model, and the log its held starts per reason', () => {
  const { data } = throughput();
  // The last ready label before the merge at 10:00, in any case: 12 hours; cache reads and accounts left out of the tokens.
  assert.deepEqual(data.tasks.map(({ repo, lead, tokens }: Record<string, unknown>) => ({ repo, lead, tokens })), [
    { repo: 'acme/widget', lead: 12, tokens: [{ agent: 'claude', model: 'opus', tokens: 330 }, { agent: 'codex', model: 'gpt-5', tokens: 65 }] },
    { repo: 'acme/tool', lead: null, tokens: null },
  ]);
  assert.deepEqual(data.held, [{ reason: 'blocked', count: 2 }, { reason: 'machine', count: 1 }, { reason: 'starts after', count: 2 }, { reason: 'usage', count: 2 }, { reason: 'worker cap', count: 3 }]);
});

test('report: a ready label time read once is not read from GitHub again, and an unread one is', () => {
  const { bin, env } = throughput();
  writeFileSync(join(bin, 'gh'), `#!${process.execPath}\nprocess.stderr.write('HTTP 503: Service Unavailable'); process.exit(1);\n`, { mode: 0o755 });
  const r = spawnSync(process.execPath, [SCRIPT, '--since', 'all'], { env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout).tasks.map(({ repo, lead }: Record<string, unknown>) => ({ repo, lead })), [{ repo: 'acme/widget', lead: 12 }, { repo: 'acme/tool', lead: null }]);
  assert.match(r.stderr, /the ready label of 1 merged issues not read, .*acme\/tool#6: HTTP 503/);
});

test('report: the ready labels are read four at once, and --by reads none', () => {
  const root = mkdtempSync(join(tmpdir(), 'report-'));
  const watcher = join(root, 'state', 'cedarloom', 'watcher'), bin = join(root, 'bin'), calls = join(root, 'calls');
  for (const folder of [watcher, bin, calls, join(root, 'config')]) mkdirSync(folder, { recursive: true });
  writeFileSync(join(watcher, 'tasks.jsonl'), lines([1, 2, 3, 4].map((issue) => ({ ...closed('acme/widget', 10 + issue, '2026-11-02T10:00:00.000Z'), issue }))));
  // gh answers a call once four run, and fails it where they do not come.
  writeFileSync(join(bin, 'gh'), `#!${process.execPath}
const { readdirSync, writeFileSync } = require('node:fs');
writeFileSync(${JSON.stringify(calls)} + '/' + process.pid, '');
const end = Date.now() + 10_000;
const wait = () => {
  if (readdirSync(${JSON.stringify(calls)}).length >= 4) return console.log(JSON.stringify({ event: 'labeled', label: 'cl:ready-for-agent', actor: 'o', at: '2026-11-01T22:00:00Z' }));
  if (Date.now() > end) { console.error('alone'); process.exit(1); }
  setTimeout(wait, 20);
};
wait();
`, { mode: 0o755 });
  const env = { ...process.env, PATH: `${bin}${delimiter}${process.env['PATH']}`, CLAUDE_CONFIG_DIR: FIXTURES, CODEX_HOME: join(FIXTURES, 'codex'), HOME: root, XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: join(root, 'config') };
  const leads = (...args: string[]) => {
    const r = spawnSync(process.execPath, [SCRIPT, '--since', 'all', ...args], { env, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout).tasks.map((t: { lead: number | null }) => t.lead);
  };
  assert.deepEqual(leads('--by', 'model'), [null, null, null, null]);
  assert.deepEqual(readdirSync(calls), []);
  assert.deepEqual(leads(), [12, 12, 12, 12]);
});

test('context report: with monitor.context off the scan data holds no context list; on, it holds the startup, cache rewrite and tool result lists', () => {
  const root = mkdtempSync(join(tmpdir(), 'report-context-'));
  const config = (context: boolean) => {
    const home = mkdtempSync(join(root, 'config-'));
    mkdirSync(join(home, 'cedarloom'));
    writeFileSync(join(home, 'cedarloom', 'cedarloom.json'), JSON.stringify({ monitor: { context } }));
    return home;
  };
  const env = (home: string) => ({ ...process.env, CLAUDE_CONFIG_DIR: FIXTURES, CODEX_HOME: join(FIXTURES, 'codex'), HOME: root, XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: home });
  const off = spawnSync(process.execPath, [SCRIPT, '--since', 'all'], { env: env(config(false)), encoding: 'utf8' });
  assert.equal(off.status, 0, off.stderr);
  assert.deepEqual(Object.keys(JSON.parse(off.stdout).scan).filter((k) => ['startup', 'cache_rewrites', 'tool_results'].includes(k)), []);
  const on = spawnSync(process.execPath, [SCRIPT, '--since', 'all'], { env: env(config(true)), encoding: 'utf8' });
  assert.equal(on.status, 0, on.stderr);
  const scan = JSON.parse(on.stdout).scan;
  assert.deepEqual(['startup', 'cache_rewrites', 'tool_results'].map((k) => Array.isArray(scan[k])), [true, true, true]);
});

test('report: without the skills the mishap log is empty and a warning says so', () => {
  const root = mkdtempSync(join(tmpdir(), 'report-'));
  const r = spawnSync(process.execPath, [SCRIPT, '--since', 'all'], { env: { ...process.env, CEDARLOOM_SKILLS_DIR: join(root, 'absent'), CLAUDE_CONFIG_DIR: FIXTURES, CODEX_HOME: join(FIXTURES, 'codex'), HOME: root, XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: join(root, 'config') }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout).mishaps, { schema_version: 1, causes: [] });
  assert.match(r.stderr, /install the cedarloom-skills plugin/);
});
