import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

// One state folder per test file: the watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'watcher-resume-'));
process.env.XDG_STATE_HOME = join(root, 'state');
const dir = join(root, 'state', 'cedarloom', 'watcher');
mkdirSync(dir, { recursive: true });
mkdirSync(join(process.env.XDG_CONFIG_HOME, 'cedarloom'), { recursive: true });
// One worker at most, which a running worker elsewhere takes, so a follow-up that is due logs that it is held.
writeFileSync(join(process.env.XDG_CONFIG_HOME, 'cedarloom', 'cedarloom.json'), JSON.stringify({ maxWorkers: 1, hotFiles: ['docs/watcher.md'], watch: { repos: { 'o/a': { path: join(root, 'a') } } } }));

const HEAD = 'c'.repeat(40);
const green = [{ name: 'checks', workflowName: 'ci', status: 'COMPLETED', conclusion: 'SUCCESS' }];
const pr = (number, over) => ({ number, url: `https://github.com/o/a/pull/${number}`, title: 'x', author: { login: 'me' }, headRefName: `feat/${number}-x`, headRefOid: HEAD, baseRefName: 'main', isDraft: false, isCrossRepository: false, labels: [], mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', reviewDecision: '', statusCheckRollup: green, updatedAt: '2026-12-09T00:00:00Z', ...over });
// #7: the watcher's parked draft, which changes the hot file docs/watcher.md; #12: another author's pull request that changes it too.
const parkedDraft = pr(7, { isDraft: true, labels: [{ name: 'cl:parked' }], mergeStateStatus: 'DRAFT' });
const other = pr(12, { author: { login: 'stranger' } });
// #9: a labelled draft of another author, which is no parked draft of the watcher's.
const labelled = pr(9, { isDraft: true, labels: [{ name: 'cl:parked' }], mergeStateStatus: 'DRAFT', author: { login: 'lead' } });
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
  *"pullRequest(number"*) echo '{"data":{"repository":{"p7":{"headRefOid":"${HEAD}","files":{"nodes":[{"path":"docs/watcher.md"}]}},"p12":{"headRefOid":"${HEAD}","files":{"nodes":[{"path":"docs/watcher.md"}]}}}}}' ;;
  *"r0: repository"*) echo '{"data":{"r0":{"defaultBranchRef":{"target":{"oid":"${'d'.repeat(40)}","statusCheckRollup":{"state":"SUCCESS"}}}}}}' ;;
  *defaultBranchRef*name=a) echo '{"data":{"repository":{"defaultBranchRef":{"name":"main","target":{"oid":"${'d'.repeat(40)}","statusCheckRollup":{"state":"SUCCESS"}}},"f0":null,"f1":null,"f2":null,"f3":null}}}' ;;
  "pr list -R o/a --state open"*) while IFS= read -r line || [ -n "$line" ]; do printf '%s\\n' "$line"; done < '${prs}' ;;
  "pr list"*|"issue list"*) echo '[]' ;;
  "api repos/o/a/commits/${HEAD} "*) echo 2026-12-08T00:00:00Z ;;
  *) ;;
esac
`, { mode: 0o755 });
process.env.PATH = bin;
Object.assign(process.env, { HOME: root, XDG_DATA_HOME: join(root, 'data') });

const runtime = join(root, 'adapter.mjs');
writeFileSync(runtime, `const [cmd, id] = process.argv.slice(2);
console.log(JSON.stringify(cmd === 'status' ? { job: id, status: 'running', result: null } : { job: id, stopped: true }));
`);
writeFileSync(join(dir, 'jobs.json'), JSON.stringify([{ job: 'busy', runtime, repo: 'o/x', pr: 3, followUp: true, branch: 'feat/3-x', started: new Date().toISOString() }]));
const memory = () => ({ scoped: new Map(), seen: new Map(), green: new Map(), labelled: new Set(), alerted: new Map(), issuesRead: new Map(), discovered: new Map(), unanswered: new Map(), sessionSeen: new Map(), readyLabelled: new Set(), labelers: new Map(), red: new Map(), empty: new Set(), reviewsAsked: new Map(), prFiles: new Map(), refused: new Set(), machine: { incident: null } });
// The log lines of one cycle on the open pull requests open.
const run = (open) => {
  writeFileSync(prs, JSON.stringify(open));
  writeFileSync(calls, '');
  const lines = [];
  const log = console.log;
  console.log = (line) => lines.push(String(line).slice(25));
  try { cycle(memory()); } finally { console.log = log; }
  return { lines, gh: readFileSync(calls, 'utf8') };
};
const { cycle } = await import('../watcher/cedarloom.mts');

test('watcher resume: a parked draft waits while another open pull request changes its hot file, then a follow-up resumes it', () => {
  const waits = run([parkedDraft, other]);
  assert.ok(waits.lines.includes('o/a#7: skip: parked: #12 changes hot file docs/watcher.md'), waits.lines.join('\n'));
  // A parked draft that waits costs no text reads.
  assert.ok(!waits.gh.includes('issues/7/comments'), waits.gh);
  // The label exists before any worker sets it.
  assert.match(waits.gh, /label create cl:parked -R o\/a --force/);

  const free = run([parkedDraft, labelled]);
  assert.ok(free.lines.some((l) => l.startsWith('o/a#7: follow-up held: ')), free.lines.join('\n'));
  assert.ok(free.lines.includes('o/a#9: skip: a draft'), free.lines.join('\n'));
});
