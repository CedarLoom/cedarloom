import assert from 'node:assert/strict';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { installSessionProvider } from '../../shared/test/ext-provider.mts';
import { root, advanceFlowRun, flowWorktree, jobs, poll, start, startFlowRun, stateOf, stopFlowRun, watcher } from './flow-runner-env.mts';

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
