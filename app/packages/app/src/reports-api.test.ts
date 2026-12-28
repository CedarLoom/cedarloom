import type { Exec } from '@cedarloom/use-cases';
import { expect, it, onTestFinished, vi } from 'vitest';
import { idleMachine } from './idle-machine.ts';
import { buildServer } from './server.ts';
import { Session } from './session.ts';

// A cedarloom whose replays each run until `finish` gets their level or their signal aborts, and whose other commands answer at once.
const replaying = () => {
  const started: string[] = [];
  const finish = new Map<string, () => void>();
  const exec: Exec = async (_command, args, _input, signal) => {
    if (args[0] !== 'choices') return { exitCode: 0, stdout: JSON.stringify({ marks: [] }), stderr: '' };
    const as = args[2] ?? '';
    started.push(as);
    await new Promise<void>((resolve) => {
      finish.set(as, resolve);
      signal?.addEventListener('abort', () => resolve());
    });
    const replayed = { as, repo: null, since: '2026-11-14T15:10:00.000Z', changed: [], same: 1, notReplayable: 0 };
    return { exitCode: 0, stdout: JSON.stringify(replayed), stderr: '' };
  };
  return { exec, started, finish };
};

it('runs one replay at a time to its end, drops a waiting one whose page left, and keeps no other command waiting', async () => {
  let count = 0;
  const session = new Session({ now: () => 0, nonce: () => `s-${count++}` });
  const { exec, started, finish } = replaying();
  const app = await buildServer({
    metrics: { record: () => undefined },
    log: () => undefined,
    session,
    machine: { ...idleMachine, exec },
    ui: '',
  });
  onTestFinished(() => app.close());
  const url = await app.listen({ host: '127.0.0.1', port: 0 });
  const signIn = await fetch(`${url}/api/session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token: 's-0' }),
  });
  const headers = { cookie: signIn.headers.get('set-cookie')?.split(';')[0] ?? '', 'x-cedarloom-session': 's-3' };
  let arrived = 0;
  app.server.on('request', () => (arrived += 1));
  const ask = async (path: string, signal: AbortSignal | null = null): Promise<number> =>
    (await fetch(`${url}${path}`, { headers, signal })).status;

  const left = new AbortController();
  const low = ask('/api/choices/as?as=low', left.signal);
  await vi.waitFor(() => expect(started).toEqual(['low']));
  const medium = ask('/api/choices/as?as=medium', left.signal);
  await vi.waitFor(() => expect(arrived).toBe(2));
  const high = ask('/api/choices/as?as=high');
  await vi.waitFor(() => expect(arrived).toBe(3));
  expect(await ask('/api/attention')).toBe(200);
  expect(started).toEqual(['low']);

  left.abort();
  await expect(low).rejects.toThrow('abort');
  await expect(medium).rejects.toThrow('abort');
  expect(await ask('/api/attention')).toBe(200);
  expect(started).toEqual(['low']);
  finish.get('low')?.();
  await vi.waitFor(() => expect(started).toEqual(['low', 'high']));
  finish.get('high')?.();
  expect(await high).toBe(200);
});
