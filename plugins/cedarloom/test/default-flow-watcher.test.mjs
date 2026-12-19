import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compileFlow } from '../core/flow-plan.mts';
import { FLOW } from '../core/flow.mts';
import { loadFlowById } from '../core/flows.mts';
import { test } from 'node:test';
import { installSessionProvider } from './ext-provider.mjs';
import { gitAt, initRepo } from './git-repo.mjs';
import { SPEC } from './spec.mjs';

// One state folder per test file: the watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'default-flow-watcher-'));
process.env.XDG_STATE_HOME = join(root, 'state');
const dir = join(root, 'state', 'cedarloom', 'watcher');
mkdirSync(dir, { recursive: true });
Object.assign(process.env, { HOME: join(root, 'no-home'), XDG_DATA_HOME: join(root, 'data') });

// o/a, a clone whose origin names it, with ready issue #2, which me marked ready with admin access; no pull request, alert or blocker.
// Issue #3 has cl:shape, added by the login in shape-by (me, an admin, or reader, who may only read). gh logs each call to gh.log.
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
const shapeBy = join(root, 'shape-by');
writeFileSync(join(bin, 'gh'), `#!/bin/sh
cat > /dev/null
echo "$*" >> '${calls}'
case "$*" in
  "api user --jq .login") echo me ;;
  *"r0: repository"*) echo '{"data":{"r0":{"defaultBranchRef":${head}}}}' ;;
  *"files(first: 100)"*) echo '{"data":{"repository":{}}}' ;;
  *defaultBranchRef*) echo '{"data":{"repository":{"defaultBranchRef":{"name":"main",${head.slice(1, -1)}},"f0":null,"f1":null,"f2":null,"f3":null}}}' ;;
  "issue list -R o/a --label cl:shape "*) echo '[{"number":3,"title":"Issue 3","labels":[{"name":"cl:shape"}],"createdAt":"2026-11-01T00:00:00Z","updatedAt":"2026-12-09T00:00:00Z","body":"Shape 3"}]' ;;
  "issue list -R o/a"*) printf '%s\\n' '[{"number":2,"title":"Issue 2","labels":[],"createdAt":"2026-11-01T00:00:00Z","updatedAt":"2026-12-09T00:00:00Z","body":${JSON.stringify(SPEC)}}]' ;;
  *collaborators/me/permission*) echo '{"permission":"admin"}' ;;
  *collaborators/reader/permission*) echo '{"permission":"read"}' ;;
  *issues/3/timeline*) read -r by < '${shapeBy}'; echo '{"event":"labeled","label":"cl:shape","actor":"'"$by"'","at":"2026-12-01T00:00:00Z"}' ;;
  *timeline*) echo '{"event":"labeled","label":"cl:ready-for-agent","actor":"me","at":"2026-12-01T00:00:00Z"}' ;;
  *--slurp*) echo '[[]]' ;;
  *matching-refs*) echo '[]' ;;
  *"/comments --jq"* | *"/comments --paginate"* | */dependencies/*) ;;
  "api repos/o/a/issues/3 "*) echo '{"number":3,"title":"Issue 3","state":"OPEN","labels":[{"name":"cl:shape"}],"repo":"o/a","pullRequest":false,"author":"me","association":"OWNER","body":"Shape 3","at":"2026-12-01T00:00:00Z","url":"https://github.com/o/a/issues/3"}' ;;
  "api repos/o/a/issues/2 "*) echo '{"number":2,"title":"Issue 2","state":"OPEN","labels":[{"name":"cl:ready-for-agent"}],"repo":"o/a","pullRequest":false,"author":"me","association":"OWNER","body":"Body 2","at":"2026-12-01T00:00:00Z","url":"https://github.com/o/a/issues/2"}' ;;
  "pr list"*) echo '[]' ;;
  *) ;;
esac
`, { mode: 0o755 });
process.env.PATH = `${bin}:${process.env.PATH}`;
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

const { readArtifact } = await import('../core/journal.mts');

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

test('default flow cutover: a ready issue that flow.select leaves to builtin/default starts a flow run of it, no build worker, whose plan runs review, fix, recheck and the checks and merge gates as steps on the config\'s gates and recheckShare', () => withOrigin(() => {
  writeFileSync(join(process.env.XDG_CONFIG_HOME, 'cedarloom', 'cedarloom.json'), JSON.stringify({ maxWorkers: 1, session: provider, sandbox: 'none', watch: { repos: { 'o/a': { path: clone } } }, flow: { triggers: { ready: { enabled: true } }, recheckShare: 0.4 } }));
  writeFileSync(calls, '');
  assert.deepEqual(run().started, []);
  const runs = openFlowRuns().filter((r) => r.issue === 2);
  assert.deepEqual(runs.map((r) => [r.repo, r.issue, r.template, r.risk, r.branch, r.taskKeys]), [['o/a', 2, 'builtin/default', 'elevated', 'feat/2-issue-2', ['o/a#2']]]);
  assert.ok(readFileSync(calls, 'utf8').split('\n').includes('api -X POST repos/o/a/issues/2/labels -f labels[]=cl:session'));
  // The run keeps the review config its clone gave at its start, which its review steps judge freshness by.
  const start = runs[0].artifacts.find((a) => a.name === 'start.json');
  assert.equal(JSON.parse(readArtifact(runs[0].runId, start.id).toString('utf8')).review.recheckShare, 0.4);
  const plan = compileFlow(loadFlowById('builtin/default', { project: null, owner: true }).template, { ...FLOW, recheckShare: 0.4 }, 'elevated');
  const ids = plan.steps.map((s) => s.id);
  for (const id of ['build', 'review', 'fix', 'recheck', 'gate', 'merge']) assert.ok(ids.includes(id), `${id}: ${ids.join(', ')}`);
}));
