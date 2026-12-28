import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { gitProgram } from '@cedarloom/shared/git';
import { installSessionProvider } from '../../shared/test/ext-provider.mts';
import { retryCommand } from '../src/commands/retry.mts';
import { retryOf } from '../src/records/retries.mts';
import { root, advanceFlowRun, drop, flowEnded, flowWorktree, gh, inTree, jobs, keptAt, loose, n, poll, start, startFlowRun, stateOf, status, stopFlowRun, watcher } from './flow-runner-env.mts';

test('an ended flow run keeps its worktrees while the stop of one of its workers fails, and a later poll stops it and removes them', async () => {
  // A session provider whose stop fails while the file stuck exists, then stops one worker and finds the other's job folder gone.
  const stuck = join(root, 'stuck'), stopped = join(root, 'stopped');
  const provider = installSessionProvider(`import { existsSync, writeFileSync } from 'node:fs';
const [sub, job] = process.argv.slice(2);
if (sub === 'stop' && existsSync(${JSON.stringify(stuck)})) { console.error('a process still runs'); process.exit(4); }
if (sub === 'stop' && existsSync(${JSON.stringify(stopped)})) { console.error("ENOENT: no such file or directory, open '/jobs/" + job + "/job.json'"); process.exit(2); }
if (sub === 'stop') writeFileSync(${JSON.stringify(stopped)}, job);
console.log(JSON.stringify(sub === 'status' ? { job, status: existsSync(${JSON.stringify(stopped)}) ? 'failed' : 'running', result: null } : sub === 'stop' ? { job, stopped: true } : { job, removed: true }));
`, { id: 'stuck-session' });
  const runId = startFlowRun(start('fan')), tree = flowWorktree(runId), folders = () => [tree, `${tree}.w`, `${tree}.out`].map((folder) => existsSync(folder));
  await advanceFlowRun(runId);
  await poll();
  assert.equal(jobs().filter((j) => j.flow?.run === runId).length, 2);
  writeFileSync(join(watcher, 'jobs.json'), JSON.stringify(jobs().map((j) => (j.flow?.run === runId ? { ...j, sessionProvider: provider } : j))));
  mkdirSync(`${tree}.out`, { recursive: true });
  writeFileSync(stuck, '');
  stopFlowRun(runId);
  assert.deepEqual([stateOf(runId).outcome, ...folders()], ['stopped', true, true, true]);
  await poll();
  assert.deepEqual(folders(), [true, true, true]);
  rmSync(stuck);
  await poll();
  assert.deepEqual([existsSync(stopped), ...folders()], [true, false, false, false]);
});

test('an ended flow run whose commits cannot be kept keeps its worktree, and a later poll keeps them and removes it', async () => {
  const { runId, tree, clone, head } = loose('checks'), ref = `refs/heads/cedarloom/kept/${runId}`, lock = join(clone, '.git', `${ref}.lock`);
  mkdirSync(dirname(lock), { recursive: true });
  writeFileSync(lock, '');
  stopFlowRun(runId);
  assert.deepEqual([stateOf(runId).outcome, inTree(tree, 'rev-parse', 'HEAD')], ['stopped', head]);
  await poll();
  assert.equal(inTree(tree, 'rev-parse', 'HEAD'), head);
  rmSync(lock);
  await poll();
  assert.deepEqual([inTree(clone, 'rev-parse', ref), existsSync(tree)], [head, false]);
});

test('a run that ends in the middle of a rebase keeps the tip from before it and the commits it applied, and names both branches', () => {
  const { runId, tree, clone } = loose('checks');
  const commit = (text: string) => { writeFileSync(join(tree, 'a.md'), text); inTree(tree, 'commit', '-q', '-a', '-m', text); return inTree(tree, 'rev-parse', 'HEAD'); };
  const onto = commit('theirs');
  inTree(tree, 'checkout', '-q', '--detach', 'HEAD~1');
  writeFileSync(join(tree, 'b.md'), 'b');
  inTree(tree, 'add', 'b.md');
  inTree(tree, 'commit', '-q', '-m', 'first');
  const tip = commit('ours');
  assert.throws(() => inTree(tree, 'rebase', onto), /could not apply/);
  const head = inTree(tree, 'rev-parse', 'HEAD');
  let said = '';
  stopFlowRun(runId, { ended: (state) => { said = keptAt(state); } });
  const kept = `cedarloom/kept/${runId}`, beside = `${kept}-${head.slice(0, 12)}`;
  assert.deepEqual([kept, beside].map((branch) => inTree(clone, 'rev-parse', `refs/heads/${branch}`)), [tip, head]);
  assert.ok(said.includes(`the branches \`${kept}\` and \`${beside}\``));
  assert.equal(existsSync(tree), false);
});

test('a commit a worker makes before its stop is kept, at the end of its run and where a later poll stops it', async () => {
  // A session provider whose stop fails while the file held exists, else the worker amends its commit before it stops.
  const held = join(root, 'held'), at = join(root, 'commits-in');
  const provider = installSessionProvider(`import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
const [sub, job] = process.argv.slice(2);
if (sub === 'stop' && existsSync(${JSON.stringify(held)})) { console.error('a process still runs'); process.exit(4); }
if (sub === 'stop') execFileSync(${JSON.stringify(gitProgram())}, ['-C', readFileSync(${JSON.stringify(at)}, 'utf8'), '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '-q', '--amend', '--allow-empty', '-m', 'Last']);
console.log(JSON.stringify(sub === 'status' ? { job, status: 'running', result: null } : { job, stopped: true }));
`, { id: 'last-commit' });
  const running = async () => {
    const run = loose('skill-build');
    await run.advance();
    await poll();
    writeFileSync(join(watcher, 'jobs.json'), JSON.stringify(jobs().map((j) => (j.flow?.run === run.runId ? { ...j, sessionProvider: provider } : j))));
    writeFileSync(at, run.tree);
    return { ...run, kept: () => inTree(run.clone, 'for-each-ref', '--format=%(contents:subject)', `refs/heads/cedarloom/kept/${run.runId}*`).split('\n') };
  };
  const run = await running(), said: string[] = [];
  stopFlowRun(run.runId, { ended: (state) => { said.push(keptAt(state), ...run.kept()); } });
  assert.match(said[0]!, /cedarloom\/kept/);
  assert.deepEqual([said.slice(1), run.kept(), existsSync(run.tree)], [['Last'], ['Last'], false]);
  drop(run.runId);
  const stuck = await running();
  writeFileSync(held, '');
  stopFlowRun(stuck.runId);
  assert.deepEqual([stateOf(stuck.runId).outcome, stuck.kept(), existsSync(stuck.tree)], ['stopped', ['Change a'], true]);
  rmSync(held);
  await poll();
  assert.deepEqual([stuck.kept(), existsSync(stuck.tree)], [['Change a', 'Last'], false]);
  drop(stuck.runId);
});

test('the retry of a run whose worker ended without a result goes on from the commits of that run, and opens their pull request where it adds none', async () => {
  const config = join(root, 'config', 'cedarloom', 'cedarloom.json'), before = readFileSync(config, 'utf8');
  const git = (dir: string, ...args: string[]) => execFileSync(gitProgram()!, ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim();
  const body = '**Goal:** Build it.\n\n**Done when:**\n- It builds. Check: `true`\n\n**Risk:** medium\n\n**Size:** S\n';
  const s = start('builtin/implement', { body, labels: ['cl:risk:medium'] }), origin = join(root, `origin-${n}`);
  mkdirSync(join(s.clone, '.github'), { recursive: true });
  writeFileSync(join(s.clone, '.github', 'pull_request_template.md'), '## Summary\n\n## Merge risk\n');
  try {
    writeFileSync(config, JSON.stringify({ ...JSON.parse(before), watch: { repos: { 'o/r': { ...JSON.parse(before).watch.repos['o/r'], autonomy: { level: 'medium' } } } } }));
    gh({ issue: { labels: [{ name: 'cl:risk:medium' }] }, autonomy: { level: 'medium' }, origin, branch: s.branch, checks: [], answers: [['closedByPullRequestsReferences', { data: { repository: { issue: { state: 'OPEN', title: 'x', createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z', body, labels: { nodes: [] }, closedByPullRequestsReferences: { nodes: [] } } } } }]] });
    const first = startFlowRun(s), tree = flowWorktree(first);
    await advanceFlowRun(first);
    await poll();
    writeFileSync(join(tree, 'b.js'), 'b\n');
    git(tree, 'add', 'b.js');
    git(tree, 'commit', '-q', '-m', 'feat: build it');
    const head = git(tree, 'rev-parse', 'HEAD');
    status(jobs().find((j) => j.flow?.run === first)!.job, { status: 'failed', result: null });
    await poll();
    assert.equal((await advanceFlowRun(first, { ended: flowEnded })).outcome, 'failed');
    assert.equal(git(origin, 'rev-parse', `refs/heads/${s.branch}`), head);
    const second = startFlowRun({ ...s, continues: true }), again = flowWorktree(second);
    await advanceFlowRun(second);
    await poll();
    assert.equal(git(again, 'rev-parse', 'HEAD'), head);
    mkdirSync(join(again, '.cedarloom'), { recursive: true });
    writeFileSync(join(again, '.cedarloom', 'pull-request.json'), JSON.stringify({ title: 'feat: build it', fields: { Summary: 'Builds it.', 'Done when': '- It builds: met, `true` passes.', 'Merge risk': 'Alignment: low - as the issue asks.\nImpact: low - one file.\nVerification: low - tested.\nDoor: two-way - a revert undoes it.\nError detection: low - tests fail.' } }));
    status(jobs().find((j) => j.flow?.run === second)!.job, { status: 'done', result: { summary: 'nothing was missing', reason: null } });
    await poll();
    const opened = await advanceFlowRun(second);
    assert.deepEqual([opened.status, opened.pr, opened.prHead], ['open', 7, head]);
    drop(first, second);
  } finally { writeFileSync(config, before); }
});

test('a retry pushes the commits a failed run kept to its branch and starts its issue again, --fresh starts on a new branch and leaves that one, and a change of a workflow stays unpushed', () => {
  const labelled = () => readFileSync(join(root, 'gh.log'), 'utf8').split('\n').filter((l) => (l.startsWith('issue edit') || l.includes('/labels')) && /needs-human|cl:ready/.test(l));
  const failed = (change?: (tree: string) => void) => {
    const run = loose('checks'), origin = join(root, `origin-${n}`), { branch } = stateOf(run.runId);
    change?.(run.tree);
    const head = inTree(run.tree, 'rev-parse', 'HEAD');
    stopFlowRun(run.runId);
    run.forge({ issue: { labels: [{ name: 'cl:needs-human' }] } });
    return { ...run, origin, branch: branch!, head };
  };
  const run = failed();
  assert.deepEqual(retryCommand(['o/r#1', '--note', 'mind the lockfile']), { task: 'o/r#1', run: run.runId, from: 'commits', branch: run.branch });
  assert.equal(inTree(run.origin, 'rev-parse', `refs/heads/${run.branch}`), run.head);
  const { at: _, ...left } = retryOf('o/r', 1, 'issue')!;
  assert.deepEqual(left, { branch: run.branch, head: run.head, note: 'mind the lockfile' });
  // The label that holds the start goes last.
  const calls = labelled();
  assert.deepEqual([calls.length, /cl:ready/.test(calls[0]!), /needs-human/.test(calls[1]!)], [2, true, true], calls.join('\n'));

  const fresh = failed();
  inTree(fresh.clone, 'push', '-q', 'origin', `cedarloom/kept/${fresh.runId}:refs/heads/feat/1-x`);
  const again = retryCommand(['o/r#1', '--fresh']);
  assert.deepEqual([again, retryOf('o/r', 1, 'issue')?.branch], [{ task: 'o/r#1', run: fresh.runId, from: 'start', branch: 'feat/1-x-2' }, 'feat/1-x-2']);
  assert.equal(inTree(fresh.origin, 'rev-parse', 'refs/heads/feat/1-x'), fresh.head);

  const held = failed((tree) => {
    mkdirSync(join(tree, '.github', 'workflows'), { recursive: true });
    writeFileSync(join(tree, '.github', 'workflows', 'ci.yml'), 'on: push\n');
    inTree(tree, 'add', '.github');
    inTree(tree, 'commit', '-q', '-m', 'Change the checks');
  });
  assert.throws(() => retryCommand(['o/r#1']), new RegExp(`nothing pushed: .*git push origin cedarloom/kept/${held.runId}:${held.branch}`));
  assert.throws(() => inTree(held.origin, 'rev-parse', '--verify', '-q', `refs/heads/${held.branch}`));
  assert.deepEqual(labelled(), []);
});
