// Fails a change to the CLI's JSON contract without its version bump (cli/README.md#json-contract). A schema in cli/contract/ changed,
// added or removed since the merge base with <base> needs contract.json one step up: the minor, or the major with the minor at 0; a
// removed schema, or a changed one that does more than add fields and required names or change an annotation, needs the major.
// contract.json changes only with a schema, unless the merge base itself changed schemas without the required bump (then its first
// parent sets the baseline for the catch-up). The working tree counts, uncommitted files included.
// Usage: node .github/scripts/contract-bump.mjs <base>
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMain } from './main.mjs';

const FOLDER = 'cli/contract';
const VERSION = 'contract.json';
// Keywords that only annotate a schema: a change to them changes no document. A default, too, says what a reader may assume, not what
// a document holds.
const ANNOTATIONS = new Set(['$comment', 'default', 'description']);
// Keywords a schema may gain without a break: a new field, or a field it now always holds.
const ADDITIONS = new Set(['properties', 'required']);
// Keywords whose value maps names to schemas, compared name by name.
const MAPS = new Set(['$defs', 'patternProperties']);

/**
 * Whether the schema after only adds to the one before: new properties and new required names, with annotations free to change.
 * Anything else, a field removed, renamed or given another type, an enum value added or removed, a constraint changed, is a break.
 * @param {unknown} before
 * @param {unknown} after
 * @returns {boolean}
 */
export function onlyAdds(before, after) {
  if (Array.isArray(before) || Array.isArray(after)) {
    return Array.isArray(before) && Array.isArray(after) && before.length === after.length && before.every((b, i) => onlyAdds(b, after[i]));
  }
  if (typeof before !== 'object' || before === null || typeof after !== 'object' || after === null) return before === after;
  const keys = (o) => Object.keys(o).filter((k) => !ANNOTATIONS.has(k));
  if (keys(after).some((k) => !(k in before) && !ADDITIONS.has(k))) return false;
  // A new field where any other name already held its own values narrows what those names may hold.
  const added = Object.keys(after.properties ?? {}).filter((name) => !(name in (before.properties ?? {})));
  if (added.length && ((before.additionalProperties !== undefined && before.additionalProperties !== false) || 'patternProperties' in before)) return false;
  return keys(before).every((k) => {
    if (!(k in after)) return false;
    if (k === 'required') return before.required.every((name) => after.required.includes(name));
    // A new pattern constrains names that were free.
    if (k === 'patternProperties' && Object.keys(after[k]).some((pattern) => !(pattern in before[k]))) return false;
    if (k === 'properties' || MAPS.has(k)) return Object.entries(before[k]).every(([name, field]) => name in after[k] && onlyAdds(field, after[k][name]));
    return onlyAdds(before[k], after[k]);
  });
}

/**
 * @param {{ schemas: Map<string, string> }} before
 * @param {{ schemas: Map<string, string> }} after
 */
function changedSchemas(before, after) {
  const names = [...new Set([...before.schemas.keys(), ...after.schemas.keys()])].sort();
  return names.filter((n) => before.schemas.get(n) !== after.schemas.get(n));
}

/**
 * The errors of a change from before to after, each `{ version, schemas }`: the contract version (null before the contract existed)
 * and each schema file's text by name.
 * @param {{ version: { major: number, minor: number } | null, schemas: Map<string, string> }} before
 * @param {{ version: { major: number, minor: number }, schemas: Map<string, string> }} after
 */
export function bumpErrors(before, after) {
  if (before.version === null) return [];
  const changed = changedSchemas(before, after);
  const removed = changed.filter((n) => !after.schemas.has(n));
  const broken = changed.filter((n) => before.schemas.has(n) && after.schemas.has(n) && !onlyAdds(JSON.parse(before.schemas.get(n)), JSON.parse(after.schemas.get(n))));
  const [was, is] = [before.version, after.version];
  const shown = (v) => `${v.major}.${v.minor}`;
  const major = is.major === was.major + 1 && is.minor === 0;
  const minor = is.major === was.major && is.minor === was.minor + 1;
  if (!changed.length) return is.major === was.major && is.minor === was.minor ? [] : [`${FOLDER}/${VERSION} moves from ${shown(was)} to ${shown(is)} with no schema changed: keep ${shown(was)}`];
  if (removed.length && !major) return [`${FOLDER}: ${removed.join(', ')} removed: a removed document raises the major, to ${was.major + 1}.0 (now ${shown(is)})`];
  if (broken.length && !major) return [`${FOLDER}: ${broken.join(', ')} changed more than new fields: a field removed, renamed or retyped, an enum or a constraint changed raises the major, to ${was.major + 1}.0 (now ${shown(is)})`];
  if (major || minor) return [];
  return [`${FOLDER}: ${changed.join(', ')} changed: raise ${VERSION} one step from ${shown(was)}, to ${was.major}.${was.minor + 1} for a new document or field, to ${was.major + 1}.0 for a break (now ${shown(is)})`];
}

/**
 * Returns parent when base itself changed schemas without the required bump (for example, two concurrent bumps from the same version
 * merged without a conflict), so the catch-up bump is checked against parent on both the fix pull request and main.
 * @param {{ version: { major: number, minor: number } | null, schemas: Map<string, string> }} base
 * @param {{ version: { major: number, minor: number } | null, schemas: Map<string, string> } | null} parent
 */
export function effectiveBefore(base, parent) {
  if (!parent || parent.version === null || base.version === null) return base;
  return changedSchemas(parent, base).length && bumpErrors(parent, base).length ? parent : base;
}

function git(root, ...args) {
  const r = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr.trim()}`);
  return r.stdout;
}

function schemas(names, read) {
  return new Map(names.filter((n) => n.endsWith('.schema.json')).map((n) => [n, read(n)]));
}

function snapshotAt(root, ref) {
  // Empty where the commit has no contract yet.
  const listed = git(root, 'ls-tree', '-z', '--name-only', ref, '--', `${FOLDER}/`).split('\0').filter(Boolean).map((p) => p.slice(FOLDER.length + 1));
  const shown = (name) => git(root, 'show', `${ref}:${FOLDER}/${name}`);
  return { version: listed.includes(VERSION) ? JSON.parse(shown(VERSION)) : null, schemas: schemas(listed, shown) };
}

if (isMain(import.meta.url)) {
  const base = process.argv[2];
  if (process.argv.length !== 3 || !base || base.startsWith('-')) {
    console.error('usage: node .github/scripts/contract-bump.mjs <base>');
    process.exit(2);
  }
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
  const at = git(root, 'merge-base', base, 'HEAD').trim();
  const parent = spawnSync('git', ['rev-parse', '--verify', '-q', `${at}^1`], { cwd: root, encoding: 'utf8' });
  const before = effectiveBefore(snapshotAt(root, at), parent.status === 0 ? snapshotAt(root, parent.stdout.trim()) : null);
  const here = readdirSync(join(root, FOLDER));
  const errors = bumpErrors(
    before,
    { version: JSON.parse(readFileSync(join(root, FOLDER, VERSION), 'utf8')), schemas: schemas(here, (n) => readFileSync(join(root, FOLDER, n), 'utf8')) },
  );
  for (const e of errors) console.log(`::error::${e}`);
  if (errors.length) process.exit(1);
  console.log(`contract: ${FOLDER} and ${VERSION} agree with ${base}`);
}
