import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, lstatSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { gitProgram } from '@cedarloom/shared/git';
import { parseVerdict, type Verdict } from '@cedarloom/config/verdict';
import type { RunState } from '@cedarloom/flow/journal';
import type { Job } from '../src/common.mts';
import { installSessionProvider } from '../../shared/test/ext-provider.mts';
import { root, gh, calls, status, advanceFlowRun, flowWorktree, openFlowRuns, RERUN_ASKED, startFlowRun, stopFlowRun, resolveConfig, cycle, ruleHashOf, VERDICTS, flowEnded, inTree, watcher, n, clone, end, start, template, stateOf, drop, memory, poll, starts, jobs, startedIn, queuedTracker } from './flow-runner-env.mts';

const { acceptedVerdicts } = await import('../src/runs/changes.mts');


test('flow runner parallel: each branch runs at once, a read-only one in a side worktree at the run\'s head, and the side worktrees go with the run', async () => {
  // Two read-only script branches end in one advance.
  const scripts = startFlowRun(start('two'));
  let state = await advanceFlowRun(scripts);
  assert.deepEqual(state.steps.map((s) => [s.step, s.branchPath, s.status]).sort((a, b) => String(a).localeCompare(String(b))), [['one-check', ['both:one'], 'ok'], ['two-check', ['both:two'], 'ok']]);
  assert.deepEqual([state.outcome, existsSync(`${flowWorktree(scripts)}.w`)], ['done', false]);
  // A side worktree's folder that holds files but no repository is refused, as git there would find another one, and the run fails.
  const taken = startFlowRun(start('two'));
  mkdirSync(join(`${flowWorktree(taken)}.w`, 'branch-both.two'), { recursive: true });
  writeFileSync(join(`${flowWorktree(taken)}.w`, 'branch-both.two', 'x'), 'x');
  state = await advanceFlowRun(taken);
  assert.equal(state.outcome, 'failed');
  assert.match(state.reason!, /holds files but no repository/);
  // A writing branch's worker runs in the run's worktree, a reading one's beside it in a worktree of its own at the same head.
  const runId = startFlowRun(start('pair'));
  const tree = flowWorktree(runId);
  await advanceFlowRun(runId);
  poll();
  const trees = startedIn(runId);
  assert.equal(trees['make-step'], tree);
  assert.equal(trees['look-step'], join(`${tree}.w`, 'branch-both.look'));
  const head = (dir: string) => execFileSync(gitProgram()!, ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8' });
  assert.equal(head(trees['look-step']), head(tree));
  // One stopped at its usage limit waits while the branch beside it fills the cap, and never for the slot it holds itself.
  const config = join(root, 'config', 'cedarloom', 'cedarloom.json'), before = readFileSync(config, 'utf8');
  const continued = () => readFileSync(calls, 'utf8').split('\n').filter((l) => l.startsWith('continue ')).length;
  writeFileSync(join(watcher, 'jobs.json'), JSON.stringify(jobs().map((j) => (j.flow!.run === runId && j.flow!.step === 'look-step' ? { ...j, limited: true } : j))));
  writeFileSync(config, JSON.stringify({ ...JSON.parse(before), maxWorkers: 1 }));
  try { poll(); } finally { writeFileSync(config, before); }
  assert.equal(continued(), 0);
  poll();
  assert.equal(continued(), 1);
  for (const j of jobs().filter((x) => x.flow!.run === runId)) status(j.job, { status: 'done', result: { summary: 'done', reason: null } });
  poll();
  state = await advanceFlowRun(runId);
  assert.deepEqual([state.outcome, existsSync(`${tree}.w`), existsSync(tree)], ['escalated', false, false]);
});

test('flow runner parallel: two reviews side by side send one fix the findings of both, by reviewer', async () => {
  const review = (id: string, role: string) => ({ id, entry: `${id}-step`, steps: [
    { id: `${id}-step`, kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role, transitions: { approved: `${id}-passed`, findings: `${id}-found`, fail: `${id}-failed` } },
    end(`${id}-passed`, 'done'), end(`${id}-found`, 'findings'), end(`${id}-failed`, 'failed'),
  ] });
  template('reviews', 'reviews', [
    { id: 'reviews', kind: 'parallel', writeAccess: 'read-only', branches: [review('code', 'review'), review('security', 'securityReview')], transitions: { ok: 'left', findings: 'fix', fail: 'failed' } },
    { id: 'fix', kind: 'skill', skill: 'workflow', writeAccess: 'workspace', role: 'fix', transitions: { ok: 'left', fail: 'failed' } },
    end('left', 'escalated'), end('failed', 'failed'),
  ]);
  const runId = startFlowRun(start('reviews', { risk: 'critical' })), tree = flowWorktree(runId);
  // The change the two review.
  writeFileSync(join(tree, 'src', 'a.js'), 'y\n');
  inTree(tree, 'commit', '-q', '-am', 'fix: change it');
  await advanceFlowRun(runId);
  poll();
  const trees = startedIn(runId);
  assert.deepEqual(trees, { 'code-step': tree, 'security-step': join(`${tree}.w`, 'branch-reviews.security') });
  const git = (...args: string[]) => inTree(tree, ...args).trim();
  const at = { headSha: git('rev-parse', 'HEAD'), treeSha: git('rev-parse', 'HEAD^{tree}'), baseSha: git('merge-base', 'HEAD', 'refs/remotes/origin/main'), ruleHash: ruleHashOf('critical', resolveConfig({ project: tree, repo: 'o/r' }).flow.gates.critical) };
  appendFileSync(git('rev-parse', '--path-format=absolute', '--git-path', 'info/exclude'), `/${VERDICTS}\n`);
  for (const [step, dir] of Object.entries(trees)) {
    mkdirSync(join(dir, '.cedarloom'), { recursive: true });
    writeFileSync(join(dir, VERDICTS), `${JSON.stringify({ at: new Date().toISOString(), reviewer: `by-${step}`, round: 0, verdict: 'fail', ...at, findings: { blocking: 0, important: 1, minor: 0 }, raised: { blocking: 0, important: 1, minor: 0 }, items: [{ key: 'a'.repeat(16), id: `${step}-1`, severity: 'Important', file: 'src/a.js', line: 1, text: 'It is wrong.', taken: true }] })}\n`);
    // A later line on another head, which the run does not take.
    const none = { blocking: 0, important: 0, minor: 0 };
    appendFileSync(join(dir, VERDICTS), `${JSON.stringify({ at: new Date().toISOString(), reviewer: `by-${step}`, round: 0, verdict: 'pass', ...at, headSha: at.baseSha, findings: none, raised: none, items: [] })}\n`);
    status(jobs().find((j) => j.flow?.run === runId && j.flow.step === step)!.job, { status: 'done', result: { summary: 'reviewed', reason: null } });
  }
  poll();
  const state = await advanceFlowRun(runId);
  assert.deepEqual(state.steps.map((s) => [s.step, s.transition ?? s.status]), [['code-step', 'findings'], ['security-step', 'findings'], ['fix', 'running']]);
  poll();
  assert.equal(startedIn(runId)['fix'], tree);
  // The last line of each reviewer, which the fix reads, is the one the run took.
  const lines = readFileSync(join(tree, VERDICTS), 'utf8').trim().split('\n').map((line) => parseVerdict(line) as Verdict);
  assert.deepEqual([...new Map(lines.map((v) => [v.reviewer, [v.verdict, v.headSha, v.items?.[0]?.id]]))], [['by-code-step', ['fail', at.headSha, 'code-step-1']], ['by-security-step', ['fail', at.headSha, 'security-step-1']]]);
  stopFlowRun(runId);
});

test('flow runner parallel: a fix reads the verdicts of its own branch and of a parallel step before it, none of a branch beside it, also where two steps share an id', () => {
  const none = { blocking: 0, important: 0, minor: 0 }, sha = 'a'.repeat(40);
  const verdict = (reviewer: string, branchPath?: string[]) => ({ step: 'review', reviewer, verdict: 'fail' as const, treeSha: sha, baseSha: sha, headSha: sha, ruleHash: 'r', recordedAt: '2026-12-01T00:00:00Z', findings: none, ...(branchPath ? { branchPath } : {}) });
  const state = { verdicts: [verdict('top'), verdict('earlier', ['reviews:code']), verdict('own', ['work:one', 'inner:x']), verdict('beside', ['work:two'])] } as RunState;
  assert.deepEqual(acceptedVerdicts(state, { branchPath: ['work:one'] }).map((v) => v.reviewer), ['top', 'earlier', 'own']);
  assert.deepEqual(acceptedVerdicts(state, { branchPath: [] }).map((v) => v.reviewer), ['top', 'earlier', 'own', 'beside']);
});

test('flow runner fanOut: each target runs on its own model in a worktree of its own, under the worker cap, and the target worktrees go when the run ends or stops', async () => {
  const config = join(root, 'config', 'cedarloom', 'cedarloom.json'), before = readFileSync(config, 'utf8');
  // The workers of earlier tests' runs end first, so the cap below counts this run's alone.
  for (const j of jobs()) status(j.job, { status: 'done', result: { summary: 'done', reason: null } });
  poll();
  const runId = startFlowRun(start('fan'));
  const tree = flowWorktree(runId);
  let state = await advanceFlowRun(runId);
  assert.deepEqual(state.steps.map((s) => [s.step, s.target, s.status]), [['fan', 0, 'running'], ['fan', 1, 'running']]);
  // At a cap of one worker, one target starts and the other waits for its end.
  writeFileSync(config, JSON.stringify({ ...JSON.parse(before), maxWorkers: 1 }));
  try {
    poll();
    assert.deepEqual(Object.keys(startedIn(runId)), ['fan.t0']);
    status(jobs().find((j) => j.flow!.run === runId)!.job, { status: 'done', result: { summary: 'built', reason: null } });
    poll();
    poll();
  } finally { writeFileSync(config, before); }
  const trees = startedIn(runId);
  assert.deepEqual(trees, { 'fan.t1': join(`${tree}.w`, 'fan.1.t1') });
  assert.match(starts().at(-1)!, /--model sonnet/);
  assert.ok(existsSync(join(`${tree}.w`, 'fan.1.t0')));
  status(jobs().find((j) => j.flow!.run === runId)!.job, { status: 'done', result: { summary: 'built', reason: null } });
  poll();
  state = await advanceFlowRun(runId);
  assert.deepEqual(state.steps.map((s) => [s.step, s.target, s.transition]), [['fan', 0, 'ok'], ['fan', 1, 'ok']]);
  assert.deepEqual([state.outcome, existsSync(`${tree}.w`)], ['escalated', false]);
  // A run stopped while its targets run stops their workers and removes their worktrees.
  const stopped = startFlowRun(start('fan'));
  await advanceFlowRun(stopped);
  poll();
  const live = jobs().filter((j) => j.flow!.run === stopped).map((j) => j.job).sort();
  assert.equal(live.length, 2);
  stopFlowRun(stopped);
  assert.deepEqual([stateOf(stopped).outcome, existsSync(`${flowWorktree(stopped)}.w`)], ['stopped', false]);
  assert.deepEqual(readFileSync(calls, 'utf8').split('\n').filter((l) => l.startsWith('stop ')).map((l) => l.split(' ')[1]!).filter((j) => live.includes(j)).sort(), live);
  // Under a sandbox, a target's worktree is a repository of its own at the run worktree's head.
  const dir = clone(), url = `https://git.example.invalid/o/r-${n}.git`;
  execFileSync(gitProgram()!, ['-C', dir, 'remote', 'set-url', 'origin', url]);
  appendFileSync(join(root, '.gitconfig'), `[url "${join(root, `origin-${n}`)}"]\n\tinsteadOf = ${url}\n`);
  const own = startFlowRun(start('fan', { sandbox: 'srt', clone: dir }));
  await advanceFlowRun(own);
  const side = join(`${flowWorktree(own)}.w`, 'fan.1.t0'), head = (at: string) => execFileSync(gitProgram()!, ['-C', at, 'rev-parse', 'HEAD'], { encoding: 'utf8' });
  assert.ok(lstatSync(join(side, '.git')).isDirectory());
  assert.equal(head(side), head(flowWorktree(own)));
  stopFlowRun(own);
});

test('flow runner merge: a merge gets the targets that ended well in its worktree, a pick moves the run\'s head to the one it names, and a pick of another fails', async () => {
  for (const j of jobs()) status(j.job, { status: 'done', result: { summary: 'done', reason: null } });
  poll();
  const git = (dir: string, ...args: string[]) => execFileSync(gitProgram()!, ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim();
  // Each target commits a file of its own in its worktree; target 0 then fails and target 1 ends well, and the merge's worker starts in
  // the run's worktree.
  const fanned = async (id: string, extra: object = {}, before: (tree: string) => void = () => {}) => {
    const runId = startFlowRun(start(id, extra)), tree = flowWorktree(runId);
    await advanceFlowRun(runId);
    poll();
    const heads = [0, 1].map((i) => {
      const side = join(`${tree}.w`, `fan.1.t${i}`);
      writeFileSync(join(side, `t${i}.md`), `${i}\n`);
      git(side, 'add', '.');
      git(side, 'commit', '-q', '-m', `t${i}`);
      return git(side, 'rev-parse', 'HEAD');
    });
    const byTarget = Object.fromEntries(jobs().filter((j) => j.flow!.run === runId).map((j) => [j.flow!.target, j.job]));
    status(byTarget[0], { status: 'done', result: { summary: null, reason: 'no luck' } });
    status(byTarget[1], { status: 'done', result: { summary: 'built', reason: null } });
    poll();
    before(tree);
    await advanceFlowRun(runId);
    poll();
    return { runId, tree, heads };
  };
  const ended = (runId: string, step: string) => stateOf(runId).steps.find((s) => s.step === step && s.status !== 'running');
  const pick = await fanned('fan-pick');
  assert.equal(git(pick.tree, 'rev-parse', 'refs/worktree/cedarloom/pick/1/t1'), pick.heads[1]);
  assert.throws(() => git(pick.tree, 'rev-parse', '--verify', '-q', 'refs/worktree/cedarloom/pick/1/t0'));
  assert.equal(startedIn(pick.runId)['pick'], pick.tree);
  // Its worker picks target 1: a watcher just started records the step's end with it and moves the run's head there, and the run's
  // advance replays the pick and ends.
  status(jobs().find((j) => j.flow!.run === pick.runId)!.job, { status: 'done', result: { summary: 'picked', reason: null, selectedIndex: 1 } });
  poll();
  assert.deepEqual([ended(pick.runId, 'pick')!.transition, ended(pick.runId, 'pick')!.selectedIndex, git(pick.tree, 'rev-parse', 'HEAD')], ['ok', 1, pick.heads[1]]);
  const picked = await advanceFlowRun(pick.runId);
  assert.deepEqual([picked.status, picked.outcome, picked.steps.at(-1)!.step], ['ended', 'escalated', 'pick']);
  // A read-only pick names its target and moves nothing.
  const look = await fanned('fan-look');
  status(jobs().find((j) => j.flow!.run === look.runId)!.job, { status: 'done', result: { summary: 'picked', reason: null, selectedIndex: 1 } });
  poll();
  assert.deepEqual([ended(look.runId, 'look')!.transition, ended(look.runId, 'look')!.selectedIndex], ['ok', 1]);
  assert.notEqual(git(look.tree, 'rev-parse', 'HEAD'), look.heads[1]);
  stopFlowRun(look.runId);
  // A pick of a target that failed fails the merge, and the run.
  const wrong = await fanned('fan-pick');
  status(jobs().find((j) => j.flow!.run === wrong.runId)!.job, { status: 'done', result: { summary: 'picked', reason: null, selectedIndex: 0 } });
  poll();
  assert.deepEqual([ended(wrong.runId, 'pick')!.transition, ended(wrong.runId, 'pick')!.selectedIndex, (await advanceFlowRun(wrong.runId)).outcome], ['fail', undefined, 'failed']);
  assert.match(ended(wrong.runId, 'pick')!.reason!, /picked 0, which names no target that ended well \(1\)/);
  // A combine's worker commits the targets' work in the run's worktree; its end names no pick.
  const combine = await fanned('fan-combine');
  git(combine.tree, 'cherry-pick', 'refs/worktree/cedarloom/combine/1/t1');
  status(jobs().find((j) => j.flow!.run === combine.runId)!.job, { status: 'done', result: { summary: 'combined', reason: null } });
  poll();
  assert.deepEqual([ended(combine.runId, 'combine')!.transition, ended(combine.runId, 'combine')!.selectedIndex, (await advanceFlowRun(combine.runId)).outcome], ['ok', undefined, 'escalated']);
  // Under a sandbox, the targets come from worktrees that are repositories of their own; one whose git folder links to another
  // repository's objects is refused, and the run fails.
  const sandboxed = () => {
    const dir = clone(), url = `https://git.example.invalid/o/r-${n}.git`;
    execFileSync(gitProgram()!, ['-C', dir, 'remote', 'set-url', 'origin', url]);
    appendFileSync(join(root, '.gitconfig'), `[url "${join(root, `origin-${n}`)}"]\n\tinsteadOf = ${url}\n`);
    return { sandbox: 'srt', clone: dir };
  };
  const own = await fanned('fan-combine', sandboxed());
  assert.equal(git(own.tree, 'rev-parse', 'refs/worktree/cedarloom/combine/1/t1'), own.heads[1]);
  drop(own.runId);
  const borrowed = await fanned('fan-combine', sandboxed(), (tree: string) => {
    const pack = join(`${tree}.w`, 'fan.1.t1', '.git', 'objects', 'pack');
    rmSync(pack, { recursive: true });
    symlinkSync(join(root, 'origin-1', '.git', 'objects', 'pack'), pack);
  });
  assert.equal(stateOf(borrowed.runId).outcome, 'failed');
  assert.match(stateOf(borrowed.runId).reason!, /^side worktree \S+\.w\/fan\.1\.t1 could reach another repository: its \.git holds a link, objects\/pack$/);
});

test('flow run outside tracker: a queued issue of an outside tracker starts a flow run that reads, labels and comments on it there and names it in its pull request, whose merge closes it, and its run keeps its queue entry', async () => {
  const config = join(root, 'config', 'cedarloom', 'cedarloom.json'), before = readFileSync(config, 'utf8');
  const queueFile = join(watcher, 'queue.json');
  const { dir, origin, issue, answers, done } = queuedTracker();
  try {
    writeFileSync(config, JSON.stringify({ ...JSON.parse(before), trustedAuthors: ['me'], sandbox: 'none', providers: { issueMap: { 'o/tracker': { issues: 'github', repo: 'o/r' } } }, watch: { repos: { 'o/r': { path: dir, workMode: 'build' } } }, flow: { select: [{ when: {}, template: 'checks' }] } }));
    writeFileSync(queueFile, JSON.stringify(['o/tracker#5']));
    gh({ answers });
    const lines: string[] = [];
    const log = console.log;
    console.log = (l: unknown) => lines.push(String(l));
    try { cycle(memory()); } finally { console.log = log; }
    const runId = lines.join('\n').match(/o\/tracker#5: flow run (\S+) of checks started/)?.[1];
    assert.ok(runId, lines.join('\n'));
    const started = stateOf(runId);
    assert.deepEqual([started.repo, started.tracker, started.key, started.queued, started.taskKeys], ['o/r', 'o/tracker', false, true, ['o/tracker#5']]);
    const calls = () => readFileSync(join(root, 'gh.log'), 'utf8');
    assert.match(calls(), /^api -X POST repos\/o\/tracker\/issues\/5\/labels -f labels\[\]=cl:session$/m);
    assert.doesNotMatch(calls(), /o\/r\/issues\/5\b|issue \w+ 5 -R o\/r\b/);
    // Its build commits; the checks gate opens its pull request, which names the tracker's issue, and approves on green checks.
    execFileSync(gitProgram()!, ['-C', flowWorktree(runId), '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'feat: build it']);
    gh({ origin, branch: started.branch, checks: [{ name: 'test', status: 'COMPLETED', conclusion: 'SUCCESS' }], answers });
    let state = started;
    for (let i = 0; i < 3 && state.status !== 'ended'; i++) state = await advanceFlowRun(runId, { ended: flowEnded });
    assert.deepEqual([state.outcome, state.pr], ['done', 7]);
    assert.match(readFileSync(join(root, 'pr-body.md'), 'utf8'), /^o\/tracker#5$/m);
    assert.match(calls(), /^api -X DELETE repos\/o\/tracker\/issues\/5\/labels\/cl%3Asession$/m);
    assert.deepEqual(JSON.parse(readFileSync(queueFile, 'utf8')), ['o/tracker#5']);
    // Its merge closes the tracker's issue with a comment; the queue's next read finds it closed and starts nothing.
    const closed = { ...issue, state: 'CLOSED' };
    gh({ origin, branch: started.branch, state: 'MERGED', answers: [['issue view 5 -R o/tracker', { state: 'OPEN', stateReason: null, title: 'Issue 5', body: issue.body, labels: [], milestone: null, createdAt: issue.createdAt, updatedAt: issue.updatedAt }], ['closedByPullRequestsReferences', { data: { repository: { issue: closed } } }], ...answers] });
    poll();
    assert.match(calls(), /^issue close 5 -R o\/tracker --reason completed --comment .*https:\/\/github\.com\/o\/r\/pull\/7/m);
    // The watcher keeps the close on disk, so one restarted closes no reopened issue again.
    assert.deepEqual(JSON.parse(readFileSync(join(watcher, 'outside-closed.json'), 'utf8')), [runId]);
    assert.equal(openFlowRuns().filter((r) => r.tracker === 'o/tracker').length, 0);
  } finally {
    writeFileSync(config, before);
    done();
    rmSync(queueFile, { force: true });
  }
});

test('flow run build start: a build step of a small issue starts on the model a build worker of the issue gets, critical work and a retry on the class\'s candidates; a run whose worker failed outside its work without a pull request is retried once', async () => {
  const config = join(root, 'config', 'cedarloom', 'cedarloom.json'), before = readFileSync(config, 'utf8');
  const small = '**Goal:** Build it.\n\n**Done when:**\n- It builds. Check: `true`\n\n**Size:** S\n';
  const models = { build: [{ agent: 'claude', model: 'opus', effort: 'high' }, { agent: 'claude', model: 'sonnet', effort: 'high', size: 'S', bench: 'default suite, 2026-12-01' }] };
  try {
    writeFileSync(config, JSON.stringify({ ...JSON.parse(before), models }));
    gh({});
    const modelOf = async (extra: object) => {
      const runId = startFlowRun(start('sized', { body: small, ...extra }));
      await advanceFlowRun(runId);
      poll();
      const line = starts().at(-1);
      drop(runId);
      return line!.match(/--model (\S+)/)?.[1];
    };
    assert.deepEqual([await modelOf({}), await modelOf({ retry: true }), await modelOf({ risk: 'critical' })], ['sonnet', 'opus', 'opus']);
    // A worker that ends failed without a result file fails its run, which has no pull request: at autonomy medium, its issue gets its ready
    // label again and the retry comment, once.
    writeFileSync(config, JSON.stringify({ ...JSON.parse(before), models, watch: { repos: { 'o/r': { ...JSON.parse(before).watch.repos['o/r'], autonomy: { level: 'medium' } } } } }));
    gh({ autonomy: { level: 'medium' }, answers: [['closedByPullRequestsReferences', { data: { repository: { issue: { state: 'OPEN', title: 'x', createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z', body: small, labels: { nodes: [] }, closedByPullRequestsReferences: { nodes: [] } } } } }]] });
    const failing = async () => {
      const runId = startFlowRun(start('sized', { body: small }));
      await advanceFlowRun(runId);
      poll();
      status(jobs().find((j) => j.flow?.run === runId)!.job, { status: 'failed', result: null });
      poll();
      return advanceFlowRun(runId, { ended: flowEnded });
    };
    const failed = await failing();
    assert.deepEqual([failed.outcome, failed.steps.at(-1)!.failure], ['failed', 'ended without a result file']);
    const calls = readFileSync(join(root, 'gh.log'), 'utf8');
    assert.match(calls, /^api -X POST repos\/o\/r\/issues\/1\/labels -f labels\[\]=cl:ready-for-agent$/m);
    assert.match(calls, /^issue comment 1 -R o\/r --body-file -$/m);
    assert.doesNotMatch(calls, /labels\[\]=cl:needs-human/);
    drop(failed.runId);
  } finally {
    writeFileSync(config, before);
  }
});

test('flow runner rerun: a writing step\'s worker that asks for a rerun fails its step with the reason a red fix\'s end reads as its ask; a read-only step\'s, and a worker\'s own reason that starts so, do not', async () => {
  const reasonOf = async (id: string, result: object) => {
    const runId = startFlowRun(start(id));
    try {
      await advanceFlowRun(runId);
      poll();
      const job = jobs().find((j) => j.flow?.run === runId);
      status(job!.job, { status: 'done', result: { summary: 'none', reason: null, question: null, ...result } });
      poll();
      return stateOf(runId).steps[0]?.reason ?? '';
    } finally { drop(runId); }
  };
  assert.equal(await reasonOf('skill-build', { rerun: 'the runner lost its network' }), `${RERUN_ASKED}the runner lost its network`);
  assert.ok(!(await reasonOf('skill-look', { rerun: 'the runner lost its network' })).startsWith(RERUN_ASKED));
  assert.ok(!(await reasonOf('skill-build', { reason: `${RERUN_ASKED}no cause` })).startsWith(RERUN_ASKED));
});

test('alert flow run: an open alert with a patched version, also one alerts.json gives to a holder that is gone, starts a flow run whose build step carries its task, a second poll starts nothing more for it, and its checks gate opens its pull request', async () => {
  const config = join(root, 'config', 'cedarloom', 'cedarloom.json'), before = readFileSync(config, 'utf8'), alertsFile = join(watcher, 'alerts.json');
  const { dir, origin, answers, done } = queuedTracker();
  // gh's answer to the open Dependabot alerts read, as its --jq gives it.
  const alert = { number: 7, severity: 'high', ecosystem: 'npm', package: 'lodash', manifest: 'package.json', patched: '4.17.21', createdAt: '2026-12-01T00:00:00Z' };
  // Dependabot is on and could make no fix.
  const alerting = [['vulnerabilityAlerts', { number: 7, dependabotUpdate: { error: { errorType: 'security_update_not_possible' }, pullRequest: null } }], ['automated-security-fixes', { enabled: true, paused: false }], ...answers, ['dependabot/alerts', `HTTP/2.0 200 OK\r\n\r\n1\n${JSON.stringify(alert)}`]];
  const lines: string[] = [];
  const logged = () => {
    const log = console.log;
    console.log = (l: unknown) => lines.push(String(l));
    try { cycle(memory()); } finally { console.log = log; }
  };
  try {
    writeFileSync(config, JSON.stringify({ ...JSON.parse(before), sandbox: 'none', watch: { repos: { 'o/r': { path: dir, workMode: 'build' } } }, flow: { select: [{ when: {}, template: 'builtin/implement' }], triggers: { alerts: { enabled: true, flow: 'alert-fix' } } } }));
    gh({ answers: alerting });
    // A worker no job or run lists any more, which ended without a pull request or an owner issue, holds the alert no longer.
    writeFileSync(alertsFile, JSON.stringify({ 'o/r dependabot-7-fix': { job: 'gone-worker' } }));
    logged();
    const runId = lines.join('\n').match(/fix flow run (\S+) of alert-fix started for #7 on cedarloom\/dependabot-7, as Dependabot reports security_update_not_possible$/m)?.[1];
    assert.ok(runId, lines.join('\n'));
    assert.deepEqual(JSON.parse(readFileSync(alertsFile, 'utf8')), { 'o/r dependabot-7-fix': { job: runId } });
    // The run's build step starts its worker with the task; the next poll reads the alert again and starts no other fix.
    await advanceFlowRun(runId, { ended: flowEnded });
    lines.length = 0;
    logged();
    assert.doesNotMatch(lines.join('\n'), /fix (flow run|worker) .*started/);
    const [build] = jobs().filter((j) => j.flow?.run === runId);
    assert.equal(build!.flow!.step, 'build');
    assert.match(readFileSync(join(root, `brief-${build!.job}`), 'utf8'), /^Task: [^\n]*\n\n# Security fix: `lodash` in `package.json`\n/m);
    // It ends; its checks gate opens its pull request, which closes no issue.
    status(build!.job, { status: 'done', result: { summary: 'built', reason: null } });
    gh({ origin, branch: stateOf(runId).branch, checks: [{ name: 'test', status: 'COMPLETED', conclusion: 'SUCCESS' }], answers: alerting });
    logged();
    // A commit after the read-only step, which the gate pushes.
    execFileSync(gitProgram()!, ['-C', flowWorktree(runId), '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'fix(deps): bump lodash in package.json']);
    let state = stateOf(runId);
    for (let i = 0; i < 3 && state.status === 'open'; i++) state = await advanceFlowRun(runId, { ended: flowEnded });
    assert.deepEqual([state.pr, state.outcome], [7, 'done']);
    assert.doesNotMatch(readFileSync(join(root, 'pr-body.md'), 'utf8'), /^(Closes|Fixes|Resolves)\b/im);
  } finally {
    done();
    writeFileSync(config, before);
    rmSync(alertsFile, { force: true });
  }
});

test('alert flow run stale: a run without an issue, as an alert fix\'s, goes on past builtin/implement-review\'s stale check, which reads none', async () => {
  const runId = startFlowRun(start('builtin/implement-review', { issue: null, taskKeys: [], alerts: ['o/r dependabot-7-fix'], body: '# Security fix\n', risk: 'critical', step: 'stale' }));
  const state = await advanceFlowRun(runId);
  assert.deepEqual(state.steps[0] && [state.steps[0].step, state.steps[0].status, state.steps[0].transition], ['stale', 'ok', 'ok']);
  stopFlowRun(runId);
});

test('alert flow run ready: a run without an issue, as an alert or red fix\'s, goes on past builtin/implement-review\'s ready check, as its text is the watcher\'s own and no ticket', async () => {
  const runId = startFlowRun(start('builtin/implement-review', { issue: null, taskKeys: [], alerts: ['o/r dependabot-8-fix'], body: '# Security fix\n', risk: 'critical' }));
  const state = await advanceFlowRun(runId);
  assert.deepEqual(state.steps[0] && [state.steps[0].step, state.steps[0].status, state.steps[0].transition], ['ready', 'ok', 'ok']);
  if (state.status !== 'ended') stopFlowRun(runId);
});

test('flow run without worktrees: a session provider without the worktree capability hands each step the run\'s head on a branch of its own, whose pushed work the run takes, and a build on candidates of a model server alone runs in the run\'s worktree; each run builds, reviews and opens its pull request', async () => {
  const config = join(root, 'config', 'cedarloom', 'cedarloom.json'), before = readFileSync(config, 'utf8');
  const git = (dir: string, ...args: string[]) => execFileSync(gitProgram()!, ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim();
  // A provider that takes no --worktree: its start clones the branch it is given from the origin the file hand-origin names.
  const flat = installSessionProvider(`import { appendFileSync, copyFileSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
const args = process.argv.slice(2), file = (name) => ${JSON.stringify(root)} + '/' + name, at = (name) => args[args.indexOf(name) + 1];
if (args[0] === 'start') {
  appendFileSync(${JSON.stringify(calls)}, args.join(' ') + '\\n');
  const job = 'hand-' + readFileSync(${JSON.stringify(calls)}, 'utf8').split('\\n').filter(Boolean).length, dir = file(job + '-tree');
  execFileSync(${JSON.stringify(gitProgram())}, ['clone', '-q', '--branch', at('--branch'), readFileSync(file('hand-origin'), 'utf8'), dir]);
  copyFileSync(at('--brief-file'), file('brief-' + job));
  console.log(JSON.stringify({ job, worktree: dir }));
} else {
  let s = { status: 'running', result: null };
  try { s = JSON.parse(readFileSync(file('status-' + args[1] + '.json'), 'utf8')); } catch {}
  console.log(JSON.stringify(args[0] === 'capabilities' ? { permissionMode: true, plugins: false, worktreesBesideClone: false, terminalCommand: false, needsYou: false, limit: false, link: false, account: false, worktree: false }
    : args[0] === 'status' ? { job: args[1], ...s } : args[0] === 'cleanup' ? { job: args[1], removed: true } : { job: args[1], stopped: true }));
}
`, { id: 'flat-session' });
  const body = '**Goal:** Build it.\n\n**Done when:**\n- It builds. Check: `true`\n';
  const fields = { summary: 'Builds it.', changes: [{ before: 'It did not build.', after: 'It builds.' }], closes: ['o/r#1'], done: [{ status: 'met', item: 'It builds', evidence: '`true` passes' }], risk: 'Low: one file, a revert undoes it.', merge: ['Alignment: low - as the issue asks.', 'Impact: low - one file.', 'Verification: low - tested.', 'Door: two-way - a revert undoes it.', 'Error detection: low - tests fail.'] };
  // Each step's worker works where work names it and pushes where it was handed a branch; gives the run's state at its end.
  const through = async (runId: string, origin: string, work: (job: Job | undefined) => string) => {
    const tree = flowWorktree(runId), step = (id: string) => jobs().find((j) => j.flow?.run === runId && j.flow.step === id);
    const build = step('build'), dir = work(build);
    writeFileSync(join(dir, 'b.js'), 'x\n');
    git(dir, 'add', 'b.js');
    git(dir, 'commit', '-q', '-m', 'feat: build it');
    mkdirSync(join(dir, '.cedarloom'), { recursive: true });
    writeFileSync(join(dir, '.cedarloom', 'pull-request.json'), JSON.stringify({ title: 'feat: build it as asked', fields }));
    if (build!.flow!.handOff) git(dir, 'push', '-q', 'origin', `HEAD:refs/heads/${build!.flow!.handOff.branch}`);
    const built = git(dir, 'rev-parse', 'HEAD');
    status(build!.job, { status: 'done', result: { summary: 'built', reason: null } });
    poll();
    await advanceFlowRun(runId);
    assert.equal(git(tree, 'rev-parse', 'HEAD'), built);
    poll();
    const review = step('review'), looked = work(review);
    const at = { headSha: built, treeSha: git(tree, 'rev-parse', 'HEAD^{tree}'), baseSha: git(tree, 'merge-base', 'HEAD', 'refs/remotes/origin/main'), ruleHash: ruleHashOf('medium', resolveConfig({ project: tree, repo: 'o/r' }).flow.gates.medium) };
    // A provider's start in the run's worktree keeps the verdicts file out of its changes, as worker-files.mts EXCLUDED does.
    if (looked === tree) appendFileSync(git(tree, 'rev-parse', '--path-format=absolute', '--git-path', 'info/exclude'), `/${VERDICTS}\n`);
    mkdirSync(join(looked, '.cedarloom'), { recursive: true });
    writeFileSync(join(looked, VERDICTS), ['a', 'b'].map((reviewer) => JSON.stringify({ at: new Date().toISOString(), reviewer, round: 0, verdict: 'pass', ...at, findings: { blocking: 0, important: 0, minor: 0 }, raised: { blocking: 0, important: 0, minor: 0 }, items: [] })).join('\n') + '\n');
    status(review!.job, { status: 'done', result: { summary: 'reviewed', reason: null } });
    poll();
    let state = stateOf(runId);
    for (let i = 0; i < 4 && state.status === 'open'; i++) state = await advanceFlowRun(runId, { ended: flowEnded });
    assert.deepEqual([state.verdicts.map((v) => [v.step, v.reviewer, v.verdict]), state.pr, state.outcome], [[['review', 'a', 'pass'], ['review', 'b', 'pass']], 7, 'escalated']);
    // A repository without a template gets the pr kind, whose fields take lists.
    assert.match(readFileSync(join(root, 'pr-body.md'), 'utf8'), /^\| It did not build\. \| It builds\. \|$/m);
    assert.equal(git(origin, 'rev-parse', `refs/heads/${state.branch}`), built);
    return state;
  };
  try {
    // A provider without the worktree capability: each step starts on the run's hand-off branch, which holds the run's head, and the
    // branch goes once the step's end took its work.
    writeFileSync(config, JSON.stringify({ ...JSON.parse(before), session: flat }));
    const s = start('handed', { body }), origin = join(root, `origin-${n}`);
    writeFileSync(join(root, 'hand-origin'), origin);
    gh({ origin, branch: s.branch, checks: [{ name: 'test', status: 'COMPLETED', conclusion: 'SUCCESS' }] });
    const runId = startFlowRun(s);
    await advanceFlowRun(runId);
    poll();
    const handOff = `cedarloom/hand-off/${runId}`;
    const handed = (job: Job | undefined) => {
      assert.deepEqual([job!.flow!.handOff, starts().at(-1)!.includes(`--branch ${handOff} `), starts().at(-1)!.includes('--worktree')], [{ branch: handOff, head: git(flowWorktree(runId), 'rev-parse', 'HEAD') }, true, false]);
      return job!.worktree!;
    };
    assert.match(readFileSync(join(root, `brief-${jobs().find((j) => j.flow?.run === runId)!.job}`), 'utf8'), new RegExp(`git push origin HEAD:refs/heads/${handOff}\``));
    await through(runId, origin, handed);
    assert.equal(execFileSync(gitProgram()!, ['-C', origin, 'branch', '--list', 'cedarloom/hand-off/*'], { encoding: 'utf8' }), '');
    drop(runId);
    // A pushed head that tracks the verdicts file, by a name a case-insensitive checkout gives it, is not taken, as a later hand-off
    // review's copy would start with its lines.
    const f = start('handed', { body }), forgedOrigin = join(root, `origin-${n}`);
    writeFileSync(join(root, 'hand-origin'), forgedOrigin);
    gh({ origin: forgedOrigin, branch: f.branch, checks: [] });
    const forged = startFlowRun(f);
    await advanceFlowRun(forged);
    poll();
    const build = jobs().find((j) => j.flow?.run === forged);
    const blob = execFileSync(gitProgram()!, ['-C', build!.worktree!, 'hash-object', '-w', '--stdin'], { input: '{}\n', encoding: 'utf8' }).trim();
    git(build!.worktree!, 'update-index', '--add', '--cacheinfo', `100644,${blob},.CedarLoom/Verdict\u017f.jsonl`);
    git(build!.worktree!, 'commit', '-q', '-m', 'feat: build it');
    git(build!.worktree!, 'push', '-q', 'origin', `HEAD:refs/heads/${build!.flow!.handOff!.branch}`);
    status(build!.job, { status: 'done', result: { summary: 'built', reason: null } });
    poll();
    const ended = await advanceFlowRun(forged);
    assert.deepEqual([ended.steps[0]!.status, ended.outcome], ['failed', 'failed']);
    assert.match(ended.steps[0]!.reason!, /tracks \.CedarLoom\/Verdict\u017f\.jsonl/);
    const kept = (clone: string, run: string) => git(clone, 'for-each-ref', '--format=%(objectname)', `refs/heads/cedarloom/kept/${run}*`);
    assert.equal(kept(f.clone, forged), git(build!.worktree!, 'rev-parse', 'HEAD'));
    drop(forged);
    // A run cancelled before a step landed what its worker pushed keeps it too, and the branch goes.
    const c = start('handed', { body }), cancelledOrigin = join(root, `origin-${n}`);
    writeFileSync(join(root, 'hand-origin'), cancelledOrigin);
    gh({ origin: cancelledOrigin, branch: c.branch, checks: [] });
    const cancelled = startFlowRun(c);
    await advanceFlowRun(cancelled);
    poll();
    const pushed = jobs().find((j) => j.flow?.run === cancelled)!;
    git(pushed.worktree!, 'commit', '-q', '--allow-empty', '-m', 'feat: build it');
    git(pushed.worktree!, 'push', '-q', 'origin', `HEAD:refs/heads/${pushed.flow!.handOff!.branch}`);
    stopFlowRun(cancelled);
    assert.deepEqual([kept(c.clone, cancelled), git(cancelledOrigin, 'branch', '--list', 'cedarloom/hand-off/*'), existsSync(flowWorktree(cancelled))], [git(pushed.worktree!, 'rev-parse', 'HEAD'), '', false]);
    drop(cancelled);
    // A writing branch and the one beside it push to one branch, so they take turns and the commit of the first stays.
    const b = start('pair', { body }), pairOrigin = join(root, `origin-${n}`);
    writeFileSync(join(root, 'hand-origin'), pairOrigin);
    const pair = startFlowRun(b), of = () => jobs().filter((j) => j.flow?.run === pair);
    await advanceFlowRun(pair);
    poll();
    poll();
    assert.deepEqual(of().map((j) => j.flow!.step), ['make-step']);
    const [make] = of();
    git(make!.worktree!, 'commit', '-q', '--allow-empty', '-m', 'feat: build it');
    git(make!.worktree!, 'push', '-q', 'origin', `HEAD:refs/heads/${make!.flow!.handOff!.branch}`);
    const made = git(make!.worktree!, 'rev-parse', 'HEAD');
    status(make!.job, { status: 'done', result: { summary: 'built', reason: null } });
    poll();
    await advanceFlowRun(pair);
    poll();
    assert.deepEqual([git(flowWorktree(pair), 'rev-parse', 'HEAD'), of().find((j) => j.flow!.step === 'look-step')?.flow!.handOff!.head], [made, made]);
    stopFlowRun(pair);
    drop(pair);
  } finally { writeFileSync(config, before); }
  // Build candidates all of a model server's: the build step takes the server, which answers, in the run's worktree.
  const gpu = installSessionProvider(`console.log(JSON.stringify(process.argv[2] === 'status' ? { state: 'up', model: 'Qwen/Qwen3.8-27B-FP8' } : { stopped: true }));`, { id: 'gpu-ext', provider: 'vllm', capability: 'model' });
  try {
    writeFileSync(config, JSON.stringify({ ...JSON.parse(before), modelServers: { gpu }, models: { build: { medium: [{ agent: 'opencode', model: 'gpu/Qwen/Qwen3.8-27B-FP8' }] } } }));
    const s = start('handed', { body }), origin = join(root, `origin-${n}`);
    gh({ origin, branch: s.branch, checks: [{ name: 'test', status: 'COMPLETED', conclusion: 'SUCCESS' }] });
    const runId = startFlowRun(s);
    await advanceFlowRun(runId);
    poll();
    const build = jobs().find((j) => j.flow?.run === runId);
    assert.deepEqual([build!.model, starts().at(-1)!.includes(`--worktree ${flowWorktree(runId)} `)], ['gpu/Qwen/Qwen3.8-27B-FP8', true]);
    await through(runId, origin, () => flowWorktree(runId));
    drop(runId);
  } finally { writeFileSync(config, before); }
});

test('a build list with a skipped candidate starts its worker on the next one, and a list of skipped ones alone starts none', async () => {
  const config = join(root, 'config', 'cedarloom', 'cedarloom.json'), before = readFileSync(config, 'utf8');
  const skipped = { agent: 'opencode', model: 'colab/Qwen/Qwen3.8-27B-FP8' };
  // The models of the build workers a run starts on medium.
  const built = async (medium: object[]) => {
    writeFileSync(config, JSON.stringify({ ...JSON.parse(before), models: { build: { medium } } }));
    const runId = startFlowRun(start('handed'));
    await advanceFlowRun(runId);
    poll();
    const models = jobs().filter((j) => j.flow?.run === runId).map((j) => j.model);
    drop(runId);
    return models;
  };
  try {
    assert.deepEqual(await built([skipped, { agent: 'claude', model: 'sonnet', effort: 'medium' }]), ['sonnet']);
    assert.deepEqual(await built([skipped]), []);
  } finally { writeFileSync(config, before); }
});
