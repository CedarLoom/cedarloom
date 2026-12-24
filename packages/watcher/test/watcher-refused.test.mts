import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { installSessionProvider } from '../../shared/test/ext-provider.mts';
import { initRepo } from '../../shared/test/git-repo.mts';
import { buildFirst, sshOrigin } from './flow-start.mts';
import { SPEC } from '../../shared/test/spec.mts';
import { UNEDITED } from './unedited.mts';

// One state folder per test file: the watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'watcher-refused-'));
process.env.XDG_STATE_HOME = join(root, 'state');
const dir = join(root, 'state', 'cedarloom', 'watcher');
mkdirSync(dir, { recursive: true });
Object.assign(process.env, { HOME: join(root, 'no-home'), XDG_DATA_HOME: join(root, 'data') });
const clone = join(root, 'r');
mkdirSync(clone);
initRepo(clone);
Object.assign(process.env, sshOrigin(root, clone, 'o/r'));

// The session provider: an Antigravity start or continue is refused as the plain provider refuses one that agy would run in its default
// mode (exit 3); every other one runs. Job "denied" ended after its agent denied its file reads.
const providerScript = installSessionProvider(`const args = process.argv.slice(2);
if (args[0] === 'capabilities') { console.log(JSON.stringify({ permissionMode: true, plugins: true, worktreesBesideClone: true, terminalCommand: false, needsYou: false, limit: true, link: true, account: false })); process.exit(0); }
const agent = args[args.indexOf('--agent') + 1];
if ((args[0] === 'start' || args[0] === 'continue') && agent === 'antigravity') {
  console.error('refused start: agy says --mode auto is not available for this account, and its default mode lets a headless worker read no file');
  process.exit(3);
}
console.log(JSON.stringify(args[0] === 'start' || args[0] === 'continue' ? { job: 'job-' + agent } : args[0] === 'status' && args[1] === 'denied' ? { job: args[1], status: 'failed', result: null, reason: 'refused start: the agent denied the worker its file reads', refused: true } : args[0] === 'status' ? { job: args[1], status: 'running', result: null } : { job: args[1], stopped: true }));
`);
mkdirSync(join(process.env.XDG_CONFIG_HOME, 'cedarloom'), { recursive: true });
buildFirst(process.env.XDG_CONFIG_HOME);
writeFileSync(join(process.env.XDG_CONFIG_HOME, 'cedarloom', 'cedarloom.json'), JSON.stringify({ maxWorkers: 2, session: providerScript, flow: { select: [{ when: {}, template: 'build-first' }], triggers: { implement: { enabled: true } } }, workerPermissionMode: 'auto', models: { build: [{ agent: 'antigravity', model: 'gemini-x-high' }, { agent: 'claude', model: 'opus', effort: 'high' }] }, watch: { repos: { 'o/r': { path: clone } } } }));

// gh: o/r's default branch is green, with no pull requests and one ready issue, #1, marked ready by me, who has write access, so its
// flow run is the one start.
const bin = join(root, 'bin');
mkdirSync(bin);
const target = `"target":{"oid":"${'d'.repeat(40)}","statusCheckRollup":{"state":"SUCCESS"},"history":{"nodes":[]}}`;
const issue = { number: 1, title: 'Issue 1', state: 'OPEN', labels: [{ name: 'cl:ready-for-agent' }, { name: 'cl:risk:elevated' }], repo: 'o/r', pullRequest: false, author: 'me', association: 'OWNER', body: 'Body of issue 1', at: '2026-12-01T00:00:00Z', url: 'https://github.com/o/r/issues/1' };
const listed = [{ number: 1, title: issue.title, labels: issue.labels, createdAt: issue.at, updatedAt: '2026-12-09T00:00:00Z', body: SPEC }];
writeFileSync(join(bin, 'gh'), `#!/bin/sh
cat > /dev/null
case "$*" in
  *userContentEdits*) echo '${UNEDITED}' ;;
  "api user --jq .login") echo me ;;
  *"r0: repository"*) echo '{"data":{"r0":{"defaultBranchRef":{${target}}}}}' ;;
  *defaultBranchRef*) echo '{"data":{"repository":{"defaultBranchRef":{"name":"main",${target}},"f0":null,"f1":null,"f2":null,"f3":null}}}' ;;
  *closedByPullRequestsReferences*) echo '{"data":{"repository":{"issue":{"state":"OPEN","labels":{"nodes":[]},"closedByPullRequestsReferences":{"nodes":[]}}}}}' ;;
  "issue list -R o/r"*) printf '%s\\n' '${JSON.stringify(listed)}' ;;
  *collaborators/me/permission*) echo '{"permission":"admin"}' ;;
  *timeline*) echo '{"event":"labeled","label":"cl:ready-for-agent","actor":"me","at":"2026-12-01T00:00:00Z"}' ;;
  *--slurp*) echo '[[]]' ;;
  *matching-refs*) echo '[]' ;;
  "api repos/o/r/issues/1 --jq"*) echo '${JSON.stringify(issue)}' ;;
  "pr list"*|"issue list"*) echo '[]' ;;
  *) ;;
esac
`, { mode: 0o755 });
process.env.PATH = `${bin}:${process.env.PATH}`;

const { cycle } = await import('../src/poll/cycle.mts');
const { listRuns } = await import('@cedarloom/flow/journal');
const { advanceFlowRun } = await import('../src/flow-runner.mts');
const { expireRefusals } = await import('../src/starts.mts');
const memory = () => ({ scoped: new Map(), seen: new Map(), green: new Map(), labelled: new Set(), alerted: new Map(), issuesRead: new Map(), discovered: new Map(), unanswered: new Map(), sessionSeen: new Map(), readyLabelled: new Set(), labelers: new Map(), retried: new Map(), red: new Map(), empty: new Set(), reviewsAsked: new Map(), prFiles: new Map(), readyWaits: new Map(), refused: new Map(), machine: { incident: null } });
const jobs = () => JSON.parse(readFileSync(join(dir, 'jobs.json'), 'utf8'));
// One cycle, its log lines kept out of the test output.
const run = (m) => {
  const log = console.log;
  console.log = () => {};
  try { cycle(m); } finally { console.log = log; }
};

test('watcher refused start: an Antigravity start agy would run in its default mode starts nothing, and the next poll starts the next candidate', async () => {
  writeFileSync(join(dir, 'jobs.json'), '[]');
  const m = memory();
  // The first poll starts the issue's flow run, which then waits at its build step.
  run(m);
  for (const r of listRuns().runs) await advanceFlowRun(r.runId);
  run(m);
  assert.deepEqual(jobs(), []);
  run(m);
  assert.deepEqual(jobs().map((j) => j.agent), ['claude']);
});

test('watcher refused start: a worker whose agent denied its work ends as refused', () => {
  writeFileSync(join(dir, 'jobs.json'), JSON.stringify([{ job: 'denied', sessionProvider: providerScript, repo: 'o/x', pr: 1, followUp: true, branch: 'feat/1-x', agent: 'antigravity', started: new Date().toISOString() }]));
  run(memory());
  const ended = readFileSync(join(dir, 'tasks.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((e) => e.job === 'denied');
  assert.deepEqual(ended.map((e) => e.outcome), ['refused']);
});

test('watcher refused start: a continue after a usage limit that Antigravity refuses keeps the job waiting, and the next poll continues it on the next candidate', () => {
  const role = { build: { candidates: [{ agent: 'antigravity', model: 'gemini-x-high' }, { agent: 'claude', model: 'opus' }] } };
  writeFileSync(join(dir, 'jobs.json'), JSON.stringify([{ job: 'old', sessionProvider: providerScript, repo: 'o/x', pr: 9, followUp: true, branch: 'feat/9-x', agent: 'claude', role, limited: true, outcome: true, started: new Date().toISOString() }]));
  const m = memory();
  run(m);
  assert.deepEqual(jobs().filter((j) => j.repo === 'o/x').map((j) => [j.job, j.limited, j.stuck]), [['old', true, undefined]]);
  run(m);
  assert.deepEqual(jobs().filter((j) => j.repo === 'o/x').map((j) => [j.job, j.agent, j.first]), [['job-claude', 'claude', 'old']]);
});

test('watcher: while the trigger pull-requests is off a follow-up and a review that stopped at a usage limit wait, and one handed back at build continues', () => {
  const role = { build: { candidates: [{ agent: 'claude', model: 'opus' }] } };
  const user = join(process.env.XDG_CONFIG_HOME, 'cedarloom', 'cedarloom.json'), before = readFileSync(user, 'utf8'), config = JSON.parse(before);
  const next = (job) => {
    writeFileSync(join(dir, 'jobs.json'), JSON.stringify([{ job: 'old', sessionProvider: providerScript, repo: 'o/x', pr: 9, followUp: true, branch: 'feat/9-x', agent: 'claude', role, limited: true, outcome: true, started: new Date().toISOString(), ...job }]));
    run(memory());
    return jobs().filter((j) => j.repo === 'o/x').map((j) => j.job);
  };
  try {
    writeFileSync(user, JSON.stringify({ ...config, flow: { ...config.flow, triggers: { ...config.flow.triggers, 'pull-requests': { enabled: false } } } }));
    assert.deepEqual([next({}), next({ review: true }), next({ stage: 'build' })], [['old'], ['old'], ['job-claude']]);
  } finally { writeFileSync(user, before); }
  assert.deepEqual(next({ review: true }), ['job-claude']);
});

test('watcher refused start: a job waiting after its usage limit whose every candidate agent refused its work ends as failed, and one whose agent refused a start this hour waits', () => {
  const role = { build: { candidates: [{ agent: 'antigravity', model: 'gemini-x-high' }] } };
  writeFileSync(join(dir, 'jobs.json'), JSON.stringify([{ job: 'gone', sessionProvider: providerScript, repo: 'o/x', pr: 9, followUp: true, branch: 'feat/9-x', agent: 'claude', role, limited: true, outcome: true, started: new Date().toISOString() }]));
  const m = memory();
  m.refused.set('antigravity', { why: 'refused start', at: Date.now() });
  run(m);
  assert.deepEqual(jobs().filter((j) => j.repo === 'o/x').map((j) => [j.job, j.stuck, j.limited]), [['gone', undefined, true]]);
  m.refused.set('antigravity', { why: 'refused its work', at: null });
  run(m);
  assert.deepEqual(jobs().filter((j) => j.repo === 'o/x').map((j) => [j.job, j.stuck]), [['gone', true]]);
});

test('watcher refused start: a refused start lasts an hour, then its agent gets starts again; refused work holds', () => {
  const at = Date.parse('2026-12-20T10:00:00.000Z');
  const refused = new Map([['claude', { why: 'refused start: claude --version failed', at }], ['codex', { why: 'refused start', at: at + 60_000 }], ['antigravity', { why: 'refused its work', at: null }]]);
  assert.deepEqual(expireRefusals(refused, Date.parse('2026-12-20T10:59:59.999Z')), []);
  assert.deepEqual(expireRefusals(refused, Date.parse('2026-12-20T11:00:00.000Z')), ['claude']);
  assert.deepEqual([...refused.keys()], ['codex', 'antigravity']);
});
