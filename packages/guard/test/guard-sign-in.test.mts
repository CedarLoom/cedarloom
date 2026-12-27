// A start of an agent's sign-in by an agent's call. The commands are judged, never run.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { guardCommand } from './guard-helper.mts';

test('guard sign-in: a call that starts a sign-in is refused, by the cedarloom command or by the agent\'s own', async () => {
  for (const command of [
    'cedarloom sign-in claude --confirm',
    'cedarloom sign-in codex --confirm --json',
    'claude auth login',
    'claude auth login --console',
    'claude --debug auth login',
    'claude auth "$VERB"',
    'claude setup-token',
    'codex login',
    'codex login --device-auth',
    'codex -c model="x" login',
    'codex -m x login',
    'printenv KEY | codex login --with-api-key',
    'npx @openai/codex login',
    'opencode auth login',
    'opencode providers login',
    'copilot login',
    'gh copilot login',
    'cd /tmp && nohup claude auth login &',
    "bash -c 'claude auth login'",
    '$CLI auth login',
  ]) assert.match(await guardCommand(command) ?? 'passes', / \[agent-sign-in\]$/, command);
});

test('guard sign-in: a read of a sign-in\'s state, help and other calls of an agent pass', async () => {
  for (const command of ['cedarloom accounts --json', 'cedarloom sign-in --help', 'claude auth status', 'claude auth login --help', 'codex login status', 'codex login help', 'opencode auth list', 'codex exec "login"', 'claude -p "explain auth login"', 'echo claude auth login', 'grep -rn "codex login" docs'])
    assert.equal(await guardCommand(command), null, command);
});
