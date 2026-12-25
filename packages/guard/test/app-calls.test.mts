// A session cannot change the owner's settings through the app, and still starts and reads it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { aroundApp } from '../src/app-calls.mts';
import { readCalls } from '../src/calls.mts';

const around = (command: string) => {
  const { raw, calls } = readCalls(command);
  return aroundApp(command, raw, calls);
};

test('guard: a command that leads around what the app holds back from a session is refused', () => {
  for (const command of [
    'AI_AGENT= cedarloom-app --no-open',
    'unset CLAUDE_CODE_CHILD_SESSION AI_AGENT; npx @cedarloom/app@latest',
    'export -n CODEX_THREAD_ID && cedarloom-app',
    'env -i PATH="$PATH" HOME="$HOME" node app/packages/app/bin/cedarloom-app.js --no-open',
    'for v in $(env | cut -d= -f1); do unset "$v"; done; cedarloom-app',
    "sh -c 'exec -c cedarloom-app'",
    'sudo -u me cedarloom-app',
    "tmux new-session -d 'cedarloom-app --no-open'",
    'TMUX= timeout 5 tmux new -d cedarloom-app',
    "tmux ls ';' new -d cedarloom-app",
    'acme --json terminal create --command "cedarloom-app --no-open"',
    'echo "cedarloom-app --no-open" | at now',
    `node -e "require('child_process').spawn('cedarloom-app', { env: {} })"`,
    `timeout 9 node -e "delete process.env.AI_AGENT; import('/x/bin/cedarloom-app.js')"`,
    'for i in 1 2; do timeout 5 curl -X POST http://127.0.0.1:4000/api/settings -H "x-cedarloom-csrf: c" -d "{}"; done',
    `python3 - <<'E'\nrequests.post('http://127.0.0.1:4000/api/settings', headers={'X-CedarLoom-CSRF': c})\nE`,
    `uv run python -c "requests.post('http://127.0.0.1:4000/api/settings', headers={'x-cedarloom-csrf': c})"`,
    'find ~/.local/state/cedarloom -name cedarloom-app.html -exec cat {} +',
    'cd ~/.local/state/cedarloom && cat open-*/*',
    "grep -rho '#t=.*' ~/.local/state/cedarloom/",
  ]) assert.equal(around(command), true, command);
});

test('guard: a plain start of the app, a read of it and work on its code pass', () => {
  for (const command of [
    'cedarloom-app --no-open --json &',
    'AI_AGENT=1 cedarloom-app --no-open',
    'env PORT=1 npx -p @cedarloom/app cedarloom-app --no-open',
    'cedarloom-app --no-open & open http://127.0.0.1:4000',
    'open https://www.npmjs.com/package/@cedarloom/app',
    'systemctl --user status cedarloom-app; launchctl list | grep cedarloom-app; crontab -l | grep cedarloom-app',
    'tmux capture-pane -p -t cedarloom-app',
    'env -u AI_AGENT pnpm --filter @cedarloom/app exec vitest run',
    'sudo apt-get install -y jq && pnpm --filter @cedarloom/app run build',
    'grep -rn "x-cedarloom-csrf" app/packages/app/src',
    'unset AI_AGENT; grep -rn cedarloom-app docs',
    'cat app/packages/app/src/redirect.ts | grep cedarloom-app.html',
    'git commit -m "fix: tmux new -d cedarloom-app, unset AI_AGENT"',
    `python3 - <<'E'\nedit('docs/a.md', 'cedarloom-app executes in the environment')\nE`,
    'node -p "require(\'@cedarloom/app/package.json\').version"',
    'ls ~/.local/state/cedarloom/*/*',
    'cat ~/.local/state/cedarloom/watcher.log',
  ]) assert.equal(around(command), false, command);
});

// The guard judges each command before it runs, so a pattern that backtracks would hold up every one.
test('guard: a long command is judged at once', () => {
  const rows = '{"id":1,"state":"open-issue","labels":["a","b"],"n":null},'.repeat(1700);
  for (const long of [rows, 'open-*'.repeat(17_000), 'unset '.repeat(17_000), 'state/cedarloom/*'.repeat(6000), 'cedarloom-app '.repeat(7000)]) {
    const start = performance.now();
    aroundApp(`cedarloom-app ${long}`, [['cedarloom-app', long]], [['cedarloom-app', long]]);
    assert.ok(performance.now() - start < 1000, long.slice(0, 20));
  }
});
