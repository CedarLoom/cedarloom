// A session cannot change the owner's settings through the app, and still starts and reads it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { aroundApp } from '../src/app-calls.mts';
import { readCalls } from '../src/calls.mts';

const around = (command: string) => aroundApp(command, readCalls(command).raw);

test('guard: a command that leads around what the app holds back from a session is refused', () => {
  for (const command of [
    'CLAUDECODE= cedarloom-app --no-open',
    'unset CLAUDECODE AI_AGENT; npx @cedarloom/app@latest',
    'export -n CODEX_THREAD_ID && cedarloom-app',
    'env -i PATH="$PATH" HOME="$HOME" node app/packages/app/bin/cedarloom-app.js --no-open',
    'for v in $(env | cut -d= -f1); do unset "$v"; done; cedarloom-app',
    "sh -c 'exec -c cedarloom-app'",
    'sudo -u me cedarloom-app',
    "tmux new-session -d 'cedarloom-app --no-open'",
    'acme terminal create --command "cedarloom-app --no-open"',
    'echo "cedarloom-app --no-open" | at now',
    `node -e "require('child_process').spawn('cedarloom-app', { env: {} })"`,
    `python3 - <<'E'\nrequests.post('http://127.0.0.1:4000/api/settings', headers={'X-CedarLoom-CSRF': c})\nE`,
    'find ~/.local/state/cedarloom -name cedarloom-app.html -exec cat {} +',
    'cd ~/.local/state/cedarloom && cat open-*/*',
  ]) assert.equal(around(command), true, command);
});

test('guard: a plain start of the app, a read of it and work on its code pass', () => {
  for (const command of [
    'cedarloom-app --no-open --json &',
    'CLAUDECODE=1 cedarloom-app --no-open',
    'env PORT=1 npx -p @cedarloom/app cedarloom-app --no-open',
    'cedarloom-app --no-open & open http://127.0.0.1:4000',
    'grep -rn "x-cedarloom-csrf" app/packages/app/src',
    'unset CLAUDECODE; grep -rn cedarloom-app docs',
    'cat app/packages/app/src/redirect.ts | grep cedarloom-app.html',
    'git commit -m "docs: cedarloom-app under tmux"',
    'tmux ls',
    'node -p "require(\'@cedarloom/app/package.json\').version"',
  ]) assert.equal(around(command), false, command);
});
