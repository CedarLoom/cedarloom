import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { copyPlugin } from '../../packages/shared/test/bundled.mts';
import { stopAfter } from '../../packages/shared/test/leftovers.mts';
import { PLUGINS, setup } from './fixtures.mts';

test('cli: start replaces a running watcher of another version, and refuses beside one of its own; stop ends it with a user config cut off', (t) => {
  const { home, file, cli } = setup('{}\n');
  stopAfter(t, home);
  const bin = join(home, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\necho "[]"\n', { mode: 0o755 });
  // No service manager answers, so start runs the supervisor itself.
  for (const name of ['launchctl', 'systemctl']) writeFileSync(join(bin, name), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  const run = cli.env({ PATH: `${bin}:/usr/bin:/bin` });
  const pid = () => JSON.parse(readFileSync(join(home, 'state', 'cedarloom', 'watcher', 'watcher.json'), 'utf8')).supervisor.pid;
  assert.equal(run('start').status, 0);
  const old = pid();
  const again = run('start');
  assert.equal(again.status, 1);
  assert.match(again.stderr, /a watcher runs already/);
  assert.equal(pid(), old);
  // The plugin's next version, in a folder of its own.
  const folder = copyPlugin(join(home, 'new-version'));
  const release = join(folder, 'release.json');
  writeFileSync(release, JSON.stringify({ ...JSON.parse(readFileSync(release, 'utf8')), version: '99.0.0' }));
  const list = join(home, 'claude', 'plugins', 'installed_plugins.json');
  writeFileSync(list, readFileSync(list, 'utf8').replace(JSON.stringify(join(PLUGINS, 'cedarloom')), JSON.stringify(folder)));
  const replaced = run('start');
  assert.equal(replaced.status, 0, replaced.stderr);
  assert.match(replaced.stdout, /still runs; .+ replaces it\n[^]*watcher started/);
  assert.notEqual(pid(), old);
  assert.throws(() => process.kill(old, 0), 'the old supervisor ended');
  const last = pid();
  writeFileSync(file, '{ "watch": [');
  const stopped = run('stop');
  // 1, as the config's model servers were not read.
  assert.equal(stopped.status, 1, stopped.stderr);
  assert.match(stopped.stderr, /^warning: .*not valid JSON/m);
  assert.match(stopped.stdout, /^watcher: stopped/);
  assert.throws(() => process.kill(last, 0), 'the supervisor ended');
});

test('cli: start and restart in a worker on another account act on its listed install, and the watcher they start gets no plugin or temp folder of the worker', (t) => {
  const { home, cli } = setup('{}\n');
  stopAfter(t, home);
  const bin = join(home, 'bin'), seen = join(home, 'seen');
  mkdirSync(bin);
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\necho "\${CEDARLOOM_PLUGIN_DIR-unset} \${CEDARLOOM_SKILLS_DIR-unset} \${TMPDIR-unset}" >> '${seen}'\necho "[]"\n`, { mode: 0o755 });
  // No service manager answers, so start runs the supervisor itself.
  for (const name of ['launchctl', 'systemctl']) writeFileSync(join(bin, name), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  // The end of the worker kills each process that carries its temp folder, here one in another state folder than the watcher's.
  const temp = join(home, 'other', 'session', 'plain', '00000000-0000-4000-8000-000000000000', 'tmp');
  mkdirSync(temp, { recursive: true });
  const run = cli.env({ PATH: `${bin}:/usr/bin:/bin`, CEDARLOOM_PLUGIN_DIR: join(PLUGINS, 'cedarloom'), TMPDIR: temp });
  const list = join(home, 'claude', 'plugins', 'installed_plugins.json'), listed = readFileSync(list, 'utf8');
  writeFileSync(list, listed.replace(/"version":"[^"]+"/, '"version":"0.2.0"'));
  for (const name of ['start', 'restart']) assert.match(run(name).stderr, /does not run cedarloom 0\.2\.0 in Claude Code/, name);
  writeFileSync(list, listed);
  const started = run('start');
  assert.equal(started.status, 0, started.stderr);
  const pause = new Int32Array(new SharedArrayBuffer(4));
  // The shell creates the file before it writes the line: wait for a whole line.
  for (const end = Date.now() + 60_000; Date.now() < end && !(existsSync(seen) && readFileSync(seen, 'utf8').includes('\n'));) Atomics.wait(pause, 0, 0, 100);
  assert.deepEqual([...new Set(readFileSync(seen, 'utf8').trim().split('\n'))], ['unset unset unset']);
});
