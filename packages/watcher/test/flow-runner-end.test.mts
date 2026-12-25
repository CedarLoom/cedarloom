import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { gitProgram } from '@cedarloom/shared/git';
import { installSessionProvider } from '../../shared/test/ext-provider.mts';
import { root, advanceFlowRun, drop, flowEnded, flowWorktree, gh, jobs, n, poll, start, startFlowRun, stateOf, status, stopFlowRun, watcher } from './flow-runner-env.mts';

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
  poll();
  assert.equal(jobs().filter((j) => j.flow?.run === runId).length, 2);
  writeFileSync(join(watcher, 'jobs.json'), JSON.stringify(jobs().map((j) => (j.flow?.run === runId ? { ...j, sessionProvider: provider } : j))));
  mkdirSync(`${tree}.out`, { recursive: true });
  writeFileSync(stuck, '');
  stopFlowRun(runId);
  assert.deepEqual([stateOf(runId).outcome, ...folders()], ['stopped', true, true, true]);
  poll();
  assert.deepEqual(folders(), [true, true, true]);
  rmSync(stuck);
  poll();
  assert.deepEqual([existsSync(stopped), ...folders()], [true, false, false, false]);
});

test('the retry of a run whose worker ended without a result goes on from the commits of that run, and opens their pull request where it adds none', async () => {
  const config = join(root, 'config', 'cedarloom', 'cedarloom.json'), before = readFileSync(config, 'utf8');
  const git = (dir: string, ...args: string[]) => execFileSync(gitProgram()!, ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim();
  const body = '**Goal:** Build it.\n\n**Done when:**\n- It builds. Check: `true`\n\n**Risk:** routine\n\n**Size:** S\n';
  const s = start('builtin/implement', { body, labels: ['cl:risk:routine'] }), origin = join(root, `origin-${n}`);
  mkdirSync(join(s.clone, '.github'), { recursive: true });
  writeFileSync(join(s.clone, '.github', 'pull_request_template.md'), '## Summary\n\n## Merge risk\n');
  try {
    writeFileSync(config, JSON.stringify({ ...JSON.parse(before), watch: { repos: { 'o/r': { ...JSON.parse(before).watch.repos['o/r'], needsHuman: 'elevated' } } } }));
    gh({ issue: { labels: [{ name: 'cl:risk:routine' }] }, needsHuman: 'elevated', origin, branch: s.branch, checks: [], answers: [['closedByPullRequestsReferences', { data: { repository: { issue: { state: 'OPEN', title: 'x', createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z', body, labels: { nodes: [] }, closedByPullRequestsReferences: { nodes: [] } } } } }]] });
    const first = startFlowRun(s), tree = flowWorktree(first);
    await advanceFlowRun(first);
    poll();
    writeFileSync(join(tree, 'b.js'), 'b\n');
    git(tree, 'add', 'b.js');
    git(tree, 'commit', '-q', '-m', 'feat: build it');
    const head = git(tree, 'rev-parse', 'HEAD');
    status(jobs().find((j) => j.flow?.run === first)!.job, { status: 'failed', result: null });
    poll();
    assert.equal((await advanceFlowRun(first, { ended: flowEnded })).outcome, 'failed');
    assert.equal(git(origin, 'rev-parse', `refs/heads/${s.branch}`), head);
    const second = startFlowRun({ ...s, continues: true, retry: true }), again = flowWorktree(second);
    await advanceFlowRun(second);
    poll();
    assert.equal(git(again, 'rev-parse', 'HEAD'), head);
    mkdirSync(join(again, '.cedarloom'), { recursive: true });
    writeFileSync(join(again, '.cedarloom', 'pull-request.json'), JSON.stringify({ title: 'feat: build it', fields: { Summary: 'Builds it.', 'Done when': '- It builds: met, `true` passes.', 'Merge risk': 'Alignment: low - as the issue asks.\nImpact: low - one file.\nVerification: low - tested.\nDoor: two-way - a revert undoes it.\nError detection: low - tests fail.' } }));
    status(jobs().find((j) => j.flow?.run === second)!.job, { status: 'done', result: { summary: 'nothing was missing', reason: null } });
    poll();
    const opened = await advanceFlowRun(second);
    assert.deepEqual([opened.status, opened.pr, opened.prHead], ['open', 7, head]);
    drop(first, second);
  } finally { writeFileSync(config, before); }
});
