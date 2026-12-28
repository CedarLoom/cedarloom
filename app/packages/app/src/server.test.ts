import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { get, type IncomingMessage } from 'node:http';
import { tmpdir } from 'node:os';
import { connect } from 'node:net';
import { join } from 'node:path';
import { watchWatcher } from '@cedarloom/use-cases';
import { afterAll, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { Measure } from './metrics.ts';
import { buildServer } from './server.ts';
import { portOf, Session } from './session.ts';
import { idleMachine } from './idle-machine.ts';

// The watch is the real one unless a test drives it.
vi.mock('@cedarloom/use-cases', async (load) => {
  const real = await load<typeof import('@cedarloom/use-cases')>();
  return { ...real, watchWatcher: vi.fn(real.watchWatcher) };
});

// Not listening, the server's port is 0: its Host is 127.0.0.1:0 and its cookie cedarloom_session_0.
const HOST = '127.0.0.1:0';
const CSP =
  "default-src 'self';style-src 'self' 'unsafe-inline';img-src 'self' blob:;object-src 'none';base-uri 'none';form-action 'none';frame-ancestors 'none'";

// A built UI in base/ui, a file beside it, base/ui/assets/out linking to a folder outside it and base/ui/assets/up to base/ui.
const base = mkdtempSync(join(tmpdir(), 'cedarloom-ui-'));
afterAll(() => rmSync(base, { recursive: true, force: true }));
const built = join(base, 'ui');
mkdirSync(join(built, 'assets'), { recursive: true });
mkdirSync(join(base, 'outside'));
writeFileSync(join(built, 'index.html'), '<!doctype html><title>ui</title>');
writeFileSync(join(built, 'assets', 'app.js'), 'export {};');
writeFileSync(join(base, 'package.json'), '{"secret":true}');
writeFileSync(join(base, 'outside', 'secret.txt'), 'secret');
// A junction needs no privilege on Windows; other platforms ignore the type.
symlinkSync(join(base, 'outside'), join(built, 'assets', 'out'), 'junction');
symlinkSync(built, join(built, 'assets', 'up'), 'junction');
// A UI in base/linked whose assets folder links to the folder outside it.
const linked = join(base, 'linked');
mkdirSync(linked);
symlinkSync(join(base, 'outside'), join(linked, 'assets'), 'junction');

// Secrets in order: the URL token secret-0, then the cookie secret-1, the CSRF value secret-2 and the key secret-3.
// Most tests have no UI built: the folder does not exist.
const server = async (ui = join(base, 'missing')) => {
  let now = 0;
  let count = 0;
  const session = new Session({ now: () => now, nonce: () => `secret-${count++}` });
  const log: string[] = [];
  const measures: Measure[] = [];
  const machine = idleMachine;
  const metrics = { record: (measure: Measure) => void measures.push(measure) };
  const app = await buildServer({
    session,
    log: (text) => void log.push(text),
    machine,
    ui,
    metrics,
  });
  const advance = (ms: number): void => {
    now += ms;
  };
  return { app, advance, log, measures };
};

type App = Awaited<ReturnType<typeof server>>['app'];
const exchange = (app: App, token: string, headers: Record<string, string> = {}) =>
  app.inject({ method: 'POST', url: '/api/session', headers: { host: HOST, ...headers }, payload: { token } });
const cookieAlone = { host: HOST, cookie: 'cedarloom_session_0=secret-1' };
const reader = { ...cookieAlone, 'x-cedarloom-session': 'secret-3' };

describe('session exchange', () => {
  it('sets the cookie with HttpOnly, SameSite=Strict and Path=/ and returns the CSRF value and the key', async () => {
    const { app } = await server();
    const reply = await exchange(app, 'secret-0');
    expect(reply.statusCode).toBe(200);
    expect(reply.headers['set-cookie']).toBe('cedarloom_session_0=secret-1; HttpOnly; SameSite=Strict; Path=/');
    expect(reply.json()).toEqual({ csrf: 'secret-2', readOnly: false, key: 'secret-3' });
  });

  it('refuses a second exchange with 401 session.token', async () => {
    const { app } = await server();
    await exchange(app, 'secret-0');
    const reply = await exchange(app, 'secret-0');
    expect([reply.statusCode, reply.json()]).toEqual([401, { code: 'session.token', params: {} }]);
  });

  it('accepts the token up to 10 minutes after start and refuses it after with 401 session.token', async () => {
    const late = await server();
    late.advance(600_000);
    const refused = await exchange(late.app, 'secret-0');
    expect([refused.statusCode, refused.json()]).toEqual([401, { code: 'session.token', params: {} }]);
    const early = await server();
    early.advance(599_999);
    expect((await exchange(early.app, 'secret-0')).statusCode).toBe(200);
  });

  it('refuses a body without a token with 400 api.bad-fields naming the field', async () => {
    const { app } = await server();
    const reply = await app.inject({ method: 'POST', url: '/api/session', headers: { host: HOST }, payload: {} });
    expect([reply.statusCode, reply.json()]).toEqual([400, { code: 'api.bad-fields', params: { issues: ['token'] } }]);
  });

  it('refuses an unknown key with 400 api.bad-request naming no field', async () => {
    const { app } = await server();
    const payload = { token: 'secret-0', extra: 1 };
    const reply = await app.inject({ method: 'POST', url: '/api/session', headers: { host: HOST }, payload });
    expect([reply.statusCode, reply.json()]).toEqual([400, { code: 'api.bad-request', params: {} }]);
  });
});

describe('request guard', () => {
  it('refuses a wrong Host with 421 session.host and closes the connection', async () => {
    const { app } = await server();
    const reply = await app.inject({ method: 'GET', url: '/api/session', headers: { host: 'localhost:0' } });
    expect([reply.statusCode, reply.json()]).toEqual([421, { code: 'session.host', params: {} }]);
    expect(reply.headers.connection).toBe('close');
  });

  it('refuses another Origin with 403 session.origin', async () => {
    const { app } = await server();
    const reply = await exchange(app, 'secret-0', { origin: 'http://127.0.0.1:8080' });
    expect([reply.statusCode, reply.json()]).toEqual([403, { code: 'session.origin', params: {} }]);
  });

  it('refuses Sec-Fetch-Site same-site with 403 session.origin', async () => {
    const { app } = await server();
    await exchange(app, 'secret-0');
    const reply = await app.inject({
      method: 'GET',
      url: '/api/session',
      headers: { ...reader, 'sec-fetch-site': 'same-site' },
    });
    expect([reply.statusCode, reply.json()]).toEqual([403, { code: 'session.origin', params: {} }]);
  });

  it.each([
    ['a missing cookie', 'GET', '/api/session', undefined],
    ['a missing cookie on an unknown API path', 'GET', '/api/nope', undefined],
    ['a missing cookie on a POST outside /api/', 'POST', '/nope', undefined],
    [
      'two same-named cookies with differing values',
      'GET',
      '/api/session',
      'cedarloom_session_0=other; cedarloom_session_0=secret-1',
    ],
    [
      'the same two cookies in the other order',
      'GET',
      '/api/session',
      'cedarloom_session_0=secret-1; cedarloom_session_0=other',
    ],
  ] as const)('refuses %s with 401 session.cookie', async (_case, method, url, cookie) => {
    const { app } = await server();
    await exchange(app, 'secret-0');
    const headers = { host: HOST, 'x-cedarloom-session': 'secret-3', ...(cookie !== undefined && { cookie }) };
    const reply = await app.inject({ method, url, headers });
    expect([reply.statusCode, reply.json()]).toEqual([401, { code: 'session.cookie', params: {} }]);
  });
});

describe('request guard, the key', () => {
  it('refuses the cookie alone, or with a wrong key, on every API route, live streams included', async () => {
    const { app } = await server();
    await exchange(app, 'secret-0');
    const methods = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;
    const routes = Object.entries(app.swagger().paths ?? {}).flatMap(([url, item]) =>
      methods.filter((method) => method.toLowerCase() in (item ?? {})).map((method) => ({ method, url })),
    );
    expect(routes).toEqual(
      expect.arrayContaining([
        { method: 'GET', url: '/api/events' },
        { method: 'GET', url: '/api/live/runs/{runId}/log' },
      ]),
    );
    const answered = async (key: Record<string, string>): Promise<string[]> => {
      const headers = { ...cookieAlone, 'x-cedarloom-csrf': 'secret-2', ...key };
      const replies = await Promise.all(
        routes.map(async ({ method, url }) => {
          const reply = await app.inject({ method, url, headers });
          return reply.body === '{"code":"session.cookie","params":{}}' ? [] : [`${method} ${url}`];
        }),
      );
      return replies.flat().toSorted();
    };
    // The proof, which the page checks before it sends a restarted app its token, and the exchange itself.
    const open = ['GET /api/session/proof', 'POST /api/session'];
    expect(await answered({})).toEqual(open);
    expect(await answered({ 'x-cedarloom-session': 'secret-1' })).toEqual(open);
  });
});

describe('request guard, navigation from the redirect page', () => {
  const navigation = {
    host: HOST,
    'sec-fetch-site': 'cross-site',
    'sec-fetch-mode': 'navigate',
    'sec-fetch-dest': 'document',
  };

  // No UI is built here, so a passing request reaches the 404 of a missing file.
  it('lets a cross-site GET navigation to a document outside /api/ pass', async () => {
    const { app } = await server();
    const reply = await app.inject({ method: 'GET', url: '/', headers: navigation });
    expect(reply.statusCode).toBe(404);
  });

  // A HEAD reply has no body, so its status tells the refusal from the 404 of a passing request.
  it('refuses a cross-site HEAD navigation with 403', async () => {
    const { app } = await server();
    const reply = await app.inject({ method: 'HEAD', url: '/', headers: navigation });
    expect(reply.statusCode).toBe(403);
  });

  it.each([
    ['mode no-cors', 'GET', '/', { 'sec-fetch-mode': 'no-cors' }],
    ['mode cors', 'GET', '/', { 'sec-fetch-mode': 'cors' }],
    ['no mode', 'GET', '/', { 'sec-fetch-mode': undefined }],
    ['dest iframe', 'GET', '/', { 'sec-fetch-dest': 'iframe' }],
    ['dest script', 'GET', '/', { 'sec-fetch-dest': 'script' }],
    ['no dest', 'GET', '/', { 'sec-fetch-dest': undefined }],
    ['method POST', 'POST', '/', {}],
    ['an /api/ path', 'GET', '/api/session', {}],
    ['an encoded /api/ path', 'GET', '/%61pi/session', {}],
    ['site same-site', 'GET', '/', { 'sec-fetch-site': 'same-site' }],
  ] as const)('refuses a cross-site request with %s with 403 session.origin', async (_case, method, url, changed) => {
    const { app } = await server();
    const headers = Object.fromEntries(
      Object.entries({ ...navigation, ...changed }).filter(
        (entry): entry is [string, string] => entry[1] !== undefined,
      ),
    );
    const reply = await app.inject({ method, url, headers });
    expect([reply.statusCode, reply.json()]).toEqual([403, { code: 'session.origin', params: {} }]);
  });
});

describe('request guard, CSRF and headers', () => {
  it('returns the CSRF value again for the cookie and the key, and never the key', async () => {
    const { app } = await server();
    await exchange(app, 'secret-0');
    const reply = await app.inject({ method: 'GET', url: '/api/session', headers: reader });
    expect([reply.statusCode, reply.json()]).toEqual([200, { csrf: 'secret-2', readOnly: false }]);
  });

  it.each(['POST', 'DELETE'] as const)('refuses %s without the CSRF header with 403 session.csrf', async (method) => {
    const { app } = await server();
    await exchange(app, 'secret-0');
    const reply = await app.inject({ method, url: '/api/history/revert', headers: reader });
    expect([reply.statusCode, reply.json()]).toEqual([403, { code: 'session.csrf', params: {} }]);
  });

  it('refuses a wrong CSRF value with 403 session.csrf', async () => {
    const { app } = await server();
    await exchange(app, 'secret-0');
    const headers = { ...reader, 'x-cedarloom-csrf': 'secret-1' };
    const reply = await app.inject({ method: 'POST', url: '/api/history/revert', headers });
    expect([reply.statusCode, reply.json()]).toEqual([403, { code: 'session.csrf', params: {} }]);
  });

  it('sends the CSP and no CORS header on any answer', async () => {
    const { app } = await server();
    const replies = [
      await app.inject({ method: 'OPTIONS', url: '/api/session', headers: { host: HOST, origin: 'http://x.test' } }),
      await exchange(app, 'secret-0'),
      await app.inject({ method: 'GET', url: '/api/session', headers: reader }),
      await app.inject({ method: 'GET', url: '/api/session', headers: { host: HOST } }),
    ];
    for (const reply of replies) {
      expect(reply.headers['content-security-policy']).toBe(CSP);
      expect(Object.keys(reply.headers).filter((name) => name.startsWith('access-control-'))).toEqual([]);
    }
  });
});

describe('errors', () => {
  const session = { ...reader, 'x-cedarloom-csrf': 'secret-2' };

  it.each([
    ['/api/nope', reader],
    ['/nope', { host: HOST }],
  ])('answers the unknown path %s with 404 api.not-found', async (url, headers) => {
    const { app } = await server();
    await exchange(app, 'secret-0');
    const reply = await app.inject({ method: 'GET', url, headers });
    expect([reply.statusCode, reply.json()]).toEqual([404, { code: 'api.not-found', params: {} }]);
  });

  it('refuses a malformed URL with a wrong Host with 421 session.host', async () => {
    const { app } = await server();
    const reply = await app.inject({ method: 'GET', url: '/%zz', headers: { host: 'localhost:0' } });
    expect([reply.statusCode, reply.json()]).toEqual([421, { code: 'session.host', params: {} }]);
  });

  it('answers a body over the limit with 413 api.bad-request', async () => {
    const { app } = await server();
    const reply = await exchange(app, 'x'.repeat(1_048_577));
    expect([reply.statusCode, reply.json()]).toEqual([413, { code: 'api.bad-request', params: {} }]);
  });

  it('answers a text/plain body with 415 api.bad-request', async () => {
    const { app } = await server();
    await exchange(app, 'secret-0');
    const reply = await app.inject({
      method: 'POST',
      url: '/api/session',
      headers: { ...session, 'content-type': 'text/plain' },
      payload: '{"token":"secret-0"}',
    });
    expect([reply.statusCode, reply.json()]).toEqual([415, { code: 'api.bad-request', params: {} }]);
  });
});

// Everything the server sends on one connection until it closes it; next[1] goes out once that text holds next[0].
const received = async (
  app: App,
  request: (self: string) => string,
  next?: [after: string, then: string],
): Promise<string> => {
  await app.listen({ host: '127.0.0.1', port: 0 });
  const socket = connect(portOf(app.server), '127.0.0.1').setEncoding('utf8');
  // The server may have closed before next[1] arrives.
  socket.on('error', () => {});
  socket.write(request(`127.0.0.1:${portOf(app.server)}`));
  let text = '';
  let follow = next;
  socket.on('data', (chunk: string) => {
    text += chunk;
    if (follow === undefined || !text.includes(follow[0])) return;
    socket.write(follow[1]);
    follow = undefined;
  });
  await new Promise((resolve) => socket.on('close', resolve));
  await app.close();
  return text;
};

describe('errors at the socket', () => {
  const BAD_REQUEST = '{"code":"api.bad-request","params":{}}';

  it.each([
    ['a malformed request', () => 'NOT-HTTP\r\n\r\n', 'HTTP/1.1 400 Bad Request'],
    [
      'a header block over 16 KiB',
      () => `GET / HTTP/1.1\r\nHost: ${HOST}\r\nX-Big: ${'a'.repeat(17_000)}\r\n\r\n`,
      'HTTP/1.1 431 Request Header Fields Too Large',
    ],
    [
      // A route that reads the body: one that answers first would make the row depend on how the bytes arrive.
      'chunk extensions over 16 KiB',
      (_app: App, self: string) =>
        `POST /api/session HTTP/1.1\r\nHost: ${self}\r\nContent-Type: application/json\r\nTransfer-Encoding: chunked\r\n\r\n1;${'a'.repeat(17_000)}\r\n`,
      'HTTP/1.1 413 Payload Too Large',
    ],
    [
      // The timeout takes 30 s to come, so this row raises Node's error on the connection itself.
      'a request timeout',
      (app: App) => {
        const timeout = Object.assign(new Error('timeout'), { code: 'ERR_HTTP_REQUEST_TIMEOUT' });
        app.server.once('connection', (socket) => app.server.emit('clientError', timeout, socket));
        return '';
      },
      'HTTP/1.1 408 Request Timeout',
    ],
  ])('answers %s with its status and api.bad-request', async (_case, request, status) => {
    const { app } = await server();
    const text = await received(app, (self) => request(app, self));
    expect([text.split('\r\n')[0], text.split('\r\n\r\n')[1]]).toEqual([status, BAD_REQUEST]);
  });
});

describe('errors at the socket after an answer', () => {
  // Over 16 KiB, sent once the first answer is in: the error comes in the body of a request already answered.
  const extension = `1;${'a'.repeat(17_000)}\r\n`;
  it.each([
    ['a wrong Host', () => 'localhost:0', 'HTTP/1.1 421'],
    ['an unknown path', (host: string) => host, 'HTTP/1.1 404'],
  ])(
    'writes nothing after its answer to %s whose chunk extensions run over, and closes',
    async (_case, host, status) => {
      const { app } = await server();
      const text = await received(
        app,
        (self) => `GET /nope HTTP/1.1\r\nHost: ${host(self)}\r\nTransfer-Encoding: chunked\r\n\r\n`,
        ['"params":{}}', extension],
      );
      expect(text.match(/HTTP\/1\.1 \d{3}/g)).toEqual([status]);
    },
  );

  it('answers a malformed request after the responses before it, none inside one', async () => {
    const { app } = await server();
    // Pipelined: /streams sends its head once /waits is queued and its end once the malformed request comes; /waits sends then.
    const queued = new Promise<() => void>((resolve) => {
      app.get('/waits', (_req, reply) => resolve(() => void reply.send('done')));
    });
    app.get('/streams', async (_req, reply) => {
      const send = await queued;
      reply.hijack();
      reply.raw.writeHead(200, { 'content-type': 'text/plain' });
      reply.raw.write('partial');
      app.server.once('clientError', () => {
        reply.raw.end('rest');
        send();
      });
    });
    const text = await received(
      app,
      (self) => `GET /streams HTTP/1.1\r\nHost: ${self}\r\n\r\nGET /waits HTTP/1.1\r\nHost: ${self}\r\n\r\n`,
      ['partial', 'NOT-HTTP\r\n\r\n'],
    );
    expect(text.match(/HTTP\/1\.1 \d{3}/g)).toEqual(['HTTP/1.1 200', 'HTTP/1.1 200', 'HTTP/1.1 400']);
    expect(text).toContain('partial\r\n4\r\nrest\r\n0\r\n\r\nHTTP/1.1 200');
    expect(text).toMatch(
      /\r\n\r\ndoneHTTP\/1\.1 400 Bad Request\r\n.*\r\n\r\n\{"code":"api.bad-request","params":\{\}\}$/s,
    );
  });
});

describe('errors at the socket during a response', () => {
  it('writes no answer into a response whose headers are out and closes the connection at the request timeout', async () => {
    const { app } = await server();
    app.get('/streams', (_req, reply) => {
      reply.hijack();
      reply.raw.writeHead(200, { 'content-type': 'text/plain' });
      reply.raw.write('partial');
    });
    // The malformed request waits for the response; Node's timeout, raised here, ends the wait.
    const timeout = Object.assign(new Error('timeout'), { code: 'ERR_HTTP_REQUEST_TIMEOUT' });
    app.server.once('clientError', (_error, socket) => app.server.emit('clientError', timeout, socket));
    const text = await received(app, (self) => `GET /streams HTTP/1.1\r\nHost: ${self}\r\n\r\n`, [
      'partial',
      'NOT-HTTP\r\n\r\n',
    ]);
    expect(text).toContain('partial');
    expect(text).not.toContain('api.bad-request');
  });

  it('closes at a request timeout behind an unfinished response, and the timed-out request never reaches its route', async () => {
    const { app } = await server();
    let reached = false;
    let streams: (() => void) | undefined;
    // Node's timeout, raised here once 'partial' is out; /fast ends /streams so that a served /fast cannot hang the test.
    app.get('/streams', (req, reply) => {
      reply.hijack();
      streams = () => void reply.raw.end('rest');
      reply.raw.writeHead(200, { 'content-type': 'text/plain' });
      const timeout = Object.assign(new Error('timeout'), { code: 'ERR_HTTP_REQUEST_TIMEOUT' });
      reply.raw.write('partial', () => void app.server.emit('clientError', timeout, req.raw.socket));
    });
    app.get('/fast', () => {
      reached = true;
      streams?.();
      return 'fast';
    });
    // The headers of /fast end only once 'partial' has arrived.
    const text = await received(
      app,
      (self) => `GET /streams HTTP/1.1\r\nHost: ${self}\r\n\r\nGET /fast HTTP/1.1\r\nHost: ${self}\r\n`,
      ['partial', '\r\n'],
    );
    expect([reached, text.match(/HTTP\/1\.1 \d{3}/g)]).toEqual([false, ['HTTP/1.1 200']]);
    expect(text).toContain('partial');
  });
});

describe('errors inside routes', () => {
  it('answers a client gone mid-body with 400 api.bad-request and logs nothing', async () => {
    const { app, log } = await server();
    const answered = new Promise<number>((resolve) => {
      app.addHook('onSend', async (_req, reply) => {
        resolve(reply.statusCode);
      });
    });
    // The client leaves once the server starts reading the body, 5 of its 100 bytes sent.
    app.addHook('preParsing', async (_req, _reply, payload) => {
      socket.destroy();
      return payload;
    });
    await app.listen({ host: '127.0.0.1', port: 0 });
    const socket = connect(portOf(app.server), '127.0.0.1');
    socket.write(
      `POST /api/session HTTP/1.1\r\nHost: 127.0.0.1:${portOf(app.server)}\r\nContent-Type: application/json\r\nContent-Length: 100\r\n\r\n{"tok`,
    );
    const status = await answered;
    await app.close();
    expect([status, log]).toEqual([400, []]);
  });

  it.each([
    ['a 4xx error not of Fastify', Object.assign(new Error('tea\u202epot'), { statusCode: 418 }), 'tea\\u202epot'],
    ['null', null, 'null'],
    ['an error with a cause', new Error('outer', { cause: new Error('the cause') }), 'the cause'],
  ])('answers a route throwing %s with 500 api.internal and logs it', async (_case, thrown, logged) => {
    const { app, log } = await server();
    app.get('/api/throws', async () => {
      throw thrown;
    });
    await exchange(app, 'secret-0');
    const reply = await app.inject({ method: 'GET', url: '/api/throws', headers: reader });
    expect([reply.statusCode, reply.json()]).toEqual([500, { code: 'api.internal', params: {} }]);
    expect(log.join('')).toContain(logged);
  });
});

// Views nested under another view's path, which a reload opens as well.
const nested = ['/cost/usage/call', '/health/held', `/kaizen/mishaps/${'a'.repeat(101)}`];
// Addresses without a view, which the page itself says.
const unknown = ['/nowhere', '/tasks/a/b/c', '/apiary'];

describe('unknown addresses', () => {
  it.each(['/api', '/api/nope', '/%61pi/nope'])(
    'answers the unknown API path %s with 404 api.not-found',
    async (url) => {
      const { app } = await server(built);
      await exchange(app, 'secret-0');
      const reply = await app.inject({ method: 'GET', url, headers: reader });
      expect([reply.statusCode, reply.json()]).toEqual([404, { code: 'api.not-found', params: {} }]);
    },
  );
});

describe('UI files', () => {
  // A task's key of a long repository name runs past the router's 100-character limit of a parameter.
  const task = `/tasks/${encodeURIComponent(`acme/${'a'.repeat(80)} 7 9 2026-11-30T09:00:00.000Z`)}`;
  it.each(['/', '/cost', ...nested, task, ...unknown])('serves index.html for %s, never from a cache', async (url) => {
    const { app } = await server(built);
    const reply = await app.inject({ method: 'GET', url, headers: { host: HOST } });
    expect([reply.statusCode, reply.headers['content-type'], reply.headers['cache-control'], reply.body]).toEqual([
      200,
      'text/html; charset=utf-8',
      'no-store',
      '<!doctype html><title>ui</title>',
    ]);
    expect(reply.headers['content-security-policy']).toBe(CSP);
  });

  it('serves an asset with its content type, cached as immutable', async () => {
    const { app } = await server(built);
    const reply = await app.inject({ method: 'GET', url: '/assets/app.js', headers: { host: HOST } });
    expect([reply.statusCode, reply.headers['content-type'], reply.headers['cache-control'], reply.body]).toEqual([
      200,
      'text/javascript; charset=utf-8',
      'public, max-age=31536000, immutable',
      'export {};',
    ]);
  });

  it.each([
    ['an encoded parent path', '/assets/..%2f..%2fpackage.json'],
    ['a parent path with backslashes', '/assets/..%5c..%5cpackage.json'],
    ['a NUL byte', '/assets/app.js%00'],
    ['a link out of the folder', '/assets/out/secret.txt'],
    ['an encoded parent path to a UI file outside assets', '/assets/..%2findex.html'],
    ['a link to a UI file outside assets', '/assets/up/index.html'],
    // Without its drive on Windows: the same folder on the root's drive.
    ['an absolute path', `/assets/${encodeURIComponent(join(built, 'assets', 'app.js').replace(/^[A-Za-z]:/, ''))}`],
    ['a folder', '/assets/'],
    ['a missing file', '/assets/nope.js'],
    ['a name longer than a file system allows', `/assets/${'a'.repeat(300)}.js`],
  ])('answers %s with 404 api.not-found, never from a cache', async (_case, url) => {
    const { app } = await server(built);
    const reply = await app.inject({ method: 'GET', url, headers: { host: HOST } });
    expect([reply.statusCode, reply.headers['cache-control'], reply.json()]).toEqual([
      404,
      'no-store',
      { code: 'api.not-found', params: {} },
    ]);
  });

  it('answers a file of an assets folder that links out of the UI folder with 404 api.not-found', async () => {
    const { app } = await server(linked);
    const reply = await app.inject({ method: 'GET', url: '/assets/secret.txt', headers: { host: HOST } });
    expect([reply.statusCode, reply.json()]).toEqual([404, { code: 'api.not-found', params: {} }]);
  });
});

// A listening server whose watcher state folder is `watcher`, its session exchanged: cookie secret-1, key secret-3.
const listening = async (watcher: string) => {
  let count = 0;
  const session = new Session({ now: () => 0, nonce: () => `secret-${count++}` });
  const machine = { ...idleMachine, watcher };
  const app = await buildServer({
    session,
    log: () => undefined,
    machine,
    ui: '',
    metrics: { record: () => undefined },
  });
  onTestFinished(() => app.close());
  await app.listen({ host: '127.0.0.1', port: 0 });
  const port = portOf(app.server);
  const host = `127.0.0.1:${String(port)}`;
  await app.inject({ method: 'POST', url: '/api/session', headers: { host }, payload: { token: 'secret-0' } });
  // GET /api/events, with the session cookie, and its key unless `key` is false; the stream closes with the test.
  return (key = true): Promise<IncomingMessage> =>
    new Promise((answered, failed) => {
      const cookie = `cedarloom_session_${String(port)}=secret-1`;
      const headers = { host, cookie, ...(key && { 'x-cedarloom-session': 'secret-3' }) };
      const request = get({ host: '127.0.0.1', port, path: '/api/events', headers }, (response) => {
        onTestFinished(() => void response.destroy());
        answered(response.setEncoding('utf8'));
      });
      request.on('error', failed);
    });
};

// What the stream has sent once it holds `wanted`.
const until = (stream: IncomingMessage, wanted: string): Promise<string> =>
  new Promise((found) => {
    let sent = '';
    stream.on('data', (chunk: string) => {
      sent += chunk;
      if (sent.includes(wanted)) found(sent);
    });
  });

const folder = (): string => {
  const made = mkdtempSync(join(tmpdir(), 'cedarloom-watcher-'));
  onTestFinished(() => rmSync(made, { recursive: true, force: true }));
  return made;
};

describe('the event stream', () => {
  it('events guard: refuses a request with the session cookie alone with 401 session.cookie', async () => {
    const open = await listening(folder());
    const response = await open(false);
    const body = await until(response, '}');
    expect([response.statusCode, JSON.parse(body)]).toEqual([401, { code: 'session.cookie', params: {} }]);
  });

  it('events guard: the stream watches the watcher folder and sends a change of a run', async () => {
    // Driven by hand: when macOS starts a real watch is the system's, a few milliseconds to many seconds.
    let send: Parameters<typeof watchWatcher>[1] | undefined;
    vi.mocked(watchWatcher).mockImplementationOnce((_folder, sender) => {
      send = sender;
      return () => undefined;
    });
    const watcher = folder();
    const open = await listening(watcher);
    const response = await open();
    expect([response.statusCode, response.headers['content-type']]).toEqual([200, 'text/event-stream']);
    // The watcher's folder itself, which exists before its runs folder does.
    expect(vi.mocked(watchWatcher).mock.lastCall?.[0]).toBe(watcher);
    const sent = until(response, 'event: run.changed\ndata: {"runId":"run-1"}');
    send?.({ type: 'run.changed', runId: 'run-1' });
    await expect(sent).resolves.toContain('event: run.changed');
  });

  it('events guard: the stream says when this app read a kept answer anew, also without a watcher folder', async () => {
    const response = await (await listening(join(folder(), 'watcher')))();
    const sent = until(response, 'event: answers.changed\ndata: {}\n\n');
    idleMachine.answered.emit('read');
    await expect(sent).resolves.toContain(': open');
  });
});

const signedIn = { ...reader, 'x-cedarloom-csrf': 'secret-2' };
const open = async () => {
  const made = await server();
  await exchange(made.app, 'secret-0');
  return made;
};

// What the page reported: the measures the server takes itself, its startup and its routes, are not.
const reported = (measures: Measure[]): Measure[] => measures.filter((m) => m.kind === 'render' || m.kind === 'error');

describe('metrics', () => {
  it('records each API route by its pattern, with its status', async () => {
    const { app, measures } = await open();
    await app.inject({ method: 'GET', url: '/api/session', headers: reader });
    expect(measures.flatMap((m) => (m.kind === 'route' ? [[m.route, m.status]] : []))).toEqual([
      ['/api/session', 200],
      ['/api/session', 200],
    ]);
  });

  it('refuses a report without the CSRF value and one with an unknown kind', async () => {
    const { app, measures } = await open();
    const payload = { kind: 'render', view: 'v', ms: 1 };
    const bare = await app.inject({ method: 'POST', url: '/api/metrics', headers: reader, payload });
    const odd = await app.inject({ method: 'POST', url: '/api/metrics', headers: signedIn, payload: { kind: 'x' } });
    expect([bare.statusCode, odd.statusCode, reported(measures)]).toEqual([403, 400, []]);
  });
});
