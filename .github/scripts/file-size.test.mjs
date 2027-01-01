// The file size check (file-size.mjs), run on a repository of its own.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { initRepo } from '../../packages/shared/test/git-repo.mts';
import { testFolder } from '../../packages/shared/test/temp.mts';

/** What the check says of a repository with files of these lengths and this baseline. */
function check(sizes, baseline = {}) {
  const root = testFolder('file-size-');
  initRepo(root);
  const script = join(root, '.github/scripts/file-size.mjs');
  mkdirSync(dirname(script), { recursive: true });
  copyFileSync(new URL('file-size.mjs', import.meta.url), script);
  for (const [file, n] of Object.entries(sizes)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), 'x'.repeat(n));
  }
  writeFileSync(join(root, 'file-size-baseline.json'), JSON.stringify(baseline));
  const { status, stderr } = spawnSync(process.execPath, [script], { encoding: 'utf8' });
  return { status, failed: stderr.split('\n').filter(Boolean).map(line => line.split(':')[0]).sort() };
}

test('a source file or a docs page over its limit fails, by characters, and a test file does not', () => {
  assert.deepEqual(check({ 'a.mts': 40_000, 'app/a.ts': 32_000, 'docs/a.md': 40_000, 'a.test.mjs': 50_000, 'README.md': 50_000 }), { status: 0, failed: [] });
  assert.deepEqual(check({ 'a.mts': 40_001, 'app/a.ts': 32_001, 'docs/a.md': 40_001, 'site/docs/a.mdx': 40_001 }), { status: 1, failed: ['a.mts', 'app/a.ts', 'docs/a.md', 'site/docs/a.mdx'] });
});

test('a listed source file fails over its ceiling and without one', () => {
  assert.deepEqual(check({ 'a.mts': 45_000 }, { 'a.mts': 45_000 }), { status: 0, failed: [] });
  assert.deepEqual(check({ 'a.mts': 45_001, 'b.mts': 41_000 }, { 'a.mts': 45_000, 'b.mts': null }), { status: 1, failed: ['a.mts', 'b.mts'] });
});

test('an entry at or under the limit or of a gone file fails', () => {
  assert.deepEqual(check({ 'a.mts': 40_000 }, { 'a.mts': 44_000, 'gone.mts': 44_000 }), { status: 1, failed: ['a.mts', 'gone.mts'] });
});

test('a listed page has no ceiling', () => {
  assert.deepEqual(check({ 'docs/a.md': 900_000 }, { 'docs/a.md': null }), { status: 0, failed: [] });
});
