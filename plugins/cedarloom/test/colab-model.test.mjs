import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { down, up } from '../providers/model/colab.mts';

// A fake Colab CLI and ssh: each logs its argv and stdin. colab refuses `new` for the GPUs in FAKE_NO_GPU, and takes 2 seconds for it
// with FAKE_SLOW_NEW; ssh -N (the tunnel) ends at once, as a tunnel whose port is taken does.
const COLAB = `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify({ program: 'colab', args, stdin: args[2] === 'exec' ? fs.readFileSync(0, 'utf8') : '' }) + '\\n');
if (args[2] === 'sessions') console.log('[colab] No active sessions found on server.');
if (args[2] === 'new' && process.env.FAKE_SLOW_NEW) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2000);
if (args[2] === 'new' && (process.env.FAKE_NO_GPU || '').split(',').includes(args.at(-1))) { console.error('[colab] Backend returned HTTP 503'); process.exit(1); }
`;
const SSH = `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
const stdin = args.includes('-N') ? '' : fs.readFileSync(0, 'utf8');
fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify({ program: 'ssh', args, stdin }) + '\\n');
if (args.includes('-N')) { console.error('bind [127.0.0.1]:18000: Address already in use'); process.exit(255); }
`;

function fake(more = {}) {
  const root = mkdtempSync(join(tmpdir(), 'colab-model-'));
  const bin = join(root, 'bin'), log = join(root, 'calls.jsonl');
  mkdirSync(bin);
  for (const [name, text] of [['colab', COLAB], ['ssh', SSH]]) { writeFileSync(join(bin, name), text); chmodSync(join(bin, name), 0o755); }
  writeFileSync(log, '');
  const env = { PATH: `${bin}:${dirname(process.execPath)}:/usr/bin:/bin`, HOME: root, XDG_STATE_HOME: join(root, 'state'), FAKE_LOG: log, ...more };
  const folder = join(root, 'state', 'cedarloom', 'model', 'colab');
  return { env, folder, calls: () => readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) };
}

test('without a free GPU no session starts, A100 is tried before H100, and no key is left behind', async () => {
  const f = fake({ FAKE_NO_GPU: 'A100,H100' });
  await assert.rejects(up('Qwen/Qwen3.8-27B-FP8', f.env), /no session started \(A100: .*HTTP 503; H100: .*HTTP 503\)/);
  assert.deepEqual(f.calls().filter((c) => c.args[2] === 'new').map((c) => c.args.at(-1)), ['A100', 'H100']);
  assert.equal(existsSync(join(f.folder, 'key')), false);
  assert.equal(existsSync(join(f.folder, 'ssh')), false);
});

test('a start that fails after the session began stops the session, and the key reaches the VM only on ssh stdin', async () => {
  const f = fake();
  await assert.rejects(up('Qwen/Qwen3.8-27B-FP8', f.env), /the tunnel ended; .*tunnel\.log says why/);
  const calls = f.calls();
  const keyWrite = calls.find((c) => c.program === 'ssh' && c.args.at(-1) === 'umask 077 && cat > /root/.cedarloom-vllm-key');
  assert.match(keyWrite.stdin, /^[0-9a-f]{64}\n$/);
  const key = keyWrite.stdin.trim();
  assert.equal(calls.some((c) => c.args.some((a) => a.includes(key)) || (c.program === 'colab' && c.stdin.includes(key))), false);
  assert.match(calls.find((c) => c.args[2] === 'exec').stdin, /VLLM_API_KEY=open\('\/root\/\.cedarloom-vllm-key'\)/);
  assert.deepEqual(calls.filter((c) => c.program === 'colab').map((c) => c.args.slice(2, 4)), [['sessions'], ['new', '-s'], ['install', '-s'], ['exec', '-s'], ['stop', '-s']]);
  assert.equal(existsSync(join(f.folder, 'key')), false);
  assert.equal(existsSync(join(f.folder, 'server.json')), false);
  assert.deepEqual(await down(f.env), { stopped: null });
});

test('a down while up is starting the session ends that start, which stops the session it began', async () => {
  const f = fake({ FAKE_SLOW_NEW: '1' });
  const start = spawn(process.execPath, [fileURLToPath(new URL('../providers/model/colab.mts', import.meta.url)), 'up'], { env: f.env, stdio: 'ignore' });
  while (!f.calls().some((c) => c.args[2] === 'new')) await sleep(50);
  assert.deepEqual(await down(f.env), { stopped: null });
  assert.notEqual(start.exitCode ?? (await once(start, 'exit'))[0], 0);
  assert.deepEqual(f.calls().filter((c) => c.program === 'colab').map((c) => c.args.slice(2, 4)), [['sessions'], ['new', '-s'], ['stop', '-s']]);
  assert.equal(existsSync(join(f.folder, 'up.json')), false);
  assert.equal(existsSync(join(f.folder, 'server.json')), false);
});
