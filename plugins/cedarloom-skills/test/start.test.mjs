import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { text } from 'node:stream/consumers';
import { test } from 'node:test';
import { detectCedarLoom } from '../lib/detect.mts';
import { executable } from '../lib/git.mts';
import { crossSpawn } from '../lib/start.mts';
import { fakeCli } from './fake-cli.mjs';

const OPTIONS = { encoding: 'utf8', windowsHide: true, timeout: 30_000, killSignal: 'SIGKILL' };
const ARGUMENTS = [
  '', ' ', 'two words', '"quoted"', 'a "b" c', "it's", 'a&b', '& echo injected', '"& echo injected', '" & echo injected & "', '%PATH%', '100%', '%%', '%cd:~,%',
  '^', 'a^b', '^^&', '!PATH!', 'a|b', '<in', '>out', '(x)', '\\', 'C:\\dir\\', 'C:\\two words\\', '\\"', '\\\\"x', '*', '?', '$HOME', '`id`', ';,=', '--flag=a b', '\u00fc \u65e5\u672c',
];

function folder(t) {
  const dir = mkdtempSync(join(tmpdir(), 'skills start test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  return dir;
}

test('every argument reaches a CLI that npm installed as it was given', async (t) => {
  const dir = folder(t);
  fakeCli(dir, 'echo-args', 'process.stdout.write(JSON.stringify(process.argv.slice(2)));');
  const cli = executable('echo-args', dir);
  const sync = crossSpawn().spawnSync(cli, ARGUMENTS, OPTIONS);
  assert.deepEqual([sync.error, sync.status, sync.stderr], [undefined, 0, '']);
  assert.deepEqual(JSON.parse(sync.stdout), ARGUMENTS);
  const child = crossSpawn().spawn(cli, ARGUMENTS, { windowsHide: true, timeout: 30_000, killSignal: 'SIGKILL' });
  const [out, [code]] = await Promise.all([text(child.stdout), once(child, 'close')]);
  assert.equal(code, 0);
  assert.deepEqual(JSON.parse(out), ARGUMENTS);
});

test('an argument with a line break arrives whole or is refused, never cut', (t) => {
  const dir = folder(t);
  const cli = fakeCli(dir, 'echo-args', 'process.stdout.write(JSON.stringify(process.argv.slice(2)));');
  const start = () => crossSpawn().spawnSync(cli, ['one\ntwo'], OPTIONS);
  // cmd.exe ends a command at a line break.
  if (process.platform === 'win32') assert.throws(start, { code: 'ERR_INVALID_ARG_VALUE' });
  else assert.deepEqual(JSON.parse(start().stdout), ['one\ntwo']);
});

test('a batch file finds the programs it names in PATH, never in the current folder', { skip: process.platform !== 'win32' && 'only cmd.exe looks in the current folder first' }, (t) => {
  const dir = folder(t);
  for (const [name, text] of [['project', 'planted'], ['bin', 'installed']]) {
    mkdirSync(join(dir, name));
    writeFileSync(join(dir, name, 'probe.cmd'), `@echo ${text}\r\n`);
  }
  writeFileSync(join(dir, 'bin/outer.cmd'), '@"probe"\r\n');
  const env = { ...process.env, PATH: join(dir, 'bin') };
  const without = spawnSync(process.env.comspec, ['/d', '/c', 'outer'], { ...OPTIONS, cwd: join(dir, 'project'), env });
  assert.equal(without.stdout.trim(), 'planted', 'the danger this test is about');
  const r = crossSpawn().spawnSync(join(dir, 'bin/outer.cmd'), [], { ...OPTIONS, cwd: join(dir, 'project'), env });
  assert.equal(r.stdout.trim(), 'installed', r.stderr);
});

test('a cedarloom that does not start is named, not skipped silently', (t) => {
  const dir = folder(t);
  fakeCli(dir, 'cedarloom', '');
  const { mock } = t.mock.method(process.stderr, 'write', () => true);
  assert.equal(detectCedarLoom({ pathEnv: dir, cwd: join(dir, 'gone') }), null);
  assert.equal(mock.callCount(), 1);
  assert.match(mock.calls[0].arguments[0], /ENOENT; running without CedarLoom\n$/);
});
