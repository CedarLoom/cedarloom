import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const IMPROVE = fileURLToPath(new URL('../skills/kaizen/improve.mts', import.meta.url));
const WINDOW = { since: '2026-11-01T00:00:00.000Z', until: '2026-11-08T00:00:00.000Z' };
const FAILURES = {
  window: WINDOW,
  failures: [
    { run: 'acme/widget#1', source: 'job', repo: 'acme/widget', pr: 1, outcome: 'failed' },
    { run: 'acme/widget#2', source: 'job', repo: 'acme/widget', pr: 2, outcome: 'failed' },
  ],
};

function setup(config) {
  const home = mkdtempSync(join(tmpdir(), 'improve-group-'));
  const bin = join(home, 'bin');
  mkdirSync(join(home, 'config', 'cedarloom'), { recursive: true });
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(home, 'config', 'cedarloom', 'cedarloom.json'), JSON.stringify({ features: { kaizen: true }, ...config }));
  const failuresFile = join(home, 'failures.json');
  writeFileSync(failuresFile, JSON.stringify(FAILURES));
  const env = { ...process.env, XDG_CONFIG_HOME: join(home, 'config'), XDG_STATE_HOME: join(home, 'state'), PATH: `${bin}:${process.env.PATH}` };
  const run = (...args) => spawnSync(process.execPath, [IMPROVE, ...args], { env, encoding: 'utf8' });
  const rows = () => readFileSync(join(home, 'state', 'cedarloom', 'improvements.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  return { home, bin, failuresFile, run, rows };
}

test('kaizen group child run: runs the improve role on claude or codex in an empty folder, writes causes rank reads, and records tokens', () => {
  const expectedCause = { cause: 'skipped gate', surface: 'skills/workflow/SKILL.md', runs: ['acme/widget#1', 'acme/widget#2'], rule: null, change: 'require running the gate before push' };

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

  // rank reads the causes file group printed.
  const causesFile = join(claude.home, 'causes.json');
  writeFileSync(causesFile, grouped.stdout);
  const ranked = claude.run('rank', claude.failuresFile, causesFile);
  assert.equal(ranked.status, 0, ranked.stderr);
  assert.deepEqual(JSON.parse(ranked.stdout), [{
    cause: 'skipped gate',
    surface: 'skills/workflow/SKILL.md',
    runs: 2,
    severity: 3,
    score: 6,
    proposal: true,
    reason: 'seen in 2 runs at severity 3',
    change: 'require running the gate before push',
    title: 'improve: skipped-gate in skills/workflow/SKILL.md',
  }]);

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
