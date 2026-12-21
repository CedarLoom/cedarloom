import { expect, it, test } from 'vitest';
import { benchRuns } from './bench-runs.ts';

const PATH = '/state/cedarloom/bench.jsonl';
const run = {
  at: '2026-12-12T10:00:00.000Z',
  repo: null,
  suite: 'default',
  task: 'acme/site#7',
  configuration: { agent: 'claude', model: 'opus', effort: 'high', variant: 'full', version: 'v0.31.0' },
  run: 1,
  solved: false,
  capped: true,
  timedOut: false,
  error: null,
  checks: [],
  tokens: { input_tokens: 1, output_tokens: 2, cache_creation_input_tokens: 3, cache_read_input_tokens: 4 },
  wallMs: 60_000,
};
const STATE = '/state/cedarloom/bench-run.json';
const PATHS = { path: PATH, statePath: STATE };
const missing = async (): Promise<string> => {
  throw Object.assign(new Error('no file'), { code: 'ENOENT' });
};
// bench.jsonl holds text; there is no state file.
const runsOnly = (text: string) => async (path: string) => (path === PATH ? text : missing());
const dead = async (): Promise<boolean> => false;

it('reads no runs before the first bench run', async () => {
  expect(await benchRuns(PATHS, missing, dead)).toEqual({ ok: true, value: { runs: [], state: null, findings: [] } });
});

it('skips blank lines and reports a line a crash cut off', async () => {
  const text = `\n${JSON.stringify(run)}\n{"at":"2026-12-12T11:00`;
  expect(await benchRuns(PATHS, runsOnly(text), dead)).toEqual({
    ok: true,
    value: {
      state: null,
      runs: [{ ...run, repo: 'acme/site' }],
      findings: [{ code: 'bench.truncated', severity: 'warning', params: { path: PATH, line: 3 } }],
    },
  });
});

it('reports a cut-off run and still reads the next run appended to the same line', async () => {
  const next = { ...run, at: '2026-12-12T12:00:00.000Z', run: 2 };
  const cut = '{"at":"2026-12-12T11:00:00.000Z","configuration":{"agent":"claude"';
  const text = `\n${JSON.stringify(run)}\n${cut}${JSON.stringify(next)}\n`;
  expect(await benchRuns(PATHS, runsOnly(text), dead)).toEqual({
    ok: true,
    value: {
      state: null,
      runs: [
        { ...run, repo: 'acme/site' },
        { ...next, repo: 'acme/site' },
      ],
      findings: [{ code: 'bench.truncated', severity: 'warning', params: { path: PATH, line: 3 } }],
    },
  });
});

it('reports a cut-off line ending in a nested object without refusing the file', async () => {
  const cut = '{"at":"2026-12-12T11:00:00.000Z","configuration":{"agent":"claude","model":"opus","variant":"full"}';
  const next = { ...run, at: '2026-12-12T12:00:00.000Z', run: 2 };
  const text = `${cut}\n${JSON.stringify(next)}\n`;
  expect(await benchRuns(PATHS, runsOnly(text), dead)).toEqual({
    ok: true,
    value: {
      state: null,
      runs: [{ ...next, repo: 'acme/site' }],
      findings: [{ code: 'bench.truncated', severity: 'warning', params: { path: PATH, line: 1 } }],
    },
  });
});

test('gives each run the repository of its line, else of its task owner/repo#n, else none', async () => {
  const lines = [
    { ...run, repo: 'beta/api', task: 'add done' },
    { ...run, repo: null },
    { ...run, task: 'add done' },
  ];
  const read = await benchRuns(PATHS, runsOnly(lines.map((line) => JSON.stringify(line)).join('\n')), dead);
  expect(read.ok && read.value.runs.map(({ repo }) => repo)).toEqual(['beta/api', 'acme/site', null]);
});

it('refuses a line of JSON that is no run, naming its line', async () => {
  const text = `\n${JSON.stringify(run)}\n${JSON.stringify({ ...run, solved: 'yes' })}`;
  expect(await benchRuns(PATHS, runsOnly(text), dead)).toEqual({
    ok: false,
    refusal: { code: 'bench.unreadable', params: { path: PATH, line: 3 } },
  });
});

test('the latest suite run runs while its process lives, and stops as its state file says, or interrupted', async () => {
  const state = { suite: 'default', started: '2026-12-12T10:00:00.000Z', pid: 42 };
  const reading = (file: object) => async (path: string) => (path === STATE ? JSON.stringify(file) : missing());
  const stateOf = async (file: object, alive: boolean) => {
    const read = await benchRuns(PATHS, reading(file), async () => alive);
    return read.ok ? read.value.state : read;
  };
  expect(await stateOf(state, true)).toEqual({
    suite: 'default',
    started: state.started,
    running: true,
    stopped: null,
  });
  expect(await stateOf(state, false)).toEqual({
    suite: 'default',
    started: state.started,
    running: false,
    stopped: 'interrupted',
  });
  const ended = { ...state, ended: '2026-12-12T11:00:00.000Z', stopped: 'bench.maxTokens is spent' };
  expect(await stateOf(ended, true)).toEqual({
    suite: 'default',
    started: state.started,
    running: false,
    stopped: 'bench.maxTokens is spent',
  });
  expect(await benchRuns(PATHS, async (path) => (path === STATE ? '{' : missing()), dead)).toEqual({
    ok: true,
    value: {
      runs: [],
      state: null,
      findings: [{ code: 'bench.state-unreadable', severity: 'warning', params: { path: STATE } }],
    },
  });
});
