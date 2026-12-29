// The CLI's JSON contract version (cli/README.md#json-contract) follows from the schemas it covers: the documents documents.json
// promises to readers outside this repository, and the provider schemas. Every other schema changes freely. A pull request changes
// schemas only: the release pull request derives contract.json from the changes since the last release tag, so pull requests in
// parallel never meet on the version. A covered schema removed, taken off the list, or changed beyond new fields and annotations,
// raises the major; any other change of one the minor. A provider schema (providers/<capability>.schema.json, provider-contract.mjs)
// binds core and an extension both ways, so any change of it beyond annotations raises the major.
// The schemas of the file formats a person writes (FORMATS, site/docs/file-formats.mdx) have no part in that version: within the version of a
// format only optional fields are added, and anything else, a new allowed value too, needs a schema at a new address or the breaking mark.
// Usage: node .github/scripts/contract-bump.mjs <base> [--title=<title>]
//          fails where contract.json differs from the merge base with <base> other than as the release derives it and, with the pull
//          request's title, where a schema of the contract or of a file format breaks without the title marked breaking (`feat!:`: the squash commit is the title alone), or
//          where the release pull request holds another version than the derived one. The working tree counts, uncommitted files included.
//        node .github/scripts/contract-bump.mjs --derive [--write]
//          prints (with --write, writes) the version the schemas at HEAD take from the last v<x.y.z> tag before it.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { isMain } from './main.mjs';

const FOLDER = 'cli/contract';
const VERSION = 'contract.json';
const DOCUMENTS = 'documents.json';
// The published schemas of the file formats: two beside their loaders, and the folder format-schemas.mjs writes.
const FORMATS = ['packages/config/src/cedarloom.schema.json', 'packages/config/src/flow-template.schema.json', 'site/schema/'];
// Keywords that only annotate a schema: a change to them changes no document. A default, too, says what a reader may assume, not what
// a document holds.
const ANNOTATIONS = new Set(['$comment', 'default', 'description']);
// Keywords a schema may gain without a break: a new field, or a field it now always holds.
const ADDITIONS = new Set(['properties', 'required']);
// Keywords whose value maps names to schemas, compared name by name.
const MAPS = new Set(['$defs', 'patternProperties']);

// Keywords that only annotate the schema of a file format, beside those.
const FORMAT_ANNOTATIONS = new Set(['title', 'examples']);

/**
 * Whether the schema after only adds optional fields to the one before, of a file a person writes: a field that was there takes the same
 * values as before.
 * @param {unknown} before
 * @param {unknown} after
 * @returns {boolean}
 */
function onlyAddsOptional(before, after) {
  if (Array.isArray(before) || Array.isArray(after)) {
    return Array.isArray(before) && Array.isArray(after) && before.length === after.length && before.every((b, i) => onlyAddsOptional(b, after[i]));
  }
  if (typeof before !== 'object' || before === null || typeof after !== 'object' || after === null) return before === after;
  const keys = (o) => Object.keys(o).filter((k) => !ANNOTATIONS.has(k) && !FORMAT_ANNOTATIONS.has(k));
  if (keys(after).some((k) => !(k in before) && k !== 'properties')) return false;
  // A new field whose name a file could already use, for any value or a comment, narrows it.
  const free = (name) => before.additionalProperties !== false || Object.keys(before.patternProperties ?? {}).some((pattern) => new RegExp(pattern, 'u').test(name));
  if (Object.keys(after.properties ?? {}).some((name) => !(name in (before.properties ?? {})) && free(name))) return false;
  return keys(before).every((k) => {
    if (!(k in after)) return false;
    if (k === 'required') return before.required.length === after.required.length && before.required.every((name) => after.required.includes(name));
    if (k === 'patternProperties' && Object.keys(after[k]).length !== Object.keys(before[k]).length) return false;
    if (k === 'properties' || MAPS.has(k)) return Object.entries(before[k]).every(([name, field]) => name in after[k] && onlyAddsOptional(field, after[k][name]));
    return onlyAddsOptional(before[k], after[k]);
  });
}

/**
 * Whether the schema after only adds to the one before: new properties and new required names, with annotations free to change.
 * Anything else, a field removed, renamed or given another type, an enum value added or removed, a constraint changed, is a break.
 * @param {unknown} before
 * @param {unknown} after
 * @returns {boolean}
 */
function onlyAdds(before, after) {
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
 * The schemas the version covers: those of the promised documents, and the provider schemas; all of them where no list says which.
 * @param {Map<string, string>} schemas
 * @param {string[] | null} documents
 */
export const covered = (schemas, documents) => (documents === null ? schemas : new Map([...schemas].filter(([name]) => name.startsWith('providers/') || documents.includes(name.slice(0, -'.schema.json'.length)))));

/**
 * The change from the schemas before to those after, each schema file's text by name: the schemas it breaks (removed, or changed
 * beyond new fields and annotations), the schemas it changes or adds, and the step it takes, major, minor or none.
 * @param {Map<string, string>} before
 * @param {Map<string, string>} after
 * @param {(name: string, before: unknown, after: unknown) => boolean} [kept] whether a changed schema breaks nothing
 */
function changeOf(before, after, kept = (n, a, b) => onlyAdds(a, b) && (!n.startsWith('providers/') || onlyAdds(b, a))) {
  const names = [...new Set([...before.keys(), ...after.keys()])].sort();
  const changed = names.filter((n) => before.get(n) !== after.get(n));
  const broken = changed.filter((n) => !after.has(n) || (before.has(n) && !kept(n, JSON.parse(before.get(n)), JSON.parse(after.get(n)))));
  return { changed, broken, step: broken.length ? 'major' : changed.length ? 'minor' : 'none' };
}

/**
 * The version the schemas after take from a release at version with the schemas before.
 * @param {{ major: number, minor: number }} version
 * @param {Map<string, string>} before
 * @param {Map<string, string>} after
 */
export function derive(version, before, after) {
  const { step } = changeOf(before, after);
  return step === 'major' ? { major: version.major + 1, minor: 0 } : step === 'minor' ? { major: version.major, minor: version.minor + 1 } : version;
}

// A title marked breaking, as Conventional Commits and release-please read it: `!` before its colon.
const markedBreaking = (title) => /^\w+(\([^)]*\))?!:/.test(title);

/**
 * The errors of a pull request that changes the schemas of the file formats from base to head, each file's text by its path, under title,
 * null where unknown. shipped: those the last release holds, null where no release tag precedes it. A break counts where it breaks base's and
 * the release's: a form no release shipped needs no mark, nor does a new field after a break main already carries.
 * @param {Map<string, string>} base
 * @param {Map<string, string>} head
 * @param {string | null} title
 * @param {Map<string, string> | null} [shipped]
 */
export function formatErrors(base, head, title, shipped = null) {
  if (title === null || markedBreaking(title)) return [];
  const brokenSince = (from) => changeOf(from, head, (_, a, b) => onlyAddsOptional(a, b)).broken;
  const broken = brokenSince(base).filter((name) => shipped === null || brokenSince(shipped).includes(name));
  return broken.length ? [`${broken.join(', ')} removed, or changed beyond new optional fields and annotations: within a version of a file format only optional fields are added, so publish a new version at a new address or mark the title breaking, as in feat!:`] : [];
}

// The release pull request's title (release-please-config.json pull-request-title-pattern).
const RELEASE_TITLE = /^chore\(main\): release cedarloom v/;

/**
 * The errors of a pull request from base to head, each `{ version, schemas }`: the contract version and each covered schema file's text by
 * name. release: the version the release derives at head (derive), null where no release tag precedes it. title: the pull request's,
 * null where unknown, which leaves the breaking mark and the release pull request's version unchecked. shipped: the schemas the last
 * release holds by name, null where no release tag precedes it. A schema this pull request changes counts as broken where it breaks
 * the last release's, not main's, and one no release shipped needs no breaking mark.
 * @param {{ version: { major: number, minor: number }, schemas: Map<string, string> }} base
 * @param {{ version: { major: number, minor: number }, schemas: Map<string, string> }} head
 * @param {{ major: number, minor: number } | null} release
 * @param {string | null} title
 * @param {Map<string, string> | null} [shipped]
 */
export function contractErrors(base, head, release, title, shipped = null) {
  const shown = (v) => `${v.major}.${v.minor}`;
  const same = (a, b) => a.major === b.major && a.minor === b.minor;
  const errors = [];
  if (!same(base.version, head.version) && !(release && same(head.version, release))) {
    errors.push(`${FOLDER}/${VERSION} changes only in the release pull request, which derives it from the schemas: keep ${shown(base.version)} (now ${shown(head.version)})`);
  }
  if (title !== null && RELEASE_TITLE.test(title) && release && !same(head.version, release)) {
    errors.push(`${FOLDER}/${VERSION}: the release pull request takes ${shown(release)}, the version its schemas derive from the last release (now ${shown(head.version)})`);
  }
  const changed = changeOf(base.schemas, head.schemas).changed;
  const broken = shipped === null ? changeOf(base.schemas, head.schemas).broken : changeOf(shipped, head.schemas).broken.filter((name) => changed.includes(name));
  if (broken.length && title !== null && !markedBreaking(title)) {
    errors.push(`${FOLDER}: ${broken.join(', ')} removed, no longer promised, or changed beyond new fields and annotations: the release raises the major, so mark the title breaking, as in feat!:`);
  }
  return errors;
}

function git(root, ...args) {
  const r = spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 26 });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.error?.message ?? r.stderr.trim()}`);
  return r.stdout;
}

if (isMain(import.meta.url)) {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { derive: { type: 'boolean' }, write: { type: 'boolean' }, title: { type: 'string' } } });
  const [base] = positionals;
  if (values.derive ? positionals.length || values.title !== undefined : positionals.length !== 1 || !base || base.startsWith('-') || values.write) {
    console.error('usage: node .github/scripts/contract-bump.mjs <base> [--title=<title>] | --derive [--write]');
    process.exit(2);
  }
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
  // The version and the covered schemas of a tree, from its files' names and a read of one.
  const contractOf = (names, read) => {
    const json = (name) => (names.includes(name) ? JSON.parse(read(name)) : null);
    return { version: json(VERSION), schemas: covered(new Map(names.filter((n) => n.endsWith('.schema.json')).map((n) => [n, read(n)])), json(DOCUMENTS)) };
  };
  const at = (commit) => contractOf(
    git(root, 'ls-tree', '-r', '-z', '--name-only', commit, '--', `${FOLDER}/`).split('\0').filter(Boolean).map((p) => p.slice(FOLDER.length + 1)),
    (name) => git(root, 'show', `${commit}:${FOLDER}/${name}`),
  );
  const here = contractOf(readdirSync(join(root, FOLDER), { recursive: true }), (name) => readFileSync(join(root, FOLDER, name), 'utf8'));
  // The schemas of the file formats by path, at a commit and in the working tree.
  const formatsAt = (commit) => new Map(git(root, 'ls-tree', '-r', '-z', '--name-only', commit, '--', ...FORMATS).split('\0').filter(Boolean).map((p) => [p, git(root, 'show', `${commit}:${p}`)]));
  const formatsHere = () => new Map(FORMATS.flatMap((p) => (p.endsWith('/') ? readdirSync(join(root, p)).map((name) => p + name) : [p])).filter((p) => existsSync(join(root, p))).map((p) => [p, readFileSync(join(root, p), 'utf8')]));
  // The last release before HEAD with a contract, null without one.
  const tag = spawnSync('git', ['describe', '--tags', '--abbrev=0', '--match', 'v[0-9]*', 'HEAD'], { cwd: root, encoding: 'utf8' }).stdout.trim();
  const released = tag ? at(tag) : null;
  const release = released?.version ? derive(released.version, released.schemas, here.schemas) : null;
  if (values.derive) {
    const version = release ?? here.version;
    if (values.write) writeFileSync(join(root, FOLDER, VERSION), `${JSON.stringify(version, null, 2)}\n`);
    console.log(`${version.major}.${version.minor}`);
  } else {
    const from = git(root, 'merge-base', base, 'HEAD').trim(), was = at(from), title = values.title ?? null;
    const errors = [
      ...(was.version === null ? [] : contractErrors({ version: was.version, schemas: was.schemas }, here, release, title, released ? released.schemas : null)),
      ...formatErrors(formatsAt(from), formatsHere(), title, tag ? formatsAt(tag) : null),
    ];
    for (const e of errors) console.log(`::error::${e}`);
    if (errors.length) process.exit(1);
    console.log(`contract: ${FOLDER}, ${VERSION} and the schemas of the file formats agree with ${base}${values.title === undefined ? '' : ' and the pull request title'}`);
  }
}
