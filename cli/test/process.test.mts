import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { testFolder } from '../../packages/shared/test/temp.mts';
import { started } from '../src/process.mts';

// A shell command that starts a program which keeps stdout open, and the process ID of that program once it runs.
const leaver = (t: TestContext) => {
  const folder = testFolder('cl-process-'), file = join(folder, 'pid');
  const pid = () => (existsSync(file) ? Number(readFileSync(file, 'utf8')) : 0);
  t.after(() => {
    try { if (pid()) process.kill(pid(), 'SIGKILL'); } catch { /* it has ended, as it should */ }
    rmSync(folder, { recursive: true, force: true });
  });
  return { line: `sleep 300 & echo $! > '${file}'; echo said`, pid };
};
const runs = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const ended = async (pid: number) => { for (let i = 0; i < 100 && runs(pid); i++) await new Promise((go) => setTimeout(go, 50)); return !runs(pid); };

test('processes: at its time limit a started program ends with the one it left running on its output', { timeout: 20_000 }, async (t) => {
  const { line, pid } = leaver(t);
  const out = await started('/bin/sh', ['-c', `${line}; wait`], { timeout: 1_000, killSignal: 'SIGKILL' });
  assert.deepEqual(out, { status: 1, stdout: 'said\n', stderr: '' });
  assert.ok(await ended(pid()));
});

test('processes: a stop of the command ends what it started under a time limit', { timeout: 20_000 }, async (t) => {
  const { line, pid } = leaver(t);
  const source = fileURLToPath(new URL('../src/process.mts', import.meta.url));
  const command = spawn(process.execPath, ['--input-type=module', '-e', `const { started } = await import(${JSON.stringify(source)}); await started('/bin/sh', ['-c', ${JSON.stringify(`${line}; wait`)}], { timeout: 60_000 });`], { stdio: 'ignore' });
  while (!pid()) await new Promise((go) => setTimeout(go, 50));
  command.kill('SIGTERM');
  assert.deepEqual(await once(command, 'exit'), [null, 'SIGTERM']);
  assert.ok(await ended(pid()));
});
