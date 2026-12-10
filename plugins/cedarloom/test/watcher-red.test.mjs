import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

// One state folder per test file: the watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'watcher-red-'));
process.env.XDG_STATE_HOME = join(root, 'state');
const dir = join(root, 'state', 'cedarloom', 'watcher');
mkdirSync(dir, { recursive: true });
mkdirSync(join(process.env.XDG_CONFIG_HOME, 'cedarloom'), { recursive: true });
// o/a is listed first; one worker at most, which a running worker elsewhere takes.
writeFileSync(join(process.env.XDG_CONFIG_HOME, 'cedarloom', 'cedarloom.json'), JSON.stringify({ gate: ['true'], maxWorkers: 1, watch: { repos: { 'o/a': { path: join(root, 'a') }, 'o/r': { path: join(root, 'r') } } } }));

const RED = 'b'.repeat(40);
const HEAD = 'c'.repeat(40);
// gh: o/r's default branch is red at RED, o/a's is green and o/a has pull request #1 with a failed check; o/r's owner issue #4 is open
// and no pull request has a red fix branch. Each call is logged with its input on one line (only shell builtins: PATH holds bin alone).
const bin = join(root, 'bin');
mkdirSync(bin);
const calls = join(root, 'gh.log');
const head = (name, state) => `{"target":{"oid":"${name === 'r' ? RED : 'd'.repeat(40)}","statusCheckRollup":{"state":"${state}"}}}`;
const repo = (name, state) => `{"data":{"repository":{"defaultBranchRef":{"name":"main","target":{"oid":"${name === 'r' ? RED : 'd'.repeat(40)}","statusCheckRollup":{"state":"${state}"}}},"f0":null,"f1":null,"f2":null,"f3":null}}}`;
writeFileSync(join(bin, 'gh'), `#!/bin/sh
input=''
while IFS= read -r line || [ -n "$line" ]; do input="$input $line"; done
echo "$* <<$input>>" >> '${calls}'
case "$*" in
  "api user --jq .login") echo me ;;
  *"r0: repository"*) echo '{"data":{"r0":{"defaultBranchRef":${head('a', 'SUCCESS')}},"r1":{"defaultBranchRef":${head('r', 'FAILURE')}}}}' ;;
  *defaultBranchRef*name=r) echo '${repo('r', 'FAILURE')}' ;;
  *defaultBranchRef*name=a) echo '${repo('a', 'SUCCESS')}' ;;
  "pr list -R o/a --state open"*) echo '[{"number":1,"url":"https://github.com/o/a/pull/1","title":"x","author":{"login":"me"},"headRefName":"feat/1-x","headRefOid":"${HEAD}","baseRefName":"main","isDraft":false,"isCrossRepository":false,"labels":[],"mergeable":"MERGEABLE","mergeStateStatus":"CLEAN","reviewDecision":"","statusCheckRollup":[{"name":"checks","workflowName":"ci","status":"COMPLETED","conclusion":"FAILURE"}],"updatedAt":"2026-12-09T00:00:00Z"}]' ;;
  "pr list"*|"issue list"*) echo '[]' ;;
  "issue create -R o/r"*) echo https://github.com/o/r/issues/5 ;;
  "issue view 4 -R o/r --json state") echo '{"state":"OPEN"}' ;;
  *) ;;
esac
`, { mode: 0o755 });
process.env.PATH = bin;
Object.assign(process.env, { HOME: root, XDG_DATA_HOME: join(root, 'data') });

// A runtime adapter: busy runs, every other job has ended with its reason.
const runtime = join(root, 'adapter.mjs');
writeFileSync(runtime, `const [cmd, id] = process.argv.slice(2);
console.log(JSON.stringify(cmd === 'status' ? { job: id, status: id === 'busy' ? 'running' : 'done', result: { question: null, reason: 'The failure is in a third-party service.' } } : { job: id, stopped: true }));
`);
const busy = { job: 'busy', runtime, repo: 'o/x', pr: 3, followUp: true, branch: 'feat/3-x', started: new Date().toISOString() };
const jobs = (list) => writeFileSync(join(dir, 'jobs.json'), JSON.stringify(list));
const memory = (red) => ({ scoped: new Map(), seen: new Map(), green: new Map(), labelled: new Set(), alerted: new Map(), issuesRead: new Map(), discovered: new Map(), unanswered: new Map(), readyLabelled: new Set(), labelers: new Map(), red, empty: new Set(), reviewsAsked: new Map(), prFiles: new Map(), machine: { incident: null } });
// The log lines of one cycle, and the gh calls it made.
const run = (red) => {
  writeFileSync(calls, '');
  const lines = [];
  const log = console.log;
  console.log = (line) => lines.push(String(line).slice(25));
  try { cycle(memory(red)); } finally { console.log = log; }
  return { lines, gh: readFileSync(calls, 'utf8') };
};
const { cycle } = await import('../watcher/cedarloom.mts');

test('watcher red default branch: the fix of a red default branch comes first in the start order, and while its fix waits for room no other worker starts', () => {
  jobs([busy]);
  const { lines, gh } = run(new Map());
  assert.ok(lines.some((l) => l.startsWith('o/r main: red at bbbbbbb, merges held, the fix waits: ')), lines.join('\n'));
  // The owner issue opens while the fix waits.
  assert.match(gh, /^issue create -R o\/r --title Main red at bbbbbbb --label needs-owner /m);
  assert.ok(lines.includes('o/a#1: follow-up held: the fix of red o/r goes first, behind o/r main'), lines.join('\n'));
});

test('watcher red default branch: a fix worker that ended without a pull request leaves the owner issue with needs-owner and its reason, and no second worker starts for that commit', () => {
  jobs([busy, { job: 'fix', runtime, repo: 'o/r', branch: 'cedarloom/red-bbbbbbb', red: RED, issue: 4, started: new Date().toISOString() }]);
  const { lines, gh } = run(new Map());
  const edit = gh.split('\n').find((l) => l.startsWith('issue edit 4 -R o/r '));
  assert.match(edit, /--add-label needs-owner/);
  assert.match(edit, /> The failure is in a third-party service\./);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'jobs.json'), 'utf8')).filter((j) => j.red === RED).map((j) => [j.job, j.handled]), [['fix', true]]);
  // No fix starts or waits for the commit, and the other repository's start is not held for it.
  assert.ok(!lines.some((l) => l.startsWith('o/r main: ')), lines.join('\n'));
  assert.ok(!lines.some((l) => l.includes('the fix of red')), lines.join('\n'));
});

test('watcher red default branch: a repository with no gate and no check command starts no fix or follow-up and says so once per watcher process', () => {
  const file = join(process.env.XDG_CONFIG_HOME, 'cedarloom', 'cedarloom.json');
  const before = readFileSync(file, 'utf8');
  // Room for both workers: only the missing gate holds them.
  writeFileSync(file, JSON.stringify({ maxWorkers: 2, watch: { repos: { 'o/a': { path: join(root, 'a') }, 'o/r': { path: join(root, 'r') } } } }));
  try {
    jobs([]);
    const first = run(new Map());
    const second = run(new Map());
    for (const repo of ['o/a', 'o/r']) {
      const refused = `${repo}: no gate and no check command, no work starts`;
      assert.deepEqual([first, second].map(({ lines }) => lines.filter((l) => l === refused).length), [1, 0], first.lines.join('\n'));
    }
    assert.ok(first.lines.some((l) => l.startsWith('o/r main: red at bbbbbbb, merges held, no fix: no gate and no check command, owner issue #')), first.lines.join('\n'));
    assert.ok(first.lines.includes('o/a#1: follow-up held: no gate and no check command'), first.lines.join('\n'));
    assert.deepEqual(JSON.parse(readFileSync(join(dir, 'jobs.json'), 'utf8')), []);
  } finally { writeFileSync(file, before); }
});
