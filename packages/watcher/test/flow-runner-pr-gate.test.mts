import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { deflateSync } from 'node:zlib';
import type { RunState } from '@cedarloom/flow/journal';
import { gitProgram } from '@cedarloom/shared/git';
import { root, gh, status, template, skillStep, end, advanceFlowRun, flowWorktree, startFlowRun, appendEvent, readJournal, readArtifact, recordArtifact, ruleHashOf, watcher, n, clone, https, start, stateOf, drop, poll, jobs, inTree, provider as sessionProvider } from './flow-runner-env.mts';

const { filesOffHead } = await import('../src/write-access.mts');
const { pushPullRequest } = await import('../src/runs/push.mts');
const { restacks } = await import('../src/runs/checks-gate.mts');

test('flow runner checks gate: the gate pushes the run\'s head to its branch, opens its pull request once, waits while its checks run and moves on their result', async () => {
  const git = (dir: string, ...args: string[]) => execFileSync(gitProgram()!, ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim();
  // A run whose worktree gained a commit, as a build step leaves it, and whose head's checks are first none, then one running.
  const run = async (checks: object[], labels: object[] = []) => {
    const s = start('checks');
    const origin = join(root, `origin-${n}`);
    gh({ origin, branch: s.branch, checks: [] });
    const runId = startFlowRun(s);
    git(flowWorktree(runId), 'commit', '-q', '--allow-empty', '-m', 'Change a');
    const head = git(flowWorktree(runId), 'rev-parse', 'HEAD');
    let state = await advanceFlowRun(runId);
    assert.equal(state.status, 'open');
    assert.equal(state.pr, 7);
    assert.equal(git(origin, 'rev-parse', `refs/heads/${s.branch}`), head);
    assert.match(readFileSync(join(root, 'pr-body.md'), 'utf8'), /^Closes o\/r#1$/m);
    gh({ origin, branch: s.branch, checks: [{ name: 'test', status: 'IN_PROGRESS', conclusion: null }, { context: 'lint', state: 'SUCCESS' }] });
    state = await advanceFlowRun(runId);
    assert.equal(state.status, 'open');
    assert.deepEqual(state.steps.map((x) => [x.step, x.status]), [['checks', 'running']]);
    gh({ origin, branch: s.branch, checks, labels });
    state = await advanceFlowRun(runId);
    assert.doesNotMatch(readFileSync(join(root, 'gh.log'), 'utf8'), /pr create/);
    return state;
  };
  const passed = await run([{ name: 'test', status: 'COMPLETED', conclusion: 'SUCCESS' }, { context: 'lint', state: 'SUCCESS' }]);
  assert.deepEqual([passed.outcome, passed.steps.at(-1)!.transition], ['done', 'approved']);
  const failed = await run([{ name: 'test', status: 'COMPLETED', conclusion: 'FAILURE' }, { context: 'lint', state: 'SUCCESS' }], [{ name: 'cl:needs-human' }]);
  assert.deepEqual([failed.outcome, failed.steps.at(-1)!.transition], ['failed', 'rejected']);
  // An open pull request of the run's branch by another author, or into another base, is not taken as the run's own.
  for (const other of [{ author: { login: 'other' } }, { baseRefName: 'next' }]) {
    const taken = start('checks'), pull = { number: 7, title: 'x', url: 'https://github.com/o/r/pull/7', state: 'OPEN', author: { login: 'me' }, body: 'Theirs.', headRefName: taken.branch, headRefOid: 'a'.repeat(40), baseRefName: 'main', isDraft: false, isCrossRepository: false, labels: [], createdAt: '2026-12-01T00:00:00Z', closedAt: null, mergedAt: null, mergeCommit: null, ...other };
    gh({ origin: join(root, `origin-${n}`), branch: taken.branch, checks: [], answers: [['pr list', [pull]], ['pr view 7', pull]] });
    const id = startFlowRun(taken);
    git(flowWorktree(id), 'commit', '-q', '--allow-empty', '-m', 'Change a');
    const refused = await advanceFlowRun(id);
    assert.deepEqual([refused.outcome, refused.pr], ['failed', null]);
    assert.match(refused.reason!, /pull request #7 of \S+ is not one the watcher opened into main/);
  }
  // A run that changed a workflow, which the watcher's credential could push where a worker's token cannot, fails without a push.
  const s = start('checks');
  const origin = join(root, `origin-${n}`);
  gh({ origin, branch: s.branch, checks: [] });
  const runId = startFlowRun(s);
  mkdirSync(join(flowWorktree(runId), '.github', 'workflows'), { recursive: true });
  writeFileSync(join(flowWorktree(runId), '.github', 'workflows', 'ci.yml'), 'on: push\n');
  git(flowWorktree(runId), 'add', '.');
  git(flowWorktree(runId), 'commit', '-q', '-m', 'Change CI');
  const held = await advanceFlowRun(runId);
  assert.equal(held.outcome, 'failed');
  assert.match(held.reason!, /\.github\/workflows\/ci\.yml/);
  assert.throws(() => git(origin, 'rev-parse', '--verify', '-q', `refs/heads/${s.branch}`));
  // So does one whose head's root tree, as a loose object, takes the content of the base's, which a diff would then read as no change.
  const forged = startFlowRun(start('checks'));
  const tree = flowWorktree(forged);
  gh({ origin: join(root, `origin-${n}`), branch: s.branch, checks: [] });
  mkdirSync(join(tree, '.github', 'workflows'), { recursive: true });
  writeFileSync(join(tree, '.github', 'workflows', 'ci.yml'), 'on: push\n');
  git(tree, 'add', '.');
  git(tree, 'commit', '-q', '-m', 'Change CI');
  const id = git(tree, 'rev-parse', 'HEAD^{tree}');
  const raw = execFileSync(gitProgram()!, ['-C', tree, 'cat-file', 'tree', 'HEAD~1^{tree}']);
  const file = join(git(tree, 'rev-parse', '--path-format=absolute', '--git-common-dir'), 'objects', id.slice(0, 2), id.slice(2));
  unlinkSync(file);
  writeFileSync(file, deflateSync(Buffer.concat([Buffer.from(`tree ${raw.length}\0`), raw])));
  const hidden = await advanceFlowRun(forged);
  assert.equal(hidden.outcome, 'failed');
  // git's read of the forged tree, or the check of its hash, names it.
  assert.match(hidden.reason!, new RegExp(id));
});

test('flow runner checks gate: a required check still missing 11 minutes after the push waits while another check or a workflow run of the head goes on, and fails the step 10 minutes after the last of them ended', async (t) => {
  const git = (dir: string, ...args: string[]) => execFileSync(gitProgram()!, ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim();
  const real = Date.now;
  let shift = 0;
  t.mock.method(Date, 'now', () => real() + shift * 60_000);
  const at = (minutes: number) => new Date(real() + minutes * 60_000).toISOString();
  const page = (items: object[]) => `HTTP/2.0 200 OK\n\n${items.length}\n${items.map((i) => JSON.stringify(i)).join('\n')}`;
  const rules = [['repos/o/r/rules/branches/main', page([{ type: 'required_status_checks', parameters: { required_status_checks: [{ context: 'check', integration_id: 15368 }] } }])], ['repos/o/r/branches/main', page([{ protected: false, checks: {} }])]];
  const ciRun = (status: string, updatedAt: string, headRepository = 'o/r', conclusion = 'success') => ['actions/runs?head_sha=', JSON.stringify({ id: 5, name: 'ci', path: 'ci.yml', workflowId: 1, event: 'pull_request', status, conclusion: status === 'completed' ? conclusion : null, attempt: 1, headSha: '', headRepository, createdAt: at(0), updatedAt, url: '' })];
  const testCheck = (ended: string | null) => ({ name: 'test', status: ended ? 'COMPLETED' : 'IN_PROGRESS', conclusion: ended ? 'SUCCESS' : null, completedAt: ended });
  // The run's state once each read of checks and answers was made at its minute after the push.
  const run = async (...reads: [minute: number, checks: object[], runs?: unknown[]][]) => {
    shift = 0;
    const s = start('checks'), origin = join(root, `origin-${n}`);
    gh({ origin, branch: s.branch, checks: [], answers: rules });
    const runId = startFlowRun(s);
    git(flowWorktree(runId), 'commit', '-q', '--allow-empty', '-m', 'Change a');
    let state = await advanceFlowRun(runId);
    const seen: (string | null)[] = [];
    for (const [minute, checks, runs] of reads) {
      shift = minute;
      gh({ origin, branch: s.branch, checks, answers: runs ? [...rules, runs] : rules });
      state = await advanceFlowRun(runId);
      seen.push(state.outcome);
    }
    return { seen, reason: state.reason };
  };
  const checked = await run([11, [testCheck(null)]], [49, [testCheck(at(40))]], [51, [testCheck(at(40))]]);
  assert.deepEqual(checked.seen, [null, null, 'failed']);
  assert.match(checked.reason!, /the required checks check from app 15368 were not reported on [0-9a-f]{40} 10 minutes after/);
  assert.deepEqual((await run([11, [testCheck(at(0))], ciRun('queued', at(0))], [49, [testCheck(at(0))], ciRun('completed', at(40))], [51, [testCheck(at(0))], ciRun('completed', at(40))])).seen, [null, null, 'failed']);
  // Where the host refuses the runs, the checks alone count.
  assert.deepEqual((await run([11, [testCheck(null)], ['actions/runs?head_sha=', 'REFUSED']], [51, [testCheck(at(40))], ['actions/runs?head_sha=', 'REFUSED']])).seen, [null, 'failed']);
  // A skipped run, as one a comment starts, does not start the 10 minutes again.
  assert.deepEqual((await run([11, [testCheck(at(0))], ciRun('completed', at(10), 'o/r', 'skipped')])).seen, ['failed']);
  // A fork's run at the same commit holds no run, and a head without any check or run keeps the 10 minutes after its push.
  assert.deepEqual((await run([9, []], [11, [], ciRun('queued', at(0), 'fork/r')])).seen, [null, 'failed']);
});

test('flow runner checks gate conflict: a pull request that conflicts before its first check keeps the run open past 10 minutes, the run goes on at the head its conflict follow-up left, and it fails with the reason once the follow-ups gave up', async (t) => {
  const git = (dir: string, ...args: string[]) => execFileSync(gitProgram()!, ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim();
  const before = readFileSync(join(watcher, 'jobs.json'), 'utf8');
  const real = Date.now;
  let shift = 0;
  t.mock.method(Date, 'now', () => real() + shift * 60_000);
  const page = (items: object[]) => `HTTP/2.0 200 OK\n\n${items.length}\n${items.map((i) => JSON.stringify(i)).join('\n')}`;
  const rules = [['repos/o/r/rules/branches/main', page([{ type: 'required_status_checks', parameters: { required_status_checks: [{ context: 'check' }] } }])], ['repos/o/r/branches/main', page([{ protected: false, checks: {} }])]];
  // A run whose pull request conflicts 11 minutes after its push, no check reported; read: its state after ctl.
  const conflicting = async () => {
    shift = 0;
    const s = start('checks'), origin = join(root, `origin-${n}`);
    const runId = startFlowRun(s), tree = flowWorktree(runId);
    const read = (ctl: object) => { gh({ origin, branch: s.branch, checks: [], answers: rules, mergeState: 'DIRTY', ...ctl }); return advanceFlowRun(runId); };
    git(tree, 'commit', '-q', '--allow-empty', '-m', 'Change a');
    assert.equal((await read({})).pr, 7);
    shift = 11;
    assert.equal((await read({})).status, 'open');
    return { runId, tree, branch: s.branch, read, head: git(tree, 'rev-parse', 'HEAD') };
  };
  const comments = (body: string) => [...rules, ['repos/o/r/issues/7/comments', page([{ author: 'me', association: 'OWNER', body: `${body}\n\n<!-- cedarloom: agent -->`, at: '2026-12-01T00:00:00Z', url: 'https://github.com/o/r/pull/7#issuecomment-1', node: 'x', edited: false }])]];
  try {
    const run = await conflicting();
    // While the host works out whether it still conflicts, as after its base moved, the run waits too.
    assert.equal((await run.read({ mergeState: 'UNKNOWN' })).status, 'open');
    git(run.tree, 'commit', '-q', '--allow-empty', '-m', 'Merge main');
    const next = git(run.tree, 'rev-parse', 'HEAD');
    git(run.tree, 'push', '-q', 'origin', `${next}:refs/heads/${run.branch}`);
    git(run.tree, 'checkout', '-q', '--detach', run.head);
    writeFileSync(join(watcher, 'jobs.json'), JSON.stringify([...JSON.parse(before), { job: 'conflict-7', sessionProvider: 'plain', repo: 'o/r', pr: 7, followUp: true, conflict: true, head: run.head, branch: run.branch, started: new Date().toISOString(), handled: true, left: [next] }]));
    assert.equal((await run.read({ mergeState: 'BLOCKED' })).status, 'open');
    assert.equal(git(run.tree, 'rev-parse', 'HEAD'), next);
    assert.equal((await run.read({ mergeState: 'BLOCKED', checks: [{ name: 'check', status: 'COMPLETED', conclusion: 'SUCCESS' }] })).outcome, 'done');
    // Handed to the owner, or left open at this head where nobody is asked.
    const handed = await conflicting();
    const stopped = await handed.read({ labels: [{ name: 'cl:needs-human' }], answers: comments('CedarLoom stops its follow-ups here: 3 conflict follow-up workers ran and still a merge conflict with main. Its safety stop against endless fix loops: x') });
    assert.equal(stopped.outcome, 'failed');
    assert.match(stopped.reason!, /#7 conflicts with main, and its follow-ups gave up: 3 conflict follow-up workers ran and still a merge conflict with main$/);
    const unasked = await conflicting();
    const left = (head: string) => comments(`CedarLoom decided without asking: leaving it open at ${head}: a conflict follow-up ran and still a merge conflict with main. It gets no \`cl:needs-human\` and no follow-up for that`);
    assert.equal((await unasked.read({ answers: left('a'.repeat(40)) })).status, 'open');
    const open = await unasked.read({ answers: left(unasked.head) });
    assert.equal(open.outcome, 'failed');
    assert.match(open.reason!, /gave up: a conflict follow-up ran and still a merge conflict with main$/);
  } finally { writeFileSync(join(watcher, 'jobs.json'), before); }
});

test('flow runner merged base: a build that merged a base with a changed workflow is pushed at the run\'s own class, and one that changes that workflow itself, or drops the base\'s change of it, is refused', async () => {
  const git = (dir: string, ...args: string[]) => execFileSync(gitProgram()!, ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim();
  template('built-checks', 'build', [
    skillStep('build', 'workspace', 'checks'),
    { id: 'checks', kind: 'gate', writeAccess: 'read-only', role: 'gate', gateKind: 'checks', transitions: { approved: 'done', rejected: 'failed' } },
    end('done', 'escalated'), end('failed', 'failed'),
  ]);
  // A run whose build commits a change and merges main, which gained a workflow in a commit that skips CI, with own done to the merge.
  const merged = async (own?: (workflow: string) => void) => {
    const s = start('built-checks'), origin = join(root, `origin-${n}`);
    gh({ origin, branch: s.branch, checks: [] });
    const runId = startFlowRun(s), tree = flowWorktree(runId), ci = '.github/workflows/ci.yml';
    await advanceFlowRun(runId);
    await poll();
    mkdirSync(join(origin, '.github', 'workflows'), { recursive: true });
    writeFileSync(join(origin, ci), 'on: push\n');
    git(origin, 'add', '.');
    git(origin, 'commit', '-q', '-m', 'Add CI [skip ci]');
    writeFileSync(join(tree, 'own.txt'), 'own\n');
    git(tree, 'add', '.');
    git(tree, 'commit', '-q', '-m', 'Change own');
    git(tree, 'fetch', '-q', 'origin', 'main');
    git(tree, 'merge', '-q', '--no-edit', 'FETCH_HEAD');
    if (own) {
      own(join(tree, ci));
      git(tree, 'commit', '-q', '-a', '-m', 'Change CI');
    }
    status(jobs().find((j) => j.flow!.run === runId && j.flow!.step === 'build')!.job, { status: 'done', result: { summary: 'built', reason: null } });
    await poll();
    const state = await advanceFlowRun(runId);
    drop(runId);
    return { state, pushed: git(origin, 'for-each-ref', '--format=%(objectname)', `refs/heads/${s.branch}`), head: state.prHead };
  };
  const clean = await merged();
  assert.deepEqual([clean.state.status, clean.state.pr, clean.state.risk], ['open', 7, 'medium']);
  assert.equal(clean.pushed, clean.head);
  for (const own of [(f: string) => writeFileSync(f, 'on: pull_request\n'), (f: string) => unlinkSync(f)]) {
    const { state, pushed } = await merged(own);
    assert.deepEqual([state.outcome, pushed], ['failed', '']);
    assert.match(state.reason!, /the run changed \.github\/workflows\/ci\.yml, which define the checks/);
  }
});

test('flow runner checks gate app: a check its base branch binds to an app passes from that app\'s check run, not from a commit status of its name', async () => {
  const git = (dir: string, ...args: string[]) => execFileSync(gitProgram()!, ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim();
  // A conditional read's answer as gh api -i prints it: its status line, then the page length and one JSON line per item.
  const page = (items: object[]) => `HTTP/2.0 200 OK\n\n${items.length}\n${items.map((i) => JSON.stringify(i)).join('\n')}`;
  const required = (parameters: object) => ['repos/o/r/rules/branches/main', page([{ type: 'required_status_checks', parameters }])];
  const branch = (checks: object) => ['repos/o/r/branches/main', page([{ protected: false, checks }])];
  // The run's state after each of reads, in turn, under the rules of answers.
  const run = async (answers: unknown[], ...reads: object[][]) => {
    const s = start('checks');
    const origin = join(root, `origin-${n}`);
    gh({ origin, branch: s.branch, checks: [], answers });
    const runId = startFlowRun(s);
    git(flowWorktree(runId), 'commit', '-q', '--allow-empty', '-m', 'Change a');
    await advanceFlowRun(runId);
    const states = [];
    for (const checks of reads) {
      gh({ origin, branch: s.branch, checks, answers });
      const { outcome, steps } = await advanceFlowRun(runId);
      states.push([outcome, steps.at(-1)!.status, steps.at(-1)!.transition]);
    }
    return states;
  };
  const waits = [null, 'running', undefined], passes = ['done', 'ok', 'approved'];
  const status = { context: 'build', state: 'SUCCESS' };
  const fromApp = (id: number) => ({ name: 'build', status: 'COMPLETED', conclusion: 'SUCCESS', checkSuite: { app: { slug: 'some-app', databaseId: id }, workflowRun: null } });
  const bound = [required({ required_status_checks: [{ context: 'build', integration_id: 15368 }] }), branch({})];
  // The bound app's own failed run is not hidden by a newer green run of the name from another app.
  const failedRun = { ...fromApp(15368), conclusion: 'FAILURE', startedAt: '2026-12-01T10:00:00Z' };
  const newer = (id: number) => ({ ...fromApp(id), startedAt: '2026-12-01T10:05:00Z' });
  assert.deepEqual(await run(bound, [status], [status, fromApp(1)], [failedRun, newer(1)], [status, fromApp(15368)]), [waits, waits, waits, passes]);
  // Two apps bound to one name are each judged: the newer green run of one does not hide the failed run of the other.
  const twoApps = [required({ required_status_checks: [{ context: 'build', integration_id: 15368 }, { context: 'build', integration_id: 7 }] }), branch({})];
  assert.deepEqual(await run(twoApps, [failedRun, newer(7)], [fromApp(15368), newer(7)]), [waits, passes]);
  // Classic protection binds by app_id; -1 and null take any source.
  const classic = (app_id: number | null) => [required({ required_status_checks: [] }), branch({ enforcement_level: 'everyone', contexts: ['build'], checks: [{ context: 'build', app_id }] })];
  assert.deepEqual(await run(classic(15368), [status]), [waits]);
  assert.deepEqual(await run(classic(-1), [status]), [passes]);
  // A review bot's checks hold no run: not one bound to the bot's own app, and not the bot's status of a name another app's bound run carries.
  const botConfig = ['defaultBranchRef', { data: { repository: { defaultBranchRef: { name: 'main', target: { oid: 'a'.repeat(40), statusCheckRollup: { state: 'SUCCESS' }, history: { nodes: [] } } }, f0: { text: JSON.stringify({ reviewBots: { logins: ['review-bot[bot]'] } }), isTruncated: false } } } }];
  const test = { name: 'test', status: 'COMPLETED', conclusion: 'SUCCESS', checkSuite: { app: null, workflowRun: { databaseId: 1, workflow: { name: 'CI' } } } };
  const botRun = { ...fromApp(77), conclusion: 'FAILURE', checkSuite: { app: { slug: 'review-bot', databaseId: 77 }, workflowRun: null } };
  assert.deepEqual(await run([botConfig, required({ required_status_checks: [{ context: 'build', integration_id: 77 }] }), branch({})], [botRun, test]), [passes]);
  const botStatus = { context: 'build', state: 'FAILURE', creator: { kind: 'Bot', login: 'review-bot' } };
  assert.deepEqual(await run([botConfig, ...bound], [botStatus, { ...fromApp(15368), conclusion: 'FAILURE' }, test]), [waits]);
});

test('flow runner hidden file: a review step whose run worktree holds a file that differs from the head, hidden from git by the index, fails before its worker starts and names the file', async () => {
  const git = (tree: string, ...args: string[]) => execFileSync(gitProgram()!, ['-C', tree, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim();
  // A run of reviewed whose build commits b.js and a.js, then hides an edit of b.js.
  const runId = startFlowRun(start('reviewed'));
  await advanceFlowRun(runId);
  await poll();
  const tree = flowWorktree(runId);
  writeFileSync(join(tree, 'a.js'), 'a\n');
  writeFileSync(join(tree, 'b.js'), 'b\n');
  git(tree, 'add', '.');
  git(tree, 'commit', '-q', '-m', 'build');
  git(tree, 'update-index', '--assume-unchanged', 'b.js');
  writeFileSync(join(tree, 'b.js'), 'hidden\n');
  status(jobs().find((j) => j.flow!.run === runId && j.flow!.step === 'build')!.job, { status: 'done', result: { summary: 'built', reason: null } });
  await poll();
  await advanceFlowRun(runId);
  await poll();
  const review = stateOf(runId).steps.find((x) => x.step === 'review')!;
  assert.deepEqual([review.transition, jobs().some((j) => j.flow?.run === runId && j.flow.step === 'review')], ['fail', false]);
  assert.match(review.reason!, /its worker did not start: the worktree's files differ from its head: b\.js$/);
  // The other ways to hide it, on the check itself.
  const dir = clone();
  writeFileSync(join(dir, 'b.js'), '$Id$\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'b');
  assert.deepEqual(filesOffHead(dir), []);
  // An attribute the worker left in the worktree (ident) makes git read other bytes as the head's: the head's own attributes decide.
  writeFileSync(join(dir, '.gitattributes'), 'b.js ident\n');
  git(dir, 'update-index', '--skip-worktree', 'b.js');
  writeFileSync(join(dir, 'b.js'), '$Id: hidden$\n');
  assert.deepEqual(filesOffHead(dir), ['b.js']);
});

test('flow runner merged gate: the gate opens the run\'s pull request and waits on it, approved once it merged and rejected once it closed unmerged', async () => {
  const git = (dir: string, ...args: string[]) => execFileSync(gitProgram()!, ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim();
  // A run whose worktree gained a commit, then whose pull request reads as state; gives the run's state.
  const run = async (state: string) => {
    const s = start('merged');
    const origin = join(root, `origin-${n}`);
    gh({ origin, branch: s.branch, checks: [] });
    const runId = startFlowRun(s);
    git(flowWorktree(runId), 'commit', '-q', '--allow-empty', '-m', 'Change a');
    const open = await advanceFlowRun(runId);
    assert.deepEqual([open.status, open.pr], ['open', 7]);
    gh({ origin, branch: s.branch, checks: [], state });
    return advanceFlowRun(runId);
  };
  assert.equal((await run('MERGED')).outcome, 'merged');
  assert.equal((await run('CLOSED')).outcome, 'stopped');
  // A merge of main into the run's head on its pull request, as the poll pushes one before it merges, becomes the run's; a merge whose
  // tree is not the one git merges them to, or a merge at a head the run did not push, fails the run. A pull request merged at such a merge
  // before the run read it takes it too, fetched by its ID once its branch is gone.
  const merging = async (extra: boolean, state = 'OPEN') => {
    const s = start('merged');
    const origin = join(root, `origin-${n}`);
    gh({ origin, branch: s.branch, checks: [] });
    const runId = startFlowRun(s), tree = flowWorktree(runId);
    git(tree, 'commit', '-q', '--allow-empty', '-m', 'Change a');
    const head = git(tree, 'rev-parse', 'HEAD');
    assert.equal((await advanceFlowRun(runId)).pr, 7);
    git(origin, 'commit', '-q', '--allow-empty', '-m', 'Main moves');
    git(tree, 'fetch', '-q', 'origin', 'main');
    const base = git(tree, 'rev-parse', 'FETCH_HEAD');
    let merged = git(tree, 'merge-tree', '--write-tree', head, base);
    if (extra) {
      writeFileSync(join(tree, 'extra.txt'), 'x\n');
      git(tree, 'add', 'extra.txt');
      merged = git(tree, 'write-tree');
      git(tree, 'reset', '-q', '--hard', head);
    }
    const merge = git(tree, 'commit-tree', '-p', head, '-p', base, '-m', 'Merge main', merged);
    git(tree, 'push', '-q', 'origin', `${merge}:refs/heads/${s.branch}`);
    gh({ origin, branch: s.branch, checks: [], state });
    if (state === 'MERGED') {
      git(origin, 'update-ref', `refs/pull/7/head`, merge);
      writeFileSync(join(root, 'gh.json'), JSON.stringify({ origin, branch: s.branch, head: merge, checks: [], state }));
      git(origin, 'update-ref', '-d', `refs/heads/${s.branch}`);
    }
    return { runId, tree, head, merge, origin, branch: s.branch, state: await advanceFlowRun(runId) };
  };
  const pushes = (runId: string) => readJournal(runId).events.filter((e) => e.event === 'pr.pushed').map((e) => e.headSha);
  const based = await merging(false);
  assert.deepEqual([based.state.status, pushes(based.runId), git(based.tree, 'rev-parse', 'HEAD')], ['open', [based.head, based.merge], based.merge]);
  git(based.tree, 'commit', '-q', '--allow-empty', '-m', 'Someone else');
  git(based.tree, 'push', '-q', 'origin', `HEAD:refs/heads/${based.branch}`);
  git(based.tree, 'checkout', '-q', '--detach', based.merge);
  gh({ origin: based.origin, branch: based.branch, checks: [], state: 'MERGED' });
  const foreign = await advanceFlowRun(based.runId);
  assert.equal(foreign.outcome, 'failed');
  assert.match(foreign.reason!, /merged at [0-9a-f]+, which the run did not push/);
  const late = await merging(false, 'MERGED');
  assert.deepEqual([late.state.status, pushes(late.runId)], ['open', [late.head, late.merge]]);
  assert.equal((await advanceFlowRun(late.runId)).outcome, 'merged');
  const forged = await merging(true);
  assert.equal(forged.state.outcome, 'failed');
  assert.match(forged.state.reason!, /is no merge of main/);
});

test('flow runner stacked part: once the part below it squash-merged, its gate rebases the run\'s branch onto the default branch and records the push; on a conflict the run waits for the follow-up and goes on at its head', async () => {
  const git = (dir: string, ...args: string[]) => execFileSync(gitProgram()!, ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim();
  const pushes = (runId: string) => readJournal(runId).events.filter((e) => e.event === 'pr.pushed').map((e) => e.headSha);
  // A run stacked on pull request 5, whose branch lower holds lower.txt; the run's commit changes own.txt, or lower.txt where conflict. Then
  // pull request 5 merged by a squash that gave main lower.txt with other text; gives the run's state after its gate read that.
  const stacked = async (conflict: boolean) => {
    const c = clone(), origin = join(root, `origin-${n}`);
    // The restack commits as whoever the clone's config names.
    git(c, 'config', 'user.name', 't');
    git(c, 'config', 'user.email', 't@t');
    git(origin, 'checkout', '-q', '-b', 'lower');
    writeFileSync(join(origin, 'lower.txt'), 'one\n');
    git(origin, 'add', '.');
    git(origin, 'commit', '-q', '-m', 'lower');
    const lowerHead = git(origin, 'rev-parse', 'HEAD');
    git(origin, 'checkout', '-q', 'main');
    git(c, 'fetch', '-q', 'origin');
    const s = start('merged', { clone: c, base: 'lower', stack: 5 });
    gh({ origin, branch: s.branch, checks: [] });
    const runId = startFlowRun(s), tree = flowWorktree(runId);
    writeFileSync(join(tree, conflict ? 'lower.txt' : 'own.txt'), 'own\n');
    git(tree, 'add', '.');
    git(tree, 'commit', '-q', '-m', 'Change own');
    assert.equal((await advanceFlowRun(runId)).pr, 7);
    writeFileSync(join(origin, 'lower.txt'), 'squashed\n');
    git(origin, 'add', '.');
    git(origin, 'commit', '-q', '-m', 'lower (#5)');
    git(origin, 'update-ref', 'refs/pull/5/head', lowerHead);
    const merged = { number: 5, url: 'https://github.com/o/r/pull/5', state: 'MERGED', author: { login: 'me' }, body: '', headRefName: 'lower', headRefOid: lowerHead, baseRefName: 'main', isDraft: false, isCrossRepository: false, labels: [], mergeStateStatus: 'CLEAN', reviewDecision: '', autoMergeRequest: null, createdAt: '2026-12-01T00:00:00Z', closedAt: null, mergedAt: '2026-12-01T00:00:00Z', mergeCommit: null };
    // In the merge queue it gets no push; the state after is that of the next poll, once it left the queue.
    gh({ origin, branch: s.branch, checks: [], answers: [['pr view 5', merged], ['isMergeQueueEnabled', 'true\ntrue\nnull']] });
    assert.equal((await advanceFlowRun(runId)).status, 'open');
    assert.equal(pushes(runId).length, 1);
    gh({ origin, branch: s.branch, checks: [], answers: [['pr view 5', merged]] });
    // Until the gate tried the rebase, the poll starts no worker for the conflict.
    assert.equal(restacks(stateOf(runId), pushes(runId)[0]!, 'main'), true);
    return { runId, tree, origin, branch: s.branch, state: await advanceFlowRun(runId) };
  };
  const clean = await stacked(false);
  const [first, second] = pushes(clean.runId);
  assert.equal(pushes(clean.runId).length, 2);
  assert.equal(git(clean.origin, 'rev-parse', clean.branch), second);
  assert.equal(git(clean.origin, 'log', '--format=%s', `${git(clean.origin, 'rev-parse', 'main')}..${second}`), 'Change own');
  assert.equal(git(clean.tree, 'rev-parse', 'HEAD'), second);
  assert.notEqual(first, second);
  const conflicted = await stacked(true);
  const [head] = pushes(conflicted.runId);
  assert.deepEqual([conflicted.state.status, pushes(conflicted.runId).length], ['open', 1]);
  assert.equal(restacks(conflicted.state, head!, 'main'), false);
  // The conflict follow-up merges main in; the gate takes its head and rebases it no more, which would drop the resolution.
  const { tree, origin, branch } = conflicted, before = readFileSync(join(watcher, 'jobs.json'), 'utf8');
  git(tree, 'fetch', '-q', 'origin', 'main');
  assert.throws(() => git(tree, 'merge', '-q', 'FETCH_HEAD'));
  writeFileSync(join(tree, 'lower.txt'), 'both\n');
  git(tree, 'commit', '-q', '-a', '-m', 'Merge main');
  const next = git(tree, 'rev-parse', 'HEAD');
  git(tree, 'push', '-q', 'origin', `${next}:refs/heads/${branch}`);
  git(tree, 'checkout', '-q', '--detach', head!);
  try {
    writeFileSync(join(watcher, 'jobs.json'), JSON.stringify([...JSON.parse(before), { job: 'conflict-7', sessionProvider: 'plain', repo: 'o/r', pr: 7, followUp: true, conflict: true, head, branch, started: new Date().toISOString(), handled: true, left: [next] }]));
    for (let i = 0; i < 2; i++) assert.equal((await advanceFlowRun(conflicted.runId)).status, 'open');
    assert.deepEqual([pushes(conflicted.runId), git(tree, 'rev-parse', 'HEAD'), git(origin, 'rev-parse', branch)], [[head, next], next, next]);
  } finally { writeFileSync(join(watcher, 'jobs.json'), before); }
});

test('flow runner stacked part whose pull request below left with its branch before the run opened its own: merged, it opens into the default branch, joins no stack and is restacked; closed unmerged, or merged into another branch, the run fails with the reason', async () => {
  const git = (dir: string, ...args: string[]) => execFileSync(gitProgram()!, ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim();
  // A run stacked on pull request 5, whose branch lower is deleted before the run's first gate reads 5 as over says; merged, a squash gave main its file.
  const left = async (over: { state: string; baseRefName?: string }) => {
    const c = clone(), origin = join(root, `origin-${n}`);
    git(c, 'config', 'user.name', 't');
    git(c, 'config', 'user.email', 't@t');
    git(origin, 'checkout', '-q', '-b', 'lower');
    writeFileSync(join(origin, 'lower.txt'), 'one\n');
    git(origin, 'add', '.');
    git(origin, 'commit', '-q', '-m', 'lower');
    const lowerHead = git(origin, 'rev-parse', 'HEAD');
    git(origin, 'checkout', '-q', 'main');
    git(c, 'fetch', '-q', 'origin');
    const s = start('merged', { clone: c, base: 'lower', stack: 5 });
    const runId = startFlowRun(s), tree = flowWorktree(runId);
    writeFileSync(join(tree, 'own.txt'), 'own\n');
    git(tree, 'add', '.');
    git(tree, 'commit', '-q', '-m', 'Change own');
    if (over.state === 'MERGED') {
      git(origin, 'merge', '-q', '--squash', 'lower');
      git(origin, 'commit', '-q', '-m', 'lower (#5)');
    }
    git(origin, 'update-ref', 'refs/pull/5/head', lowerHead);
    git(origin, 'branch', '-q', '-D', 'lower');
    const five = { number: 5, url: 'https://github.com/o/r/pull/5', author: { login: 'me' }, body: '', headRefName: 'lower', headRefOid: lowerHead, baseRefName: 'main', isDraft: false, isCrossRepository: false, labels: [], mergeStateStatus: 'CLEAN', reviewDecision: '', autoMergeRequest: null, createdAt: '2026-12-01T00:00:00Z', closedAt: '2026-12-01T00:00:00Z', mergedAt: over.state === 'MERGED' ? '2026-12-01T00:00:00Z' : null, mergeCommit: null, ...over };
    gh({ origin, branch: s.branch, checks: [], answers: [['pr view 5', five]] });
    const state = await advanceFlowRun(runId);
    return { runId, origin, branch: s.branch, state, log: () => readFileSync(join(root, 'gh.log'), 'utf8') };
  };
  const merged = await left({ state: 'MERGED' });
  assert.deepEqual([merged.state.status, merged.state.pr], ['open', 7]);
  assert.match(merged.log(), /pr create .*--base main /);
  // The next gate turns take the pull request as the run's own, with its own commit alone on the default branch.
  assert.equal((await advanceFlowRun(merged.runId)).status, 'open');
  assert.equal(git(merged.origin, 'log', '--format=%s', `main..${merged.branch}`), 'Change own');
  // A later push of the run joins no stack either.
  git(flowWorktree(merged.runId), 'commit', '-q', '--allow-empty', '-m', 'Fix own');
  pushPullRequest(merged.runId, stateOf(merged.runId));
  assert.equal(git(merged.origin, 'log', '--format=%s', `main..${merged.branch}`), 'Fix own\nChange own');
  assert.doesNotMatch(merged.log(), /\/stacks/);
  drop(merged.runId);
  for (const [over, reason] of [[{ state: 'CLOSED' }, /#5, closed without merging and its branch lower is gone/], [{ state: 'MERGED', baseRefName: 'next' }, /#5, merged into next, not the default branch/]] as const) {
    const failed = await left(over);
    assert.deepEqual([failed.state.outcome, failed.state.pr], ['failed', null]);
    assert.match(failed.state.reason!, reason);
    assert.doesNotMatch(failed.log(), /pr create/);
  }
});

test('flow runner pull request body: the build step\'s worker gives the title and fields of the run\'s pull request, which the watcher fills into the repository\'s template in its clone and opens the pull request with, and a later text becomes its body once; none, or fields the template check refuses, ask the step once more for the text alone, a second refusal fails it, and a worker that reports the issue done writes none', async () => {
  const git = (dir: string, ...args: string[]) => execFileSync(gitProgram()!, ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim();
  const risk = ['Alignment: low - as the issue asks.', 'Impact: low - one file.', 'Verification: low - tested.', 'Door: two-way - a revert undoes it.', 'Error detection: low - tests fail.'];
  // A run of shipped on an issue with one Done when item, in a clone whose template has a Summary and a Merge risk section, whose build
  // commits and writes fields where given, or reports the issue done where done; gives its state once the build ended and the gate read
  // its pull request.
  const shipped = async (fields: object | undefined, done?: string, save?: (tree: string) => void, again?: object) => {
    const s = start('shipped', { body: '**Goal:** Build it.\n\n**Done when:**\n- It builds. Check: `true`\n' });
    mkdirSync(join(s.clone, '.github'), { recursive: true });
    writeFileSync(join(s.clone, '.github', 'pull_request_template.md'), '## Summary\n\n## Merge risk\n');
    // A done commit reads the autonomy of the default branch's config.
    gh({ origin: join(root, `origin-${n}`), branch: s.branch, checks: [], ...(done ? { autonomy: { level: 'none' } } : {}) });
    const runId = startFlowRun(s);
    await advanceFlowRun(runId);
    await poll();
    const tree = flowWorktree(runId);
    if (!done) git(tree, 'commit', '-q', '--allow-empty', '-m', 'feat: build it');
    if (fields) {
      mkdirSync(join(tree, '.cedarloom'), { recursive: true });
      writeFileSync(join(tree, '.cedarloom', 'pull-request.json'), JSON.stringify({ title: 'feat: build it as asked', fields }));
    }
    save?.(tree);
    status(jobs().find((j) => j.flow!.run === runId && j.flow!.step === 'build')!.job, { status: 'done', result: { summary: 'built', reason: null, ...(done ? { done } : {}) } });
    await poll();
    let state = await advanceFlowRun(runId);
    // A refused text starts the step once more, whose brief asks for the text alone; its worker writes again, where given.
    if (state.status === 'open' && state.steps.some((x) => x.textRefused)) {
      const head = git(tree, 'rev-parse', 'HEAD');
      await poll();
      assert.match(readFileSync(join(root, `brief-${jobs().findLast((j) => j.flow!.run === runId)!.job}`), 'utf8'), /Write the text of the run's pull request alone[^]*why the text before was refused/);
      if (again) writeFileSync(join(tree, '.cedarloom', 'pull-request.json'), JSON.stringify({ title: 'feat: build it as asked', fields: again }));
      status(jobs().findLast((j) => j.flow!.run === runId && j.flow!.step === 'build')!.job, { status: 'done', result: { summary: 'wrote the text', reason: null } });
      await poll();
      state = await advanceFlowRun(runId);
      if (state.status === 'open') assert.equal(git(tree, 'rev-parse', 'HEAD'), head);
    }
    return state;
  };
  const opened = await shipped({ Summary: 'Builds it.', 'Done when': '- It builds: met, `true` passes.', 'Merge risk': risk.join('\n') });
  assert.deepEqual([opened.status, opened.pr], ['open', 7]);
  assert.match(readFileSync(join(root, 'gh.log'), 'utf8'), /pr create .*--title feat: build it as asked/);
  const body = readFileSync(join(root, 'pr-body.md'), 'utf8');
  for (const part of ['## Summary\n\nBuilds it.', `## Merge risk\n\n${risk.join('\n')}`, '- It builds: met, `true` passes.', '#1']) assert.ok(body.includes(part), part);
  // A text recorded since, as a fix step's worker gives it, becomes the body on the next advance, once, its closing line put first, where
  // no code, HTML block or block it leaves open hides it.
  const text = join(root, 'text.json');
  writeFileSync(text, JSON.stringify({ title: 'feat: build it as asked', body: 'Fixed text.\n\n```\nCloses o/r#1\n```\n\n<pre>\nCloses o/r#1\n</pre>\n\n<pre>\nopen\n' }));
  recordArtifact(opened.runId, { sourcePath: text, name: 'pull-request-text-fix.json', kind: 'pull-request' });
  await advanceFlowRun(opened.runId);
  await advanceFlowRun(opened.runId);
  assert.equal(readFileSync(join(root, 'gh.log'), 'utf8').split('\n').filter((l) => l.startsWith('pr edit 7 ')).length, 1);
  assert.match(readFileSync(join(root, 'pr-body.md'), 'utf8'), /^Closes o\/r#1\n\nFixed text\.\n\n```\nCloses o\/r#1\n```\n\n<pre>\nCloses o\/r#1\n<\/pre>\n\n<pre>\nopen\n/);
  // What a review declared as new public surface since goes into the body, a later statement in its place, each once.
  const declare = async (surface: string[]) => {
    appendEvent(opened.runId, { event: 'verdict.recorded', step: 'review', reviewer: 'opus', verdict: 'pass', treeSha: 'a'.repeat(40), baseSha: 'b'.repeat(40), headSha: 'c'.repeat(40), ruleHash: 'r', surface });
    gh({ origin: join(root, `origin-${n}`), branch: opened.branch, checks: [], uploads: 0 });
    await advanceFlowRun(opened.runId);
    const now = readFileSync(join(root, 'pr-body.md'), 'utf8');
    await advanceFlowRun(opened.runId);
    assert.equal(readFileSync(join(root, 'gh.log'), 'utf8').split('\n').filter((l) => l.startsWith('pr edit 7 ')).length, 1);
    return now;
  };
  assert.match(await declare(['src/cli.ts']), /^Closes o\/r#1\n\nFixed text\.[^]*\n\n## New public surface\n\nWhat each review declared:\n\n- `opus`: `src\/cli\.ts`\n\n<!-- cedarloom: agent -->\n?$/);
  const later = await declare([]);
  assert.match(later, /\n- `opus`: none\n\n<!-- cedarloom: agent -->\n?$/);
  assert.equal(later.split('## New public surface').length, 2);
  const done = await shipped(undefined, 'b'.repeat(40));
  assert.equal(done.outcome, 'escalated');
  const none = await shipped(undefined);
  assert.equal(none.outcome, 'failed');
  assert.match(none.steps.at(-1)!.reason!, /its worker wrote no \.cedarloom\/pull-request\.json/);
  // The file of a refused text stays for the worker asked again, which here leaves it as it is.
  const bad = { Summary: 'Builds it.', 'Done when': '- It builds: met, `true` passes.', 'Merge risk': risk.slice(1).join('\n') };
  const refused = await shipped(bad);
  assert.equal(refused.outcome, 'failed');
  assert.match(refused.steps.at(-1)!.reason!, /its pull request fields fail the template check/);
  const righted = await shipped(bad, undefined, undefined, { ...bad, 'Merge risk': risk.join('\n') });
  assert.deepEqual([righted.status, righted.pr], ['open', 7]);
  const builds = righted.steps.filter((x) => x.step === 'build');
  assert.deepEqual(builds.map((x) => [x.status, x.textRefused ?? false, x.summary]), [['failed', true, 'built'], ['ok', false, 'built']]);
  assert.match(builds[0]!.reason!, /its pull request fields fail the template check/);
  // The pictures a worker names are uploaded, but no link, no file whose content is no image and none past 5 MiB, and an upload that
  // stops part way keeps what it uploaded and leaves no broken image.
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
  const jpeg = Buffer.from('ffd8ffc0000b080001000101011100ffda0008010100003f0000ffd9', 'hex');
  const save = (tree: string) => {
    const dir = join(tree, '.cedarloom', 'screenshots');
    mkdirSync(dir);
    writeFileSync(join(dir, 'a.png'), png);
    writeFileSync(join(dir, 'b.jpg'), jpeg);
    writeFileSync(join(dir, 'text.png'), 'a secret');
    writeFileSync(join(dir, 'tail.png'), Buffer.concat([png, Buffer.from('a secret')]));
    writeFileSync(join(dir, 'large.png'), Buffer.alloc(5 * 1024 * 1024 + 1));
    symlinkSync(join(dir, 'a.png'), join(dir, 'link.png'));
  };
  const shots = { Summary: ['a.png', 'b.jpg', 'text.png', 'tail.png', 'large.png', 'link.png', 'gone.png', '../result.png', 'nine.png', 'ten.png', 'eleven.png'].map((f) => `${f}: ![x](.cedarloom/screenshots/${f})`).join('\n\n'), 'Done when': '- It builds: met, `true` passes.', 'Merge risk': risk.join('\n') };
  const shown = () => readFileSync(join(root, 'pr-body.md'), 'utf8').split('\n').filter((l) => /^\S+: (?:!|N\/A)/.test(l));
  const refusals = [
    'text.png: N/A (picture not uploaded: its content is not the image its name says)',
    'tail.png: N/A (picture not uploaded: its content is not the image its name says)',
    'large.png: N/A (picture not uploaded: it holds more than 5 MB)',
    'link.png: N/A (picture not uploaded: it is no regular file)',
    'gone.png: N/A (picture not uploaded: no such file)',
    '../result.png: N/A (picture not uploaded: its name is no plain PNG or JPEG file name)',
    'nine.png: N/A (picture not uploaded: no such file)',
    'ten.png: N/A (picture not uploaded: no such file)',
    'eleven.png: N/A (picture not uploaded: a pull request takes 10 pictures)',
  ];
  const pictured = await shipped(shots, undefined, save);
  assert.equal(pictured.pr, 7);
  assert.deepEqual(shown(), [`a.png: ![x](https://github.com/user-attachments/assets/${png.length})`, `b.jpg: ![x](https://github.com/user-attachments/assets/${jpeg.length})`, ...refusals]);
  // The same pictures in a later text, which the next advance posts while gh answers by ctl.
  const again = async (title: string, ctl: object) => {
    const last = pictured.artifacts.findLast((a) => a.kind === 'pull-request')!;
    writeFileSync(text, JSON.stringify({ ...JSON.parse(readArtifact(pictured.runId, last.id).toString('utf8')), title }));
    recordArtifact(pictured.runId, { sourcePath: text, name: `pull-request-text-${title}.json`, kind: 'pull-request' });
    gh({ origin: join(root, `origin-${n}`), branch: pictured.branch, checks: [], ...ctl });
    return advanceFlowRun(pictured.runId);
  };
  await again('cut', { uploads: 1 });
  assert.deepEqual(shown(), [`a.png: ![x](https://github.com/user-attachments/assets/${png.length})`, 'b.jpg: N/A (picture not uploaded: the upload failed)', ...refusals]);
  // An upload whose pull request cannot be read back after it failed is not begun again: a later poll puts the text right.
  const cut = await again('unread', { uploads: 1, unread: true });
  const uploads = () => readFileSync(join(root, 'gh.log'), 'utf8').split('\n').filter((l) => l.includes('--attach')).length;
  assert.equal(uploads(), 1);
  gh({ origin: join(root, `origin-${n}`), branch: cut.branch, checks: [], uploads: 1 });
  await advanceFlowRun(cut.runId);
  assert.equal(uploads(), 0);
  assert.deepEqual(shown(), [`a.png: ![x](https://github.com/user-attachments/assets/${png.length})`, 'b.jpg: N/A (picture not uploaded: the upload failed)', ...refusals]);
});

test('flow runner pull request body: an outage while the owner\'s templates are read leaves the ended build step to the next poll, and a refused read fails it', async () => {
  const git = (dir: string, ...args: string[]) => execFileSync(gitProgram()!, ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim();
  const s = start('shipped', { body: '**Goal:** Build it.\n\n**Done when:**\n- It builds. Check: `true`\n' });
  const templates = (answer: string) => gh({ origin: join(root, `origin-${n}`), branch: s.branch, checks: [], answers: [['repos/o/.github/contents/', answer]] });
  templates('OUTAGE');
  const runId = startFlowRun(s), tree = flowWorktree(runId);
  await advanceFlowRun(runId);
  // The clone names the owner whose templates are read.
  git(s.clone, 'remote', 'set-url', 'origin', 'https://github.com/o/r.git');
  await poll();
  git(tree, 'commit', '-q', '--allow-empty', '-m', 'feat: build it');
  mkdirSync(join(tree, '.cedarloom'), { recursive: true });
  writeFileSync(join(tree, '.cedarloom', 'pull-request.json'), JSON.stringify({ title: 'feat: build it as asked', fields: { Summary: 'Builds it.' } }));
  status(jobs().find((j) => j.flow!.run === runId && j.flow!.step === 'build')!.job, { status: 'done', result: { summary: 'built', reason: null } });
  await poll();
  assert.deepEqual(stateOf(runId).steps.map((x) => [x.step, x.status]), [['build', 'running']]);
  templates('REFUSED');
  await poll();
  const refused = stateOf(runId).steps.at(-1)!;
  assert.equal(refused.status, 'failed');
  assert.match(refused.reason!, /fail the template check: could not read the templates of o\/\.github \(.*HTTP 403/);
  drop(runId);
});

test('flow runner checks gate red: a failed check waits for the pull request follow-ups, whose head the run takes and whose green checks approve it, and fails the step once the poll handed the pull request to the owner', async () => {
  const git = (dir: string, ...args: string[]) => execFileSync(gitProgram()!, ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim();
  const before = readFileSync(join(watcher, 'jobs.json'), 'utf8');
  const red = [{ name: 'test', status: 'COMPLETED', conclusion: 'FAILURE' }];
  // A run whose pull request holds its head, whose check failed; gives the run, its worktree, branch, origin and head.
  const failing = async () => {
    const s = start('checks');
    const origin = join(root, `origin-${n}`);
    gh({ origin, branch: s.branch, checks: [] });
    const runId = startFlowRun(s), tree = flowWorktree(runId);
    git(tree, 'commit', '-q', '--allow-empty', '-m', 'Change a');
    assert.equal((await advanceFlowRun(runId)).pr, 7);
    gh({ origin, branch: s.branch, checks: red });
    const state = await advanceFlowRun(runId);
    assert.deepEqual([state.status, state.steps.at(-1)!.status], ['open', 'running']);
    return { runId, tree, origin, branch: s.branch, head: git(tree, 'rev-parse', 'HEAD') };
  };
  try {
    // The poll's fix follow-up pushes a head that the gate takes, and that head's green checks approve it.
    const fixed = await failing();
    git(fixed.tree, 'commit', '-q', '--allow-empty', '-m', 'Fix the check');
    const next = git(fixed.tree, 'rev-parse', 'HEAD');
    git(fixed.tree, 'push', '-q', 'origin', `${next}:refs/heads/${fixed.branch}`);
    git(fixed.tree, 'checkout', '-q', '--detach', fixed.head);
    writeFileSync(join(watcher, 'jobs.json'), JSON.stringify([...JSON.parse(before), { job: 'fix-7', sessionProvider: 'plain', repo: 'o/r', pr: 7, followUp: true, head: fixed.head, branch: fixed.branch, started: new Date().toISOString(), handled: true, left: [next] }]));
    gh({ origin: fixed.origin, branch: fixed.branch, checks: red });
    assert.equal((await advanceFlowRun(fixed.runId)).status, 'open');
    gh({ origin: fixed.origin, branch: fixed.branch, checks: [{ name: 'test', status: 'COMPLETED', conclusion: 'SUCCESS' }] });
    const green = await advanceFlowRun(fixed.runId);
    assert.deepEqual([green.outcome, green.steps.at(-1)!.transition], ['done', 'approved']);
    // Handed to the owner, the failed check fails the step.
    const handed = await failing();
    gh({ origin: handed.origin, branch: handed.branch, checks: red, labels: [{ name: 'cl:needs-human' }] });
    const failed = await advanceFlowRun(handed.runId);
    assert.deepEqual([failed.outcome, failed.steps.at(-1)!.transition], ['failed', 'rejected']);
  } finally { writeFileSync(join(watcher, 'jobs.json'), before); }
});

test('flow run moved head recheck: a head a follow-up moved past the run\'s verdicts takes the run\'s recheck at its checks gate, or its review past flow.recheckShare, and one they still pass or one on a newer base goes on', async () => {
  const git = (dir: string, ...args: string[]) => execFileSync(gitProgram()!, ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim();
  const before = readFileSync(join(watcher, 'jobs.json'), 'utf8');
  const green = [{ name: 'test', status: 'COMPLETED', conclusion: 'SUCCESS' }];
  // Five files of 20 lines each, the first one first.
  const FILES = ['a.txt', 'b.txt', 'c.txt', 'd.txt', 'e.txt'];
  const lines = (first: string) => [first, ...Array.from({ length: 19 }, (_, i) => `line ${i}`)].join('\n') + '\n';
  // A run whose pull request holds a head its passing verdict names, then the head the watcher's follow-up left with change.
  const moved = async (change: (tree: string) => void) => {
    const s = start('rereview');
    const origin = join(root, `origin-${n}`);
    gh({ origin, branch: s.branch, checks: [] });
    const runId = startFlowRun(s), tree = flowWorktree(runId), base = git(tree, 'rev-parse', 'HEAD');
    for (const f of FILES) writeFileSync(join(tree, f), lines(f));
    git(tree, 'add', ...FILES);
    git(tree, 'commit', '-q', '-m', 'Change a');
    assert.equal((await advanceFlowRun(runId)).pr, 7);
    const head = git(tree, 'rev-parse', 'HEAD');
    appendEvent(runId, { event: 'verdict.recorded', step: 'recheck', reviewer: 'claude', verdict: 'pass', treeSha: git(tree, 'rev-parse', 'HEAD^{tree}'), baseSha: base, headSha: head, ruleHash: ruleHashOf('medium', s.config.flow.gates.medium) });
    change(tree);
    git(tree, 'commit', '-q', '--allow-empty', '-m', 'Follow-up');
    const next = git(tree, 'rev-parse', 'HEAD');
    git(tree, 'push', '-q', 'origin', `${next}:refs/heads/${s.branch}`);
    git(tree, 'checkout', '-q', '--detach', head);
    writeFileSync(join(watcher, 'jobs.json'), JSON.stringify([...JSON.parse(before), { job: `fix-${runId}`, sessionProvider: 'plain', repo: 'o/r', pr: 7, followUp: true, head, branch: s.branch, started: new Date().toISOString(), handled: true, left: [next] }]));
    gh({ origin, branch: s.branch, checks: green });
    assert.equal((await advanceFlowRun(runId)).status, 'open');
    return advanceFlowRun(runId);
  };
  try {
    const last = (state: RunState) => state.steps.map((x) => [x.step, x.status, x.transition ?? null]).slice(-2);
    // A follow-up that moved one of the five reviewed files, 20 of their 100 lines: the gate goes to the recheck, whose worker waits on
    // the moved head.
    const line = await moved((tree: string) => { writeFileSync(join(tree, 'a.txt'), lines('moved')); git(tree, 'add', 'a.txt'); });
    assert.deepEqual(last(line), [['checks', 'ok', 'findings'], ['recheck', 'running', null]]);
    // One that moved two, 40 of 100 lines, past flow.recheckShare: the gate goes to the full review.
    const rewritten = await moved((tree: string) => { for (const f of ['a.txt', 'b.txt']) writeFileSync(join(tree, f), lines('moved')); git(tree, 'add', 'a.txt', 'b.txt'); });
    assert.deepEqual(last(rewritten), [['checks', 'ok', 'retry'], ['review', 'running', null]]);
    // One that merged a main commit past the run's base, which no verdict of the run can name: the gate passes it on, and the poll's
    // review gate judges it on that base.
    const merged = await moved((tree: string) => {
      const origin = join(root, `origin-${n}`);
      writeFileSync(join(origin, 'main.txt'), lines('main'));
      git(origin, 'add', 'main.txt');
      git(origin, 'commit', '-q', '-m', 'Main');
      git(tree, 'fetch', '-q', 'origin', 'main');
      git(tree, 'merge', '-q', '--no-edit', 'FETCH_HEAD');
    });
    assert.deepEqual([merged.outcome, merged.steps.at(-1)!.transition], ['done', 'approved']);
    // A follow-up that changed nothing the verdict read: the verdict stands for the moved head, and the gate passes it on.
    const same = await moved(() => {});
    assert.deepEqual([same.outcome, same.steps.at(-1)!.transition], ['done', 'approved']);
  } finally { writeFileSync(join(watcher, 'jobs.json'), before); }
});

test('flow runner checks gate follow-up: the head the watcher\'s follow-up on the run\'s pull request left becomes the run\'s, also where it merged a main commit that skips CI, and the gate waits on its checks; a push by anyone else fails the run', async () => {
  const git = (dir: string, ...args: string[]) => execFileSync(gitProgram()!, ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim();
  const before = readFileSync(join(watcher, 'jobs.json'), 'utf8');
  // A run whose pull request holds its head, then a merge of main, which gained a commit that skips CI, and a fix pushed onto it from
  // outside the run's worktree; gives the run and both heads.
  const pushedOn = async () => {
    const s = start('checks');
    const origin = join(root, `origin-${n}`);
    gh({ origin, branch: s.branch, checks: [] });
    const runId = startFlowRun(s), tree = flowWorktree(runId);
    git(tree, 'commit', '-q', '--allow-empty', '-m', 'Change a');
    const head = git(tree, 'rev-parse', 'HEAD');
    assert.equal((await advanceFlowRun(runId)).pr, 7);
    git(origin, 'commit', '-q', '--allow-empty', '-m', 'chore(release): 1.0.0 [skip ci]');
    git(tree, 'fetch', '-q', 'origin', 'main');
    git(tree, 'merge', '-q', '--no-edit', 'FETCH_HEAD');
    git(tree, 'commit', '-q', '--allow-empty', '-m', 'Fix the checks');
    const next = git(tree, 'rev-parse', 'HEAD');
    git(tree, 'push', '-q', 'origin', `${next}:refs/heads/${s.branch}`);
    git(tree, 'checkout', '-q', '--detach', head);
    return { runId, tree, head, next, branch: s.branch, origin };
  };
  const pushes = (runId: string) => readJournal(runId).events.filter((e) => e.event === 'pr.pushed').map((e) => e.headSha);
  try {
    const { runId, tree, head, next, branch, origin } = await pushedOn();
    const followUp = { job: 'follow-up-1', sessionProvider: 'plain', repo: 'o/r', pr: 7, followUp: true, head, branch, started: new Date().toISOString() };
    writeFileSync(join(watcher, 'jobs.json'), JSON.stringify([...JSON.parse(before), followUp]));
    // While the follow-up runs the gate waits; once it ended, its head is the run's.
    let state = await advanceFlowRun(runId);
    assert.deepEqual([state.status, pushes(runId)], ['open', [head]]);
    writeFileSync(join(watcher, 'jobs.json'), JSON.stringify([...JSON.parse(before), { ...followUp, handled: true, left: [next] }]));
    state = await advanceFlowRun(runId);
    assert.deepEqual([state.status, pushes(runId), git(tree, 'rev-parse', 'HEAD')], ['open', [head, next], next]);
    gh({ origin, branch, checks: [{ name: 'test', status: 'COMPLETED', conclusion: 'SUCCESS' }] });
    state = await advanceFlowRun(runId);
    assert.deepEqual([state.outcome, state.steps.at(-1)!.transition], ['done', 'approved']);
    // A regenerate job's push is the run's too.
    const regenerated = await pushedOn();
    writeFileSync(join(watcher, 'jobs.json'), JSON.stringify([...JSON.parse(before), { ...followUp, followUp: undefined, regenerate: { base: head, files: ['a.lock'], count: '' }, head: regenerated.head, handled: true, left: [regenerated.next] }]));
    assert.deepEqual([(await advanceFlowRun(regenerated.runId)).status, pushes(regenerated.runId)], ['open', [regenerated.head, regenerated.next]]);
    // A push onto the run's pull request after the watcher's follow-up there left its head as it was is no longer the run's.
    const other = await pushedOn();
    writeFileSync(join(watcher, 'jobs.json'), JSON.stringify([...JSON.parse(before), { ...followUp, head: other.head, handled: true, left: [other.head] }]));
    const failed = await advanceFlowRun(other.runId);
    assert.equal(failed.outcome, 'failed');
    assert.match(failed.reason!, /is no longer the run's/);
  } finally { writeFileSync(join(watcher, 'jobs.json'), before); }
});

test('flow runner checks gate cut follow-up: a commit a follow-up made and pushed is the run\'s though it ended without a result and left a newer one unpushed, and so is the push of the worker that continues it; a push it only fetched fails the run', async () => {
  const before = readFileSync(join(watcher, 'jobs.json'), 'utf8');
  const pushes = (runId: string) => readJournal(runId).events.filter((e) => e.event === 'pr.pushed').map((e) => e.headSha);
  // A run whose pull request got a follow-up in a worktree of its own; work leaves that worktree, then the poll reads its failed end.
  const cut = async (work: (own: string, push: () => string) => void) => {
    const s = start('checks'), origin = join(root, `origin-${n}`);
    gh({ origin, branch: s.branch, checks: [] });
    const runId = startFlowRun(s);
    inTree(flowWorktree(runId), 'commit', '-q', '--allow-empty', '-m', 'Change a');
    assert.equal((await advanceFlowRun(runId)).pr, 7);
    const head = inTree(flowWorktree(runId), 'rev-parse', 'HEAD'), job = `cut-${n}`, own = join(root, job);
    inTree(s.clone, 'worktree', 'add', '-q', '--detach', own, head);
    const push = () => { inTree(own, 'push', '-q', 'origin', `HEAD:refs/heads/${s.branch}`); return inTree(own, 'rev-parse', 'HEAD'); };
    const end = async (id: string) => {
      status(id, { status: 'failed', result: null, reason: 'ended without a result', worktree: own });
      writeFileSync(join(watcher, 'jobs.json'), JSON.stringify([...JSON.parse(before), { job: id, sessionProvider, repo: 'o/r', pr: 7, followUp: true, head, branch: s.branch, started: new Date(Date.now() - 3_600_000).toISOString() }]));
      await poll();
      assert.equal(jobs().find((j) => j.job === id)!.handled, true);
      return advanceFlowRun(runId);
    };
    work(own, push);
    return { runId, head, own, push, origin, branch: s.branch, end, job, state: await end(job) };
  };
  try {
    let pushed = '';
    const own = await cut((tree, push) => {
      inTree(tree, 'commit', '-q', '--allow-empty', '-m', 'Fix the checks');
      pushed = push();
      inTree(tree, 'commit', '-q', '--allow-empty', '-m', 'Not pushed');
    });
    assert.deepEqual([own.state.status, pushes(own.runId)], ['open', [own.head, pushed]]);
    // The worker that continues it in its worktree keeps its start head.
    const next = own.push();
    assert.equal((await own.end(`${own.job}-2`)).status, 'open');
    assert.deepEqual(pushes(own.runId), [own.head, pushed, next]);
    const other = await cut((tree) => {
      const elsewhere = join(root, `elsewhere-${n}`);
      inTree(root, 'clone', '-q', '-b', 'cedarloom/1-x', join(root, `origin-${n}`), elsewhere);
      inTree(elsewhere, 'commit', '-q', '--allow-empty', '-m', 'Someone else');
      inTree(elsewhere, 'push', '-q', 'origin', 'HEAD');
      inTree(tree, 'fetch', '-q', 'origin');
      inTree(tree, 'checkout', '-q', '--detach', 'origin/cedarloom/1-x');
    });
    assert.equal(other.state.outcome, 'failed');
    assert.match(other.state.reason!, /is no longer the run's/);
  } finally { writeFileSync(join(watcher, 'jobs.json'), before); }
});

test('flow runner continued branch: a run of an issue whose branch is on origin starts at its head, compares with its merge base, and pushes onto it', async () => {
  const git = (dir: string, ...args: string[]) => execFileSync(gitProgram()!, ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim();
  // The run's branch on origin, which holds a commit on main's first commit; gives that commit.
  const branched = (origin: string, name: string) => {
    git(origin, 'checkout', '-q', '-b', name);
    git(origin, 'commit', '-q', '--allow-empty', '-m', 'Earlier work');
    const at = git(origin, 'rev-parse', 'HEAD');
    git(origin, 'checkout', '-q', 'main');
    return at;
  };
  // Under a sandbox, the run's own repository gets the branch's head and the base.
  const sandboxed = start('skill-look', { continues: true, sandbox: 'srt', clone: https() });
  const at = branched(sandboxed.clone.replace(/clone-(\d+)$/, 'origin-$1'), sandboxed.branch);
  const looked = startFlowRun(sandboxed), own = flowWorktree(looked);
  assert.deepEqual([git(own, 'rev-parse', 'HEAD'), git(own, 'rev-parse', 'refs/remotes/origin/main')], [at, git(sandboxed.clone, 'rev-parse', 'refs/remotes/origin/main')]);
  // A branch that holds a commit keeping CI from running holds its issue.
  const skips = start('checks', { continues: true });
  git(skips.clone.replace(/clone-(\d+)$/, 'origin-$1'), 'branch', skips.branch);
  git(skips.clone.replace(/clone-(\d+)$/, 'origin-$1'), 'checkout', '-q', skips.branch);
  git(skips.clone.replace(/clone-(\d+)$/, 'origin-$1'), 'commit', '-q', '--allow-empty', '-m', 'wip [skip ci]');
  git(skips.clone.replace(/clone-(\d+)$/, 'origin-$1'), 'checkout', '-q', 'main');
  assert.throws(() => startFlowRun(skips), /its branch cedarloom\/1-x holds commit [0-9a-f]{40}, which keeps CI from running/);
  const s = start('checks', { continues: true });
  const origin = join(root, `origin-${n}`);
  // The branch holds a commit on main's first commit, and main added a workflow since: compared with main's tip, the run would drop it,
  // a change of the checks the watcher pushes none of; compared with their merge base, it changes nothing there.
  const earlier = branched(origin, s.branch);
  mkdirSync(join(origin, '.github', 'workflows'), { recursive: true });
  writeFileSync(join(origin, '.github', 'workflows', 'ci.yml'), 'on: push\n');
  git(origin, 'add', '.github');
  git(origin, 'commit', '-q', '-m', 'two');
  gh({ origin, branch: s.branch, checks: [] });
  const runId = startFlowRun(s), tree = flowWorktree(runId);
  assert.equal(git(tree, 'rev-parse', 'HEAD'), earlier);
  git(tree, 'commit', '-q', '--allow-empty', '-m', 'Change a');
  const head = git(tree, 'rev-parse', 'HEAD');
  const state = await advanceFlowRun(runId);
  assert.deepEqual([state.status, state.pr, git(origin, 'rev-parse', `refs/heads/${s.branch}`)], ['open', 7, head]);
  drop(looked, runId);
});
