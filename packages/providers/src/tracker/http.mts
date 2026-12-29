// The HTTP client of the forges without a CLI (Gitea and Forgejo, Azure DevOps, Jira, Linear), synchronous over Run
// (packages/contracts/src/tracker.mts). Secrets stay in input, never in args; a redirect is not followed, so credentials
// never cross hosts: it throws as any answer but a 2xx does. fileAt alone follows one, without the login.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename, dirname, relative, sep } from 'node:path';
import { MessageChannel, type MessagePort, receiveMessageOnPort, Worker } from 'node:worker_threads';
import { keep } from '@cedarloom/config/policy';
import type { Run } from '@cedarloom/contracts/tracker';
import { hostPauses, type Pause, type Pauses } from './pauses.mts';
import { type Answer, type HttpRequest, serve, type WorkerData } from './http-worker.mts';

type HttpResponse = { status: number; headers: Record<string, string>; body: string };
// base64: the bytes of a body that is no text.
type Payload = { headers?: Record<string, string>; body?: string; base64?: string };

// An error carrying an HTTP status, response headers, and a stderr line matching gh's "HTTP <code>" shape.
export function httpError(status: number, message: string, headers: Record<string, string> = {}): Error & { status: number; stderr: string; headers: Record<string, string> } {
  const detail = message.trim() || `HTTP ${status}`;
  return Object.assign(new Error(`HTTP ${status}: ${detail}`), { status, stderr: `HTTP ${status}: ${detail}`, headers });
}

export function isNotFound(error: unknown): boolean {
  const e = error as { status?: unknown; stderr?: unknown; message?: unknown };
  return e.status === 404 || /\bHTTP 404\b/.test(String(e.stderr ?? e.message ?? ''));
}

export function firstErrorLine(error: unknown): string {
  const e = error as { stderr?: unknown; message?: unknown };
  return String(e.stderr || e.message || error).trim().split('\n')[0] ?? '';
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

// Refuses non-HTTPS URLs except loopback HTTP (for local test servers), so credentials never cross cleartext networks.
export function assertSafeUrl(url: string): void {
  const parsed = new URL(url);
  if (parsed.protocol === 'https:') return;
  if (parsed.protocol === 'http:' && LOOPBACK_HOSTS.has(parsed.hostname)) return;
  throw new Error(`Refusing to send requests over ${parsed.protocol} to ${parsed.host}; use https://`);
}

export type ParsedSearch = { text: string; inTitle: boolean; inBody: boolean; authorMe: boolean; author?: string };

// Parses GitHub search qualifiers used by CedarLoom (`in:title`, `in:body`, `author:@me`, `author:<login>`, quoted phrases).
export function parseSearch(search: string): ParsedSearch {
  let inTitle = false;
  let inBody = false;
  let authorMe = false;
  let author: string | undefined;
  const terms: string[] = [];
  const tokenRe = /"([^"]*)"|(\S+)/g;
  for (const m of search.matchAll(tokenRe)) {
    if (m[1] !== undefined) {
      if (m[1].trim()) terms.push(m[1]);
      continue;
    }
    const tok = m[2] ?? '';
    const lower = tok.toLowerCase();
    if (lower === 'in:title') { inTitle = true; continue; }
    if (lower === 'in:body') { inBody = true; continue; }
    if (lower === 'author:@me') { authorMe = true; continue; }
    if (lower.startsWith('author:') && tok.length > 7) { author = tok.slice(7); continue; }
    if (tok) terms.push(tok);
  }
  return { text: terms.join(' '), inTitle, inBody, authorMe, ...(author !== undefined ? { author } : {}) };
}

// The thread that sends this process's requests (serve, http-worker.mts), started at the first one: a request then costs no process start
// and keeps its connection. It never holds the process open, and one that dies makes room for a new one. It runs serve's source, not its
// file, which a plugin update may have removed since this process started.
let thread: { worker: Worker; port: MessagePort; done: Int32Array } | undefined;
const started = () => {
  const { port1: port, port2 } = new MessageChannel();
  const done = new Int32Array(new SharedArrayBuffer(4));
  const worker = new Worker(`(${serve.toString()})()`, { eval: true, execArgv: [], workerData: { port: port2, done } satisfies WorkerData, transferList: [port2] });
  worker.on('error', () => { if (thread?.worker === worker) thread = undefined; });
  worker.unref();
  port.unref();
  return { worker, port, done };
};
// Past the thread's own time limit of a request: a thread that does not answer by then is given up.
const GIVE_UP = 130_000;
function sent(request: HttpRequest): string {
  thread ??= started();
  const { worker, port, done } = thread;
  Atomics.store(done, 0, 0);
  port.postMessage(request);
  const waited = Atomics.wait(done, 0, 0, GIVE_UP);
  const answer = receiveMessageOnPort(port)?.message as Answer | undefined;
  if (!answer) {
    thread = undefined;
    void worker.terminate();
    throw new Error(`${request.method} ${new URL(request.url).host}: no answer (${waited})`);
  }
  if ('error' in answer) throw new Error(answer.error);
  return answer.response;
}

// The default Run: one HTTP request, args its method and URL, input its Payload. One for the process, so its clients share their pauses.
const defaultRun: Run = (args, input, ms) => {
  const [method = 'GET', url = ''] = args;
  assertSafeUrl(url);
  const { headers = {}, base64, body = base64 === undefined ? undefined : Buffer.from(base64, 'base64') } = input ? (JSON.parse(input) as Payload) : {};
  return sent({ method, url, headers, ...(body === undefined ? {} : { body }), ...(ms === undefined ? {} : { ms }) });
};
export const httpRunner = (): Run => defaultRun;

// The file at url, of at most max bytes, read by the time until (epoch ms). A redirect, as to a forge's file storage, is followed without
// headers, so the login reaches url's host alone, and only over https or on the same origin.
export function fileAt({ url, headers }: { url: string; headers: Record<string, string> }, max: number, until: number): Buffer {
  let at = url, login = headers;
  for (let hop = 0; hop < 4; hop++) {
    assertSafeUrl(at);
    const left = until - Date.now();
    if (left <= 0) throw new Error('no time was left for it');
    const res = JSON.parse(sent({ method: 'GET', url: at, headers: login, max, ms: left })) as HttpResponse;
    const to = res.status >= 300 && res.status < 400 ? res.headers['location'] : undefined;
    if (to === undefined) {
      if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
      return Buffer.from(res.body, 'base64');
    }
    const next = new URL(to, at);
    if (next.protocol !== 'https:' && next.origin !== new URL(at).origin) throw new Error('its host redirects to an address without https');
    at = next.href;
    login = {};
  }
  throw new Error('its host redirects too often');
}

// The path below base, the configured forge, of a link in a ticket's text, which may leave the host out; undefined for a link elsewhere.
export const pathBelow = (base: string, link: string): string | undefined =>
  link.toLowerCase().startsWith(`${base.toLowerCase()}/`) ? link.slice(base.length) : /^\/(?![/\\])/.test(link) ? link : undefined;

// Normalizes response header keys to lower case.
const lowerHeaders = (headers: Record<string, string> | undefined): Record<string, string> =>
  Object.fromEntries(Object.entries(headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));

// Runs one HTTP request through run and throws on non-2xx unless ok lists the status.
function request(
  run: Run,
  method: string,
  url: string,
  opts: { headers?: Record<string, string>; body?: string | Buffer; ok?: number[] } = {},
): HttpResponse {
  const payload: Payload = {};
  if (opts.headers && Object.keys(opts.headers).length) payload.headers = opts.headers;
  if (Buffer.isBuffer(opts.body)) payload.base64 = opts.body.toString('base64');
  else if (opts.body !== undefined) payload.body = opts.body;
  const raw = run([method, url], Object.keys(payload).length ? JSON.stringify(payload) : undefined);
  const parsed = JSON.parse(raw) as HttpResponse;
  const res: HttpResponse = { status: parsed.status, headers: lowerHeaders(parsed.headers), body: parsed.body ?? '' };
  if (res.status >= 200 && res.status < 300) return res;
  if (opts.ok?.includes(res.status)) return res;
  throw httpError(res.status, res.body.slice(0, 500), res.headers);
}

// Runs one non-JSON HTTP request and returns its raw text body (for raw files, logs, etc.), sending Accept: text/plain by default.
function text(
  run: Run,
  method: string,
  url: string,
  opts: { headers?: Record<string, string>; body?: string; ok?: number[] } = {},
): { status: number; headers: Record<string, string>; body: string } {
  const hasAccept = Object.keys(opts.headers ?? {}).some((k) => k.toLowerCase() === 'accept');
  const headers: Record<string, string> = hasAccept ? { ...opts.headers } : { Accept: 'text/plain', ...opts.headers };
  return request(run, method, url, { ...opts, headers });
}

// Runs one JSON HTTP request and parses the JSON body (undefined on 204 or empty body). A Buffer goes out as it is, under the caller's Content-Type.
function json<T>(
  run: Run,
  method: string,
  url: string,
  opts: { headers?: Record<string, string>; body?: unknown; ok?: number[] } = {},
): { status: number; headers: Record<string, string>; data: T } {
  const headers: Record<string, string> = { Accept: 'application/json', ...opts.headers };
  let body: string | Buffer | undefined;
  if (Buffer.isBuffer(opts.body)) body = opts.body;
  else if (opts.body !== undefined) {
    if (!Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) headers['Content-Type'] = 'application/json';
    body = JSON.stringify(opts.body);
  }
  const res = request(run, method, url, { headers, ...(body === undefined ? {} : { body }), ...(opts.ok === undefined ? {} : { ok: opts.ok }) });
  const data = res.status === 204 || !res.body.trim() ? (undefined as T) : (JSON.parse(res.body) as T);
  return { status: res.status, headers: res.headers, data };
}

// The last body and ETag of each URL.
export type EtagCache = Map<string, { etag: string; body: string }>;
// Conditional GET with ETag caching: sends If-None-Match when cached and reuses the cached body on 304.
// Only responses accepted by cacheable are retained, so multi-page lists are never truncated by a stale page-1 304.
function conditionalGet(
  run: Run,
  url: string,
  headers: Record<string, string>,
  cache: EtagCache,
  cacheable: (res: HttpResponse) => boolean = () => true,
): HttpResponse {
  const known = cache.get(url);
  const reqHeaders = known ? { ...headers, 'If-None-Match': known.etag } : headers;
  const res = request(run, 'GET', url, { headers: reqHeaders, ok: known ? [304] : [] });
  if (res.status === 304 && known) {
    keep(cache, url, known);
    return { status: 200, headers: res.headers, body: known.body };
  }
  const etag = res.headers['etag'];
  if (etag && cacheable(res)) keep(cache, url, { etag, body: res.body });
  else cache.delete(url);
  return res;
}

// The pauses after a 429, by the runner that asks: the default one shares them with the other processes.
const pauses = new WeakMap<Run, Pauses>([[defaultRun, hostPauses]]);

// The wait a Retry-After header names, in seconds or as an HTTP date; a minute without one that can be read.
function retryAfterMs(header: string | undefined, now: number): number {
  const raw = header?.trim() ?? '';
  if (/^\d+$/.test(raw)) return Number(raw) * 1000;
  const date = Date.parse(raw);
  return Number.isFinite(date) ? Math.max(0, date - now) : 60_000;
}

// Where a forge's API is and the headers of its login, both read from the environment at each request.
export type Access = { api: string; headers: Record<string, string> };
type Send = { headers?: Record<string, string>; body?: unknown; ok?: number[] };
type Read<T> = { cached?: boolean; cacheable?: ((data: T, headers: Record<string, string>) => boolean) | undefined };
type Reply<T> = { status: number; headers: Record<string, string>; data: T };

// A forge's client over run. A path is below access's api, or a whole URL. cached reads go through etags, which keep the responses
// cacheable takes. After a 429 no request goes to its host before the time Retry-After names: each throws a 429 of its own instead.
// answered gets the headers of each answer and, after a 429, when its host takes requests again. around runs each request, named by its
// method and URL, for a forge with an error text of its own.
export function httpClient(run: Run, access: () => Access, { etags = new Map(), now = Date.now, answered, around = (call) => call() }: { etags?: EtagCache; now?: () => number; answered?: (headers: Record<string, string>, pausedUntil?: number) => void; around?: <R>(call: () => R, request: string) => R } = {}) {
  const paused = pauses.get(run) ?? new Map<string, Pause>();
  pauses.set(run, paused);
  const at = (path: string) => {
    const { api, headers } = access();
    return { url: /^https?:\/\//i.test(path) ? path : `${api}${path}`, headers };
  };
  const ask = <R extends { headers: Record<string, string> }>(path: string, call: (url: string, headers: Record<string, string>) => R, method = 'GET'): R => {
    const { url, headers } = at(path), { host } = new URL(url);
    const limited = (why: string, until: number, given?: Record<string, string>) => httpError(429, `${host} ${why} (Retry-After: ${Math.ceil((until - now()) / 1000)}s)`, given);
    const held = paused.get(host);
    if (held && now() < held.until) throw limited(held.why === undefined ? 'rate limit active' : `calls paused ${held.why}`, held.until);
    try {
      const res = around(() => call(url, headers), `${method} ${url}`);
      answered?.(res.headers);
      return res;
    } catch (e) {
      const { status, headers: given = {} } = e as { status?: unknown; headers?: Record<string, string> };
      if (status !== 429) throw e;
      const until = now() + retryAfterMs(given['retry-after'], now());
      paused.set(host, { until });
      answered?.(given, until);
      throw limited('rate limited', until, given);
    }
  };
  const send = <T,>(method: string, path: string, opts: Send = {}): Reply<T> =>
    ask(path, (url, headers) => json<T>(run, method, url, { ...opts, headers: { ...headers, ...opts.headers } }), method);
  const read = <T,>(path: string, { cached = false, cacheable }: Read<T> = {}): Reply<T> => {
    if (!cached) return send<T>('GET', path);
    return ask(path, (url, headers) => {
      const res = conditionalGet(run, url, { Accept: 'application/json', ...headers }, etags, cacheable && ((r) => cacheable(JSON.parse(r.body) as T, r.headers)));
      return { status: res.status, headers: res.headers, data: JSON.parse(res.body) as T };
    });
  };
  // Every entry of a list, by its Link headers, at most limit. cached keeps a first page alone, and only where it is the whole list.
  const pages = <T,>(path: string, limit = Infinity, cached = false): T[] => {
    const { api } = access();
    const start = at(path).url;
    const out: T[] = [];
    for (let url: string | null = start; url && out.length < limit;) {
      const here: string = url;
      const page = read<T[] | null>(here, { cached: cached && here === start, cacheable: (_, headers) => nextLink(headers['link'], here, api) === null });
      // Gitea and Forgejo answer null for an empty timeline.
      out.push(...page.data ?? []);
      url = nextLink(page.headers['link'], here, api);
    }
    return out.slice(0, limit);
  };
  return {
    send,
    read,
    pages,
    get: <T,>(path: string, opts?: Read<T>): T => read<T>(path, opts).data,
    text: (path: string): string => ask(path, (url, headers) => text(run, 'GET', url, { headers })).body,
  };
}

// The multipart form that carries file as its field name, for send's opts.
export function fileForm(name: string, file: string): { headers: Record<string, string>; body: Buffer } {
  const boundary = `cedarloom-${randomUUID()}`;
  const head = `--${boundary}\r\nContent-Disposition: form-data; name="${name}"; filename="${encodeURIComponent(basename(file))}"\r\nContent-Type: application/octet-stream\r\n\r\n`;
  return { headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` }, body: Buffer.concat([Buffer.from(head), readFileSync(file), Buffer.from(`\r\n--${boundary}--\r\n`)]) };
}

// The address a forge answered for an upload, where it lies below base, the configured forge, and can stand in a Markdown link. The error
// does not quote it.
export function uploadBelow(base: string, address: unknown): string {
  const url = typeof address === 'string' && URL.canParse(address) ? new URL(address).href : '';
  if (!url.toLowerCase().startsWith(`${base.toLowerCase()}/`) || /[\s()<>]/.test(url)) throw new Error(`the address of the upload is not below ${base}`);
  return url;
}

// uploadPullRequestImages (packages/contracts/src/tracker.mts) for a forge that takes one file at a time: upload gives the link of a file,
// save writes the body. The first failure ends the uploads, and the body keeps the links made until then.
export function uploadImages(bodyFile: string, files: string[], upload: (file: string) => string, save: (body: string) => void): void {
  let body = readFileSync(bodyFile, 'utf8');
  try {
    for (const file of files) {
      const path = relative(dirname(bodyFile), file).replaceAll(sep, '/').replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`), link = upload(file);
      body = body.replace(new RegExp(String.raw`(!\[[^[\]\n]*\]\(\s*<?)(?:\./)?${path}(?=\s*[>)])`, 'g'), (_, start: string) => `${start}${link}`);
    }
  } finally { save(body); }
}

// Parses the RFC 8288 Link header for an exact rel="next" parameter, resolves relative URLs against currentUrl,
// and refuses any next URL whose origin differs from apiUrl so credentials never cross hosts or downgrade schemes.
export function nextLink(link: string | undefined, currentUrl: string, apiUrl: string): string | null {
  if (!link) return null;
  const expectedOrigin = new URL(apiUrl).origin;
  for (const part of link.split(',')) {
    const m = /^\s*<([^>]+)>/.exec(part);
    const rest = part.slice(m?.[0].length).trimStart();
    if (!m?.[1] || /[\r\n\u2028\u2029]/.test(rest)) continue;
    const params = rest.split(';').map((p) => p.trim()).filter(Boolean);
    const isNext = params.some((p) => /^rel=(?:"([^"]*)"|([^\s;]+))$/i.test(p) && (() => {
      const rm = /^rel=(?:"([^"]*)"|([^\s;]+))$/i.exec(p);
      const val = (rm?.[1] ?? rm?.[2] ?? '').trim();
      return val.split(/\s+/).some((tok) => tok.toLowerCase() === 'next');
    })());
    if (!isNext) continue;
    const resolved = new URL(m[1], currentUrl);
    if (resolved.origin !== expectedOrigin) {
      throw new Error(`Pagination link origin mismatch: ${resolved.origin} !== ${expectedOrigin}`);
    }
    return resolved.href;
  }
  return null;
}
