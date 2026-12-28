import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { runStep } from '../src/point-step.mts';

// Runs code in node as a ready.before step, whose time is 30 seconds, in a folder where it writes the pid of a process it leaves to left.
function step(t: TestContext, code: string) {
  const cwd = mkdtempSync(join(tmpdir(), 'point-step-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const leave = (detached: boolean) => `const left = require('node:child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 90000)'], { stdio: 'inherit', detached: ${detached} }); left.unref(); require('node:fs').writeFileSync('left', String(left.pid));`;
  const result = runStep('ready.before', { run: ['node', '-e', code.replace('LEAVE_APART', leave(true)).replace('LEAVE', leave(false))], layer: 'user' }, { issue: 7 }, cwd);
  return { result, left: () => Number(readFileSync(join(cwd, 'left'), 'utf8')) };
}
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
// A killed process stays listed until the system collects it.
async function gone(pid: number) {
  for (let i = 0; i < 100 && alive(pid); i++) await sleep(50);
  return !alive(pid);
}
const PASS = `console.log(JSON.stringify({ pass: JSON.parse(require('node:fs').readFileSync(0, 'utf8')).issue === 7, text: 'x'.repeat(60000) }));`;

test('a run step that leaves a background process passes at once with its whole verdict, and the process is ended', async (t) => {
  const { result, left } = step(t, `LEAVE ${PASS}`);
  assert.equal(result.verdict, 'pass', result.text);
  assert.equal(result.text.length, 60000);
  assert.ok(result.ms < 20_000, `took ${result.ms} ms`);
  assert.ok(await gone(left()));
});

test('a run step ends when its own process does, also where a process outside its group holds its output open', (t) => {
  const { result, left } = step(t, `LEAVE_APART ${PASS}`);
  process.kill(left(), 'SIGKILL');
  assert.equal(result.verdict, 'pass', result.text);
  assert.ok(result.ms < 20_000, `took ${result.ms} ms`);
});

test('a run step that itself runs too long, or prints too much, is void though it printed a pass, and its background process is ended', async (t) => {
  const late = step(t, `LEAVE console.log('{"pass":true}'); setTimeout(() => {}, 90000);`);
  assert.deepEqual([late.result.verdict, late.result.text], ['void', 'ran past 30 seconds']);
  assert.ok(await gone(late.left()));
  const long = step(t, `LEAVE console.log('{"pass":true}' + ' '.repeat(65536)); setTimeout(() => {}, 90000);`);
  assert.deepEqual([long.result.verdict, long.result.text], ['void', 'printed more than 65536 bytes']);
  assert.ok(await gone(long.left()));
});
