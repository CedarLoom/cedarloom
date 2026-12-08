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
