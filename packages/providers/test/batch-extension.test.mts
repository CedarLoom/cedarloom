import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { installSessionProvider } from '../../shared/test/ext-provider.mts';

// A batch provider script: reads its input from the file its argument names and answers each prompt by answer.
const provider = (answer: string, seen = '/dev/null') => `import { readFileSync, writeFileSync } from 'node:fs';
const [sub, file] = process.argv.slice(2);
writeFileSync(${JSON.stringify(seen)}, file);
const { model, prompts } = JSON.parse(readFileSync(file, 'utf8'));
console.log(JSON.stringify({ answers: (${answer})(model, prompts) }));
`;

test('a judge candidate <extension id>/<provider>/<repo id> runs on that extension\'s batch provider, through core\'s schema and count check', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'batch-ext-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const before = process.env['XDG_STATE_HOME'];
  t.after(() => { if (before === undefined) delete process.env['XDG_STATE_HOME']; else process.env['XDG_STATE_HOME'] = before; });
  process.env['XDG_STATE_HOME'] = join(root, 'state');
  const env = { ...process.env };
  const seen = join(root, 'input-path');
  installSessionProvider(provider(`(model, prompts) => prompts.map((p) => ({ text: model + ': ' + p, tokens: { input: p.length, output: 1, cacheWrite: 0 } }))`, seen), { id: 'gpu', provider: 'run', capability: 'batch', env });
  installSessionProvider(provider(`() => [{ error: 'one answer only' }]`), { id: 'short', provider: 'run', capability: 'batch', env });
  const { batchOf } = await import('../src/batch/registry.mts');
  const { judgeOf } = await import('@cedarloom/watcher/judges');

  const found = batchOf('opencode', 'gpu/run/Qwen/Qwen3.8-27B-FP8');
  assert.ok(found);
  assert.equal(found.model, 'Qwen/Qwen3.8-27B-FP8');
  // A prompt past an argument's size reaches the provider in the input file.
  const long = 'x'.repeat(300_000);
  const answers = found.provider.run(found.model, ['a', long]);
  assert.deepEqual(answers.map((a) => 'text' in a ? a.text.length : a.error), ['Qwen/Qwen3.8-27B-FP8: a'.length, 'Qwen/Qwen3.8-27B-FP8: '.length + long.length]);
  const second = answers[1];
  assert.ok(second && 'tokens' in second);
  assert.deepEqual(second.tokens, { input: long.length, output: 1, cacheWrite: 0 });
  // The input file, which holds the prompts, is gone once the run ends.
  assert.equal(existsSync(readFileSync(seen, 'utf8')), false);
  // A four-part model no installed extension declares as a batch provider, such as a hosted one, is no batch judge.
  assert.equal(batchOf('opencode', 'openrouter/vendor/family/model'), null);
  assert.deepEqual(judgeOf({ candidates: [{ agent: 'opencode', model: 'openrouter/vendor/family/model' }, { agent: 'codex', model: 'gpt-6.2-sol' }] }, 'claude'), { agent: 'codex', model: 'gpt-6.2-sol' });
  const short = batchOf('opencode', 'short/run/Qwen/Qwen3.8-27B-FP8');
  assert.ok(short);
  assert.throws(() => short.provider.run(short.model, ['a', 'b']), /batch provider short\/run run failed: .*answered 1 of 2 prompts/);
});
