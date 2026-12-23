// packages/shared/test/temp.mts: a run's temp folders are gone after a failed or stopped run, and an old ended run's folder at the next one.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { testFolder } from '../../packages/shared/test/temp.mts';

const helper = new URL('../../packages/shared/test/temp.mts', import.meta.url).href;
// A run of its own under base, which makes a folder and ends as `end` says.
const run = (base, end) => spawnSync(process.execPath, ['--input-type=module', '-e', `const { testFolder } = await import(${JSON.stringify(helper)}); testFolder('a-'); ${end}`], { env: { PATH: process.env.PATH, TMPDIR: base, TEMP: base, TMP: base }, encoding: 'utf8', timeout: 30_000 });

test('a failed and a stopped run leave no folder', { skip: process.platform === 'win32' }, () => {
  const base = testFolder('temp-');
  for (const [end, status, signal] of [["throw new Error('failed')", 1, null], ["process.kill(process.pid, 'SIGTERM'); setInterval(() => {}, 1000)", null, 'SIGTERM']]) {
    const r = run(base, end);
    assert.deepEqual([r.status, r.signal, readdirSync(base)], [status, signal, []], r.stderr);
  }
});

test('a run removes the folders older than a day of ended runs, and no other', () => {
  const base = testFolder('temp-'), ended = spawnSync(process.execPath, ['-e', '']).pid, old = new Date(Date.now() - 2 * 86_400_000);
  const folders = [`cl-run-${ended}-old`, `cl-run-${ended}-new`, `cl-run-${process.pid}-old`, 'other-old'];
  for (const name of folders) {
    mkdirSync(join(base, name));
    if (name.endsWith('old')) utimesSync(join(base, name), old, old);
  }
  run(base, '');
  assert.deepEqual(folders.map((name) => existsSync(join(base, name))), [false, true, true, true]);
});
