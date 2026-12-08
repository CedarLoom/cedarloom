import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../report.mts', import.meta.url));
const FIXTURES = fileURLToPath(new URL('fixtures', import.meta.url));

test('report: the page holds the scan and mishap data but none of the prompt text, paths or cause text in their sources', () => {
  const root = mkdtempSync(join(tmpdir(), 'report-'));
  const mishaps = join(root, 'state', 'cedarloom', 'mishaps');
  mkdirSync(mishaps, { recursive: true });
  mkdirSync(join(root, 'config', 'cedarloom'), { recursive: true });
  writeFileSync(join(root, 'config', 'cedarloom', 'cedarloom.json'), JSON.stringify({ features: { monitor: true } }));
  writeFileSync(join(mishaps, 'flaky-test.md'), '# Flaky test\n\n- When: 2026-11-01\n- Who: SECRET-WHO in /home/dev/alpha\n- Kind: failure\n- Cost: SECRET-COST\n- Status: accepted 2026-11-01\n\nSECRET-TEXT\n\n## Seen\n- 2026-11-01 SECRET-WHO: SECRET-COST\n');
  const r = spawnSync(process.execPath, [SCRIPT, '--since', 'all'], { env: { ...process.env, CLAUDE_CONFIG_DIR: FIXTURES, CODEX_HOME: join(FIXTURES, 'codex'), HOME: root, XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: join(root, 'config') }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const file = join(root, 'state', 'cedarloom', 'report.html');
  assert.equal(r.stdout, `${file}\n`);
  const page = readFileSync(file, 'utf8');
  assert.match(page, /"project":"-home-dev-alpha"/);
  assert.match(page, /"slug":"flaky-test"/);
  assert.doesNotMatch(page, /MARKER|SECRET|\/home\//);
});

test('report: the page counts the watcher worker ends per day, outcome and repository', () => {
  const root = mkdtempSync(join(tmpdir(), 'report-'));
  const watcher = join(root, 'state', 'cedarloom', 'watcher');
  mkdirSync(watcher, { recursive: true });
  mkdirSync(join(root, 'config', 'cedarloom'), { recursive: true });
  writeFileSync(join(root, 'config', 'cedarloom', 'cedarloom.json'), JSON.stringify({ features: { monitor: true } }));
  writeFileSync(join(watcher, 'outcomes.jsonl'), [
    { day: '2026-11-02', outcome: 'merged', runtime: 'plain', model: 'opus', repo: 'acme/widget', issue: 7 },
    { day: '2026-11-01', outcome: 'failed', runtime: 'plain', model: 'opus', issue: 8 },
    { day: '2026-11-02', outcome: 'merged', runtime: 'orca', model: null, issue: 9 },
  ].map((end) => `${JSON.stringify(end)}\n`).join(''));
  const r = spawnSync(process.execPath, [SCRIPT, '--since', 'all'], { env: { ...process.env, CLAUDE_CONFIG_DIR: FIXTURES, CODEX_HOME: join(FIXTURES, 'codex'), HOME: root, XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: join(root, 'config') }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const page = readFileSync(join(root, 'state', 'cedarloom', 'report.html'), 'utf8');
  const data = JSON.parse(/<script type="application\/json" id="data">(.*?)<\/script>/s.exec(page)[1]);
  assert.deepEqual(data.outcomes, [{ day: '2026-11-01', outcome: 'failed', repo: null, count: 1 }, { day: '2026-11-02', outcome: 'merged', repo: null, count: 1 }, { day: '2026-11-02', outcome: 'merged', repo: 'acme/widget', count: 1 }]);
});

test('report: --summary writes rates with no project, session, path, skill or server a user names, nor mishap text', () => {
  const root = mkdtempSync(join(tmpdir(), 'report-'));
  const state = join(root, 'state', 'cedarloom');
  mkdirSync(join(state, 'mishaps'), { recursive: true });
  mkdirSync(join(state, 'watcher'), { recursive: true });
  mkdirSync(join(root, 'config', 'cedarloom'), { recursive: true });
  writeFileSync(join(root, 'config', 'cedarloom', 'cedarloom.json'), JSON.stringify({ features: { monitor: true } }));
  writeFileSync(join(state, 'mishaps', 'secret-slug.md'), '# Secret slug\n\n- Who: SECRET-WHO in /home/dev/alpha\n- Kind: failure\n- Cost: SECRET-COST\n- Status: accepted 2026-12-01\n\nSECRET-TEXT\n\n## Seen\n- 2026-12-01 SECRET-WHO: SECRET-COST\n- 2026-12-02 SECRET-WHO: SECRET-COST\n');
  writeFileSync(join(state, 'watcher', 'outcomes.jsonl'), [
    { day: '2026-12-01', outcome: 'merged', runtime: 'plain', model: 'opus', issue: 7 },
    { day: '2026-12-02', outcome: 'merged', runtime: 'plain', model: 'opus', issue: 8 },
    { day: '2026-12-02', outcome: 'failed', runtime: 'orca', model: null, issue: 9 },
  ].map((end) => `${JSON.stringify(end)}\n`).join(''));
  const r = spawnSync(process.execPath, [SCRIPT, '--since', 'all', '--summary'], { env: { ...process.env, CLAUDE_CONFIG_DIR: FIXTURES, CODEX_HOME: join(FIXTURES, 'codex'), HOME: root, XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: join(root, 'config') }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const file = r.stdout.trim();
  assert.match(file, /summary-\d{4}-\d\d-\d\d\.md$/);
  const text = readFileSync(file, 'utf8');
  assert.equal(text.replace(/^plugin_version: .*$/m, 'plugin_version: X'), `---
schema_version: 1
plugin_version: X
host: all
period: all
days: 4
---

# CedarLoom summary

## Usage

| kind | name | uses per session | errors per 100 uses |
| --- | --- | --- | --- |
| skill | cedarloom:mishaps | 0.33 | 0 |
| skill | cedarloom:report | 0.33 | 0 |
| skill | cedarloom:spec | 0.33 | 0 |
| skill | other | 0.67 | 50 |
| subagent | Explore | 0.33 | 100 |
| subagent | cedarloom:review | 0.33 | 0 |
| subagent | general-purpose | 0.33 | 0 |
| tool | Agent | 0.67 | 50 |
| tool | Bash | 1 | 66.67 |
| tool | Grep | 0.33 | 100 |
| tool | Read | 0.33 | 0 |
| tool | Skill | 0.33 | 0 |
| tool | exec | 1 | 33.33 |
| tool | mcp | 0.33 | 0 |
| tool | spawn_agent | 0.33 | 0 |
| tool | wait | 0.33 | 100 |

## Tokens

| model | token share (%) |
| --- | --- |
| claude-haiku-5 | 3.86 |
| claude-opus-5-5 | 74.52 |
| claude-sonnet-5 | 1.16 |
| gpt-6.2-sol | 20.46 |

## Worker outcomes

| outcome | share of ends (%) |
| --- | --- |
| failed | 33.33 |
| merged | 66.67 |

## Mishaps

| kind | status | causes | seen per week |
| --- | --- | --- | --- |
| failure | accepted | 1 | 3.5 |
`);
  assert.doesNotMatch(text, /alpha|beta|notes|tdd|1111|secret|SECRET|\/home\//i);
});
