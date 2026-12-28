import { type ServerResponse, STATUS_CODES } from 'node:http';
import type { Socket } from 'node:net';
import { inspect } from 'node:util';
import helmet from '@fastify/helmet';
import swagger from '@fastify/swagger';
import { type Code, type Params, printableLines } from '@cedarloom/core';
import { WatchedClones, watchedRepos } from '@cedarloom/use-cases';
import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import {
  jsonSchemaTransform,
  jsonSchemaTransformObject,
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import { z } from 'zod';
import { ERRORS } from './api.ts';
import { artifactRoutes } from './artifact-route.ts';
import { eventRoutes } from './events-route.ts';
import { historyRoutes } from './history-route.ts';
import { lastAnswer } from './last-answer.ts';
import { liveLogRoutes } from './live-log-route.ts';
import { metricsRoutes, timeRoutes } from './metrics-api.ts';
import type { Metrics } from './metrics.ts';
import { cookieName, cookieValues, frameworkErrors, guard, KEY_HEADER, portOf, type Session } from './session.ts';
import { uiRoutes } from './ui-files.ts';
import { type Machine } from './route-context.ts';
import { watcherRoutes } from './watcher-api.ts';

export interface ServerOptions {
  session: Session;
  /** Where errors the client does not see go: the server's terminal. */
  log: (text: string) => void;
  machine: Machine;
  /** The built UI's folder; the server starts without it and answers 404 for its files. */
  ui: string;
  /** Where the app records how it performs. */
  metrics: Metrics;
  /** Whether it refuses every request that changes something, as an agent's session started it. */
  readOnly?: boolean;
}

const refusal = (code: Code, params: Params = {}): { code: Code; params: Params } => ({ code, params });

// A schema's issues by field; a root issue (not an object, an unknown key) names none.
const badRequest = (error: FastifyError): ReturnType<typeof refusal> => {
  const issues = (error.validation ?? []).flatMap(({ instancePath }) =>
    instancePath.length > 1 ? [instancePath.slice(1).replaceAll('/', '.')] : [],
  );
  return issues.length === 0 ? refusal('api.bad-request') : refusal('api.bad-fields', { issues });
};

// Fastify's own request errors (validation 400, body over bodyLimit 413, wrong content type 415, malformed JSON 400).
const requestError = (error: unknown): error is FastifyError & { statusCode: number } => {
  if (!(error instanceof Error) || !('code' in error) || !('statusCode' in error)) return false;
  const { code, statusCode } = error;
  return typeof code === 'string' && code.startsWith('FST_ERR_') && typeof statusCode === 'number' && statusCode < 500;
};

// depth null: the default hides the params of a refusal or finding an error holds.
const printed = (error: unknown): string => `${printableLines(inspect(error, { depth: null }))}\n`;

// Anything else is internal, a thrown non-Error too.
const errors = (app: FastifyInstance, log: (text: string) => void): void => {
  app.setErrorHandler((error: FastifyError, req, reply) => {
    if (requestError(error)) return reply.code(error.statusCode).send(badRequest(error));
    // The request stream's own error (a client gone mid-body), which Fastify's body reader passes on.
    if (error instanceof Error && error === req.raw.errored) return reply.code(400).send(refusal('api.bad-request'));
    log(printed(error));
    return reply.code(500).send(refusal('api.internal'));
  });
  app.setNotFoundHandler((_req, reply) => reply.code(404).send(refusal('api.not-found')));
};

const Exchange = z.strictObject({ token: z.string() }).meta({ id: 'SessionExchange' });
// readOnly: whether the app refuses every change, so the page offers none that cannot be taken back.
const Csrf = z.strictObject({ csrf: z.string(), readOnly: z.boolean() }).meta({ id: 'SessionCsrf' });
// key: beside the cookie, what each later request needs; no other answer holds it.
const Opened = Csrf.extend({ key: z.string() }).meta({ id: 'SessionOpened' });
const Proof = z.strictObject({ proof: z.string().nullable() }).meta({ id: 'SessionProof' });

/** POST exchanges the URL token for the cookie, the CSRF value and the key; GET gives the CSRF value again for the cookie and
 *  the key; the proof is the one a restart handed this app, which the page checks without a session before it sends the token. */
const sessionRoutes = (app: FastifyInstance, session: Session, readOnly: boolean): void => {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  routes.post(
    '/api/session',
    { schema: { body: Exchange, response: { 200: Opened, ...ERRORS } } },
    async (req, reply) => {
      const grant = session.exchange(req.body.token);
      if (grant === null) return reply.code(401).send(refusal('session.token'));
      const name = cookieName(portOf(app.server));
      return reply
        .header('set-cookie', `${name}=${grant.cookie}; HttpOnly; SameSite=Strict; Path=/`)
        .send({ csrf: grant.csrf, readOnly, key: grant.key });
    },
  );
  routes.get('/api/session', { schema: { response: { 200: Csrf, ...ERRORS } } }, async (req, reply) => {
    const grant = session.grantFor(
      cookieValues(req.headers.cookie, cookieName(portOf(app.server))),
      req.headers[KEY_HEADER],
    );
    return grant === null ? reply.code(401).send(refusal('session.cookie')) : { csrf: grant.csrf, readOnly };
  });
  routes.get('/api/session/proof', { schema: { response: { 200: Proof, ...ERRORS } } }, async () => ({
    proof: session.proof,
  }));
};

const SOCKET_STATUS: Readonly<Record<string, number>> = {
  ERR_HTTP_REQUEST_TIMEOUT: 408,
  HPE_HEADER_OVERFLOW: 431,
  HPE_CHUNK_EXTENSIONS_OVERFLOW: 413,
};

// Per socket: the latest response, and those not finished yet in request order (Node writes them one after another).
const latest = new WeakMap<Socket, ServerResponse>();
const unfinished = new WeakMap<Socket, Set<ServerResponse>>();
// Sockets whose answer is written or waits for the responses before it.
const answering = new WeakSet<Socket>();

const track = (socket: Socket, response: ServerResponse): void => {
  latest.set(socket, response);
  const open = unfinished.get(socket) ?? new Set();
  unfinished.set(socket, open.add(response));
  const done = (): void => void open.delete(response);
  response.once('finish', done).once('close', done);
};

const socketAnswer = (code: string | undefined): string => {
  const status = SOCKET_STATUS[code ?? ''] ?? 400;
  const body = JSON.stringify(refusal('api.bad-request'));
  const head = `HTTP/1.1 ${status} ${STATUS_CODES[status]}\r\nContent-Type: application/json\r\nContent-Length: ${body.length}`;
  const headers = 'Cache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nConnection: close';
  return `${head}\r\n${headers}\r\n\r\n${body}`;
};

// Node's answers at the socket, before any route (a request timeout, a malformed request), with Node's statuses.
const clientErrorHandler = (error: Error & { code?: string }, socket: Socket): void => {
  if (error.code === 'ECONNRESET' || socket.destroyed) return;
  // Node raises a parse error again on every later chunk; a request timeout ends the parse error's wait.
  if (answering.has(socket)) {
    if (error.code === 'ERR_HTTP_REQUEST_TIMEOUT') socket.destroy(error);
    return;
  }
  answering.add(socket);
  const last = latest.get(socket);
  // An error inside a body belongs to that request; once its response's headers are out, it has its answer.
  const own = last !== undefined && !last.req.complete ? last : undefined;
  const answer = (): void => {
    if (socket.writable && own?.headersSent !== true) socket.write(socketAnswer(error.code));
    socket.destroy(error);
  };
  // Written earlier, the answer would land inside or ahead of the responses before it.
  const before = [...(unfinished.get(socket) ?? [])].findLast((response) => response !== own);
  if (before === undefined) answer();
  // After a request timeout the parser still runs: waiting would serve the timed-out request.
  else if (error.code === 'ERR_HTTP_REQUEST_TIMEOUT') socket.destroy(error);
  else before.once('finish', answer).once('close', answer);
};

const SERVER = {
  frameworkErrors,
  clientErrorHandler,
  // Node answers an HTTP/1.1 request without Host with its own 400; the guard answers it with 421 session.host.
  http: { requireHostHeader: false },
  // Fastify's 0 also turns off Node's own limit, and no proxy sits in front.
  requestTimeout: 30_000,
  forceCloseConnections: true,
} as const;

/** The local server: session security on every request, Refusal bodies for every error, the API and the UI's files. */
export const buildServer = async ({
  session,
  log,
  machine,
  ui,
  metrics,
  readOnly = false,
}: ServerOptions): Promise<FastifyInstance> => {
  const app = Fastify(SERVER);
  app.server.on('request', (req, res) => track(req.socket, res));
  // Zod schemas validate requests and responses and make the OpenAPI document; swagger collects the routes added after it.
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  await app.register(swagger, {
    openapi: { openapi: '3.1.0', info: { title: 'cedarloom-app', version: '0.0.0' } },
    transform: jsonSchemaTransform,
    transformObject: jsonSchemaTransformObject,
  });
  // JSON only: a text/plain body is one a cross-site form can send without a preflight.
  app.removeContentTypeParser('text/plain');
  // Loopback HTTP: no HSTS, the whole CSP spelled out (helmet's defaults allow https: and upgrade); Mantine needs inline styles.
  await app.register(helmet, {
    hsts: false,
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        // The page fetches an artifact's image, as an img element sends no session key, and shows it from memory.
        imgSrc: ["'self'", 'blob:'],
        objectSrc: ["'none'"],
        baseUri: ["'none'"],
        formAction: ["'none'"],
        frameAncestors: ["'none'"],
      },
    },
  });
  app.addHook('onRequest', guard(session, readOnly));
  timeRoutes(app, metrics);
  // Every reply but a UI asset, which sets its own, is never cached.
  app.addHook('onSend', async (_req, reply) => {
    if (!reply.hasHeader('cache-control')) reply.header('cache-control', 'no-store');
  });
  errors(app, log);
  sessionRoutes(app, session, readOnly);
  // One watch list in memory, which the watcher routes show.
  const repos = lastAnswer(() => watchedRepos(machine.exec), machine, machine.stored.of('repos', WatchedClones));
  const stale = watcherRoutes(app, machine, repos, (error) => log(printed(error)));
  eventRoutes(app, machine, (error) => log(printed(error)));
  liveLogRoutes(app, machine, (error) => log(printed(error)));
  artifactRoutes(app, machine);
  historyRoutes(app, machine, stale);
  metricsRoutes(app, metrics);
  uiRoutes(app, ui);
  return app;
};
