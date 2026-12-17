// Fails a change to the CLI's JSON contract without its version bump (cli/README.md#json-contract). A schema in cli/contract/ changed,
// added or removed since the merge base with <base> needs contract.json one step up: the minor, or the major with the minor at 0; a
// removed schema needs the major. contract.json changes only with a schema. The working tree counts, uncommitted files included.
// Usage: node .github/scripts/contract-bump.mjs <base>
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMain } from './main.mjs';

const FOLDER = 'cli/contract';
const VERSION = 'contract.json';

/**
 * The errors of a change from before to after, each `{ version, schemas }`: the contract version (null before the contract existed)
 * and each schema file's text by name.
 * @param {{ version: { major: number, minor: number } | null, schemas: Map<string, string> }} before
 * @param {{ version: { major: number, minor: number }, schemas: Map<string, string> }} after
 */
export function bumpErrors(before, after) {
  if (before.version === null) return [];
  const names = [...new Set([...before.schemas.keys(), ...after.schemas.keys()])].sort();
  const changed = names.filter((n) => before.schemas.get(n) !== after.schemas.get(n));
  const removed = names.filter((n) => !after.schemas.has(n));
  const [was, is] = [before.version, after.version];
  const shown = (v) => `${v.major}.${v.minor}`;
  const major = is.major === was.major + 1 && is.minor === 0;
  const minor = is.major === was.major && is.minor === was.minor + 1;
  if (!changed.length) return is.major === was.major && is.minor === was.minor ? [] : [`${FOLDER}/${VERSION} moves from ${shown(was)} to ${shown(is)} with no schema changed: keep ${shown(was)}`];
  if (removed.length && !major) return [`${FOLDER}: ${removed.join(', ')} removed: a removed document raises the major, to ${was.major + 1}.0 (now ${shown(is)})`];
  if (major || minor) return [];
  return [`${FOLDER}: ${changed.join(', ')} changed: raise ${VERSION} one step from ${shown(was)}, to ${was.major}.${was.minor + 1} for a new document or field, to ${was.major + 1}.0 for a break (now ${shown(is)})`];
}

function git(root, ...args) {
  const r = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr.trim()}`);
  return r.stdout;
}

if (isMain(import.meta.url)) {
  const base = process.argv[2];
  if (process.argv.length !== 3 || !base || base.startsWith('-')) {
    console.error('usage: node .github/scripts/contract-bump.mjs <base>');
    process.exit(2);
  }
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
  const at = git(root, 'merge-base', base, 'HEAD').trim();
  // Empty where the merge base has no contract yet.
  const listed = git(root, 'ls-tree', '-z', '--name-only', at, '--', `${FOLDER}/`).split('\0').filter(Boolean).map((p) => p.slice(FOLDER.length + 1));
  const shown = (name) => git(root, 'show', `${at}:${FOLDER}/${name}`);
  const schemas = (names, read) => new Map(names.filter((n) => n.endsWith('.schema.json')).map((n) => [n, read(n)]));
  const here = readdirSync(join(root, FOLDER));
  const errors = bumpErrors(
    { version: listed.includes(VERSION) ? JSON.parse(shown(VERSION)) : null, schemas: schemas(listed, shown) },
    { version: JSON.parse(readFileSync(join(root, FOLDER, VERSION), 'utf8')), schemas: schemas(here, (n) => readFileSync(join(root, FOLDER, n), 'utf8')) },
  );
  for (const e of errors) console.log(`::error::${e}`);
  if (errors.length) process.exit(1);
  console.log(`contract: ${FOLDER} and ${VERSION} agree with ${base}`);
}
