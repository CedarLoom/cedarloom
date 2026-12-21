import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { installSessionProvider } from './ext-provider.mjs';

// A batch provider script: reads its input from the file its argument names and answers each prompt by answer.
const provider = (answer) => `import { readFileSync } from 'node:fs';
const [sub, file] = process.argv.slice(2);
const { model, prompts } = JSON.parse(readFileSync(file, 'utf8'));
console.log(JSON.stringify({ answers: (${answer})(model, prompts) }));
`;

test('a judge candidate <extension id>/<provider>/<repo id> runs on that extension\'s batch provider, through core\'s schema and count check', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'batch-ext-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const before = process.env.XDG_STATE_HOME;
  t.after(() => { if (before === undefined) delete process.env.XDG_STATE_HOME; else process.env.XDG_STATE_HOME = before; });
  process.env.XDG_STATE_HOME = join(root, 'state');
  const env = { ...process.env };
  installSessionProvider(provider(`(model, prompts) => prompts.map((p) => ({ text: model + ': ' + p, tokens: null }))`), { id: 'gpu', provider: 'run', capability: 'batch', env });
  installSessionProvider(provider(`() => [{ error: 'one answer only' }]`), { id: 'short', provider: 'run', capability: 'batch', env });
  const { batchOf } = await import('../providers/batch/contract.mts');

  const found = batchOf('opencode', 'gpu/run/Qwen/Qwen3.8-27B-FP8');
  assert.equal(found.model, 'Qwen/Qwen3.8-27B-FP8');
  // A prompt past an argument's size reaches the provider in the input file.
  const long = 'x'.repeat(300_000);
  assert.deepEqual(found.provider.run(found.model, ['a', long]).map((a) => a.text.length), ['Qwen/Qwen3.8-27B-FP8: a'.length, 'Qwen/Qwen3.8-27B-FP8: '.length + long.length]);
  const short = batchOf('opencode', 'short/run/Qwen/Qwen3.8-27B-FP8');
  assert.throws(() => short.provider.run(short.model, ['a', 'b']), /batch provider short\/run run failed: .*answered 1 of 2 prompts/);
});
