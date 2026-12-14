import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { provider } from '../core/registry.mts';

test('registry: a capability refuses a provider name it does not know, and returns the provider of one it knows', () => {
  assert.throws(() => provider('agent', 'cursor'), { message: 'agent: must be one of claude, codex, antigravity, opencode' });
  assert.throws(() => provider('session', 'tmux'), { message: 'the session provider tmux is none of plain, terminal, orca and no absolute path' });
  assert.equal(provider('agent', 'antigravity').program, 'agy');
  assert.deepEqual(provider('session', 'orca'), [process.execPath, [fileURLToPath(new URL('../providers/session/orca.mts', import.meta.url))]]);
});
