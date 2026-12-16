import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { installSessionProvider, linkGit } from './ext-provider.mjs';

// One state folder per test file: the watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'watcher-retire-'));
process.env.XDG_STATE_HOME = join(root, 'state');
const dir = join(root, 'state', 'cedarloom', 'watcher');
mkdirSync(dir, { recursive: true });
mkdirSync(join(process.env.XDG_CONFIG_HOME, 'cedarloom'), { recursive: true });
writeFileSync(join(process.env.XDG_CONFIG_HOME, 'cedarloom', 'cedarloom.json'), JSON.stringify({ watch: { repos: { 'o/r': { path: join(root, 'clone') } } } }));

// gh: pull request #11 on feat/6-y is closed unmerged with its issue open, #7 on feat/5-x is merged (its issue closed) after one green run of its commit (a red one of another pull request on the branch name), feat/9-z has only #3, closed before its worker started, the only open pull request is a
// fork's #8 on a branch also named feat/5-x, and the repository's config query fails as a refused config does.
const bin = join(root, 'bin');
mkdirSync(bin);
writeFileSync(join(bin, 'gh'), `#!/bin/sh
case "$*" in
  "api user --jq .login") echo me ;;
  "pr list -R o/r --state open"*) echo '[{"number":8,"headRefName":"feat/5-x","headRefOid":"c3","isCrossRepository":true,"labels":[],"createdAt":"2026-12-09T00:00:00Z","closedAt":null}]' ;;
  "pr list -R o/r --head feat/5-x --state all"*) echo '[{"number":7,"headRefName":"feat/5-x","headRefOid":"a1","isCrossRepository":false,"labels":[],"createdAt":"2026-12-09T01:00:00Z","closedAt":"2026-12-09T03:00:00Z"}]' ;;
  "pr list -R o/r --head feat/9-z --state all"*) echo '[{"number":3,"headRefName":"feat/9-z","headRefOid":"d4","isCrossRepository":false,"labels":[],"createdAt":"2026-12-01T00:00:00Z","closedAt":"2026-12-02T00:00:00Z"}]' ;;
  "pr view 7 -R o/r --json number,"*) echo '{"number":7,"state":"MERGED","author":{"login":"me"},"body":"","headRefName":"feat/5-x","headRefOid":"a1","baseRefName":"main","isDraft":false,"isCrossRepository":false,"labels":[],"mergeStateStatus":"UNKNOWN","autoMergeRequest":null,"createdAt":"2026-12-09T01:00:00Z","closedAt":"2026-12-09T03:00:00Z","mergedAt":"2026-12-09T03:00:00Z","mergeCommit":null}' ;;
  "pr view 7 -R o/r --json commits --jq "*) printf '%s\\n' a1 ;;
  "api --paginate repos/o/r/actions/runs?branch=feat%2F5-x&per_page=100"*) echo '{"headSha":"a1","createdAt":"2026-12-09T01:30:00Z","updatedAt":"2026-12-09T02:00:00Z","status":"completed","conclusion":"success"}'; echo '{"headSha":"b2","createdAt":"2026-12-01T01:30:00Z","updatedAt":"2026-12-01T02:00:00Z","status":"completed","conclusion":"failure"}' ;;
  "api -i repos/o/r/issues/7/"*|"api -i repos/o/r/pulls/7/"*) ;;
  "api -X DELETE repos/o/r/issues/5/labels/"*) echo "unlabel \${4##*/}" >> '${join(root, 'calls.log')}' ;;
  "pr view 11 -R o/r --json number,"*) echo '{"number":11,"state":"CLOSED","author":{"login":"me"},"body":"","headRefName":"feat/6-y","headRefOid":"a1","baseRefName":"main","isDraft":false,"isCrossRepository":false,"labels":[],"mergeStateStatus":"UNKNOWN","autoMergeRequest":null,"createdAt":"2026-12-09T01:00:00Z","closedAt":"2026-12-09T03:00:00Z","mergedAt":null,"mergeCommit":null}' ;;
  "pr view 11 -R o/r --json commits --jq "*) : ;;
  "api --paginate repos/o/r/actions/runs?branch=feat%2F6-y"*|"api -i repos/o/r/issues/11/"*|"api -i repos/o/r/pulls/11/"*|"api -X DELETE repos/o/r/issues/6/labels/"*) ;;
  "api -X POST repos/o/r/issues/6/labels -f labels[]=cl:needs-human") echo "\$1 \$2 6" >> '${join(root, 'calls.log')}' ;;
  # The body is read, as gh does: an unread one fails the watcher's write with EPIPE once this exits. A shell builtin reads it, as only gh is on PATH.
  "issue comment 6 -R o/r --body-file -") while IFS= read -r line || [ -n "$line" ]; do :; done; echo "\$1 \$2 6" >> '${join(root, 'calls.log')}' ;;
  *closedByPullRequestsReferences*" n=6") echo '{"data":{"repository":{"issue":{"state":"OPEN","labels":{"nodes":[]},"closedByPullRequestsReferences":{"nodes":[{"state":"CLOSED","isCrossRepository":false}]}}}}}' ;;
  *closedByPullRequestsReferences*) echo '{"data":{"repository":{"issue":{"state":"CLOSED","labels":{"nodes":[]},"closedByPullRequestsReferences":{"nodes":[]}}}}}' ;;
  *) echo "cedarloom.json: refused" >&2; exit 1 ;;
esac
`, { mode: 0o755 });
// Only gh and git (for extension verification) are on PATH, so no lsof or container engine of this machine runs; home, data and scratch folders are temporary.
linkGit(bin);
process.env.PATH = bin;
Object.assign(process.env, { HOME: root, XDG_DATA_HOME: join(root, 'data'), CLAUDE_CODE_TMPDIR: join(root, 'scratch') });

// A session provider that logs each call: the jobs w and w2 run, every other job has ended, and each cleanup removes its job.
const calls = join(root, 'calls.log');
const providerScript = installSessionProvider(`import { appendFileSync } from 'node:fs';
const [cmd, id] = process.argv.slice(2);
appendFileSync(${JSON.stringify(calls)}, cmd + ' ' + id + '\\n');
console.log(JSON.stringify(cmd === 'status' ? { job: id, status: id.startsWith('w') ? 'running' : 'done', result: null } : cmd === 'stop' ? { job: id, stopped: true } : { job: id, removed: true }));
`);

const jobs = (list) => writeFileSync(join(dir, 'jobs.json'), JSON.stringify(list));
const left = () => JSON.parse(readFileSync(join(dir, 'jobs.json'), 'utf8'));
// The jobs the provider was asked to stop or clean up.
const asked = (cmd) => readFileSync(calls, 'utf8').trim().split('\n').filter((line) => line.startsWith(`${cmd} `)).map((line) => line.slice(cmd.length + 1)).sort();
const { cleanup, cycle } = await import('../watcher/cedarloom.mts');

test('watcher poll: a running build worker whose branch\'s pull request merged is stopped and removed in that poll, also when the config read fails and a fork\'s open pull request has the same branch name; an older pull request on a reused branch frees nothing', () => {
  writeFileSync(calls, '');
  const kept = [{ job: 'w2', sessionProvider: providerScript, repo: 'o/r', branch: 'feat/9-z', issue: 9, ready: 'cl:ready-for-agent', started: '2026-12-09T00:00:00Z' }];
  jobs([{ job: 'w', sessionProvider: providerScript, repo: 'o/r', branch: 'feat/5-x', issue: 5, ready: 'cl:ready-for-agent', started: '2026-12-09T00:00:00Z' }, ...kept]);
  cycle({ scoped: new Map(), seen: new Map(), green: new Map(), labelled: new Set(), alerted: new Map(), issuesRead: new Map(), discovered: new Map(), unanswered: new Map(), sessionSeen: new Map(), readyLabelled: new Set(), labelers: new Map(), retried: new Map(), red: new Map(), empty: new Set(), reviewsAsked: new Map(), prFiles: new Map() });
  assert.deepEqual(asked('stop'), ['w']);
  assert.deepEqual(asked('cleanup'), ['w']);
  // Its issue loses cl:session and the ready label as it leaves.
  assert.deepEqual(asked('unlabel'), ['cl%3Aready-for-agent', 'cl%3Asession']);
  // The worker that runs on keeps its record, with its active minutes as this poll read them.
  assert.deepEqual(left().map(({ used, ...j }) => j), kept);
  // Before it left jobs.json, its pull request's merge and then the worker's end (stopped, as it still ran) went to tasks.jsonl.
  const events = readFileSync(join(dir, 'tasks.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(events.map(({ event, issue, pr, outcome, state, ci }) => ({ event, issue, pr, outcome, state, ci })), [
    { event: 'closed', issue: 5, pr: 7, outcome: undefined, state: 'merged', ci: [{ start: '2026-12-09T01:30:00.000Z', end: '2026-12-09T02:00:00.000Z', result: 'green' }] },
    { event: 'ended', issue: 5, pr: 7, outcome: 'stopped', state: undefined, ci: undefined },
  ]);
});

test('watcher daily cleanup: a refused repository config still retires an ended worker older than daysKept, but not one whose merged pull request has no closed event yet', () => {
  writeFileSync(calls, '');
  const merged = { job: 'pr7', sessionProvider: providerScript, repo: 'o/r', branch: 'feat/5-x', issue: 5, pr: 7, started: '2026-11-01T00:00:00Z', handled: true };
  jobs([{ job: 'old', sessionProvider: providerScript, repo: 'o/r', branch: 'fix/1-x', issue: 1, started: '2026-11-01T00:00:00Z', handled: true }, merged]);
  cleanup([['o/r', undefined]], 7, false, null);
  assert.deepEqual(asked('cleanup'), ['old']);
  assert.deepEqual(left(), [merged]);
});

test('watcher poll: an issue whose build worker ended with a pull request goes to the owner when that pull request closes unmerged', () => {
  writeFileSync(calls, '');
  jobs([{ job: 'h', sessionProvider: providerScript, repo: 'o/r', branch: 'feat/6-y', issue: 6, ready: 'cl:ready-for-agent', pr: 11, handled: true, started: '2026-12-09T00:00:00Z' }]);
  cycle({ scoped: new Map(), seen: new Map(), green: new Map(), labelled: new Set(), alerted: new Map(), issuesRead: new Map(), discovered: new Map(), unanswered: new Map(), sessionSeen: new Map(), readyLabelled: new Set(), labelers: new Map(), retried: new Map(), red: new Map(), empty: new Set(), reviewsAsked: new Map(), prFiles: new Map() });
  assert.deepEqual(readFileSync(calls, 'utf8').trim().split('\n').filter((l) => / 6$/.test(l)), ['issue comment 6', 'api -X 6']);
  assert.deepEqual(left(), []);
});
