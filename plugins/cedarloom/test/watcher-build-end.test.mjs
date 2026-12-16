import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { installSessionProvider } from './ext-provider.mjs';

const state = mkdtempSync(join(tmpdir(), 'watcher-build-end-'));
process.env.XDG_STATE_HOME = state;
const dir = join(state, 'cedarloom', 'watcher');
mkdirSync(dir, { recursive: true });
// gh logs each call with its input. The files query gets one open pull request and its files, the issue query an open issue that no
// pull request closes, a branch's pull request list the file branch-prs (empty until a test writes it), issues 11 to 14 an issue by the
// owner, a compare of commit c... with main ahead and of any other diverged, any other call an empty list.
const bin = join(state, 'bin');
mkdirSync(bin);
const calls = join(state, 'gh.log');
const branchPrs = join(state, 'branch-prs');
writeFileSync(branchPrs, '[]');
writeFileSync(join(bin, 'gh'), `#!/bin/sh
input=''
while IFS= read -r line || [ -n "$line" ]; do input="$input $line"; done
echo "$* <<$input>>" >> '${calls}'
case "$*" in
  *closedByPullRequestsReferences*) echo '{"data":{"repository":{"issue":{"state":"OPEN","labels":{"nodes":[]},"closedByPullRequestsReferences":{"nodes":[]}}}}}' ;;
  *defaultBranchRef*) echo '{"data":{"repository":{"defaultBranchRef":{"name":"main","target":{"oid":"${'b'.repeat(40)}","statusCheckRollup":null,"history":{"nodes":[]}}}}}}' ;;
  *graphql*) echo '{"data":{"repository":{"p12":{"headRefOid":"${'a'.repeat(40)}","files":{"nodes":[{"path":"docs/watcher.md"},{"path":"src/a.ts"}]}}}}}' ;;
  *--head*) cat '${branchPrs}' ;;
  *'api repos/o/r/issues/'1[1-4]' --jq'*) echo '{"author":"o","association":"OWNER","body":"","at":"2026-12-01T00:00:00Z","url":"https://github.com/o/r/issues/11"}' ;;
  *compare/${'c'.repeat(40)}...main*) echo ahead ;;
  *compare/*) echo diverged ;;
  *) echo "[]" ;;
esac
`);
chmodSync(join(bin, 'gh'), 0o755);
process.env.PATH = `${bin}:${process.env.PATH}`;
const { cycle } = await import('../watcher/cedarloom.mts');
const { readPrFiles } = await import('../watcher/issues.mts');

// A fake session provider: each worker's status is the file status-<job>.json.
const provider = installSessionProvider(`import { readFileSync } from 'node:fs';
const [cmd, id] = process.argv.slice(2);
if (cmd === 'stop') console.log(JSON.stringify({ job: id, stopped: true }));
else console.log(readFileSync(${JSON.stringify(join(state, 'status-'))} + id + '.json', 'utf8'));
`);
const status = (id, s) => writeFileSync(join(state, `status-${id}.json`), JSON.stringify({ job: id, ...s }));
const memory = () => ({ scoped: new Map(), seen: new Map(), green: new Map(), labelled: new Set(), alerted: new Map(), issuesRead: new Map(), discovered: new Map(), unanswered: new Map(), sessionSeen: new Map(), readyLabelled: new Set(), labelers: new Map(), retried: new Map(), red: new Map(), prFiles: new Map(), empty: new Set(), reviewsAsked: new Map() });
// The gh calls of one cycle.
const run = () => {
  writeFileSync(calls, '');
  cycle(memory());
  return readFileSync(calls, 'utf8');
};
// jobs.json with one build worker per issue, worker<n> on feat/<n>-x.
const workers = (...issues) => writeFileSync(join(dir, 'jobs.json'), JSON.stringify(issues.map((n) => ({ job: `worker${n}`, sessionProvider: provider, repo: 'o/r', issue: n, ready: 'cl:ready-for-agent', branch: `feat/${n}-x`, started: new Date(Date.now() - 60_000).toISOString() }))));

test('watcher: an open pull request\'s changed files are read by its head', () => {
  const poll = { prFiles: new Map() };
  readPrFiles('o/r', [{ number: 12, headRefOid: 'a'.repeat(40) }], poll);
  assert.deepEqual([...poll.prFiles], [['o/r#12', { head: 'a'.repeat(40), files: ['docs/watcher.md', 'src/a.ts'] }]]);
});

test("watcher: a build worker's issue keeps cl:session while it runs, and its pull request finishes it", () => {
  workers(5);
  status('worker5', { status: 'running', branch: 'feat/5-x', result: null });
  const running = run();
  assert.doesNotMatch(running, /issues\/5\/labels/);
  assert.doesNotMatch(running, /cl:needs-human|issue comment/);

  // The worker opens a pull request on its branch.
  writeFileSync(branchPrs, JSON.stringify([{ number: 9, headRefName: 'feat/5-x', headRefOid: 'c'.repeat(40), isCrossRepository: false, labels: [], createdAt: new Date().toISOString(), closedAt: null }]));
  status('worker5', { status: 'done', branch: 'feat/5-x', result: { pr: 'https://github.com/o/r/pull/9', question: null, reason: null } });
  const ended = run();
  assert.match(ended, /-X DELETE repos\/o\/r\/issues\/5\/labels\/cl%3Asession/);
  assert.match(ended, /-X DELETE repos\/o\/r\/issues\/5\/labels\/cl%3Aready/);
  assert.doesNotMatch(ended, /issues\/5\/labels -f labels\[\]=cl:needs-human|issue comment 5/);
  writeFileSync(branchPrs, '[]');
});

test('watcher: a build worker that failed or asked without a pull request gives its issue to the owner', () => {
  workers(6, 7, 9);
  status('worker6', { status: 'running', branch: 'feat/6-x', result: null });
  status('worker7', { status: 'running', branch: 'feat/7-x', result: null });
  status('worker9', { status: 'running', branch: 'feat/9-x', result: null });
  assert.doesNotMatch(run(), /cl:needs-human/);

  status('worker6', { status: 'failed', branch: 'feat/6-x', result: { question: null, reason: 'The tests do not build.' } });
  status('worker7', { status: 'done', branch: 'feat/7-x', result: { question: { text: 'Which port?', options: { A: { label: 'Port 8080' }, B: { label: 'Read PORT env' } }, recommended: 'B', why: 'Avoids port clashes.' }, reason: null } });
  // A custom provider returning a string result.question fails cleanly instead of posting it.
  status('worker9', { status: 'done', branch: 'feat/9-x', result: { question: 'Old string?', reason: null } });
  const after = run();
  for (const n of [6, 7, 9]) {
    assert.match(after, new RegExp(`-X DELETE repos/o/r/issues/${n}/labels/cl%3Asession`));
    assert.match(after, new RegExp(`-X POST repos/o/r/issues/${n}/labels -f labels\\[\\]=cl:needs-human`));
  }
  assert.match(after, /issue comment 6 -R o\/r --body-file - << The CedarLoom worker for this issue failed without a pull request, so it waits for you\. To retry, remove `cl:needs-human` and add `cl:ready-for-agent` again\. {2}> The tests do not build\./);
  assert.match(after, /issue comment 7 -R o\/r --body-file - << The CedarLoom worker for this issue asked a question without a pull request, so it waits for you\..* > Which port\?  - \*\*A:\*\* Port 8080 - \*\*B:\*\* Read PORT env \(Recommended\)  \*\*Recommended \(B\):\*\* Avoids port clashes\./);
  assert.match(after, /issue comment 9 -R o\/r --body-file - << The CedarLoom worker for this issue failed without a pull request, so it waits for you\./);
});

test('watcher: at ownerAsk bypass a build worker that failed without a pull request leaves its issue open without cl:needs-human, unless the queue holds it', () => {
  const user = join(process.env.XDG_CONFIG_HOME, 'cedarloom', 'cedarloom.json');
  mkdirSync(join(process.env.XDG_CONFIG_HOME, 'cedarloom'), { recursive: true });
  writeFileSync(user, JSON.stringify({ ownerAsk: 'bypass' }));
  try {
    writeFileSync(join(dir, 'jobs.json'), JSON.stringify([6, 8].map((n) => ({ job: `worker${n}`, sessionProvider: provider, repo: 'o/r', issue: n, ready: 'cl:ready-for-agent', branch: `feat/${n}-x`, started: new Date(Date.now() - 60_000).toISOString(), ...(n === 8 ? { queued: true } : {}) }))));
    for (const n of [6, 8]) status(`worker${n}`, { status: 'failed', branch: `feat/${n}-x`, result: { question: null, reason: 'The tests do not build.' } });
    const after = run();
    assert.doesNotMatch(after, /issues\/6\/labels -f labels\[\]=cl:needs-human/);
    assert.match(after, /issue comment 6 -R o\/r --body-file - << CedarLoom bypass: took /);
    assert.match(after, /-X POST repos\/o\/r\/issues\/8\/labels -f labels\[\]=cl:needs-human/);
  } finally { writeFileSync(user, '{}'); }
});

test('watcher: a build worker that reports its done checks passing gives its issue to the owner with the commit, and at ownerAsk bypass its issue closes when the commit is on the default branch', () => {
  const user = join(process.env.XDG_CONFIG_HOME, 'cedarloom', 'cedarloom.json');
  mkdirSync(join(process.env.XDG_CONFIG_HOME, 'cedarloom'), { recursive: true });
  const on = 'c'.repeat(40);
  const done = { 11: on, 12: 'main', 13: 'd'.repeat(40), 14: on };
  const end = () => {
    writeFileSync(join(dir, 'jobs.json'), JSON.stringify([11, 12, 13, 14].map((n) => ({ job: `worker${n}`, sessionProvider: provider, repo: 'o/r', issue: n, ready: 'cl:ready-for-agent', branch: `feat/${n}-x`, started: new Date(Date.now() - 60_000).toISOString(), ...(n === 14 ? { queued: true } : {}) }))));
    for (const [n, sha] of Object.entries(done)) status(`worker${n}`, { status: 'done', branch: `feat/${n}-x`, result: { question: null, reason: null, done: sha } });
    return run();
  };
  writeFileSync(user, JSON.stringify({ watch: { repos: { 'o/r': { ownerAsk: 'balanced' } } } }));
  try {
    const balanced = end();
    assert.doesNotMatch(balanced, /issue close/);
    assert.match(balanced, new RegExp(`issue comment 11 -R o/r --body-file - << .*${on}`));
    for (const n of [11, 12, 13, 14]) assert.match(balanced, new RegExp(`-X POST repos/o/r/issues/${n}/labels -f labels\\[\\]=cl:needs-human`));

    writeFileSync(user, JSON.stringify({ ownerAsk: 'bypass' }));
    const bypass = end();
    assert.match(bypass, new RegExp(`issue close 11 -R o/r --reason completed --comment .*${on}`));
    assert.doesNotMatch(bypass, /issues\/11\/labels -f labels\[\]=cl:needs-human/);
    // A ref name, a commit the default branch does not hold and an issue the owner queued go to the owner.
    for (const n of [12, 13, 14]) {
      assert.doesNotMatch(bypass, new RegExp(`issue close ${n} `));
      assert.match(bypass, new RegExp(`-X POST repos/o/r/issues/${n}/labels -f labels\\[\\]=cl:needs-human`));
    }
  } finally { writeFileSync(user, '{}'); }
});
