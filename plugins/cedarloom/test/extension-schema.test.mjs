import assert from 'node:assert/strict';
import { test } from 'node:test';
import { schemaErrors, validateSchema } from '../extensions/schema.mts';

const nested = (levels) => { let schema = { type: 'string' }; for (let i = 0; i < levels; i++) schema = { type: 'array', items: schema }; return schema; };

test('extension schema: a keyword outside the allowed list is refused on any branch, before ajv sees it', () => {
  for (const keyword of ['$ref', '$data', '$defs', 'format', 'dependentRequired', 'if', 'unevaluatedProperties', 'x-secret', 'contains']) {
    assert.deepEqual(schemaErrors({ anyOf: [{ type: 'string' }, { [keyword]: 'a' }] }), [`$.anyOf[1]: unsupported JSON Schema keyword ${keyword}`], keyword);
  }
  assert.deepEqual(schemaErrors({ type: 'object', '// note': 'kept out', $id: 'urn:a', $schema: 'https://json-schema.org/draft/2020-12/schema' }), []);
});

test('extension schema: nesting, subschema count and size are capped', () => {
  assert.deepEqual(schemaErrors(nested(32)), []);
  assert.deepEqual(schemaErrors(nested(33)), ['$.items.items.items.items.items.items.items.items.items.items.items.items.items.items.items.items.items.items.items.items.items.items.items.items.items.items.items.items.items.items.items.items.items: schema nesting exceeds 32 levels']);
  assert.deepEqual(schemaErrors({ allOf: Array.from({ length: 999 }, () => ({ type: 'string' })) }), []);
  assert.deepEqual(schemaErrors({ allOf: Array.from({ length: 1000 }, () => ({ type: 'string' })) }), ['$.allOf[999]: schema has more than 1000 subschemas']);
  assert.deepEqual(schemaErrors({ enum: ['x'.repeat(70_000)] }), ['$: schema is larger than 65536 bytes']);
});

test('extension schema: a uniqueItems list needs scalar items or a small maxItems, so no pairwise comparison runs on a large value', () => {
  const message = '$.uniqueItems: needs items of a scalar type, or maxItems of at most 256';
  assert.deepEqual(schemaErrors({ type: 'array', uniqueItems: true }), [message]);
  assert.deepEqual(schemaErrors({ type: 'array', uniqueItems: true, items: { type: 'object' } }), [message]);
  assert.deepEqual(schemaErrors({ type: 'array', uniqueItems: true, items: { type: 'object' }, maxItems: 257 }), [message]);
  assert.deepEqual(schemaErrors({ type: 'array', uniqueItems: true, items: { type: 'object' }, maxItems: 256 }), []);
  assert.deepEqual(schemaErrors({ type: 'array', uniqueItems: true, items: { type: ['string', 'null'] } }), []);
});

test('extension schema: a property name or value that looks like code is data, and a key such as __proto__ is not present unless it is an own key', () => {
  const key = `a"]; globalThis.cedarloomSchemaRan = 1; ["b`;
  const schema = JSON.parse(`{"type":"object","required":[${JSON.stringify(key)}, "__proto__"],"properties":{${JSON.stringify(key)}:{"enum":[${JSON.stringify(key)}]}}}`);
  assert.deepEqual(validateSchema(schema, { [key]: key, ['__proto__']: 1 }), []);
  assert.deepEqual(validateSchema(schema, {}), [`$: must have required property '${key}'`, "$: must have required property '__proto__'"]);
  assert.equal(globalThis.cedarloomSchemaRan, undefined);
});

test('extension schema: a value is checked as the schema says, with the old exact-decimal multipleOf', () => {
  const schema = { type: 'object', required: ['n'], properties: { n: { type: 'integer', minimum: 2, multipleOf: 0.5 }, list: { type: 'array', prefixItems: [{ type: 'string' }], items: false } }, additionalProperties: false };
  assert.deepEqual(validateSchema(schema, { n: 3, list: ['a'] }), []);
  assert.deepEqual(validateSchema(schema, { n: 1, list: ['a', 'b'], extra: 1 }), ['$: must NOT have additional properties extra', '$.n: must be >= 2', '$.list: must NOT have more than 1 items']);
  assert.deepEqual(validateSchema({ type: 'number', multipleOf: 0.1 }, 0.3), []);
  assert.deepEqual(validateSchema({ type: 'number', multipleOf: 0.1 }, 0.35), ['$: must be multiple of 0.1']);
});

test('extension schema: a value nested past 128 levels fails closed, one at 128 passes', () => {
  const value = (levels) => { let v = 'x'; for (let i = 0; i < levels; i++) v = [v]; return v; };
  assert.deepEqual(validateSchema({}, value(128)), []);
  assert.deepEqual(validateSchema({}, value(129)), ['$: value nesting exceeds 128 levels']);
  assert.deepEqual(validateSchema({ enum: [[1]] }, value(100_000)), ['$: value nesting exceeds 128 levels']);
});
