// Synchronous HTTP transport over Run (providers/repository/contract.mts) for HTTP-based issue providers.
// Secrets stay in stdin (input), never in argv; redirect: 'error' keeps credentials from crossing hosts.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { keep, watcherEnv } from '../../watcher/policy.mjs';
import type { Run } from '../repository/contract.mts';

export type HttpResponse = { status: number; headers: Record<string, string>; body: string };
type Payload = { headers?: Record<string, string>; body?: string };

const SELF = fileURLToPath(import.meta.url);

// An error carrying an HTTP status and a stderr line matching gh's "HTTP <code>" shape.
export function httpError(status: number, message: string): Error & { status: number; stderr: string } {
  const detail = message.trim() || `HTTP ${status}`;
  return Object.assign(new Error(`HTTP ${status}: ${detail}`), { status, stderr: `HTTP ${status}: ${detail}` });
}

export function isNotFound(error: unknown): boolean {
  const e = error as { status?: unknown; stderr?: unknown; message?: unknown };
  return e.status === 404 || /\bHTTP 404\b/.test(String(e.stderr ?? e.message ?? ''));
}

// The default Run that executes one HTTP request in a Node.js child using built-in fetch.
export const httpRunner = (): Run => (args, input) => {
  const [method = 'GET', url = ''] = args;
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
export function request(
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
  throw httpError(res.status, res.body.slice(0, 500));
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
export function conditionalGet(
  run: Run,
  url: string,
  headers: Record<string, string>,
  cache: Map<string, { etag: string; body: string }>,
): HttpResponse {
  const known = cache.get(url);
  const reqHeaders = known ? { ...headers, 'If-None-Match': known.etag } : headers;
  const res = request(run, 'GET', url, { headers: reqHeaders, ok: known ? [304] : [] });
  if (res.status === 304 && known) {
    keep(cache, url, known);
    return { status: 200, headers: res.headers, body: known.body };
  }
  const etag = res.headers['etag'];
  if (etag) keep(cache, url, { etag, body: res.body });
  else cache.delete(url);
  return res;
}

// Parses the RFC 8288 Link header for rel="next".
export function nextLink(link: string | undefined): string | null {
  if (!link) return null;
  for (const part of link.split(',')) {
    const match = /<([^>]+)>[^;]*;\s*rel="?next"?/i.exec(part);
    if (match?.[1]) return match[1];
  }
  return null;
}

// Child process entry point: reads one JSON request on stdin, fetches it, prints one JSON response on stdout.
if (process.argv[1] && resolve(process.argv[1]) === SELF) {
  const req = JSON.parse(readFileSync(0, 'utf8')) as { method: string; url: string; headers?: Record<string, string>; body?: string };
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
}
