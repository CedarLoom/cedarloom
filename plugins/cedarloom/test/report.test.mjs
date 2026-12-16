import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../monitor/report.mts', import.meta.url));
const FIXTURES = fileURLToPath(new URL('fixtures', import.meta.url));
// tasks.jsonl lines: a pull request of repo merged or closed at at, and a worker without one that ended at at.
const closed = (repo, pr, at, state = 'merged') => ({ event: 'closed', at, repo, issue: null, pr, state, pushed: at, opened: at, ci: [], reviews: [], questions: 0, owner: [] });
const failed = (repo, issue, at) => ({ event: 'ended', at, repo, issue, pr: null, job: `j${issue}`, kind: 'build', start: at, outcome: 'failed', sessionProvider: 'plain', agent: 'claude', tokens: 'unreadable' });
const lines = (events) => events.map((e) => `${JSON.stringify(e)}\n`).join('');

test('report: the data holds the scan and mishap data but none of the prompt text, paths or cause text in their sources', () => {
  const root = mkdtempSync(join(tmpdir(), 'report-'));
  const mishaps = join(root, 'state', 'cedarloom', 'mishaps');
  mkdirSync(mishaps, { recursive: true });
  mkdirSync(join(root, 'config', 'cedarloom'), { recursive: true });
  writeFileSync(join(root, 'config', 'cedarloom', 'cedarloom.json'), JSON.stringify({}));
  writeFileSync(join(mishaps, 'flaky-test.md'), '# Flaky test\n\n- When: 2026-11-01\n- Who: SECRET-WHO in /home/dev/alpha\n- Kind: failure\n- Cost: SECRET-COST\n- Status: accepted 2026-11-01\n\nSECRET-TEXT\n\n## Seen\n- 2026-11-01 SECRET-WHO: SECRET-COST\n');
  const r = spawnSync(process.execPath, [SCRIPT, '--since', 'all'], { env: { ...process.env, CLAUDE_CONFIG_DIR: FIXTURES, CODEX_HOME: join(FIXTURES, 'codex'), HOME: root, XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: join(root, 'config') }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /"project":"-home-dev-alpha"/);
  assert.match(r.stdout, /"slug":"flaky-test"/);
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
  writeFileSync(join(watcher, 'tasks.jsonl'), lines([failed('acme/widget', 8, '2026-11-01T10:00:00.000Z')]));
  const r = spawnSync(process.execPath, [SCRIPT, '--since', 'all'], { env: { ...process.env, CLAUDE_CONFIG_DIR: FIXTURES, CODEX_HOME: join(FIXTURES, 'codex'), HOME: root, XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: join(root, 'config') }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const data = JSON.parse(r.stdout);
  assert.deepEqual(Object.keys(data), ['scan', 'mishaps', 'tasks', 'held']);
  assert.equal(data.scan.since, null);
  assert.ok(data.scan.usage.some((row) => row.project === '-home-dev-alpha'), r.stdout);
  assert.deepEqual(data.tasks.map(({ day, outcome, repo, issue }) => ({ day, outcome, repo, issue })), [{ day: '2026-11-01', outcome: 'failed', repo: 'acme/widget', issue: 8 }]);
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
  writeFileSync(join(root, 'config', 'cedarloom', 'cedarloom.json'), JSON.stringify({ readyIssues: { label: 'cl:ready-for-agent' } }));
  // gh prints what its --jq keeps of the issue events: each event's name, label, actor and time; issue 6 cannot be read.
  writeFileSync(join(bin, 'gh'), `#!${process.execPath}
const path = process.argv[3];
if (path === 'repos/acme/widget/issues/5/events') process.stdout.write([['labeled', 'bug', '2026-11-01T20:00:00Z'], ['labeled', 'CL:Ready-For-Agent', '2026-11-01T21:00:00Z'], ['labeled', 'cl:ready-for-agent', '2026-11-01T22:00:00Z'], ['labeled', 'cl:ready-for-agent', '2026-11-03T08:00:00Z']].map(([event, label, at]) => JSON.stringify({ event, label, actor: 'o', at }) + '\\n').join(''));
else { process.stderr.write('HTTP 404: Not Found'); process.exit(1); }
`, { mode: 0o755 });
  const tokens = (agent, model, account, input) => ({ agent, model, account, input_tokens: input, output_tokens: 10, cache_creation_input_tokens: 5, cache_read_input_tokens: 1000 });
  const job = (repo, issue, pr, at, spent) => ({ event: 'ended', at, repo, issue, pr, job: `j${issue}`, kind: 'build', start: '2026-11-02T08:00:00.000Z', outcome: null, sessionProvider: 'plain', agent: 'claude', tokens: spent });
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
    '2026-11-03T09:10:00.000Z info acme/tool#6: not picked: blocked by #4',
    'not a log line',
  ].join('\n'));
  const env = { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, CLAUDE_CONFIG_DIR: FIXTURES, CODEX_HOME: join(FIXTURES, 'codex'), HOME: root, XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: join(root, 'config') };
  const r = spawnSync(process.execPath, [SCRIPT, '--since', 'all'], { env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return { bin, env, data: JSON.parse(r.stdout) };
}

test('report: a merged issue gets its hours from the ready label, its tokens per agent and model, and the log its held starts per reason', () => {
  const { data } = throughput();
  // The last ready label before the merge at 10:00, in any case: 12 hours; cache reads and accounts left out of the tokens.
  assert.deepEqual(data.tasks.map(({ repo, lead, tokens }) => ({ repo, lead, tokens })), [
    { repo: 'acme/widget', lead: 12, tokens: [{ agent: 'claude', model: 'opus', tokens: 330 }, { agent: 'codex', model: 'gpt-5', tokens: 65 }] },
    { repo: 'acme/tool', lead: null, tokens: null },
  ]);
  assert.deepEqual(data.held, [{ reason: 'blocked', count: 2 }, { reason: 'machine', count: 1 }, { reason: 'starts after', count: 2 }, { reason: 'usage', count: 2 }, { reason: 'worker cap', count: 2 }]);
});

test('report: a ready label time read once is not read from GitHub again, and an unread one is', () => {
  const { bin, env } = throughput();
  writeFileSync(join(bin, 'gh'), `#!${process.execPath}\nprocess.stderr.write('HTTP 503: Service Unavailable'); process.exit(1);\n`, { mode: 0o755 });
  const r = spawnSync(process.execPath, [SCRIPT, '--since', 'all'], { env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout).tasks.map(({ repo, lead }) => ({ repo, lead })), [{ repo: 'acme/widget', lead: 12 }, { repo: 'acme/tool', lead: null }]);
  assert.match(r.stderr, /the ready label of 1 merged issues not read, .*acme\/tool#6: HTTP 503/);
});

test('report call tokens: attributes tool turn splits, subagent transcripts and active skill turns across agents', () => {
  const root = mkdtempSync(join(tmpdir(), 'report-call-tokens-'));
  mkdirSync(join(root, 'config', 'cedarloom'), { recursive: true });
  writeFileSync(join(root, 'config', 'cedarloom', 'cedarloom.json'), JSON.stringify({ monitor: { scripts: true } }));
  // Claude: multi-line turn splits tokens across 2 tool calls; subagent matched by toolUseResult.agentId and by .meta.json;
  // skill stays active until the next skill load or a real user prompt.
  const claudeDir = join(root, 'claude', 'projects', '-w-alpha');
  mkdirSync(join(claudeDir, 's1', 'subagents'), { recursive: true });
  writeFileSync(join(claudeDir, 's1.jsonl'), lines([
    { type: 'user', timestamp: '2026-12-01T08:00:00.000Z', message: { role: 'user', content: '<command-name>/deploy</command-name>' } },
    { type: 'user', isMeta: true, timestamp: '2026-12-01T08:00:01.000Z', message: { role: 'user', content: [{ type: 'text', text: 'Base directory for this skill: /p/skills/deploy' }] } },
    { type: 'assistant', timestamp: '2026-12-01T08:01:00.000Z', message: { id: 'm1', model: 'claude-opus-5-5', content: [{ type: 'thinking', thinking: 't' }], usage: { input_tokens: 101, output_tokens: 11, cache_creation_input_tokens: 5, cache_read_input_tokens: 201 } } },
    { type: 'assistant', timestamp: '2026-12-01T08:01:01.000Z', message: { id: 'm1', model: 'claude-opus-5-5', content: [{ type: 'tool_use', id: 'tu1', name: 'Bash', input: { command: 'ls' } }], usage: { input_tokens: 101, output_tokens: 11, cache_creation_input_tokens: 5, cache_read_input_tokens: 201 } } },
    { type: 'assistant', timestamp: '2026-12-01T08:01:02.000Z', message: { id: 'm1', model: 'claude-opus-5-5', content: [{ type: 'tool_use', id: 'tu2', name: 'Read', input: { file_path: '/p/skills/tdd/SKILL.md' } }], usage: { input_tokens: 101, output_tokens: 11, cache_creation_input_tokens: 5, cache_read_input_tokens: 201 } } },
    { type: 'user', timestamp: '2026-12-01T08:01:03.000Z', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu1', content: 'ok' }, { type: 'tool_result', tool_use_id: 'tu2', content: 'ok' }] } },
    { type: 'assistant', timestamp: '2026-12-01T08:02:00.000Z', message: { id: 'm2', model: 'claude-opus-5-5', content: [{ type: 'tool_use', id: 'tu3', name: 'Agent', input: { subagent_type: 'Explore' } }, { type: 'tool_use', id: 'tu4', name: 'Agent', input: { subagent_type: 'Review' } }], usage: { input_tokens: 40, output_tokens: 10, cache_creation_input_tokens: 0, cache_read_input_tokens: 100 } } },
    { type: 'user', timestamp: '2026-12-01T08:02:30.000Z', toolUseResult: { agentId: 'a1' }, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu3', content: 'done' }] } },
    { type: 'user', timestamp: '2026-12-01T08:02:31.000Z', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu4', content: 'done' }] } },
    { type: 'user', timestamp: '2026-12-01T08:03:00.000Z', message: { role: 'user', content: 'next prompt' } },
    { type: 'assistant', timestamp: '2026-12-01T08:04:00.000Z', message: { id: 'm3', model: 'claude-opus-5-5', content: [{ type: 'tool_use', id: 'tu5', name: 'Bash', input: { command: 'pwd' } }], usage: { input_tokens: 10, output_tokens: 4, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } } },
  ]));
  writeFileSync(join(claudeDir, 's1', 'subagents', 'agent-a1.jsonl'), lines([
    { type: 'assistant', isSidechain: true, timestamp: '2026-12-01T08:02:10.000Z', message: { id: 'ms1', model: 'claude-haiku-5', content: [{ type: 'tool_use', id: 'tus1', name: 'Grep', input: { pattern: 'x' } }], usage: { input_tokens: 30, output_tokens: 6, cache_creation_input_tokens: 2, cache_read_input_tokens: 50 } } },
  ]));
  writeFileSync(join(claudeDir, 's1', 'subagents', 'agent-a2.meta.json'), JSON.stringify({ agentType: 'Review', toolUseId: 'tu4' }));
  writeFileSync(join(claudeDir, 's1', 'subagents', 'agent-a2.jsonl'), lines([
    { type: 'assistant', isSidechain: true, timestamp: '2026-12-01T08:02:11.000Z', message: { id: 'ms2', model: 'claude-haiku-5', content: [], usage: { input_tokens: 12, output_tokens: 3, cache_creation_input_tokens: 0, cache_read_input_tokens: 10 } } },
  ]));
  // Codex: tool calls before token_usage_record, subagent rollout with agent_role.
  const codexDir = join(root, 'codex', 'sessions', '2026', '12', '01');
  mkdirSync(codexDir, { recursive: true });
  writeFileSync(join(codexDir, 'rollout-1.jsonl'), lines([
    { timestamp: '2026-12-01T09:00:00Z', type: 'session_meta', payload: { id: 'c1', cwd: '/w/alpha' } },
    { timestamp: '2026-12-01T09:00:01Z', type: 'response_item', payload: { type: 'custom_tool_call', call_id: 'cc1', name: 'exec', input: 'ls' } },
    { timestamp: '2026-12-01T09:00:02Z', type: 'response_item', payload: { type: 'function_call', call_id: 'cc2', name: 'spawn_agent', arguments: '{"agent_type":"reviewer"}' } },
    { timestamp: '2026-12-01T09:00:03Z', type: 'token_usage_record', payload: { response_id: 'r1', model: 'gpt-6.2-sol', usage: { input_tokens: 90, cached_input_tokens: 40, cache_write_input_tokens: 10, output_tokens: 9 } } },
  ]));
  writeFileSync(join(codexDir, 'rollout-2.jsonl'), lines([
    { timestamp: '2026-12-01T09:00:04Z', type: 'session_meta', payload: { id: 'c2', cwd: '/w/alpha', source: { subagent: { thread_spawn: { parent_thread_id: 'c1', agent_role: 'reviewer' } } } } },
    { timestamp: '2026-12-01T09:00:05Z', type: 'token_usage_record', payload: { response_id: 'r2', model: 'gpt-6.2-sol', usage: { input_tokens: 25, cached_input_tokens: 5, cache_write_input_tokens: 0, output_tokens: 4 } } },
  ]));
  // Antigravity: PLANNER_RESPONSE split and child subagent conversation linked by conversationId.
  const ag = join(root, '.gemini', 'antigravity-cli');
  mkdirSync(join(ag, 'brain', 'ag-parent', '.system_generated', 'logs'), { recursive: true });
  mkdirSync(join(ag, 'brain', 'ag-child', '.system_generated', 'logs'), { recursive: true });
  mkdirSync(join(ag, 'conversations'), { recursive: true });
  for (const id of ['ag-parent', 'ag-child']) {
    const db = new DatabaseSync(join(ag, 'conversations', `${id}.db`));
    db.exec('CREATE TABLE trajectory_metadata_blob (id text, data blob)');
    db.prepare("INSERT INTO trajectory_metadata_blob VALUES ('main', ?)").run(Buffer.concat([Buffer.from([0x0a, 0x0f]), Buffer.from('file:///w/alpha')]));
    db.close();
  }
  writeFileSync(join(ag, 'brain', 'ag-parent', '.system_generated', 'logs', 'transcript_full.jsonl'), lines([
    { type: 'PLANNER_RESPONSE', created_at: '2026-12-01T10:00:00Z', model: 'gemini-4-neon-high', input_tokens: 15, output_tokens: 5, cache_read_tokens: 60, tool_calls: [{ name: 'invoke_subagent', args: { TypeName: 'research' } }] },
    { type: 'GENERIC', status: 'DONE', created_at: '2026-12-01T10:00:01Z', content: '  "conversationId": "ag-child",' },
  ]));
  writeFileSync(join(ag, 'brain', 'ag-child', '.system_generated', 'logs', 'transcript_full.jsonl'), lines([
    { type: 'PLANNER_RESPONSE', created_at: '2026-12-01T10:00:02Z', model: 'gemini-4-neon-high', input_tokens: 80, output_tokens: 14, cache_read_tokens: 120, tool_calls: [] },
  ]));
  const r = spawnSync(process.execPath, [SCRIPT, '--since', 'all'], { env: { ...process.env, CLAUDE_CONFIG_DIR: join(root, 'claude'), CODEX_HOME: join(root, 'codex'), HOME: root, XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: join(root, 'config') }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const { scan } = JSON.parse(r.stdout);
  assert.equal(scan.schema_version, 10);
  const by = (agent, kind, name) => {
    const row = scan.calls.find((c) => c.agent === agent && c.kind === kind && c.name === name);
    assert.ok(row, `${agent} ${kind} ${name} missing`);
    return [row.input_tokens, row.output_tokens, row.cache_creation_input_tokens, row.cache_read_input_tokens];
  };
  // Claude: m1 (101/11/5/201) splits 51/6/3/101 to Bash and 50/5/2/100 to Read; m3 adds 10/4/0/0 to Bash.
  assert.deepEqual(by('claude', 'tool', 'Bash'), [61, 10, 3, 101]);
  assert.deepEqual(by('claude', 'tool', 'Read'), [50, 5, 2, 100]);
  assert.deepEqual(by('claude', 'tool', 'Agent'), [40, 10, 0, 100]);
  assert.deepEqual(by('claude', 'tool', 'Grep'), [30, 6, 2, 50]);
  // Claude subagents get their own transcripts' tokens, not the parent turn's.
  assert.deepEqual(by('claude', 'subagent', 'Explore'), [30, 6, 2, 50]);
  assert.deepEqual(by('claude', 'subagent', 'Review'), [12, 3, 0, 10]);
  // Claude skills: deploy got m1; tdd took over after m1 and got m2; next user prompt ended tdd before m3.
  assert.deepEqual(by('claude', 'skill', 'deploy'), [101, 11, 5, 201]);
  assert.deepEqual(by('claude', 'skill', 'tdd'), [40, 10, 0, 100]);
  // Codex: r1 (net 40/9/10/40) splits 20/5/5/20 to exec and 20/4/5/20 to spawn_agent; reviewer subagent gets r2 (20/4/0/5).
  assert.deepEqual(by('codex', 'tool', 'exec'), [20, 5, 5, 20]);
  assert.deepEqual(by('codex', 'tool', 'spawn_agent'), [20, 4, 5, 20]);
  assert.deepEqual(by('codex', 'subagent', 'reviewer'), [20, 4, 0, 5]);
  // Antigravity: research subagent gets child conversation's tokens (80/14/0/120).
  assert.deepEqual(by('antigravity', 'tool', 'invoke_subagent'), [15, 5, 0, 60]);
  assert.deepEqual(by('antigravity', 'subagent', 'research'), [80, 14, 0, 120]);
});

test('report call tokens: preserves mid-turn shares across --since, ignores failed skill loads and checkpoints, and splits multi-day Codex spawns', () => {
  const root = mkdtempSync(join(tmpdir(), 'report-call-edge-'));
  mkdirSync(join(root, 'config', 'cedarloom'), { recursive: true });
  writeFileSync(join(root, 'config', 'cedarloom', 'cedarloom.json'), JSON.stringify({ monitor: { scripts: true } }));
  const claudeDir = join(root, 'claude', 'projects', '-w-edge');
  mkdirSync(claudeDir, { recursive: true });
  writeFileSync(join(claudeDir, 's1.jsonl'), lines([
    { type: 'user', timestamp: '2026-12-01T08:00:00.000Z', message: { role: 'user', content: '<command-name>/alpha</command-name>' } },
    { type: 'user', isMeta: true, timestamp: '2026-12-01T08:00:01.000Z', message: { role: 'user', content: [{ type: 'text', text: 'Base directory for this skill: /p/skills/alpha' }] } },
    { type: 'assistant', timestamp: '2026-12-01T08:01:01.000Z', message: { id: 'm1', model: 'claude-opus-5-5', content: [{ type: 'tool_use', id: 'tu1', name: 'Bash', input: { command: 'ls' } }], usage: { input_tokens: 101, output_tokens: 11, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } } },
    { type: 'assistant', timestamp: '2026-12-01T08:01:02.000Z', message: { id: 'm1', model: 'claude-opus-5-5', content: [{ type: 'tool_use', id: 'tu2', name: 'Read', input: { file_path: '/p/skills/broken/SKILL.md' } }], usage: { input_tokens: 101, output_tokens: 11, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } } },
    { type: 'user', timestamp: '2026-12-01T08:01:03.000Z', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu1', content: 'ok' }, { type: 'tool_result', tool_use_id: 'tu2', is_error: true, content: 'missing' }] } },
    { type: 'assistant', timestamp: '2026-12-01T08:02:00.000Z', message: { id: 'm2', model: 'claude-opus-5-5', content: [{ type: 'tool_use', id: 'tu3', name: 'Bash', input: { command: 'pwd' } }], usage: { input_tokens: 20, output_tokens: 4, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } } },
  ]));
  const codexDir = join(root, 'codex', 'sessions', '2026', '12', '01');
  mkdirSync(codexDir, { recursive: true });
  writeFileSync(join(codexDir, 'rollout-1.jsonl'), lines([
    { timestamp: '2026-12-01T09:00:00Z', type: 'session_meta', payload: { id: 'c1', cwd: '/w/edge' } },
    { timestamp: '2026-12-01T09:00:01Z', type: 'response_item', payload: { type: 'function_call', call_id: 'cc1', name: 'spawn_agent', arguments: '{"agent_type":"reviewer"}' } },
    { timestamp: '2026-12-02T09:00:01Z', type: 'response_item', payload: { type: 'function_call', call_id: 'cc2', name: 'spawn_agent', arguments: '{"agent_type":"reviewer"}' } },
  ]));
  writeFileSync(join(codexDir, 'rollout-2.jsonl'), lines([
    { timestamp: '2026-12-01T09:00:02Z', type: 'session_meta', payload: { id: 'c2', cwd: '/w/edge', source: { subagent: { thread_spawn: { parent_thread_id: 'c1', agent_role: 'reviewer' } } } } },
    { timestamp: '2026-12-01T09:00:03Z', type: 'token_usage_record', payload: { response_id: 'r1', model: 'gpt-6.2-sol', usage: { input_tokens: 20, output_tokens: 2 } } },
  ]));
  writeFileSync(join(codexDir, 'rollout-3.jsonl'), lines([
    { timestamp: '2026-12-02T09:00:02Z', type: 'session_meta', payload: { id: 'c3', cwd: '/w/edge', source: { subagent: { thread_spawn: { parent_thread_id: 'c1', agent_role: 'reviewer' } } } } },
    { timestamp: '2026-12-02T09:00:03Z', type: 'token_usage_record', payload: { response_id: 'r2', model: 'gpt-6.2-sol', usage: { input_tokens: 30, output_tokens: 3 } } },
  ]));
  const ag = join(root, '.gemini', 'antigravity-cli');
  mkdirSync(join(ag, 'brain', 'ag1', '.system_generated', 'logs'), { recursive: true });
  mkdirSync(join(ag, 'conversations'), { recursive: true });
  const db = new DatabaseSync(join(ag, 'conversations', 'ag1.db'));
  db.exec('CREATE TABLE trajectory_metadata_blob (id text, data blob)');
  db.prepare("INSERT INTO trajectory_metadata_blob VALUES ('main', ?)").run(Buffer.concat([Buffer.from([0x0a, 0x0e]), Buffer.from('file:///w/edge')]));
  db.close();
  writeFileSync(join(ag, 'brain', 'ag1', '.system_generated', 'logs', 'transcript_full.jsonl'), lines([
    { type: 'PLANNER_RESPONSE', created_at: '2026-12-01T10:00:00Z', model: 'gemini-4-neon-high', input_tokens: 10, output_tokens: 2, tool_calls: [{ name: 'read_file', args: { Path: '/p/skills/good/SKILL.md' } }] },
    { type: 'GENERIC', status: 'DONE', created_at: '2026-12-01T10:00:01Z', content: 'ok' },
    { type: 'PLANNER_RESPONSE', created_at: '2026-12-01T10:00:02Z', model: 'gemini-4-neon-high', input_tokens: 12, output_tokens: 3, tool_calls: [{ name: 'read_file', args: { Path: '/p/skills/bad/SKILL.md' } }] },
    { type: 'GENERIC', status: 'ERROR', created_at: '2026-12-01T10:00:03Z', content: 'enoent' },
    { type: 'CHECKPOINT', created_at: '2026-12-01T10:00:04Z', input_tokens: 99, output_tokens: 9 },
    { type: 'PLANNER_RESPONSE', created_at: '2026-12-01T10:00:05Z', model: 'gemini-4-neon-high', input_tokens: 14, output_tokens: 4, tool_calls: [] },
  ]));
  const env = { ...process.env, CLAUDE_CONFIG_DIR: join(root, 'claude'), CODEX_HOME: join(root, 'codex'), HOME: root, XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: join(root, 'config') };
  // Mid-turn cutoff: Read keeps its 50-token share even though Bash (08:01:01) is before --since.
  const cut = spawnSync(process.execPath, [SCRIPT, '--since', '2026-12-01T08:01:02.000Z'], { env, encoding: 'utf8' });
  assert.equal(cut.status, 0, cut.stderr);
  const cutRead = JSON.parse(cut.stdout).scan.calls.find((c) => c.agent === 'claude' && c.name === 'Read');
  assert.deepEqual([cutRead.input_tokens, cutRead.output_tokens], [50, 5]);
  // Full run: failed skill load keeps alpha/good active, checkpoint excluded from good, Codex spawns split per day.
  const full = spawnSync(process.execPath, [SCRIPT, '--since', 'all'], { env, encoding: 'utf8' });
  assert.equal(full.status, 0, full.stderr);
  const { scan } = JSON.parse(full.stdout);
  const callTokens = (agent, kind, name) => scan.calls.find((c) => c.agent === agent && c.kind === kind && c.name === name)?.input_tokens;
  assert.equal(callTokens('claude', 'skill', 'alpha'), 121);
  assert.equal(callTokens('claude', 'skill', 'broken'), 0);
  assert.equal(callTokens('antigravity', 'skill', 'good'), 26);
  assert.equal(callTokens('antigravity', 'skill', 'bad'), 0);
  const codexDays = scan.usage.filter((u) => u.agent === 'codex' && u.kind === 'subagent' && u.name === 'reviewer').map((u) => [u.day, u.input_tokens]);
  assert.deepEqual(codexDays, [['2026-12-01', 20], ['2026-12-02', 30]]);
});

test('report call sessions: counts distinct sessions across days and reports latest last_used time', () => {
  const root = mkdtempSync(join(tmpdir(), 'report-call-sessions-'));
  mkdirSync(join(root, 'config', 'cedarloom'), { recursive: true });
  writeFileSync(join(root, 'config', 'cedarloom', 'cedarloom.json'), JSON.stringify({ monitor: { scripts: true } }));
  const claudeDir = join(root, 'claude', 'projects', '-w-beta');
  mkdirSync(claudeDir, { recursive: true });
  const call = (id, ts, tool) => ({ type: 'assistant', timestamp: ts, message: { id, model: 'claude-opus-5-5', content: [{ type: 'tool_use', id: `tu-${id}`, name: tool, input: {} }], usage: { input_tokens: 10, output_tokens: 2, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } } });
  // Session s1 uses Bash across two days (1 session, 2 calls) and Read once; session s2 uses Bash once later.
  writeFileSync(join(claudeDir, 's1.jsonl'), lines([
    call('m1', '2026-12-01T10:00:00.000Z', 'Bash'),
    call('m2', '2026-12-02T11:30:00.000Z', 'Bash'),
    call('m3', '2026-12-01T10:05:00.000Z', 'Read'),
  ]));
  writeFileSync(join(claudeDir, 's2.jsonl'), lines([
    call('m4', '2026-12-03T15:45:00.000Z', 'Bash'),
  ]));
  const r = spawnSync(process.execPath, [SCRIPT, '--since', 'all'], { env: { ...process.env, CLAUDE_CONFIG_DIR: join(root, 'claude'), CODEX_HOME: join(root, 'none'), HOME: root, XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: join(root, 'config') }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const { calls } = JSON.parse(r.stdout).scan;
  assert.deepEqual(
    calls.map(({ kind, name, count, sessions, last_used }) => ({ kind, name, count, sessions, last_used })),
    [
      { kind: 'tool', name: 'Bash', count: 3, sessions: 2, last_used: '2026-12-03T15:45:00.000Z' },
      { kind: 'tool', name: 'Read', count: 1, sessions: 1, last_used: '2026-12-01T10:05:00.000Z' },
    ],
  );
});
