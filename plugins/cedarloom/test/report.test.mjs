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
  const r = spawnSync(process.execPath, [SCRIPT, '--since', 'all'], { env: { ...process.env, CLAUDE_CONFIG_DIR: FIXTURES, XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: join(root, 'config') }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const file = join(root, 'state', 'cedarloom', 'report.html');
  assert.equal(r.stdout, `${file}\n`);
  const page = readFileSync(file, 'utf8');
  assert.match(page, /"project":"-home-dev-alpha"/);
  assert.match(page, /"slug":"flaky-test"/);
  assert.doesNotMatch(page, /MARKER|SECRET|\/home\//);
});
