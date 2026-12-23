import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { settings, sh } from '../src/child.mts';

test('policy: sh kills a command that outlives its timeout, also one that ignores SIGTERM', () => {
  const ignoring = 'process.on("SIGTERM", () => {}); setTimeout(() => {}, 4000);';
  assert.throws(() => sh(tmpdir(), process.execPath, ['-e', ignoring], 1000), { code: 'ETIMEDOUT', signal: 'SIGKILL' });
});

test('schema: every property has a description, which the settings reference on the site prints', () => {
  const schema = JSON.parse(readFileSync(new URL('../../config/src/cedarloom.schema.json', import.meta.url), 'utf8'));
  const missing: string[] = [];
  const walk = (node: unknown, path: string) => {
    if (node === null || typeof node !== 'object') return;
    for (const group of ['properties', 'patternProperties']) {
      for (const [name, sub] of Object.entries((node as Record<string, Record<string, { description?: unknown }> | undefined>)[group] ?? {})) {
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

test('settings: each git -z setting keeps the shape flow-run start states store on disk', () => {
  assert.deepEqual(settings('local\0core.bare\nfalse\0global\0include.path\0'), [['local', 'core.bare', 'false', ''], ['global', 'include.path']]);
});
