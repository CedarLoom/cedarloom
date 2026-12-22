// Synchronous HTTP transport over Run (packages/contracts/src/tracker.mts) for HTTP-based issue providers.
// Secrets stay in stdin (input), never in argv; redirect: 'error' keeps credentials from crossing hosts.
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { watcherEnv } from '@cedarloom/shared/child';
import { keep } from '@cedarloom/config/policy';
import type { Run } from '@cedarloom/contracts/tracker';

export type HttpResponse = { status: number; headers: Record<string, string>; body: string };
type Payload = { headers?: Record<string, string>; body?: string };

const SELF = fileURLToPath(import.meta.url);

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

// The default Run that executes one HTTP request in a Node.js child using built-in fetch.
export const httpRunner = (): Run => (args, input) => {
  const [method = 'GET', url = ''] = args;
  assertSafeUrl(url);
  const payload = input ? (JSON.parse(input) as Payload) : {};
  return execFileSync(process.execPath, [SELF], {
    input: JSON.stringify({ method, url, headers: payload.headers ?? {}, ...(payload.body === undefined ? {} : { body: payload.body }) }),
    encoding: 'utf8',
    env: watcherEnv(),
    stdio: ['pipe', 'pipe', 'pipe'],
    maxBuffer: 64 << 20,
    timeout: 120_000,
    killSignal: 'SIGKILL',
    windowsHide: true,
  });
};

// Normalizes response header keys to lower case.
const lowerHeaders = (headers: Record<string, string> | undefined): Record<string, string> =>
  Object.fromEntries(Object.entries(headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));

// Runs one HTTP request through run and throws on non-2xx unless ok lists the status.
function request(
  run: Run,
  method: string,
  url: string,
  opts: { headers?: Record<string, string>; body?: string; ok?: number[] } = {},
): HttpResponse {
  const payload: Payload = {};
  if (opts.headers && Object.keys(opts.headers).length) payload.headers = opts.headers;
  if (opts.body !== undefined) payload.body = opts.body;
  const raw = run([method, url], Object.keys(payload).length ? JSON.stringify(payload) : undefined);
  const parsed = JSON.parse(raw) as HttpResponse;
  const res: HttpResponse = { status: parsed.status, headers: lowerHeaders(parsed.headers), body: parsed.body ?? '' };
  if (res.status >= 200 && res.status < 300) return res;
  if (opts.ok?.includes(res.status)) return res;
  throw httpError(res.status, res.body.slice(0, 500), res.headers);
}

// Runs one non-JSON HTTP request and returns its raw text body (for raw files, logs, etc.), sending Accept: text/plain by default.
export function text(
  run: Run,
  method: string,
  url: string,
  opts: { headers?: Record<string, string>; body?: string; ok?: number[] } = {},
): { status: number; headers: Record<string, string>; body: string } {
  const hasAccept = Object.keys(opts.headers ?? {}).some((k) => k.toLowerCase() === 'accept');
  const headers: Record<string, string> = hasAccept ? { ...opts.headers } : { Accept: 'text/plain', ...opts.headers };
  return request(run, method, url, { ...opts, headers });
}

// Runs one JSON HTTP request and parses the JSON body (undefined on 204 or empty body).
export function json<T>(
  run: Run,
  method: string,
  url: string,
  opts: { headers?: Record<string, string>; body?: unknown; ok?: number[] } = {},
): { status: number; headers: Record<string, string>; data: T } {
  const headers: Record<string, string> = { Accept: 'application/json', ...opts.headers };
  let body: string | undefined;
  if (opts.body !== undefined) {
    if (!Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) headers['Content-Type'] = 'application/json';
    body = JSON.stringify(opts.body);
  }
  const res = request(run, method, url, { headers, ...(body === undefined ? {} : { body }), ...(opts.ok === undefined ? {} : { ok: opts.ok }) });
  const data = res.status === 204 || !res.body.trim() ? (undefined as T) : (JSON.parse(res.body) as T);
  return { status: res.status, headers: res.headers, data };
}

// Conditional GET with ETag caching: sends If-None-Match when cached and reuses the cached body on 304.
// Only responses accepted by cacheable are retained, so multi-page lists are never truncated by a stale page-1 304.
export function conditionalGet(
  run: Run,
  url: string,
  headers: Record<string, string>,
  cache: Map<string, { etag: string; body: string }>,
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

// Child process entry point: reads one JSON request on stdin, fetches it, prints one JSON response on stdout.
if (process.argv[1] && resolve(process.argv[1]) === SELF) {
  void (async () => {
    const chunks: Buffer[] = [];
    for await (const chunk of process.stdin) chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : (chunk as Buffer));
    const req = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { method: string; url: string; headers?: Record<string, string>; body?: string };
    assertSafeUrl(req.url);
    const init: RequestInit = {
      method: req.method,
      headers: req.headers ?? {},
      redirect: 'error',
      signal: AbortSignal.timeout(120_000),
      ...(req.body === undefined ? {} : { body: req.body }),
    };
    const response = await fetch(req.url, init);
    const body = await response.text();
    const headers: Record<string, string> = {};
    response.headers.forEach((value, key) => { headers[key.toLowerCase()] = value; });
    process.stdout.write(JSON.stringify({ status: response.status, headers, body }));
  })().catch((err: unknown) => {
    process.stderr.write(`${String((err as Error)?.message ?? err)}\n`);
    process.exitCode = 1;
  });
}
