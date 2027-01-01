// No hand-written source file is over 40,000 characters, 32,000 under app/, and no docs page (Markdown or MDX under docs/ or site/docs/)
// over 40,000. Generated files and tests are exempt. A file-size-baseline.json maps, by path from the root, each file over its limit that
// waits for its split: a source file to a ceiling it must not pass (its size plus a tenth, rounded up to the next 1,000), a page to null,
// which sets none. An entry at or under the limit fails too. Each package and cli/ have their own baseline, so changes to two of them
// share no file; the pages' one is .github/file-size-baseline.json.
// Usage: node .github/scripts/file-size.mjs
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const GENERATED = new Set(['app/packages/ui/src/openapi.d.ts', 'app/packages/ui/src/messages/catalog.ts', 'packages/config/src/validators.mts']);
const SOURCE = /\.(?:[cm]?[jt]s|[jt]sx)$/;
const TEST = /\.(?:test|spec)\.[^/]*$|\/test\//;
const PAGE = /^(?:site\/)?docs\/.*\.mdx?$/;
const limit = f => (f.startsWith('app/') ? 32_000 : 40_000);

const listed = spawnSync('/usr/bin/git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8' });
if (listed.status !== 0) throw new Error(`git ls-files failed: ${listed.stderr}`);
const files = [...new Set(listed.stdout.split('\0'))];
const baselines = files.filter(f => basename(f) === 'file-size-baseline.json' && existsSync(join(root, f)));
// Each listed file with its ceiling and the baseline that lists it.
const baseline = new Map(baselines.flatMap(b => Object.entries(JSON.parse(readFileSync(join(root, b), 'utf8'))).map(([f, ceiling]) => [f, { ceiling, b }])));
const characters = f => {
  try {
    return readFileSync(join(root, f), 'utf8').length;
  } catch (e) {
    if (e.code === 'ENOENT') return 0; // a deleted, uncommitted file has no characters
    throw e;
  }
};
const checked = f => PAGE.test(f) || (SOURCE.test(f) && !TEST.test(f) && !GENERATED.has(f));
const sizes = new Map(files.filter(checked).map(f => [f, characters(f)]));

const errors = [];
for (const [f, n] of sizes) if (n > limit(f) && !baseline.has(f)) errors.push(`${f}: ${n} characters, over ${limit(f)}; split it along its seams`);
for (const [f, { ceiling, b }] of baseline) {
  const n = sizes.get(f) ?? 0;
  if (n <= limit(f)) errors.push(`${f}: at or under ${limit(f)} characters or gone; remove it from ${b}`);
  else if (!PAGE.test(f) && !Number.isInteger(ceiling)) errors.push(`${f}: a source file needs a ceiling in ${b}`);
  else if (ceiling !== null && n > ceiling) errors.push(`${f}: ${n} characters, over its ceiling of ${ceiling} in ${b}; split it along its seams`);
}
if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}
