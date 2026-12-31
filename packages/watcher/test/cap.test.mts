import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { Caps } from '../src/caps.mts';
import type { Job, Memory } from '../src/common.mts';
import { installSessionProvider } from '../../shared/test/ext-provider.mts';
import { initRepo } from '../../shared/test/git-repo.mts';

// One state folder per test file: the watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'cap-'));
process.env['XDG_STATE_HOME'] = join(root, 'state');
const dir = join(root, 'state', 'cedarloom', 'watcher');
mkdirSync(dir, { recursive: true });
Object.assign(process.env, { HOME: join(root, 'home'), XDG_DATA_HOME: join(root, 'data'), CLAUDE_CONFIG_DIR: join(root, 'claude') });
mkdirSync(process.env['HOME']!, { recursive: true });
const WATCHER = fileURLToPath(new URL('../src/cedarloom.mts', import.meta.url));

// o/a's clone, whose origin names it.
const clone = join(root, 'a');
mkdirSync(clone);
const git = initRepo(clone);
git('remote', 'add', 'origin', 'https://github.com/o/a.git');
for (const n of [5, 6]) git('update-ref', `refs/remotes/origin/feat/${n}-x`, 'HEAD');

const HEAD = 'c'.repeat(40);
const T0 = '2026-12-09T00:00:00Z';
const agent = (body: string, at: string) => ({ author: 'me', association: 'OWNER', body: `${body}\n\n<!-- cedarloom: agent -->`, at });
// The watcher labels a capped pull request first, then posts the cap stop.
const capStop = agent('The CedarLoom worker on this pull request ran out of time (its usage cap of 1000 tokens) and was stopped, so it waits for you.', '2026-12-09T00:00:02Z');
// gh: o/a's open pull requests are in the file prs; issue n's comments in comments-<n>, its label events in events-<n>; the read of
// labels and labeled events answers the items of the file items.json by owner/name#n; w has write access to o/a, r read. Each call is
// logged.
const bin = join(root, 'bin');
mkdirSync(bin);
const calls = join(root, 'gh.log');
const prs = join(root, 'prs');
writeFileSync(prs, '[]');
const cat = (file: string) => `if [ -f '${file}' ]; then while IFS= read -r line || [ -n "$line" ]; do printf '%s\\n' "$line"; done < '${file}'; fi`;
writeFileSync(join(bin, 'gh'), `#!/bin/sh
echo "$*" >> '${calls}'
case "$*" in
  "api user --jq .login") echo me ;;
  *"r0: repository"*) echo '{"data":{"r0":{"defaultBranchRef":{"target":{"oid":"${'d'.repeat(40)}","statusCheckRollup":{"state":"SUCCESS"}}}}}}' ;;
  *defaultBranchRef*name=a) echo '{"data":{"repository":{"defaultBranchRef":{"name":"main","target":{"oid":"${'d'.repeat(40)}","statusCheckRollup":{"state":"SUCCESS"}}},"f0":null,"f1":null,"f2":null,"f3":null}}}' ;;
  "pr list -R o/a --state open"*) ${cat(prs)} ;;
  "pr list"*|"issue list"*|"label list"*) echo '[]' ;;
  "api repos/o/a/commits/${HEAD} "*) echo ${T0} ;;
  "api -i repos/o/a/issues/5/comments?"*) printf 'HTTP/2.0 200 OK\\n\\n1\\n'; ${cat(join(root, 'comments-5'))} ;;
  "api -i repos/o/a/issues/6/comments?"*) printf 'HTTP/2.0 200 OK\\n\\n1\\n'; ${cat(join(root, 'comments-6'))} ;;
  "api -i repos/o/a/issues/5/events?"*) printf 'HTTP/2.0 200 OK\\n\\n1\\n'; ${cat(join(root, 'events-5'))} ;;
  "api -i repos/o/a/issues/6/events?"*) printf 'HTTP/2.0 200 OK\\n\\n1\\n'; ${cat(join(root, 'events-6'))} ;;
  *issueOrPullRequest*) node '${join(root, 'items.mjs')}' "$*" ;;
  "api -X DELETE repos/o/a/issues/5/labels/"*) [ ! -f '${join(root, 'refuse-delete')}' ] ;;
  "api repos/o/a/collaborators/w/permission") echo '{"permission":"write"}' ;;
  "api repos/o/a/collaborators/r/permission") echo '{"permission":"read"}' ;;
  *) ;;
esac
`, { mode: 0o755 });
writeFileSync(join(root, 'items.mjs'), `import { readFileSync } from 'node:fs';
const items = JSON.parse(readFileSync(${JSON.stringify(join(root, 'items.json'))}, 'utf8'));
const data = {};
for (const [, alias, owner, name, n] of process.argv[2].matchAll(/(t\\d+): repository\\(owner: "([^"]+)", name: "([^"]+)"\\) \\{ issueOrPullRequest\\(number: (\\d+)\\)/g)) data[alias] = { issueOrPullRequest: items[\`\${owner}/\${name}#\${n}\`] ?? null };
console.log(JSON.stringify({ data }));
`);
writeFileSync(join(root, 'items.json'), '{}');
// git: the system's, but a fetch does nothing (origin is GitHub).
const GIT = ['/usr/bin/git', '/usr/local/bin/git', '/opt/homebrew/bin/git'].find((p) => existsSync(p));
writeFileSync(join(bin, 'git'), `#!/bin/sh\ncase " $* " in *" fetch "*) exit 0 ;; esac\nexec '${GIT}' "$@"\n`, { mode: 0o755 });
process.env['PATH'] = `${bin}:${process.env['PATH']}`;

// A session provider: job <id> runs in /w/<id>; it records each stop, and each start (by its branch) and continue (by the job it
// continues) with its brief.
const stops = join(root, 'stops.log'), starts = join(root, 'starts.jsonl');
const providerScript = installSessionProvider(`import { appendFileSync, readFileSync } from 'node:fs';
const args = process.argv.slice(2);
if (args[0] === 'capabilities') { console.log(JSON.stringify({ permissionMode: true, plugins: true, worktreesBesideClone: true, terminalCommand: false, needsYou: false, limit: true, link: true, account: false })); process.exit(0); }
if (args[0] === 'stop') appendFileSync(${JSON.stringify(stops)}, args[1] + '\\n');
if (args[0] === 'stop' && args[1] === 'unstoppable') { console.error('not stopped'); process.exit(2); }
if (args[0] === 'start' || args[0] === 'continue') appendFileSync(${JSON.stringify(starts)}, JSON.stringify({ run: args[0], of: args[0] === 'start' ? args[args.indexOf('--branch') + 1] : args[1], brief: readFileSync(args[args.indexOf('--brief-file') + 1], 'utf8') }) + '\\n');
console.log(JSON.stringify(args[0] === 'start' || args[0] === 'continue' ? { job: 'started' } : args[0] === 'status' ? { job: args[1], status: 'running', result: null, worktree: '/w/' + args[1] } : args[0] === 'stop' ? { job: args[1], stopped: true } : { job: args[1], removed: true, kept: [] }));
`);
mkdirSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom'), { recursive: true });
writeFileSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), JSON.stringify({ session: providerScript, caps: { minutes: false }, repos: { 'o/a': { path: clone } } }));

// A message of tokens input tokens and 1 output token in the transcript of job id's worktree.
const spend = (id: string, tokens: number) => {
  const folder = join(root, 'claude', 'projects', `-w-${id}`);
  mkdirSync(folder, { recursive: true });
  appendFileSync(join(folder, 's1.jsonl'), `${JSON.stringify({ cwd: `/w/${id}`, timestamp: new Date().toISOString(), type: 'assistant', message: { id: `m${Math.random()}`, model: 'claude-opus-5-5', content: [], usage: { input_tokens: tokens, output_tokens: 1 } } })}\n`);
};
const memory = (): Memory => ({ scoped: new Map(), seen: new Map(), green: new Map(), labelled: new Set(), alerted: new Map(), issuesRead: new Map(), discovered: new Map(), unanswered: new Map(), sessionSeen: new Map(), readyLabelled: new Set(), labelers: new Map(), retried: new Map(), red: new Map(), empty: new Set(), reviewsAsked: new Map(), prFiles: new Map(), readyWaits: new Map(), refused: new Map(), machine: { incident: null } });
const { cycle } = await import('../src/poll/cycle.mts');
const { notes } = await import('../src/common.mts');
const { appendEvent } = await import('@cedarloom/flow/journal');
// One poll, over jobs when given, else over jobs.json as it is; returns jobs.json after it.
const poll = async (jobs?: Job[]): Promise<Job[]> => {
  if (jobs) writeFileSync(join(dir, 'jobs.json'), JSON.stringify(jobs));
  writeFileSync(stops, '');
  writeFileSync(starts, '');
  const log = console.log;
  console.log = () => {};
  try { await cycle(memory()); } finally { console.log = log; }
  return JSON.parse(readFileSync(join(dir, 'jobs.json'), 'utf8'));
};
// The watcher script's command, as the cedarloom command runs it.
const script = (...args: string[]) => {
  writeFileSync(calls, '');
  const out = spawnSync(process.execPath, [WATCHER, ...args], { encoding: 'utf8', env: process.env });
  return { status: out.status, stderr: out.stderr, json: out.status === 0 ? JSON.parse(out.stdout) : null, gh: readFileSync(calls, 'utf8') };
};
const started = new Date(Date.now() - 3_600_000).toISOString();
// A follow-up's job where it has a pull request, else a flow run's step job.
const job = (id: string, over: Partial<Job>): Job => ({ ...(over.pr === undefined ? { flow: { run: `r-${id}`, step: 'build', occurrence: 1, kind: 'build' } } : {}), job: id, sessionProvider: providerScript, repo: 'o/r', branch: `feat/${id}-x`, started, agent: 'claude', ...over });

test('cap override: the next poll stops a job past the cap the owner set; a cap at or under its tokens, and x2 without a cap, are refused', async () => {
  // 1105 tokens (1100 input, 1 output weighed 5), under its own cap of 5000.
  spend('o1', 1100);
  const [polled] = await poll([job('o1', { issue: 1, caps: { tokens: 5000 } }), job('o2', { issue: 2 })]);
  assert.deepEqual(polled!.used, { tokens: 1105 });
  assert.equal(polled!.spent?.tokens, 1105);
  assert.equal(script('cap', 'o/r#1', '1105').status, 2);
  assert.equal(existsSync(join(dir, 'caps.json')), false);
  assert.equal(script('cap', 'o/r#1', '1106').json.metrics.tokens.cap, 1106);

  // 1210 tokens: past the owner's 1106, far under its own 5000.
  spend('o1', 100);
  const [capped] = await poll();
  assert.deepEqual([capped!.capped, readFileSync(stops, 'utf8')], [{ metric: 'tokens', cap: 1106 }, 'o1\n']);

  assert.equal(script('cap', 'o/r#2', 'x2').status, 2);
  assert.equal(script('cap', 'o/r#2', 'unlimited').json.metrics.tokens.cap, null);
});

test('cap outside tracker: an outside tracker\'s issue takes its cap by its key', () => {
  writeFileSync(join(dir, 'jobs.json'), JSON.stringify([job('p42', { tracker: 'PROJ', key: true, issue: 42 })]));
  assert.deepEqual([script('cap', 'PROJ-42', '2000').json.task, JSON.parse(readFileSync(join(dir, 'caps.json'), 'utf8'))['proj#42'].tokens], ['proj#42', 2000]);
});

test('list cap: the watcher\'s list carries each job\'s cap in force and its usage as the last poll read it', async () => {
  spend('l3', 1100);
  await poll([job('l3', { issue: 3, caps: { tokens: 5000 } }), job('l4', { issue: 4 })]);
  const usage = () => script('list').json.map((j: { job: string; metrics: object }) => [j.job, j.metrics]);
  assert.deepEqual(usage(), [['l3', { tokens: { used: 1105, cap: 5000 } }], ['l4', { tokens: { used: null, cap: null } }]]);
  assert.equal(script('cap', 'o/r#3', 'x2').json.metrics.tokens.cap, 10_000);
  assert.deepEqual(usage(), [['l3', { tokens: { used: 1105, cap: 10_000 } }], ['l4', { tokens: { used: null, cap: null } }]]);
});

test('cap restarts: on a pull request whose worker the watcher stopped past its cap, cap removes the cap stop\'s cl:needs-human and a follow-up goes on under the new cap; another\'s cl:needs-human stays', async () => {
  const stopped = (n: number) => job(`k${n}`, { repo: 'o/a', pr: n, branch: `feat/${n}-x`, started: '2026-12-08T23:00:00Z', handled: true, outOfTime: true, capped: { metric: 'tokens', cap: 1000 }, caps: { tokens: 1000 }, used: { tokens: 1500 }, outcome: true });
  writeFileSync(join(dir, 'jobs.json'), JSON.stringify([stopped(5), stopped(6)]));
  const labelled = `${JSON.stringify({ event: 'labeled', label: 'cl:needs-human', at: '2026-12-09T00:00:01Z' })}\n`;
  writeFileSync(join(root, 'comments-5'), `${JSON.stringify(capStop)}\n`);
  writeFileSync(join(root, 'events-5'), labelled);
  // #6: a question of its follow-up came after the cap stop, while the label stayed on.
  writeFileSync(join(root, 'comments-6'), [capStop, agent('CedarLoom follow-up question:\n\n> Which one?', '2026-12-09T00:02:00Z')].map((c) => JSON.stringify(c)).join('\n') + '\n');
  writeFileSync(join(root, 'events-6'), labelled);

  const raised = script('cap', 'o/a#5', '3000');
  assert.equal(raised.json.needsOwner, 'removed');
  assert.match(raised.gh, /^api -X DELETE repos\/o\/a\/issues\/5\/labels\/cl%3Aneeds-human$/m);
  const other = script('cap', 'o/a#6', '3000');
  assert.notEqual(other.json.needsOwner, 'removed');
  assert.doesNotMatch(other.gh, /DELETE/);

  const pr = (number: number, labels: { name: string }[]) => ({ number, url: `https://github.com/o/a/pull/${number}`, title: 'x', author: { login: 'me' }, headRefName: `feat/${number}-x`, headRefOid: HEAD, baseRefName: 'main', isDraft: false, isCrossRepository: false, labels, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', reviewDecision: '', statusCheckRollup: [{ name: 'checks', workflowName: 'ci', status: 'COMPLETED', conclusion: 'SUCCESS' }], updatedAt: T0 });
  writeFileSync(prs, JSON.stringify([pr(5, []), pr(6, [{ name: 'cl:needs-human' }])]));
  // A home that does not exist: the host check cannot read the machine's load and allows 2.
  const home = process.env['HOME'];
  process.env['HOME'] = join(root, 'no-home');
  let jobs: Job[];
  try { jobs = await poll(); } finally { process.env['HOME'] = home; }
  const begun = readFileSync(starts, 'utf8').trim().split('\n').filter(Boolean).map((l): { run: string; of: string; brief: string } => JSON.parse(l));
  // The follow-up continues in the stopped worker's worktree.
  assert.deepEqual(begun.map((s) => [s.run, s.of]), [['continue', 'k5']]);
  assert.match(begun[0]!.brief, /Usage cap: 3000 /);
  assert.ok(jobs.some((j) => j.job === 'started' && j.pr === 5 && j.followUp), JSON.stringify(jobs));
});

test('uncapped label: cl:uncapped from a writer lifts its task\'s caps once and restarts a capped pull request; from anyone else, or while a job of its task ran, it changes nothing', async () => {
  const capsFile = join(dir, 'caps.json');
  writeFileSync(capsFile, '{}');
  writeFileSync(join(dir, 'tasks.jsonl'), '');
  // Only the job of a closed task: no read.
  writeFileSync(calls, '');
  await poll([job('u0', { repo: 'o/a', issue: 20, closed: true })]);
  assert.doesNotMatch(readFileSync(calls, 'utf8'), /issueOrPullRequest/);

  const T1 = '2026-12-09T01:00:00Z';
  const event = (actor: string | null, at = T1, updatedAt = '2026-01-01T00:00:00Z') => ({ createdAt: at, label: { name: 'cl:uncapped', updatedAt }, actor: actor && { login: actor } });
  const item = (...events: object[]) => ({ labels: { nodes: [{ name: 'bug' }, { name: 'cl:uncapped' }] }, timelineItems: { nodes: [{ createdAt: '2026-12-09T00:00:00Z', label: { name: 'bug', updatedAt: '2026-01-01T00:00:00Z' }, actor: { login: 'w' } }, ...events] } });
  writeFileSync(join(root, 'items.json'), JSON.stringify({
    'o/a#21': item(event('w')),
    'o/a#22': item(event('r')),
    'o/a#23': item(event(null)),
    'o/a#24': item(event('x[bot]')),
    // A writer added it, then a reader removed and added it again.
    'o/a#25': item(event('w', '2026-12-09T00:30:00Z'), event('r')),
    // Added while a job of #26 ran.
    'o/a#26': item(event('w')),
    // On the issue of pull request #9, whose follow-up runs.
    'o/a#27': item(event('w')),
    // A writer's addition of another label, renamed to cl:uncapped since.
    'o/a#28': item(event('w', T1, '2026-12-09T03:00:00Z')),
    'o/a#5': item(event('w')),
    'o/a#6': item(event('w')),
  }));
  writeFileSync(join(dir, 'tasks.jsonl'), `\n${JSON.stringify({ event: 'ended', at: '2026-12-09T02:00:00Z', repo: 'o/a', issue: 26, pr: null, job: 'u26', start: '2026-12-09T00:00:00Z', exitAt: null })}`);
  const stopped = (n: number) => job(`v${n}`, { repo: 'o/a', pr: n, branch: `feat/${n}-x`, started: '2026-12-08T23:00:00Z', handled: true, outOfTime: true, capped: { metric: 'tokens', cap: 1000 }, caps: { tokens: 1000 }, used: { tokens: 1500 }, outcome: true });
  const labelled = `${JSON.stringify({ event: 'labeled', label: 'cl:needs-human', at: '2026-12-09T00:00:01Z' })}\n`;
  writeFileSync(join(root, 'comments-5'), `${JSON.stringify(capStop)}\n`);
  writeFileSync(join(root, 'events-5'), labelled);
  // #6: a question came after the cap stop, so another reason holds its cl:needs-human.
  writeFileSync(join(root, 'comments-6'), [capStop, agent('CedarLoom follow-up question:\n\n> Which one?', '2026-12-09T00:02:00Z')].map((c) => JSON.stringify(c)).join('\n') + '\n');
  writeFileSync(join(root, 'events-6'), labelled);
  const issues = [21, 22, 23, 24, 25, 28].map((n) => job(`u${n}`, { repo: 'o/a', issue: n }));
  writeFileSync(join(dir, 'jobs.json'), JSON.stringify([...issues, job('u26', { repo: 'o/a', issue: 26, handled: true }), job('b9', { repo: 'o/a', issue: 27, pr: 9, handled: true }), job('f9', { repo: 'o/a', pr: 9, followUp: true })]));
  writeFileSync(prs, '[]');

  // Two polls of one watcher.
  const kept = memory();
  const said: string[] = [];
  const log = console.log;
  const begun = Date.now();
  console.log = (line: string) => said.push(line);
  writeFileSync(calls, '');
  let caps: Caps;
  try {
    await cycle(kept);
    caps = JSON.parse(readFileSync(capsFile, 'utf8'));
    await cycle(kept);
  } finally { console.log = log; }
  for (const k of ['o/a#21', 'o/a#27']) assert.ok(caps[k]?.unlimited && Date.parse(caps[k].at) >= begun, k);
  assert.deepEqual(Object.keys(caps).sort(), ['o/a#21', 'o/a#27']);
  // The second poll applies nothing again.
  assert.deepEqual(JSON.parse(readFileSync(capsFile, 'utf8')), caps);
  for (const [n, by] of [[22, 'r'], [23, 'no actor'], [24, 'x\\[bot\\]'], [25, 'r']]) assert.equal(said.filter((l) => new RegExp(`o/a#${n} cl:uncapped: ignored: added by ${by},`).test(l)).length, 1, String(n));
  assert.equal(said.filter((l) => /o\/a#26 cl:uncapped: ignored: added while a job of its task ran/.test(l)).length, 1);
  assert.equal(said.filter((l) => /o\/a#28 cl:uncapped: ignored: the label was changed after its addition/.test(l)).length, 1);
  assert.match(readFileSync(calls, 'utf8'), /^label create cl:uncapped -R o\/a --color /m);
  assert.doesNotMatch(readFileSync(calls, 'utf8'), /collaborators\/x/);

  // The owner's cap after the label wins: the label does not apply again.
  const owner = { at: new Date(Date.now() + 60_000).toISOString(), tokens: 500 };
  writeFileSync(capsFile, JSON.stringify({ ...caps, 'o/a#21': owner }));
  await poll();
  assert.deepEqual(JSON.parse(readFileSync(capsFile, 'utf8'))['o/a#21'], owner);

  // On the capped pull requests, one poll removes the cap stop's cl:needs-human and the follow-up goes on; another reason's stays. A home
  // that does not exist: the host check cannot read the machine's load and allows 2.
  writeFileSync(capsFile, '{}');
  writeFileSync(join(dir, 'jobs.json'), JSON.stringify([stopped(5), stopped(6)]));
  const pr = (number: number, labels: { name: string }[]) => ({ number, url: `https://github.com/o/a/pull/${number}`, title: 'x', author: { login: 'me' }, headRefName: `feat/${number}-x`, headRefOid: HEAD, baseRefName: 'main', isDraft: false, isCrossRepository: false, labels, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', reviewDecision: '', statusCheckRollup: [{ name: 'checks', workflowName: 'ci', status: 'COMPLETED', conclusion: 'SUCCESS' }], updatedAt: T0 });
  writeFileSync(prs, JSON.stringify([pr(5, []), pr(6, [{ name: 'cl:needs-human' }])]));
  const home = process.env['HOME'];
  process.env['HOME'] = join(root, 'no-home');
  writeFileSync(calls, '');
  try { await poll(); } finally { process.env['HOME'] = home; }
  const gh = readFileSync(calls, 'utf8');
  assert.match(gh, /^api -X DELETE repos\/o\/a\/issues\/5\/labels\/cl%3Aneeds-human$/m);
  assert.doesNotMatch(gh, /DELETE repos\/o\/a\/issues\/6\//);
  // The capped pull request's follow-up goes on in its stopped worker's worktree.
  assert.deepEqual(readFileSync(starts, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)).map((x) => [x.run, x.of]), [['continue', 'v5']]);
});

test('uncapped label: after the stop of a flow run\'s worker at its cap it lifts the caps of its issue, and changes nothing where that stop failed', async () => {
  for (const id of ['stoppable', 'unstoppable']) spend(id, 1100);
  writeFileSync(join(dir, 'caps.json'), '{}');
  writeFileSync(join(dir, 'tasks.jsonl'), '');
  writeFileSync(join(root, 'items.json'), '{}');
  writeFileSync(prs, '[]');
  for (const id of ['stoppable', 'unstoppable']) {
    appendEvent(`r-${id}`, { event: 'run.started', repo: 'o/a', template: 'builtin/implement', risk: 'medium', issue: id === 'stoppable' ? 31 : 32, pr: null, branch: `feat/${id}-x`, taskKeys: [] });
    appendEvent(`r-${id}`, { event: 'step.started', step: 'build', kind: 'skill' });
  }
  const stopped = await poll([job('stoppable', { repo: 'o/a', issue: 31, caps: { tokens: 1000 } }), job('unstoppable', { repo: 'o/a', issue: 32, caps: { tokens: 1000 } })]);
  assert.deepEqual(stopped.map((j) => [j.job, j.capped?.cap, j.handled]), [['stoppable', 1000, undefined], ['unstoppable', 1000, undefined]]);
  const added = { labels: { nodes: [{ name: 'cl:uncapped' }] }, timelineItems: { nodes: [{ createdAt: new Date(Date.now() + 1000).toISOString(), label: { name: 'cl:uncapped', updatedAt: '2026-01-01T00:00:00Z' }, actor: { login: 'w' } }] } };
  writeFileSync(join(root, 'items.json'), JSON.stringify({ 'o/a#31': added, 'o/a#32': added }));
  await poll();
  const caps: Caps = JSON.parse(readFileSync(join(dir, 'caps.json'), 'utf8'));
  assert.deepEqual(Object.entries(caps).map(([task, cap]) => [task, cap.unlimited]), [['o/a#31', true]]);
});

test('uncapped label: a cap stop whose label goes only on the second try leaves the owner step of its pull request in the notes', async () => {
  const configFile = join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), config = readFileSync(configFile, 'utf8');
  const pr = (labels: { name: string }[]) => JSON.stringify([{ number: 5, url: 'https://github.com/o/a/pull/5', title: 'x', author: { login: 'me' }, headRefName: 'feat/5-x', headRefOid: HEAD, baseRefName: 'main', isDraft: false, isCrossRepository: false, labels, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', reviewDecision: '', statusCheckRollup: [{ name: 'checks', workflowName: 'ci', status: 'COMPLETED', conclusion: 'FAILURE' }], updatedAt: T0 }]);
  const kept = memory(), log = console.log;
  console.log = () => {};
  try {
    // With the care of pull requests off, a red one is the owner's step.
    writeFileSync(configFile, JSON.stringify({ ...JSON.parse(config), flow: { triggers: { 'pull-requests': { enabled: false } } } }));
    writeFileSync(join(dir, 'caps.json'), '{}');
    writeFileSync(join(root, 'items.json'), JSON.stringify({ 'o/a#5': { labels: { nodes: [{ name: 'cl:uncapped' }] }, timelineItems: { nodes: [{ createdAt: '2026-12-09T01:00:00Z', label: { name: 'cl:uncapped', updatedAt: '2026-01-01T00:00:00Z' }, actor: { login: 'w' } }] } } }));
    writeFileSync(join(root, 'comments-5'), `${JSON.stringify(capStop)}\n`);
    writeFileSync(join(root, 'events-5'), `${JSON.stringify({ event: 'labeled', label: 'cl:needs-human', at: '2026-12-09T00:00:01Z' })}\n`);
    writeFileSync(join(dir, 'jobs.json'), JSON.stringify([job('w5', { repo: 'o/a', pr: 5, branch: 'feat/5-x', started: '2026-12-08T23:00:00Z', handled: true, outOfTime: true, capped: { metric: 'tokens', cap: 1000 }, caps: { tokens: 1000 }, used: { tokens: 1500 }, outcome: true })]));
    writeFileSync(prs, pr([{ name: 'cl:needs-human' }]));
    writeFileSync(join(root, 'refuse-delete'), '');
    await cycle(kept);
    assert.equal(notes.get('o/a#5')?.hold, 'owner');
    rmSync(join(root, 'refuse-delete'));
    writeFileSync(prs, pr([]));
    await cycle(kept);
    assert.equal(notes.get('o/a#5')?.hold, 'owner', notes.get('o/a#5')?.text);
  } finally {
    console.log = log;
    writeFileSync(configFile, config);
  }
});
