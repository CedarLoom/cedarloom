import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { onPath } from '../src/plugin.mts';
import { invocation } from '../src/process.mts';

test('windows programs: a program is found by its PATHEXT name on Windows, such as npm.cmd beside the npm shell script', (t) => {
  const bin = mkdtempSync(join(tmpdir(), 'cl-pathext-'));
  t.after(() => rmSync(bin, { recursive: true, force: true }));
  writeFileSync(join(bin, 'npm'), '#!/bin/sh\n');
  writeFileSync(join(bin, 'npm.cmd'), '@echo off\r\n');
  const env = { PATH: bin, PATHEXT: '.COM;.EXE;.BAT;.CMD' };
  assert.equal(onPath('npm', env, 'win32'), join(bin, 'npm.cmd'));
  assert.equal(onPath('npm', env, 'linux'), join(bin, 'npm'));
  assert.equal(onPath('claude', env, 'win32'), undefined);
});

test('windows programs: a .cmd program starts through cmd.exe with each argument quoted, and one cmd.exe would read is refused', () => {
  const npm = 'C:\\Program Files (x86)\\nodejs\\npm.cmd';
  assert.deepEqual(invocation(npm, ['install', '-g', '@cedarloom/cli@0.49.0'], 'win32', 'C:\\Windows'), {
    file: 'C:\\Windows\\System32\\cmd.exe',
    args: ['/d', '/s', '/c', '""C:\\Program Files (x86)\\nodejs\\npm.cmd" "install" "-g" "@cedarloom/cli@0.49.0""'],
    verbatim: true,
  });
  for (const arg of ['%PATH%', '!PATH!', 'a"&calc', 'line\nbreak', 'C:\\folder\\']) assert.equal(invocation(npm, [arg], 'win32'), null, arg);
  assert.deepEqual(invocation('C:\\bin\\node.exe', ['%PATH%'], 'win32'), { file: 'C:\\bin\\node.exe', args: ['%PATH%'], verbatim: false });
  assert.deepEqual(invocation('/usr/bin/npm.cmd', ['%PATH%'], 'linux'), { file: '/usr/bin/npm.cmd', args: ['%PATH%'], verbatim: false });
});
