// No hand-written source file is over 800 lines. Generated files and tests are exempt; the files a file-size-baseline.json lists, by
// path from the root, are over the limit and wait for their split, and a baseline only shrinks: a listed file at or under the limit
// fails too. Each package and cli/ have their own baseline, so changes to two of them share no file.
// Usage: node .github/scripts/file-size.mjs
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const LIMIT = 800;
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const GENERATED = new Set(['app/packages/ui/src/openapi.d.ts', 'app/packages/ui/src/messages/catalog.ts', 'packages/config/src/validators.mts']);
const SOURCE = /\.(?:[cm]?[jt]s|[jt]sx)$/;
const TEST = /\.(?:test|spec)\.[^/]*$|\/test\//;

const listed = spawnSync('/usr/bin/git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8' });
if (listed.status !== 0) throw new Error(`git ls-files failed: ${listed.stderr}`);
const files = [...new Set(listed.stdout.split('\0'))];
const baselines = files.filter(f => basename(f) === 'file-size-baseline.json' && existsSync(join(root, f)));
// Each listed file with the baseline that lists it.
const baseline = new Map(baselines.flatMap(b => JSON.parse(readFileSync(join(root, b), 'utf8')).map(f => [f, b])));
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
const sizes = new Map(files.filter(f => SOURCE.test(f) && !TEST.test(f) && !GENERATED.has(f)).map(f => [f, lines(f)]));

const errors = [];
for (const [f, n] of sizes) if (n > LIMIT && !baseline.has(f)) errors.push(`${f}: ${n} lines, over ${LIMIT}; split it along its seams`);
for (const [f, b] of baseline) if ((sizes.get(f) ?? 0) <= LIMIT) errors.push(`${f}: at or under ${LIMIT} lines or gone; remove it from ${b}`);
if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}
