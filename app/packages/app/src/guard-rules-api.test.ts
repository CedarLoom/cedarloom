import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { idleMachine } from './idle-machine.ts';
import type { Machine } from './route-context.ts';
import { buildServer } from './server.ts';
import { Session } from './session.ts';

const HOST = '127.0.0.1:0';

// A server on `machine` with a session, whose cookie and key its requests carry.
const served = async (machine: Partial<Machine>) => {
  let count = 0;
  const app = await buildServer({
    metrics: { record: () => undefined },
    log: () => undefined,
    session: new Session({ now: () => 0, nonce: () => `s-${count++}` }),
    machine: { ...idleMachine, ...machine },
    ui: '',
  });
  onTestFinished(() => app.close());
  await app.inject({ method: 'POST', url: '/api/session', headers: { host: HOST }, payload: { token: 's-0' } });
  return { app, cookie: { host: HOST, cookie: 'cedarloom_session_0=s-1', 'x-cedarloom-session': 's-3' } };
};

it('passes the tested command on over stdin, unchanged, and a refused request runs nothing', async () => {
  const calls: [readonly string[], string | undefined][] = [];
  const passes = { on: true, locked: false, outcome: 'passes', otherwise: null, rule: null, reason: null };
  const { app, cookie } = await served({
    exec: async (_command, args, input) => {
      calls.push([args, input]);
      return { exitCode: 0, stdout: JSON.stringify({ ...passes, asks: [], rules: [] }), stderr: '' };
    },
  });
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

it('shows a rule text in force, one over its limit by its error alone, and opens only a file the config names', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'cedarloom-rule-texts-'));
  onTestFinished(() => rmSync(folder, { recursive: true }));
  const [organization, local] = [join(folder, 'organization.md'), join(folder, 'local.md')];
  writeFileSync(organization, 'Write in English.\n');
  writeFileSync(local, 'too long');
  const instructions = [
    { name: 'organization', file: organization, bytes: 18, room: 8000 },
    { name: 'local', file: local, bytes: 8, room: 0, error: 'too long' },
  ];
  const opened: string[] = [];
  let named: object[] = instructions;
  const { app, cookie } = await served({
    open: async (path) => opened.push(path) === 1,
    exec: async () => ({
      exitCode: 0,
      stdout: JSON.stringify({ instructions: named, instructionLimit: 9500 }),
      stderr: '',
    }),
  });
  const headers = { ...cookie, 'x-cedarloom-csrf': 's-2' };
  const read = await app.inject({ method: 'GET', url: '/api/rule-texts', headers });
  expect(read.json()).toEqual({
    limit: 9500,
    texts: [
      { name: 'organization', file: organization, bytes: 18, error: null, text: 'Write in English.\n' },
      { name: 'local', file: local, bytes: 8, error: 'too long', text: null },
    ],
  });
  const open = async (payload: object): Promise<number> =>
    (await app.inject({ method: 'POST', url: '/api/rule-texts/open', headers, payload })).statusCode;
  expect(await open({ name: 'local' })).toBe(200);
  expect(await open({ name: 'local', file: '/etc/passwd' })).toBe(400);
  expect(await open({ name: 'working rules' })).toBe(400);
  named = [];
  expect(await open({ name: 'organization' })).toBe(404);
  expect(opened).toEqual([local]);
  // The program that opens it fails.
  named = instructions;
  const failed = await app.inject({ method: 'POST', url: '/api/rule-texts/open', headers, payload: { name: 'local' } });
  expect(failed.json()).toEqual({ code: 'rule-text.unopened', params: { file: local } });
});
