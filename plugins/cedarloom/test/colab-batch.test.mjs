import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { colab } from '../providers/batch/colab.mts';

// A fake Colab CLI: logs each call, keeps the VM's files in a folder, and answers a batch as vllm run-batch would.
const FAKE = `#!/usr/bin/env node
const fs = require('node:fs'), path = require('node:path');
const [cmd, , session, ...rest] = process.argv.slice(2);
fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify([cmd, session, ...rest]) + '\\n');
const vm = (remote) => path.join(process.env.FAKE_VM, path.basename(remote));
const held = path.join(process.env.FAKE_VM, 'sessions');
if (cmd === 'sessions') console.log(fs.existsSync(held) ? fs.readFileSync(held, 'utf8') : '[colab] No active sessions found on server.');
if (cmd === 'new' && rest.includes('A100') && process.env.FAKE_NO_A100) {
  // A start that timed out after the server gave the GPU: the server holds a session the CLI never saved.
  if (process.env.FAKE_NO_A100 === 'held') fs.writeFileSync(held, 'cedarloom-held A100');
  console.error('Error: no A100 available');
  process.exit(1);
}
if (cmd === 'upload') fs.copyFileSync(rest[0], vm(rest[1]));
if (cmd === 'download') fs.copyFileSync(vm(rest[0]), rest[1]);
if (cmd === 'exec') {
  const code = fs.readFileSync(0, 'utf8');
  if (process.env.FAKE_EXEC_FAIL) { console.error('RuntimeError: vllm run-batch ended with 1'); process.exit(1); }
  const model = /'--model', '([^']+)'/.exec(code)[1];
  const answers = fs.readFileSync(vm('/content/cedarloom-prompts.jsonl'), 'utf8').split('\\n').map((l) => JSON.parse(l)).map((r) => (r.custom_id === '1'
    ? { custom_id: r.custom_id, response: { status_code: 400, body: {} }, error: { message: 'too long' } }
    : { custom_id: r.custom_id, response: { status_code: 200, body: { model, choices: [{ finish_reason: process.env.FAKE_FINISH || 'stop', message: { content: '<think>weighing</think>\\n\\nanswer ' + r.body.messages[0].content } }], usage: { prompt_tokens: 7, completion_tokens: 3 } } }, error: null }));
  fs.writeFileSync(vm('/content/cedarloom-answers.jsonl'), answers.map((a) => JSON.stringify(a)).join('\\n'));
}
`;

function fake(more = {}) {
  const root = mkdtempSync(join(tmpdir(), 'colab-batch-'));
  const bin = join(root, 'bin'), vm = join(root, 'vm'), log = join(root, 'calls.jsonl');
  mkdirSync(bin);
  mkdirSync(vm);
  writeFileSync(join(bin, 'colab'), FAKE);
  chmodSync(join(bin, 'colab'), 0o755);
  writeFileSync(log, '');
  const env = { PATH: `${bin}:${dirname(process.execPath)}`, HOME: root, FAKE_LOG: log, FAKE_VM: vm, ...more };
  return { env, calls: () => readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) };
}

test('a batch runs in one Colab session that stops after it, and brings back each answer without its thinking', () => {
  const f = fake();
  const answers = colab.run('Qwen/Qwen3.6-27B-FP8', ['one', 'two', 'three'], f.env);
  assert.deepEqual(answers, [
    { text: 'answer one', tokens: { input: 7, output: 3, cacheWrite: 0 } },
    { error: 'the batch answered {"message":"too long"}' },
    { text: 'answer three', tokens: { input: 7, output: 3, cacheWrite: 0 } },
  ]);
  const calls = f.calls();
  assert.equal(new Set(calls.flatMap(([cmd, session]) => (cmd === 'sessions' ? [] : [session]))).size, 1);
  assert.match(calls[1][1], /^cedarloom-batch-[0-9a-f]{8}$/);
  assert.deepEqual(calls.map(([cmd, , ...rest]) => [cmd, ...rest.filter((a) => !a.includes('cedarloom-batch-'))]), [
    ['sessions'],
    ['new', '--gpu', 'A100'],
    ['install', 'vllm>=0.19.0'],
    ['upload', '/content/cedarloom-prompts.jsonl'],
    ['exec', '--timeout', '1800'],
    ['download', '/content/cedarloom-answers.jsonl'],
    ['stop'],
    ['sessions'],
  ]);
});

test('without an A100 the session takes an H100, and a failed batch still stops it', () => {
  const f = fake({ FAKE_NO_A100: '1', FAKE_EXEC_FAIL: '1' });
  assert.throws(() => colab.run('Qwen/Qwen3.6-27B-FP8', ['one'], f.env), /vllm run-batch ended with 1/);
  assert.deepEqual(f.calls().map(([cmd, , ...rest]) => [cmd, ...rest.filter((a) => !a.includes('cedarloom-batch-'))]), [
    ['sessions'],
    ['new', '--gpu', 'A100'],
    ['sessions'],
    ['new', '--gpu', 'H100'],
    ['install', 'vllm>=0.19.0'],
    ['upload', '/content/cedarloom-prompts.jsonl'],
    ['exec', '--timeout', '1800'],
    ['stop'],
    ['sessions'],
  ]);
});

test('a model name that is no Hugging Face repo id starts no session', () => {
  const f = fake();
  assert.throws(() => colab.run("Qwen/x', 'y", ['one'], f.env), /is no Hugging Face repo id/);
  assert.deepEqual(f.calls().length, 0);
});

test('a failed start after which the server holds a new session starts no other GPU, and names how to stop it', () => {
  const f = fake({ FAKE_NO_A100: 'held' });
  assert.throws(() => colab.run('Qwen/Qwen3.6-27B-FP8', ['one'], f.env), /colab sessions lists them/);
  assert.deepEqual(f.calls().map(([cmd, , ...rest]) => [cmd, ...rest]), [['sessions'], ['new', '--gpu', 'A100'], ['sessions']]);
});

test('an answer cut off at its token limit is no answer', () => {
  const f = fake({ FAKE_FINISH: 'length' });
  assert.deepEqual(colab.run('Qwen/Qwen3.6-27B-FP8', ['one'], f.env), [{ error: 'the answer ran past 16384 tokens' }]);
});
