import { timingSafeEqual } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { Code } from '@cedarloom/core';
import type { FastifyError, FastifyReply, FastifyRequest } from 'fastify';

/** The URL token works once and for this long, so a printed link does not stay valid while the server runs. */
export const TOKEN_MS = 10 * 60_000;
const CSRF_HEADER = 'x-cedarloom-csrf';
/** Carries the session key, which the page keeps in the storage of its origin: a browser binds that to the port, a cookie not. */
export const KEY_HEADER = 'x-cedarloom-session';
/** Named per port: browsers send a 127.0.0.1 cookie to every port, so two servers must not take each other's. */
export const cookieName = (port: number): string => `cedarloom_session_${port}`;

/** The port a TCP server is bound to; 0 before it listens. */
export const portOf = (server: { address: () => AddressInfo | string | null }): number => {
  const address = server.address();
  return typeof address === 'object' && address !== null ? address.port : 0;
};

// Byte lengths: timingSafeEqual throws on buffers of different lengths, and one character can be several bytes.
const same = (given: unknown, expected: string): boolean => {
  if (typeof given !== 'string') return false;
  const [a, b] = [Buffer.from(given), Buffer.from(expected)];
  return a.length === b.length && timingSafeEqual(a, b);
};

/** Every value of the named cookie in a raw Cookie header, in the order the browser sent them. */
export const cookieValues = (header: string | undefined, name: string): string[] =>
  (header ?? '')
    .split(';')
    .map((part) => part.trim())
    .filter((part) => part.startsWith(`${name}=`))
    .map((part) => part.slice(name.length + 1));

/** Where a session takes the time and a fresh 256-bit base64url value for each token, cookie, CSRF value and key; tests pass their own. */
export interface SessionSource {
  now: () => number;
  nonce: () => string;
}

/** The session cookie value, CSRF value and key a browser holds once it exchanged the URL token; only the exchange gives
 *  the key out. */
interface Grant {
  cookie: string;
  csrf: string;
  key: string;
}

/** What an app that restarts itself hands to the app that follows: the URL token the page exchanges there, and the proof
 *  that app shows before the page sends the token. */
export interface Handover {
  token: string;
  proof: string;
}

/** One browser session: a URL token exchanged once, before it expires, for a session cookie value, a CSRF value and a key. */
export class Session {
  readonly token: string;
  /** The proof of an app that a restart started, which the page checks before it sends the token; null otherwise. */
  readonly proof: string | null;
  readonly #source: SessionSource;
  readonly #expires: number;
  readonly #spent: () => void;
  #pending: string | null;
  #grant: Grant | null = null;

  /** `spent` runs once the token is exchanged. With `handover`, the session takes its token and proof. */
  constructor(source: SessionSource, spent: () => void = () => undefined, handover: Handover | null = null) {
    this.#source = source;
    this.#spent = spent;
    this.token = handover?.token ?? source.nonce();
    this.proof = handover?.proof ?? null;
    this.#pending = this.token;
    this.#expires = source.now() + TOKEN_MS;
  }

  /** The cookie value, CSRF value and key for the URL token, once and before it expires; null otherwise. */
  exchange(token: string): Grant | null {
    if (this.#pending === null || this.#source.now() >= this.#expires || !same(token, this.#pending)) return null;
    this.#pending = null;
    this.#grant = { cookie: this.#source.nonce(), csrf: this.#source.nonce(), key: this.#source.nonce() };
    this.#spent();
    return this.#grant;
  }

  /** The grant when the request sent the session's key, and its cookie and no other value under its name; null otherwise. */
  grantFor(values: readonly string[], key: unknown): Grant | null {
    const grant = this.#grant;
    if (grant === null || values.length === 0 || !same(key, grant.key)) return null;
    return values.every((value) => same(value, grant.cookie)) ? grant : null;
  }
}

type Denial = [status: number, code: Code];

const SAFE_METHODS = new Set(['GET', 'HEAD']);

// The API by its path and by its matched route, since the router decodes percent-escapes the raw path keeps.
const api = (req: FastifyRequest): boolean =>
  req.url.startsWith('/api/') || (req.routeOptions.url?.startsWith('/api/') ?? false);

// The redirect page is a file:// page, so its refresh to the UI arrives as a cross-site top-level navigation.
const navigation = (req: FastifyRequest): boolean =>
  req.headers['sec-fetch-site'] === 'cross-site' &&
  req.headers['sec-fetch-mode'] === 'navigate' &&
  req.headers['sec-fetch-dest'] === 'document' &&
  req.method === 'GET' &&
  !api(req);

// This port's literal 127.0.0.1 Host (421 stops DNS rebinding), its Origin, same-origin: other ports are same-site too.
const foreign = (req: FastifyRequest, self: string): Denial | null => {
  const { host, origin } = req.headers;
  const site = req.headers['sec-fetch-site'];
  if (host !== self) return [421, 'session.host'];
  if (origin !== undefined && origin !== `http://${self}`) return [403, 'session.origin'];
  if (site !== undefined && site !== 'same-origin' && site !== 'none' && !navigation(req))
    return [403, 'session.origin'];
  return null;
};

// Without a session: the exchange, the proof, and outside /api/ only GET and HEAD (the UI's files).
const open = (req: FastifyRequest): boolean =>
  (req.method === 'POST' && req.routeOptions.url === '/api/session') ||
  (req.method === 'GET' && req.routeOptions.url === '/api/session/proof') ||
  (!api(req) && SAFE_METHODS.has(req.method));

const outside = (req: FastifyRequest, session: Session, port: number): Denial | null => {
  if (open(req)) return null;
  const grant = session.grantFor(cookieValues(req.headers.cookie, cookieName(port)), req.headers[KEY_HEADER]);
  if (grant === null) return [401, 'session.cookie'];
  if (SAFE_METHODS.has(req.method) || same(req.headers[CSRF_HEADER], grant.csrf)) return null;
  return [403, 'session.csrf'];
};

// The POST routes that change nothing: what an app that an agent's session started still answers beside GET and HEAD.
const READING = new Set([
  '/api/session',
  '/api/metrics',
  '/api/guard/test',
  '/api/branch-rules',
  '/api/flows/validate',
  '/api/flows/preview',
  '/api/triggers/preview',
  '/api/triggers/:name/test',
  '/api/bench/compare',
  '/api/bench/plan',
]);
/** Whether a request may change something. */
export const writes = (req: FastifyRequest): boolean =>
  !SAFE_METHODS.has(req.method) && !(req.method === 'POST' && READING.has(req.routeOptions.url ?? ''));

/** Checks every request, unknown paths too: the Host and Origin rules, then the session cookie, its key and the CSRF header, then,
 *  with `readOnly`, that it changes nothing. */
export const guard =
  (session: Session, readOnly: boolean) =>
  async (req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply | undefined> => {
    const port = portOf(req.server.server);
    const denial =
      foreign(req, `127.0.0.1:${port}`) ??
      outside(req, session, port) ??
      (readOnly && writes(req) ? ([403, 'session.agent'] satisfies Denial) : null);
    if (denial === null) return undefined;
    // Sent before the body is read: on an open connection Node would go on parsing the refused request's body.
    return reply.code(denial[0]).header('connection', 'close').send({ code: denial[1], params: {} });
  };

/** Router errors (a malformed URL) are answered before any hook runs: the Host and Origin rules first, no details. */
export const frameworkErrors = (_error: FastifyError, req: FastifyRequest, reply: FastifyReply): void => {
  // 400, not the router's 414 for a parameter over maxParamLength: an id that long is an invalid id, not a long URI.
  const [status, code] = foreign(req, `127.0.0.1:${portOf(req.server.server)}`) ?? [400, 'api.bad-request'];
  // These replies skip the hooks, helmet's too, so they get no-store and nosniff here and no CSP (they hold no page).
  void reply
    .code(status)
    .headers({ 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' })
    .send({ code, params: {} });
};
