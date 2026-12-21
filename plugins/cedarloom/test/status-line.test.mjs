import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { statusLine } from '../watcher/status-line.mts';

test('status line: running jobs, waiting owner steps, the next start and each red default branch, or none waiting, and the age of old counts', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'status-line-')), 'status-line.json');
  const now = Date.parse('2026-12-10T12:00:00Z');
  assert.equal(statusLine(file, now), '');
  writeFileSync(file, '');
  assert.equal(statusLine(file, now), '');

  writeFileSync(file, JSON.stringify({ at: '2026-12-10T11:58:00Z', running: 2, steps: 3, next: 'o/r#12', red: [] }));
  assert.equal(statusLine(file, now), 'cedarloom: 2 running, 3 owner steps, next o/r#12');
  writeFileSync(file, JSON.stringify({ at: '2026-12-10T11:58:00Z', running: 0, steps: 1, next: null, red: ['o/r main: red at abc1234 (ci / unit), merges held, adopted #3 as the fix'] }));
  assert.equal(statusLine(file, now), 'cedarloom: 0 running, 1 owner step | red o/r main: red at abc1234 (ci / unit), merges held, adopted #3 as the fix');
  writeFileSync(file, JSON.stringify({ at: '2026-12-10T11:20:00Z', running: 1, steps: 0, next: 'o/r', red: [] }));
  assert.equal(statusLine(file, now), 'cedarloom: 1 running, 0 owner steps, next o/r (40m ago)');

  writeFileSync(file, JSON.stringify({ at: '2026-12-10T11:58:00Z', running: 1, steps: -1, next: null, red: [] }));
  assert.throws(() => statusLine(file, now), /not a status summary/);
});
