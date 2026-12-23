import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { copyPlugin } from '../../packages/shared/test/bundled.mts';
import { stopAfter } from '../../packages/shared/test/leftovers.mts';
import { parses, PLUGINS, setup } from './fixtures.mts';

test('start: its arguments, and the wrong ones refused', async () => {
  await parses([
    [['start'], { name: 'start', debug: false }],
    [['start', '--debug'], { name: 'start', debug: true }],
  ], [
    ['start', 'now']
  ]);
});

test('cli: a started watcher ended by SIGTERM logs one end line, which status prints', (t) => {
  const { home, cli } = setup('{}\n');
  stopAfter(t, home);
  const bin = join(home, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\necho "[]"\n');
  chmodSync(join(bin, 'gh'), 0o755);
  // No service manager answers, so start runs the supervisor itself.
  for (const name of ['launchctl', 'systemctl']) writeFileSync(join(bin, name), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  const run = cli.env({ PATH: `${bin}:/usr/bin:/bin` });
  const log = join(home, 'state', 'cedarloom', 'watcher', 'watcher.log');
  const pause = new Int32Array(new SharedArrayBuffer(4));
  const waitFor = (done: () => unknown) => { for (const end = Date.now() + 60_000; Date.now() < end && !done();) Atomics.wait(pause, 0, 0, 200); };
  const started = run('start');
  assert.equal(started.status, 0, started.stderr);
  const pid = Number(/process (\d+)/.exec(started.stdout)?.[1]);
  // Its signal handlers are set before it logs its start.
  waitFor(() => existsSync(log) && readFileSync(log, 'utf8').includes(' started\n'));
  process.kill(pid, 'SIGTERM');
  waitFor(() => run('status').stdout.includes('watcher: not running'));
  const status = run('status').stdout;
  assert.match(status, /^last end: \S+ error ended: signal SIGTERM after \d+ s, 0 workers alive$/m);
  assert.equal(readFileSync(log, 'utf8').match(/ error ended: /g)?.length, 1);
  assert.match(readFileSync(log, 'utf8'), / error supervisor ended: signal SIGTERM after \d+ s, 0 workers alive\n/);
});

test('cli: start prints no sandbox warning in an attended mode or under srt', (t) => {
  const started = (user: string) => {
    const { home, cli } = setup(user);
    stopAfter(t, home);
    const bin = join(home, 'bin');
    mkdirSync(bin);
    writeFileSync(join(bin, 'gh'), '#!/bin/sh\necho "[]"\n', { mode: 0o755 });
    // No service manager answers, so start runs the supervisor itself.
    for (const name of ['launchctl', 'systemctl']) writeFileSync(join(bin, name), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    const out = cli.env({ PATH: `${bin}:/usr/bin:/bin` })('start');
    assert.equal(out.status, 0, out.stderr);
    process.kill(Number(/process (\d+)/.exec(out.stdout)?.[1]), 'SIGTERM');
    return out.stderr;
  };
  assert.equal(started('{"workerPermissionMode":"acceptEdits"}\n'), '');
  assert.equal(started('{"sandbox":"srt"}\n'), '');
});

test('cli: start names what a broken plugin lacks and the command that repairs it', () => {
  const { home, cli } = setup('{}\n');
  // A copy whose packages are not installed.
  const folder = copyPlugin(join(home, 'broken'));
  rmSync(join(home, 'broken', 'node_modules'), { recursive: true });
  const list = join(home, 'claude', 'plugins', 'installed_plugins.json');
  writeFileSync(list, readFileSync(list, 'utf8').replace(JSON.stringify(join(PLUGINS, 'cedarloom')), JSON.stringify(folder)));
  const out = cli('start');
  assert.equal(out.status, 1);
  assert.match(out.stderr, /the plugin in Claude Code is broken: Cannot find package '[^']+' imported from .+\. To repair it: cedarloom update\n$/);
  assert.doesNotMatch(out.stderr, /node:internal/);
});
