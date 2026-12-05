import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { sh } from '../skills/coordinate/policy.mjs';

test('policy: sh kills a command that outlives its timeout, also one that ignores SIGTERM', () => {
  const ignoring = 'process.on("SIGTERM", () => {}); setTimeout(() => {}, 4000);';
  assert.throws(() => sh(tmpdir(), process.execPath, ['-e', ignoring], 1000), { code: 'ETIMEDOUT', signal: 'SIGKILL' });
});

test('schema: every property has a description, which the settings reference on the site prints', () => {
  const schema = JSON.parse(readFileSync(new URL('../skills/coordinate/cedarloom.schema.json', import.meta.url), 'utf8'));
  const missing = [];
  const walk = (node, path) => {
    if (node === null || typeof node !== 'object') return;
    for (const group of ['properties', 'patternProperties']) {
      for (const [name, sub] of Object.entries(node[group] ?? {})) {
        // A key starting with // is a comment, not a setting.
        if (name.startsWith('^//')) continue;
        if (typeof sub.description !== 'string' || !sub.description.trim()) missing.push(`${path}.${group}.${name}`);
      }
    }
    for (const [key, sub] of Object.entries(node)) walk(sub, `${path}.${key}`);
  };
  walk(schema, '');
  assert.deepEqual(missing, []);
});
