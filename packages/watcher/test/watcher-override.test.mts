import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { installSessionProvider } from '../../shared/test/ext-provider.mts';
import { gitAt, initRepo } from '../../shared/test/git-repo.mts';
import { SPEC } from '../../shared/test/spec.mts';
import { UNEDITED } from './unedited.mts';

// One state folder per test file: the watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'watcher-override-'));
process.env.XDG_STATE_HOME = join(root, 'state');
const dir = join(root, 'state', 'cedarloom', 'watcher');
mkdirSync(dir, { recursive: true });
Object.assign(process.env, { HOME: join(root, 'no-home'), XDG_DATA_HOME: join(root, 'data') });

// o/a, a clone whose origin names it, with ready issues #2 and #4, which me marked ready with admin access; no pull request, alert or
// blocker. #2 carries cl:model:frontier, which me added; #4 cl:model:build:opus, which eve, with read access, added. gh logs each call.
const clone = join(root, 'a');
mkdirSync(clone);
initRepo(clone)('remote', 'add', 'origin', 'https://github.com/o/a.git');
const provider = installSessionProvider(`const args = process.argv.slice(2);
if (args[0] === 'capabilities') { console.log(JSON.stringify({ permissionMode: true, plugins: true, worktreesBesideClone: true, terminalCommand: false, needsYou: false, limit: true, link: true, account: false, worktree: true })); process.exit(0); }
console.log(JSON.stringify(args[0] === 'start' ? { job: 'job-' + args[args.indexOf('--branch') + 1].split('-').pop() } : args[0] === 'status' ? { job: args[1], status: 'running', result: null } : { job: args[1], stopped: true }));
`);
const bin = join(root, 'bin');
mkdirSync(bin);
const head = '{"target":{"oid":"' + 'd'.repeat(40) + '","statusCheckRollup":{"state":"SUCCESS"},"history":{"nodes":[{"oid":"' + 'd'.repeat(40) + '","author":{"email":"me@example.com"}}]}}}';
const calls = join(root, 'gh.log');
writeFileSync(join(bin, 'gh'), `#!/bin/sh
cat > /dev/null
echo "$*" >> '${calls}'
case "$*" in
  *userContentEdits*) echo '${UNEDITED}' ;;
  "api user --jq .login") echo me ;;
  *"r0: repository"*) echo '{"data":{"r0":{"defaultBranchRef":${head}}}}' ;;
  *"files(first: 100)"*) echo '{"data":{"repository":{}}}' ;;
  *defaultBranchRef*) echo '{"data":{"repository":{"defaultBranchRef":{"name":"main",${head.slice(1, -1)}},"f0":null,"f1":null,"f2":null,"f3":null}}}' ;;
  "issue list -R o/a --label cl:ready-for-agent "*) printf '%s\\n' '[{"number":2,"title":"Issue 2","labels":[],"createdAt":"2026-11-01T00:00:00Z","updatedAt":"2026-12-09T00:00:00Z","body":${JSON.stringify(SPEC)}},{"number":4,"title":"Issue 4","labels":[],"createdAt":"2026-11-02T00:00:00Z","updatedAt":"2026-12-09T00:00:00Z","body":${JSON.stringify(SPEC)}}]' ;;
  "issue list -R o/a"*) echo '[]' ;;
  *collaborators/me/permission*) echo '{"permission":"admin"}' ;;
  *collaborators/eve/permission*) echo '{"permission":"read"}' ;;
  *"issueOrPullRequest(number: 2)"*) echo '{"data":{"t0":{"issueOrPullRequest":{"labels":{"nodes":[{"name":"cl:ready-for-agent"},{"name":"cl:model:frontier"}]},"timelineItems":{"nodes":[{"createdAt":"2026-12-01T00:00:00Z","label":{"name":"cl:model:frontier","updatedAt":"2026-11-01T00:00:00Z"},"actor":{"__typename":"User","login":"me"}}]}}}}}' ;;
  *"issueOrPullRequest(number: 4)"*) echo '{"data":{"t0":{"issueOrPullRequest":{"labels":{"nodes":[{"name":"cl:ready-for-agent"},{"name":"cl:model:build:opus"}]},"timelineItems":{"nodes":[{"createdAt":"2026-12-01T00:00:00Z","label":{"name":"cl:model:build:opus","updatedAt":"2026-11-01T00:00:00Z"},"actor":{"__typename":"User","login":"eve"}}]}}}}}' ;;
  *"issue(number: \\$n)"*) echo '{"data":{"repository":{"issue":{"state":"OPEN","title":"Issue 2","createdAt":"2026-11-01T00:00:00Z","updatedAt":"2026-12-09T00:00:00Z","body":"Body 2","labels":{"nodes":[]},"assignees":{"nodes":[]},"closedByPullRequestsReferences":{"nodes":[]}}}}}' ;;
  *timeline*) echo '{"event":"labeled","label":"cl:ready-for-agent","actor":"me","at":"2026-12-01T00:00:00Z"}' ;;
  *--slurp*) echo '[[]]' ;;
  *matching-refs*) echo '[]' ;;
  *"/comments --jq"* | *"/comments --paginate"* | */dependencies/*) ;;
  "api repos/o/a/issues/2 "*) echo '{"number":2,"title":"Issue 2","state":"OPEN","labels":[{"name":"cl:ready-for-agent"},{"name":"cl:model:frontier"}],"repo":"o/a","pullRequest":false,"author":"me","association":"OWNER","body":"Body 2","at":"2026-12-01T00:00:00Z","url":"https://github.com/o/a/issues/2"}' ;;
  "api repos/o/a/issues/4 "*) echo '{"number":4,"title":"Issue 4","state":"OPEN","labels":[{"name":"cl:ready-for-agent"},{"name":"cl:model:build:opus"}],"repo":"o/a","pullRequest":false,"author":"me","association":"OWNER","body":"Body 4","at":"2026-12-01T00:00:00Z","url":"https://github.com/o/a/issues/4"}' ;;
  "pr list"*) echo '[]' ;;
  *) ;;
esac
`, { mode: 0o755 });
process.env.PATH = `${bin}:${process.env.PATH}`;
mkdirSync(join(process.env.XDG_CONFIG_HOME, 'cedarloom'), { recursive: true });

const { cycle } = await import('../src/poll/cycle.mts');
const { logAt } = await import('../src/common.mts');
const { openFlowRuns, stopFlowRun } = await import('../src/flow-runner.mts');
const { gitProgram } = await import('@cedarloom/shared/git');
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

// Runs fn while the clone's origin, an SSH alias that names o/a, reaches a repository of one commit here through a fake ssh.
const origin = join(root, 'a-origin');
mkdirSync(origin);
initRepo(origin);
writeFileSync(join(bin, 'fake-ssh'), `#!/bin/sh\nexec '${gitProgram()}' upload-pack '${origin}'\n`, { mode: 0o755 });
const withOrigin = (fn) => {
  Object.assign(process.env, { GIT_SSH_COMMAND: join(bin, 'fake-ssh'), GIT_SSH_VARIANT: 'simple' });
  gitAt(clone)('remote', 'set-url', 'origin', 'ghalias:o/a.git');
  try { fn(); } finally {
    delete process.env.GIT_SSH_COMMAND;
    delete process.env.GIT_SSH_VARIANT;
    gitAt(clone)('remote', 'set-url', 'origin', 'https://github.com/o/a.git');
  }
};

// The user config: o/a watched in its clone, on the provider above, with the implement trigger on, recheckShare 0.4 and the limits given.
const configure = (limits) => writeFileSync(join(process.env.XDG_CONFIG_HOME, 'cedarloom', 'cedarloom.json'), JSON.stringify({ ...limits.host, session: provider, sandbox: 'none', watch: { repos: { 'o/a': { path: clone, ...limits.repo } } }, flow: { default: 'builtin/implement-review', triggers: { implement: { enabled: true } }, recheckShare: 0.4 } }));
const stopAll = () => { for (const r of openFlowRuns()) stopFlowRun(r.runId); };

const modelsOf = (n) => openFlowRuns().find((r) => r.issue === n)?.models ?? null;
const opus = [{ agent: 'claude', model: 'opus', effort: 'high' }];

test('model override: a writer\'s cl:model:frontier runs every step of the elevated issue on frontier; a non-writer\'s label is ignored and recorded with the login', () => withOrigin(() => {
  configure({ host: { maxWorkers: 3 }, repo: {} });
  writeFileSync(join(dir, 'limits.json'), '{}');
  run();
  assert.deepEqual(modelsOf(2), {
    build: { candidates: opus, from: 'label', by: 'me', asked: ['cl:model:frontier'] },
    review: { candidates: opus, from: 'label', by: 'me', asked: ['cl:model:frontier'] },
    verify: { candidates: opus, from: 'label', by: 'me', asked: ['cl:model:frontier'] },
  });
  assert.deepEqual(modelsOf(4), { ignored: [{ what: 'cl:model:build:opus', why: 'added by eve, who has no write access' }] });
  stopAll();
}));

test('model override: with its only model at its usage limit, the issue waits with a hold line that names the override, and no flow run starts on another model', () => withOrigin(() => {
  configure({ host: { maxWorkers: 3 }, repo: {} });
  writeFileSync(join(dir, 'limits.json'), JSON.stringify({ 'claude:opus': '2099-01-01T00:00:00Z' }));
  const { lines } = run();
  assert.equal(modelsOf(2), null);
  assert.ok(lines.some((l) => l.startsWith('o/a#2: ') && l.includes('the model override (claude opus high) waits for usage room, with no fallback')), lines.join('\n'));
  writeFileSync(join(dir, 'limits.json'), '{}');
  stopAll();
}));

test('model override: the owner\'s stored override replaces the issue\'s labels, which are recorded as ignored', () => withOrigin(() => {
  configure({ host: { maxWorkers: 3 }, repo: {} });
  writeFileSync(join(dir, 'limits.json'), '{}');
  writeFileSync(join(dir, 'overrides.json'), JSON.stringify({ 'O/A#4': { from: 'app', at: '2026-12-01T00:00:00Z', texts: ['Model:build:frontier', 'effort:review:max'] } }));
  try {
    run();
    const { build, review, ignored } = modelsOf(4);
    assert.deepEqual(build, { candidates: opus, from: 'app', asked: ['Model:build:frontier'] });
    assert.deepEqual([review.candidates.map((c) => c.effort), review.from, review.asked], [['max'], 'app', ['effort:review:max']]);
    assert.deepEqual(ignored, [{ what: 'cl:model:build:opus', why: 'the override set with cedarloom model replaces the labels' }]);
  } finally { rmSync(join(dir, 'overrides.json'), { force: true }); stopAll(); }
}));

test('model set: refuses a review below the elevated issue\'s floor and keeps none; takes a build override and clear drops it; choices offer no review below it', () => {
  configure({ host: { maxWorkers: 3 }, repo: {} });
  const model = (...args) => spawnSync(process.execPath, [join(import.meta.dirname, '../src/cedarloom.mts'), 'model', ...args], { env: process.env, encoding: 'utf8' });
  const low = model('set', 'o/a#2', 'cli', 'model:review:fast');
  assert.equal(low.status, 2, low.stderr);
  assert.match(low.stderr, /o\/a#2 \(elevated\): review: model:review:fast: .*the floor of review at elevated/);
  assert.deepEqual(JSON.parse(model('list').stdout), { overrides: {}, grades: {} });
  const set = model('set', 'o/a#2', 'app', 'model:build:fast');
  assert.equal(set.status, 0, set.stderr);
  assert.deepEqual(Object.entries(JSON.parse(set.stdout).overrides).map(([k, o]) => [k, o.from, o.texts]), [['o/a#2', 'app', ['model:build:fast']]]);
  assert.deepEqual(JSON.parse(set.stdout).grades['o/a#2'].claude.fast, ['haiku']);
  assert.deepEqual(JSON.parse(model('clear', 'o/a#2').stdout), { overrides: {}, grades: {} });
  const { risk, choices } = JSON.parse(model('choices', 'o/a#2').stdout);
  assert.equal(risk, 'elevated');
  assert.ok(choices.includes('model:build:fast') && choices.includes('model:review:frontier'), choices.join(' '));
  assert.ok(!choices.includes('model:review:fast') && !choices.includes('model:fast'), choices.join(' '));
});

test('model set: a vendor is one of the agents, set beside a model and an effort of its step, and refused with a model it does not serve; choices list the flow\'s steps and the active vendors', () => {
  configure({ host: { maxWorkers: 3, agents: ['claude', 'codex'] }, repo: {} });
  const model = (...args) => spawnSync(process.execPath, [join(import.meta.dirname, '../src/cedarloom.mts'), 'model', ...args], { env: process.env, encoding: 'utf8' });
  const { steps, choices, efforts } = JSON.parse(model('choices', 'o/a#2').stdout);
  assert.deepEqual(steps, ['build', 'review', 'verify']);
  assert.deepEqual(efforts['effort:build:high'], { alone: true, vendors: ['claude', 'codex'] });
  assert.ok(choices.includes('vendor:build:codex') && choices.includes('vendor:claude') && !choices.includes('vendor:build:opencode'), choices.join(' '));
  const own = model('set', 'o/a#2', 'app', 'vendor:build:codex', 'model:build:fast', 'effort:build:high');
  assert.equal(own.status, 0, own.stderr);
  assert.deepEqual(Object.values(JSON.parse(own.stdout).overrides).map((o) => o.texts), [['vendor:build:codex', 'model:build:fast', 'effort:build:high']]);
  const wrong = model('set', 'o/a#2', 'cli', 'vendor:build:codex', 'model:build:opus');
  assert.equal(wrong.status, 2, wrong.stderr);
  assert.match(wrong.stderr, /o\/a#2 \(elevated\): build: model:build:opus, vendor:build:codex: codex does not serve opus/);
  assert.match(model('set', 'o/a#2', 'cli', 'vendor:build:gemini').stderr, /gemini is no vendor/);
  model('clear', 'o/a#2');
});

test('model set and clear: --expect refuses a write when the override changed since it was read, and leaves it as it is', () => {
  configure({ host: { maxWorkers: 3 }, repo: {} });
  const model = (...args) => spawnSync(process.execPath, [join(import.meta.dirname, '../src/cedarloom.mts'), 'model', ...args], { env: process.env, encoding: 'utf8' });
  const first = model('set', 'o/a#2', 'app', 'model:build:fast', '--expect', 'none');
  assert.equal(first.status, 0, first.stderr);
  const at = JSON.parse(first.stdout).overrides['o/a#2'].at;
  const stale = model('set', 'o/a#2', 'app', 'effort:build:high', '--expect', 'none');
  assert.equal(stale.status, 2, stale.stderr);
  assert.match(stale.stderr, new RegExp(`o/a#2: its override changed since you read it \\(now set at ${at}, not none\\)`));
  assert.equal(model('clear', 'o/a#2', '--expect', '2020-01-01T00:00:00.000Z').status, 2);
  assert.deepEqual(Object.values(JSON.parse(model('list').stdout).overrides).map((o) => o.texts), [['model:build:fast']]);
  assert.equal(model('clear', 'o/a#2', '--expect', at).status, 0);
});
