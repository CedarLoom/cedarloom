import { get, type IncomingMessage } from 'node:http';
import type { Exec } from '@cedarloom/use-cases';
import Fastify from 'fastify';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import { expect, it, onTestFinished } from 'vitest';
import { idleMachine } from './idle-machine.ts';
import { liveLogRoutes } from './live-log-route.ts';
import { buildServer } from './server.ts';
import { portOf, Session } from './session.ts';

const ok = (body: unknown) => ({ exitCode: 0, stdout: JSON.stringify(body), stderr: '' });
const fail = (exitCode: number, stderr: string) => ({ exitCode, stdout: '', stderr });

const runState = (runId: string, step: string, endedAt: string | null = null, outcome: string | null = null) => ({
  state: {
    runId,
    repo: 'acme/app',
    outcome,
    reason: null,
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
    metrics: { record: () => undefined },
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

it('live-log route: answers 404 run.unknown for a missing run and 502 for other run show failures', async () => {
  const server = await listeningFull(async (_cmd, args) => {
    if (args[2] === 'missing') {
      const error = { code: 'run.unknown', params: { run: 'missing' } };
      return { exitCode: 1, stdout: JSON.stringify({ error }), stderr: '' };
    }
    return fail(1, 'permission denied reading journal\n');
  });
  const missing = await server.app.inject({
    method: 'GET',
    url: '/api/live/runs/missing/log',
    headers: { host: server.host, cookie: server.cookie },
  });
  expect([missing.statusCode, missing.json()]).toEqual([404, { code: 'run.unknown', params: { run: 'missing' } }]);

  const denied = await server.app.inject({
    method: 'GET',
    url: '/api/live/runs/denied/log',
    headers: { host: server.host, cookie: server.cookie },
  });
  expect(denied.statusCode).toBe(502);
  expect(denied.json()).toMatchObject({ code: 'command.failed' });
});

it('live-log route: streams advancing log chunks from the last offset and stops when the run ends', async () => {
  let showCalls = 0;
  let logCalls = 0;
  const offsets: string[] = [];
  const commands: string[] = [];
  const open = await listeningFast(async (_cmd, args) => {
    commands.push(args[1] ?? '');
    if (args[0] === 'run' && args[1] === 'show') {
      showCalls += 1;
      return showCalls < 3
        ? ok(runState('run-1', 'build'))
        : ok(runState('run-1', 'build', '2026-12-19T10:05:00.000Z', 'done'));
    }
    if (args[0] === 'run' && args[1] === 'log') {
      logCalls += 1;
      offsets.push(args[4] ?? '');
      if (logCalls === 1) return ok({ runId: 'run-1', step: 'build', text: 'line one\n', next: 9 });
      if (logCalls === 2) return ok({ runId: 'run-1', step: 'build', text: 'line two\n', next: 18 });
      return ok({ runId: 'run-1', step: 'build', text: '', next: 18 });
    }
    return fail(1, 'unexpected');
  });

  const response = await open('run-1');
  const body = await readAll(response);

  expect(response.statusCode).toBe(200);
  expect(response.headers['content-type']).toBe('text/event-stream');
  expect(offsets).toEqual(['0', '9', '18', '18', '18']);
  // A read with new output is followed by the next read, not by a state read.
  expect(commands).toEqual(['show', 'log', 'log', 'log', 'show', 'log', 'show', 'log']);
  expect(body).toBe(
    ': open\n\n' +
      'event: log\ndata: {"step":"build","text":"line one\\n","next":9}\n\n' +
      'event: log\ndata: {"step":"build","text":"line two\\n","next":18}\n\n' +
      'event: end\ndata: {"outcome":"done"}\n\n',
  );
});

it('live-log route: does not replay on non-worker steps and resets offset when a new worker step appears', async () => {
  const showReplies = [
    ok(runState('run-2', 'build')),
    ok(runState('run-2', 'gate')),
    ok(runState('run-2', 'review')),
    ok(runState('run-2', 'review', '2026-12-19T10:10:00.000Z', 'done')),
  ];
  const logReplies = [
    ok({ runId: 'run-2', step: 'build', text: 'building\n', next: 9 }),
    // During the non-worker gate step, log-tail reads the previous worker at EOF and emits nothing.
    ok({ runId: 'run-2', step: 'build', text: '', next: 9 }),
    // When the review worker starts, offset 9 is past EOF -> exit 2 triggers retry from 0.
    fail(2, '--from 9 is past the end of the output\n'),
    ok({ runId: 'run-2', step: 'review', text: 'reviewing\n', next: 10 }),
    ok({ runId: 'run-2', step: 'review', text: '', next: 10 }),
    ok({ runId: 'run-2', step: 'review', text: '', next: 10 }),
    ok({ runId: 'run-2', step: 'review', text: '', next: 10 }),
  ];
  const offsets: string[] = [];
  const open = await listeningFast(async (_cmd, args) => {
    if (args[1] === 'show') return showReplies.shift() ?? fail(1, 'unexpected show');
    if (args[1] === 'log') {
      offsets.push(args[4] ?? '');
      return logReplies.shift() ?? fail(1, 'unexpected log');
    }
    return fail(1, 'unexpected');
  });

  const response = await open('run-2');
  const body = await readAll(response);

  expect(offsets).toEqual(['0', '9', '9', '0', '10', '10', '10']);
  expect(body).toBe(
    ': open\n\n' +
      'event: log\ndata: {"step":"build","text":"building\\n","next":9}\n\n' +
      'event: log\ndata: {"step":"review","text":"reviewing\\n","next":10}\n\n' +
      'event: end\ndata: {"outcome":"done"}\n\n',
  );
});

it('live-log route: drains multi-chunk ended runs and sends retry backoff on unexpected stream errors', async () => {
  let logCalls = 0;
  const server = await listeningFull(async (_cmd, args) => {
    if (args[2] === 'run-done') {
      if (args[1] === 'show') return ok(runState('run-done', 'build', '2026-12-19T10:05:00.000Z', 'done'));
      logCalls += 1;
      if (logCalls === 1) return ok({ runId: 'run-done', step: 'build', text: 'part 1\n', next: 7 });
      if (logCalls === 2) return ok({ runId: 'run-done', step: 'build', text: 'part 2\n', next: 14 });
      return ok({ runId: 'run-done', step: 'build', text: '', next: 14 });
    }
    if (args[1] === 'show') return ok(runState('run-err', 'build'));
    return null;
  });

  const doneRes = await server.open('run-done');
  const doneBody = await readAll(doneRes);
  expect(doneRes.headers['cache-control']).toBe('no-store');
  expect(doneBody).toBe(
    ': open\n\n' +
      'event: log\ndata: {"step":"build","text":"part 1\\n","next":7}\n\n' +
      'event: log\ndata: {"step":"build","text":"part 2\\n","next":14}\n\n' +
      'event: end\ndata: {"outcome":"done"}\n\n',
  );

  const errRes = await server.open('run-err');
  const errBody = await readAll(errRes);
  expect(errBody).toBe(': open\n\nretry: 60000\n\n');
});
