import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { provider } from '../core/registry.mts';

test('registry: a capability refuses a provider name it does not know, and returns the provider of one it knows', () => {
  assert.throws(() => provider('session', 'tmux'));
  assert.deepEqual(provider('session', 'orca'), [process.execPath, [fileURLToPath(new URL('../providers/session/orca.mts', import.meta.url))]]);
});
