import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { lasting, runsOf, supervise } from '../src/supervisor.mts';
import { stopAfter } from '../../shared/test/leftovers.mts';

const WATCHER = fileURLToPath(new URL('../src/cedarloom.mts', import.meta.url));
const SERVICE = new URL('../src/service.mts', import.meta.url).href;
// Only a guard against a hang: a wait ends with its event, which a busy machine can take minutes to reach.
const HANG = 3 * 60_000;
const until = async (done: () => boolean) => { for (const end = Date.now() + HANG; !done() && Date.now() < end;) await sleep(20); };

test('supervisor: a child killed with SIGKILL is restarted once and logged; one ended by stop is not restarted', async () => {
  const pids = join(mkdtempSync(join(tmpdir(), 'supervisor-')), 'pids');
  // Each start of the child appends its process id.
  const child = `require('node:fs').appendFileSync(${JSON.stringify(pids)}, process.pid + '\\n'); setInterval(() => {}, 1e6);`;
  const started = () => (existsSync(pids) ? readFileSync(pids, 'utf8').split('\n').filter(Boolean).map(Number) : []);
  const lines: string[] = [];
  const { stop, done } = supervise(process.execPath, ['-e', child], (line) => lines.push(line), 50);
  try {
    await until(() => started().length === 1);
    process.kill(started()[0]!, 'SIGKILL');
    await until(() => started().length === 2);
    assert.equal(started().length, 2);
    assert.equal(lines.length, 1);
    assert.match(lines[0]!, /^watcher ended: signal SIGKILL after \d+ s, restart in 0 s$/);
  } finally {
    stop();
  }
  await done;
  await sleep(200);
  assert.equal(started().length, 2);
  assert.equal(lines.length, 1);
});

test('supervisor: a child that keeps ending is started again past the fifth restart within an hour, and the owner is told once', async () => {
  const lines: string[] = [], told: string[] = [];
  const { stop, done } = supervise(process.execPath, ['-e', 'process.exit(3)'], (line) => lines.push(line), 1, undefined, (line) => told.push(line));
  await until(() => lines.length >= 8);
  stop();
  await done;
  assert.match(lines[7]!, /^watcher ended: exit code 3 after \d+ s, restart in 0 s$/);
  assert.deepEqual(told, ['the watcher ended 6 times within an hour, the last time with exit code 3; it is started again until it stays up. Its log says why: cedarloom logs --level error']);
});

test('supervisor: the service starts Homebrew\'s Node.js by the path that an update of it keeps', () => {
  assert.equal(lasting('/opt/homebrew/Cellar/node@24/24.11.1/bin/node'), '/opt/homebrew/opt/node@24/bin/node');
  assert.equal(lasting('/usr/local/bin/node'), '/usr/local/bin/node');
});

// A throwaway home, whose gh makes the folder asked at the first call of a poll.
const home = (name: string) => {
  const root = mkdtempSync(join(tmpdir(), name)), bin = join(root, 'bin'), dir = join(root, 'state', 'cedarloom', 'watcher');
  for (const folder of [bin, dir]) mkdirSync(folder, { recursive: true });
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\n/bin/mkdir -p '${root}/asked'\necho "[]"\n`, { mode: 0o755 });
  const env = { ...process.env, HOME: root, XDG_CONFIG_HOME: join(root, 'config'), XDG_STATE_HOME: join(root, 'state'), XDG_DATA_HOME: join(root, 'data'), PATH: `${bin}:/usr/bin:/bin` };
  return { root, dir, env };
};

test('watcher: a watcher.json cut off in the middle keeps no watcher from starting', async (t) => {
  const { root, dir, env } = home('cut-off-');
  stopAfter(t, root);
  const file = join(dir, 'watcher.json');
  writeFileSync(file, '{"polled": "2026-12-');
  const supervisor = spawn(process.execPath, [WATCHER, 'supervise', 'off'], { env, stdio: 'ignore' });
  const ended = new Promise((resolve) => supervisor.on('exit', resolve));
  const record = () => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return {}; } };
  await until(() => record().polled !== undefined || supervisor.exitCode !== null);
  assert.equal(record().supervisor?.pid, supervisor.pid);
  supervisor.kill('SIGTERM');
  assert.equal(await ended, 0);
});

test('watcher: while no file takes a write, as on a full disk, the watcher starts and polls, and its supervisor ends only when stopped', async (t) => {
  const { root, dir, env } = home('full-disk-');
  stopAfter(t, root);
  // The limit fails each write to a file, the log's too.
  const supervisor = spawn('/bin/sh', ['-c', 'ulimit -f 0; exec "$NODE" "$WATCHER" supervise error'], { env: { ...env, NODE: process.execPath, WATCHER }, stdio: ['ignore', openSync(join(dir, 'watcher.log'), 'a'), 'ignore'] });
  const ended = new Promise((resolve) => supervisor.on('exit', resolve));
  await until(() => existsSync(join(root, 'asked')) || supervisor.exitCode !== null);
  assert.equal(supervisor.exitCode, null);
  supervisor.kill('SIGTERM');
  assert.equal(await ended, 0);
});

test('watcher: start makes the state and clones folders their owner\'s only and runs the watcher under a supervisor that logs a SIGKILL, and stop during the wait restarts nothing', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'supervised-'));
  stopAfter(t, root);
  const bin = join(root, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\necho "[]"\n');
  chmodSync(join(bin, 'gh'), 0o755);
  // No service manager answers, so start runs the supervisor itself; HOME and XDG_CONFIG_HOME keep stop off the user's service files.
  for (const name of ['launchctl', 'systemctl']) writeFileSync(join(bin, name), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  const env = { ...process.env, HOME: root, XDG_CONFIG_HOME: join(root, 'config'), XDG_STATE_HOME: join(root, 'state'), XDG_DATA_HOME: join(root, 'data'), PATH: `${bin}:/usr/bin:/bin` };
  const run = (command: string) => JSON.parse(spawnSync(process.execPath, [WATCHER, command], { env, encoding: 'utf8' }).stdout);
  const dir = join(root, 'state', 'cedarloom', 'watcher');
  const log = () => (existsSync(join(dir, 'watcher.log')) ? readFileSync(join(dir, 'watcher.log'), 'utf8') : '');
  const record = () => JSON.parse(readFileSync(join(dir, 'watcher.json'), 'utf8'));
  // A state folder and a clones folder another writer made open to every user.
  const clones = join(root, 'data', 'cedarloom', 'clones');
  for (const folder of [dir, clones]) mkdirSync(folder, { recursive: true });
  chmodSync(join(dir, '..'), 0o755);
  chmodSync(clones, 0o755);
  const { pid } = run('start');
  assert.deepEqual([join(dir, '..'), clones].map((folder) => statSync(folder).mode & 0o777), [0o700, 0o700]);
  // Its signal handlers are set before it logs its start.
  await until(() => log().includes(' started\n'));
  assert.equal(record().supervisor.pid, pid);
  process.kill(record().pid, 'SIGKILL');
  await until(() => log().includes('watcher ended: '));
  assert.match(log(), /Z error watcher ended: signal SIGKILL after \d+ s, 0 workers alive, restart in 10 s\n/);
  assert.deepEqual(run('stop'), { watcher: 'stopped', workers: [], notStopped: [], kept: [] });
  assert.equal(run('status').running, false);
  assert.equal(log().match(/ started\n/g)!.length, 1);
});

// Fake service managers in bin, of which only kind's answers. Each records its arguments in calls and says of the service what the file served
// holds: the working folder it runs in, nothing for a service that names none, and no such file for no service.
function managers(kind: string, bin: string, calls: string, served: string) {
  const write = (name: string, text: string) => writeFileSync(join(bin, name), `#!/bin/sh\necho "${name} $*" >> '${calls}'\n${text}\n`, { mode: 0o755 });
  write('launchctl', kind === 'launchd' ? `case "$*" in "print gui/"*/*) [ -f '${served}' ] || { echo 'Bad request.' >&2; exit 113; }; printf 'gui/1/cedarloom.watcher = {\\n\\tstate = running\\n'; [ ! -s '${served}' ] || printf '\\tworking directory = %s\\n' "$(cat '${served}')"; echo '}';; esac` : 'exit 1');
  write('systemctl', kind === 'systemd' ? `case "$*" in *" show "*) if [ -f '${served}' ]; then echo LoadState=loaded; else echo LoadState=not-found; fi; echo "WorkingDirectory=$(cat '${served}' 2>/dev/null)";; esac` : 'exit 1');
  write('loginctl', 'echo yes');
}

test('watcher: service start and stop: start writes and loads the launchd agent, else the systemd user unit of a lingering user, and stop unloads and removes it; the cleanup takes the state folder it names, and no other, for the installed service\'s', () => {
  const uid = process.getuid!();
  for (const kind of ['launchd', 'systemd']) {
    const root = mkdtempSync(join(tmpdir(), `service-${kind}-`));
    const bin = join(root, 'bin');
    const calls = join(root, 'calls');
    mkdirSync(bin);
    // The service of an ended supervisor is still loaded, and names its state folder through a link.
    symlinkSync(join(root, 'state'), join(root, 'link'));
    writeFileSync(join(root, 'served'), join(root, 'link', 'cedarloom', 'watcher'));
    managers(kind, bin, calls, join(root, 'served'));
    mkdirSync(join(root, 'config', 'cedarloom'), { recursive: true });
    // An attended mode: start warns of nothing.
    writeFileSync(join(root, 'config', 'cedarloom', 'cedarloom.json'), JSON.stringify({ workerPermissionMode: 'acceptEdits', watch: { logLevel: 'error' } }));
    const path = `${bin}:/usr/bin:/bin`;
    const env = { HOME: root, PATH: path, XDG_CONFIG_HOME: join(root, 'config'), XDG_STATE_HOME: join(root, 'state'), XDG_DATA_HOME: join(root, 'data') };
    const run = (command: string) => {
      const out = spawnSync(process.execPath, [WATCHER, command], { env, encoding: 'utf8' });
      assert.equal(out.status, 0, out.stderr);
      return JSON.parse(out.stdout);
    };
    const dir = join(root, 'state', 'cedarloom', 'watcher');
    const log = join(dir, 'watcher.log');
    const called = () => readFileSync(calls, 'utf8').split('\n').filter(Boolean);
    const serves = () => JSON.parse(spawnSync(process.execPath, ['--input-type=module', '-e', `const { serves } = await import(${JSON.stringify(SERVICE)}); console.log(JSON.stringify(process.argv.slice(1).map(serves)))`, dir, join(root, 'other', 'watcher')], { env, encoding: 'utf8' }).stdout);
    const started = run('start');
    assert.deepEqual(serves(), [true, false]);
    if (kind === 'launchd') {
      const file = join(root, 'Library', 'LaunchAgents', 'cedarloom.watcher.plist');
      assert.deepEqual(started, { service: file, log });
      assert.equal(readFileSync(file, 'utf8'), `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<!-- cedarloom start writes this file and cedarloom stop removes it. -->
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>cedarloom.watcher</string>
  <key>ProgramArguments</key>
  <array>
    <string>${lasting(process.execPath)}</string>
    <string>${WATCHER}</string>
    <string>supervise</string>
    <string>error</string>
  </array>
  <key>WorkingDirectory</key>
  <string>${dir}</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>CEDARLOOM_SERVICE</key>
    <string>launchd</string>
    <key>PATH</key>
    <string>${path}</string>
    <key>XDG_CONFIG_HOME</key>
    <string>${join(root, 'config')}</string>
    <key>XDG_STATE_HOME</key>
    <string>${join(root, 'state')}</string>
    <key>XDG_DATA_HOME</key>
    <string>${join(root, 'data')}</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key>
    <false/>
  </dict>
  <key>AbandonProcessGroup</key>
  <true/>
  <key>StandardOutPath</key>
  <string>${log}</string>
  <key>StandardErrorPath</key>
  <string>${log}</string>
</dict>
</plist>
`);
      assert.deepEqual(called(), [`launchctl print gui/${uid}`, `launchctl print gui/${uid}/cedarloom.watcher`, `launchctl print gui/${uid}/cedarloom.watcher`, `launchctl bootout gui/${uid}/cedarloom.watcher`, `launchctl bootstrap gui/${uid} ${file}`]);
      assert.deepEqual(run('stop'), { watcher: 'not running', workers: [], notStopped: [], kept: [] });
      assert.deepEqual(called().slice(5), [`launchctl print gui/${uid}/cedarloom.watcher`, `launchctl bootout gui/${uid}/cedarloom.watcher`, `launchctl print gui/${uid}`, `launchctl print gui/${uid}/cedarloom.watcher`]);
      assert.equal(existsSync(file), false);
    } else {
      const file = join(dir, 'cedarloom-watcher.service');
      assert.deepEqual(started, { service: file, log });
      assert.equal(readFileSync(file, 'utf8'), `# cedarloom start writes this file and cedarloom stop removes it.
[Unit]
Description=CedarLoom watcher supervisor

[Service]
ExecStart="${lasting(process.execPath)}" "${WATCHER}" "supervise" "error"
WorkingDirectory=${dir}
Environment="CEDARLOOM_SERVICE=systemd"
Environment="PATH=${path}"
Environment="XDG_CONFIG_HOME=${join(root, 'config')}"
Environment="XDG_STATE_HOME=${join(root, 'state')}"
Environment="XDG_DATA_HOME=${join(root, 'data')}"
StandardOutput=append:${log}
StandardError=append:${log}
Restart=on-failure
KillMode=process

[Install]
WantedBy=default.target
`);
      assert.deepEqual(called(), [`launchctl print gui/${uid}`, 'systemctl --user show-environment', `loginctl show-user ${uid} --property=Linger --value`, 'systemctl --user show cedarloom-watcher.service --property=LoadState --property=WorkingDirectory', `systemctl --user enable ${file}`, 'systemctl --user daemon-reload', 'systemctl --user restart cedarloom-watcher.service']);
      assert.deepEqual(run('stop'), { watcher: 'not running', workers: [], notStopped: [], kept: [] });
      assert.deepEqual(called().slice(7), ['systemctl --user show cedarloom-watcher.service --property=LoadState --property=WorkingDirectory', 'systemctl --user disable --now cedarloom-watcher.service', 'systemctl --user daemon-reload', ...called().slice(0, 4)]);
      assert.equal(existsSync(file), false);
    }
  }
});

test('watcher: start, end and stop leave a service that serves another state folder, or one not read, loaded and on disk', () => {
  for (const kind of ['launchd', 'systemd']) {
    const { root, dir, env } = home(`foreign-${kind}-`);
    const calls = join(root, 'calls'), served = join(root, 'served'), other = join(root, 'other & co', 'watcher');
    managers(kind, join(root, 'bin'), calls, served);
    const run = (command: string) => spawnSync(process.execPath, [WATCHER, command], { env, encoding: 'utf8' });
    const plist = join(root, 'Library', 'LaunchAgents', 'cedarloom.watcher.plist'), unit = join(dir, 'cedarloom-watcher.service');
    const text = `<key>WorkingDirectory</key>\n  <string>${other.replaceAll('&', '&amp;')}</string>`;
    mkdirSync(dirname(plist), { recursive: true });
    if (kind === 'launchd') writeFileSync(plist, text);
    const refused = (command: string, says: string) => {
      const out = run(command);
      assert.equal(out.status, 2, out.stdout);
      assert.ok(out.stderr.includes(says), out.stderr);
    };
    writeFileSync(served, other);
    const kept = `serves the state folder ${dirname(other)}, not ${dirname(dir)}, and is left as it is`;
    for (const command of ['start', 'end']) refused(command, kept);
    // The shell the printed command is pasted in may lack this one's environment.
    refused('start', ` && CEDARLOOM_STATE_DIR='${dirname(dir)}' XDG_CONFIG_HOME='${env.XDG_CONFIG_HOME}' '`);
    // An earlier version's start left its unit file here before the manager refused it.
    if (kind === 'systemd') writeFileSync(unit, '');
    const stopped = run('stop');
    assert.equal(stopped.status, 0, stopped.stderr);
    assert.ok(JSON.parse(stopped.stdout).service.includes(kept), stopped.stdout);
    writeFileSync(served, '');
    refused('start', `serves a state folder that was not read (${kind} names no working folder)`);
    // wx fails on a unit file that stop left.
    if (kind === 'systemd') writeFileSync(unit, '', { flag: 'wx' });
    const unread = run('stop');
    assert.equal(unread.status, 1, unread.stderr);
    assert.match(JSON.parse(unread.stdout).service, /^not unloaded: the state folder it serves was not read/);
    if (kind === 'launchd') {
      // The agent loaded is this folder's, but start would overwrite the file of the other's.
      writeFileSync(served, dir);
      refused('start', `serves the state folder ${dirname(other)},`);
      // Not loaded, but launchd loads it at the next login.
      rmSync(served);
      refused('start', `serves the state folder ${dirname(other)},`);
      assert.equal(run('stop').status, 0);
      assert.equal(readFileSync(plist, 'utf8'), text);
    }
    assert.deepEqual(readFileSync(calls, 'utf8').split('\n').filter((call) => call && !/^(launchctl print|systemctl --user show|loginctl show-user)/.test(call)), []);
  }
});

test('watcher: start drops the session tag: a watcher started with ORCA_PROVIDER_TREE set runs, and runs its programs, without it', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'supervised-tag-'));
  stopAfter(t, root);
  const bin = join(root, 'bin');
  const seen = join(root, 'seen');
  mkdirSync(bin);
  // Each gh call the watcher makes appends the tag it got, or unset.
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\necho "\${ORCA_PROVIDER_TREE-unset}" >> '${seen}'\necho "[]"\n`);
  chmodSync(join(bin, 'gh'), 0o755);
  // No service manager answers, so start runs the supervisor itself; HOME and XDG_CONFIG_HOME keep stop off the user's service files.
  for (const name of ['launchctl', 'systemctl']) writeFileSync(join(bin, name), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  const env = { ...process.env, ORCA_PROVIDER_TREE: 'session-1', HOME: root, XDG_CONFIG_HOME: join(root, 'config'), XDG_STATE_HOME: join(root, 'state'), XDG_DATA_HOME: join(root, 'data'), PATH: `${bin}:/usr/bin:/bin` };
  const run = (command: string) => JSON.parse(spawnSync(process.execPath, [WATCHER, command], { env, encoding: 'utf8' }).stdout);
  run('start');
  // The shell creates the file before it writes the line: wait for a whole line.
  await until(() => existsSync(seen) && readFileSync(seen, 'utf8').includes('\n'));
  assert.deepEqual([...new Set(readFileSync(seen, 'utf8').split('\n').filter(Boolean))], ['unset']);
});

test('watcher: a watcher ended by a signal and its supervisor each leave their end line at error level, with the start line the only lines at that log level', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'supervised-error-'));
  stopAfter(t, root);
  const bin = join(root, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\necho "[]"\n');
  chmodSync(join(bin, 'gh'), 0o755);
  mkdirSync(join(root, 'config', 'cedarloom'), { recursive: true });
  writeFileSync(join(root, 'config', 'cedarloom', 'cedarloom.json'), JSON.stringify({ watch: { logLevel: 'error' } }));
  // node on the PATH, as the guard hook the watcher probes runs on it. No service manager answers, so start runs the supervisor itself; HOME and XDG_CONFIG_HOME keep stop off the user's service files.
  for (const name of ['launchctl', 'systemctl']) writeFileSync(join(bin, name), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  const env = { ...process.env, HOME: root, XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: join(root, 'config'), PATH: `${bin}:${dirname(process.execPath)}:/usr/bin:/bin` };
  const run = (command: string) => JSON.parse(spawnSync(process.execPath, [WATCHER, command], { env, encoding: 'utf8' }).stdout);
  const dir = join(root, 'state', 'cedarloom', 'watcher');
  const log = () => (existsSync(join(dir, 'watcher.log')) ? readFileSync(join(dir, 'watcher.log'), 'utf8') : '');
  const record = () => JSON.parse(readFileSync(join(dir, 'watcher.json'), 'utf8'));
  run('start');
  // The watcher writes its own process into watcher.json once its signal handlers are set.
  await until(() => record().pid !== undefined);
  process.kill(record().pid, 'SIGTERM');
  await until(() => log().includes('restart in'));
  assert.deepEqual(run('stop'), { watcher: 'stopped', workers: [], notStopped: [], kept: [] });
  const lines = log().split('\n').filter((l) => /^\S+Z \w+ /.test(l));
  assert.equal(lines.length, 4, log());
  assert.match(lines[0]!, /^\S+Z error started$/);
  assert.match(lines[1]!, /^\S+Z error ended: signal SIGTERM after \d+ s, 0 workers alive$/);
  assert.match(lines[2]!, /^\S+Z error watcher ended: exit code 0 after \d+ s, 0 workers alive, restart in 10 s$/);
  assert.match(lines[3]!, /^\S+Z error supervisor ended: signal SIGTERM after \d+ s, 0 workers alive$/);
});

test('watcher: a run without a level, alone or under supervise, runs at watch.logLevel, and run verbose exits 2 with the usage line', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'supervised-level-'));
  stopAfter(t, root);
  const bin = join(root, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\necho "[]"\n');
  chmodSync(join(bin, 'gh'), 0o755);
  mkdirSync(join(root, 'config', 'cedarloom'), { recursive: true });
  writeFileSync(join(root, 'config', 'cedarloom', 'cedarloom.json'), JSON.stringify({ watch: { logLevel: 'error' } }));
  const env = { ...process.env, XDG_STATE_HOME: join(root, 'state'), XDG_DATA_HOME: join(root, 'data'), XDG_CONFIG_HOME: join(root, 'config'), PATH: `${bin}:/usr/bin:/bin` };
  // start makes the state folder, not run.
  mkdirSync(join(root, 'state', 'cedarloom', 'watcher'), { recursive: true });
  const file = join(root, 'state', 'cedarloom', 'watcher', 'watcher.json');
  const record = () => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {});
  for (const command of ['run', 'supervise']) {
    const child = spawn(process.execPath, [WATCHER, command], { env, stdio: 'ignore' });
    const exited = new Promise((resolve) => child.once('exit', resolve));
    try {
      // The watcher writes its own process into watcher.json once its signal handlers are set; under supervise, with its supervisor.
      let watcher: { pid?: number; level?: string; supervisor?: { pid?: number } } = {};
      await until(() => {
        watcher = record();
        return watcher.pid !== undefined && (command === 'run' ? watcher.pid === child.pid : watcher.supervisor?.pid === child.pid);
      });
      assert.ok(watcher.pid !== undefined, command);
      assert.equal(command === 'run' ? watcher.pid : watcher.supervisor?.pid, child.pid, command);
      assert.equal(watcher.level, 'error', command);
    } finally {
      child.kill('SIGTERM');
      await exited;
    }
  }
  const out = spawnSync(process.execPath, [WATCHER, 'run', 'verbose'], { env, encoding: 'utf8' });
  assert.equal(out.status, 2);
  assert.match(out.stderr, /^usage: cedarloom\.mts /);
});

test('status runs: each run of the last 7 days from its start line to its first end line, the watcher\'s own or the supervisor\'s, with the end\'s cause', () => {
  const log = [
    '2026-12-10T08:00:00.000Z error started',
    '2026-12-10T09:00:00.000Z error ended: signal SIGTERM after 60 min, 0 workers alive',
    '2026-12-10T09:00:01.000Z error supervisor ended: signal SIGTERM after 60 min, 0 workers alive',
    '2026-12-17T10:00:00.000Z error started',
    '2026-12-17T10:00:00.500Z info o/r#1: not picked: blocked by #2',
    '2026-12-17T11:00:00.000Z error watcher ended: signal SIGKILL after 60 min, 1 worker alive, restart in 10 s',
    '2026-12-17T11:00:10.000Z error started',
    '2026-12-17T12:00:00.000Z error ended: uncaught exception: x after 5 s failed after 60 min, 0 workers alive',
    '2026-12-17T12:00:00.100Z error watcher ended: exit code 7 after 60 min, 0 workers alive, restart in 20 s',
    '2026-12-17T12:00:20.000Z error started',
  ].join('\n');
  assert.deepEqual(runsOf(log, Date.parse('2026-12-18T12:00:00.000Z'), true), [
    { start: '2026-12-17T10:00:00.000Z', end: '2026-12-17T11:00:00.000Z', cause: 'signal SIGKILL', planned: false },
    { start: '2026-12-17T11:00:10.000Z', end: '2026-12-17T12:00:00.000Z', cause: 'uncaught exception: x after 5 s failed', planned: false },
    { start: '2026-12-17T12:00:20.000Z', end: null, cause: null, planned: null },
  ]);
  // A run whose end no line holds counts until its last line, and until now only while the watcher runs.
  const unended = '2026-12-01T10:00:00.000Z error started\n2026-12-11T13:00:00.000Z info o/r#1: merged\n';
  assert.deepEqual(runsOf(unended, Date.parse('2026-12-18T12:00:00.000Z'), false), [{ start: '2026-12-01T10:00:00.000Z', end: null, cause: null, planned: false }]);
  assert.deepEqual(runsOf(unended, Date.parse('2026-12-19T12:00:00.000Z'), false), []);
  assert.deepEqual(runsOf(unended, Date.parse('2026-12-19T12:00:00.000Z'), true), [{ start: '2026-12-01T10:00:00.000Z', end: null, cause: null, planned: null }]);
  // The watcher script's status: a record whose processes run no more, and a log whose last run logged no end and is older than 7 days.
  const root = mkdtempSync(join(tmpdir(), 'status-runs-'));
  const dir = join(root, 'state', 'cedarloom', 'watcher');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'watcher.json'), JSON.stringify({ pid: 999999999, started: 'x', at: '2020-01-01T00:00:00.000Z', supervisor: { pid: 999999998, started: 'y', at: '2020-01-01T00:00:00.000Z' } }));
  writeFileSync(join(dir, 'watcher.log'), '2020-01-01T00:00:00.000Z error started\n');
  const out = spawnSync(process.execPath, [WATCHER, 'status'], { env: { ...process.env, XDG_STATE_HOME: join(root, 'state') }, encoding: 'utf8' });
  assert.equal(out.status, 0, out.stderr);
  const s = JSON.parse(out.stdout);
  assert.deepEqual([s.running, s.started, s.supervisor, s.runs], [false, null, null, []]);
});

test('watcher status --full: adds the resources and the count of the workers that run, null for a count it cannot read', () => {
  const root = mkdtempSync(join(tmpdir(), 'status-full-'));
  const dir = join(root, 'state', 'cedarloom', 'watcher');
  mkdirSync(dir, { recursive: true });
  const job = (id: string, more?: object) => ({ job: id, sessionProvider: 'claude', repo: 'o/r', branch: `fix/${id}`, started: '2026-01-01T00:00:00.000Z', ...more });
  writeFileSync(join(dir, 'jobs.json'), JSON.stringify([job('a'), job('b'), job('c', { stopped: true }), job('d', { handled: true })]));
  const status = (...args: string[]) => spawnSync(process.execPath, [WATCHER, 'status', ...args], { env: { ...process.env, XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: join(root, 'config') }, encoding: 'utf8' });
  const full = status('--full');
  assert.equal(full.status, 0, full.stderr);
  const s = JSON.parse(full.stdout);
  assert.deepEqual([s.running, s.runningWorkers, s.resources.components.map((c: { id: string }) => c.id)], [false, 2, ['workers', 'watcher', 'app', 'sandbox', 'other']]);
  assert.deepEqual(Object.keys(JSON.parse(status().stdout)).filter((k) => k === 'resources' || k === 'runningWorkers'), []);
  writeFileSync(join(dir, 'jobs.json'), '{');
  const unread = status('--full');
  assert.equal(unread.status, 1);
  assert.match(unread.stderr, /^warning: running workers: /m);
  assert.equal(JSON.parse(unread.stdout).runningWorkers, null);
});

test('watcher status: exits 1 with a warning and still prints JSON when watcher.log or user config cannot be read', () => {
  const root = mkdtempSync(join(tmpdir(), 'status-unread-'));
  const state = join(root, 'state');
  const dir = join(state, 'cedarloom', 'watcher');
  mkdirSync(join(dir, 'watcher.log'), { recursive: true });
  const badLog = spawnSync(process.execPath, [WATCHER, 'status'], { env: { ...process.env, XDG_STATE_HOME: state, XDG_CONFIG_HOME: join(root, 'empty-config') }, encoding: 'utf8' });
  assert.equal(badLog.status, 1, badLog.stderr);
  assert.match(badLog.stderr, /^warning: .*watcher\.log not read, no runs:/m);
  assert.deepEqual(JSON.parse(badLog.stdout).runs, []);

  const config = join(root, 'config');
  mkdirSync(join(config, 'cedarloom'), { recursive: true });
  writeFileSync(join(config, 'cedarloom', 'cedarloom.json'), '{');
  const badConfig = spawnSync(process.execPath, [WATCHER, 'status'], { env: { ...process.env, XDG_STATE_HOME: join(root, 'empty-state'), XDG_CONFIG_HOME: config }, encoding: 'utf8' });
  assert.equal(badConfig.status, 1, badConfig.stderr);
  assert.match(badConfig.stderr, /^warning: config not read, no autonomy:/m);
  assert.equal(JSON.parse(badConfig.stdout).autonomy, undefined);
});

test('runsOf: classifies planned stops (stop, update, restart, handover, shutdown) vs unplanned ends (crash, error exit, unknown signal, missing end)', () => {
  const log = [
    '2026-12-17T01:00:00.000Z error started',
    '2026-12-17T02:00:00.000Z error ended: planned (stop) after 60 min, 0 workers alive',
    '2026-12-17T02:05:00.000Z error started',
    '2026-12-17T03:00:00.000Z error ended: planned (update) after 55 min, 0 workers alive',
    '2026-12-17T03:01:00.000Z error started',
    '2026-12-17T04:00:00.000Z error ended: planned (restart) after 59 min, 0 workers alive',
    '2026-12-17T04:01:00.000Z error started',
    '2026-12-17T05:00:00.000Z error ended: planned (handover) after 59 min, 0 workers alive',
    '2026-12-17T05:01:00.000Z error started',
    '2026-12-17T06:00:00.000Z error ended: planned (shutdown) after 59 min, 0 workers alive',
    '2026-12-17T07:01:00.000Z error started',
    '2026-12-17T08:00:00.000Z error ended: unhandled rejection: boom after 59 min, 0 workers alive',
    '2026-12-17T08:01:00.000Z error started',
    '2026-12-17T09:00:00.000Z error ended: exit code 1 after 59 min, 0 workers alive',
    '2026-12-17T09:01:00.000Z error started',
    '2026-12-17T10:00:00.000Z error ended: signal SIGTERM after 59 min, 0 workers alive',
    '2026-12-17T10:01:00.000Z error started',
    '2026-12-17T10:30:00.000Z info o/r#1: poll done',
    '2026-12-17T11:00:00.000Z error started',
  ].join('\n');
  assert.deepEqual(runsOf(log, Date.parse('2026-12-18T12:00:00.000Z'), true), [
    { start: '2026-12-17T01:00:00.000Z', end: '2026-12-17T02:00:00.000Z', cause: 'stop', planned: true },
    { start: '2026-12-17T02:05:00.000Z', end: '2026-12-17T03:00:00.000Z', cause: 'update', planned: true },
    { start: '2026-12-17T03:01:00.000Z', end: '2026-12-17T04:00:00.000Z', cause: 'restart', planned: true },
    { start: '2026-12-17T04:01:00.000Z', end: '2026-12-17T05:00:00.000Z', cause: 'handover', planned: true },
    { start: '2026-12-17T05:01:00.000Z', end: '2026-12-17T06:00:00.000Z', cause: 'shutdown', planned: true },
    { start: '2026-12-17T07:01:00.000Z', end: '2026-12-17T08:00:00.000Z', cause: 'unhandled rejection: boom', planned: false },
    { start: '2026-12-17T08:01:00.000Z', end: '2026-12-17T09:00:00.000Z', cause: 'exit code 1', planned: false },
    { start: '2026-12-17T09:01:00.000Z', end: '2026-12-17T10:00:00.000Z', cause: 'signal SIGTERM', planned: false },
    { start: '2026-12-17T10:01:00.000Z', end: null, cause: null, planned: false },
    { start: '2026-12-17T11:00:00.000Z', end: null, cause: null, planned: null },
  ]);
  // A supervisor "watcher ended:" line is never planned, even if its text starts with planned (...).
  const sup = '2026-12-17T01:00:00.000Z error started\n2026-12-17T02:00:00.000Z error watcher ended: planned (stop) after 60 min, 0 workers alive\n';
  assert.deepEqual(runsOf(sup, Date.parse('2026-12-18T12:00:00.000Z'), false), [
    { start: '2026-12-17T01:00:00.000Z', end: '2026-12-17T02:00:00.000Z', cause: 'planned (stop)', planned: false },
  ]);
});

test('watcher: planned stops (stop, update, restart, handover, shutdown) record their reason before exiting, while unknown signals and stale intents record unplanned', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'supervised-reasons-'));
  stopAfter(t, root);
  const bin = join(root, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\necho "[]"\n', { mode: 0o755 });
  for (const name of ['launchctl', 'systemctl']) writeFileSync(join(bin, name), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  mkdirSync(join(root, 'config', 'cedarloom'), { recursive: true });
  writeFileSync(join(root, 'config', 'cedarloom', 'cedarloom.json'), JSON.stringify({ watch: { logLevel: 'error' } }));
  const env = { HOME: root, XDG_CONFIG_HOME: join(root, 'config'), XDG_STATE_HOME: join(root, 'state'), XDG_DATA_HOME: join(root, 'data'), PATH: `${bin}:/usr/bin:/bin` };
  const dir = join(root, 'state', 'cedarloom', 'watcher');
  const logFile = join(dir, 'watcher.log');
  const log = () => (existsSync(logFile) ? readFileSync(logFile, 'utf8') : '');
  const record = () => (existsSync(join(dir, 'watcher.json')) ? JSON.parse(readFileSync(join(dir, 'watcher.json'), 'utf8')) : {});
  const runCmd = (extraEnv: Record<string, string>, ...args: string[]) => {
    const out = spawnSync(process.execPath, [WATCHER, ...args], { env: { ...env, ...extraEnv }, encoding: 'utf8', timeout: HANG, killSignal: 'SIGKILL' });
    assert.equal(out.status, 0, `${args.join(' ')}: ${out.stderr}`);
    return JSON.parse(out.stdout);
  };
  const starts = () => log().match(/ started\n/g)?.length ?? 0;
  try {
    // 1. stop -> planned (stop)
    runCmd({}, 'start');
    await until(() => starts() === 1 && record().pid !== undefined);
    assert.equal(runCmd({}, 'stop').watcher, 'stopped');

    // 2. end with CEDARLOOM_END_REASON=update -> planned (update)
    runCmd({}, 'start');
    await until(() => starts() === 2 && record().pid !== undefined);
    assert.equal(runCmd({ CEDARLOOM_END_REASON: 'update' }, 'end').watcher, 'stopped');

    // 3. end (default) -> planned (restart)
    runCmd({}, 'start');
    await until(() => starts() === 3 && record().pid !== undefined);
    assert.equal(runCmd({}, 'end').watcher, 'stopped');
    let runs = runCmd({}, 'status').runs;
    assert.deepEqual(runs.map((r: { cause: string; planned: boolean }) => [r.cause, r.planned]), [['stop', true], ['update', true], ['restart', true]]);

    // 4. supervise handover: kill supervisor with SIGKILL, start a new supervisor while orphan watcher runs -> planned (handover)
    const supPid = runCmd({}, 'start').pid;
    await until(() => starts() === 4 && record().pid !== undefined);
    const orphanPid = record().pid;
    process.kill(supPid, 'SIGKILL');
    await until(() => { try { process.kill(supPid, 0); return false; } catch { return true; } });
    const handoverSup = spawn(process.execPath, [WATCHER, 'supervise', 'error'], {
      env: { ...env, CEDARLOOM_SERVICE: 'launchd' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let handoverEnded = false;
    const exited = new Promise<void>((resolve) => handoverSup.once('exit', () => { handoverEnded = true; resolve(); }));
    const chunks: Buffer[] = [];
    handoverSup.stdout.on('data', (c) => { chunks.push(c); });
    handoverSup.stderr.on('data', (c) => { chunks.push(c); });
    try {
      // Wait until the orphan watcher ended and the new supervisor started a replacement watcher.
      await until(() => record().supervisor?.pid === handoverSup.pid && record().pid !== undefined && record().pid !== orphanPid);
      assert.match(log(), /error ended: planned \(handover\) after \d+ s, 0 workers alive/);
      // Wait until replacement watcher has logged started in handoverSup's output, then send SIGTERM to the service-managed supervisor -> planned (shutdown)
      await until(() => Buffer.concat(chunks).toString('utf8').includes(' started\n'));
      handoverSup.kill('SIGTERM');
      await until(() => handoverEnded);
      assert.equal(handoverEnded, true, 'handover supervisor exited on SIGTERM');
      await exited;
    } finally {
      if (!handoverEnded) {
        try { handoverSup.kill('SIGKILL'); } catch { /* ended */ }
      }
    }
    const finalText = Buffer.concat(chunks).toString('utf8');
    assert.match(finalText, /error ended: planned \(shutdown\) after \d+ s, 0 workers alive/);
    const handoverRuns = runsOf(`${log()}${finalText}`, Date.now(), false);
    assert.equal(handoverRuns.at(-2)?.cause, 'handover');
    assert.equal(handoverRuns.at(-2)?.planned, true);
    assert.equal(handoverRuns.at(-1)?.cause, 'shutdown');
    assert.equal(handoverRuns.at(-1)?.planned, true);

    // 5. A stale stop intent with matching PID but a different start time must not classify an unknown SIGTERM as planned.
    runCmd({}, 'start');
    await until(() => starts() === 5 && record().pid !== undefined);
    writeFileSync(join(dir, 'stop-reason.json'), JSON.stringify({ reason: 'stop', targets: [{ pid: record().pid, started: 'stale-start-time' }], at: '2025-01-01T00:00:00.000Z' }));
    const beforeRestarts = log().match(/restart in/g)?.length ?? 0;
    process.kill(record().pid, 'SIGTERM');
    await until(() => (log().match(/restart in/g)?.length ?? 0) > beforeRestarts);
    assert.equal(runCmd({}, 'stop').watcher, 'stopped');
    runs = runCmd({}, 'status').runs;
    assert.deepEqual([runs.at(-1)?.cause, runs.at(-1)?.planned], ['signal SIGTERM', false]);

    // 6. A running watcher at logLevel off must not turn a prior missing-end run into planned: null.
    const priorStart = new Date(Date.now() - 60_000).toISOString();
    writeFileSync(logFile, `${priorStart} error started\n`);
    writeFileSync(join(root, 'config', 'cedarloom', 'cedarloom.json'), JSON.stringify({ watch: { logLevel: 'off' } }));
    runCmd({}, 'start');
    await until(() => record().pid !== undefined && record().level === 'off');
    runs = runCmd({}, 'status').runs;
    assert.deepEqual(runs, [{ start: priorStart, end: null, cause: null, planned: false }]);
    assert.equal(runCmd({}, 'stop').watcher, 'stopped');
  } finally {
    // Bounded apart from HANG, so that a watcher that will not stop leaves the job time to report it.
    spawnSync(process.execPath, [WATCHER, 'stop'], { env, timeout: 30_000, killSignal: 'SIGKILL' });
  }
});
