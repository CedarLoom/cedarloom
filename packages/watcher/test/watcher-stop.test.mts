import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { installSessionProvider } from '../../shared/test/ext-provider.mts';
import type { Job } from '../src/common.mts';

const WATCHER = fileURLToPath(new URL('../src/cedarloom.mts', import.meta.url));

// Minimal session provider script driven by job id prefix: live-* stops, done-* is already ended,
// stuck-* refuses stop.
const FAKE_PROVIDER = `import { exit } from 'node:process';
const [cmd, id = ''] = process.argv.slice(2);
if (cmd === 'status') {
  if (id.startsWith('live-')) { console.log(JSON.stringify({ job: id, status: 'running', branch: 'feat/2-live', result: null })); exit(0); }
  console.log(JSON.stringify({ job: id, status: 'done', branch: 'feat/done', result: { question: { text: 'Ready?', options: { A: { label: 'Ship now' }, B: { label: 'Wait' } }, recommended: 'A', why: 'Checks pass.' } } }));
  exit(0);
}
if (cmd === 'stop') {
  if (id.startsWith('live-')) { console.log(JSON.stringify({ job: id, stopped: true })); exit(0); }
  if (id.startsWith('done-')) { console.log(JSON.stringify({ job: id, stopped: false, reason: 'the worker is not running' })); exit(0); }
  console.error('cannot stop thread in its app');
  exit(2);
}
exit(2);
`;

function setup() {
  const root = mkdtempSync(join(tmpdir(), 'watcher-stop-'));
  const state = join(root, 'state');
  const watcherDir = join(state, 'cedarloom', 'watcher');
  mkdirSync(watcherDir, { recursive: true });
  // HOME and XDG_CONFIG_HOME keep stop off the user's service files.
  const env = { ...process.env, HOME: root, XDG_CONFIG_HOME: join(root, 'config'), XDG_STATE_HOME: state };
  const provider = installSessionProvider(FAKE_PROVIDER, { id: 'stop-ext', provider: 'p', env });
  const run = (...args: string[]) => {
    const r = spawnSync(process.execPath, [WATCHER, ...args], { env, encoding: 'utf8' });
    return { status: r.status, out: JSON.parse(r.stdout), stderr: r.stderr };
  };
  return { root, state, provider, watcherDir, run };
}

test('watcher stop: skips handled jobs with missing state, marks already-ended jobs ended without losing their result', () => {
  const { provider, watcherDir, run } = setup();
  const started = '2026-12-07T19:00:00.000Z';
  const jobsFile = join(watcherDir, 'jobs.json');
  writeFileSync(jobsFile, JSON.stringify([
    // Already handled job whose session/plain/<id>/job.json does not exist.
    { job: '00000000-0000-0000-0000-000000000001', sessionProvider: 'plain', repo: 'o/r', branch: 'issue-1', issue: 1, started, handled: true },
    // Unhandled worker that is still running.
    { job: 'live-worker', sessionProvider: provider, repo: 'o/r', pr: 10, branch: 'feat/live', started, waited: [{ cause: 'owner', from: started }] },
    // Unhandled worker that finished on its own before stop.
    { job: 'done-worker', sessionProvider: provider, repo: 'o/r', pr: 11, branch: 'feat/done', started, waited: [{ cause: 'owner', from: started }] },
    // Unhandled worker that already timed out before an earlier end finished handling it.
    { job: 'done-late', sessionProvider: provider, repo: 'o/r', pr: 13, branch: 'feat/late', started, outOfTime: true },
    // A build worker of a ready issue that is still running.
    { job: 'live-build', sessionProvider: provider, repo: 'o/r', issue: 2, ready: 'cl:ready-for-agent', branch: 'feat/2-live', started },
  ]));

  const stopped = run('stop');
  assert.equal(stopped.status, 0, stopped.stderr);
  assert.deepEqual(stopped.out.notStopped, []);
  assert.deepEqual(
    stopped.out.workers.map((w: { job: string; stopped: boolean }) => ({ job: w.job, stopped: w.stopped })),
    [
      { job: 'live-worker', stopped: true },
      { job: 'done-worker', stopped: false },
      { job: 'done-late', stopped: false },
      { job: 'live-build', stopped: true },
    ],
  );

  // Saved jobs.json preserves stopped vs ended distinction so done-worker keeps its result on next poll.
  const saved = JSON.parse(readFileSync(jobsFile, 'utf8'));
  const byId = Object.fromEntries(saved.map((j: Job) => [j.job, j]));
  assert.equal(byId['live-worker'].stopped, true);
  assert.equal(byId['live-worker'].ended, undefined);
  // Its wait for an answer ended with the stop.
  assert.equal(typeof byId['live-worker'].waited[0].to, 'string');
  assert.equal(byId['done-worker'].stopped, undefined);
  assert.equal(byId['done-worker'].ended, true);
  assert.equal(typeof byId['done-worker'].waited[0].to, 'string');
  assert.equal(byId['done-late'].outOfTime, true);
  assert.equal(byId['done-late'].ended, undefined);

  // list no longer reports any of them as running or needs-you.
  const listed = run('list');
  assert.equal(listed.status, 0);
  assert.deepEqual(
    listed.out.map((j: { job: string; status: string }) => ({ job: j.job, status: j.status })),
    [
      { job: 'live-worker', status: 'stopped' },
      { job: 'done-worker', status: 'ended' },
      { job: 'done-late', status: 'out of time' },
      { job: 'live-build', status: 'stopped' },
    ],
  );
});

test('watcher stop: keeps an unhandled worker that refuses stop in notStopped and running in list', () => {
  const { provider, watcherDir, run } = setup();
  const started = '2026-12-07T19:00:00.000Z';
  writeFileSync(join(watcherDir, 'jobs.json'), JSON.stringify([
    { job: 'stuck-worker', sessionProvider: provider, repo: 'o/r', pr: 12, branch: 'feat/stuck', started },
  ]));

  const stopped = run('stop');
  assert.equal(stopped.status, 1);
  assert.deepEqual(stopped.out.notStopped, [{ job: 'stuck-worker', repo: 'o/r', pr: 12, message: 'extension stop-ext provider p failed (exit 2): cannot stop thread in its app' }]);

  const listed = run('list');
  assert.deepEqual(listed.out.map((j: { job: string; status: string }) => ({ job: j.job, status: j.status })), [{ job: 'stuck-worker', status: 'running' }]);
});

test('watcher cancel: concurrent continuation refuses to replace a cancelled limited job and preserves sibling cancellations', () => {
  const { root, state, provider, watcherDir, run } = setup();
  const started = '2026-12-16T19:00:00.000Z';
  const jobsFile = join(watcherDir, 'jobs.json');
  const limitedJob = { job: 'limit-20', sessionProvider: provider, repo: 'o/r', pr: 20, branch: 'feat/20', started, limited: true, outcome: true, waited: [{ cause: 'limit', from: started }] };
  const sibling = { job: 'live-21', sessionProvider: provider, repo: 'o/r', pr: 21, branch: 'feat/21', started };
  writeFileSync(jobsFile, JSON.stringify([limitedJob, sibling]));

  // Simulate a poll holding the pre-cancel in-memory snapshot while `cedarloom cancel` cancels both limit-20 and sibling live-21 on disk.
  const c20 = run('cancel', 'o/r#20');
  assert.equal(c20.status, 0, c20.stderr);
  const c21 = run('cancel', 'o/r#21');
  assert.equal(c21.status, 0, c21.stderr);

  // Run replaceJobIfNotCancelled and commitWaitedOutContinuation in a child process pointing at this state folder.
  const check = spawnSync(
    process.execPath,
    ['-e', `
      import assert from 'node:assert/strict';
      import { commitWaitedOutContinuation, replaceJobIfNotCancelled, syncCancelled } from ${JSON.stringify(fileURLToPath(new URL('../src/common.mts', import.meta.url)))};
      const oldJob = ${JSON.stringify(limitedJob)};
      const siblingJob = ${JSON.stringify(sibling)};
      const jobs = [oldJob, siblingJob];
      const nextJob = { ...oldJob, job: 'cont-20', first: 'limit-20' };
      assert.equal(replaceJobIfNotCancelled(jobs, oldJob, nextJob), false);
      assert.equal(jobs[0].job, 'limit-20');
      assert.equal(jobs[0].stopped, true);
      assert.equal(jobs[1].stopped, true);
      let committed = false;
      assert.equal(commitWaitedOutContinuation(jobs, oldJob, nextJob, () => { committed = true; }), false);
      assert.equal(committed, false);
      const staleCopy = { ...${JSON.stringify(limitedJob)} };
      assert.equal(syncCancelled(staleCopy), true);
      assert.equal(staleCopy.stopped, true);
    `],
    { env: { ...process.env, HOME: root, XDG_STATE_HOME: state }, encoding: 'utf8' },
  );
  assert.equal(check.status, 0, check.stderr);
  const saved = JSON.parse(readFileSync(jobsFile, 'utf8'));
  assert.deepEqual(saved.map((j: Job) => ({ job: j.job, stopped: j.stopped })), [
    { job: 'limit-20', stopped: true },
    { job: 'live-21', stopped: true },
  ]);
});
