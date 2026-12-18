import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { onPath } from '../src/plugin.mts';
import { invocation, SUPERVISOR } from '../src/process.mts';

const folder = (t, prefix) => {
  const path = mkdtempSync(join(tmpdir(), prefix));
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

test('windows programs: the supervisor hands cmd.exe its command line, passes on the exit code, and ends the tree at the time limit', { skip: process.platform === 'win32' }, (t) => {
  const bin = folder(t, 'cl-supervisor-');
  // Stand-ins: cmd prints the command line it got and runs it as a shell line; taskkill kills the PID it gets.
  const cmd = join(bin, 'cmd');
  writeFileSync(cmd, '#!/bin/sh\necho "$5"\nexec /bin/sh -c "$5"\n');
  const taskkill = join(bin, 'taskkill');
  writeFileSync(taskkill, '#!/bin/sh\nkill -9 "$4"\n');
  chmodSync(cmd, 0o755);
  chmodSync(taskkill, 0o755);
  const supervised = (limit, line) => spawnSync(process.execPath, ['-e', SUPERVISOR, String(limit), taskkill, cmd, line], { encoding: 'utf8' });
  const passed = supervised(0, 'exit 3');
  assert.deepEqual([passed.status, passed.stdout], [3, 'exit 3\n']);
  const late = supervised(200, 'sleep 30');
  assert.equal(late.status, 124);
  assert.match(late.stderr, /stopped at the time limit of 200 ms/);
});
