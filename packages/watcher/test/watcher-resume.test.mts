import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { installSessionProvider, linkGit } from '../../shared/test/ext-provider.mts';

// One state folder per test file: the watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'watcher-resume-'));
process.env.XDG_STATE_HOME = join(root, 'state');
const dir = join(root, 'state', 'cedarloom', 'watcher');
mkdirSync(dir, { recursive: true });
mkdirSync(join(process.env.XDG_CONFIG_HOME, 'cedarloom'), { recursive: true });
// One worker at most, which a running worker elsewhere takes, so a follow-up that is due logs that it is held.
writeFileSync(join(process.env.XDG_CONFIG_HOME, 'cedarloom', 'cedarloom.json'), JSON.stringify({ maxWorkers: 1, watch: { repos: { 'o/a': { path: join(root, 'a') } } } }));

const HEAD = 'c'.repeat(40);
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
  *) ;;
esac
`, { mode: 0o755 });
linkGit(bin);
process.env.PATH = bin;
Object.assign(process.env, { HOME: root, XDG_DATA_HOME: join(root, 'data') });

const providerScript = installSessionProvider(`const [cmd, id] = process.argv.slice(2);
// A worker on pull request 30 that took a default in place of a question.
const took = { status: 'done', result: { pr: 'https://github.com/o/a/pull/30', question: null, default: 'Port 8080.', reason: null, summary: 'Built it.' } };
console.log(JSON.stringify(cmd === 'status' ? { job: id, ...(id === 'took' ? took : { status: 'running', result: null }) } : { job: id, stopped: true }));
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
const { cycle } = await import('../src/poll/cycle.mts');

test('watcher resume: a default taken is posted on the pull request without cl:needs-human looser than always, and as a question with cl:needs-human at always', () => {
  const user = join(process.env.XDG_CONFIG_HOME, 'cedarloom', 'cedarloom.json');
  const kept = readFileSync(user, 'utf8');
  const end = (needsHuman) => {
    writeFileSync(user, JSON.stringify({ maxWorkers: 1, watch: { repos: { 'o/a': { path: join(root, 'a'), ...(needsHuman ? { needsHuman } : {}) } } } }));
    writeFileSync(join(dir, 'jobs.json'), JSON.stringify([busy, { job: 'took', sessionProvider: providerScript, repo: 'o/a', pr: 30, followUp: true, branch: 'feat/30-x', started: new Date().toISOString() }]));
    return run([pr(30)]).gh;
  };
  try {
    const elevated = end('elevated');
    assert.match(elevated, /pr comment 30 -R o\/a --body-file - << CedarLoom default taken: .*Port 8080\./);
    assert.doesNotMatch(elevated, /issues\/30\/labels -f labels\[\]=cl:needs-human/);

    const every = end(null);
    assert.doesNotMatch(every, /CedarLoom default taken:/);
    assert.match(every, /pr comment 30 -R o\/a --body-file - << CedarLoom follow-up question: .*Port 8080\./);
    assert.match(every, /issues\/30\/labels -f labels\[\]=cl:needs-human/);
  } finally { writeFileSync(user, kept); }
});
