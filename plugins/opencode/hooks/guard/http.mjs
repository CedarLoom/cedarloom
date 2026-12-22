import { FILLED, filledWrite, methodOverride, PATH_UNREAD, READY, SHELL_UNREAD, withOverride } from "./categories.mjs";
import { azOption, azureApiCategory, azureEndpoint } from "./azure.mjs";
import { apiCategory, githubEndpoint, positionals } from "./github.mjs";
import { giteaApiCategory, giteaEndpoint } from "./gitea.mjs";
import { gitlabApiCategory, gitlabEndpoint } from "./gitlab.mjs";
import { jiraApiCategory, jiraEndpoint } from "./jira.mjs";
import { linearApiCategory, linearEndpoint } from "./linear.mjs";
const APIS = [{ endpoint: githubEndpoint, category: apiCategory, alone: true }, { endpoint: gitlabEndpoint, category: gitlabApiCategory, alone: false }, { endpoint: giteaEndpoint, category: giteaApiCategory, alone: false }, { endpoint: azureEndpoint, category: azureApiCategory, alone: false }, { endpoint: linearEndpoint, category: linearApiCategory, alone: false }, { endpoint: jiraEndpoint, category: jiraApiCategory, alone: false }];
const fieldText = (value) => typeof value === "string" ? value : Array.isArray(value) ? value.map((item) => typeof item?.name === "string" ? item.name : fieldText(item)).join(",") : JSON.stringify(value);
function body(values) {
  const raw = values.map((v) => v.text);
  const unread = { fields: [], input: values.length > 0, query: null, raw };
  const [only] = values;
  if (values.length !== 1 || !only || only.unread || only.text.includes(FILLED)) return unread;
  let parsed;
  try {
    parsed = JSON.parse(only.text);
  } catch {
    return unread;
  }
  if (Array.isArray(parsed)) return { fields: [`labels=${fieldText(parsed)}`], input: false, query: null, raw };
  if (!parsed || typeof parsed !== "object") return unread;
  const members = Object.entries(parsed);
  const query = members.find(([key]) => key === "query")?.[1];
  return { fields: members.map(([key, value]) => `${key}=${fieldText(value)}`), input: false, query: typeof query === "string" ? query : null, raw };
}
function withQuery(url, params) {
  if (!params.length) return url;
  const hash = url.indexOf("#");
  const [base, fragment] = hash < 0 ? [url, ""] : [url.slice(0, hash), url.slice(hash)];
  return `${base}${base.includes("?") ? "&" : "?"}${params.join("&")}${fragment}`;
}
const CURL_SHORT = new Set("AbcCdDeEFHKmoPQrtTuUwxXyYz");
const CURL_LONG = /* @__PURE__ */ new Set(["abstract-unix-socket", "alt-svc", "aws-sigv4", "cacert", "capath", "cert", "cert-type", "ciphers", "config", "connect-timeout", "connect-to", "continue-at", "cookie", "cookie-jar", "create-file-mode", "crlfile", "curves", "data", "data-ascii", "data-binary", "data-raw", "data-urlencode", "delegation", "dns-interface", "dns-ipv4-addr", "dns-ipv6-addr", "dns-servers", "doh-url", "dump-header", "egd-file", "engine", "etag-compare", "etag-save", "expect100-timeout", "form", "form-string", "ftp-account", "ftp-alternative-to-user", "ftp-method", "ftp-port", "ftp-ssl-ccc-mode", "happy-eyeballs-timeout-ms", "haproxy-clientip", "header", "hostpubmd5", "hostpubsha256", "hsts", "interface", "ipfs-gateway", "json", "keepalive-time", "key", "key-type", "krb", "libcurl", "limit-rate", "local-port", "login-options", "mail-auth", "mail-from", "mail-rcpt", "max-filesize", "max-redirs", "max-time", "netrc-file", "noproxy", "oauth2-bearer", "output", "output-dir", "parallel-max", "pass", "pinnedpubkey", "preproxy", "proto", "proto-default", "proto-redir", "proxy", "proxy-cacert", "proxy-capath", "proxy-cert", "proxy-cert-type", "proxy-ciphers", "proxy-crlfile", "proxy-header", "proxy-key", "proxy-key-type", "proxy-pass", "proxy-pinnedpubkey", "proxy-service-name", "proxy-tls13-ciphers", "proxy-tlsauthtype", "proxy-tlspassword", "proxy-tlsuser", "proxy-user", "proxy1.0", "pubkey", "quote", "random-file", "range", "rate", "referer", "request", "request-target", "resolve", "retry", "retry-delay", "retry-max-time", "sasl-authzid", "service-name", "socks4", "socks4a", "socks5", "socks5-gssapi-service", "socks5-hostname", "speed-limit", "speed-time", "stderr", "telnet-option", "tftp-blksize", "time-cond", "tls-max", "tls13-ciphers", "tlsauthtype", "tlspassword", "tlsuser", "trace", "trace-ascii", "trace-config", "unix-socket", "upload-file", "url", "url-query", "user", "user-agent", "variable", "write-out"]);
const CURL_SHORT_LONG = { X: "request", d: "data", F: "form", T: "upload-file", G: "get", I: "head", H: "header", K: "config", ":": "next" };
const CURL_FILE_DATA = /* @__PURE__ */ new Set(["data", "data-ascii", "data-binary", "json"]);
const CURL_RAW_DATA = /* @__PURE__ */ new Set(["data-raw"]);
const CURL_UNREAD_DATA = /* @__PURE__ */ new Set(["data-urlencode", "form", "form-string"]);
const NEW_SET = () => ({ method: "", overrides: [], urls: [], data: [], files: [], query: [], unreadQuery: false, target: "", head: false, get: false });
function curl(args) {
  const out = [];
  let config = false;
  let set = NEW_SET();
  const finish = () => {
    const { method, overrides, urls, data, files, query, unreadQuery, target: target2, head, get } = set;
    const verb = method || (files.length ? "PUT" : head ? "HEAD" : get ? "GET" : data.length ? "POST" : "GET");
    const read = get && !method ? body([]) : files.length ? { ...body(data), input: true } : body(data);
    const sent = unreadQuery ? { ...read, input: true } : read;
    for (const url of urls) {
      const origin = /^(?:[A-Za-z][A-Za-z0-9+.-]*:\/\/)?[^/?#]*/.exec(url)?.[0] ?? "";
      const named = url.endsWith("/") ? files.filter((f) => f !== "-").map((f) => url + (f.split("/").pop() ?? "")) : [];
      for (const each of [url, ...named]) out.push(...withOverride([{ method: verb, url: withQuery(each, query), ...sent }], overrides));
      if (target2) out.push(...withOverride([{ method: verb, url: origin + (target2.startsWith("/") ? target2 : `/${target2}`), ...read }], overrides));
    }
    set = NEW_SET();
  };
  const take = (name, value, expanded = false) => {
    if (name === "request") set.method = value.toUpperCase();
    else if (name === "config") config = true;
    else if (name === "header") set.overrides.push(...value.startsWith("@") ? ["$"] : [methodOverride(value) ?? []].flat());
    else if (name === "url") set.urls.push(value);
    else if (name === "request-target") set.target = value;
    else if (name === "upload-file") set.files.push(value);
    else if (name === "url-query") {
      const at = value.indexOf("=");
      if (expanded || value.includes(FILLED) || /^\+?[^=]*@/.test(value)) set.unreadQuery = true;
      else if (value.startsWith("+")) set.query.push(value.slice(1));
      else set.query.push(at < 0 ? encodeURIComponent(value) : at === 0 ? encodeURIComponent(value.slice(1)) : `${value.slice(0, at)}=${encodeURIComponent(value.slice(at + 1))}`);
    } else if (CURL_FILE_DATA.has(name)) set.data.push({ text: value, unread: expanded || value.startsWith("@") });
    else if (CURL_RAW_DATA.has(name)) set.data.push({ text: value, unread: expanded });
    else if (CURL_UNREAD_DATA.has(name)) set.data.push({ text: value, unread: true });
  };
  const flag = (name) => {
    if (name === "next") finish();
    else if (name === "head") set.head = true;
    else if (name === "get") set.get = true;
  };
  let options = true;
  for (let i = 0; i < args.length; i++) {
    const a = args[i] ?? "";
    if (options && a === "--") options = false;
    else if (options && a.startsWith("--")) {
      const eq = a.indexOf("=");
      const written = (eq < 0 ? a : a.slice(0, eq)).slice(2);
      const expanded = written.startsWith("expand-");
      const name = expanded ? written.slice(7) : written;
      if (CURL_LONG.has(name) || expanded) take(name, eq < 0 ? args[++i] ?? "" : a.slice(eq + 1), expanded);
      else flag(name);
    } else if (options && a.startsWith("-") && a.length > 1) {
      for (let k = 1; k < a.length; k++) {
        const letter = a[k];
        const name = CURL_SHORT_LONG[letter] ?? letter;
        if (CURL_SHORT.has(letter)) {
          take(name, k + 1 < a.length ? a.slice(k + 1) : args[++i] ?? "");
          break;
        }
        flag(name);
      }
    } else set.urls.push(a);
  }
  finish();
  return { requests: out, config };
}
const WGET_SHORT = new Set("oaeiBtOTwQPlARDIXU");
const WGET_LONG = /* @__PURE__ */ new Set(["output-file", "append-output", "execute", "input-file", "base", "config", "bind-address", "bind-dns-address", "dns-servers", "tries", "output-document", "backups", "wait", "waitretry", "timeout", "dns-timeout", "connect-timeout", "read-timeout", "limit-rate", "quota", "directory-prefix", "cut-dirs", "default-page", "http-user", "http-password", "user", "password", "header", "max-redirect", "proxy-user", "proxy-password", "referer", "save-cookies", "load-cookies", "post-data", "post-file", "method", "body-data", "body-file", "user-agent", "secure-protocol", "certificate", "certificate-type", "private-key", "private-key-type", "ca-certificate", "ca-directory", "crl-file", "pinnedpubkey", "random-file", "egd-file", "ciphers", "hsts-file", "ftp-user", "ftp-password", "level", "accept", "reject", "accept-regex", "reject-regex", "regex-type", "domains", "exclude-domains", "follow-tags", "ignore-tags", "include-directories", "exclude-directories", "local-encoding", "remote-encoding", "restrict-file-names", "prefer-family", "report-speed", "progress", "compression", "start-pos", "retry-on-http-error", "warc-file", "warc-header", "warc-max-size", "warc-dedup", "warc-tempdir"]);
const REQUEST_OPTIONS = ["method", "post-data", "post-file", "body-data", "body-file", "execute", "header", "config"];
const wgetName = (name) => WGET_LONG.has(name) ? name : REQUEST_OPTIONS.find((o) => o.startsWith(name)) ?? name;
function wget(args) {
  let method = "";
  const overrides = [];
  let config = false;
  const urls = [];
  const data = [];
  const take = (name, value) => {
    if (name === "method") method = value.toUpperCase();
    else if (name === "config") config = true;
    else if (name === "header") overrides.push(...[methodOverride(value) ?? []].flat());
    else if (name === "post-data" || name === "body-data") data.push({ text: value, unread: false });
    else if (name === "post-file" || name === "body-file") data.push({ text: value, unread: true });
    else if (name === "execute") {
      const at = value.indexOf("=");
      const command = value.slice(0, at < 0 ? value.length : at).trim().toLowerCase().replace(/[_-]/g, "");
      const named = { method: "method", postdata: "post-data", postfile: "post-file", bodydata: "body-data", bodyfile: "body-file", header: "header" }[command];
      if (named && at >= 0) take(named, value.slice(at + 1).trim());
    }
  };
  let options = true;
  for (let i = 0; i < args.length; i++) {
    const a = args[i] ?? "";
    if (options && a === "--") options = false;
    else if (options && a.startsWith("--")) {
      const eq = a.indexOf("=");
      const name = wgetName((eq < 0 ? a : a.slice(0, eq)).slice(2));
      if (eq >= 0) take(name, a.slice(eq + 1));
      else if (WGET_LONG.has(name)) take(name, args[++i] ?? "");
    } else if (options && a.startsWith("-") && a.length > 1) {
      for (let k = 1; k < a.length; k++) {
        if (!WGET_SHORT.has(a[k])) continue;
        const value = k + 1 < a.length ? a.slice(k + 1) : args[++i] ?? "";
        if (a[k] === "e") take("execute", value);
        break;
      }
    } else urls.push(a);
  }
  const verb = method || (data.length ? "POST" : "GET");
  return { requests: withOverride(urls.map((url) => ({ method: verb, url, ...body(data) })), overrides), config };
}
const HTTPIE_SHORT = new Set("aAopPs");
const HTTPIE_LONG = /* @__PURE__ */ new Set(["auth", "auth-type", "output", "print", "history-print", "style", "session", "session-read-only", "verify", "cert", "cert-key", "cert-key-pass", "timeout", "max-redirects", "max-headers", "proxy", "pretty", "format-options", "response-charset", "response-mime", "raw", "boundary", "ssl", "ciphers", "default-scheme"]);
const SEPARATORS = [":=@", "=@", ":=", "==", "=", "@", ":", ";"];
function httpie(args) {
  const words = [];
  const raw = [];
  let ignoreStdin = false;
  let options = true;
  for (let i = 0; i < args.length; i++) {
    const a = args[i] ?? "";
    if (options && a === "--") options = false;
    else if (options && a.startsWith("--")) {
      const eq = a.indexOf("=");
      const name = (eq < 0 ? a : a.slice(0, eq)).slice(2);
      const value = eq >= 0 ? a.slice(eq + 1) : HTTPIE_LONG.has(name) ? args[++i] ?? "" : void 0;
      if (name === "raw" && value !== void 0) raw.push({ text: value, unread: false });
      if (name === "ignore-stdin") ignoreStdin = true;
    } else if (options && a.startsWith("-") && a.length > 1) {
      for (let k = 1; k < a.length; k++) {
        if (a[k] === "I") ignoreStdin = true;
        if (HTTPIE_SHORT.has(a[k])) {
          if (k + 1 === a.length) i++;
          break;
        }
      }
    } else words.push(a);
  }
  const named = words.length > 1 && /^[A-Za-z]+$/.test(words[0] ?? "");
  const [url, ...items] = named ? words.slice(1) : words;
  if (url === void 0) return { requests: [], config: false };
  const fields = [];
  const params = new URLSearchParams();
  const sentItems = [];
  let query = null;
  let data = raw.length > 0;
  let input = false;
  let unreadQuery = false;
  const overrides = [];
  for (const item of items) {
    const at = Math.min(...[":", "=", "@", ";"].map((c) => item.indexOf(c)).filter((n) => n >= 0));
    const separator = SEPARATORS.find((s) => item.startsWith(s, at));
    if (separator === ":") overrides.push(...[methodOverride(item) ?? []].flat());
    if (!Number.isFinite(at) || !separator || [":", ";"].includes(separator)) continue;
    const key = item.slice(0, at);
    const value = item.slice(at + separator.length);
    if (separator === "==") {
      if (value.includes(FILLED)) unreadQuery = true;
      params.append(key, value);
      continue;
    }
    data = true;
    sentItems.push(item);
    if (separator === "=") {
      fields.push(`${key}=${value}`);
      if (key === "query" && !value.includes(FILLED)) query = value;
    } else if (separator === ":=") {
      try {
        const parsed = JSON.parse(value);
        fields.push(`${key}=${fieldText(parsed)}`);
        if (key === "query" && typeof parsed === "string" && !value.includes(FILLED)) query = parsed;
      } catch {
        input = true;
      }
    } else input = true;
  }
  const stdin = !data && !ignoreStdin;
  const method = named ? words[0].toUpperCase() : data || stdin ? "POST" : "GET";
  const sent = raw.length ? body(raw) : { fields, input: input || stdin, query, raw: sentItems };
  const added = params.toString();
  return { requests: withOverride([{ method, url: withQuery(url, added ? [added] : []), ...sent, input: sent.input || unreadQuery }], overrides), config: false };
}
function azRest(args) {
  const last = (long, short = "") => azOption(args, long, short).flat().at(-1);
  const url = last("url", "u") ?? last("uri");
  if (url === void 0) return [];
  const text = last("body", "b");
  const headers = azOption(args, "headers").flat().flatMap((h) => {
    if (h.startsWith("@")) return ["X-HTTP-Method-Override: $"];
    try {
      const parsed = JSON.parse(h);
      if (parsed && typeof parsed === "object") return Object.entries(parsed).map(([k, v]) => `${k}: ${String(v)}`);
    } catch {
    }
    return [h.replace("=", ": ")];
  });
  const overrides = headers.map(methodOverride).filter((m) => m !== null);
  const method = (last("method", "m") ?? (text === void 0 ? "GET" : "POST")).toUpperCase();
  const params = [...azOption(args, "uri-parameters"), ...azOption(args, "url-parameters")].flat();
  return withOverride([{ method, url: withQuery(url, params), ...body(text === void 0 ? [] : [{ text, unread: text.startsWith("@") }]) }], overrides);
}
const CLIENTS = { curl, wget, http: httpie, https: httpie };
const CONFIG_VARIABLES = { curl: /\bCURL_HOME\b|(?:^|[\s;&|(])(?:export\s+)?(?:XDG_CONFIG_HOME|HOME)\+?=/, wget: /\bWGETRC\b|(?:^|[\s;&|(])(?:export\s+)?HOME\+?=/ };
function target(url) {
  try {
    const parsed = new URL(/^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(url) ? url : `http://${url}`);
    return { host: parsed.hostname.toLowerCase().replace(/\.$/, ""), path: parsed.pathname.replace(/\/{2,}/g, "/"), query: parsed.search };
  } catch {
    return null;
  }
}
function httpCategory(program, args, command, allow) {
  const parsed = CLIENTS[program]?.(args) ?? { requests: [], config: false };
  if (parsed.config || CONFIG_VARIABLES[program]?.test(command)) return SHELL_UNREAD;
  return judged(parsed.requests, command, allow);
}
function azRestCategory(args, command, allow) {
  const { words, rest } = positionals(args, false);
  return words[0] === "rest" ? judged(azRest(rest), command, allow) : null;
}
function judged(requests, command, allow) {
  let ready = null;
  for (const request of requests) {
    const origin = /^(?:[A-Za-z][A-Za-z0-9+.-]*:\/\/)?[^/?#]*/.exec(request.url)?.[0] ?? "";
    if (/[$`]/.test(origin) || origin.includes(FILLED)) {
      if (filledWrite(request.method, request.url)) return PATH_UNREAD;
      continue;
    }
    const at = target(request.url);
    if (!at) continue;
    for (const api of APIS) {
      const endpoint = api.endpoint(at.host, at.path, at.query);
      if (endpoint === null) continue;
      if (/[$`]/.test(request.method) || request.method.includes(FILLED)) return PATH_UNREAD;
      const unread = request.input || request.url.includes(FILLED) || request.raw.length > 0 && request.query === null;
      const found = api.category({ method: request.method, endpoint, fields: request.fields, input: request.input, unread, own: [request.query ?? "", ...request.raw].join(" "), query: request.query }, command, allow);
      if (found === READY) ready = found;
      else if (found) return found;
      if (filledWrite(request.method, request.url)) return PATH_UNREAD;
      if (api.alone) break;
    }
  }
  return ready;
}
export {
  CLIENTS,
  azRestCategory,
  httpCategory
};
