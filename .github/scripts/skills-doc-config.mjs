// What skills-doc.mjs writes and checks for the config: the cedarloom.json schema from one part per kind of setting, its copies, and the
// validators of the loader's forms.
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkedPart, formHash } from '../../packages/config/src/check.mts';
import { FEATURES, MAX_WORKERS } from '../../packages/config/src/config.mts';
import { checkedForms, namedForms } from '../../packages/config/src/forms.mts';
import { schemaErrors } from '../../packages/contracts/src/schema.mts';
import { PROJECT_LEVELS } from '../../packages/shared/src/ranks.mts';
import { featureErrors } from './skills-doc.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const CONFIG = 'packages/config';
const SCHEMA = `${CONFIG}/src/cedarloom.schema.json`;
const TEMPLATE_SCHEMA = `${CONFIG}/src/flow-template.schema.json`;
// The parts in the order the schema, and so the site's Settings page, lists their keys: project.json is the frame around the kinds.
const PARTS = ['project', 'roles', 'guard', 'merge', 'branch-rules', 'monitor', 'flow', 'alerts', 'watch', 'actions', 'providers'];

const read = (path) => readFileSync(`${root}/${path}`, 'utf8');
const json = (path) => JSON.parse(read(path));

// The line width of the app's formatter (app/biome.json), which checks the fixture this file writes.
const WIDTH = 120;
// value on one line, null where a list in it holds an object.
function onOneLine(value) {
  if (!Array.isArray(value)) return value === null || typeof value !== 'object' ? JSON.stringify(value) : null;
  const items = value.map(onOneLine);
  return items.includes(null) ? null : `[${items.join(', ')}]`;
}
/** value as JSON, two spaces a level, a list of plain values on one line where it fits. used: what stands on its line before and after it. */
function pretty(value, indent = '', used = 0) {
  const inner = `${indent}  `;
  if (Array.isArray(value) && value.length) {
    const flat = onOneLine(value);
    if (flat !== null && indent.length + used + flat.length <= WIDTH) return flat;
    return `[\n${value.map((item) => `${inner}${pretty(item, inner, 1)}`).join(',\n')}\n${indent}]`;
  }
  if (value === null || typeof value !== 'object' || !Object.keys(value).length) return JSON.stringify(value);
  return `{\n${Object.entries(value).map(([key, item]) => `${inner}${JSON.stringify(key)}: ${pretty(item, inner, JSON.stringify(key).length + 3)}`).join(',\n')}\n${indent}}`;
}

/** The one schema of parts, by name: the frame's keywords, and every part's $defs and properties, each name in one part. */
function assemble(parts) {
  const { properties: _, ...frame } = parts[0][1];
  const merged = (field) => {
    const owner = new Map();
    return Object.fromEntries(parts.flatMap(([name, part]) => Object.entries(part[field] ?? {}).map(([key, form]) => {
      if (owner.has(key)) throw new Error(`${CONFIG}/schema: ${field} ${key} is in ${owner.get(key)}.json and in ${name}.json`);
      owner.set(key, name);
      return [key, form];
    })));
  };
  return { ...frame, $defs: merged('$defs'), properties: merged('properties') };
}
// The settings of an object schema: its properties and those of its allOf.
const settingsOf = (node) => Object.assign({}, ...(node.allOf ?? []).map((part) => part.properties), node.properties);
/** Gives each setting of the project config's node the title of the form's of the same key, so a setting's name is written once. */
function nameSettings(node, form, defs) {
  const target = node.$ref ? defs[node.$ref.replace('#/$defs/', '')] : node;
  const forms = settingsOf(form);
  for (const [key, setting] of Object.entries(settingsOf(target))) {
    if (!forms[key]) continue;
    if (forms[key].title) setting.title = forms[key].title;
    nameSettings(setting, forms[key], defs);
  }
  // A map's entries have the same settings in both.
  const entry = (map) => Object.entries(map.patternProperties ?? {}).find(([pattern]) => pattern !== '^//')?.[1] ?? map.additionalProperties;
  if (typeof entry(target) === 'object' && typeof entry(form) === 'object') nameSettings(entry(target), entry(form), defs);
}
function projectSchema() {
  const files = readdirSync(`${root}/${CONFIG}/schema`).map((file) => file.replace(/\.json$/, ''));
  const stray = files.filter((name) => !PARTS.includes(name));
  if (stray.length) throw new Error(`${CONFIG}/schema: ${stray.join(', ')}: no part of PARTS in .github/scripts/skills-doc-config.mjs`);
  const schema = assemble(PARTS.map((name) => [name, json(`${CONFIG}/schema/${name}.json`)]));
  // The loader's own maximum, so no second place states it.
  const { minimum, description, ...form } = schema.properties.limits.properties.maxWorkers;
  schema.properties.limits.properties.maxWorkers = { ...form, minimum, maximum: MAX_WORKERS, description };
  const forms = namedForms();
  // An own guard rule is given in the loader's own form, but that a project config switches none off.
  const own = forms.guard.properties.rules.patternProperties['^custom-'], { title } = own.properties.enabled;
  const enabled = { title, type: 'boolean', enum: [true], default: true, description: 'The rule is on. This file cannot switch it off: remove the rule instead.' };
  schema.properties.guard.properties.rules.patternProperties['^custom-'] = { ...own, properties: { ...own.properties, enabled } };
  nameSettings(schema, { properties: forms }, schema.$defs);
  return pretty(schema);
}

// The keywords of a checked part that hold forms: by name, in a list, or one.
const BY_NAME = ['properties', 'patternProperties'], LISTED = ['anyOf', 'prefixItems'], ONE = ['items', 'additionalProperties'];
/** form with make(held) in place of each form it holds. The items of a uniqueItems list stay: ajv compares them by its own helper where it sees no type. */
const mapHeld = (form, make) => Object.fromEntries(Object.entries(form).map(([key, value]) => [key,
  BY_NAME.includes(key) ? Object.fromEntries(Object.entries(value).map(([name, held]) => [name, make(held)]))
  : LISTED.includes(key) ? value.map(make)
  : ONE.includes(key) && typeof value === 'object' && !form.uniqueItems ? make(value)
  : value]));
/** parts, each form that stands in them more than once taken out and named by a $ref, so ajv compiles it once: the parts and what was taken out, by name. */
function shareForms(parts) {
  const seen = new Map();
  const count = (form) => {
    const text = JSON.stringify(form), times = (seen.get(text) ?? 0) + 1;
    seen.set(text, times);
    if (times === 1) mapHeld(form, count);
  };
  parts.forEach(count);
  const names = new Map(), shared = {};
  const refer = (form) => {
    const text = JSON.stringify(form);
    // A form of one plain type is as short as a call of its validator.
    if (seen.get(text) < 2 || text.length < 40) return mapHeld(form, refer);
    if (!names.has(text)) {
      const name = `shared${names.size}`;
      names.set(text, name);
      shared[name] = mapHeld(form, refer);
    }
    return { $ref: names.get(text) };
  };
  return { parts: parts.map((part) => mapHeld(part, refer)), shared };
}

// The validators' module: ajv compiles each form in strict mode, under the caps on an extension's schema (packages/contracts/src/schema.mts),
// into code of its own. No code of ajv may be in it, nor an import of one: a form that needs a helper of ajv is written another way.
function validatorsModule() {
  const load = createRequire(import.meta.url);
  const Ajv = load('ajv/dist/2020.js').default, standalone = load('ajv/dist/standalone').default;
  const ajv = new Ajv({
    strict: true, strictTypes: false, strictRequired: false, strictTuples: false, allErrors: true, ownProperties: true, messages: false, validateFormats: false, inlineRefs: false,
    code: { source: true, esm: true, lines: true },
  });
  // The caps take no unevaluatedProperties or unevaluatedItems, the one reader of what ajv then tracks in each validator.
  ajv.opts.unevaluated = false;
  const forms = Object.entries(checkedForms());
  const { parts, shared } = shareForms(forms.map(([name, form]) => {
    const part = checkedPart(form), problems = schemaErrors(part);
    if (problems.length) throw new Error(`the form of ${name}: ${problems.join('; ')}`);
    return part;
  }));
  for (const [name, part] of Object.entries(shared)) ajv.addSchema(part, name);
  parts.forEach((part, i) => ajv.addSchema(part, `form${i}`));
  const code = standalone(ajv, Object.fromEntries(forms.map((_, i) => [`form${i}`, `form${i}`])));
  const exported = new Map([...code.matchAll(/export const (form\d+) = (validate\d+);/g)].map(([, id, name]) => [id, name]));
  const read = code.replaceAll(/export const form\d+ = validate\d+;/g, '').replace(/^"use strict";/, '')
    // Of a failure, check.mts reads its place and the key it names.
    .replaceAll(/schemaPath:"(?:[^"\\]|\\.)*",keyword:"\w+",/g, '')
    .replaceAll(/params:\{(?!additionalProperty|missingProperty)(?:"(?:[^"\\]|\\.)*"|[^"{}])*\}/g, 'params:{}')
    // CodeQL notes the null check of a function's first failure as always true, so each failure is added by a call.
    .replaceAll(/if\(vErrors === null\)\{\nvErrors = \[(err\d+)\];\n\}\nelse \{\nvErrors\.push\(\1\);\n\}/g, 'vErrors = joined(vErrors, [$1]);')
    // ajv copies all failures so far for each value that fails, and takes a list's second "__proto__" for its first.
    .replaceAll(/vErrors === null \? (validate\d+\.errors) : vErrors\.concat\(\1\)/g, 'joined(vErrors, $1)').replaceAll(/(const indices\d+ = )\{\};/g, '$1Object.create(null);')
    // What nothing reads: CodeQL's warning on it holds a pull request.
    .replaceAll(/^(?:let j\d+;|j\d+ = indices\d+\[item\d+\];|var valid\d+ = _errs\d+ === errors;(?=\n\}))\n/gm, '');
  const body = read.replaceAll(/^const (schema\d+) = .*\n/gm, (line, name) => (read.split(name).length === 2 ? '' : line));
  const foreign = body.match(/\brequire\(|\bimport\b|\bexport\b|ucs2length|\bequal\b|\.concat\(|indices\d+ = \{|vErrors === null/)?.[0];
  if (foreign || exported.size !== forms.length) throw new Error(`the validators need code of ajv (${foreign ?? 'an export is missing'}): write the form without it, as with a type for the items of a uniqueItems list`);
  return `/* oxlint-disable */
// @ts-nocheck
// Written by .github/scripts/skills-doc.mjs from the forms in packages/config/src (forms.mts): each form's validator and the hash of its form.
export type Failure = { instancePath: string; params: { additionalProperty?: string; missingProperty?: string } };
type Validator = { form: string; check: { (value: unknown): boolean; errors?: Failure[] | null } };
export const validators: Record<string, Validator | undefined> = {
${forms.map(([name, form], i) => `  ${JSON.stringify(name)}: { form: '${formHash(form)}', check: ${exported.get(`form${i}`)} },`).join('\n')}
};
function joined(all, more) {
  if (all === null) return more;
  for (const failure of more) all.push(failure);
  return all;
}
${body}
`;
}

/**
 * Each file of the config in the order they are written: its path, what it is made of and its text. The fixture's comes from another
 * process, whose loader checks its own defaults with the validators written before it.
 * @returns {[string, string, () => string][]}
 */
export function configFiles() {
  const schema = `${projectSchema()}\n`;
  return [
    [`${CONFIG}/src/validators.mts`, `the forms in ${CONFIG}/src/`, validatorsModule],
    [SCHEMA, `the parts in ${CONFIG}/schema/`, () => schema],
    ['site/static/schema/cedarloom.json', `the parts in ${CONFIG}/schema/`, () => schema],
    ['site/static/schema/flow-template.json', TEMPLATE_SCHEMA, () => read(TEMPLATE_SCHEMA)],
    ['app/packages/use-cases/src/fixtures/config-schema.json', 'cedarloom config schema --json', () => `${pretty(JSON.parse(execFileSync(process.execPath, [`${root}/${CONFIG}/src/config.mts`, '--schema'], { encoding: 'utf8', maxBuffer: 1 << 25 })))}\n`],
  ];
}

/**
 * What is wrong in what is written by hand: the schema parts against the loader's features and levels, and the shipped flow templates
 * against the schema their authors' editors read.
 */
export function configErrors() {
  const schema = json(SCHEMA);
  // Its $ref and dependentRequired lie outside the caps on an extension's schema, so it compiles here alone.
  const Ajv = createRequire(import.meta.url)('ajv/dist/2020.js').default;
  const fits = new Ajv({ strict: true, strictTypes: false, strictRequired: false, strictTuples: false, allErrors: true }).compile(json(TEMPLATE_SCHEMA));
  const flows = 'plugins/cedarloom/skills/workflow/assets/flows';
  return [
    ...featureErrors(schema, FEATURES).map((error) => `${CONFIG}/schema/guard.json: ${error}, as FEATURES in ${CONFIG}/src/config.mts gives it`),
    // A project config's autonomy.level takes PROJECT_LEVELS, in their order.
    ...(JSON.stringify(schema.properties.autonomy?.properties?.level?.enum) === JSON.stringify(PROJECT_LEVELS) ? [] : [`${CONFIG}/schema/actions.json: autonomy.level's enum is not ${PROJECT_LEVELS.join(', ')}, as PROJECT_LEVELS in packages/shared/src/ranks.mts gives it`]),
    ...readdirSync(`${root}/${flows}`).filter((file) => file.endsWith('.flow.json')).flatMap((file) => (fits(json(`${flows}/${file}`)) ? [] : fits.errors.map((e) => `${flows}/${file}: ${e.instancePath || '/'} ${e.message}, as ${TEMPLATE_SCHEMA} gives it`))),
  ];
}
