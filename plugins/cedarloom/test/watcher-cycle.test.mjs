import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

// One state folder per test file: the watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'watcher-cycle-'));
process.env.XDG_STATE_HOME = join(root, 'state');
const dir = join(root, 'state', 'cedarloom', 'watcher');
mkdirSync(dir, { recursive: true });
Object.assign(process.env, { HOME: join(root, 'home'), XDG_DATA_HOME: join(root, 'data'), CLAUDE_CONFIG_DIR: join(root, 'claude') });
// gh finds no pull request on any branch, and no issue a coordinator left unfinished.
const bin = join(root, 'bin');
mkdirSync(bin);
writeFileSync(join(bin, 'gh'), `#!/bin/sh\ncase "$*" in "api graphql"*) echo '{"data":{"repository":{"issue":null}}}' ;; "api user"*) echo me ;; *) echo '[]' ;; esac\n`, { mode: 0o755 });
process.env.PATH = `${bin}:${process.env.PATH}`;
// A runtime adapter: each job ended done, the failed one apart; the workers of /w/job-s and /w/job-e worked in those folders.
const adapter = join(root, 'adapter.mjs');
writeFileSync(adapter, `const [cmd, id] = process.argv.slice(2);
console.log(JSON.stringify(cmd === 'status' ? { job: id, status: id === 'failed' ? 'failed' : 'done', result: null, branch: 'fix/1-x', ...(id === 'failed' ? { worktree: '/w/job-s' } : id === 'exited' ? { worktree: '/w/job-e' } : {}) } : { job: id, stopped: true, removed: true, kept: [] }));
`);
mkdirSync(join(process.env.XDG_CONFIG_HOME, 'cedarloom'), { recursive: true });
writeFileSync(join(process.env.XDG_CONFIG_HOME, 'cedarloom', 'cedarloom.json'), JSON.stringify({ runtime: adapter, features: { monitor: true }, watch: { repos: {} } }));
const memory = () => ({ scoped: new Map(), seen: new Map(), green: new Map(), labelled: new Set(), alerted: new Map(), issuesRead: new Map(), discovered: new Map(), unanswered: new Map(), readyLabelled: new Set(), labelers: new Map(), red: new Map(), empty: new Set(), reviewsAsked: new Map(), prFiles: new Map(), refused: new Set(), machine: { incident: null } });
const { cycle } = await import('../watcher/cedarloom.mts');
// One poll over jobs, and the ended events it wrote, without their time.
const poll = (jobs) => {
  writeFileSync(join(dir, 'jobs.json'), JSON.stringify(jobs));
  writeFileSync(join(dir, 'tasks.jsonl'), '');
  const log = console.log;
  console.log = () => {};
  try { cycle(memory()); } finally { console.log = log; }
  return readFileSync(join(dir, 'tasks.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((l) => { const { at, ...event } = JSON.parse(l); assert.ok(at); return event; });
};
const started = new Date(Date.now() - 3_600_000).toISOString();

test('watcher: a job whose job folder is gone leaves jobs.json after its task event', () => {
  // A coordinator's worker, tracked by its branch, whose job folder in plain-adapter/ a clean-up removed.
  const job = { job: '0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d', runtime: 'plain', repo: 'o/r', branch: 'fix/1-x', issue: 1, started: '2026-12-07T10:00:00Z' };
  // Its task keeps its end: it failed, with no worktree to read tokens from.
  assert.deepEqual(poll([job]), [{ event: 'ended', repo: 'o/r', issue: 1, pr: null, job: job.job, kind: 'build', start: job.started, exitAt: null, outcome: 'failed', runtime: 'plain', host: null, model: null, effort: null, tokens: null, sessions: null, calls: null }]);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'jobs.json'), 'utf8')), []);
});

test("watcher: ended names host and model of a coordinator's worker as its .job file names them, and the coordinator's own", () => {
  mkdirSync(join(root, 'state', 'cedarloom', 'coordinate'), { recursive: true });
  writeFileSync(join(root, 'state', 'cedarloom', 'coordinate', 'o-r-1.job'), JSON.stringify({ job: 'w1', runtime: adapter, host: 'codex', model: 'gpt-5.5', effort: 'xhigh' }));
  const coordinator = { job: 'c1', runtime: adapter, repo: 'o/r', branch: 'cedarloom/coordinate-1', issues: [1], ready: 'ready', started, host: 'claude', model: 'opus', effort: 'high' };
  const ended = { event: 'ended', repo: 'o/r', pr: null, start: started, exitAt: null, runtime: 'other', tokens: null, sessions: null, calls: null };
  assert.deepEqual(poll([coordinator]), [
    { ...ended, issue: 1, job: 'w1', kind: 'build', outcome: 'failed', host: 'codex', model: 'gpt-5.5', effort: 'xhigh' },
    { ...ended, issue: null, job: 'c1', kind: 'coordinator', outcome: null, host: 'claude', model: 'opus', effort: 'high' },
  ]);
});

test('watcher: a scheduled run ended done writes its ended event with kind schedule', () => {
  const run = { job: 'r1', runtime: adapter, repo: 'o/r', branch: 'cedarloom/scout', schedule: 'scout', started, host: 'claude', model: 'sonnet' };
  assert.deepEqual(poll([run]), [{ event: 'ended', repo: 'o/r', issue: null, pr: null, job: 'r1', kind: 'schedule', start: started, exitAt: null, outcome: null, runtime: 'other', host: 'claude', model: 'sonnet', effort: null, tokens: null, sessions: null, calls: null }]);
});

test('watcher: ended names sessions of its worktree with their tokens', () => {
  const folder = join(root, 'claude', 'projects', '-w-job-s');
  mkdirSync(folder, { recursive: true });
  const reply = (id) => JSON.stringify({ cwd: '/w/job-s', timestamp: new Date().toISOString(), type: 'assistant', message: { id, model: 'claude-opus-5-5', content: [], usage: { input_tokens: 10, output_tokens: 1 } } });
  writeFileSync(join(folder, 's1.jsonl'), `${reply('m1')}\n`);
  writeFileSync(join(folder, 's2.jsonl'), `${reply('m2')}\n`);
  // An interrupted turn: a tool call under the <synthetic> model, which used no tokens.
  writeFileSync(join(folder, 's3.jsonl'), `${JSON.stringify({ cwd: '/w/job-s', timestamp: new Date().toISOString(), type: 'assistant', message: { id: 'm3', model: '<synthetic>', content: [{ type: 'tool_use', id: 't3', name: 'Bash', input: {} }], usage: { input_tokens: 0, output_tokens: 0 } } })}\n`);
  const [event] = poll([{ job: 'failed', runtime: adapter, repo: 'o/r', branch: 'fix/1-x', issue: 1, started, host: 'claude' }]);
  assert.deepEqual([event.sessions, event.tokens], [['s1', 's2', 's3'], [{ host: 'claude', model: 'claude-opus-5-5', account: null, subagent: false, input_tokens: 20, output_tokens: 2, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }]]);
});

test('watcher: ended keeps exit time, the newest transcript write, not the poll that found it', () => {
  const folder = join(root, 'claude', 'projects', '-w-job-e');
  mkdirSync(folder, { recursive: true });
  // The config folders are read from HOME, which must exist.
  mkdirSync(process.env.HOME, { recursive: true });
  const exit = new Date(Date.parse(started) + 600_000);
  exit.setMilliseconds(0);
  writeFileSync(join(folder, 's1.jsonl'), '\n');
  utimesSync(join(folder, 's1.jsonl'), exit, exit);
  const [event] = poll([{ job: 'exited', runtime: adapter, repo: 'o/r', branch: 'fix/1-x', issue: 1, started }]);
  assert.equal(event.exitAt, exit.toISOString());
});
