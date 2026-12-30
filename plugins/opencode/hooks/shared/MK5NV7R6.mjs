import {
  OWNER_KINDS,
  OWNER_KIND_NAMES
} from "./3WGFYQCQ.mjs";
import {
  ISSUE_PROVIDERS,
  REPOSITORY_PROVIDERS,
  withLock
} from "./7OQGCBIB.mjs";
import {
  stateFolder
} from "./ZYOAPLXK.mjs";
import {
  writeFileAtomic
} from "./GWAHV7Q7.mjs";

// node_modules/@cedarloom/providers/src/tracker/pauses.mjs
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
var AFTER_LIMIT = "after a rate limit";
var LONGEST = 24 * 60 * 6e4;
var fileOf = () => join(stateFolder(), "watcher", "host-pauses.json");
var valid = (p) => typeof p?.until === "number" && p.until <= Date.now() + LONGEST && (p.wait === void 0 || typeof p.wait === "number");
function shared() {
  try {
    const kept = JSON.parse(readFileSync(fileOf(), "utf8"));
    return Object.fromEntries(Object.entries(kept ?? {}).filter((entry) => valid(entry[1])));
  } catch {
    return {};
  }
}
function edit(change) {
  const file = fileOf();
  mkdirSync(dirname(file), { recursive: true });
  withLock(`${file}.lock`, () => {
    const all = shared();
    change(all);
    writeFileAtomic(file, `${JSON.stringify(all, null, 2)}
`);
  }, 1e3);
}
var own = /* @__PURE__ */ new Map();
var hostPauses = {
  get: (host) => {
    const mine = own.get(host), theirs = shared()[host];
    return mine && theirs ? mine.until > theirs.until ? mine : theirs : mine ?? theirs;
  },
  set: (host, { until, ...how }) => {
    const pause = { ...how, until: Math.min(until, Date.now() + LONGEST) };
    if (pause.why !== void 0) {
      own.set(host, pause);
      return;
    }
    try {
      edit((all) => {
        if (!((all[host]?.until ?? 0) > pause.until)) all[host] = pause;
      });
    } catch {
      own.set(host, pause);
    }
  },
  delete: (host) => {
    own.delete(host);
    if (shared()[host]) try {
      edit((all) => {
        if ((all[host]?.until ?? 0) <= Date.now()) delete all[host];
      });
    } catch {
    }
  }
};

// node_modules/@cedarloom/providers/src/tracker/rights.mjs
var lackedRights = /* @__PURE__ */ new Map();
var refusedTokens = /* @__PURE__ */ new Set();
var rightsText = (token, rights) => `the token in ${token} lacks the right ${[...rights].join(", ")}: make one with every right https://github.com/CedarLoom/cedarloom/blob/main/docs/providers/index.md#gitea-and-forgejo names, put it in the place of the old one, then run cedarloom restart`;

// node_modules/@cedarloom/providers/src/tracker/http.mjs
import { randomUUID } from "node:crypto";
import { readFileSync as readFileSync2 } from "node:fs";
import { basename, dirname as dirname2, relative, sep } from "node:path";
import { MessageChannel, receiveMessageOnPort, Worker } from "node:worker_threads";

// node_modules/@cedarloom/config/src/policy.mjs
var OWNER_ONLY = OWNER_KIND_NAMES.flatMap((kind) => OWNER_KINDS[kind].paths);
var OWNER_ONLY_NAMES = OWNER_KIND_NAMES.flatMap((kind) => OWNER_KINDS[kind].names);
var RATE_LIMIT = /API rate limit (already )?exceeded|secondary rate limit|was submitted too quickly|HTTP 429/i;
var PROVIDER_ENV = Object.fromEntries([...Object.entries(REPOSITORY_PROVIDERS), ...Object.entries(ISSUE_PROVIDERS)].map(([name, p]) => [name, p.env]));
var keep = (map, key, value) => {
  map.delete(key);
  map.set(key, value);
  for (const old of map.keys()) {
    if (map.size <= 500) break;
    map.delete(old);
  }
  return value;
};

// node_modules/@cedarloom/providers/src/tracker/http-worker.mjs
function serve() {
  const { port, done } = process.getBuiltinModule("node:worker_threads").workerData;
  const MAX_LENGTH = 64 << 20;
  const answer = async ({ method, url, headers, body, max, ms = 12e4 }) => {
    let request2;
    try {
      request2 = new Request(url, { method, headers, redirect: "manual", signal: AbortSignal.timeout(ms), ...body === void 0 ? {} : { body } });
    } catch {
      return { error: "the request is not valid: check the host and the token for a character HTTP does not allow" };
    }
    try {
      const res = await fetch(request2);
      if (max !== void 0) {
        const chunks = [];
        let size = 0;
        for await (const chunk of res.body ?? []) {
          size += chunk.length;
          if (size > max) return { error: `it holds more than ${max >> 20} MB` };
          chunks.push(chunk);
        }
        return { response: JSON.stringify({ status: res.status, headers: Object.fromEntries(res.headers), body: Buffer.concat(chunks).toString("base64") }) };
      }
      const decoder = new TextDecoder();
      let read = "";
      for await (const chunk of res.body ?? []) {
        read += decoder.decode(chunk, { stream: true });
        if (read.length > MAX_LENGTH) return { error: `the response of ${new URL(url).host} is over ${MAX_LENGTH} characters` };
      }
      return { response: JSON.stringify({ status: res.status, headers: Object.fromEntries(res.headers), body: read + decoder.decode() }) };
    } catch (e) {
      return { error: String(e?.message ?? e) };
    }
  };
  port.on("message", (request2) => void answer(request2).then((result) => {
    port.postMessage(result);
    Atomics.store(done, 0, 1);
    Atomics.notify(done, 0);
  }));
}

// node_modules/@cedarloom/providers/src/tracker/http.mjs
function httpError(status, message, headers = {}) {
  const detail = message.trim() || `HTTP ${status}`;
  return Object.assign(new Error(`HTTP ${status}: ${detail}`), { status, stderr: `HTTP ${status}: ${detail}`, headers });
}
var LOOPBACK_HOSTS = /* @__PURE__ */ new Set(["localhost", "127.0.0.1", "[::1]"]);
function assertSafeUrl(url) {
  const parsed = new URL(url);
  if (parsed.protocol === "https:") return;
  if (parsed.protocol === "http:" && LOOPBACK_HOSTS.has(parsed.hostname)) return;
  throw new Error(`Refusing to send requests over ${parsed.protocol} to ${parsed.host}; use https://`);
}
var thread;
var started = () => {
  const { port1: port, port2 } = new MessageChannel();
  const done = new Int32Array(new SharedArrayBuffer(4));
  const worker = new Worker(`(${serve.toString()})()`, { eval: true, execArgv: [], workerData: { port: port2, done }, transferList: [port2] });
  worker.on("error", () => {
    if (thread?.worker === worker) thread = void 0;
  });
  worker.unref();
  port.unref();
  return { worker, port, done };
};
var GIVE_UP = 13e4;
function sent(request2) {
  thread ??= started();
  const { worker, port, done } = thread;
  Atomics.store(done, 0, 0);
  port.postMessage(request2);
  const waited = Atomics.wait(done, 0, 0, GIVE_UP);
  const answer = receiveMessageOnPort(port)?.message;
  if (!answer) {
    thread = void 0;
    void worker.terminate();
    throw new Error(`${request2.method} ${new URL(request2.url).host}: no answer (${waited})`);
  }
  if ("error" in answer) throw new Error(answer.error);
  return answer.response;
}
var defaultRun = (args, input, ms) => {
  const [method = "GET", url = ""] = args;
  assertSafeUrl(url);
  const { headers = {}, base64, body = base64 === void 0 ? void 0 : Buffer.from(base64, "base64") } = input ? JSON.parse(input) : {};
  return sent({ method, url, headers, ...body === void 0 ? {} : { body }, ...ms === void 0 ? {} : { ms } });
};
var httpRunner = () => defaultRun;
var lowerHeaders = (headers) => Object.fromEntries(Object.entries(headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
function request(run, method, url, opts = {}) {
  const payload = {};
  if (opts.headers && Object.keys(opts.headers).length) payload.headers = opts.headers;
  if (Buffer.isBuffer(opts.body)) payload.base64 = opts.body.toString("base64");
  else if (opts.body !== void 0) payload.body = opts.body;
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
  if (Buffer.isBuffer(opts.body)) body = opts.body;
  else if (opts.body !== void 0) {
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
var pauses = new WeakMap([[defaultRun, hostPauses]]);
function retryAfterMs(header, now) {
  const raw = header?.trim() ?? "";
  if (/^\d+$/.test(raw)) return Number(raw) * 1e3;
  const date = Date.parse(raw);
  return Number.isFinite(date) ? Math.max(0, date - now) : 6e4;
}
function httpClient(run, access, { etags = /* @__PURE__ */ new Map(), now = Date.now, answered, around = (call) => call() } = {}) {
  const paused = pauses.get(run) ?? /* @__PURE__ */ new Map();
  pauses.set(run, paused);
  const at = (path) => {
    const { api, headers } = access();
    return { url: /^https?:\/\//i.test(path) ? path : `${api}${path}`, headers };
  };
  const ask = (path, call, method = "GET") => {
    const { url, headers } = at(path), { host } = new URL(url);
    const limited = (why, until, given) => httpError(429, `${host} ${why} (Retry-After: ${Math.ceil((until - now()) / 1e3)}s)`, given);
    const held = paused.get(host);
    if (held && now() < held.until) throw limited(held.why === void 0 ? "rate limit active" : `calls paused ${held.why}`, held.until);
    try {
      const res = around(() => call(url, headers), `${method} ${url}`);
      answered?.(res.headers);
      return res;
    } catch (e) {
      const { status, headers: given = {} } = e;
      if (status !== 429) throw e;
      const until = now() + retryAfterMs(given["retry-after"], now());
      paused.set(host, { until });
      answered?.(given, until);
      throw limited("rate limited", until, given);
    }
  };
  const send = (method, path, opts = {}) => ask(path, (url, headers) => json(run, method, url, { ...opts, headers: { ...headers, ...opts.headers } }), method);
  const read = (path, { cached = false, cacheable } = {}) => {
    if (!cached) return send("GET", path);
    return ask(path, (url, headers) => {
      const res = conditionalGet(run, url, { Accept: "application/json", ...headers }, etags, cacheable && ((r) => cacheable(JSON.parse(r.body), r.headers)));
      return { status: res.status, headers: res.headers, data: JSON.parse(res.body) };
    });
  };
  const pages = (path, limit = Infinity, cached = false) => {
    const { api } = access();
    const start = at(path).url;
    const out = [];
    for (let url = start; url && out.length < limit; ) {
      const here = url;
      const page = read(here, { cached: cached && here === start, cacheable: (_, headers) => nextLink(headers["link"], here, api) === null });
      out.push(...page.data ?? []);
      url = nextLink(page.headers["link"], here, api);
    }
    return out.slice(0, limit);
  };
  return {
    send,
    read,
    pages,
    get: (path, opts) => read(path, opts).data,
    text: (path) => ask(path, (url, headers) => text(run, "GET", url, { headers })).body
  };
}
function nextLink(link, currentUrl, apiUrl) {
  if (!link) return null;
  const expectedOrigin = new URL(apiUrl).origin;
  for (const part of link.split(",")) {
    const m = /^\s*<([^>]+)>/.exec(part);
    const rest = part.slice(m?.[0].length).trimStart();
    if (!m?.[1] || /[\r\n\u2028\u2029]/.test(rest)) continue;
    const params = rest.split(";").map((p) => p.trim()).filter(Boolean);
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

export {
  RATE_LIMIT,
  keep,
  AFTER_LIMIT,
  hostPauses,
  lackedRights,
  refusedTokens,
  rightsText,
  httpError,
  httpRunner,
  httpClient
};
