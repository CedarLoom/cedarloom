import { describe, expect, it } from 'vitest';
import { extensionAction, extensionRunStart } from './cedarloom.ts';
import type { Exec, Spawned } from './command-runner.ts';
import { extensionRuns } from './extension-run.ts';

// cedarloom ext list --json: an approved extension with a long-running login and a one-call refresh.
const LIST = JSON.stringify([
  {
    id: 'cswap',
    version: '1.0.0',
    approved: true,
    views: [],
    actions: [
      { name: 'login', description: 'Sign in.', slot: 'accounts.header', timeout: 600, reply: { type: 'string' } },
      { name: 'refresh', description: 'Refresh.', slot: 'accounts.header' },
    ],
    settings: [],
  },
]);
const exec: Exec = async (command, args) => {
  if ([command, ...args].join(' ') !== 'cedarloom ext list --json') throw new Error(`not recorded: ${args.join(' ')}`);
  return { exitCode: 0, stdout: LIST, stderr: '' };
};

// A cedarloom ext run the test drives: say prints a line, end exits it; it records the args, the lines written and stops.
const driven = () => {
  const queued: string[] = [];
  let wake = (): void => undefined;
  let closed: { exitCode: number; stderr: string } | null = null;
  let exit = (_: { exitCode: number; stderr: string }): void => undefined;
  const seen = { args: [] as readonly string[], written: [] as string[], stops: 0 };
  async function* lines(): AsyncGenerator<string> {
    for (;;) {
      const next = queued.shift();
      if (next !== undefined) yield next;
      else if (closed !== null) return;
      else await new Promise<void>((go) => (wake = go));
    }
  }
  const child: Spawned = {
    lines: lines(),
    write: (line) => void seen.written.push(line),
    stop: () => void (seen.stops += 1),
    exited: new Promise((resolve) => (exit = resolve)),
  };
  return {
    seen,
    spawn: (_command: 'cedarloom', args: readonly string[]) => {
      seen.args = args;
      return child;
    },
    say: (line: object) => {
      queued.push(JSON.stringify(line));
      wake();
    },
    end: (exitCode: number, stderr = '') => {
      closed = { exitCode, stderr };
      exit(closed);
      wake();
    },
  };
};
const settle = () => new Promise((go) => setTimeout(go, 0));
const confirmed = { confirm: true as const };

describe('extension runs', () => {
  it('starts a long-running action at once, then reads its lines, takes one reply while it asks, and keeps its output', async () => {
    const fake = driven();
    const runs = extensionRuns(fake.spawn, () => '6b1f5c2e-8f1d-4c56-9a4e-0d6f2b7c9e10');
    const started = await extensionRunStart(exec, runs, { id: 'cswap', action: 'login' }, { ...confirmed, input: 2 });
    expect(started).toEqual({
      ok: true,
      value: { run: '6b1f5c2e-8f1d-4c56-9a4e-0d6f2b7c9e10', lines: [], asking: false, ended: false },
    });
    expect(fake.seen.args).toEqual(['ext', 'run', 'cswap', 'login', '--input', '2', '--json']);
    const run = '6b1f5c2e-8f1d-4c56-9a4e-0d6f2b7c9e10';
    expect(runs.reply(run, '1234')).toEqual({ ok: false, refusal: { code: 'extension.run-not-asking', params: { run } } });

    fake.say({ progress: 'open https://example.test/device' });
    fake.say({ ask: 'Enter the code' });
    await settle();
    expect(runs.read(run)).toMatchObject({
      ok: true,
      value: { lines: [{ progress: 'open https://example.test/device' }, { ask: 'Enter the code' }], asking: true },
    });
    expect(runs.reply(run, '1234')).toMatchObject({ ok: true, value: { asking: false } });
    expect(fake.seen.written).toEqual(['"1234"']);

    fake.say({ output: { account: 2 } });
    fake.end(0);
    await settle();
    expect(runs.read(run)).toMatchObject({ ok: true, value: { ended: true, output: '{\n  "account": 2\n}' } });
  });

  it('stops a run, says why a run that ended without output failed, and knows no other run', async () => {
    const fake = driven();
    const runs = extensionRuns(fake.spawn, () => '0c9a7a8e-1d2b-4e3f-8a5b-6c7d8e9f0a1b');
    const run = '0c9a7a8e-1d2b-4e3f-8a5b-6c7d8e9f0a1b';
    await extensionRunStart(exec, runs, { id: 'cswap', action: 'login' }, confirmed);
    runs.stop(run);
    expect(fake.seen.stops).toBe(1);
    fake.end(143, 'stopped');
    await settle();
    expect(runs.read(run)).toMatchObject({
      ok: true,
      value: {
        ended: true,
        refusal: {
          code: 'command.failed',
          params: { command: 'cedarloom ext run cswap login --json', exitCode: 143, message: 'stopped' },
        },
      },
    });
    const other = 'f0e1d2c3-b4a5-4697-8a8b-9c0d1e2f3a4b';
    expect(runs.read(other)).toEqual({ ok: false, refusal: { code: 'extension.run-unknown', params: { run: other } } });
  });

  it('runs a long-running action only as a run, and any other only as one call', async () => {
    const runs = extensionRuns(driven().spawn, () => 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d');
    expect(await extensionRunStart(exec, runs, { id: 'cswap', action: 'refresh' }, confirmed)).toEqual({
      ok: false,
      refusal: { code: 'extension.action-short', params: { id: 'cswap', action: 'refresh' } },
    });
    expect(await extensionAction(exec, { id: 'cswap', action: 'login' }, confirmed)).toEqual({
      ok: false,
      refusal: { code: 'extension.action-long', params: { id: 'cswap', action: 'login' } },
    });
  });
});
