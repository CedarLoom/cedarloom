import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { provider, status } from '../core/registry.mts';

test('registry: a capability refuses a provider name it does not know, and returns the provider of one it knows', () => {
  assert.throws(() => provider('session', 'tmux'));
  assert.deepEqual(provider('session', 'orca'), [process.execPath, [fileURLToPath(new URL('../providers/session/orca.mts', import.meta.url))]]);
});

test('registry: a repository or issue provider name the capability does not list is refused, an inherited key too', () => {
  assert.throws(() => status('issues', 'toString'), /issues: must be one of github/);
});
