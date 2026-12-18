import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bumpErrors, effectiveBefore } from './contract-bump.mjs';

const v = (major, minor) => ({ major, minor });
const schemas = (entries) => new Map(Object.entries(entries));
const todo = '{"type":"object","properties":{"steps":{"type":"array"}},"required":["steps"]}';
const list = '{"type":"array"}';
const before = { version: v(1, 2), schemas: schemas({ 'todo.schema.json': todo, 'list.schema.json': list }) };

test('contract bump: a schema that only adds fields, or an added schema, takes one step up, minor or major', () => {
  const changed = schemas({
    'todo.schema.json': '{"$comment":"read by the panel","type":"object","properties":{"steps":{"type":"array"},"at":{"type":"string"}},"required":["at","steps"]}',
    'list.schema.json': list,
  });
  const added = schemas({ 'todo.schema.json': todo, 'list.schema.json': list, 'tasks.schema.json': list });
  for (const s of [changed, added]) {
    assert.deepEqual(bumpErrors(before, { version: v(1, 3), schemas: s }), []);
    assert.deepEqual(bumpErrors(before, { version: v(2, 0), schemas: s }), []);
    for (const version of [v(1, 2), v(1, 4), v(2, 1), v(1, 1), v(0, 9)]) assert.equal(bumpErrors(before, { version, schemas: s }).length, 1, JSON.stringify(version));
  }
  assert.deepEqual(bumpErrors(before, { version: v(1, 2), schemas: changed }), ['cli/contract: todo.schema.json changed: raise contract.json one step from 1.2, to 1.3 for a new document or field, to 2.0 for a break (now 1.2)']);
});

test('contract bump: a default removed, added or changed is an annotation, which takes the minor', () => {
  const withDefault = (value) => `{"type":"object","properties":{"near":{"type":"integer"${value}}},"required":["near"]}`;
  const was = { version: v(1, 2), schemas: schemas({ 'thresholds.schema.json': withDefault(',"default":5') }) };
  for (const value of ['', ',"default":10']) {
    assert.deepEqual(bumpErrors(was, { version: v(1, 3), schemas: schemas({ 'thresholds.schema.json': withDefault(value) }) }), [], value);
  }
  assert.deepEqual(bumpErrors(before, { version: v(1, 3), schemas: schemas({ 'todo.schema.json': todo.replace('"type":"array"', '"type":"array","default":[]'), 'list.schema.json': list }) }), []);
});

test('contract bump: a field removed, renamed or retyped, a required name dropped, an enum or a constraint changed takes the major', () => {
  const breaks = [
    '{"type":"object","properties":{},"required":[]}',
    '{"type":"object","properties":{"stepList":{"type":"array"}},"required":["stepList"]}',
    '{"type":"object","properties":{"steps":{"anyOf":[{"type":"array"},{"type":"null"}]}},"required":["steps"]}',
    '{"type":"object","properties":{"steps":{"type":"array"}}}',
    '{"type":"object","properties":{"steps":{"type":"array","items":{"enum":["a"]}}},"required":["steps"]}',
    '{"type":"object","properties":{"steps":{"type":"array","maxItems":9}},"required":["steps"]}',
  ];
  const map = '{"type":"object","additionalProperties":{"type":"boolean"},"$defs":{"required":{"type":"string"}}}';
  breaks.push(
    ['{"type":"object","properties":{"beta":{"type":"string"}},"additionalProperties":{"type":"boolean"},"$defs":{"required":{"type":"string"}}}', map],
    ['{"type":"object","additionalProperties":{"type":"boolean"},"$defs":{"required":{"type":"string","pattern":"^a"}}}', map],
    ['{"type":"object","patternProperties":{"^x":{"type":"string"},"^y":{"type":"number"}}}', '{"type":"object","patternProperties":{"^x":{"type":"string"}}}'],
  );
  for (const entry of breaks) {
    const [text, was = todo] = Array.isArray(entry) ? entry : [entry];
    const from = { version: v(1, 2), schemas: schemas({ 'todo.schema.json': was, 'list.schema.json': list }) };
    const s = schemas({ 'todo.schema.json': text, 'list.schema.json': list });
    assert.deepEqual(bumpErrors(from, { version: v(2, 0), schemas: s }), [], text);
    assert.deepEqual(bumpErrors(from, { version: v(1, 3), schemas: s }), ['cli/contract: todo.schema.json changed more than new fields: a field removed, renamed or retyped, an enum or a constraint changed raises the major, to 2.0 (now 1.3)'], text);
  }
});

test('contract bump: a removed schema takes the major', () => {
  const removed = schemas({ 'todo.schema.json': todo });
  assert.deepEqual(bumpErrors(before, { version: v(2, 0), schemas: removed }), []);
  assert.deepEqual(bumpErrors(before, { version: v(1, 3), schemas: removed }), ['cli/contract: list.schema.json removed: a removed document raises the major, to 2.0 (now 1.3)']);
});

test('contract bump: the version stays without a schema change, and anything goes before the contract existed', () => {
  assert.deepEqual(bumpErrors(before, { version: v(1, 2), schemas: before.schemas }), []);
  assert.deepEqual(bumpErrors(before, { version: v(1, 3), schemas: before.schemas }), ['cli/contract/contract.json moves from 1.2 to 1.3 with no schema changed: keep 1.2']);
  assert.deepEqual(bumpErrors({ version: null, schemas: new Map() }, { version: v(1, 0), schemas: before.schemas }), []);
});

test('contract bump: an unbumped base steps back to its parent for the catch-up bump only', () => {
  const added = schemas({ 'todo.schema.json': todo, 'list.schema.json': list, 'tasks.schema.json': list });
  const missed = { version: v(1, 2), schemas: added };
  const caughtUp = { version: v(1, 3), schemas: added };
  assert.equal(effectiveBefore(missed, before), before);
  assert.deepEqual(bumpErrors(effectiveBefore(missed, before), caughtUp), []);
  assert.deepEqual(bumpErrors(effectiveBefore(missed, before), missed), ['cli/contract: tasks.schema.json changed: raise contract.json one step from 1.2, to 1.3 for a new document or field, to 2.0 for a break (now 1.2)']);
  // Once caught up, the next base has no schema change from missed and stays the baseline.
  assert.equal(effectiveBefore(caughtUp, missed), caughtUp);
  assert.equal(effectiveBefore(caughtUp, before), caughtUp);
  assert.equal(effectiveBefore(missed, null), missed);
  assert.equal(effectiveBefore(missed, { version: null, schemas: new Map() }), missed);
  // A base that broke a schema with only a minor bump still demands the major.
  const broken = { version: v(1, 3), schemas: schemas({ 'todo.schema.json': '{"type":"object","properties":{},"required":[]}', 'list.schema.json': list }) };
  assert.equal(effectiveBefore(broken, before), before);
  assert.deepEqual(bumpErrors(effectiveBefore(broken, before), { version: v(2, 0), schemas: broken.schemas }), []);
});
