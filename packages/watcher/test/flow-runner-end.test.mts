import assert from 'node:assert/strict';
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { installSessionProvider } from '../../shared/test/ext-provider.mts';
import { root, advanceFlowRun, flowWorktree, jobs, poll, start, startFlowRun, stateOf, stopFlowRun, watcher } from './flow-runner-env.mts';

test('an ended flow run keeps its worktrees while the stop of one of its workers fails, and a later poll stops it and removes them', async () => {
  // A session provider whose worker runs until it is stopped, and whose stop fails while the file stuck exists.
  const stuck = join(root, 'stuck'), stopped = join(root, 'stopped');
  const provider = installSessionProvider(`import { existsSync, writeFileSync } from 'node:fs';
const [sub, job] = process.argv.slice(2);
if (sub === 'stop' && existsSync(${JSON.stringify(stuck)})) { console.error('a process still runs'); process.exit(4); }
if (sub === 'stop') writeFileSync(${JSON.stringify(stopped)}, job);
console.log(JSON.stringify(sub === 'status' ? { job, status: existsSync(${JSON.stringify(stopped)}) ? 'failed' : 'running', result: null } : sub === 'stop' ? { job, stopped: true } : { job, removed: true }));
`, { id: 'stuck-session' });
  const runId = startFlowRun(start('fan')), tree = flowWorktree(runId), side = `${tree}.w`;
  await advanceFlowRun(runId);
  poll();
  const own = jobs().filter((j) => j.flow?.run === runId);
  assert.equal(own.length, 2);
  writeFileSync(join(watcher, 'jobs.json'), JSON.stringify(jobs().map((j) => (j.job === own[0].job ? { ...j, sessionProvider: provider } : j))));
  writeFileSync(stuck, '');
  stopFlowRun(runId);
  assert.deepEqual([stateOf(runId).outcome, existsSync(tree), existsSync(side)], ['stopped', true, true]);
  poll();
  assert.deepEqual([jobs().some((j) => j.job === own[0].job), existsSync(tree), existsSync(side)], [true, true, true]);
  rmSync(stuck);
  poll();
  assert.deepEqual([existsSync(stopped), existsSync(tree), existsSync(side)], [true, false, false]);
});
