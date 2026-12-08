import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../scan.mts', import.meta.url));
const FIXTURES = fileURLToPath(new URL('fixtures', import.meta.url));
const ALPHA = '-home-dev-alpha 11111111-1111-4111-8111-111111111111';
const BETA = '-home-dev-beta 22222222-2222-4222-8222-222222222222';
const GAMMA = '-home-dev-gamma 44444444-4444-4444-8444-444444444444';

// A machine config with the feature monitor set to on, as XDG_CONFIG_HOME.
const monitor = (on) => {
  const home = mkdtempSync(join(tmpdir(), 'scan-config-'));
  mkdirSync(join(home, 'cedarloom'));
  writeFileSync(join(home, 'cedarloom', 'cedarloom.json'), JSON.stringify({ features: { monitor: on } }));
  return home;
};
const ON = monitor(true);
const spawn = (home, args) => spawnSync(process.execPath, [SCRIPT, '--since', 'all', '--json', ...args], { env: { ...process.env, CLAUDE_CONFIG_DIR: FIXTURES, CODEX_HOME: FIXTURES, XDG_CONFIG_HOME: home }, encoding: 'utf8' });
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
  usage: report.usage.map((r) => `${r.agent} ${r.project} ${r.session} ${r.day} ${r.kind} ${r.name} ${r.count} ${r.errors}`),
  tokens: report.tokens.map((r) => `${r.agent} ${r.project} ${r.session} ${r.day} ${r.model} ${r.input_tokens} ${r.output_tokens} ${r.cache_creation_input_tokens} ${r.cache_read_input_tokens}`),
});

test('scan: counts tools, skills, subagents, errors and tokens per agent, project, session and day, with subagent transcripts and logs in their session', () => {
  const { stdout } = scan();
  const report = JSON.parse(stdout);
  const { usage, tokens, ...head } = report;
  assert.deepEqual(head, { schema_version: 2, since: null, files: 6, sessions: 3, skipped_lines: 3 });
  assert.deepEqual(rows(report), {
    usage: [
      `claude ${ALPHA} 2026-11-30 skill cedarloom:mishaps 1 0`,
      `claude ${ALPHA} 2026-11-30 skill cedarloom:spec 1 0`,
      `claude ${ALPHA} 2026-11-30 skill tdd 1 0`,
      `claude ${ALPHA} 2026-11-30 tool Bash 1 1`,
      `claude ${ALPHA} 2026-11-30 tool Read 1 0`,
      `claude ${ALPHA} 2026-11-30 tool Skill 1 0`,
      `claude ${ALPHA} 2026-12-01 subagent Explore 1 1`,
      `claude ${ALPHA} 2026-12-01 subagent general-purpose 1 0`,
      `claude ${ALPHA} 2026-12-01 tool Agent 2 1`,
      `claude ${ALPHA} 2026-12-01 tool Bash 1 0`,
      `claude ${ALPHA} 2026-12-01 tool Grep 1 1`,
      `claude ${ALPHA} 2026-12-01 tool mcp__notes__search 1 0`,
      `claude ${BETA} 2026-12-02 tool Bash 1 1`,
      `codex ${GAMMA} 2026-12-03 skill cedarloom:audit 1 0`,
      `codex ${GAMMA} 2026-12-03 skill tdd 1 1`,
      `codex ${GAMMA} 2026-12-03 subagent cedarloom-review 1 null`,
      `codex ${GAMMA} 2026-12-03 tool exec_command 3 1`,
      `codex ${GAMMA} 2026-12-03 tool spawn_agent 1 null`,
      `codex ${GAMMA} 2026-12-03 tool web__run 1 1`,
    ],
    tokens: [
      `claude ${ALPHA} 2026-11-30 claude-opus-5-5 100 50 10 1000`,
      `claude ${ALPHA} 2026-11-30 claude-sonnet-5 1 2 0 0`,
      `claude ${ALPHA} 2026-12-01 claude-haiku-5 7 3 0 0`,
      `claude ${ALPHA} 2026-12-01 claude-opus-5-5 20 5 0 300`,
      `claude ${BETA} 2026-12-02 claude-opus-5-5 4 4 0 0`,
      `codex ${GAMMA} 2026-12-03 gpt-6.2-mini 10 5 0 0`,
      `codex ${GAMMA} 2026-12-03 gpt-6.2-sol 400 50 0 600`,
      `codex ${GAMMA} 2026-12-04 gpt-6.2-sol 400 10 20 100`,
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
  assert.deepEqual(rows(JSON.parse(scan('--project', 'BETA', '--hash-projects').stdout)).usage, ['claude eed55abbd0ec 22222222-2222-4222-8222-222222222222 2026-12-02 tool Bash 1 1']);
  assert.deepEqual(rows(JSON.parse(scan('--project', 'eed55abbd0ec', '--hash-projects').stdout)).usage, ['claude eed55abbd0ec 22222222-2222-4222-8222-222222222222 2026-12-02 tool Bash 1 1']);
});
