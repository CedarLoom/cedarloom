import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { keep, watcherEnv } from "../../core/policy.mjs";
const SELF = fileURLToPath(import.meta.url);
function httpError(status, message, headers = {}) {
  const detail = message.trim() || `HTTP ${status}`;
  return Object.assign(new Error(`HTTP ${status}: ${detail}`), { status, stderr: `HTTP ${status}: ${detail}`, headers });
}
function isNotFound(error) {
  const e = error;
  return e.status === 404 || /\bHTTP 404\b/.test(String(e.stderr ?? e.message ?? ""));
}
function firstErrorLine(error) {
  const e = error;
  return String(e.stderr || e.message || error).trim().split("\n")[0] ?? "";
}
const LOOPBACK_HOSTS = /* @__PURE__ */ new Set(["localhost", "127.0.0.1", "[::1]"]);
function assertSafeUrl(url) {
  const parsed = new URL(url);
  if (parsed.protocol === "https:") return;
  if (parsed.protocol === "http:" && LOOPBACK_HOSTS.has(parsed.hostname)) return;
  throw new Error(`Refusing to send requests over ${parsed.protocol} to ${parsed.host}; use https://`);
}
function parseSearch(search) {
  let inTitle = false;
  let inBody = false;
  let authorMe = false;
  let author;
  const terms = [];
  const tokenRe = /"([^"]*)"|(\S+)/g;
  for (const m of search.matchAll(tokenRe)) {
    if (m[1] !== void 0) {
      if (m[1].trim()) terms.push(m[1]);
      continue;
    }
    const tok = m[2] ?? "";
    const lower = tok.toLowerCase();
    if (lower === "in:title") {
      inTitle = true;
      continue;
    }
    if (lower === "in:body") {
      inBody = true;
      continue;
    }
    if (lower === "author:@me") {
      authorMe = true;
      continue;
    }
    if (lower.startsWith("author:") && tok.length > 7) {
      author = tok.slice(7);
      continue;
    }
    if (tok) terms.push(tok);
  }
  return { text: terms.join(" "), inTitle, inBody, authorMe, ...author !== void 0 ? { author } : {} };
}
const httpRunner = () => (args, input) => {
  const [method = "GET", url = ""] = args;
  assertSafeUrl(url);
  const payload = input ? JSON.parse(input) : {};
  return execFileSync(process.execPath, [SELF], {
    input: JSON.stringify({ method, url, headers: payload.headers ?? {}, ...payload.body === void 0 ? {} : { body: payload.body } }),
    encoding: "utf8",
    env: watcherEnv(),
    stdio: ["pipe", "pipe", "pipe"],
    maxBuffer: 64 << 20,
    timeout: 12e4,
    killSignal: "SIGKILL",
    windowsHide: true
  });
};
const lowerHeaders = (headers) => Object.fromEntries(Object.entries(headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
function request(run, method, url, opts = {}) {
  const payload = {};
  if (opts.headers && Object.keys(opts.headers).length) payload.headers = opts.headers;
  if (opts.body !== void 0) payload.body = opts.body;
  const raw = run([method, url], Object.keys(payload).length ? JSON.stringify(payload) : void 0);
  const parsed = JSON.parse(raw);
  const res = { status: parsed.status, headers: lowerHeaders(parsed.headers), body: parsed.body ?? "" };
  if (res.status >= 200 && res.status < 300) return res;
  if (opts.ok?.includes(res.status)) return res;
  throw httpError(res.status, res.body.slice(0, 500), res.headers);
}
function text(run, method, url, opts = {}) {
  const hasAccept = Object.keys(opts.headers ?? {}).some((k) => k.toLowerCase() === "accept");
  const headers = hasAccept ? { ...opts.headers } : { Accept: "text/plain", ...opts.headers };
  return request(run, method, url, { ...opts, headers });
}
function json(run, method, url, opts = {}) {
  const headers = { Accept: "application/json", ...opts.headers };
  let body;
  if (opts.body !== void 0) {
    if (!Object.keys(headers).some((k) => k.toLowerCase() === "content-type")) headers["Content-Type"] = "application/json";
    body = JSON.stringify(opts.body);
  }
  const res = request(run, method, url, { headers, ...body === void 0 ? {} : { body }, ...opts.ok === void 0 ? {} : { ok: opts.ok } });
  const data = res.status === 204 || !res.body.trim() ? void 0 : JSON.parse(res.body);
  return { status: res.status, headers: res.headers, data };
}
function conditionalGet(run, url, headers, cache, cacheable = () => true) {
  const known = cache.get(url);
  const reqHeaders = known ? { ...headers, "If-None-Match": known.etag } : headers;
  const res = request(run, "GET", url, { headers: reqHeaders, ok: known ? [304] : [] });
  if (res.status === 304 && known) {
    keep(cache, url, known);
    return { status: 200, headers: res.headers, body: known.body };
  }
  const etag = res.headers["etag"];
  if (etag && cacheable(res)) keep(cache, url, { etag, body: res.body });
  else cache.delete(url);
  return res;
}
function nextLink(link, currentUrl, apiUrl) {
  if (!link) return null;
  const expectedOrigin = new URL(apiUrl).origin;
  for (const part of link.split(",")) {
    const m = /^\s*<([^>]+)>\s*(.*)$/.exec(part);
    if (!m?.[1]) continue;
    const params = (m[2] ?? "").split(";").map((p) => p.trim()).filter(Boolean);
    const isNext = params.some((p) => /^rel=(?:"([^"]*)"|([^\s;]+))$/i.test(p) && (() => {
      const rm = /^rel=(?:"([^"]*)"|([^\s;]+))$/i.exec(p);
      const val = (rm?.[1] ?? rm?.[2] ?? "").trim();
      return val.split(/\s+/).some((tok) => tok.toLowerCase() === "next");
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
if (process.argv[1] && resolve(process.argv[1]) === SELF) {
  void (async () => {
    const chunks = [];
    for await (const chunk of process.stdin) chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
    const req = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    assertSafeUrl(req.url);
    const init = {
      method: req.method,
      headers: req.headers ?? {},
      redirect: "error",
      signal: AbortSignal.timeout(12e4),
      ...req.body === void 0 ? {} : { body: req.body }
    };
    const response = await fetch(req.url, init);
    const body = await response.text();
    const headers = {};
    response.headers.forEach((value, key) => {
      headers[key.toLowerCase()] = value;
    });
    process.stdout.write(JSON.stringify({ status: response.status, headers, body }));
  })().catch((err) => {
    process.stderr.write(`${String(err?.message ?? err)}
`);
    process.exitCode = 1;
  });
}
export {
  assertSafeUrl,
  conditionalGet,
  firstErrorLine,
  httpError,
  httpRunner,
  isNotFound,
  json,
  nextLink,
  parseSearch,
  text
};
