import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../src/config.mts', import.meta.url));

test('config schema: x-scopes names the layers that take a key or a feature, and x-on-only a feature a project config only turns on', () => {
  const { status, stdout, stderr } = spawnSync(process.execPath, [script, '--schema'], { encoding: 'utf8', maxBuffer: 2 ** 26 });
  assert.equal(status, 0, stderr);
  const { properties } = JSON.parse(stdout) as { properties: Record<string, { 'x-scopes': string[]; properties: Record<string, { 'x-scopes': string[]; 'x-on-only'?: true }> }> };
  const scopes = Object.fromEntries(['stacks', 'mode', 'rules', 'autonomy', 'sandbox', 'priority'].map((key) => [key, properties[key]?.['x-scopes']]));
  assert.deepEqual(scopes, {
    stacks: ['user', 'owner', 'local', 'project'],
    mode: ['user', 'owner', 'local'],
    rules: ['user', 'local'],
    autonomy: ['user', 'owner', 'local', 'project'],
    sandbox: ['user'],
    priority: ['owner', 'local', 'project'],
  });
  const features = Object.fromEntries(['guard', 'judge', 'kaizen'].map((name) => {
    const feature = properties['features']?.properties[name];
    return [name, [feature?.['x-scopes'], feature?.['x-on-only']]];
  }));
  assert.deepEqual(features, {
    guard: [['user', 'owner', 'local', 'project'], true],
    judge: [['user', 'owner', 'local'], undefined],
    kaizen: [['user'], undefined],
  });
});
