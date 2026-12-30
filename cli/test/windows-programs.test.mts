import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { invocation, onPath, run, SUPERVISOR } from '../src/process.mts';
import { testFolder } from '../../packages/shared/test/temp.mts';

const folder = (t: TestContext, prefix: string) => {
  const path = testFolder(prefix);
  t.after(() => rmSync(path, { recursive: true, force: true }));
  return path;
};

test('windows programs: a program is found by its PATHEXT name on Windows, such as npm.cmd beside the npm shell script', (t) => {
  const bin = folder(t, 'cl-pathext-');
  writeFileSync(join(bin, 'npm'), '#!/bin/sh\n');
  writeFileSync(join(bin, 'npm.cmd'), '@echo off\r\n');
  const env = { PATH: bin, PATHEXT: '.COM;.EXE;.BAT;.CMD' };
  assert.equal(onPath('npm', env, 'win32'), join(bin, 'npm.cmd'));
  assert.equal(onPath('npm', env, 'linux'), join(bin, 'npm'));
  assert.equal(onPath('claude', env, 'win32'), undefined);
});

test('windows programs: a .cmd program starts through cmd.exe under the supervisor with each argument quoted, and one cmd.exe would read is refused', () => {
  const npm = 'C:\\Users\\Wow!\\AppData\\Roaming\\npm\\npm.cmd';
  const how = invocation(npm, ['install', '-g', '@cedarloom/cli@0.49.0'], 300000, 'win32', 'C:\\Windows');
  assert.deepEqual(how, {
    file: process.execPath,
    args: ['-e', SUPERVISOR, '300000', 'C:\\Windows\\System32\\taskkill.exe', 'C:\\Windows\\System32\\cmd.exe', '""C:\\Users\\Wow!\\AppData\\Roaming\\npm\\npm.cmd" "install" "-g" "@cedarloom/cli@0.49.0""'],
    supervised: true,
  });
  for (const arg of ['%PATH%', '!PATH!', 'a"&calc', 'line\nbreak', 'C:\\folder\\'])
    assert.deepEqual(invocation(npm, [arg], 0, 'win32'), { refused: 'an argument holds a character cmd.exe would read' }, arg);
  assert.deepEqual(invocation('C:\\Users\\100%\\npm.cmd', [], 0, 'win32'), { refused: 'its path holds a character cmd.exe would read' });
  assert.deepEqual(invocation('C:\\bin\\node.exe', ['%PATH%'], 0, 'win32'), { file: 'C:\\bin\\node.exe', args: ['%PATH%'], supervised: false });
  assert.deepEqual(invocation('/usr/bin/npm.cmd', ['%PATH%'], 0, 'linux'), { file: '/usr/bin/npm.cmd', args: ['%PATH%'], supervised: false });
});

test('windows programs: the supervisor hands cmd.exe its command line, passes on the exit code, and ends the tree at the time limit', { skip: process.platform === 'win32' }, async (t) => {
  const bin = folder(t, 'cl-supervisor-');
  // Stand-ins: cmd prints the command line it got and runs it as a shell line in a child of its own, whose PID it writes down;
  // taskkill ends the PID it gets and that PID's children, as /T does.
  const cmd = join(bin, 'cmd');
  writeFileSync(cmd, `#!/bin/sh\necho "$5"\n/bin/sh -c "$5" >/dev/null 2>&1 &\necho $! > ${join(bin, 'program')}\nwait $!\n`);
  const taskkill = join(bin, 'taskkill');
  writeFileSync(taskkill, '#!/bin/sh\npkill -9 -P "$4"\nkill -9 "$4"\n');
  chmodSync(cmd, 0o755);
  chmodSync(taskkill, 0o755);
  const supervised = (limit: number, line: string) => spawnSync(process.execPath, ['-e', SUPERVISOR, String(limit), taskkill, cmd, line], { encoding: 'utf8' });
  const passed = supervised(0, 'exit 3');
  assert.deepEqual([passed.status, passed.stdout], [3, 'exit 3\n']);
  const late = supervised(200, 'sleep 30');
  assert.equal(late.status, 124);
  assert.match(late.stderr, /stopped at the time limit of 200 ms/);
  const program = Number(readFileSync(join(bin, 'program'), 'utf8'));
  const running = () => { try { process.kill(program, 0); return true; } catch { return false; } };
  for (let tries = 0; running() && tries < 50; tries += 1) await new Promise((done) => setTimeout(done, 20));
  assert.equal(running(), false);
});

// On a Windows machine, as CI's windows job runs this file.
const windows = { skip: process.platform !== 'win32' };

test('windows programs: on Windows, cedarloom update finds npm.cmd on PATH and runs it', windows, () => {
  const npm = onPath('npm');
  assert.match(npm ?? '', /\\npm\.cmd$/i);
  const out = run(npm ?? '', ['--version'], { timeout: 60_000 });
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout.trim(), /^\d+\.\d+\.\d+/);
});

test('windows programs: on Windows, a .cmd program past its time limit ends with the program it started', windows, (t) => {
  const bin = folder(t, 'cl-cmd-limit-');
  const started = join(bin, 'started');
  const finished = join(bin, 'finished');
  // The .cmd starts Node.js, which writes one file at once and the other after 60 s unless the tree ends at the 3 s limit: a slow machine needs over 10 s to end it.
  writeFileSync(join(bin, 'slow.cmd'), `@"${process.execPath}" -e "const fs = require('fs'); fs.writeFileSync(process.argv[1], ''); setTimeout(() => fs.writeFileSync(process.argv[2], ''), 60000)" "${started}" "${finished}"\r\n`);
  const out = run(join(bin, 'slow.cmd'), [], { timeout: 3000 });
  assert.equal(out.status, 124, out.stderr);
  // run returns only when every holder of the program's output has ended, so a Node.js left running would have written the file by now.
  assert.deepEqual([existsSync(started), existsSync(finished)], [true, false]);
});
