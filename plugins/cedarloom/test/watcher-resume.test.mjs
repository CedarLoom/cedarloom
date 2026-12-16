import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { installSessionProvider, linkGit } from './ext-provider.mjs';

// One state folder per test file: the watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'watcher-resume-'));
process.env.XDG_STATE_HOME = join(root, 'state');
const dir = join(root, 'state', 'cedarloom', 'watcher');
mkdirSync(dir, { recursive: true });
mkdirSync(join(process.env.XDG_CONFIG_HOME, 'cedarloom'), { recursive: true });
// One worker at most, which a running worker elsewhere takes, so a follow-up that is due logs that it is held.
writeFileSync(join(process.env.XDG_CONFIG_HOME, 'cedarloom', 'cedarloom.json'), JSON.stringify({ maxWorkers: 1, watch: { repos: { 'o/a': { path: join(root, 'a') } } } }));

const HEAD = 'c'.repeat(40);
// The head of feat/20-x, which a build worker pushed before its `gh pr create` failed with an HTTP 500.
const PUSHED = 'e'.repeat(40);
const green = [{ name: 'checks', workflowName: 'ci', status: 'COMPLETED', conclusion: 'SUCCESS' }];
const pr = (number, over) => ({ number, url: `https://github.com/o/a/pull/${number}`, title: 'x', author: { login: 'me' }, headRefName: `feat/${number}-x`, headRefOid: HEAD, baseRefName: 'main', isDraft: false, isCrossRepository: false, labels: [], mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', reviewDecision: '', statusCheckRollup: green, updatedAt: '2026-12-09T00:00:00Z', ...over });
// gh: the open pull requests are those in the file prs; each call is logged.
const bin = join(root, 'bin');
mkdirSync(bin);
const calls = join(root, 'gh.log');
const prs = join(root, 'prs');
writeFileSync(join(bin, 'gh'), `#!/bin/sh
input=''
while IFS= read -r line || [ -n "$line" ]; do input="$input $line"; done
echo "$* <<$input>>" >> '${calls}'
case "$*" in
  "api user --jq .login") echo me ;;
  *"r0: repository"*) echo '{"data":{"r0":{"defaultBranchRef":{"target":{"oid":"${'d'.repeat(40)}","statusCheckRollup":{"state":"SUCCESS"}}}}}}' ;;
  *defaultBranchRef*name=a) echo '{"data":{"repository":{"defaultBranchRef":{"name":"main","target":{"oid":"${'d'.repeat(40)}","statusCheckRollup":{"state":"SUCCESS"}}},"f0":null,"f1":null,"f2":null,"f3":null}}}' ;;
  "pr list -R o/a --state open"*) while IFS= read -r line || [ -n "$line" ]; do printf '%s\\n' "$line"; done < '${prs}' ;;
  "pr list"*|"issue list"*) echo '[]' ;;
  "api repos/o/a/commits/${HEAD} "*) echo 2026-12-08T00:00:00Z ;;
  "api repos/o/a/git/matching-refs/heads/feat/20-x"*) echo '[{"ref":"refs/heads/feat/20-x","object":{"sha":"${PUSHED}"}}]' ;;
  "api repos/o/a/commits/${PUSHED} --jq"*) printf '%s\\n' '{"message":"fix: open the pull request\\n\\nIts body.","date":"${new Date().toISOString()}"}' ;;
  "pr create -R o/a --head feat/20-x "*) echo https://github.com/o/a/pull/20 ;;
  # feat/21-x: its create fails with an HTTP 502, and so does the removal of its issue's label.
  "api repos/o/a/git/matching-refs/heads/feat/21-x"*) echo '[{"ref":"refs/heads/feat/21-x","object":{"sha":"${PUSHED}"}}]' ;;
  "pr create -R o/a --head feat/21-x "*|"api -X DELETE repos/o/a/issues/21/"*) echo 'HTTP 502: Bad Gateway' >&2; exit 1 ;;
  *) ;;
esac
`, { mode: 0o755 });
linkGit(bin);
process.env.PATH = bin;
Object.assign(process.env, { HOME: root, XDG_DATA_HOME: join(root, 'data') });

const providerScript = installSessionProvider(`const [cmd, id] = process.argv.slice(2);
const failed = { status: 'failed', result: { question: null, reason: 'gh pr create failed: HTTP 500: Internal Server Error', summary: 'Built the change.' } };
// A worker on pull request 30 that took a default in place of a question.
const took = { status: 'done', result: { pr: 'https://github.com/o/a/pull/30', question: null, default: 'Port 8080.', reason: null, summary: 'Built it.' } };
console.log(JSON.stringify(cmd === 'status' ? { job: id, ...(['pushed', 'retried'].includes(id) ? failed : id === 'took' ? took : { status: 'running', result: null }) } : { job: id, stopped: true }));
`);
const busy = { job: 'busy', sessionProvider: providerScript, repo: 'o/x', pr: 3, followUp: true, branch: 'feat/3-x', started: new Date().toISOString() };
writeFileSync(join(dir, 'jobs.json'), JSON.stringify([busy]));
const memory = () => ({ scoped: new Map(), seen: new Map(), green: new Map(), labelled: new Set(), alerted: new Map(), issuesRead: new Map(), discovered: new Map(), unanswered: new Map(), sessionSeen: new Map(), readyLabelled: new Set(), labelers: new Map(), retried: new Map(), red: new Map(), empty: new Set(), reviewsAsked: new Map(), prFiles: new Map(), refused: new Map(), machine: { incident: null } });
// The log lines of one cycle on the open pull requests open.
const run = (open) => {
  writeFileSync(prs, JSON.stringify(open));
  writeFileSync(calls, '');
  const lines = [];
  const log = console.log;
  console.log = (line) => lines.push(String(line).replace(/^\S+ \w+ /, ''));
  try { cycle(memory()); } finally { console.log = log; }
  return { lines, gh: readFileSync(calls, 'utf8') };
};
const { cycle } = await import('../watcher/cedarloom.mts');

test('watcher resume: a build worker that pushed its branch but whose pull request failed with a GitHub 5xx opens after 5xx, and a later poll opens once', () => {
  writeFileSync(join(dir, 'jobs.json'), JSON.stringify([busy, { job: 'pushed', sessionProvider: providerScript, repo: 'o/a', issue: 20, ready: 'cl:ready-for-agent', branch: 'feat/20-x', started: new Date().toISOString() }]));
  const first = run([]);
  assert.match(first.gh, /^pr create -R o\/a --head feat\/20-x --title fix: open the pull request --body-file - << Built the change\.  Closes o\/a#20  <!-- cedarloom: agent -->>>$/m);
  assert.ok(first.lines.includes('o/a#20: worker pushed pushed feat/20-x without a pull request after a GitHub 5xx, pull request opened'), first.lines.join('\n'));
  assert.equal(JSON.parse(readFileSync(join(dir, 'jobs.json'), 'utf8')).find((j) => j.job === 'pushed').pr, 20);

  const later = run([pr(20, { headRefName: 'feat/20-x' })]);
  assert.doesNotMatch(later.gh, /^pr create /m);
});

test('watcher resume: a create after a GitHub 5xx that fails, whose end then fails too, is not tried again when the next poll retries the end', () => {
  const job = { job: 'retried', sessionProvider: providerScript, repo: 'o/a', issue: 21, ready: 'cl:ready-for-agent', branch: 'feat/21-x', started: new Date().toISOString() };
  writeFileSync(join(dir, 'jobs.json'), JSON.stringify([busy, job]));
  const first = run([]);
  assert.match(first.gh, /^pr create -R o\/a --head feat\/21-x /m);
  assert.equal(JSON.parse(readFileSync(join(dir, 'jobs.json'), 'utf8')).find((j) => j.job === 'retried').handled, undefined);

  const later = run([]);
  assert.doesNotMatch(later.gh, /^pr create /m);
  // A pull request GitHub made despite the 502 is still looked up.
  assert.match(later.gh, /^pr list -R o\/a --head feat\/21-x /m);
});

test('watcher resume: a default taken is posted on the pull request without cl:needs-human above strict, and as a question with cl:needs-human at strict', () => {
  const user = join(process.env.XDG_CONFIG_HOME, 'cedarloom', 'cedarloom.json');
  const kept = readFileSync(user, 'utf8');
  const end = (ownerAsk) => {
    writeFileSync(user, JSON.stringify({ maxWorkers: 1, watch: { repos: { 'o/a': { path: join(root, 'a'), ...(ownerAsk ? { ownerAsk } : {}) } } } }));
    writeFileSync(join(dir, 'jobs.json'), JSON.stringify([busy, { job: 'took', sessionProvider: providerScript, repo: 'o/a', pr: 30, followUp: true, branch: 'feat/30-x', started: new Date().toISOString() }]));
    return run([pr(30)]).gh;
  };
  try {
    const balanced = end('balanced');
    assert.match(balanced, /pr comment 30 -R o\/a --body-file - << CedarLoom default taken: .*Port 8080\./);
    assert.doesNotMatch(balanced, /issues\/30\/labels -f labels\[\]=cl:needs-human/);

    const strict = end(null);
    assert.doesNotMatch(strict, /CedarLoom default taken:/);
    assert.match(strict, /pr comment 30 -R o\/a --body-file - << CedarLoom follow-up question: .*Port 8080\./);
    assert.match(strict, /issues\/30\/labels -f labels\[\]=cl:needs-human/);
  } finally { writeFileSync(user, kept); }
});
