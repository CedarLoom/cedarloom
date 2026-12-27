// Each host's sign-in command, which the Accounts page runs or shows to run by hand.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AGENTS, HOSTS } from '../src/registry.mts';

test('each host names its sign-in command, and CedarLoom runs those of Claude Code and Codex alone', () => {
  const facts = AGENTS.map((agent) => { const { program, signIn: { args, app } } = HOSTS[agent]; return [[program, ...args].join(' '), app && { code: app.code }]; });
  assert.deepEqual(facts, [
    ['claude auth login', { code: true }],
    ['codex login', { code: false }],
    ['agy', null],
    ['opencode auth login', null],
    ['copilot login', null],
  ]);
});
