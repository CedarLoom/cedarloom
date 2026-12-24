import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

// One state folder per test file: the watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'override-expiry-'));
process.env['XDG_STATE_HOME'] = join(root, 'state');
mkdirSync(join(root, 'state', 'cedarloom', 'watcher'), { recursive: true });
const { clearExpired, OVERRIDES } = await import('../src/overrides.mts');

test('override expiry: clearExpired drops the overrides whose until has passed and keeps the rest', () => {
  const entry = (until?: string) => ({ from: 'cli', at: '2026-01-01T00:00:00.000Z', ...(until ? { until } : {}), texts: ['model:fast'] });
  writeFileSync(OVERRIDES, JSON.stringify({ 'o/a#1': entry('2026-01-02T00:00:00.000Z'), 'o/a#2': entry('2026-03-01T00:00:00.000Z'), 'o/a#3': entry() }));
  assert.deepEqual(clearExpired(Date.parse('2026-02-01T00:00:00.000Z')), ['o/a#1']);
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(OVERRIDES, 'utf8'))), ['o/a#2', 'o/a#3']);
  assert.deepEqual(clearExpired(Date.parse('2026-02-01T00:00:00.000Z')), []);
});
