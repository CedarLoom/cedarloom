import { createInterface } from 'node:readline';
import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { extensionAction, extensionRunStart } from './extensions.ts';
import type { Exec, Spawned } from './command-runner.ts';
import { extensionRuns } from './extension-run.ts';

// The commit ext list prints and an action's ext run passes on, and that run's command.
const COMMIT = '1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b';
const LOGIN = `cedarloom ext run cswap login --commit ${COMMIT} --confirm --json`;

// cedarloom ext list --json: an approved extension with a long-running login and a one-call refresh.
const LIST = JSON.stringify([
  {
    id: 'cswap',
    version: '1.0.0',
    commit: COMMIT,
    approved: true,
    views: [],
    actions: [
      { name: 'login', description: 'Sign in.', slot: 'accounts.header', timeout: 600, reply: { type: 'string' } },
      { name: 'refresh', description: 'Refresh.', slot: 'accounts.header' },
    ],
    settings: [],
    themes: [],
  },
]);
const exec: Exec = async (command, args) => {
  if ([command, ...args].join(' ') !== 'cedarloom ext list --json') throw new Error(`not recorded: ${args.join(' ')}`);
  return { exitCode: 0, stdout: LIST, stderr: '' };
};

// A cedarloom ext run the test drives: say prints a line, end exits it, and a stop exits it as SIGTERM does; it records the
// args and the lines written.
const driven = () => {
  const stdout = new PassThrough();
  const exited = Promise.withResolvers<{ exitCode: number; stderr: string }>();
  const seen = { args: [] as readonly string[], written: [] as string[] };
  const end = (exitCode: number, stderr = ''): void => {
    stdout.end();
    exited.resolve({ exitCode, stderr });
  };
  const child: Spawned = {
    lines: createInterface({ input: stdout, crlfDelay: Infinity }),
    write: (line) => void seen.written.push(line),
    stop: () => end(143),
    exited: exited.promise,
  };
  return {
    seen,
    spawn: (_command: 'cedarloom', args: readonly string[]) => {
      seen.args = args;
      return child;
    },
    say: (line: object | string) => void stdout.write(`${typeof line === 'string' ? line : JSON.stringify(line)}\n`),
    end,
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
    expect(fake.seen.args.join(' ')).toBe(`ext run cswap login --commit ${COMMIT} --confirm --input 2 --json`);
    const run = '6b1f5c2e-8f1d-4c56-9a4e-0d6f2b7c9e10';
    expect(runs.reply(run, '1234', 0)).toEqual({
      ok: false,
      refusal: { code: 'extension.run-not-asking', params: { run } },
    });

    fake.say({ progress: 'open https://example.test/device' });
    // A line that is no JSON, or of another shape, is left out.
    fake.say('npm warn: something');
    fake.say({ note: 'other' });
    fake.say({ ask: 'Enter the code' });
    fake.say({ progress: 'waiting for the code' });
    await settle();
    expect(runs.read(run)).toMatchObject({
      ok: true,
      value: {
        lines: [
          { progress: 'open https://example.test/device' },
          { ask: 'Enter the code' },
          { progress: 'waiting for the code' },
        ],
        asking: true,
      },
    });
    // A reply names the question it answers: one to another question is refused.
    expect(runs.reply(run, '1234', 0)).toEqual({
      ok: false,
      refusal: { code: 'extension.run-not-asking', params: { run } },
    });
    expect(runs.reply(run, '1234', 1)).toMatchObject({ ok: true, value: { asking: false } });
    expect(fake.seen.written).toEqual(['"1234"']);

    fake.say({ output: { account: 2 } });
    fake.end(0);
    await settle();
    expect(runs.read(run)).toMatchObject({ ok: true, value: { ended: true, output: '{\n  "account": 2\n}' } });
  });
});

describe('extension runs that end without output', () => {
  it('ends a run whose reply ext run refused with that refusal', async () => {
    const fake = driven();
    const runs = extensionRuns(fake.spawn, () => '3d4e5f6a-7b8c-4d9e-8f0a-1b2c3d4e5f6a');
    const run = '3d4e5f6a-7b8c-4d9e-8f0a-1b2c3d4e5f6a';
    await extensionRunStart(exec, runs, { id: 'cswap', action: 'login' }, confirmed);
    fake.say({ ask: 'Enter the code' });
    await settle();
    runs.reply(run, 1234, 0);
    fake.end(1, 'extension cswap action login: reply failed its schema');
    await settle();
    expect(runs.read(run)).toMatchObject({
      ok: true,
      value: {
        asking: false,
        ended: true,
        refusal: {
          code: 'command.failed',
          params: {
            command: LOGIN,
            exitCode: 1,
            message: 'extension cswap action login: reply failed its schema',
          },
        },
      },
    });
  });

  it('keeps the output of a run stopped after its clean exit', async () => {
    const fake = driven();
    const runs = extensionRuns(fake.spawn, () => '5e6f7a8b-9c0d-4e1f-8a2b-3c4d5e6f7a8b');
    const run = '5e6f7a8b-9c0d-4e1f-8a2b-3c4d5e6f7a8b';
    await extensionRunStart(exec, runs, { id: 'cswap', action: 'login' }, confirmed);
    fake.say({ output: { account: 2 } });
    fake.end(0);
    runs.stop(run);
    await settle();
    expect(runs.read(run)).toEqual({
      ok: true,
      value: { run, lines: [], asking: false, ended: true, output: '{\n  "account": 2\n}' },
    });
  });
});

describe('extension runs whose lines cannot be read', () => {
  it('ends a run whose line it cannot read as unreadable, and stops it', async () => {
    const fake = driven();
    const runs = extensionRuns(fake.spawn, () => '7a8b9c0d-1e2f-4a3b-8c4d-5e6f7a8b9c0d');
    const run = '7a8b9c0d-1e2f-4a3b-8c4d-5e6f7a8b9c0d';
    await extensionRunStart(exec, runs, { id: 'cswap', action: 'login' }, confirmed);
    // Nesting this deep exhausts the stack of the line's parser.
    const depth = 1_000_000;
    fake.say(`{"output":${'['.repeat(depth)}${']'.repeat(depth)}}`);
    await settle();
    expect(runs.read(run)).toEqual({
      ok: true,
      value: {
        run,
        lines: [],
        asking: false,
        ended: true,
        refusal: {
          code: 'command.unreadable',
          params: { command: LOGIN },
        },
      },
    });
  });
});

describe('stopped extension runs', () => {
  it('drops the output a run printed before a stop that ended it unclean', async () => {
    const fake = driven();
    const runs = extensionRuns(fake.spawn, () => '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d');
    const run = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
    await extensionRunStart(exec, runs, { id: 'cswap', action: 'login' }, confirmed);
    fake.say({ output: { account: 2 } });
    await settle();
    runs.stop(run);
    await settle();
    expect(runs.read(run)).toEqual({
      ok: true,
      value: {
        run,
        lines: [],
        asking: false,
        ended: true,
        refusal: { code: 'command.stopped', params: { command: LOGIN } },
      },
    });
  });

  it('says a stopped run was stopped, takes no reply once stopped, and knows no other run', async () => {
    const fake = driven();
    const runs = extensionRuns(fake.spawn, () => '0c9a7a8e-1d2b-4e3f-8a5b-6c7d8e9f0a1b');
    const run = '0c9a7a8e-1d2b-4e3f-8a5b-6c7d8e9f0a1b';
    await extensionRunStart(exec, runs, { id: 'cswap', action: 'login' }, confirmed);
    fake.say({ ask: 'Enter the code' });
    await settle();
    // A question still on its way when the stop comes is read after it, and opens nothing.
    fake.say({ ask: 'Enter the code again' });
    expect(runs.stop(run)).toMatchObject({ ok: true, value: { asking: false, ended: false } });
    expect(runs.reply(run, '1234', 0)).toEqual({
      ok: false,
      refusal: { code: 'extension.run-not-asking', params: { run } },
    });
    await settle();
    expect(fake.seen.written).toEqual([]);
    expect(runs.read(run)).toMatchObject({
      ok: true,
      value: {
        lines: [{ ask: 'Enter the code' }, { ask: 'Enter the code again' }],
        asking: false,
        ended: true,
        refusal: { code: 'command.stopped', params: { command: LOGIN } },
      },
    });
    const other = 'f0e1d2c3-b4a5-4697-8a8b-9c0d1e2f3a4b';
    expect(runs.read(other)).toEqual({ ok: false, refusal: { code: 'extension.run-unknown', params: { run: other } } });
  });
});

describe('runs of cedarloom try', () => {
  const run = '4b3c2d1e-0f9a-4b8c-8d7e-6f5a4b3c2d1e';
  const asked = {
    ask: 'Run these commands on acme/app#22?',
    target: 'acme/app#22',
    title: 'Show the size of each file',
    author: 'dana',
    commit: COMMIT,
    commands: [['pnpm', 'dev']],
  };

  it('keeps what its question names and the address, and passes the commit on as the reply', async () => {
    const fake = driven();
    const runs = extensionRuns(fake.spawn, () => run);
    runs.start(['try', 'acme/app#22']);
    fake.say(asked);
    await settle();
    expect(runs.read(run)).toMatchObject({ ok: true, value: { lines: [asked], asking: true } });
    runs.reply(run, COMMIT, 0);
    expect(fake.seen.written).toEqual([`"${COMMIT}"`]);
    const answers = { progress: 'it answers at http://localhost:4100', url: 'http://localhost:4100' };
    fake.say(answers);
    await settle();
    expect(runs.read(run)).toMatchObject({ ok: true, value: { lines: [asked, answers], asking: false } });
  });

  it('says why it failed after long output, also when a stop could not end what it started', async () => {
    const fake = driven();
    const runs = extensionRuns(
      () => ({ ...fake.spawn('cedarloom', []), stop: () => undefined }),
      () => run,
    );
    runs.start(['try', 'acme/app#22']);
    runs.stop(run);
    fake.end(1, `${'installed a package\n'.repeat(1000)}still running after 50 SIGKILL signals: 4242\n`);
    await settle();
    expect(runs.read(run)).toMatchObject({
      ok: true,
      value: {
        ended: true,
        refusal: {
          code: 'command.failed',
          params: { message: expect.stringMatching(/still running after 50 SIGKILL signals: 4242$/) },
        },
      },
    });
  });
});

describe('extension run limits', () => {
  it('refuses a start while 20 runs still go', async () => {
    let next = 0;
    const runs = extensionRuns(
      () => driven().spawn('cedarloom', []),
      () => `00000000-0000-4000-8000-${String((next += 1)).padStart(12, '0')}`,
    );
    for (let one = 0; one < 20; one += 1) expect(runs.start(['cswap', 'login'])).toMatchObject({ ok: true });
    expect(runs.start(['cswap', 'login'])).toEqual({
      ok: false,
      refusal: { code: 'extension.runs-busy', params: { limit: 20 } },
    });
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
