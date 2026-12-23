import assert from 'node:assert/strict';
import { test } from 'node:test';
import { schemaErrors, validateSchema } from '../src/schema.mts';

const nested = (levels: number) => { let schema: object = { type: 'string' }; for (let i = 0; i < levels; i++) schema = { type: 'array', items: schema }; return schema; };

const paths = (errors: string[]) => errors.map((e) => e.split(':')[0]!);

test('extension schema: a keyword outside the allowed list is refused on any branch, before ajv sees it', () => {
  for (const keyword of ['$ref', '$data', '$defs', 'format', 'dependentRequired', 'if', 'unevaluatedProperties', 'x-secret', 'contains']) {
    assert.deepEqual(schemaErrors({ anyOf: [{ type: 'string' }, { [keyword]: 'a' }] }), [`$.anyOf[1]: unsupported JSON Schema keyword ${keyword}`], keyword);
  }
  assert.deepEqual(schemaErrors({ type: 'object', '// note': 'kept out', $id: 'urn:a', $schema: 'https://json-schema.org/draft/2020-12/schema' }), []);
});

test('extension schema: nesting, subschema count and size are capped', () => {
  assert.deepEqual(schemaErrors(nested(32)), []);
  assert.deepEqual(schemaErrors(nested(33)).map((e) => e.slice(e.indexOf(':'))), [': schema nesting exceeds 32 levels']);
  assert.deepEqual(schemaErrors({ allOf: Array.from({ length: 999 }, () => ({ type: 'string' })) }), []);
  assert.deepEqual(schemaErrors({ allOf: Array.from({ length: 1000 }, () => ({ type: 'string' })) }), ['$.allOf[999]: schema has more than 1000 subschemas']);
  assert.deepEqual(schemaErrors({ enum: ['x'.repeat(60_000)] }), []);
  assert.deepEqual(schemaErrors({ enum: ['x'.repeat(70_000)] }), ['$: schema is larger than 65536 bytes']);
  // The cap is in bytes: 30,000 characters of three bytes each are over it.
  assert.deepEqual(schemaErrors({ enum: ['\u4e2d'.repeat(30_000)] }), ['$: schema is larger than 65536 bytes']);
});

test('extension schema: a schema that is refused has each error at its place', () => {
  assert.deepEqual(paths(schemaErrors({ type: 'object', properties: { a: { type: 'array', items: { pattern: '(' } } }, patternProperties: { '[': {} } })).sort(), ['$.patternProperties.[', '$.properties.a.items.pattern']);
  assert.deepEqual(paths(schemaErrors({ type: 'object', properties: { b: { minimum: 'x' }, c: { type: 'nope' } } })).filter((p, i, all) => all.indexOf(p) === i).sort(), ['$.properties.b.minimum', '$.properties.c.type']);
  assert.deepEqual(paths(schemaErrors({ required: ['a', 'a'] })), ['$.required']);
});

test('extension schema: a uniqueItems list needs scalar items or a small maxItems, so no pairwise comparison runs on a large value', () => {
  const needs = ['$.uniqueItems: needs items of a scalar type, or maxItems of at most 256'];
  assert.deepEqual(schemaErrors({ type: 'array', uniqueItems: true }), needs);
  assert.deepEqual(schemaErrors({ type: 'array', uniqueItems: true, items: { type: 'object' } }), needs);
  assert.deepEqual(schemaErrors({ type: 'array', uniqueItems: true, items: { type: 'object' }, maxItems: 257 }), needs);
  assert.deepEqual(schemaErrors({ type: 'array', uniqueItems: true, items: { type: 'object' }, maxItems: 256 }), []);
  assert.deepEqual(schemaErrors({ type: 'array', uniqueItems: true, items: { type: ['string', 'null'] } }), []);
});

test('extension schema: a property name or value that looks like code is data, and a key such as __proto__ is not present unless it is an own key', () => {
  const key = `a"]; globalThis.cedarloomSchemaRan = 1; ["b`;
  const schema = JSON.parse(`{"type":"object","required":[${JSON.stringify(key)}, "__proto__"],"properties":{${JSON.stringify(key)}:{"enum":[${JSON.stringify(key)}]}}}`);
  assert.deepEqual(validateSchema(schema, { [key]: key, ['__proto__']: 1 }), []);
  assert.equal(validateSchema(schema, {}).length, 2);
  assert.equal('cedarloomSchemaRan' in globalThis, false);
});

test('extension schema: a value is checked as the schema says, and an error is at the path of its value', () => {
  const schema = { type: 'object', required: ['n'], properties: { n: { type: 'integer', minimum: 2 }, list: { type: 'array', prefixItems: [{ type: 'string' }], items: false }, 1: { type: 'string' } }, additionalProperties: false };
  assert.deepEqual(validateSchema(schema, { n: 3, list: ['a'] }), []);
  assert.deepEqual(paths(validateSchema(schema, { n: 1, list: ['a', 'b'], 1: 2, extra: 1 })).sort(), ['$', '$.1', '$.list', '$.n']);
  assert.deepEqual(paths(validateSchema({ type: 'array', items: { type: 'array', items: { type: 'string' } } }, [['a'], ['b', 1]])), ['$[1][1]']);
});

test('extension schema: multipleOf reads numbers as the decimals they are written as, and is exact', () => {
  const multiple = (of: number, value: number) => validateSchema({ type: 'number', multipleOf: of }, value).length === 0;
  assert.deepEqual([multiple(0.1, 0.3), multiple(0.1, 0.35), multiple(1, 1e-13), multiple(3, 1e20), multiple(0.25, 1e300), multiple(7, -21)], [true, false, false, false, true, true]);
  assert.deepEqual(paths(validateSchema({ type: 'object', properties: { a: { type: 'array', items: { type: 'number', multipleOf: 0.1 } } } }, { a: [0.1, 0.35] })), ['$.a[1]']);
});

test('extension schema: uniqueItems does not go with prefixItems, whose items ajv leaves out of its scalar shortcut', () => {
  const schema = { type: 'array', uniqueItems: true, prefixItems: [{ type: 'object' }, { type: 'object' }], items: { type: 'string' }, maxItems: 4 };
  assert.deepEqual(schemaErrors(schema), ['$.uniqueItems: cannot go with prefixItems']);
});

test('extension schema: a schema edited after its first use is checked again', () => {
  const schema = { type: 'string' };
  assert.deepEqual(validateSchema(schema, 'a'), []);
  schema.type = 'number';
  assert.equal(validateSchema(schema, 'a').length, 1);
});

test('extension schema: a value nested past 128 levels fails closed, one at 128 passes', () => {
  const value = (levels: number) => { let v: unknown = 'x'; for (let i = 0; i < levels; i++) v = [v]; return v; };
  assert.deepEqual(validateSchema({}, value(128)), []);
  assert.deepEqual(validateSchema({}, value(129)), ['$: value nesting exceeds 128 levels']);
  assert.deepEqual(validateSchema({ enum: [[1]] }, value(100_000)), ['$: value nesting exceeds 128 levels']);
});
