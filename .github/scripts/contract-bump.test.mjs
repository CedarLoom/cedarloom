import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bumpErrors } from './contract-bump.mjs';

const v = (major, minor) => ({ major, minor });
const schemas = (entries) => new Map(Object.entries(entries));
const before = { version: v(1, 2), schemas: schemas({ 'todo.schema.json': 'a', 'list.schema.json': 'b' }) };

test('contract bump: a changed or added schema takes one step up, minor or major', () => {
  const changed = schemas({ 'todo.schema.json': 'a2', 'list.schema.json': 'b' });
  const added = schemas({ 'todo.schema.json': 'a', 'list.schema.json': 'b', 'tasks.schema.json': 'c' });
  for (const s of [changed, added]) {
    assert.deepEqual(bumpErrors(before, { version: v(1, 3), schemas: s }), []);
    assert.deepEqual(bumpErrors(before, { version: v(2, 0), schemas: s }), []);
    for (const version of [v(1, 2), v(1, 4), v(2, 1), v(1, 1), v(0, 9)]) assert.equal(bumpErrors(before, { version, schemas: s }).length, 1, JSON.stringify(version));
  }
  assert.deepEqual(bumpErrors(before, { version: v(1, 2), schemas: changed }), ['cli/contract: todo.schema.json changed: raise contract.json one step from 1.2, to 1.3 for a new document or field, to 2.0 for a break (now 1.2)']);
});

test('contract bump: a removed schema takes the major', () => {
  const removed = schemas({ 'todo.schema.json': 'a' });
  assert.deepEqual(bumpErrors(before, { version: v(2, 0), schemas: removed }), []);
  assert.deepEqual(bumpErrors(before, { version: v(1, 3), schemas: removed }), ['cli/contract: list.schema.json removed: a removed document raises the major, to 2.0 (now 1.3)']);
});

test('contract bump: the version stays without a schema change, and anything goes before the contract existed', () => {
  assert.deepEqual(bumpErrors(before, { version: v(1, 2), schemas: before.schemas }), []);
  assert.deepEqual(bumpErrors(before, { version: v(1, 3), schemas: before.schemas }), ['cli/contract/contract.json moves from 1.2 to 1.3 with no schema changed: keep 1.2']);
  assert.deepEqual(bumpErrors({ version: null, schemas: new Map() }, { version: v(1, 0), schemas: before.schemas }), []);
});
