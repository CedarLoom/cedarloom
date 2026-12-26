import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { installSessionProvider } from '../../packages/shared/test/ext-provider.mts';
import { stopAfter } from '../../packages/shared/test/leftovers.mts';
import { setup } from './fixtures.mts';

test('cli: restart starts the watcher again as a new process and stops no worker; with none running it starts one', (t) => {
  const { home, env, cli } = setup('{}\n');
  stopAfter(t, home);
  const bin = join(home, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\necho "[]"\n', { mode: 0o755 });
  // No service manager answers, so start runs the supervisor itself.
  for (const name of ['launchctl', 'systemctl']) writeFileSync(join(bin, name), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  const stops = join(home, 'stops');
  const provider = installSessionProvider(`import { appendFileSync } from 'node:fs';
const [cmd, id] = process.argv.slice(2);
if (cmd === 'stop') appendFileSync(${JSON.stringify(stops)}, id + '\\n');
console.log(JSON.stringify(cmd === 'status' ? { job: id, status: 'running', branch: 'feat/1-x', result: null } : { job: id, stopped: true }));
`, { id: 'restart-ext', provider: 'p', env });
  const state = join(home, 'state', 'cedarloom', 'watcher');
  mkdirSync(state, { recursive: true });
  const jobs = join(state, 'jobs.json');
  writeFileSync(jobs, JSON.stringify([{ job: 'w1', sessionProvider: provider, repo: 'o/r', pr: 1, branch: 'feat/1-x', started: new Date().toISOString() }]));
  const run = cli.env({ PATH: `${bin}:/usr/bin:/bin` });
  const pid = () => JSON.parse(readFileSync(join(state, 'watcher.json'), 'utf8')).supervisor.pid;

  const first = run('restart');
  assert.equal(first.status, 0, first.stderr);
  assert.match(first.stdout, /^no watcher runs: starting one\nwatcher started, /);
  const old = pid();
  const log = join(state, 'watcher.log');
  const pause = new Int32Array(new SharedArrayBuffer(4));
  for (const end = Date.now() + 60_000; Date.now() < end && !(existsSync(log) && readFileSync(log, 'utf8').includes(' started\n'));) Atomics.wait(pause, 0, 0, 100);

  const again = run('restart');
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /watcher started, /);
  assert.notEqual(pid(), old);
  assert.equal(existsSync(stops), false, 'no worker was stopped');
  const [job] = JSON.parse(readFileSync(jobs, 'utf8'));
  assert.equal(job.stopped, undefined);
  assert.equal(job.handled, undefined);
  // The new watcher holds it.
  assert.match(run('list').stdout, /\bw1\b/);
});
