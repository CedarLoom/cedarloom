import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { SKILLS } from '../../shared/test/bundled.mts';

// The mishap log's list is the pinned skills' own script.
process.env['CEDARLOOM_SKILLS_DIR'] = SKILLS;

const SCRIPT = fileURLToPath(new URL('../src/report.mts', import.meta.url));
const FIXTURES = fileURLToPath(new URL('fixtures', import.meta.url));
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

test('report: --hash-projects hashes the repository of each mishap Seen line as the scan hashes one', () => {
  const root = mkdtempSync(join(tmpdir(), 'report-'));
  const mishaps = join(root, 'state', 'cedarloom', 'mishaps');
  mkdirSync(mishaps, { recursive: true });
  writeFileSync(join(mishaps, 'flaky-test.md'), '# Flaky test\n\n- Kind: failure\n- Status: new\n\n## Seen\n- 2026-11-01 [Acme/Widget] w: c\n- 2026-11-02 w: c\n');
  const r = spawnSync(process.execPath, [SCRIPT, '--since', 'all', '--hash-projects'], { env: { ...process.env, CLAUDE_CONFIG_DIR: FIXTURES, CODEX_HOME: join(FIXTURES, 'codex'), HOME: root, XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: join(root, 'config') }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout).mishaps.causes[0].places, [{ date: '2026-11-01', repo: 'b9d71e86eeaf' }, { date: '2026-11-02', repo: null }]);
});
