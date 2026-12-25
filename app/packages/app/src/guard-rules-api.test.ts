import { expect, it, onTestFinished } from 'vitest';
import { idleMachine } from './idle-machine.ts';
import { buildServer } from './server.ts';
import { Session } from './session.ts';

const HOST = '127.0.0.1:0';

it('passes the tested command on over stdin, unchanged, and a refused request runs nothing', async () => {
  let count = 0;
  const session = new Session({ now: () => 0, nonce: () => `s-${count++}` });
  const calls: [readonly string[], string | undefined][] = [];
  const passes = { on: true, locked: false, outcome: 'passes', otherwise: null, rule: null, reason: null };
  const app = await buildServer({
    metrics: { record: () => undefined },
    log: () => undefined,
    session,
    machine: {
      ...idleMachine,
      exec: async (_command, args, input) => {
        calls.push([args, input]);
        return { exitCode: 0, stdout: JSON.stringify({ ...passes, asks: [], rules: [] }), stderr: '' };
      },
    },
    ui: '',
  });
  onTestFinished(() => app.close());
  await app.inject({ method: 'POST', url: '/api/session', headers: { host: HOST }, payload: { token: 's-0' } });
  const cookie = { host: HOST, cookie: 'cedarloom_session_0=s-1' };
  const ask = async (payload: object, headers: Record<string, string>): Promise<number> =>
    (await app.inject({ method: 'POST', url: '/api/guard/test', headers, payload })).statusCode;
  const text = `-x "$(id)" 'a' ; \`b\`\n&& c`;
  expect(await ask({ kind: 'command', text }, cookie)).toBe(403);
  const signedIn = { ...cookie, 'x-cedarloom-csrf': 's-2' };
  expect(await ask({ kind: 'command', text: 'a'.repeat(10_001) }, signedIn)).toBe(400);
  expect(calls).toEqual([]);
  expect(await ask({ kind: 'command', text }, signedIn)).toBe(200);
  expect(await ask({ kind: 'path', text: '--notes.txt' }, signedIn)).toBe(200);
  expect(calls).toEqual([
    [['guard', 'test', '--json', '-'], text],
    [['guard', 'test', '--json', '--path', './--notes.txt'], undefined],
  ]);
});
