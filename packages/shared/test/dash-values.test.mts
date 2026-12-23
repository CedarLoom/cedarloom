import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseArgs } from 'node:util';
import { dashValues } from '../src/dash-values.mts';

const options = { input: { type: 'string' }, json: { type: 'boolean' } } as const;
const read = (...args: string[]) => parseArgs({ args: dashValues(args, options), options, allowPositionals: true });

test('dash values: a string option takes a word that starts with -, and a word with one - is a positional', () => {
  assert.equal(read('run', '--input', '-5').values.input, '-5');
  assert.equal(read('--input=-5', 'run').values.input, '-5');
  assert.deepEqual(read('--json', '-draft.md', '--input', 'x').positionals, ['-draft.md', '--input', 'x']);
  assert.throws(() => read('--bogus'));
  assert.throws(() => read('--input', '--json'));
  assert.deepEqual(read('--', '--input').positionals, ['--input']);
});
