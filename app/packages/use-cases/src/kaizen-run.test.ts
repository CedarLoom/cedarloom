import { createInterface } from 'node:readline';
import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { Spawned } from './command-runner.ts';
import { kaizenRuns } from './kaizen-run.ts';

// The cedarloom runs the test drives, in the order they start: say prints a line, end exits it, and a stop exits it as SIGTERM does.
const driven = () => {
  const started: { line: string; say: (text: string) => void; end: (exitCode: number, stderr?: string) => void }[] = [];
  const spawn = (command: 'cedarloom', args: readonly string[]): Spawned => {
    const stdout = new PassThrough();
    const exited = Promise.withResolvers<{ exitCode: number; stderr: string }>();
    const end = (exitCode: number, stderr = ''): void => {
      stdout.end();
      exited.resolve({ exitCode, stderr });
    };
    started.push({ line: [command, ...args].join(' '), say: (text) => void stdout.write(`${text}\n`), end });
    return {
      lines: createInterface({ input: stdout, crlfDelay: Infinity }),
      write: () => undefined,
      stop: () => end(143),
      exited: exited.promise,
    };
  };
  return { started, runs: kaizenRuns(spawn) };
};

describe('kaizen runs', () => {
  it("shows each task's result while the others still go, and refuses a second score run until it is stopped", async () => {
    const { started, runs } = driven();
    const tasks = ['acme/site#7', 'acme/site#9'];
    expect(runs.read('score')).toEqual({ running: false, of: [], lines: [] });
    expect(runs.score({ tasks })).toEqual({ ok: true, value: { running: true, of: tasks, lines: [] } });
    started[0]?.say(
      '{"task":"acme/site#7","rows":[{"scorer":"efficiency","passed":true,"job":"j"}],"unreadable":[],"problems":["j: verbosity not graded"]}',
    );
    started[0]?.say('a warning of the runtime');
    const first = {
      task: 'acme/site#7',
      rows: [{ scorer: 'efficiency', passed: true }],
      problems: ['j: verbosity not graded'],
    };
    await expect.poll(() => runs.read('score')).toEqual({ running: true, of: tasks, lines: [first] });
    expect(runs.score({ tasks })).toEqual({
      ok: false,
      refusal: { code: 'kaizen.running', params: { kind: 'score' } },
    });
    expect(runs.causes({ repo: 'acme/site', since: '7d' }).ok).toBe(true);
    runs.stop('score');
    await expect
      .poll(() => runs.read('score'))
      .toEqual({
        running: false,
        of: tasks,
        lines: [first],
        refusal: { code: 'command.stopped', params: { command: started[0]?.line } },
      });
    expect(runs.read('causes').running).toBe(true);
    expect(runs.score({ tasks }).ok).toBe(true);
    expect(started.map(({ line }) => line)).toEqual([
      'cedarloom score acme/site#7 acme/site#9 --jsonl',
      'cedarloom kaizen improve find --repo acme/site --since 7d',
      'cedarloom score acme/site#7 acme/site#9 --jsonl',
    ]);
  });
});

describe('a kaizen run that ends early', () => {
  it('keeps why a search for causes failed, and stops a run still going when the app closes', async () => {
    const { started, runs } = driven();
    runs.causes({ repo: 'acme/site', since: '30d' });
    started[0]?.say('{"step":"read"}');
    started[0]?.end(1, 'improve: acme/site: no clone\n');
    const command = 'cedarloom kaizen improve find --repo acme/site --since 30d';
    const params = { command, exitCode: 1, message: 'improve: acme/site: no clone' };
    await expect
      .poll(() => runs.read('causes'))
      .toEqual({
        running: false,
        of: ['acme/site'],
        lines: [{ step: 'read' }],
        refusal: { code: 'command.failed', params },
      });
    runs.score({ tasks: ['acme/site#7'] });
    runs.close();
    await expect.poll(() => runs.read('score').running).toBe(false);
  });
});
