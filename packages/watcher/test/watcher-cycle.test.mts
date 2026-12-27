import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { program } from '@cedarloom/shared/git';
import { installSessionProvider } from '../../shared/test/ext-provider.mts';
import { buildFirst, sshOrigin } from './flow-start.mts';
import { initRepo } from '../../shared/test/git-repo.mts';
import { SPEC } from '../../shared/test/spec.mts';
import { UNEDITED } from './unedited.mts';
import { memory } from './poll-memory.mts';
import type { Job } from '../src/common.mts';

// One state folder per test file: the watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'watcher-cycle-'));
process.env['XDG_STATE_HOME'] = join(root, 'state');
const dir = join(root, 'state', 'cedarloom', 'watcher');
mkdirSync(dir, { recursive: true });
Object.assign(process.env, { HOME: join(root, 'home'), XDG_DATA_HOME: join(root, 'data'), CLAUDE_CONFIG_DIR: join(root, 'claude') });
// gh finds no pull request on any branch, and no issue a worker left unfinished. It reads its input, a comment's body: a gh that
// exits without it can break the watcher's write (EPIPE), which leaves the job's end to the next poll.
const bin = join(root, 'bin');
mkdirSync(bin);
writeFileSync(join(bin, 'gh'), `#!/bin/sh\ncat > /dev/null\ncase "$*" in "api graphql"*) echo '{"data":{"repository":{"issue":null}}}' ;; "api user"*) echo me ;; *) echo '[]' ;; esac\n`, { mode: 0o755 });
process.env['PATH'] = `${bin}:${process.env['PATH']}`;
// A session provider: each job ended done, the failed one apart; the workers of /w/job-s and /w/job-e worked in those folders.
const provider = installSessionProvider(`const [cmd, id] = process.argv.slice(2);
console.log(JSON.stringify(cmd === 'status' ? { job: id, status: id === 'failed' ? 'failed' : 'done', result: null, branch: 'fix/1-x', ...(id === 'failed' ? { worktree: '/w/job-s' } : id === 'exited' ? { worktree: '/w/job-e' } : {}) } : { job: id, stopped: true, removed: true, kept: [] }));
`, { id: 'cycle-main', provider: 'p' });
mkdirSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom'), { recursive: true });
writeFileSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), JSON.stringify({ session: provider, watch: { repos: {} } }));
const { cycle } = await import('../src/poll/cycle.mts');
const { listRuns } = await import('@cedarloom/flow/journal');
const { advanceFlowRun } = await import('../src/flow-runner.mts');
// One poll over jobs after the task events given, and the events it wrote, without their time.
const poll = async (jobs: object[], events: object[] = []) => {
  writeFileSync(join(dir, 'jobs.json'), JSON.stringify(jobs));
  writeFileSync(join(dir, 'tasks.jsonl'), events.map((e) => JSON.stringify(e)).join('\n'));
  const log = console.log;
  console.log = () => {};
  try { await cycle(memory()); } finally { console.log = log; }
  return readFileSync(join(dir, 'tasks.jsonl'), 'utf8').trim().split('\n').slice(events.length).filter(Boolean).map((l) => { const { at, ...event } = JSON.parse(l); assert.ok(at); return event; });
};
const started = new Date(Date.now() - 3_600_000).toISOString();

test('watcher: a job whose job folder is gone ends as failed with that reason', async () => {
  // A follow-up whose job folder in session/plain/ a clean-up removed.
  const job = { job: '0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d', sessionProvider: 'plain', repo: 'o/r', branch: 'fix/7-x', pr: 7, followUp: true, started };
  // Its task keeps its end: it failed without a result, with no worktree to read tokens from.
  assert.deepEqual(await poll([job]), [{ event: 'ended', repo: 'o/r', issue: null, pr: 7, job: job.job, kind: 'follow-up', start: job.started, exitAt: null, active: 60, waits: { owner: 0, limit: 0, unwatched: 0, ci: 0 }, ownerWaits: [], outcome: 'failed', sessionProvider: 'plain', agent: null, model: null, effort: null, tokens: 'unreadable', sessions: 'unreadable', calls: 'unreadable', reason: { class: 'job folder gone', text: 'its job folder is gone' } }]);
  assert.equal(JSON.parse(readFileSync(join(dir, 'jobs.json'), 'utf8'))[0].handled, true);
});

test('watcher: a job record without a session provider leaves jobs.json with a log line naming it, and the poll goes on', async () => {
  const old = { job: 'a1b2c3d4-0000-4000-8000-000000000001', runtime: 'plain', repo: 'o/r', pr: 4, branch: 'fix/4-x', handled: true, started };
  writeFileSync(join(dir, 'jobs.json'), JSON.stringify([old]));
  const lines: string[] = [];
  const log = console.log;
  console.log = (line) => lines.push(String(line));
  try { await cycle(memory()); } finally { console.log = log; }
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'jobs.json'), 'utf8')), []);
  assert.ok(lines.some((l) => l.includes('o/r#4 worker a1b2c3d4-0000-4000-8000-000000000001: dropped from jobs.json')), lines.join('\n'));
});

test('watcher: ended active time: the ended event carries the active time and the waits per cause in minutes, overlaps counted once', async () => {
  const ago = (minutes: number) => new Date(Date.parse(started) + (60 - minutes) * 60_000).toISOString();
  // It waited for an answer from 50 to 20 minutes ago, and no watcher ran from 30 to 10 minutes ago.
  const waited = [{ cause: 'owner', from: ago(50), to: ago(20) }, { cause: 'unwatched', from: ago(30), to: ago(10) }];
  const [event] = await poll([{ job: 'w1', sessionProvider: provider, repo: 'o/r', pr: 7, followUp: true, branch: 'fix/1-x', started, waited }]);
  assert.deepEqual([event.active, event.waits, event.ownerWaits], [20, { owner: 30, limit: 0, unwatched: 20, ci: 0 }, [{ from: ago(50), to: ago(20) }]]);
});

test('watcher: ended names sessions of its worktree with their tokens and the reference files they read', async () => {
  const folder = join(root, 'claude', 'projects', '-w-job-s');
  mkdirSync(folder, { recursive: true });
  const reply = (id: string) => JSON.stringify({ cwd: '/w/job-s', timestamp: new Date().toISOString(), type: 'assistant', message: { id, model: 'claude-opus-5-5', content: [], usage: { input_tokens: 10, output_tokens: 1 } } });
  writeFileSync(join(folder, 's1.jsonl'), `${reply('m1')}\n`);
  writeFileSync(join(folder, 's2.jsonl'), `${reply('m2')}\n`);
  // An interrupted turn: a tool call under the <synthetic> model, which used no tokens.
  writeFileSync(join(folder, 's3.jsonl'), `${JSON.stringify({ cwd: '/w/job-s', timestamp: new Date().toISOString(), type: 'assistant', message: { id: 'm3', model: '<synthetic>', content: [{ type: 'tool_use', id: 't3', name: 'Bash', input: { command: 'cat /p/skills/x/references/a.md' } }], usage: { input_tokens: 0, output_tokens: 0 } } })}\n`);
  const [event] = await poll([{ job: 'failed', sessionProvider: provider, repo: 'o/r', pr: 7, followUp: true, branch: 'fix/1-x', started, agent: 'claude' }]);
  assert.deepEqual(event.references, ['x/a.md']);
  assert.deepEqual([event.sessions, event.tokens], [['s1', 's2', 's3'], [{ agent: 'claude', model: 'claude-opus-5-5', account: null, subagent: false, reviewer: false, input_tokens: 20, output_tokens: 2, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }]]);
});

test('watcher: scan temp folder: ended counts the tokens of the sessions below the temporary folder its status names as reviewer rows, and not their sessions', async () => {
  const reply = (cwd: string, id: string, input: number) => JSON.stringify({ cwd, timestamp: new Date().toISOString(), type: 'assistant', message: { id, model: 'claude-opus-5-5', content: [], usage: { input_tokens: input, output_tokens: 1 } } });
  const replies: [string, string, number][] = [['/w/job-v', 'v1', 10], ['/w/tmp-v/review', 'v2', 20]];
  for (const [cwd, session, input] of replies) {
    const folder = join(root, 'claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'));
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, `${session}.jsonl`), `${reply(cwd, `m-${session}`, input)}\n`);
  }
  // A provider whose worker ended done in /w/job-v with its temporary folder /w/tmp-v.
  const temp = installSessionProvider(`const [cmd, id] = process.argv.slice(2);
console.log(JSON.stringify(cmd === 'status' ? { job: id, status: 'done', result: null, branch: 'fix/1-x', worktree: '/w/job-v', temp: '/w/tmp-v' } : { job: id, stopped: true, removed: true, kept: [] }));
`, { id: 'cycle-temp', provider: 'p' });
  const [event] = await poll([{ job: 'v', sessionProvider: temp, repo: 'o/r', pr: 7, followUp: true, branch: 'fix/1-x', started, agent: 'claude' }]);
  const row = (reviewer: boolean, input: number) => ({ agent: 'claude', model: 'claude-opus-5-5', account: null, subagent: false, reviewer, input_tokens: input, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 });
  assert.deepEqual([event.sessions, event.tokens], [['v1'], [row(false, 10), row(true, 20)]]);
});

test('watcher: ended keeps exit time, the newest transcript write, not the poll that found it', async () => {
  const folder = join(root, 'claude', 'projects', '-w-job-e');
  mkdirSync(folder, { recursive: true });
  // The config folders are read from HOME, which must exist.
  mkdirSync(process.env['HOME']!, { recursive: true });
  const exit = new Date(Date.parse(started) + 600_000);
  exit.setMilliseconds(0);
  writeFileSync(join(folder, 's1.jsonl'), '\n');
  utimesSync(join(folder, 's1.jsonl'), exit, exit);
  const [event] = await poll([{ job: 'exited', sessionProvider: provider, repo: 'o/r', pr: 7, followUp: true, branch: 'fix/1-x', started }]);
  assert.equal(event.exitAt, exit.toISOString());
});

test('watcher: usage cap stop: a running worker past its usage cap is stopped and ends as capped, one under it runs on', async () => {
  const folder = join(root, 'claude', 'projects', '-w-job-c');
  mkdirSync(folder, { recursive: true });
  // 105 tokens: input 100, output 1 weighed 5.
  writeFileSync(join(folder, 's1.jsonl'), `${JSON.stringify({ cwd: '/w/job-c', timestamp: new Date().toISOString(), type: 'assistant', message: { id: 'm1', model: 'claude-opus-5-5', content: [], usage: { input_tokens: 100, output_tokens: 1 } } })}\n`);
  // A provider whose job runs in /w/job-c and that records each stop.
  const stops = join(root, 'stops.log');
  writeFileSync(stops, '');
  const running = installSessionProvider(`import { appendFileSync } from 'node:fs';
const [cmd, id] = process.argv.slice(2);
if (cmd === 'stop') appendFileSync(${JSON.stringify(stops)}, id + '\\n');
console.log(JSON.stringify(cmd === 'status' ? { job: id, status: 'running', result: null, worktree: '/w/job-c' } : { job: id, stopped: true, removed: true, kept: [] }));
`, { id: 'cycle-run', provider: 'p' });
  const job = { job: 'c1', sessionProvider: running, repo: 'o/r', pr: 7, followUp: true, branch: 'fix/1-x', started, agent: 'claude' };
  assert.deepEqual([await poll([{ ...job, caps: { tokens: 105 } }]), readFileSync(stops, 'utf8')], [[], '']);
  const [event] = await poll([{ ...job, caps: { tokens: 104 } }]);
  assert.deepEqual([event.outcome, readFileSync(stops, 'utf8')], ['capped', 'c1\n']);
});

// One poll of o/r with the default trigger implement on and the ready issues given, each marked ready by me, who has write access, none blocked; a green
// default branch and no pull request, after the task events given. Returns jobs.json, the starts the provider recorded (branch, base, brief) and the gh calls.
// o/r's clone, served from a local copy (sshOrigin), whose ready issues start runs of build-first.
const clone = join(root, 'r');
const ensureClone = () => {
  if (existsSync(clone)) return;
  mkdirSync(clone);
  initRepo(clone);
  Object.assign(process.env, sshOrigin(root, clone, 'o/r'));
  buildFirst(process.env['XDG_CONFIG_HOME']!);
};
// Has gh answer for the ready issues of o/r given and log its calls to calls, after what the shell lines of first do; gives the gh before.
const answering = (issues: ReturnType<typeof readyIssue>[], listedBody: string, calls: string, first = '') => {
  const head = `{"target":{"oid":"${'d'.repeat(40)}","statusCheckRollup":{"state":"SUCCESS"},"history":{"nodes":[]}}}`;
  const listed = issues.map((i) => ({ number: i.number, title: i.title, labels: i.labels, createdAt: i.at, updatedAt: '2026-12-09T00:00:00Z', body: listedBody }));
  const before = readFileSync(join(bin, 'gh'), 'utf8');
  writeFileSync(join(bin, 'gh'), `#!/bin/sh
cat > /dev/null
echo "$*" >> '${calls}'
${first}
case "$*" in
  *userContentEdits*) echo '${UNEDITED}' ;;
  "api user --jq .login") echo me ;;
  "label list"*) echo '[]' ;;
  *"r0: repository"*) echo '{"data":{"r0":{"defaultBranchRef":${head}}}}' ;;
  *defaultBranchRef*) echo '{"data":{"repository":{"defaultBranchRef":{"name":"main",${head.slice(1, -1)}},"f0":null,"f1":null,"f2":null,"f3":null}}}' ;;
  *closedByPullRequestsReferences*) echo '{"data":{"repository":{"issue":{"state":"OPEN","labels":{"nodes":[]},"closedByPullRequestsReferences":{"nodes":[]}}}}}' ;;
  "issue list -R o/r"*) printf '%s\\n' '${JSON.stringify(listed)}' ;;
  *collaborators/me/permission*) echo '{"permission":"admin"}' ;;
  *timeline*) echo '{"event":"labeled","label":"cl:ready-for-agent","actor":"me","at":"2026-12-01T00:00:00Z"}' ;;
  *--slurp*) echo '[[]]' ;;
  *matching-refs*) echo '[]' ;;
${issues.map((i) => `  "api repos/o/r/issues/${i.number} --jq"*) echo '${JSON.stringify(i)}' ;;`).join('\n')}
  "pr list"*) echo '[]' ;;
  *) ;;
esac
`, { mode: 0o755 });
  return before;
};
// One poll that starts a flow run per picked ready issue of issues, then one that starts each run's build step on session, by default a
// provider that records each start; gives the jobs, the starts and the gh calls.
const readyPoll = async (issues: ReturnType<typeof readyIssue>[], listedBody = SPEC, events: object[] = [], session: string | null = null) => {
  ensureClone();
  rmSync(join(dir, 'runs'), { recursive: true, force: true });
  // The provider records each start, whose brief file the watcher removes once the start returns.
  const starts = join(root, 'starts.jsonl'), calls = join(root, 'gh-calls.log');
  writeFileSync(starts, '');
  writeFileSync(calls, '');
  const recording = installSessionProvider(`import { appendFileSync, readFileSync } from 'node:fs';
const args = process.argv.slice(2);
if (args[0] === 'capabilities') { console.log(JSON.stringify({ permissionMode: true, plugins: true, worktreesBesideClone: true, terminalCommand: false, needsYou: false, limit: true, link: true, account: false, worktree: true })); process.exit(0); }
const branch = args[args.indexOf('--branch') + 1];
if (args[0] === 'start') appendFileSync(${JSON.stringify(starts)}, JSON.stringify({ branch, base: args.includes('--base') ? args[args.indexOf('--base') + 1] : null, brief: readFileSync(args[args.indexOf('--brief-file') + 1], 'utf8') }) + '\\n');
console.log(JSON.stringify(args[0] === 'start' ? { job: 'job-' + branch.split('/')[1].split('-')[0] } : { job: args[1], status: 'running', result: null }));
`, { id: 'cycle-rec', provider: 'p' });
  writeFileSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), JSON.stringify({ session: session ?? recording, maxWorkers: 2, flow: { select: [{ when: {}, template: 'build-first' }], triggers: { implement: { enabled: true } } }, watch: { repos: { 'o/r': { path: clone, workMode: 'build' } } } }));
  const gh = answering(issues, listedBody, calls);
  // A home that does not exist: the host check cannot read the machine and allows 2, so the runner's free disk and memory do not count.
  const home = process.env['HOME'];
  process.env['HOME'] = join(root, 'no-home');
  try {
    await poll([], events);
    for (const r of listRuns().runs) await advanceFlowRun(r.runId);
    await poll(JSON.parse(readFileSync(join(dir, 'jobs.json'), 'utf8')), events);
  } finally { writeFileSync(join(bin, 'gh'), gh); process.env['HOME'] = home; }
  return { jobs: JSON.parse(readFileSync(join(dir, 'jobs.json'), 'utf8')), starts: readFileSync(starts, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)), calls: readFileSync(calls, 'utf8') };
};
const readyIssue = (n: number, author = 'me', association = 'OWNER') => ({ number: n, title: `Issue ${n}`, state: 'OPEN', labels: [{ name: 'cl:ready-for-agent' }, { name: 'cl:risk:high' }], repo: 'o/r', pullRequest: false, author, association, body: `Body of issue ${n}`, at: `2026-12-0${n}T00:00:00Z`, url: `https://github.com/o/r/issues/${n}` });

test('watcher: two picked ready issues start one flow run per issue, whose build step\'s brief holds its own issue alone', async () => {
  const { jobs, starts } = await readyPoll([readyIssue(1), readyIssue(2)]);
  assert.deepEqual(jobs.map((j: Job) => [j.job, j.issue, j.branch, j.flow!.step]).sort(), [['job-1', 1, 'feat/1-issue-1', 'build'], ['job-2', 2, 'feat/2-issue-2', 'build']]);
  const brief = (n: number) => starts.find((b) => b.branch === `feat/${n}-issue-${n}`).brief;
  assert.match(brief(1), /^Issue body, me, [^\n]*\/o\/r\/issues\/1\n\n> Body of issue 1$/m);
  assert.doesNotMatch(brief(1), /issue 2/i);
  assert.match(brief(2), /^> Body of issue 2$/m);
});

test('watcher: two ready workers start side by side, and a third ready one waits for a slot under maxWorkers', async () => {
  // Each start ends once it sees the other one under way, and fails where none comes.
  const under = join(root, 'under-way');
  mkdirSync(under);
  const paired = installSessionProvider(`import { readdirSync, writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
const args = process.argv.slice(2);
if (args[0] === 'capabilities') { console.log(JSON.stringify({ permissionMode: true, plugins: true, worktreesBesideClone: true, terminalCommand: false, needsYou: false, limit: true, link: true, account: false, worktree: true })); process.exit(0); }
if (args[0] !== 'start') { console.log(JSON.stringify({ job: args[1], status: 'running', result: null })); process.exit(0); }
const n = args[args.indexOf('--branch') + 1].split('/')[1].split('-')[0];
writeFileSync(${JSON.stringify(under)} + '/' + n, '');
for (const end = Date.now() + 20_000; readdirSync(${JSON.stringify(under)}).length < 2;) {
  if (Date.now() > end) { console.error('no other start is under way'); process.exit(1); }
  await sleep(20);
}
console.log(JSON.stringify({ job: 'job-' + n }));
`, { id: 'cycle-paired', provider: 'p' });
  const { jobs } = await readyPoll([readyIssue(1), readyIssue(2), readyIssue(3)], SPEC, [], paired);
  assert.deepEqual(jobs.map((j: Job) => [j.job, j.issue]).sort(), [['job-1', 1], ['job-2', 2]]);
  assert.deepEqual(readdirSync(under).sort(), ['1', '2']);
});

test('watcher: a repository whose host hangs holds up no other, and has its turn without a round once its reads came', async () => {
  ensureClone();
  rmSync(join(dir, 'runs'), { recursive: true, force: true });
  writeFileSync(join(dir, 'jobs.json'), '[]');
  const configFile = join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), config = readFileSync(configFile, 'utf8');
  const answers = join(root, 'host-answers'), gaveUp = join(root, 'host-gave-up'), home = process.env['HOME'];
  // The first repository in the order: each call that names it waits until answers exists, a poll that waits for one past 30 seconds.
  const hang = `case "$*" in *"-R o/hung"*|*repos/o/hung/*) i=0; while [ ! -e '${answers}' ]; do i=$((i+1)); [ $i -gt 300 ] && { touch '${gaveUp}'; exit 1; }; sleep 0.1; done ;; esac
case "$*" in "issue list -R o/hung"*) echo '[]'; exit 0 ;; esac`;
  const able = installSessionProvider(`const [cmd, id] = process.argv.slice(2);
console.log(JSON.stringify(cmd === 'capabilities' ? { permissionMode: true, plugins: true, worktreesBesideClone: true, terminalCommand: false, needsYou: false, limit: true, link: true, account: false, worktree: true } : { job: id, status: 'running', result: null }));
`, { id: 'cycle-able', provider: 'p' });
  const gh = answering([readyIssue(1)], SPEC, join(root, 'gh-calls.log'), hang);
  writeFileSync(configFile, JSON.stringify({ session: able, maxWorkers: 2, flow: { select: [{ when: {}, template: 'build-first' }], triggers: { implement: { enabled: true } } }, watch: { repos: { 'o/hung': { path: clone, workMode: 'build', priority: 'high' }, 'o/r': { path: clone, workMode: 'build' } } } }));
  process.env['HOME'] = join(root, 'no-home');
  const log = console.log;
  console.log = () => {};
  try {
    const mem = memory();
    let round: Awaited<ReturnType<typeof cycle>> | undefined;
    const came = new Promise<void>((arrived) => { void cycle(mem, arrived).then((r) => { round = r; writeFileSync(answers, ''); }); });
    await came;
    assert.deepEqual([existsSync(gaveUp), [...round!.late], listRuns().runs.map((r) => [r.repo, r.issue])], [false, ['o/hung'], [['o/r', 1]]]);
    assert.match(mem.seen.get('o/hung')!, /has not answered in time/);
    assert.equal((await round!.pass()).turned, true);
    assert.equal(mem.seen.get('o/hung'), undefined);
  } finally {
    console.log = log;
    writeFileSync(answers, '');
    writeFileSync(join(bin, 'gh'), gh);
    writeFileSync(configFile, config);
    process.env['HOME'] = home;
  }
});

test('watcher: an extension whose view hangs holds up no other extension\'s view', async () => {
  const { refreshViews } = await import('@cedarloom/extensions/views');
  const store = join(process.env['XDG_STATE_HOME']!, 'cedarloom', 'extensions'), file = join(store, 'extensions.json'), before = readFileSync(file, 'utf8');
  const answers = join(root, 'view-answers'), kept = (id: string) => join(process.env['XDG_STATE_HOME']!, 'cedarloom', 'extension-views', id, 'v.json');
  const records = JSON.parse(before);
  // hung-ext comes first and prints once answers exists.
  for (const [id, wait] of [['hung-ext', `while (!existsSync(${JSON.stringify(answers)})) await new Promise((r) => setTimeout(r, 20));`], ['prompt-ext', '']] as const) {
    const ext = join(store, id);
    mkdirSync(join(ext, 'bin'), { recursive: true });
    writeFileSync(join(ext, 'bin', 'run.mjs'), `#!${process.execPath}\nimport { existsSync } from 'node:fs';\n${wait}\nconsole.log('{}');\n`, { mode: 0o755 });
    const manifest = { id, version: '1.0.0', description: `Ext ${id}.`, commands: [{ name: 'c', description: 'Prints.', argv: ['bin/run.mjs'], output: { type: 'object' } }], views: [{ name: 'v', kind: 'stat', command: 'c', refresh: 10 }] };
    writeFileSync(join(ext, 'cedarloom-extension.json'), JSON.stringify(manifest, null, 2));
    const commit = initRepo(ext)('rev-parse', 'HEAD').toString('utf8').trim(), at = new Date().toISOString();
    records[id] = { source: pathToFileURL(ext).href, commit, approved: true, approvedCommit: commit, approvedAt: at, added: at, manifest };
  }
  writeFileSync(file, JSON.stringify(records));
  const lines: string[] = [];
  try {
    const refreshed = refreshViews(process.env, Date.now(), (line) => lines.push(line), Infinity);
    for (const end = Date.now() + 30_000; !existsSync(kept('prompt-ext')) && Date.now() < end;) await sleep(20);
    assert.deepEqual([existsSync(kept('prompt-ext')), existsSync(kept('hung-ext')), lines], [true, false, []]);
    writeFileSync(answers, '');
    await refreshed;
    assert.deepEqual([existsSync(kept('hung-ext')), lines], [true, []]);
  } finally {
    writeFileSync(answers, '');
    for (const id of ['hung-ext', 'prompt-ext']) rmSync(join(store, id), { recursive: true, force: true });
    writeFileSync(file, before);
  }
});

test('watcher: a ready issue whose body is by an author without write access starts no worker and goes to the owner without its text', async () => {
  const { jobs, starts, calls } = await readyPoll([readyIssue(3, 'stranger', 'NONE')]);
  assert.deepEqual([jobs, starts], [[], []]);
  assert.match(calls, /api -X DELETE repos\/o\/r\/issues\/3\/labels\/cl%3Aready/);
  assert.match(calls, /api -X POST repos\/o\/r\/issues\/3\/labels -f labels\[\]=cl:needs-human/);
  assert.match(calls, /issue comment 3 -R o\/r --body-file -/);
});

test('watcher: a ready issue whose body fails the ready check and is by an author without write access goes to the owner, not back to its author', async () => {
  const { jobs, starts, calls } = await readyPoll([readyIssue(3, 'stranger', 'NONE')], '');
  assert.deepEqual([jobs, starts], [[], []]);
  assert.match(calls, /api -X DELETE repos\/o\/r\/issues\/3\/labels\/cl%3Aready/);
  assert.match(calls, /api -X POST repos\/o\/r\/issues\/3\/labels -f labels\[\]=cl:needs-human/);
});

test('watcher: brief cap: a build worker\'s brief names its usage cap once 10 build workers ended', async () => {
  const tokens = [{ agent: 'claude', model: 'm', account: null, subagent: false, input_tokens: 1000, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }];
  const events = Array.from({ length: 10 }, (_, i) => ({ event: 'ended', at: '2026-12-01T10:00:00.000Z', repo: 'o/r', issue: 20 + i, pr: null, job: `b${i}`, kind: 'build', start: '2026-12-01T09:00:00.000Z', exitAt: null, outcome: 'failed', sessionProvider: 'plain', agent: 'claude', model: null, effort: null, tokens, sessions: ['s'], calls: null }));
  const { starts } = await readyPoll([readyIssue(1)], SPEC, events);
  assert.match(starts[0].brief, /\b4000\b/);
  assert.doesNotMatch((await readyPoll([readyIssue(1)])).starts[0].brief, /Usage cap/);
});

test('watcher: ended names version: a worker records the CedarLoom version that started it, and its ended event names it', async () => {
  const { version } = JSON.parse(readFileSync(new URL('../../../plugins/cedarloom/package.json', import.meta.url), 'utf8'));
  const [job] = (await readyPoll([readyIssue(1)])).jobs;
  assert.equal(job.version, version);
  writeFileSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), JSON.stringify({ session: provider, watch: { repos: {} } }));
  // A job a watcher of another version started keeps that version.
  const [event] = await poll([{ ...job, sessionProvider: provider, version: '0.36.0' }]);
  assert.deepEqual([event.event, event.version], ['ended', '0.36.0']);
});

test('worker loads extension plugins', async () => {
  const extStore = join(process.env['XDG_STATE_HOME']!, 'cedarloom', 'extensions');
  const makeExt = (id: string, approved: boolean) => {
    const extDir = join(extStore, id);
    mkdirSync(join(extDir, 'plugin'), { recursive: true });
    const manifest = { id, version: '1.0.0', description: `Ext ${id}.`, agentPlugins: [{ name: 'p', path: 'plugin' }] };
    writeFileSync(join(extDir, 'cedarloom-extension.json'), JSON.stringify(manifest, null, 2));
    writeFileSync(join(extDir, 'plugin', 'plugin.json'), JSON.stringify({ name: id }));
    const g = initRepo(extDir);
    const commit = g('rev-parse', 'HEAD').toString('utf8').trim();
    return {
      dir: realpathSync(join(extDir, 'plugin')),
      extDir,
      record: {
        source: pathToFileURL(extDir).href,
        commit,
        approved,
        ...(approved ? { approvedCommit: commit, approvedAt: new Date().toISOString() } : {}),
        added: new Date().toISOString(),
        manifest,
      },
    };
  };

  const savedRecords = readFileSync(join(extStore, 'extensions.json'), 'utf8');
  try {
    const approved = makeExt('approved-ext', true);
    const unapproved = makeExt('unapproved-ext', false);
    const records = JSON.parse(savedRecords);
    records['approved-ext'] = approved.record;
    records['unapproved-ext'] = unapproved.record;
    writeFileSync(join(extStore, 'extensions.json'), JSON.stringify(records));

    // The starts of the build step of a ready issue's flow run on a provider whose capabilities give pluginsCap.
    const runWithCap = async (pluginsCap: boolean, suffix: string) => {
      const startsFile = join(root, `ext-starts-${suffix}.jsonl`);
      writeFileSync(startsFile, '');
      const capProvider = installSessionProvider(`import { appendFileSync } from 'node:fs';
const args = process.argv.slice(2);
if (args[0] === 'capabilities') { console.log(JSON.stringify({ permissionMode: true, plugins: ${pluginsCap}, worktreesBesideClone: true, terminalCommand: false, needsYou: false, limit: true, link: true, account: false, worktree: true })); process.exit(0); }
if (args[0] === 'start') appendFileSync(${JSON.stringify(startsFile)}, JSON.stringify(args) + '\\n');
console.log(JSON.stringify(args[0] === 'start' ? { job: 'job-ext-' + ${JSON.stringify(suffix)} } : { job: args[1], status: 'running', result: null }));
`, { id: `ext-cap-${suffix}`, provider: 'p' });
      await readyPoll([readyIssue(7)], SPEC, [], capProvider);
      return readFileSync(startsFile, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
    };

    // 1. Provider with capabilities.plugins: true receives only the approved extension's plugin folder.
    const [withPlugins] = await runWithCap(true, 'yes');
    assert.ok(withPlugins, 'expected worker start');
    assert.deepEqual(JSON.parse(withPlugins[withPlugins.indexOf('--plugins') + 1]), [approved.dir]);

    // 2. Provider with capabilities.plugins: false receives no --plugins flag.
    const [withoutPlugins] = await runWithCap(false, 'no');
    assert.ok(withoutPlugins, 'expected worker start');
    assert.equal(withoutPlugins.includes('--plugins'), false);

    // 3. Tampered approved extension folder fails closed and starts no worker.
    writeFileSync(join(approved.extDir, 'plugin', 'injected.txt'), 'tampered\n');
    const tamperedStarts = await runWithCap(true, 'tampered');
    assert.deepEqual(tamperedStarts, []);

    // 4. Set-aside (waitedOut) PR continuation: clean approved extension continues with --plugins and sets handled: true;
    // tampered approved extension fails closed without calling continue/start or mutating capped.handled.
    rmSync(join(approved.extDir, 'plugin', 'injected.txt'));
    const bareOrigin = join(root, 'capped-origin.git');
    const seed = join(root, 'capped-seed');
    mkdirSync(seed, { recursive: true });
    const sg = initRepo(seed);
    sg('branch', '-M', 'main');
    sg('checkout', '-b', 'feat/9-capped');
    writeFileSync(join(seed, 'f.txt'), 'x\n');
    sg('add', 'f.txt');
    sg('commit', '-m', 'work');
    const headOid = sg('rev-parse', 'HEAD').toString('utf8').trim();
    const mainOid = sg('rev-parse', 'main').toString('utf8').trim();
    sg('clone', '--bare', seed, bareOrigin);
    const cappedClone = join(root, 'capped-clone');
    sg('clone', bareOrigin, cappedClone);
    sg('-C', cappedClone, 'remote', 'set-url', 'origin', 'https://github.com/o/r.git');
    const realGit = program('git');
    assert.ok(realGit, 'git must be on PATH');
    const gitShim = join(bin, 'git');
    writeFileSync(gitShim, `#!/bin/sh
for a in "$@"; do
  if [ "$a" = fetch ]; then exit 0; fi
done
exec '${realGit}' "$@"
`, { mode: 0o755 });
    const cappedCallsFile = join(root, 'capped-calls.jsonl');
    const cappedProvider = installSessionProvider(`import { appendFileSync } from 'node:fs';
const args = process.argv.slice(2);
if (args[0] === 'capabilities') { console.log(JSON.stringify({ permissionMode: true, plugins: true, worktreesBesideClone: true, terminalCommand: false, needsYou: false, limit: true, link: true, account: false })); process.exit(0); }
if (args[0] === 'start' || args[0] === 'continue') appendFileSync(${JSON.stringify(cappedCallsFile)}, JSON.stringify(args) + '\\n');
console.log(JSON.stringify(args[0] === 'continue' || args[0] === 'start' ? { job: 'cont-9' } : { job: args[1] ?? 'j', status: 'done', result: null }));
`, { id: 'ext-capped', provider: 'p' });
    writeFileSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), JSON.stringify({ session: cappedProvider, maxWorkers: 2, watch: { repos: { 'o/r': { path: cappedClone } } } }));
    const prObj = { number: 9, url: 'https://github.com/o/r/pull/9', title: 'capped', author: { login: 'me' }, headRefName: 'feat/9-capped', headRefOid: headOid, baseRefName: 'main', isDraft: false, isCrossRepository: false, labels: [{ name: 'cl:needs-human' }], mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', reviewDecision: '', statusCheckRollup: [{ name: 'checks', status: 'COMPLETED', conclusion: 'SUCCESS' }], updatedAt: '2026-12-09T00:05:00Z' };
    const headJson = `{"target":{"oid":"${mainOid}","statusCheckRollup":{"state":"SUCCESS"},"history":{"nodes":[]}}}`;
    const qComment = JSON.stringify({ author: 'me', association: 'OWNER', body: 'CedarLoom follow-up question:\n\nWhich port?\n\n<!-- cedarloom: agent -->', at: '2026-12-09T00:01:00Z' });
    const replyComment = JSON.stringify({ author: 'me', association: 'OWNER', body: 'Use port 8080.', at: '2026-12-09T00:05:00Z' });
    const commentsFile = join(root, 'capped-comments.jsonl');
    writeFileSync(commentsFile, `${qComment}\n${replyComment}\n`);
    const ghPrev2 = readFileSync(join(bin, 'gh'), 'utf8');
    writeFileSync(join(bin, 'gh'), `#!/bin/sh
cat > /dev/null
case "$*" in
  "api user --jq .login") echo me ;;
  "label list"*) echo '[]' ;;
  *"r0: repository"*) echo '{"data":{"r0":{"defaultBranchRef":${headJson}}}}' ;;
  *defaultBranchRef*) echo '{"data":{"repository":{"defaultBranchRef":{"name":"main",${headJson.slice(1, -1)}},"f0":null,"f1":null,"f2":null,"f3":null}}}' ;;
  "pr list -R o/r"*) printf '%s\\n' '${JSON.stringify([prObj])}' ;;
  "api repos/o/r/commits/${headOid} "*) echo 2026-12-08T00:00:00Z ;;
  "api -i repos/o/r/issues/9/events?"*) printf 'HTTP/2.0 200 OK\\n\\n1\\n{"event":"labeled","label":"cl:needs-human","actor":"me","at":"2026-12-09T00:02:00Z"}\\n' ;;
  "api -i repos/o/r/issues/9/comments?"*) printf 'HTTP/2.0 200 OK\\n\\n1\\n'; cat '${commentsFile}' ;;
  "api -i repos/o/r/pulls/9/"*) printf 'HTTP/2.0 200 OK\\n\\n1\\n' ;;
  *collaborators/me/permission*) echo '{"permission":"admin"}' ;;
  *) ;;
esac
`, { mode: 0o755 });
    const prevHome2 = process.env['HOME'];
    process.env['HOME'] = join(root, 'no-home');
    const makeCapped = () => ({ job: 'aside-9', sessionProvider: cappedProvider, repo: 'o/r', pr: 9, branch: 'feat/9-capped', head: headOid, followUp: true, waitedOut: true, started });
    try {
      // 4a. Clean approved extension: set-aside job continues with --plugins and marks capped.handled = true.
      writeFileSync(cappedCallsFile, '');
      const cleanLogs: string[] = [];
      const origLog = console.log;
      console.log = (l) => cleanLogs.push(String(l));
      try {
        writeFileSync(join(dir, 'jobs.json'), JSON.stringify([makeCapped()]));
        writeFileSync(join(dir, 'tasks.jsonl'), '');
        await cycle(memory());
      } finally { console.log = origLog; }
      const cleanCalls = readFileSync(cappedCallsFile, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
      assert.equal(cleanCalls.length, 1, `calls=${JSON.stringify(cleanCalls)}\nlogs=${cleanLogs.join('\n')}`);
      assert.equal(cleanCalls[0][0], 'continue');
      assert.equal(cleanCalls[0][1], 'aside-9');
      assert.deepEqual(JSON.parse(cleanCalls[0][cleanCalls[0].indexOf('--plugins') + 1]), [approved.dir]);
      const cleanJobs = JSON.parse(readFileSync(join(dir, 'jobs.json'), 'utf8'));
      assert.equal(cleanJobs.find((j: Job) => j.job === 'aside-9')?.handled, true);

      // 4b. Tampered approved extension: fails closed, calls neither continue nor start, and leaves capped.handled undefined.
      writeFileSync(join(approved.extDir, 'plugin', 'injected.txt'), 'tampered\n');
      writeFileSync(cappedCallsFile, '');
      await poll([makeCapped()], []);
      assert.deepEqual(readFileSync(cappedCallsFile, 'utf8').trim().split('\n').filter(Boolean), []);
      const tamperedJobs = JSON.parse(readFileSync(join(dir, 'jobs.json'), 'utf8'));
      assert.equal(tamperedJobs.find((j: Job) => j.job === 'aside-9')?.handled, undefined);
    } finally {
      rmSync(gitShim, { force: true });
      writeFileSync(join(bin, 'gh'), ghPrev2);
      process.env['HOME'] = prevHome2;
    }
  } finally {
    for (const id of ['approved-ext', 'unapproved-ext', 'ext-cap-yes', 'ext-cap-no', 'ext-cap-tampered', 'ext-capped']) {
      rmSync(join(extStore, id), { recursive: true, force: true });
    }
    writeFileSync(join(extStore, 'extensions.json'), savedRecords);
    writeFileSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), JSON.stringify({ session: provider, watch: { repos: {} } }));
  }
});
