import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { initRepo } from '../../shared/test/git-repo.mts';

const IMPROVE = fileURLToPath(new URL('../src/improve.mts', import.meta.url));
const WINDOW = { since: '2026-11-01T00:00:00.000Z', until: '2026-11-08T00:00:00.000Z' };
const FAILURES = {
  window: WINDOW,
  failures: [
    { run: 'acme/widget#1', source: 'job', repo: 'acme/widget', pr: 1, outcome: 'failed' },
    { run: 'acme/widget#2', source: 'job', repo: 'acme/widget', pr: 2, outcome: 'failed' },
  ],
};

function setup(config: object, { failures = FAILURES, cwd, extraEnv = {} }: { failures?: object; cwd?: string; extraEnv?: NodeJS.ProcessEnv } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'improve-group-'));
  const bin = join(home, 'bin');
  mkdirSync(join(home, 'config', 'cedarloom'), { recursive: true });
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(home, 'config', 'cedarloom', 'cedarloom.json'), JSON.stringify({ features: { kaizen: true }, ...config }));
  const failuresFile = join(home, 'failures.json');
  writeFileSync(failuresFile, JSON.stringify(failures));
  const env = { ...process.env, XDG_CONFIG_HOME: join(home, 'config'), XDG_STATE_HOME: join(home, 'state'), CLAUDE_CONFIG_DIR: join(home, 'claude'), PATH: `${bin}:${process.env['PATH']}`, ...extraEnv };
  const run = (...args: string[]) => spawnSync(process.execPath, [IMPROVE, ...args], { ...(cwd ? { cwd } : {}), env, encoding: 'utf8' });
  const rows = () => readFileSync(join(home, 'state', 'cedarloom', 'improvements.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  return { home, bin, failuresFile, run, rows };
}

test('kaizen group child run: runs the improve role on claude or codex in an empty folder and records tokens', () => {
  const expectedCause = { cause: 'skipped gate', surface: 'skills/workflow/SKILL.md', runs: ['acme/widget#1', 'acme/widget#2'], rule: null, step: null, moment: { session: null, quote: 'failed' }, change: 'require running the gate before push' };

  // Claude Code candidate on models.improve.
  const claude = setup({ models: { improve: [{ agent: 'claude', model: 'sonnet', effort: 'high' }] } });
  const claudeSeen = join(claude.home, 'seen.json');
  writeFileSync(join(claude.bin, 'claude'), `#!${process.execPath}
const fs = require('node:fs');
const prompt = fs.readFileSync(0, 'utf8');
fs.writeFileSync(${JSON.stringify(claudeSeen)}, JSON.stringify({ args: process.argv.slice(2), cwdEntries: fs.readdirSync(process.cwd()), hasRun: prompt.includes('acme/widget#1'), hasSurface: prompt.includes('=== skills/workflow/SKILL.md ===') }));
console.log(JSON.stringify({ type: 'result', result: ${JSON.stringify(JSON.stringify([expectedCause]))}, usage: { input_tokens: 4200, output_tokens: 180, cache_creation_input_tokens: 500, cache_read_input_tokens: 9000 } }));
`, { mode: 0o755 });

  const grouped = claude.run('group', claude.failuresFile);
  assert.equal(grouped.status, 0, grouped.stderr);
  assert.deepEqual(JSON.parse(grouped.stdout), [expectedCause]);
  assert.deepEqual(JSON.parse(readFileSync(claudeSeen, 'utf8')), {
    args: ['-p', '--output-format', 'json', '--no-session-persistence', '--setting-sources', 'user', '--strict-mcp-config', '--settings', '{"disableAllHooks":true}', '--model', 'sonnet', '--effort', 'high', '--tools', ''],
    cwdEntries: [],
    hasRun: true,
    hasSurface: true,
  });
  const claudeRows = claude.rows();
  assert.equal(claudeRows.length, 1);
  assert.deepEqual([claudeRows[0].kind, claudeRows[0].window, claudeRows[0].improve, claudeRows[0].tokens], [
    'group',
    WINDOW,
    { agent: 'claude', model: 'sonnet', effort: 'high' },
    { input: 4200, output: 180, cacheWrite: 500 },
  ]);

  // Codex candidate on models.improve with fenced JSON output and cached tokens.
  const codex = setup({ agents: ['claude', 'codex'], models: { improve: [{ agent: 'codex', model: 'gpt-6.2-sol', effort: 'medium' }] } });
  const codexSeen = join(codex.home, 'seen.json');
  writeFileSync(join(codex.bin, 'codex'), `#!${process.execPath}
const fs = require('node:fs');
const prompt = fs.readFileSync(0, 'utf8');
fs.writeFileSync(${JSON.stringify(codexSeen)}, JSON.stringify({ args: process.argv.slice(2), cwdEntries: fs.readdirSync(process.cwd()), hasRun: prompt.includes('acme/widget#2') }));
const lines = [
  { type: 'thread.started', thread_id: 't1' },
  { type: 'item.completed', item: { id: 'i1', type: 'agent_message', text: '\`\`\`json\\n' + ${JSON.stringify(JSON.stringify([expectedCause]))} + '\\n\`\`\`' } },
  { type: 'turn.completed', usage: { input_tokens: 3000, cached_input_tokens: 800, cache_write_input_tokens: 200, output_tokens: 150 } },
];
for (const line of lines) console.log(JSON.stringify(line));
`, { mode: 0o755 });

  const codexGrouped = codex.run('group', codex.failuresFile);
  assert.equal(codexGrouped.status, 0, codexGrouped.stderr);
  assert.deepEqual(JSON.parse(codexGrouped.stdout), [expectedCause]);
  assert.deepEqual(JSON.parse(readFileSync(codexSeen, 'utf8')), {
    args: ['exec', '--json', '--sandbox', 'read-only', '--skip-git-repo-check', '--ephemeral', '--ignore-user-config', '-m', 'gpt-6.2-sol', '-c', 'model_reasoning_effort="medium"', '-'],
    cwdEntries: [],
    hasRun: true,
  });
  const codexRows = codex.rows();
  assert.equal(codexRows.length, 1);
  assert.deepEqual([codexRows[0].kind, codexRows[0].improve, codexRows[0].tokens], [
    'group',
    { agent: 'codex', model: 'gpt-6.2-sol', effort: 'medium' },
    { input: 2000, output: 150, cacheWrite: 200 },
  ]);
});

test('kaizen group records tokens even when the model answers invalid causes, and skips the child run for empty failures', () => {
  const invalid = setup({ models: { improve: [{ agent: 'claude', model: 'sonnet', effort: 'medium' }] } });
  writeFileSync(join(invalid.bin, 'claude'), `#!${process.execPath}
require('node:fs').readFileSync(0, 'utf8');
console.log(JSON.stringify({ type: 'result', result: JSON.stringify([{ cause: 'bad', surface: 'nope.md', runs: ['acme/widget#1'], rule: null, change: 'x' }]), usage: { input_tokens: 1000, output_tokens: 50, cache_creation_input_tokens: 100 } }));
`, { mode: 0o755 });
  const failed = invalid.run('group', invalid.failuresFile);
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /surface must be a Markdown file/);
  assert.deepEqual(invalid.rows().map((r) => [r.kind, r.tokens]), [['group', { input: 1000, output: 50, cacheWrite: 100 }]]);

  const empty = setup({ models: { improve: [{ agent: 'claude', model: 'sonnet', effort: 'medium' }] } });
  const emptyFile = join(empty.home, 'empty.json');
  writeFileSync(emptyFile, JSON.stringify({ window: WINDOW, failures: [] }));
  const r = spawnSync(process.execPath, [IMPROVE, 'group', emptyFile], {
    env: { ...process.env, XDG_CONFIG_HOME: join(empty.home, 'config'), XDG_STATE_HOME: join(empty.home, 'state'), PATH: empty.bin },
    encoding: 'utf8',
  });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), []);
});

test('kaizen group applies the session repository local improve override while excluding project config', () => {
  const repoDir = mkdtempSync(join(tmpdir(), 'improve-repo-'));
  initRepo(repoDir)('remote', 'add', 'origin', 'https://github.com/acme/widget.git');
  // A project config with a forbidden models.improve key would fail if read; skipProject keeps it excluded.
  writeFileSync(join(repoDir, 'cedarloom.json'), JSON.stringify({ models: { improve: [{ agent: 'claude', model: 'haiku', effort: 'medium' }] } }));

  const s = setup({
    models: { improve: [{ agent: 'claude', model: 'sonnet', effort: 'high' }] },
    repos: { 'acme/widget': { models: { improve: [{ agent: 'claude', model: 'opus', effort: 'high' }] } } },
  }, { cwd: repoDir });
  const seen = join(s.home, 'seen.json');
  writeFileSync(join(s.bin, 'claude'), `#!${process.execPath}
const fs = require('node:fs');
fs.readFileSync(0, 'utf8');
fs.writeFileSync(${JSON.stringify(seen)}, JSON.stringify(process.argv.slice(2)));
console.log(JSON.stringify({ type: 'result', result: '[]', usage: { input_tokens: 100, output_tokens: 10, cache_creation_input_tokens: 0 } }));
`, { mode: 0o755 });

  const grouped = s.run('group', s.failuresFile);
  assert.equal(grouped.status, 0, grouped.stderr);
  assert.deepEqual(JSON.parse(grouped.stdout), []);
  assert.deepEqual(JSON.parse(readFileSync(seen, 'utf8')), [
    '-p', '--output-format', 'json', '--no-session-persistence', '--setting-sources', 'user', '--strict-mcp-config', '--settings', '{"disableAllHooks":true}', '--model', 'opus', '--effort', 'high', '--tools', '',
  ]);
  assert.deepEqual(s.rows()[0].improve, { agent: 'claude', model: 'opus', effort: 'high' });
});

test('kaizen read keeps job failure reasons, and group passes bounded condensed job transcripts alongside score and review evidence', () => {
  const s = setup({ models: { improve: [{ agent: 'claude', model: 'sonnet', effort: 'high' }] } });
  // Stub gh for improve.mts read (login + no closed PRs).
  writeFileSync(join(s.bin, 'gh'), `#!${process.execPath}
const args = process.argv.slice(2);
if (args[0] === 'api' && args[1] === 'user') console.log('owner');
else console.log('[]');
`, { mode: 0o755 });

  const watcherDir = join(s.home, 'state', 'cedarloom', 'watcher');
  mkdirSync(watcherDir, { recursive: true });
  writeFileSync(join(watcherDir, 'tasks.jsonl'), `${JSON.stringify({
    event: 'ended',
    at: '2026-11-05T12:00:00.000Z',
    repo: 'acme/widget',
    issue: 10,
    pr: null,
    job: 'j-fail',
    kind: 'build',
    start: '2026-11-05T11:00:00.000Z',
    exitAt: '2026-11-05T11:55:00.000Z',
    active: 55,
    waits: { owner: 0, limit: 0, unwatched: 0, ci: 0 },
    ownerWaits: [],
    outcome: 'failed',
    sessionProvider: 'plain',
    agent: 'claude',
    model: 'sonnet',
    effort: 'high',
    tokens: [],
    sessions: ['sess-1'],
    calls: null,
    reason: { class: 'other', text: 'API 503 outage during check' },
  })}\n`);

  const readOut = s.run('read', '--since', '2026-11-01T00:00:00.000Z', '--until', '2026-11-08T00:00:00.000Z');
  assert.equal(readOut.status, 0, readOut.stderr);
  const readDoc = JSON.parse(readOut.stdout);
  assert.equal(readDoc.failures.length, 1);
  assert.deepEqual(readDoc.failures[0].reason, { class: 'other', text: 'API 503 outage during check' });

  // Write a Claude Code transcript for sess-1 with an error line and enough filler to verify bounding.
  const projectDir = join(s.home, 'claude', 'projects', '-work-acme');
  mkdirSync(projectDir, { recursive: true });
  const transcriptLines = [
    { type: 'user', message: { content: 'Start task: fix the widget' } },
    ...Array.from({ length: 12 }, (_, i) => ({ type: 'assistant', message: { content: `step ${i}: ${'x'.repeat(1200)}` } })),
    { type: 'assistant', message: { content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'npm test' } }] } },
    { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', is_error: true, content: 'HTTP 503 Service Unavailable from upstream' }] } },
  ];
  writeFileSync(join(projectDir, 'sess-1.jsonl'), transcriptLines.map((l) => JSON.stringify(l)).join('\n'));

  const mixedFile = join(s.home, 'mixed.json');
  writeFileSync(mixedFile, JSON.stringify({
    window: WINDOW,
    failures: [
      ...readDoc.failures,
      { run: 'acme/widget#11', source: 'score', repo: 'acme/widget', pr: 11, scorer: 'efficiency', label: 'fail', reason: 'repeated failing test runs' },
      { run: 'acme/widget#12', source: 'review', repo: 'acme/widget', pr: 12, surface: 'instructions/agents/review.md', review: '1. **Blocking: wrong claim.**', reply: 'That file does exist.', at: '2026-11-05T13:00:00.000Z' },
    ],
  }));

  const promptFile = join(s.home, 'prompt.txt');
  const argsFile = join(s.home, 'args.json');
  writeFileSync(join(s.bin, 'claude'), `#!${process.execPath}
const fs = require('node:fs');
fs.writeFileSync(${JSON.stringify(promptFile)}, fs.readFileSync(0, 'utf8'));
fs.writeFileSync(${JSON.stringify(argsFile)}, JSON.stringify(process.argv.slice(2)));
console.log(JSON.stringify({ type: 'result', result: '[]', usage: { input_tokens: 500, output_tokens: 10, cache_creation_input_tokens: 0 } }));
`, { mode: 0o755 });

  const grouped = s.run('group', mixedFile);
  assert.equal(grouped.status, 0, grouped.stderr);
  assert.deepEqual(JSON.parse(grouped.stdout), []);
  assert.ok(JSON.parse(readFileSync(argsFile, 'utf8')).includes('--tools'));

  const prompt = readFileSync(promptFile, 'utf8');
  const match = /<failures>\n([\s\S]*?)\n<\/failures>/.exec(prompt);
  assert.ok(match, 'prompt contains <failures> block');
  const sent = JSON.parse(match[1]!);
  assert.equal(sent.length, 3);
  assert.deepEqual(sent[0].reason, { class: 'other', text: 'API 503 outage during check' });
  assert.equal(typeof sent[0].transcript, 'string');
  assert.ok(sent[0].transcript.length <= 8000, `transcript bounded: ${sent[0].transcript.length}`);
  assert.match(sent[0].transcript, /session sess-1:/);
  assert.match(sent[0].transcript, /Start task: fix the widget/);
  assert.match(sent[0].transcript, /characters left out/);
  assert.match(sent[0].transcript, /HTTP 503 Service Unavailable from upstream/);
  assert.equal(sent[1].reason, 'repeated failing test runs');
  assert.equal(sent[2].review, '1. **Blocking: wrong claim.**');
  assert.equal(sent[2].reply, 'That file does exist.');
});

test('improve groups known causes without a model', () => {
  const failures = { window: WINDOW, failures: [
    { run: 'acme/widget#1', source: 'job', repo: 'acme/widget', pr: 1, outcome: 'failed', reason: { class: 'github 5xx', text: 'GitHub answered 502' } },
    { run: 'acme/widget#2', source: 'job', repo: 'acme/widget', pr: 2, outcome: 'failed', reason: { class: 'cap', text: 'out of tokens' } },
  ] };
  const m = setup({ models: { improve: [{ agent: 'claude', model: 'sonnet', effort: 'medium' }] } }, { failures });
  const out = m.run('group', m.failuresFile);
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout), []);
  assert.throws(() => m.rows(), /ENOENT/);
});

test('kaizen: an ignored rule seen in two runs proposes a check, its Codex transcript reaches the grouping, and an invented quote is refused', () => {
  const job = (n: number) => ({ run: `acme/widget#${n}`, source: 'job', repo: 'acme/widget', pr: n, outcome: 'failed', agent: 'codex', sessions: [`sess-${n}`] });
  const failures = { window: WINDOW, failures: [job(1), job(2)] };
  const s = setup({ agents: ['claude', 'codex'], models: { improve: [{ agent: 'claude', model: 'sonnet', effort: 'medium' }] } }, { failures });
  const sessions = join(s.home, 'codex', 'sessions');
  mkdirSync(sessions, { recursive: true });
  writeFileSync(join(sessions, 'rollout-2026-11-05-sess-1.jsonl'), JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ text: 'I push without the gate.' }] } }));
  const prompt = join(s.home, 'prompt.txt');
  const answer = join(s.home, 'answer.json');
  writeFileSync(join(s.bin, 'claude'), `#!${process.execPath}
const fs = require('node:fs');
fs.writeFileSync(${JSON.stringify(prompt)}, fs.readFileSync(0, 'utf8'));
console.log(JSON.stringify({ type: 'result', result: fs.readFileSync(${JSON.stringify(answer)}, 'utf8'), usage: { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 0 } }));
`, { mode: 0o755 });
  const env = { CODEX_HOME: join(s.home, 'codex') };
  const run = (...args: string[]) => spawnSync(process.execPath, [IMPROVE, ...args], { env: { ...process.env, XDG_CONFIG_HOME: join(s.home, 'config'), XDG_STATE_HOME: join(s.home, 'state'), PATH: `${s.bin}:${process.env['PATH']}`, ...env }, encoding: 'utf8' });
  const cause = { cause: 'gate skipped', surface: 'skills/workflow/SKILL.md', runs: ['acme/widget#1', 'acme/widget#2'], rule: 'Run the gate before the push.', step: 'guard', moment: { session: 'sess-1', quote: 'push without the gate' }, change: 'refuse a push without a passed gate' };
  const group = (given: object) => { writeFileSync(answer, JSON.stringify([given])); return run('group', s.failuresFile); };

  const grouped = group(cause);
  assert.equal(grouped.status, 0, grouped.stderr);
  assert.match(readFileSync(prompt, 'utf8'), /session sess-1:\\nassistant: I push without the gate\./);
  for (const moment of [{ session: 'sess-1', quote: 'the gate passed' }, { session: 'sess-2', quote: 'push without the gate' }]) {
    const refused = group({ ...cause, moment });
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /its failures hold no quote/);
  }

  const causes = join(s.home, 'causes.json');
  writeFileSync(causes, grouped.stdout);
  const ranked = run('rank', s.failuresFile, causes);
  assert.equal(ranked.status, 0, ranked.stderr);
  const [proposal] = JSON.parse(ranked.stdout);
  assert.equal(proposal.proposal, true);
  assert.equal(proposal.step, 'guard');
  assert.match(proposal.reason, /not more text: Run the gate before the push\./);
});
