import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const WATCHER = fileURLToPath(new URL('../watcher/cedarloom.mts', import.meta.url));

// Minimal runtime adapter script driven by job id prefix: live-* stops, done-* is already ended,
// gone-* simulates ENOENT on job.json (cleaned up by a coordinator), stuck-* refuses stop.
const FAKE_ADAPTER = `import { exit } from 'node:process';
const [cmd, id = ''] = process.argv.slice(2);
if (id.startsWith('gone-')) {
  console.error(\`ENOENT: no such file or directory, open '/tmp/\${id}/job.json'\`);
  exit(2);
}
if (cmd === 'status') {
  if (id.startsWith('live-')) { console.log(JSON.stringify({ job: id, status: 'running', branch: 'feat/2-live', result: null })); exit(0); }
  console.log(JSON.stringify({ job: id, status: 'done', branch: 'feat/done', result: { question: 'Ready?' } }));
  exit(0);
}
if (cmd === 'stop') {
  if (id.startsWith('live-')) { console.log(JSON.stringify({ job: id, stopped: true })); exit(0); }
  if (id.startsWith('done-')) { console.log(JSON.stringify({ job: id, stopped: false, reason: 'the worker is not running' })); exit(0); }
  console.error('cannot stop thread in runtime');
  exit(2);
}
exit(2);
`;

function setup() {
  const root = mkdtempSync(join(tmpdir(), 'watcher-stop-'));
  const adapter = join(root, 'fake-adapter.mjs');
  writeFileSync(adapter, FAKE_ADAPTER);
  const state = join(root, 'state');
  const watcherDir = join(state, 'cedarloom', 'watcher');
  const coordDir = join(state, 'cedarloom', 'coordinate');
  mkdirSync(watcherDir, { recursive: true });
  mkdirSync(coordDir, { recursive: true });
  const env = { ...process.env, XDG_STATE_HOME: state };
  const run = (...args) => {
    const r = spawnSync(process.execPath, [WATCHER, ...args], { env, encoding: 'utf8' });
    return { status: r.status, out: JSON.parse(r.stdout), stderr: r.stderr };
  };
  return { adapter, watcherDir, coordDir, run };
}

test('watcher stop: skips handled jobs with missing state, marks already-ended jobs ended without losing their result, and ignores cleaned-up coordinator workers', () => {
  const { adapter, watcherDir, coordDir, run } = setup();
  const started = '2026-12-07T19:00:00.000Z';
  const jobsFile = join(watcherDir, 'jobs.json');
  writeFileSync(jobsFile, JSON.stringify([
    // Already handled job whose plain-adapter/<id>/job.json does not exist.
    { job: '00000000-0000-0000-0000-000000000001', runtime: 'plain', repo: 'o/r', branch: 'issue-1', issue: 1, started, handled: true },
    // Unhandled worker that is still running.
    { job: 'live-worker', runtime: adapter, repo: 'o/r', pr: 10, branch: 'feat/live', started, waits: true },
    // Unhandled worker that finished on its own before stop.
    { job: 'done-worker', runtime: adapter, repo: 'o/r', pr: 11, branch: 'feat/done', started, waits: true },
    // Unhandled worker that already timed out before an earlier end finished handling it.
    { job: 'done-late', runtime: adapter, repo: 'o/r', pr: 13, branch: 'feat/late', started, outOfTime: true },
    // Running coordinator with one cleaned-up worker (.job still on disk, job.json gone) and one live worker.
    { job: 'live-coord', runtime: adapter, repo: 'o/r', issues: [1, 2], ready: 'cl:ready', branch: 'main', started },
  ]));
  writeFileSync(join(coordDir, 'o-r-1.job'), JSON.stringify({ job: 'gone-coord-worker', runtime: adapter }));
  writeFileSync(join(coordDir, 'o-r-2.job'), JSON.stringify({ job: 'live-coord-worker', runtime: adapter }));

  const stopped = run('stop');
  assert.equal(stopped.status, 0, stopped.stderr);
  assert.deepEqual(stopped.out.notStopped, []);
  assert.deepEqual(
    stopped.out.workers.map((w) => ({ job: w.job, stopped: w.stopped })),
    [
      { job: 'live-worker', stopped: true },
      { job: 'done-worker', stopped: false },
      { job: 'done-late', stopped: false },
      { job: 'live-coord', stopped: true },
      { job: 'live-coord-worker', stopped: true },
    ],
  );

  // Saved jobs.json preserves stopped vs ended distinction so done-worker keeps its result on next poll.
  const saved = JSON.parse(readFileSync(jobsFile, 'utf8'));
  const byId = Object.fromEntries(saved.map((j) => [j.job, j]));
  assert.equal(byId['live-worker'].stopped, true);
  assert.equal(byId['live-worker'].ended, undefined);
  assert.equal(byId['live-worker'].waits, undefined);
  assert.equal(byId['done-worker'].stopped, undefined);
  assert.equal(byId['done-worker'].ended, true);
  assert.equal(byId['done-worker'].waits, undefined);
  assert.equal(byId['done-late'].outOfTime, true);
  assert.equal(byId['done-late'].ended, undefined);

  // list no longer reports any of them as running or needs-you, unblocking cedarloom update.
  const listed = run('list');
  assert.equal(listed.status, 0);
  assert.deepEqual(
    listed.out.map((j) => ({ job: j.job, status: j.status })),
    [
      { job: 'live-worker', status: 'stopped' },
      { job: 'done-worker', status: 'ended' },
      { job: 'done-late', status: 'out of time' },
      { job: 'live-coord', status: 'stopped' },
    ],
  );
});

test('watcher stop: keeps an unhandled worker that refuses stop in notStopped and running in list', () => {
  const { adapter, watcherDir, run } = setup();
  const started = '2026-12-07T19:00:00.000Z';
  writeFileSync(join(watcherDir, 'jobs.json'), JSON.stringify([
    { job: 'stuck-worker', runtime: adapter, repo: 'o/r', pr: 12, branch: 'feat/stuck', started },
  ]));

  const stopped = run('stop');
  assert.equal(stopped.status, 1);
  assert.deepEqual(stopped.out.notStopped, [{ job: 'stuck-worker', repo: 'o/r', pr: 12, message: 'cannot stop thread in runtime' }]);

  const listed = run('list');
  assert.deepEqual(listed.out.map((j) => ({ job: j.job, status: j.status })), [{ job: 'stuck-worker', status: 'running' }]);
});
