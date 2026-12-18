import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { installSessionProvider } from './ext-provider.mjs';
import { gitAt, initRepo } from './git-repo.mjs';
import { SPEC } from './spec.mjs';

// One state folder per test file: the watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'ready-before-'));
process.env.XDG_STATE_HOME = join(root, 'state');
const dir = join(root, 'state', 'cedarloom', 'watcher');
mkdirSync(dir, { recursive: true });
Object.assign(process.env, { HOME: join(root, 'no-home'), XDG_DATA_HOME: join(root, 'data') });

// o/a, a clone whose origin names it, with ready issue #2, which me marked ready with admin access; no pull request, alert or blocker.
const clone = join(root, 'a');
mkdirSync(clone);
initRepo(clone)('remote', 'add', 'origin', 'https://github.com/o/a.git');
const provider = installSessionProvider(`const args = process.argv.slice(2);
if (args[0] === 'capabilities') { console.log(JSON.stringify({ permissionMode: true, plugins: true, worktreesBesideClone: true, terminalCommand: false, needsYou: false, limit: true, link: true, account: false })); process.exit(0); }
console.log(JSON.stringify(args[0] === 'start' ? { job: 'job-' + args[args.indexOf('--branch') + 1].split('-').pop() } : args[0] === 'status' ? { job: args[1], status: 'running', result: null } : { job: args[1], stopped: true }));
`);
const bin = join(root, 'bin');
mkdirSync(bin);
const head = '{"target":{"oid":"' + 'd'.repeat(40) + '","statusCheckRollup":{"state":"SUCCESS"},"history":{"nodes":[{"oid":"' + 'd'.repeat(40) + '","author":{"email":"me@example.com"}}]}}}';
writeFileSync(join(bin, 'gh'), `#!/bin/sh
cat > /dev/null
case "$*" in
  "api user --jq .login") echo me ;;
  *"r0: repository"*) echo '{"data":{"r0":{"defaultBranchRef":${head}}}}' ;;
  *"files(first: 100)"*) echo '{"data":{"repository":{}}}' ;;
  *defaultBranchRef*) echo '{"data":{"repository":{"defaultBranchRef":{"name":"main",${head.slice(1, -1)}},"f0":null,"f1":null,"f2":null,"f3":null}}}' ;;
  "issue list -R o/a"*) printf '%s\\n' '[{"number":2,"title":"Issue 2","labels":[],"createdAt":"2026-11-01T00:00:00Z","updatedAt":"2026-12-09T00:00:00Z","body":${JSON.stringify(SPEC)}}]' ;;
  *collaborators/me/permission*) echo '{"permission":"admin"}' ;;
  *timeline*) echo '{"event":"labeled","label":"cl:ready-for-agent","actor":"me","at":"2026-12-01T00:00:00Z"}' ;;
  *--slurp*) echo '[[]]' ;;
  *matching-refs*) echo '[]' ;;
  *"/comments --jq"* | *"/comments --paginate"* | */dependencies/*) ;;
  "api repos/o/a/issues/2 "*) echo '{"number":2,"title":"Issue 2","state":"OPEN","labels":[{"name":"cl:ready-for-agent"}],"repo":"o/a","pullRequest":false,"author":"me","association":"OWNER","body":"Body 2","at":"2026-12-01T00:00:00Z","url":"https://github.com/o/a/issues/2"}' ;;
  "pr list"*) echo '[]' ;;
  *) ;;
esac
`, { mode: 0o755 });
// A ready.before step on PATH: it writes its stdin to <name>.json and prints verdict, or exits 1 where verdict is empty.
const step = (name, verdict) => writeFileSync(join(bin, name), `#!/bin/sh\ncat > '${join(root, `${name}.json`)}'\n${verdict ? `printf '%s\\n' '${verdict}'` : 'exit 1'}\n`, { mode: 0o755 });
process.env.PATH = `${bin}:${process.env.PATH}`;
const configWith = (steps) => writeFileSync(join(process.env.XDG_CONFIG_HOME, 'cedarloom', 'cedarloom.json'), JSON.stringify({ maxWorkers: 1, session: provider, readyIssues: { enabled: true }, watch: { repos: { 'o/a': { path: clone } } }, flow: { points: { ready: { before: steps } } } }));
mkdirSync(join(process.env.XDG_CONFIG_HOME, 'cedarloom'), { recursive: true });

const { cycle } = await import('../watcher/cedarloom.mts');
const { logAt } = await import('../watcher/common.mts');
const { openFlowRuns } = await import('../watcher/flow-runner.mts');
const { gitProgram } = await import('../core/git.mts');
const memory = () => ({ scoped: new Map(), seen: new Map(), green: new Map(), labelled: new Set(), alerted: new Map(), issuesRead: new Map(), discovered: new Map(), unanswered: new Map(), sessionSeen: new Map(), readyLabelled: new Set(), labelers: new Map(), retried: new Map(), red: new Map(), empty: new Set(), reviewsAsked: new Map(), prFiles: new Map(), readyWaits: new Map(), refused: new Map(), machine: { incident: null } });
// The log lines of one cycle with no job running, and the issues it started a build worker for.
const run = () => {
  writeFileSync(join(dir, 'jobs.json'), '[]');
  const lines = [];
  const log = console.log;
  console.log = (line) => lines.push(String(line).replace(/^\S+ \w+ /, ''));
  logAt('info');
  try { cycle(memory()); } finally { console.log = log; }
  return { lines, started: JSON.parse(readFileSync(join(dir, 'jobs.json'), 'utf8')).filter((j) => j.ready).map((j) => j.issue) };
};
const held = () => JSON.parse(readFileSync(join(dir, 'order.json'), 'utf8')).map((s) => s.held);

test('ready before: a step that does not pass holds the start, with its reason in the log and order.json, and gets the issue as JSON', () => {
  step('freeze', '{"pass":false,"text":"release freeze\\nuntil Monday"}');
  configWith([{ run: ['freeze', '--strict'] }]);
  const { lines, started } = run();
  assert.deepEqual(started, []);
  assert.ok(lines.includes('o/a#2: not started: ready.before run freeze --strict (user): release freeze until Monday'), lines.join('\n'));
  assert.deepEqual(held(), ['not started: ready.before run freeze --strict (user): release freeze until Monday']);
  assert.deepEqual(JSON.parse(readFileSync(join(root, 'freeze.json'), 'utf8')), { point: 'ready.before', repo: 'o/a', issue: 2, title: 'Issue 2', labels: ['cl:ready-for-agent'], risk: 'elevated', branch: 'feat/2-issue-2' });
});

test('ready before: a step that fails closed holds the start, and steps that pass let it start', () => {
  step('crash', '');
  step('ok', '{"pass":true}');
  configWith([{ run: ['ok'] }, { run: ['crash'] }]);
  assert.deepEqual(run().started, []);
  assert.deepEqual(held(), ['not started: ready.before run crash (user): no verdict: exit 1']);
  configWith([{ run: ['ok'] }]);
  assert.deepEqual(run().started, [2]);
});

test('ready issue flow start: where flow.defaultTemplate is not builtin/default, a ready issue starts a flow run of that template on its branch, and no build worker', () => {
  // The clone's origin, an SSH alias that names o/a, reaches a repository of one commit here through a fake ssh.
  const origin = join(root, 'a-origin');
  mkdirSync(origin);
  initRepo(origin);
  writeFileSync(join(bin, 'fake-ssh'), `#!/bin/sh\nexec '${gitProgram()}' upload-pack '${origin}'\n`, { mode: 0o755 });
  Object.assign(process.env, { GIT_SSH_COMMAND: join(bin, 'fake-ssh'), GIT_SSH_VARIANT: 'simple' });
  gitAt(clone)('remote', 'set-url', 'origin', 'ghalias:o/a.git');
  writeFileSync(join(process.env.XDG_CONFIG_HOME, 'cedarloom', 'cedarloom.json'), JSON.stringify({ maxWorkers: 1, session: provider, sandbox: 'none', readyIssues: { enabled: true }, watch: { repos: { 'o/a': { path: clone } } }, flow: { defaultTemplate: 'builtin/deliver' } }));
  try {
    const { lines, started } = run();
    assert.deepEqual(started, []);
    const runs = openFlowRuns();
    assert.deepEqual(runs.map((r) => [r.repo, r.issue, r.template, r.branch]), [['o/a', 2, 'builtin/deliver', 'feat/2-issue-2']]);
    assert.ok(lines.includes(`o/a#2: flow run ${runs[0].runId} of builtin/deliver started on feat/2-issue-2`), lines.join('\n'));
  } finally {
    delete process.env.GIT_SSH_COMMAND;
    delete process.env.GIT_SSH_VARIANT;
    gitAt(clone)('remote', 'set-url', 'origin', 'https://github.com/o/a.git');
  }
});
