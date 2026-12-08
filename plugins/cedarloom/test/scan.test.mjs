import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../scan.mts', import.meta.url));
const FIXTURES = fileURLToPath(new URL('fixtures', import.meta.url));
const ALPHA = '-home-dev-alpha 11111111-1111-4111-8111-111111111111';
const BETA = '-home-dev-beta 22222222-2222-4222-8222-222222222222';

// A machine config with the feature monitor set to on, as XDG_CONFIG_HOME.
const monitor = (on) => {
  const home = mkdtempSync(join(tmpdir(), 'scan-config-'));
  mkdirSync(join(home, 'cedarloom'));
  writeFileSync(join(home, 'cedarloom', 'cedarloom.json'), JSON.stringify({ features: { monitor: on } }));
  return home;
};
const ON = monitor(true);
const EMPTY = mkdtempSync(join(tmpdir(), 'scan-empty-'));
// A home folder with the Antigravity databases built from the SQL of fixtures/antigravity.
const GEMINI = (() => {
  const home = mkdtempSync(join(tmpdir(), 'scan-home-'));
  const sql = join(FIXTURES, 'antigravity');
  for (const entry of readdirSync(sql, { recursive: true, encoding: 'utf8' }).filter((e) => e.endsWith('.sql'))) {
    const file = join(home, '.gemini', entry.replace(/\.sql$/, '.db'));
    mkdirSync(dirname(file), { recursive: true });
    const db = new DatabaseSync(file);
    db.exec(readFileSync(join(sql, entry), 'utf8'));
    db.close();
  }
  return home;
})();
const spawn = (home, args, env = { CLAUDE_CONFIG_DIR: FIXTURES, HOME: EMPTY }) => spawnSync(process.execPath, [SCRIPT, '--since', 'all', '--json', ...args], { env: { ...process.env, ...env, XDG_CONFIG_HOME: home }, encoding: 'utf8' });
const scan = (...args) => {
  const r = spawn(ON, args);
  assert.equal(r.status, 0, r.stderr);
  return r;
};

test('scan: refuses while the feature monitor is off', () => {
  const r = spawn(monitor(false), []);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /^scan: the feature monitor is off/);
});
const rows = (report) => ({
  usage: report.usage.map((r) => `${r.agent === 'claude' ? '' : `${r.agent} `}${r.project} ${r.session} ${r.day} ${r.kind} ${r.name} ${r.count} ${r.errors}`),
  tokens: report.tokens.map((r) => `${r.agent === 'claude' ? '' : `${r.agent} `}${r.project} ${r.session} ${r.day} ${r.model} ${r.input_tokens} ${r.output_tokens} ${r.cache_creation_input_tokens} ${r.cache_read_input_tokens}`),
});

test('scan: counts tools, skills, subagents, errors and tokens per project, session and day, with subagent transcripts in their session', () => {
  const { stdout } = scan();
  const report = JSON.parse(stdout);
  const { usage, tokens, ...head } = report;
  assert.deepEqual(head, { schema_version: 2, since: null, files: 4, sessions: 2, skipped_lines: 2 });
  assert.deepEqual(rows(report), {
    usage: [
      `${ALPHA} 2026-11-30 skill cedarloom:mishaps 1 0`,
      `${ALPHA} 2026-11-30 skill cedarloom:spec 1 0`,
      `${ALPHA} 2026-11-30 skill tdd 1 0`,
      `${ALPHA} 2026-11-30 tool Bash 1 1`,
      `${ALPHA} 2026-11-30 tool Read 1 0`,
      `${ALPHA} 2026-11-30 tool Skill 1 0`,
      `${ALPHA} 2026-12-01 subagent Explore 1 1`,
      `${ALPHA} 2026-12-01 subagent general-purpose 1 0`,
      `${ALPHA} 2026-12-01 tool Agent 2 1`,
      `${ALPHA} 2026-12-01 tool Bash 1 0`,
      `${ALPHA} 2026-12-01 tool Grep 1 1`,
      `${ALPHA} 2026-12-01 tool mcp__notes__search 1 0`,
      `${BETA} 2026-12-02 tool Bash 1 1`,
    ],
    tokens: [
      `${ALPHA} 2026-11-30 claude-opus-5-5 100 50 10 1000`,
      `${ALPHA} 2026-11-30 claude-sonnet-5 1 2 0 0`,
      `${ALPHA} 2026-12-01 claude-haiku-5 7 3 0 0`,
      `${ALPHA} 2026-12-01 claude-opus-5-5 20 5 0 300`,
      `${BETA} 2026-12-02 claude-opus-5-5 4 4 0 0`,
    ],
  });
});

test('scan: the output holds only allowlisted keys and none of the prompt, thinking, tool input or output text or paths in the transcripts', () => {
  const { stdout } = scan();
  assert.doesNotMatch(stdout, /MARKER|\/home\//);
  const allowed = ['schema_version', 'since', 'files', 'sessions', 'skipped_lines', 'usage', 'tokens', 'agent', 'project', 'session', 'day', 'kind', 'name', 'count', 'errors', 'model', 'input_tokens', 'output_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens'];
  const keys = (value) => (Array.isArray(value) ? value.flatMap(keys) : value && typeof value === 'object' ? Object.entries(value).flatMap(([k, v]) => [k, ...keys(v)]) : []);
  assert.deepEqual([...new Set(keys(JSON.parse(stdout)))].filter((k) => !allowed.includes(k)), []);
});

test('scan: --hash-projects labels a project with a short hash of its folder name, and --project selects by name or label', () => {
  assert.deepEqual(rows(JSON.parse(scan('--project', 'BETA', '--hash-projects').stdout)).usage, ['eed55abbd0ec 22222222-2222-4222-8222-222222222222 2026-12-02 tool Bash 1 1']);
  assert.deepEqual(rows(JSON.parse(scan('--project', 'eed55abbd0ec', '--hash-projects').stdout)).usage, ['eed55abbd0ec 22222222-2222-4222-8222-222222222222 2026-12-02 tool Bash 1 1']);
});

test('scan: counts Antigravity conversations from both folders, with a subagent conversation in the session that started it', () => {
  const r = spawn(ON, [], { CLAUDE_CONFIG_DIR: EMPTY, HOME: GEMINI });
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stdout, /MARKER|\/home\//);
  const report = JSON.parse(r.stdout);
  const { usage, tokens, ...head } = report;
  assert.deepEqual(head, { schema_version: 2, since: null, files: 3, sessions: 2, skipped_lines: 1 });
  const A = 'antigravity -home-dev-gamma 33333333-3333-4333-8333-333333333333';
  const C = 'antigravity other 55555555-5555-4555-8555-555555555555';
  assert.deepEqual(rows(report), {
    usage: [
      `${A} 2026-12-03 skill tdd 1 0`,
      `${A} 2026-12-03 tool read_file 1 0`,
      `${A} 2026-12-03 tool run_command 1 1`,
      `${A} 2026-12-04 subagent research 1 0`,
      `${A} 2026-12-04 tool invoke_subagent 1 0`,
      `${A} 2026-12-04 tool search_web 1 1`,
      `${C} 2026-12-05 tool edit_file 1 0`,
    ],
    tokens: [
      `${A} 2026-12-03 gemini-4-neon 1000 200 null 5000`,
      `${A} 2026-12-04 gemini-4-hydrogen 50 5 null 100`,
      `${A} 2026-12-04 gemini-4-neon 300 40 null 0`,
      `${C} 2026-12-05 other 10 2 null 0`,
    ],
  });
});
