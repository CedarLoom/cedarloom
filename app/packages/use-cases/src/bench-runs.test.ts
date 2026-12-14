import { expect, it, test } from 'vitest';
import { benchRuns } from './bench-runs.ts';

const PATH = '/state/cedarloom/bench.jsonl';
const run = {
  at: '2026-12-12T10:00:00.000Z',
  suite: 'default',
  task: 'acme/site#7',
  configuration: { agent: 'claude', model: 'opus', effort: 'high', variant: 'full', version: 'v0.31.0' },
  run: 1,
  solved: false,
  capped: true,
  timedOut: false,
  error: null,
  tokens: { input_tokens: 1, output_tokens: 2, cache_creation_input_tokens: 3, cache_read_input_tokens: 4 },
  wallMs: 60_000,
};
const missing = async (): Promise<string> => {
  throw Object.assign(new Error('no file'), { code: 'ENOENT' });
};

it('reads no runs before the first bench run', async () => {
  expect(await benchRuns(PATH, missing)).toEqual({ ok: true, value: { runs: [] } });
});

it('skips the blank first line and a line a crash cut off', async () => {
  const text = `\n${JSON.stringify(run)}\n{"at":"2026-12-12T11:00`;
  expect(await benchRuns(PATH, async () => text)).toEqual({
    ok: true,
    value: { runs: [{ ...run, repo: 'acme/site' }] },
  });
});

test('gives each run the repository of its line, else of its task owner/repo#n, else none', async () => {
  const lines = [
    { ...run, repo: 'beta/api', task: 'add done' },
    { ...run, repo: null },
    { ...run, task: 'add done' },
  ];
  const read = await benchRuns(PATH, async () => lines.map((line) => JSON.stringify(line)).join('\n'));
  expect(read.ok && read.value.runs.map(({ repo }) => repo)).toEqual(['beta/api', 'acme/site', null]);
});

it('refuses a line of JSON that is no run, naming its line', async () => {
  const text = `\n${JSON.stringify(run)}\n${JSON.stringify({ ...run, solved: 'yes' })}`;
  expect(await benchRuns(PATH, async () => text)).toEqual({
    ok: false,
    refusal: { code: 'bench.unreadable', params: { path: PATH, line: 3 } },
  });
});
