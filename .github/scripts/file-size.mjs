// No hand-written source file is over 800 lines. Generated files and tests are exempt; the files in file-size-baseline.json
// are over the limit and wait for their split, and the baseline only shrinks: a listed file at or under the limit fails too.
// Usage: node .github/scripts/file-size.mjs
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const LIMIT = 800;
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const GENERATED = new Set(['app/packages/ui/src/openapi.d.ts', 'app/packages/ui/src/messages/catalog.ts']);
const SOURCE = /\.(?:[cm]?[jt]s|[jt]sx)$/;
const TEST = /\.(?:test|spec)\.[^/]*$|\/test\//;

const baseline = new Set(JSON.parse(readFileSync(join(root, '.github/scripts/file-size-baseline.json'), 'utf8')));
const listed = spawnSync('/usr/bin/git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8' });
if (listed.status !== 0) throw new Error(`git ls-files failed: ${listed.stderr}`);
const lines = f => {
  let text;
  try {
    text = readFileSync(join(root, f), 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return 0; // a deleted, uncommitted file has no lines
    throw e;
  }
  return (text.match(/\n/g) ?? []).length + (text === '' || text.endsWith('\n') ? 0 : 1);
};
const sizes = new Map(listed.stdout.split('\0').filter(f => SOURCE.test(f) && !TEST.test(f) && !GENERATED.has(f)).map(f => [f, lines(f)]));

const errors = [];
for (const [f, n] of sizes) if (n > LIMIT && !baseline.has(f)) errors.push(`${f}: ${n} lines, over ${LIMIT}; split it along its seams`);
for (const f of baseline) if ((sizes.get(f) ?? 0) <= LIMIT) errors.push(`${f}: at or under ${LIMIT} lines or gone; remove it from file-size-baseline.json`);
if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}
