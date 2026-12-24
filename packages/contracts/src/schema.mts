// Extension schemas (a manifest's output, input, setting and reply schemas) are checked and applied by the bundled ajv package, Draft
// 2020-12, in strict mode. Nothing a third party writes reaches ajv's code generation beyond what is allowed here: a keyword list with no
// $ref, $data, format or custom keyword, a nesting, node and size cap on the schema, and a depth cap on the value. A schema or value
// over a cap, a keyword outside the list or any failure of ajv is an error, never a pass (fail closed).
import { createRequire } from 'node:module';
import { escaped } from '@cedarloom/shared/child';

export const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

export const MAX_DEPTH = 32;
export const MAX_NODES = 1000;
export const MAX_SCHEMA_BYTES = 64 * 1024;
export const MAX_VALUE_DEPTH = 128;
// A uniqueItems list is compared pairwise unless its items are of a scalar type, so it holds at most this many items otherwise.
export const MAX_UNIQUE_ITEMS = 256;
// writeOnly marks a secret: only a long-running action's reply may carry it (manifest.mts), and the app masks its field.
export const METADATA_KEYS = new Set(['title', 'description', 'default', 'examples', '$comment', 'writeOnly']);
export const VALIDATION_KEYS = new Set([
  'type', 'const', 'enum',
  'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf',
  'minLength', 'maxLength', 'pattern',
  'minItems', 'maxItems', 'uniqueItems', 'prefixItems', 'items',
  'required', 'properties', 'patternProperties', 'additionalProperties', 'minProperties', 'maxProperties',
  'allOf', 'anyOf', 'oneOf', 'not',
]);
const SCALAR_TYPES = new Set(['string', 'number', 'integer', 'boolean', 'null']);

const own = (o: Record<string, unknown>, key: string): unknown => (Object.hasOwn(o, key) ? o[key] : undefined);

const regex = (pattern: string) => { try { return new RegExp(pattern, 'u'); } catch { return null; } };

type Problem = { path: string; message: string };
type Failure = { instancePath?: string; message?: string; keyword: string; params: Record<string, unknown> };
type Check = { (value: unknown): boolean; errors?: Failure[] | null };
type Compiled = { check: Check } | { errors: string[] };

// The cleaned copy of a schema: only allowed keywords, with the comment keys (//...) and the ids ($id, $schema, which no reference
// reads) left out, or the problems it has. Every subschema is visited, so a keyword on a branch no value takes is refused too.
function clean(schema: unknown, path: string, depth: number, state: { nodes: number }, problems: Problem[]): unknown {
  if (depth > MAX_DEPTH) { problems.push({ path, message: `schema nesting exceeds ${MAX_DEPTH} levels` }); return undefined; }
  if (!isObject(schema)) { problems.push({ path, message: 'schema must be a JSON object' }); return undefined; }
  if (++state.nodes > MAX_NODES) { if (state.nodes === MAX_NODES + 1) problems.push({ path, message: `schema has more than ${MAX_NODES} subschemas` }); return undefined; }
  const out: [string, unknown][] = [];
  const sub = (value: unknown, at: string) => clean(value, at, depth + 1, state, problems);
  const list = (value: unknown, at: string) => (Array.isArray(value) ? value.map((item, i) => sub(item, `${at}[${i}]`)) : (problems.push({ path: at, message: 'must be an array of schemas' }), undefined));
  const map = (value: unknown, at: string) => (isObject(value)
    ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, sub(v, `${at}.${escaped(k)}`)]))
    : (problems.push({ path: at, message: 'must be an object of schemas' }), undefined));
  for (const [key, value] of Object.entries(schema)) {
    if (key.startsWith('//') || key === '$id' || key === '$schema') continue;
    if (!METADATA_KEYS.has(key) && !VALIDATION_KEYS.has(key)) { problems.push({ path, message: `unsupported JSON Schema keyword ${escaped(key)}` }); continue; }
    const at = `${path}.${key}`;
    if (key === 'pattern' && typeof value === 'string' && !regex(value)) problems.push({ path: at, message: 'must be a regular expression in Unicode mode' });
    if (key === 'patternProperties' && isObject(value)) for (const name of Object.keys(value)) if (!regex(name)) problems.push({ path: `${at}.${escaped(name)}`, message: 'must be a regular expression in Unicode mode' });
    if (key === 'prefixItems' || key === 'allOf' || key === 'anyOf' || key === 'oneOf') out.push([key, list(value, at)]);
    else if (key === 'properties' || key === 'patternProperties') out.push([key, map(value, at)]);
    else if (key === 'items' || key === 'additionalProperties') out.push([key, typeof value === 'boolean' ? value : sub(value, at)]);
    else if (key === 'not') out.push([key, sub(value, at)]);
    else out.push([key, value]);
  }
  const unique = own(schema, 'uniqueItems') === true;
  const items = own(schema, 'items');
  const scalar = isObject(items) && (typeof items['type'] === 'string' ? SCALAR_TYPES.has(items['type']) : Array.isArray(items['type']) && items['type'].every((t) => typeof t === 'string' && SCALAR_TYPES.has(t)));
  const maxItems = own(schema, 'maxItems');
  // ajv leaves the items that prefixItems covers out of its shortcut for scalar items, so a list that has both is refused.
  if (unique && Object.hasOwn(schema, 'prefixItems')) problems.push({ path: `${path}.uniqueItems`, message: 'cannot go with prefixItems' });
  else if (unique && !scalar && !(typeof maxItems === 'number' && maxItems <= MAX_UNIQUE_ITEMS)) {
    problems.push({ path: `${path}.uniqueItems`, message: `needs items of a scalar type, or maxItems of at most ${MAX_UNIQUE_ITEMS}` });
  }
  return Object.fromEntries(out);
}

// Exact decimal representation { mantissa, exp } where value === mantissa * 10^exp, for overflow-free exact multipleOf checks.
function toDecimal(n: number): { mantissa: bigint; exp: number } {
  const [coeff = '0', expPart = '0'] = Math.abs(n).toExponential().split('e');
  const [intPart = '0', fracPart = ''] = coeff.split('.');
  return { mantissa: BigInt(`${intPart}${fracPart}`.replace(/^0+/, '') || '0'), exp: Number(expPart) - fracPart.length };
}

// Whether value is a multiple of divisor, read as the decimals they are written as: 0.3 is a multiple of 0.1. Floating-point division,
// which ajv does for multipleOf, accepts 1e-13 for 1 and 1e20 for 3.
function isMultipleOf(value: number, divisor: number): boolean {
  if (!Number.isFinite(value) || !Number.isFinite(divisor) || divisor <= 0) return false;
  if (value === 0) return true;
  const v = toDecimal(value);
  const d = toDecimal(divisor);
  const minExp = Math.min(v.exp, d.exp);
  // Past this gap the digits no longer fit, and the value is no multiple.
  if (v.exp - minExp > 1000 || d.exp - minExp > 1000) return false;
  return (v.mantissa * 10n ** BigInt(v.exp - minExp)) % (d.mantissa * 10n ** BigInt(d.exp - minExp)) === 0n;
}

type Engine = { compile(schema: object): Check; validateSchema(schema: object): unknown; errors?: Failure[] | null; removeKeyword(keyword: string): unknown; addKeyword(definition: object): unknown };
const load = createRequire(import.meta.url);
// A fresh instance for each schema: nothing of one schema, by id or otherwise, carries to the next. The options turn off everything that
// changes a value or reads outside the schema, and own-property checks keep a key such as __proto__ from standing for a present one.
function engine(): Engine {
  const Ajv2020 = (load('ajv/dist/2020.js') as { default: new (options: object) => Engine }).default;
  const ajv = new Ajv2020({
    // validateSchema is off because compile() below checks the meta-schema first, for each error's place: always call it before compile.
    strict: true, validateSchema: false, strictTypes: false, strictRequired: false, strictTuples: false, allErrors: true, ownProperties: true, validateFormats: false,
    $data: false, useDefaults: false, coerceTypes: false, removeAdditional: false, addUsedSchema: false,
    code: { source: false, optimize: false },
  });
  // The one keyword of ajv that this file replaces: its multipleOf divides floating-point numbers. The schema never supplies code.
  ajv.removeKeyword('multipleOf');
  const multipleOf = (schema: number, data: number) => {
    const ok = isMultipleOf(data, schema);
    multipleOf.errors = ok ? null : [{ keyword: 'multipleOf', params: { multipleOf: schema }, message: `must be multiple of ${schema}` }];
    return ok;
  };
  multipleOf.errors = null as Check['errors'];
  ajv.addKeyword({ keyword: 'multipleOf', type: 'number', schemaType: 'number', errors: true, validate: multipleOf });
  return ajv;
}

// Compiled schemas by their cleaned text, so a schema edited in place compiles anew.
const compiled = new Map<string, Compiled>();
function compile(schema: unknown): Compiled {
  const problems: Problem[] = [];
  const copy = clean(schema, '$', 0, { nodes: 0 }, problems);
  let text = '';
  try { text = JSON.stringify(copy) ?? ''; } catch { problems.push({ path: '$', message: 'schema is too deeply nested to read' }); }
  if (Buffer.byteLength(text) > MAX_SCHEMA_BYTES) problems.push({ path: '$', message: `schema is larger than ${MAX_SCHEMA_BYTES} bytes` });
  if (problems.length) return { errors: problems.map(({ path, message }) => `${path}: ${message}`) };
  const known = compiled.get(text);
  if (known) return known;
  let result: Compiled;
  try {
    const ajv = engine();
    // The schema against the 2020-12 meta-schema first, so each error has its place in the schema.
    if (ajv.validateSchema(copy as object) !== true) result = { errors: [...new Set((ajv.errors ?? []).map((e) => `${located(e.instancePath ?? '', copy)}: ${escaped(e.message ?? e.keyword)}`))] };
    else result = { check: ajv.compile(copy as object) };
  } catch (error) {
    result = { errors: [`$: ${escaped(((error as Error).message || 'schema cannot be compiled').split('\n')[0] ?? '')}`] };
  }
  if (compiled.size >= 64) compiled.clear();
  compiled.set(text, result);
  return result;
}

// Validates the schema tree itself, returning all structural or unsupported-keyword errors.
export function schemaErrors(schema: unknown): string[] {
  const result = compile(schema);
  return 'errors' in result ? result.errors : [];
}

// Returns true if any node in a JSON Schema tree marks a value as secret (writeOnly, secret, x-secret, or format: password).
export function hasSecretSchema(schema: unknown, depth = 0): boolean {
  if (depth > MAX_DEPTH || !isObject(schema)) return false;
  if (own(schema, 'writeOnly') === true || own(schema, 'secret') === true || own(schema, 'x-secret') === true) return true;
  const format = own(schema, 'format');
  if (typeof format === 'string' && format.toLowerCase() === 'password') return true;
  for (const key of ['items', 'additionalProperties', 'not'] as const) {
    const sub = own(schema, key);
    if (isObject(sub) && hasSecretSchema(sub, depth + 1)) return true;
  }
  for (const key of ['prefixItems', 'allOf', 'anyOf', 'oneOf'] as const) {
    const list = own(schema, key);
    if (Array.isArray(list) && list.some((sub) => hasSecretSchema(sub, depth + 1))) return true;
  }
  for (const key of ['properties', 'patternProperties'] as const) {
    const map = own(schema, key);
    if (isObject(map) && Object.values(map).some((sub) => hasSecretSchema(sub, depth + 1))) return true;
  }
  return false;
}

// Whether value nests deeper than MAX_VALUE_DEPTH, read without recursion.
function tooDeep(value: unknown): boolean {
  const stack: [unknown, number][] = [[value, 1]];
  while (stack.length) {
    const [item, depth] = stack.pop() as [unknown, number];
    if (item === null || typeof item !== 'object') continue;
    if (depth > MAX_VALUE_DEPTH) return true;
    for (const child of Object.values(item)) stack.push([child, depth + 1]);
  }
  return false;
}

// The path of an error, $.name[2].key: a step into an array of the value is an index, any other a key.
function located(pointer: string, value: unknown): string {
  let at = value;
  return pointer.split('/').slice(1).reduce((path, part) => {
    const key = part.replaceAll('~1', '/').replaceAll('~0', '~');
    const into = Array.isArray(at);
    at = isObject(at) || into ? (at as Record<string, unknown>)[key] : undefined;
    return into ? `${path}[${key}]` : `${path}.${escaped(key)}`;
  }, '$');
}

// Validates schema first (fail-closed) and then checks value against it. Empty list means valid.
export function validateSchema(schema: unknown, value: unknown): string[] {
  const result = compile(schema);
  if ('errors' in result) return result.errors;
  if (tooDeep(value)) return [`$: value nesting exceeds ${MAX_VALUE_DEPTH} levels`];
  try {
    if (result.check(value)) return [];
  } catch (error) {
    return [`$: the value could not be checked (${escaped(((error as Error).message || 'failed').split('\n')[0] ?? '')})`];
  }
  const found = [...new Set((result.check.errors ?? []).map((e) => {
    const extra = e.keyword === 'additionalProperties' && typeof e.params['additionalProperty'] === 'string' ? ` ${escaped(e.params['additionalProperty'])}` : '';
    return `${located(e.instancePath ?? '', value)}: ${escaped(e.message ?? e.keyword)}${extra}`;
  }))];
  // A false from ajv with no error object is still a refusal.
  return found.length ? found : ['$: does not match the schema'];
}

// Whether a JSON value holds a number JSON cannot carry (1e999 parses as Infinity), which no schema check refuses.
export function hasNonFiniteNumber(value: unknown): boolean {
  if (typeof value === 'number') return !Number.isFinite(value);
  if (Array.isArray(value)) return value.some(hasNonFiniteNumber);
  if (isObject(value)) return Object.values(value).some(hasNonFiniteNumber);
  return false;
}
