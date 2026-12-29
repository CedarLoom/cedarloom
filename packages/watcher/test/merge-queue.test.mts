import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { noRules } from '@cedarloom/contracts/tracker';
import { installSessionProvider } from '../../shared/test/ext-provider.mts';
import type { Memory } from '../src/common.mts';
import type { Verdict } from '@cedarloom/config/verdict';

// One state folder per test file: the watcher reads XDG_STATE_HOME once, on import. A home that does not exist: the host check cannot
// read the machine and allows 2.
const root = mkdtempSync(join(tmpdir(), 'merge-queue-'));
const dir = join(root, 'state', 'cedarloom', 'watcher');
mkdirSync(dir, { recursive: true });
Object.assign(process.env, { XDG_STATE_HOME: join(root, 'state'), HOME: join(root, 'no-home'), XDG_DATA_HOME: join(root, 'data'), GIT_CONFIG_GLOBAL: join(root, '.gitconfig') });

// o/a's origin is the bare repository o/a.git under root, through an ssh command of the global git config that runs git's command there.
// main moved from OLD to MAIN, by b.txt, since feat/10-x (a.txt) and feat/12-x (c.txt) left it.
const origin = join(root, 'o', 'a.git');
const ssh = join(root, 'ssh');
writeFileSync(ssh, `#!/bin/sh\nfor last; do :; done\ncase "$last" in git-receive-pack*) [ ! -e '${root}/no-push' ] || exit 1 ;; esac\ncd '${root}' && eval "exec git \${last#git-}"\n`, { mode: 0o755 });
writeFileSync(join(root, '.gitconfig'), `[user]\n\tname = t\n\temail = t@example.com\n[core]\n\tsshCommand = ${ssh}\n[ssh]\n\tvariant = simple\n[commit]\n\tgpgsign = false\n`);
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const work = join(root, 'work');
mkdirSync(work);
git(work, 'init', '--quiet', '-b', 'main');
const commit = (file: string, text: string) => { writeFileSync(join(work, file), text); git(work, 'add', file); git(work, 'commit', '--quiet', '-m', file); };
commit('b.txt', '1\n');
for (const [branch, file] of [['feat/10-x', 'a.txt'], ['feat/12-x', 'c.txt']]) {
  git(work, 'switch', '--quiet', '-c', branch!, 'main');
  commit(file!, '1\n');
}
git(work, 'switch', '--quiet', 'main');
commit('b.txt', '2\n');
mkdirSync(origin, { recursive: true });
git(origin, 'init', '--quiet', '--bare');
git(work, 'push', '--quiet', origin, 'main', 'feat/10-x', 'feat/12-x');
const tip = (branch: string) => git(origin, 'rev-parse', `refs/heads/${branch}`);
const MAIN = tip('main'), OLD = git(work, 'rev-parse', 'main~1');
const HEADS = { 10: tip('feat/10-x'), 12: tip('feat/12-x') };
const clone = join(root, 'a');
mkdirSync(clone);
git(clone, 'init', '--quiet');
git(clone, 'remote', 'add', 'origin', 'git@github.com:o/a.git');

const bin = join(root, 'bin');
mkdirSync(bin);
const calls = join(root, 'gh.log');
process.env['PATH'] = `${bin}:${process.env['PATH']}`;
// The session provider records the brief of each start in starts.log, one JSON string per line; while the file no-start is there, a start fails.
const starts = join(root, 'starts.log'), noStart = join(root, 'no-start');
const session = installSessionProvider(`import { appendFileSync, existsSync, readFileSync } from 'node:fs';
const args = process.argv.slice(2);
if (args[0] === 'capabilities') { console.log(JSON.stringify({ permissionMode: true, plugins: true, worktreesBesideClone: true, terminalCommand: false, needsYou: false, limit: true, link: true, account: false })); process.exit(0); }
if (args[0] === 'start' && existsSync(${JSON.stringify(noStart)})) { console.error('no start'); process.exit(1); }
if (args[0] === 'start') appendFileSync(${JSON.stringify(starts)}, JSON.stringify(readFileSync(args[args.indexOf('--brief-file') + 1], 'utf8')) + '\\n');
console.log(JSON.stringify(args[0] === 'start' ? { job: 'job-10' } : args[0] === 'status' ? { job: args[1], status: 'running', result: null } : { job: args[1], stopped: true }));
`);
mkdirSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom'), { recursive: true });
// Reviews start at high, so a case below it needs no verdict.
writeFileSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), JSON.stringify({ maxWorkers: 2, session, flow: { gates: { review: 'high' }, triggers: { 'pull-requests': { flow: 'builtin/implement-review' } } }, watch: { repos: { 'o/a': { path: clone, autonomy: { level: 'high' } } } } }));

const { cycle } = await import('../src/poll/cycle.mts');
const { logAt } = await import('../src/common.mts');
const { appendEvent, recordArtifact, runDir } = await import('@cedarloom/flow/journal');
const { FLOW } = await import('@cedarloom/config/flow');
const { ruleHashOf } = await import('@cedarloom/config/verdict');

const file = (path: string, more = {}) => ({ path, previousPath: null, status: 'modified', additions: 1, patch: '@@ -1 +1 @@\n-1\n+2', ...more });
const GROUP = 'd'.repeat(40), mergeOf = (n: number) => (n === 10 ? 'e' : 'f').repeat(40);
const RISK = '## Merge risk\n\n- Alignment: low - as asked.\n- Impact: low - one file.\n- Verification: low - a test.\n- Door: two-way - a revert.\n- Error detection: low - the test.\n';
const json = (value: unknown) => JSON.stringify(value).replaceAll("'", `'\\''`);
// The merge group's run 51 as gh gives it, its job unit failed in its step test.
const run = (more = {}) => ({ id: 51, name: 'ci', path: 'ci.yml', workflowId: 1, event: 'merge_group', status: 'completed', conclusion: 'failure', attempt: 1, headSha: GROUP, headRepository: 'o/a', createdAt: '2026-12-09T00:00:00Z', updatedAt: '2026-12-09T00:00:00Z', url: 'u', ...more });
const FAILED = { id: 61, name: 'unit', conclusion: 'failure', startedAt: '2026-12-09T00:00:00Z', completedAt: '2026-12-09T00:02:00Z', steps: [{ name: 'test', conclusion: 'failure', startedAt: '2026-12-09T00:01:00Z', completedAt: '2026-12-09T00:02:00Z' }] };
const REMOVED = { reason: 'failed_checks', at: '2026-12-09T00:03:00Z', commit: GROUP };

// One poll of o/a with the pull requests numbers, each green at its branch's tip and seen so long ago. state: their merge state;
// mergeable; queue: what the queue read gives; testBase: the commit of main GitHub's test merges were made on; since: the files main
// changed from OLD to MAIN; own: those each pull request changes by its merge base with MAIN; rules: main's; headRun: when a run of #10's head
// started, null where the runs of heads cannot be read; group: the merge group's run and jobs; under: whether main holds the commit the
// group stands on; commits: how many the group's head has above that commit; review: their review decision; kept: the watcher's
// memory after an earlier poll; verdicts: those a review of #10's head recorded, oldest first, a needs-human one by a second reviewer, which make it high work; comments: #10's;
// asks: whether a review of #10 by a login that can write asks for changes; dequeues: whether the host takes a pull request out of the
// queue, null where it left just before; labels: the pull requests'; says: whether a comment can be posted.
// draft: when the pull requests, which are drafts, last became one, true where they opened as one; reviewer: who asks for changes; drafts:
// whether the host makes drafts, null where the connection is lost during the call; approves: the reviewer approved since, with this text where it is one; jobs: more jobs; history: the
// label events of #10; stack: the parts of the host's stack that holds #10, bottom first, each with whether it is open.
// Its log lines, its gh calls and the briefs of the workers it started.
type Scene = { state?: string; mergeable?: string; queue?: { required?: boolean; queued?: boolean; removed?: object | null }; testBase?: string; since?: object[]; own?: object[]; rules?: object; headRun?: string | null; group?: { run: object; jobs: object[] }; under?: string; commits?: number; review?: string; kept?: Memory; verdicts?: Verdict['verdict'][]; comments?: object[]; asks?: boolean; dequeues?: boolean | null; labels?: string[]; says?: boolean; draft?: string | true; reviewer?: string; drafts?: boolean | null; approves?: boolean | string; jobs?: object[]; history?: object[]; stack?: [number, boolean][] };
async function poll(numbers: number[], { state = 'CLEAN', mergeable = 'MERGEABLE', queue = {}, testBase = MAIN, since = [file('b.txt')], own = [file('a.txt')], rules = {}, headRun = '2026-12-08T00:00:00Z', group = { run: run(), jobs: [FAILED] }, under = 'ahead', commits = 1, review = '', kept, verdicts = [], comments = [], asks = false, dequeues = true, labels = [], says = true, draft, reviewer = 'w', drafts = true, approves = false, jobs = [], history = [], stack = [] }: Scene = {}) {
  const { required = false, queued = false, removed = null } = queue;
  const head = (n: number) => tip(`feat/${n}-x`);
  const prs = numbers.map((n: number) => ({ number: n, url: `https://github.com/o/a/pull/${n}`, title: 'x', author: { login: 'me' }, headRefName: `feat/${n}-x`, headRefOid: head(n), baseRefName: 'main', isDraft: draft !== undefined, isCrossRepository: false, labels: labels.map((name) => ({ name })), mergeable, mergeStateStatus: state, reviewDecision: review, statusCheckRollup: [{ name: 'checks', workflowName: 'ci', status: 'COMPLETED', conclusion: 'SUCCESS' }], createdAt: '2026-12-08T00:00:00Z', updatedAt: labels.includes('cl:session') ? new Date().toISOString() : '2026-12-09T00:00:00Z' }));
  const view = (n: number, merged: boolean) => json({ number: n, url: '', title: 'x', state: merged ? 'MERGED' : 'OPEN', author: { login: 'me' }, body: RISK, headRefName: `feat/${n}-x`, headRefOid: head(n), baseRefName: 'main', isDraft: draft !== undefined, isCrossRepository: false, labels: [], mergeStateStatus: state, autoMergeRequest: null, createdAt: '2026-12-08T00:00:00Z', closedAt: null, mergedAt: null, mergeCommit: null });
  const text = (body: string) => `printf '%s\\n' '${body}'`;
  writeFileSync(join(bin, 'gh'), `#!/bin/sh
cat > /dev/null
echo "$*" >> '${calls}'
case "$*" in
  "api user --jq .login") echo me ;;
  ${dequeues === null ? `*isMergeQueueEnabled*) if grep -q dequeuePullRequest '${calls}'; then printf '%s\\n' true false null; else printf '%s\\n' true true null; fi ;;` : ''}
  *isMergeQueueEnabled*) printf '%s\\n' ${required} ${queued} '${json(removed)}' ;;
  *dequeuePullRequest*) ${dequeues ? "echo '{}'" : "echo 'HTTP 502' >&2; exit 1"} ;;
  *enqueuePullRequest*) for a; do case "$a" in head=*) echo "\${a#head=}" ;; esac; done ;;
  *"r0: repository"*) ${text(json({ data: { r0: { defaultBranchRef: { target: { oid: MAIN, statusCheckRollup: { state: 'SUCCESS' } } } } } }))} ;;
  *defaultBranchRef*) ${text(json({ data: { repository: { defaultBranchRef: { name: 'main', target: { oid: MAIN, statusCheckRollup: { state: 'SUCCESS' } } }, f0: null, f1: null, f2: null, f3: null } } }))} ;;
  "pr list -R o/a --state open"*) ${text(json(prs))} ;;
  "pr list"*|"issue list"*|"label list"*) echo '[]' ;;
${numbers.map((n: number) => `  "pr view ${n} -R o/a --json closingIssuesReferences "*) echo '[]' ;;
  "pr view ${n} -R o/a --json number,"*) ${drafts === null ? `if grep -q '^pr ready' '${calls}'; then echo 'HTTP 502' >&2; exit 1; fi; ` : ''}if grep -q '^pr merge ${n} -R o/a --squash' '${calls}'; then ${text(view(n, true))}; else ${text(view(n, false))}; fi ;;
  "api repos/o/a/pulls/${n} --jq .stack.position // 0") echo ${stack.findIndex(([part]) => part === n) + 1} ;;
  "api repos/o/a/pulls/${n}/merge-async "*) echo '{"status":"enqueued","details":{"message":"queued"}}' ;;
  "api repos/o/a/stacks?pull_request=${n} "*) ${text(json([{ open: true, pull_requests: stack.map(([part, open]) => ({ number: part, state: open ? 'open' : 'closed' })) }]))} ;;
  "api repos/o/a/pulls/${n} --jq"*) printf '%s\\n' ${head(n)} ${mergeOf(n)} ;;
  "api repos/o/a/commits/${mergeOf(n)} --jq .parents"*) printf '%s\\n' ${testBase} ${head(n)} ;;
  "api repos/o/a/compare/"*"...${mergeOf(n)} --jq .files"*) ${text(json([file('a.txt')]))} ;;
  "api repos/o/a/compare/${MAIN}...${head(n)} --jq .files"*) ${text(json(own))} ;;`).join('\n')}
  *"-f name=a -f oid="*) echo '{"name":"checks","status":"COMPLETED","conclusion":"SUCCESS","checkSuite":null}' ;;
  "api repos/o/a/git/ref/heads/main --jq .object.sha") echo ${MAIN} ;;
  "api repos/o/a/commits/${GROUP} --jq .parents"*) echo ${(commits === 1 ? 'c' : 'b').repeat(40)} ;;
  "api repos/o/a/commits/${'b'.repeat(40)} --jq .parents"*) echo ${'c'.repeat(40)} ;;
  "api repos/o/a/compare/${'b'.repeat(40)}...main?per_page=1 --jq .status") echo diverged ;;
  "api repos/o/a/compare/${'c'.repeat(40)}...main?per_page=1 --jq .status") echo ${under} ;;
  "api repos/o/a/compare/"*"?per_page=1 --jq .status") echo ahead ;;
  "api repos/o/a/compare/${OLD}...${MAIN} --jq .files"*) ${text(json(since))} ;;
  "api repos/o/a/git/trees/"*) echo '{"truncated":false,"links":[],"blobs":[]}' ;;
  "api --paginate repos/o/a/actions/runs?head_sha=${GROUP}&"*) ${text(json(group.run))} ;;
  "api --paginate repos/o/a/actions/runs?head_sha="*) ${headRun === null ? "echo 'HTTP 403' >&2; exit 1" : text(json(run({ id: 41, event: 'pull_request', conclusion: 'success', createdAt: headRun })))} ;;
  "api --paginate repos/o/a/actions/runs/51/jobs?"*) ${group.jobs.map((j) => text(json(j))).join('; ')} ;;
  "api --allow-escape-sequences repos/o/a/actions/jobs/61/logs") echo '2026-12-09T00:01:30Z 1 test failed: merged together' ;;
  "api repos/o/a/collaborators/w/permission") echo '{"permission":"write"}' ;;
  "api -i repos/o/a/pulls/10/reviews?"*) printf 'HTTP/2.0 200 OK\\n\\n1\\n'; ${asks ? text(json({ url: 'https://github.com/o/a/pull/10#pullrequestreview-1', author: reviewer, association: reviewer === 'w' ? 'MEMBER' : 'NONE', body: 'Rename a.txt.', at: '2026-12-09T00:01:00Z', state: 'CHANGES_REQUESTED' })) : ':'}${approves ? `; ${text(json({ url: 'https://github.com/o/a/pull/10#pullrequestreview-2', author: reviewer, association: 'MEMBER', body: typeof approves === 'string' ? approves : '', at: '2026-12-09T00:05:00Z', state: 'APPROVED' }))}` : ''} ;;
  "api -i repos/o/a/issues/10/comments?"*) printf 'HTTP/2.0 200 OK\\n\\n1\\n'; ${text(comments.map((c) => json(c)).join("' '"))} ;;
  "api -i repos/o/a/"*"/comments?"*) printf 'HTTP/2.0 200 OK\\n\\n0\\n' ;;
  "pr ready "*) ${drafts ? '' : drafts === null ? "echo 'HTTP 502' >&2; exit 1" : "echo 'Draft pull requests are not supported in this repository.' >&2; exit 1"} ;;
  "api -i repos/o/a/issues/10/events?"*convert_to_draft*) printf 'HTTP/2.0 200 OK\\n\\n1\\n'; ${typeof draft === 'string' ? text(json({ at: draft })) : ''} ;;
  "api -i repos/o/a/issues/10/events?"*) printf 'HTTP/2.0 200 OK\\n\\n1\\n'; ${history.map((e) => text(json(e))).join('; ')} ;;
  "pr comment "*) ${says ? '' : "echo 'HTTP 502' >&2; exit 1; "}echo 'https://github.com/o/a/pull/10#issuecomment-1' ;;
  "api repos/o/a/commits/"*) echo 2026-12-08T00:00:00Z ;;
  *) ;;
esac
`, { mode: 0o755 });
  writeFileSync(join(dir, 'branch-rules.json'), JSON.stringify({ [JSON.stringify(['https://github.com/o/a.git', 'me', 'main'])]: { at: new Date().toISOString(), rules: { ...noRules(), ...rules } } }));
  // Each pull request's ended build job, medium work that no review gate holds.
  writeFileSync(join(dir, 'jobs.json'), JSON.stringify([...numbers.map((n: number) => ({ job: `built-${n}`, sessionProvider: session, repo: 'o/a', branch: `feat/${n}-x`, flow: { run: 'flow-b', step: 'build', occurrence: 1, kind: 'build' }, started: '2026-12-08T10:00:00Z', handled: true, outcome: true, role: { build: { candidates: [] }, risk: verdicts.length ? 'high' : 'medium' } })), ...jobs]));
  rmSync(runDir('built-10'), { recursive: true, force: true });
  if (verdicts.length) appendEvent('built-10', { event: 'run.started', repo: 'o/a', template: 'builtin/implement-review', risk: 'high', pr: 10, branch: 'feat/10-x' });
  for (const verdict of verdicts) appendEvent('built-10', { event: 'verdict.recorded', step: 'build', reviewer: verdict === 'needs-human' ? 'sonnet' : 'opus', verdict, ...(verdict === 'needs-human' ? { reason: 'no rule covers it' } : {}), treeSha: git(work, 'rev-parse', `${HEADS[10]}^{tree}`), baseSha: OLD, headSha: HEADS[10], ruleHash: ruleHashOf('high', FLOW.gates.high) });
  writeFileSync(calls, '');
  writeFileSync(starts, '');
  // A fresh memory, as after a restart of the watcher, but for the heads it saw green.
  const memory: Memory = kept ?? { scoped: new Map(), seen: new Map(), green: new Map(numbers.map((n: number) => [`o/a#${n}`, { head: head(n), since: 0 }])), labelled: new Set(), alerted: new Map(), issuesRead: new Map(), discovered: new Map(), unanswered: new Map(), sessionSeen: new Map(), readyLabelled: new Set(), labelers: new Map(), retried: new Map(), red: new Map(), empty: new Set(), reviewsAsked: new Map(), prFiles: new Map(), readyWaits: new Map(), refused: new Map(), machine: { incident: null } };
  const lines: string[] = [];
  const log = console.log;
  console.log = (line: unknown) => lines.push(String(line).replace(/^\S+ \w+ /, ''));
  logAt('info');
  try { await cycle(memory); } finally { console.log = log; }
  return { memory, lines, gh: readFileSync(calls, 'utf8').split('\n'), briefs: readFileSync(starts, 'utf8').split('\n').filter(Boolean).map((l): string => JSON.parse(l)) };
}
const merges = (gh: string[]) => gh.filter((c: string) => c.startsWith('pr merge') || c.includes('enqueuePullRequest') || c.includes('/merge-async'));
// A flow run on feat/12-x whose pull request #12 is stacked on #10, ended as failed or open.
const upperRun = (ended: boolean) => {
  const runId = 'flow-upper-12', start = join(root, 'start.json');
  appendEvent(runId, { event: 'run.started', repo: 'o/a', template: 'builtin/implement', risk: 'medium', issue: null, pr: null, branch: 'feat/12-x', taskKeys: [] });
  writeFileSync(start, json({ clone, base: MAIN, stack: 10 }));
  recordArtifact(runId, { sourcePath: start, name: 'start.json', kind: 'run-start' });
  appendEvent(runId, { event: 'pr.pushed', pr: 12, headSha: HEADS[12] });
  if (ended) appendEvent(runId, { event: 'run.ended', outcome: 'failed' });
  return () => { rmSync(runDir(runId), { recursive: true, force: true }); };
};

test('merge queue stack: the lowest part goes into the queue by the asynchronous merge, though the run of the part on it failed, or no run made the stack', async () => {
  for (const made of [() => upperRun(true), () => () => {}]) {
    const remove = made();
    try {
      const { lines, gh } = await poll([10], { queue: { required: true }, stack: [[10, true], [12, true]] });
      assert.ok(lines.includes(`o/a#10: queued ${HEADS[10]}`), lines.join('\n'));
      assert.deepEqual(merges(gh), [`api repos/o/a/pulls/10/merge-async -H X-GitHub-Api-Version: 2026-03-10 -X PUT -f sha=${HEADS[10]} -f merge_action=merge_queue`]);
      assert.deepEqual(gh.filter((c) => c.includes('/labels -f')), []);
    } finally { remove(); }
  }
});

test('merge queue stack: a part goes in once the part below it merged, never with an open one, which would land unjudged', async () => {
  const held = await poll([10], { queue: { required: true }, stack: [[12, true], [10, true]] });
  assert.ok(held.lines.includes('o/a#10: not merged: the part below it, #12, has not merged'), held.lines.join('\n'));
  assert.deepEqual([merges(held.gh), held.gh.filter((c) => c.includes('/labels -f'))], [[], []]);
  const { lines } = await poll([10], { queue: { required: true }, stack: [[12, false], [10, true]] });
  assert.ok(lines.includes(`o/a#10: queued ${HEADS[10]}`), lines.join('\n'));
});

test('merge queue stack: a pull request the host lists in no stack merges as any other, though an open run is stacked on it', async () => {
  const remove = upperRun(false);
  try {
    const queued = await poll([10], { queue: { required: true } }), merged = await poll([10]);
    assert.ok(queued.lines.includes(`o/a#10: queued ${HEADS[10]}`), queued.lines.join('\n'));
    assert.ok(merged.lines.includes(`o/a#10: merged ${HEADS[10]}`), merged.lines.join('\n'));
    assert.ok(![...queued.gh, ...merged.gh].some((c) => c.includes('/merge-async')));
  } finally { remove(); }
});

test('merge queue: a head behind the base is enqueued as it is, also where the rules ask for an up-to-date branch, and no branch gets a push', async () => {
  for (const state of ['CLEAN', 'BEHIND']) {
    const { lines } = await poll([10], { state, queue: { required: true }, testBase: OLD, rules: { upToDate: true } });
    assert.ok(lines.includes(`o/a#10: queued ${HEADS[10]}`), lines.join('\n'));
    assert.equal(tip('feat/10-x'), HEADS[10]);
  }
});

test('merge queue: a queued pull request gets no push, though it conflicts with the base and the merge would apply cleanly', async () => {
  const { lines, briefs } = await poll([10], { mergeable: 'CONFLICTING', state: 'DIRTY', queue: { required: true, queued: true } });
  assert.ok(lines.includes('o/a#10: wait: in the merge queue of main, which takes no push'), lines.join('\n'));
  assert.equal(tip('feat/10-x'), HEADS[10]);
  assert.deepEqual(briefs, []);
});

test('merge queue removal: the pull request\'s own failure in its merge group starts the red-check follow-up with that run\'s log, and enqueues it no more', async () => {
  const { lines, gh, briefs } = await poll([10], { queue: { required: true, removed: REMOVED } });
  assert.ok(lines.includes('o/a#10: follow-up 1 started: merge queue CI red: unit'), lines.join('\n'));
  assert.equal(briefs.length, 1);
  assert.ok(briefs[0]!.includes('ci / unit / test:\n\n> 1 test failed: merged together'), briefs[0]);
  assert.ok(briefs[0]!.includes('These ran in the merge queue, on the branch merged into `main`: reproduce them there.'), briefs[0]);
  assert.deepEqual(merges(gh), []);
});

test('merge queue removal: a cancelled run, a job that lost its runner or a group on a pull request that did not land is no red check: the owner gets it, and it is not queued again', async () => {
  const lost = { ...FAILED, conclusion: 'cancelled', steps: [] };
  const gate = { ...FAILED, id: 62, name: 'check', startedAt: '2026-12-09T00:05:00Z' };
  for (const [why, more] of Object.entries({
    cancelled: { group: { run: run({ conclusion: 'cancelled' }), jobs: [lost, gate] } },
    'lost runner': { group: { run: run(), jobs: [lost, gate] } },
    'other pull request': { under: 'diverged' },
  })) {
    const { lines, gh, briefs } = await poll([10], { queue: { required: true, removed: REMOVED }, ...more });
    assert.ok(lines.includes(`o/a#10: not queued again, labelled cl:needs-human: ${HEADS[10].slice(0, 7)} left the merge queue of main unmerged: \`failed_checks\``), `${why}: ${lines.join('\n')}`);
    assert.deepEqual([briefs, merges(gh)], [[], []], why);
  }
});

test('merge queue removal: a run of the merge group that goes on holds the pull request, with no label, until its failed jobs show', async () => {
  const { lines, gh, briefs } = await poll([10], { queue: { required: true, removed: REMOVED }, group: { run: run({ status: 'in_progress', conclusion: null }), jobs: [FAILED] } });
  assert.ok(lines.includes('o/a#10: wait: it left the merge queue of main, and the checks of its merge group run on'), lines.join('\n'));
  assert.deepEqual([briefs, merges(gh), gh.filter((c) => c.includes('issues/10/labels -f'))], [[], [], []]);
});

test('merge queue removal: a rebase queue\'s group stands below each commit of the pull request but its merges, so its own failure starts the follow-up', async () => {
  const queue = { kind: 'queue', method: 'rebase', groupSize: null, timeoutMinutes: null };
  const own = git(work, 'commit-tree', '-p', HEADS[10], '-m', 'more', `${HEADS[10]}^{tree}`);
  const head = git(work, 'commit-tree', '-p', own, '-p', MAIN, '-m', 'Merge main', `${own}^{tree}`);
  git(work, 'push', '--quiet', origin, `${head}:refs/heads/feat/10-x`);
  try {
    const { lines } = await poll([10], { queue: { required: true, removed: REMOVED }, rules: { queue }, commits: 2 });
    assert.ok(lines.includes('o/a#10: follow-up 1 started: merge queue CI red: unit'), lines.join('\n'));
    // One commit of its own: the group stood on another pull request's commit, which did not land.
    const one = git(work, 'commit-tree', '-p', HEADS[10], '-p', MAIN, '-m', 'Merge main', `${HEADS[10]}^{tree}`);
    git(work, 'push', '--quiet', '--force', origin, `${one}:refs/heads/feat/10-x`);
    const other = await poll([10], { queue: { required: true, removed: REMOVED }, rules: { queue }, commits: 2 });
    assert.ok(other.lines.some((l) => l.startsWith('o/a#10: not queued again, labelled cl:needs-human: ')), other.lines.join('\n'));
  } finally { git(origin, 'update-ref', 'refs/heads/feat/10-x', HEADS[10]); }
});

test('merge queue removal: runs that cannot be read hold no conflict follow-up', async () => {
  const { lines } = await poll([10], { mergeable: 'CONFLICTING', state: 'DIRTY', queue: { required: true, removed: REMOVED }, headRun: null });
  const pushed = tip('feat/10-x');
  git(origin, 'update-ref', 'refs/heads/feat/10-x', HEADS[10]);
  assert.ok(lines.includes(`o/a#10: conflict follow-up: merged main in code and pushed ${pushed}, no worker`), lines.join('\n'));
});

test('merge queue removal: a head the watcher enqueued on an earlier poll is not queued again, though no run of it shows that the removal was of it', async () => {
  const { memory } = await poll([10], { queue: { required: true } });
  const { lines, gh } = await poll([10], { queue: { required: true, removed: { ...REMOVED, commit: null } }, headRun: '2026-12-09T00:10:00Z', kept: memory });
  assert.ok(lines.some((l) => l.startsWith('o/a#10: not queued again, labelled cl:needs-human: ')), lines.join('\n'));
  assert.deepEqual(merges(gh), []);
});

test('merge queue removal: a head pushed since the removal is queued', async () => {
  const { lines } = await poll([10], { queue: { required: true, removed: REMOVED }, headRun: '2026-12-09T00:10:00Z' });
  assert.ok(lines.includes(`o/a#10: queued ${HEADS[10]}`), lines.join('\n'));
});

test('stale test merge: a head behind a base that asks for no up-to-date branch merges as it is, by the files of a test merge on an earlier commit of the base', async () => {
  const { lines } = await poll([10], { testBase: OLD });
  assert.ok(lines.includes(`o/a#10: merged ${HEADS[10]}`), lines.join('\n'));
  assert.equal(tip('feat/10-x'), HEADS[10]);
});

test('stale test merge: a base that since changed or renamed a file of the pull request gets merged into its branch, and with a queue holds the enqueue', async () => {
  for (const more of [
    { since: [file('a.txt')] },
    { since: [file('.github/workflows/a.yml', { status: 'renamed', previousPath: 'a.txt' })] },
    { since: [file('d.txt')], own: [file('a.txt'), file('d.txt')] },
    { since: Array.from({ length: 300 }, (_, i) => file(`f${i}`)) },
  ]) {
    const held = await poll([10], { testBase: OLD, queue: { required: true }, ...more });
    assert.ok(held.lines.some((l) => l.startsWith('o/a#10: not merged: the base ') && !l.includes('labelled')), held.lines.join('\n'));
    assert.equal(tip('feat/10-x'), HEADS[10]);
    const { lines, gh } = await poll([10], { testBase: OLD, ...more });
    const pushed = tip('feat/10-x');
    git(origin, 'update-ref', 'refs/heads/feat/10-x', HEADS[10]);
    assert.ok(lines.includes(`o/a#10: wait: main moved to ${MAIN.slice(0, 7)}, merged it in as ${pushed.slice(0, 7)}, merges once that head is green`), lines.join('\n'));
    assert.deepEqual([merges(held.gh), merges(gh)], [[], []]);
  }
});

// The polls of o/a with a queue whose test merges all stay on OLD, though main changed a file of each pull request; the memory of the one before
// says each head was held for minutes.
const heldPoll = async (numbers: number[], kept?: Memory, minutes = 0) => {
  for (const held of kept?.stale?.values() ?? []) held.since = Date.now() - minutes * 60_000;
  return poll(numbers, { testBase: OLD, queue: { required: true }, since: [file('a.txt')], ...(kept ? { kept } : {}) });
};
const LABELLED = ', labelled cl:needs-human: merge main into it, or merge it yourself';

test('stale test merge: with a queue the base gets merged into a head held for 10 minutes, one branch per poll, and that head is enqueued once green', async () => {
  try {
    const { memory } = await heldPoll([10, 12]);
    const early = await heldPoll([10, 12], memory, 9);
    assert.equal(early.lines.some((l) => l.includes('merged it in')), false, early.lines.join('\n'));
    assert.deepEqual([tip('feat/10-x'), tip('feat/12-x')], [HEADS[10], HEADS[12]]);
    // Held for over an hour: a head that waits for its turn is not the owner's.
    const { lines, gh } = await heldPoll([10, 12], memory, 61);
    const pushed = tip('feat/10-x');
    assert.deepEqual(git(origin, 'rev-list', '--parents', '-n', '1', pushed).split(' ').slice(1), [HEADS[10], MAIN]);
    assert.ok(lines.includes(`o/a#10: wait: main moved to ${MAIN.slice(0, 7)}, merged it in as ${pushed.slice(0, 7)}, merges once that head is green`), lines.join('\n'));
    assert.equal(tip('feat/12-x'), HEADS[12]);
    assert.ok(lines.includes(`o/a#12: wait: main moved to ${MAIN.slice(0, 7)}, it gets merged in on a later poll, one branch per poll`), lines.join('\n'));
    assert.deepEqual([merges(gh), gh.filter((c) => c.includes('/labels -f'))], [[], []]);
    const green = await poll([10], { queue: { required: true } });
    assert.ok(green.lines.includes(`o/a#10: queued ${pushed}`), green.lines.join('\n'));
  } finally { for (const [n, oid] of Object.entries(HEADS)) git(origin, 'update-ref', `refs/heads/feat/${n}-x`, oid); }
});

test('stale test merge: with a queue a head that takes no push, or conflicts with the base, goes to the owner after an hour', async () => {
  const noPush = join(root, 'no-push');
  writeFileSync(noPush, '');
  try {
    const { memory } = await heldPoll([10]);
    const tried = await heldPoll([10], memory, 11);
    assert.ok(tried.lines.some((l) => l.startsWith('o/a#10 merge: main not merged in code: ')), tried.lines.join('\n'));
    assert.equal(tried.lines.some((l) => /labelled|step failed/.test(l)), false, tried.lines.join('\n'));
    const long = await heldPoll([10], memory, 61);
    assert.ok(long.lines.some((l) => l.startsWith('o/a#10: not merged: the base ') && l.endsWith(LABELLED)), long.lines.join('\n'));
    assert.equal(tip('feat/10-x'), HEADS[10]);
  } finally { rmSync(noPush); }
  // A head that changes b.txt otherwise than main did.
  git(work, 'switch', '--quiet', '--detach', OLD);
  commit('b.txt', '3\n');
  git(work, 'push', '--quiet', '--force', origin, 'HEAD:refs/heads/feat/10-x');
  git(work, 'switch', '--quiet', 'main');
  try {
    const { memory } = await heldPoll([10]);
    const tried = await heldPoll([10], memory, 11);
    assert.ok(tried.lines.some((l) => l.startsWith('o/a#10: wait: main moved to ') && l.includes('merging it in conflicts in b.txt')), tried.lines.join('\n'));
    const long = await heldPoll([10], memory, 61);
    assert.ok(long.lines.some((l) => l.endsWith(LABELLED)), long.lines.join('\n'));
  } finally { git(origin, 'update-ref', 'refs/heads/feat/10-x', HEADS[10]); }
});

test('up-to-date branch: a base that asks for one gets merged into one branch behind it per poll, by its rules or the host\'s merge state', async () => {
  const reset = () => { for (const [n, oid] of Object.entries(HEADS)) git(origin, 'update-ref', `refs/heads/feat/${n}-x`, oid); };
  for (const more of [{ rules: { upToDate: true } }, { state: 'BEHIND' }]) {
    try {
      const { lines, gh } = await poll([10, 12], more);
      const pushed = tip('feat/10-x');
      assert.deepEqual(git(origin, 'rev-list', '--parents', '-n', '1', pushed).split(' ').slice(1), [HEADS[10], MAIN]);
      assert.ok(lines.includes(`o/a#10: wait: main moved to ${MAIN.slice(0, 7)}, merged it in as ${pushed.slice(0, 7)}, merges once that head is green`), lines.join('\n'));
      assert.equal(tip('feat/12-x'), HEADS[12]);
      assert.ok(lines.includes(`o/a#12: wait: main moved to ${MAIN.slice(0, 7)}, it gets merged in on a later poll, one branch per poll`), lines.join('\n'));
      assert.deepEqual(merges(gh), []);
    } finally { reset(); }
  }
});

test('up-to-date branch: a pull request behind its base that lacks a review gets no push', async () => {
  const { lines } = await poll([10], { state: 'BEHIND', review: 'REVIEW_REQUIRED' });
  assert.ok(lines.includes('o/a#10: wait: merge state BEHIND: a required review is missing'), lines.join('\n'));
  assert.equal(tip('feat/10-x'), HEADS[10]);
});

const comment = (body: string, at: string) => ({ url: 'https://github.com/o/a/pull/10#issuecomment-1', author: 'me', body: `${body}\n\n<!-- cedarloom: agent -->`, at });
const FOUND = comment(`CedarLoom review findings at ${HEADS[10]}:\n\n- r-1 Blocking a.txt: wrong`, '2026-12-09T00:01:00Z');
const QUEUED = { required: true, queued: true };
const DRAFTS = join(dir, 'drafts.json'), DRAFT = 'pr ready 10 -R o/a --undo', READY = 'pr ready 10 -R o/a';
const OUT = `o/a#10: taken out of the merge queue of main: a review has Blocking or Important findings at ${HEADS[10]}`;

test('merge queue finding: a queued pull request leaves the queue before its fix starts, and is queued again at that head only once its review passes', async () => {
  const out = await poll([10], { state: 'UNKNOWN', queue: QUEUED, verdicts: ['fail'], comments: [FOUND] });
  assert.ok(out.lines.includes(OUT), out.lines.join('\n'));
  assert.equal(out.gh.filter((c) => c.includes('dequeuePullRequest')).length, 1);
  assert.deepEqual(out.briefs, []);
  const left = { queue: { required: true, removed: { reason: 'manual', at: '2026-12-09T00:03:00Z', commit: null } }, comments: [FOUND, comment(`CedarLoom took this pull request out of the merge queue at ${HEADS[10]}: a finding.`, '2026-12-09T00:03:01Z')] };
  const fix = await poll([10], { ...left, verdicts: ['fail'] });
  assert.ok(fix.lines.includes(`o/a#10: follow-up 1 started: review findings at ${HEADS[10]}`), fix.lines.join('\n'));
  assert.deepEqual(merges(fix.gh), []);
  const passed = await poll([10], { ...left, verdicts: ['fail', 'pass'] });
  assert.ok(passed.lines.includes(`o/a#10: queued ${HEADS[10]}`), passed.lines.join('\n'));
});

test('merge queue finding: a failed review takes a queued pull request out also where another reviewer asks for the owner', async () => {
  const { lines } = await poll([10], { state: 'UNKNOWN', queue: QUEUED, verdicts: ['fail', 'needs-human'], comments: [FOUND] });
  assert.ok(lines.includes(OUT), lines.join('\n'));
});

test('merge queue finding: a trusted text that asks for changes takes a queued pull request out of the queue, whatever holds its follow-up', async () => {
  const ran = [1, 2].map((n) => comment(`CedarLoom follow-up ${n} of 2: 1 trusted review text(s) asking for changes`, `2026-12-08T0${n}:00:00Z`));
  for (const more of [{}, { comments: ran }, { labels: ['cl:session'] }, { labels: ['cl:needs-human'], comments: ran }]) {
    rmSync(DRAFTS, { force: true });
    const { lines, briefs, gh } = await poll([10], { queue: QUEUED, asks: true, ...more });
    assert.ok(lines.includes('o/a#10: taken out of the merge queue of main: a trusted text asks for changes; made a draft: a trusted text asks for changes'), lines.join('\n'));
    assert.ok(gh.findIndex((c) => c.includes('dequeuePullRequest')) < gh.indexOf(DRAFT), gh.join('\n'));
    assert.deepEqual(briefs, []);
  }
});

test('merge queue finding: a person\'s plain comment leaves a queued pull request in the queue', async () => {
  const said = { url: 'https://github.com/o/a/pull/10#issuecomment-2', author: 'w', association: 'MEMBER', body: 'Looks good, I queued it.', at: '2026-12-09T00:01:00Z' };
  const { lines, gh } = await poll([10], { queue: QUEUED, comments: [said] });
  assert.ok(lines.includes('o/a#10: wait: in the merge queue of main, which takes no push'), lines.join('\n'));
  assert.deepEqual(gh.filter((c) => c.includes('dequeuePullRequest')), []);
});

test('merge queue finding: a removal the host refuses is said on the pull request, goes to the owner and starts no follow-up', async () => {
  for (const labels of [[], ['cl:needs-human']]) {
    writeFileSync(join(dir, 'owner.json'), JSON.stringify({ 'o/a#10': { reason: 'another reason', cap: null } }));
    const { lines, gh, briefs } = await poll([10], { state: 'UNKNOWN', queue: QUEUED, verdicts: ['fail'], comments: [FOUND], dequeues: false, labels });
    const line = lines.find((l) => l.startsWith(`o/a#10: not taken out of the merge queue of main, though a review has Blocking or Important findings at ${HEADS[10]}: `));
    assert.ok(line, lines.join('\n'));
    assert.equal(gh.filter((c) => c.startsWith('pr comment 10 ')).length, 1);
    assert.equal(gh.filter((c) => c.includes('issues/10/labels -f labels[]=cl:needs-human')).length, 1);
    // The attention list gives this reason, also where the label was on for another.
    assert.equal(`o/a#10: ${JSON.parse(readFileSync(join(dir, 'owner.json'), 'utf8'))['o/a#10'].reason}`, line);
    assert.deepEqual(briefs, []);
  }
});

test('merge queue finding: a pull request that left the queue just before its removal gets no comment and no label', async () => {
  const { lines, gh } = await poll([10], { state: 'UNKNOWN', queue: QUEUED, verdicts: ['fail'], comments: [FOUND], dequeues: null });
  assert.ok(lines.includes('o/a#10: wait: it left the merge queue of main before the watcher took it out'), lines.join('\n'));
  assert.deepEqual(gh.filter((c) => c.startsWith('pr comment') || c.includes('issues/10/labels -f')), []);
});

test('merge queue finding: a removal whose comment could not be posted still counts as the watcher\'s, so the passed head is queued again', async () => {
  const { memory } = await poll([10], { state: 'UNKNOWN', queue: QUEUED, verdicts: ['fail'], comments: [FOUND], says: false });
  const { lines } = await poll([10], { queue: { required: true, removed: { reason: 'manual', at: new Date().toISOString(), commit: null } }, comments: [FOUND], verdicts: ['fail', 'pass'], kept: memory });
  assert.ok(lines.includes(`o/a#10: queued ${HEADS[10]}`), lines.join('\n'));
});

test('merge queue finding: a pull request queued again by hand after its removal stays queued until a newer finding', async () => {
  const { memory } = await poll([10], { state: 'UNKNOWN', queue: QUEUED, verdicts: ['fail'], comments: [FOUND] });
  const old = { state: 'UNKNOWN', queue: QUEUED, asks: true, kept: memory };
  const kept = await poll([10], old);
  assert.deepEqual(kept.gh.filter((c) => c.includes('dequeuePullRequest')), [], kept.lines.join('\n'));
  // The fixture records its verdicts now, so this fail is newer than the removal.
  const again = await poll([10], { ...old, asks: false, verdicts: ['fail'], comments: [FOUND] });
  assert.ok(again.lines.includes(OUT), again.lines.join('\n'));
});

test('merge queue finding: a text posted while the poll that removed the pull request ran is no newer finding, a verdict recorded then is', async () => {
  const now = Date.now();
  const removed = async () => ({ ...(await poll([10], { queue: QUEUED })).memory, left: new Map([['o/a#10', { head: HEADS[10], at: now + 60_000, verdicts: 0, texts: now }]]) });
  // The stand-in dates the change request 2026-12-09T00:01Z and the verdict now.
  const text = await poll([10], { state: 'UNKNOWN', queue: QUEUED, asks: true, kept: await removed() });
  assert.deepEqual(text.gh.filter((c) => c.includes('dequeuePullRequest')), [], text.lines.join('\n'));
  const verdict = await poll([10], { state: 'UNKNOWN', queue: QUEUED, verdicts: ['fail'], comments: [FOUND], kept: await removed() });
  assert.ok(verdict.lines.includes(OUT), verdict.lines.join('\n'));
});

test('merge queue finding: a session on the branch holds the fix, not the removal from the queue', async () => {
  git(clone, 'fetch', '--quiet', 'origin', 'feat/10-x:feat/10-x');
  const lead = join(root, 'lead');
  git(clone, 'worktree', 'add', '--quiet', lead, 'feat/10-x');
  const busy = spawn('sleep', ['60'], { cwd: lead, stdio: 'ignore' });
  try {
    const out = await poll([10], { state: 'UNKNOWN', queue: QUEUED, verdicts: ['fail'], comments: [FOUND] });
    assert.ok(out.lines.includes(OUT), out.lines.join('\n'));
    const held = await poll([10], { queue: { required: true }, verdicts: ['fail'], comments: [FOUND] });
    assert.ok(held.lines.some((l) => l.startsWith('o/a#10: skip: a session works on its branch in ')), held.lines.join('\n'));
    assert.deepEqual([out.briefs, held.briefs], [[], []]);
  } finally {
    busy.kill();
    git(clone, 'worktree', 'remove', '--force', lead);
  }
});

// The watcher's record of its draft of #10 for the change request the stand-in gives, made at the head from.
const ASKED = 'https://github.com/o/a/pull/10#pullrequestreview-1 w 2026-12-09T00:01:00Z';
const record = (from: string, more = {}) => writeFileSync(DRAFTS, JSON.stringify({ 'o/a#10': { at: new Date(Date.now() - 600_000).toISOString(), head: from, asked: { [ASKED]: from }, told: true, ...more } }));
const made = () => new Date(Date.now() - 600_000).toISOString();
// The follow-up that got the change request.
const ANSWERED = { ...comment(`CedarLoom follow-up 1 of 2 at ${OLD}: 1 trusted review text(s) asking for changes. A worker is on it. It got the trusted text up to 2026-12-09T00:01:00Z.`, '2026-12-09T00:02:00Z'), association: 'OWNER' };
const drafting = (gh: string[]) => gh.filter((c) => c.startsWith('pr ready '));

test('objection: a change request makes a ready pull request a draft once, its fix follow-up starts on the draft, and a pushed fix makes it ready again', async () => {
  rmSync(DRAFTS, { force: true });
  const first = await poll([10], { asks: true });
  assert.ok(first.lines.includes('o/a#10: made a draft: a trusted text asks for changes'), first.lines.join('\n'));
  assert.deepEqual([drafting(first.gh), first.briefs, merges(first.gh)], [[DRAFT], [], []]);
  const fix = await poll([10], { asks: true, state: 'DRAFT', draft: new Date().toISOString() });
  assert.ok(fix.lines.includes('o/a#10: follow-up 1 started: 1 trusted review text(s) asking for changes'), fix.lines.join('\n'));
  assert.deepEqual(drafting(fix.gh), []);
  record(OLD);
  const pushed = await poll([10], { asks: true, state: 'DRAFT', draft: made(), comments: [ANSWERED] });
  assert.ok(pushed.lines.includes('o/a#10: ready: the text that asked for changes is settled'), pushed.lines.join('\n'));
  assert.deepEqual(drafting(pushed.gh), [READY]);
});

test('objection: an open draft older than 90 days stays the watcher\'s own after its record is written again', async () => {
  const at = '2026-01-01T00:00:00.000Z';
  record(HEADS[10], { at, told: undefined });
  await poll([10], { asks: true, state: 'DRAFT', draft: at, comments: [ANSWERED] });
  const back = await poll([10], { state: 'DRAFT', draft: at });
  assert.deepEqual(drafting(back.gh), [READY], back.lines.join('\n'));
  // Without a date from the host it may be a person's later draft.
  record(HEADS[10], { at });
  const undated = await poll([10], { state: 'DRAFT', draft: true });
  assert.deepEqual(drafting(undated.gh), [], undated.lines.join('\n'));
  // Ready again only now, it stays ready for the objection it was made a draft for.
  record(HEADS[10], { at, ready: made() });
  const ready = await poll([10], { asks: true });
  assert.deepEqual(drafting(ready.gh), [], ready.lines.join('\n'));
});

test('objection: an answer without a push leaves the draft, and a change request its author took back makes it ready', async () => {
  record(HEADS[10]);
  const answered = await poll([10], { asks: true, state: 'DRAFT', draft: made(), comments: [ANSWERED] });
  assert.ok(answered.lines.includes('o/a#10: wait: a draft: the text that asked for changes was answered without a push, or its worker did not finish; push, or mark it ready yourself'), answered.lines.join('\n'));
  assert.deepEqual(drafting(answered.gh), [], answered.lines.join('\n'));
  const back = await poll([10], { state: 'DRAFT', draft: made() });
  assert.deepEqual(drafting(back.gh), [READY], back.lines.join('\n'));
});

test('objection: in the work mode watch the watcher\'s own draft stays one though its objections are settled', async () => {
  const config = join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), before = readFileSync(config, 'utf8');
  const parsed = JSON.parse(before);
  parsed.watch.repos['o/a'].workMode = 'watch';
  writeFileSync(config, JSON.stringify(parsed));
  try {
    record(HEADS[10]);
    const { lines, gh } = await poll([10], { state: 'DRAFT', draft: made() });
    assert.deepEqual(drafting(gh), [], lines.join('\n'));
  } finally { writeFileSync(config, before); }
});

test('objection: a draft a person made is left alone, also where the watcher made an earlier one, and one a person made ready stays ready', async () => {
  const settledNow = { asks: true, state: 'DRAFT', comments: [ANSWERED] };
  for (const [set, draft] of [[() => rmSync(DRAFTS, { force: true }), true], [() => record(OLD), new Date().toISOString()], [() => record(OLD, { ready: made() }), made()]] as const) {
    set();
    const { lines, gh, briefs } = await poll([10], { ...settledNow, draft });
    assert.ok(lines.includes('o/a#10: skip: a draft'), lines.join('\n'));
    assert.deepEqual([drafting(gh), briefs], [[], []]);
  }
  record(HEADS[10]);
  const ready = await poll([10], { asks: true });
  assert.deepEqual(drafting(ready.gh), [], ready.lines.join('\n'));
});

test('objection: a review bot\'s change request makes a draft only where trustedAuthors names the bot', async () => {
  const file = join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), config = readFileSync(file, 'utf8');
  try {
    for (const [more, calls] of [[{}, []], [{ trustedAuthors: ['coderabbitai[bot]'] }, [DRAFT]]] as const) {
      rmSync(DRAFTS, { force: true });
      writeFileSync(file, JSON.stringify({ ...JSON.parse(config), ...more }));
      const { lines, gh } = await poll([10], { asks: true, reviewer: 'coderabbitai[bot]' });
      assert.deepEqual(drafting(gh), calls, lines.join('\n'));
    }
  } finally { writeFileSync(file, config); }
});

test('objection: where the host makes no draft, the follow-up starts at once', async () => {
  rmSync(DRAFTS, { force: true });
  const { lines, gh, memory } = await poll([10], { asks: true, drafts: false });
  assert.ok(lines.some((l) => l.startsWith('o/a#10 draft: not made a draft, though a trusted text asks for changes: ')), lines.join('\n'));
  assert.ok(lines.includes('o/a#10: follow-up 1 started: 1 trusted review text(s) asking for changes'), lines.join('\n'));
  assert.deepEqual(gh.filter((c) => c.startsWith('pr comment') && c.includes('draft')), []);
  const next = await poll([10], { asks: true, drafts: false, labels: ['cl:session'], kept: memory });
  assert.deepEqual([drafting(gh), drafting(next.gh)], [[DRAFT], []], next.lines.join('\n'));
});

test('objection: a lost connection during the call, or a comment that failed, is made up for on the next poll', async () => {
  rmSync(DRAFTS, { force: true });
  const lost = await poll([10], { asks: true, drafts: null });
  assert.ok(lost.lines.some((l) => l.startsWith('o/a#10 draft: not made a draft')), lost.lines.join('\n'));
  const again = await poll([10], { asks: true, kept: lost.memory, says: false });
  assert.deepEqual(drafting(again.gh), [DRAFT], again.lines.join('\n'));
  const told = (gh: string[]) => gh.filter((c) => c.startsWith('pr comment 10 ')).length;
  const next = await poll([10], { asks: true, state: 'DRAFT', draft: new Date().toISOString(), labels: ['cl:session'] });
  assert.deepEqual([told(next.gh), drafting(next.gh)], [1, []], next.lines.join('\n'));
  assert.equal(told((await poll([10], { asks: true, state: 'DRAFT', draft: new Date().toISOString(), labels: ['cl:session'] })).gh), 0);
});

test('objection: one that came while the pull request was the watcher\'s draft makes no new draft once a person marked it ready', async () => {
  record(OLD, { asked: {} });
  await poll([10], { asks: true, state: 'DRAFT', draft: made(), labels: ['cl:session'] });
  const { gh, lines } = await poll([10], { asks: true });
  assert.deepEqual(drafting(gh), [], lines.join('\n'));
});

test('objection: a change request whose author approved since makes no draft, and makes the watcher\'s own ready', async () => {
  rmSync(DRAFTS, { force: true });
  const { gh, lines } = await poll([10], { asks: true, approves: true });
  assert.deepEqual(drafting(gh), [], lines.join('\n'));
  record(HEADS[10]);
  const back = await poll([10], { asks: true, approves: true, state: 'DRAFT', draft: made() });
  assert.deepEqual(drafting(back.gh), [READY], back.lines.join('\n'));
});

test('objection: a push of a worker that did not finish leaves the draft, one of a worker that ended before it or that finished does not', async () => {
  const job = { job: 'fix-10', sessionProvider: session, repo: 'o/a', pr: 10, branch: 'feat/10-x', followUp: true, requested: true, head: OLD, started: '2026-12-09T00:02:00Z', handled: true };
  for (const [ends, calls] of [[{ cut: new Date().toISOString() }, []], [{ cut: '2026-12-01T00:00:00Z' }, [READY]], [{ left: [HEADS[10]] }, [READY]]] as const) {
    record(OLD);
    const { gh, lines } = await poll([10], { asks: true, state: 'DRAFT', draft: made(), comments: [ANSWERED], jobs: [{ ...job, ...ends }] });
    assert.deepEqual(drafting(gh), calls, lines.join('\n'));
  }
});

test('reply: an answered question keeps its label until a worker has the reply, also where its start fails or the watcher stops right after it', async () => {
  rmSync(DRAFTS, { force: true });
  const NEEDS = 'cl:needs-human', LIFT = `api -X DELETE repos/o/a/issues/10/labels/${encodeURIComponent(NEEDS)}`;
  const asked = comment('CedarLoom follow-up question:\n\n> Keep the flag?', '2026-12-09T00:03:00Z');
  const waits = { labels: [NEEDS], comments: [{ ...asked, association: 'OWNER' }], approves: 'Yes, but rename it.', history: [{ event: 'labeled', label: NEEDS, at: '2026-12-09T00:03:01Z', by: 'me' }] };
  writeFileSync(noStart, '');
  const failed = await poll([10], waits);
  rmSync(noStart);
  assert.ok(failed.lines.some((l) => l.includes('no start')) && !failed.briefs.length, failed.lines.join('\n'));
  const lifted = failed.gh.includes(LIFT);
  // GitHub as that poll left it.
  const next = await poll([10], lifted ? { ...waits, labels: [], history: [...waits.history, { event: 'unlabeled', label: NEEDS, at: new Date().toISOString(), by: 'me' }] } : waits);
  assert.deepEqual(merges(next.gh), [], next.lines.join('\n'));
  assert.equal(lifted, false, failed.lines.join('\n'));
  assert.ok(next.briefs.length === 1 && next.briefs[0]!.includes('Keep the flag?') && next.briefs[0]!.includes('Yes, but rename it.'), next.lines.join('\n'));
  assert.ok(next.gh.includes(LIFT) && !next.gh.some((c) => c.includes(`labels[]=${NEEDS}`)), next.gh.join('\n'));
  // The watcher stopped once jobs.json held the worker: the label goes before the count comment, and no second worker starts.
  const job = { job: 'job-10', sessionProvider: session, repo: 'o/a', pr: 10, branch: 'feat/10-x', followUp: true, requested: true, lifts: true, count: 'CedarLoom follow-up 1 of 2', head: HEADS[10], started: new Date().toISOString() };
  const back = await poll([10], { ...waits, jobs: [job] });
  const lift = back.gh.indexOf(LIFT);
  assert.ok(lift >= 0 && lift < back.gh.findIndex((c) => c.startsWith('pr comment 10 ')) && !back.briefs.length, back.gh.join('\n'));
});
