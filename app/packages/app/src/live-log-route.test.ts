import { get, type IncomingMessage } from 'node:http';
import type { Exec } from '@cedarloom/use-cases';
import Fastify from 'fastify';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import { expect, it, onTestFinished } from 'vitest';
import { idleMachine } from './idle-machine.ts';
import { liveLogRoutes } from './live-log-route.ts';
import { buildServer } from './server.ts';
import { portOf, Session } from './session.ts';

const PROJECT = {
  cwd: '',
  node: '26.14.0',
  required: '>=26',
  tree: null,
  storeDir: () => '',
  clock: { now: () => new Date(1), newChangeId: () => 'live-1' },
};

const ok = (body: unknown) => ({ exitCode: 0, stdout: JSON.stringify(body), stderr: '' });
const fail = (exitCode: number, stderr: string) => ({ exitCode, stdout: '', stderr });

const runState = (runId: string, step: string, endedAt: string | null = null, outcome: string | null = null) => ({
  state: {
    runId,
    repo: 'acme/app',
    outcome,
    startedAt: '2026-12-19T10:00:00.000Z',
    endedAt,
    trigger: null,
    agent: 'claude',
    headSha: null,
    models: null,
    steps: [
      {
        step,
        status: endedAt === null ? 'running' : 'ok',
        startedAt: '2026-12-19T10:00:00.000Z',
        endedAt,
      },
    ],
    verdicts: [],
    artifacts: [],
  },
});

const readAll = (response: IncomingMessage): Promise<string> =>
  new Promise((resolve, reject) => {
    let body = '';
    response.on('data', (chunk: string) => {
      body += chunk;
    });
    response.on('end', () => resolve(body));
    response.on('error', reject);
  });

const listeningFull = async (exec: Exec) => {
  let nonceCount = 0;
  const session = new Session({ now: () => 0, nonce: () => `live-secret-${nonceCount++}` });
  const app = await buildServer({
    ui: '',
    project: PROJECT,
    machine: { ...idleMachine, exec },
    session,
    log: () => undefined,
  });
  await app.listen({ host: '127.0.0.1', port: 0 });
  onTestFinished(() => app.close());
  const port = portOf(app.server);
  const host = `127.0.0.1:${String(port)}`;
  await app.inject({ method: 'POST', url: '/api/session', headers: { host }, payload: { token: 'live-secret-0' } });
  const cookie = `cedarloom_session_${String(port)}=live-secret-1`;
  return {
    app,
    host,
    cookie,
    open: (runId: string, withCookie = true): Promise<IncomingMessage> =>
      new Promise((answered, failed) => {
        const headers = withCookie ? { host, cookie } : { host };
        const req = get(
          { host: '127.0.0.1', port, path: `/api/live/runs/${encodeURIComponent(runId)}/log`, headers },
          (response) => {
            onTestFinished(() => void response.destroy());
            answered(response.setEncoding('utf8'));
          },
        );
        req.on('error', failed);
      }),
  };
};

const listeningFast = async (exec: Exec, pollMs = 15) => {
  const app = Fastify({ forceCloseConnections: true });
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  liveLogRoutes(app, { exec, version: '0.58.0' }, () => undefined, pollMs);
  onTestFinished(() => app.close());
  await app.listen({ host: '127.0.0.1', port: 0 });
  const port = portOf(app.server);
  return (runId: string): Promise<IncomingMessage> =>
    new Promise((answered, failed) => {
      const req = get({ host: '127.0.0.1', port, path: `/api/live/runs/${encodeURIComponent(runId)}/log` }, (res) => {
        onTestFinished(() => void res.destroy());
        answered(res.setEncoding('utf8'));
      });
      req.on('error', failed);
    });
};

it('live-log guard: refuses a request without the session cookie with 401 session.cookie', async () => {
  const server = await listeningFull(async () => ok(runState('run-1', 'build')));
  const response = await server.open('run-1', false);
  const body = await readAll(response);
  expect([response.statusCode, JSON.parse(body)]).toEqual([401, { code: 'session.cookie', params: {} }]);
});

it('live-log guard: refuses an invalid runId with 400 api.bad-fields', async () => {
  const server = await listeningFull(async () => ok(runState('run-1', 'build')));
  const reply = await server.app.inject({
    method: 'GET',
    url: '/api/live/runs/--bad/log',
    headers: { host: server.host, cookie: server.cookie },
  });
  expect([reply.statusCode, reply.json()]).toEqual([400, { code: 'api.bad-fields', params: { issues: ['runId'] } }]);
});

it('live-log route: answers 404 run.unknown for an unknown run', async () => {
  const server = await listeningFull(async (_cmd, args) => {
    if (args[0] === 'run' && args[1] === 'show') return fail(1, 'run missing: not found\n');
    return fail(1, 'unexpected');
  });
  const reply = await server.app.inject({
    method: 'GET',
    url: '/api/live/runs/missing/log',
    headers: { host: server.host, cookie: server.cookie },
  });
  expect([reply.statusCode, reply.json()]).toEqual([404, { code: 'run.unknown', params: { run: 'missing' } }]);
});

it('live-log route: streams new log text from the last offset as events and stops when the run ends', async () => {
  let showCalls = 0;
  const offsets: string[] = [];
  const open = await listeningFast(async (_cmd, args) => {
    if (args[0] === 'run' && args[1] === 'show') {
      showCalls += 1;
      return showCalls < 3
        ? ok(runState('run-1', 'build'))
        : ok(runState('run-1', 'build', '2026-12-19T10:05:00.000Z', 'done'));
    }
    if (args[0] === 'run' && args[1] === 'log') {
      const from = args[4] ?? '';
      offsets.push(from);
      if (from === '0') return ok({ runId: 'run-1', step: 'build', text: 'line one\n', next: 9 });
      if (from === '9') return ok({ runId: 'run-1', step: 'build', text: '', next: 9 });
      return ok({ runId: 'run-1', step: 'build', text: 'line two\n', next: 18 });
    }
    return fail(1, 'unexpected');
  });

  const response = await open('run-1');
  const body = await readAll(response);

  expect(response.statusCode).toBe(200);
  expect(response.headers['content-type']).toBe('text/event-stream');
  expect(offsets).toEqual(['0', '9', '9']);
  expect(body).toBe(
    ': open\n\n' +
      'event: log\ndata: {"step":"build","text":"line one\\n","next":9}\n\n' +
      'event: end\ndata: {"outcome":"done"}\n\n',
  );
});

it('live-log route: waits while a step has no output yet and resets offset on a new step', async () => {
  let showCalls = 0;
  let logCalls = 0;
  const seen: string[][] = [];
  const open = await listeningFast(async (_cmd, args) => {
    if (args[0] === 'run' && args[1] === 'show') {
      showCalls += 1;
      if (showCalls <= 2) return ok(runState('run-2', 'build'));
      if (showCalls === 3) return ok(runState('run-2', 'review'));
      return ok(runState('run-2', 'review', '2026-12-19T10:10:00.000Z', 'done'));
    }
    if (args[0] === 'run' && args[1] === 'log') {
      logCalls += 1;
      seen.push([...args]);
      if (logCalls === 1) return fail(1, 'run run-2: the worker of step build has no output yet\n');
      if (logCalls === 2) return ok({ runId: 'run-2', step: 'build', text: 'building\n', next: 9 });
      if (logCalls === 3) return ok({ runId: 'run-2', step: 'review', text: 'reviewing\n', next: 10 });
      return ok({ runId: 'run-2', step: 'review', text: 'all good\n', next: 19 });
    }
    return fail(1, 'unexpected');
  });

  const response = await open('run-2');
  const body = await readAll(response);

  expect(seen.map((a) => a[4])).toEqual(['0', '0', '0', '10']);
  expect(body).toContain('event: log\ndata: {"step":"build","text":"building\\n","next":9}\n\n');
  expect(body).toContain('event: log\ndata: {"step":"review","text":"reviewing\\n","next":10}\n\n');
  expect(body).toContain('event: log\ndata: {"step":"review","text":"all good\\n","next":19}\n\n');
  expect(body).toContain('event: end\ndata: {"outcome":"done"}\n\n');
});

it('live-log route: sets Cache-Control: no-store and streams an ended run through the full server', async () => {
  const server = await listeningFull(async (_cmd, args) => {
    if (args[0] === 'run' && args[1] === 'show') {
      return ok(runState('run-done', 'build', '2026-12-19T10:05:00.000Z', 'done'));
    }
    if (args[0] === 'run' && args[1] === 'log') {
      return ok({ runId: 'run-done', step: 'build', text: 'final line\n', next: 11 });
    }
    return fail(1, 'unexpected');
  });
  const response = await server.open('run-done');
  const body = await readAll(response);
  expect(response.statusCode).toBe(200);
  expect(response.headers['cache-control']).toBe('no-store');
  expect(response.headers['content-type']).toBe('text/event-stream');
  expect(body).toContain('event: log\ndata: {"step":"build","text":"final line\\n","next":11}\n\n');
  expect(body).toContain('event: end\ndata: {"outcome":"done"}\n\n');
});
