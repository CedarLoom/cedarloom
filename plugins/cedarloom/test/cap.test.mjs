import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { initRepo } from './git-repo.mjs';

// One state folder per test file: the watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'cap-'));
process.env.XDG_STATE_HOME = join(root, 'state');
const dir = join(root, 'state', 'cedarloom', 'watcher');
mkdirSync(dir, { recursive: true });
Object.assign(process.env, { HOME: join(root, 'home'), XDG_DATA_HOME: join(root, 'data'), CLAUDE_CONFIG_DIR: join(root, 'claude') });
mkdirSync(process.env.HOME, { recursive: true });
const WATCHER = fileURLToPath(new URL('../watcher/cedarloom.mts', import.meta.url));

// o/a's clone, whose origin names it.
const clone = join(root, 'a');
mkdirSync(clone);
initRepo(clone)('remote', 'add', 'origin', 'https://github.com/o/a.git');

const HEAD = 'c'.repeat(40);
const T0 = '2026-12-09T00:00:00Z';
const agent = (body, at) => ({ author: 'me', association: 'OWNER', body: `${body}\n\n<!-- cedarloom: agent -->`, at });
// The watcher labels a capped pull request first, then posts the cap stop.
const capStop = agent('The CedarLoom worker on this pull request ran out of time (its usage cap of 1000 tokens) and was stopped, so it waits for you.', '2026-12-09T00:00:02Z');
// gh: o/a's open pull requests are in the file prs; issue n's comments in comments-<n>, its label events in events-<n>. Each call is logged.
const bin = join(root, 'bin');
mkdirSync(bin);
const calls = join(root, 'gh.log');
const prs = join(root, 'prs');
writeFileSync(prs, '[]');
const cat = (file) => `if [ -f '${file}' ]; then while IFS= read -r line || [ -n "$line" ]; do printf '%s\\n' "$line"; done < '${file}'; fi`;
writeFileSync(join(bin, 'gh'), `#!/bin/sh
echo "$*" >> '${calls}'
case "$*" in
  "api user --jq .login") echo me ;;
  *"r0: repository"*) echo '{"data":{"r0":{"defaultBranchRef":{"target":{"oid":"${'d'.repeat(40)}","statusCheckRollup":{"state":"SUCCESS"}}}}}}' ;;
  *defaultBranchRef*name=a) echo '{"data":{"repository":{"defaultBranchRef":{"name":"main","target":{"oid":"${'d'.repeat(40)}","statusCheckRollup":{"state":"SUCCESS"}}},"f0":null,"f1":null,"f2":null,"f3":null}}}' ;;
  "pr list -R o/a --state open"*) ${cat(prs)} ;;
  "pr list"*|"issue list"*) echo '[]' ;;
  "api repos/o/a/commits/${HEAD} "*) echo ${T0} ;;
  "api -i repos/o/a/issues/5/comments?"*) printf 'HTTP/2.0 200 OK\\n\\n1\\n'; ${cat(join(root, 'comments-5'))} ;;
  "api -i repos/o/a/issues/6/comments?"*) printf 'HTTP/2.0 200 OK\\n\\n1\\n'; ${cat(join(root, 'comments-6'))} ;;
  "api -i repos/o/a/issues/5/events?"*) printf 'HTTP/2.0 200 OK\\n\\n1\\n'; ${cat(join(root, 'events-5'))} ;;
  "api -i repos/o/a/issues/6/events?"*) printf 'HTTP/2.0 200 OK\\n\\n1\\n'; ${cat(join(root, 'events-6'))} ;;
  *) ;;
esac
`, { mode: 0o755 });
// git: the system's, but a fetch does nothing (origin is GitHub).
const GIT = ['/usr/bin/git', '/usr/local/bin/git', '/opt/homebrew/bin/git'].find((p) => existsSync(p));
writeFileSync(join(bin, 'git'), `#!/bin/sh\ncase " $* " in *" fetch "*) exit 0 ;; esac\nexec '${GIT}' "$@"\n`, { mode: 0o755 });
process.env.PATH = `${bin}:${process.env.PATH}`;

// A session provider: job <id> runs in /w/<id>; it records each stop, and each start (by its branch) and continue (by the job it
// continues) with its brief.
const stops = join(root, 'stops.log'), starts = join(root, 'starts.jsonl');
const providerScript = join(root, 'provider.mjs');
writeFileSync(providerScript, `import { appendFileSync, readFileSync } from 'node:fs';
const args = process.argv.slice(2);
if (args[0] === 'stop') appendFileSync(${JSON.stringify(stops)}, args[1] + '\\n');
if (args[0] === 'start' || args[0] === 'continue') appendFileSync(${JSON.stringify(starts)}, JSON.stringify({ run: args[0], of: args[0] === 'start' ? args[args.indexOf('--branch') + 1] : args[1], brief: readFileSync(args[args.indexOf('--brief-file') + 1], 'utf8') }) + '\\n');
console.log(JSON.stringify(args[0] === 'start' || args[0] === 'continue' ? { job: 'started' } : args[0] === 'status' ? { job: args[1], status: 'running', result: null, worktree: '/w/' + args[1] } : { job: args[1], stopped: true, removed: true, kept: [] }));
`);
mkdirSync(join(process.env.XDG_CONFIG_HOME, 'cedarloom'), { recursive: true });
writeFileSync(join(process.env.XDG_CONFIG_HOME, 'cedarloom', 'cedarloom.json'), JSON.stringify({ session: providerScript, merge: false, caps: { minutes: false }, watch: { repos: { 'o/a': { path: clone } } } }));

// A message of tokens input tokens and 1 output token in the transcript of job id's worktree.
const spend = (id, tokens) => {
  const folder = join(root, 'claude', 'projects', `-w-${id}`);
  mkdirSync(folder, { recursive: true });
  appendFileSync(join(folder, 's1.jsonl'), `${JSON.stringify({ cwd: `/w/${id}`, timestamp: new Date().toISOString(), type: 'assistant', message: { id: `m${Math.random()}`, model: 'claude-opus-5-5', content: [], usage: { input_tokens: tokens, output_tokens: 1 } } })}\n`);
};
const memory = () => ({ scoped: new Map(), seen: new Map(), green: new Map(), labelled: new Set(), alerted: new Map(), issuesRead: new Map(), discovered: new Map(), unanswered: new Map(), sessionSeen: new Map(), readyLabelled: new Set(), labelers: new Map(), red: new Map(), empty: new Set(), reviewsAsked: new Map(), prFiles: new Map(), readyWaits: new Map(), refused: new Set(), machine: { incident: null } });
const { cycle } = await import('../watcher/cedarloom.mts');
// One poll, over jobs when given, else over jobs.json as it is; returns jobs.json after it.
const poll = (jobs) => {
  if (jobs) writeFileSync(join(dir, 'jobs.json'), JSON.stringify(jobs));
  writeFileSync(stops, '');
  writeFileSync(starts, '');
  const log = console.log;
  console.log = () => {};
  try { cycle(memory()); } finally { console.log = log; }
  return JSON.parse(readFileSync(join(dir, 'jobs.json'), 'utf8'));
};
// The watcher script's command, as the cedarloom command runs it.
const script = (...args) => {
  writeFileSync(calls, '');
  const out = spawnSync(process.execPath, [WATCHER, ...args], { encoding: 'utf8', env: process.env });
  return { status: out.status, stderr: out.stderr, json: out.status === 0 ? JSON.parse(out.stdout) : null, gh: readFileSync(calls, 'utf8') };
};
const started = new Date(Date.now() - 3_600_000).toISOString();
const job = (id, over) => ({ job: id, sessionProvider: providerScript, repo: 'o/r', branch: `feat/${id}-x`, started, host: 'claude', ...over });

test('cap override: the next poll stops a job past the cap the owner set; a cap at or under its tokens, and x2 without a cap, are refused', () => {
  // 1105 tokens (1100 input, 1 output weighed 5), under its own cap of 5000.
  spend('o1', 1100);
  const [polled] = poll([job('o1', { issue: 1, caps: { tokens: 5000 } }), job('o2', { issue: 2 })]);
  assert.deepEqual(polled.used, { tokens: 1105 });
  assert.equal(script('cap', 'o/r#1', '1105').status, 2);
  assert.equal(existsSync(join(dir, 'caps.json')), false);
  assert.equal(script('cap', 'o/r#1', '1106').json.metrics.tokens.cap, 1106);

  // 1210 tokens: past the owner's 1106, far under its own 5000.
  spend('o1', 100);
  const [capped] = poll();
  assert.deepEqual([capped.capped, readFileSync(stops, 'utf8')], [{ metric: 'tokens', cap: 1106 }, 'o1\n']);

  assert.equal(script('cap', 'o/r#2', 'x2').status, 2);
  assert.equal(script('cap', 'o/r#2', 'unlimited').json.metrics.tokens.cap, null);
});

test('list cap: the watcher\'s list carries each job\'s cap in force and its usage as the last poll read it', () => {
  spend('l3', 1100);
  poll([job('l3', { issue: 3, caps: { tokens: 5000 } }), job('l4', { issue: 4 })]);
  const usage = () => script('list').json.map((j) => [j.job, j.metrics]);
  assert.deepEqual(usage(), [['l3', { tokens: { used: 1105, cap: 5000 } }], ['l4', { tokens: { used: null, cap: null } }]]);
  assert.equal(script('cap', 'o/r#3', 'x2').json.metrics.tokens.cap, 10_000);
  assert.deepEqual(usage(), [['l3', { tokens: { used: 1105, cap: 10_000 } }], ['l4', { tokens: { used: null, cap: null } }]]);
});

test('cap restarts: on a pull request whose worker the watcher stopped past its cap, cap removes the cap stop\'s needs-owner and a follow-up goes on under the new cap; another\'s needs-owner stays', () => {
  const stopped = (n) => job(`k${n}`, { repo: 'o/a', pr: n, branch: `feat/${n}-x`, started: '2026-12-08T23:00:00Z', handled: true, outOfTime: true, capped: { metric: 'tokens', cap: 1000 }, caps: { tokens: 1000 }, used: { tokens: 1500 }, outcome: true });
  writeFileSync(join(dir, 'jobs.json'), JSON.stringify([stopped(5), stopped(6)]));
  const labelled = `${JSON.stringify({ event: 'labeled', label: 'needs-owner', at: '2026-12-09T00:00:01Z' })}\n`;
  writeFileSync(join(root, 'comments-5'), `${JSON.stringify(capStop)}\n`);
  writeFileSync(join(root, 'events-5'), labelled);
  // #6: a question of its follow-up came after the cap stop, while the label stayed on.
  writeFileSync(join(root, 'comments-6'), [capStop, agent('CedarLoom follow-up question:\n\n> Which one?', '2026-12-09T00:02:00Z')].map((c) => JSON.stringify(c)).join('\n') + '\n');
  writeFileSync(join(root, 'events-6'), labelled);

  const raised = script('cap', 'o/a#5', '3000');
  assert.equal(raised.json.needsOwner, 'removed');
  assert.match(raised.gh, /^api -X DELETE repos\/o\/a\/issues\/5\/labels\/needs-owner$/m);
  const other = script('cap', 'o/a#6', '3000');
  assert.notEqual(other.json.needsOwner, 'removed');
  assert.doesNotMatch(other.gh, /DELETE/);

  const pr = (number, labels) => ({ number, url: `https://github.com/o/a/pull/${number}`, title: 'x', author: { login: 'me' }, headRefName: `feat/${number}-x`, headRefOid: HEAD, baseRefName: 'main', isDraft: false, isCrossRepository: false, labels, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', reviewDecision: '', statusCheckRollup: [{ name: 'checks', workflowName: 'ci', status: 'COMPLETED', conclusion: 'SUCCESS' }], updatedAt: T0 });
  writeFileSync(prs, JSON.stringify([pr(5, []), pr(6, [{ name: 'needs-owner' }])]));
  // A home that does not exist: the host check cannot read the machine's load and allows 2.
  const home = process.env.HOME;
  process.env.HOME = join(root, 'no-home');
  let jobs;
  try { jobs = poll(); } finally { process.env.HOME = home; }
  const begun = readFileSync(starts, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
  // The follow-up continues in the stopped worker's worktree.
  assert.deepEqual(begun.map((s) => [s.run, s.of]), [['continue', 'k5']]);
  assert.match(begun[0].brief, /\bpass 3000\b/);
  assert.ok(jobs.some((j) => j.job === 'started' && j.pr === 5 && j.followUp), JSON.stringify(jobs));
});
