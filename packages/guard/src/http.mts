// The guard's judge of HTTP clients (guard.mts): each request a curl, wget or HTTPie (http, https) call sends to a provider's API
// host is judged by that provider's API judge, as its CLI judge judges its own API calls; a request to any other host passes. A
// body the guard cannot read as fields (a file, stdin, form or URL encoding, a word the shell fills in) counts as unread input.
import { type ApiRequest, positionals } from '@cedarloom/config/guard-calls';
import { FILLED, filledWrite, held, methodOverride, withOverride } from '@cedarloom/config/guard-names';
import { type RuleId, RULES } from '@cedarloom/config/guard-rules';
import { type Forge, forge } from './forges.mts';
import { apiCategory, githubEndpoint } from './github.mts';

// The API judges but GitHub's: a provider's endpoint for a URL's host, path and query string, null where the host is not its API's, and its
// rule of a request there. They claim paths on any host, so each that claims a URL judges it. may: whether the provider may claim
// the URL, read before its module loads: every URL its endpoint takes, and any path with an escape, which only the module decodes.
type Endpoint = (host: string, path: string, query?: string) => string | null;
type Category = (request: ApiRequest, command: string, allow: boolean) => RuleId | null;
const APIS: { name: Forge; may: (host: string, path: string) => boolean; judge: () => { endpoint: Endpoint; category: Category } }[] = [
  { name: 'gitlab', may: (_, path) => /\/api\/(?:v4|graphql)|%/i.test(path), judge: () => { const m = forge('gitlab'); return { endpoint: m.gitlabEndpoint, category: m.gitlabApiCategory }; } },
  { name: 'gitea', may: (_, path) => /\/api\/v1|%/i.test(path), judge: () => { const m = forge('gitea'); return { endpoint: m.giteaEndpoint, category: m.giteaApiCategory }; } },
  { name: 'azure', may: (_, path) => /\/_apis|%/i.test(path), judge: () => { const m = forge('azure'); return { endpoint: m.azureEndpoint, category: m.azureApiCategory }; } },
  { name: 'linear', may: (host) => host === 'api.linear.app', judge: () => { const m = forge('linear'); return { endpoint: m.linearEndpoint, category: m.linearApiCategory }; } },
  { name: 'jira', may: (_, path) => /\/rest\/api|%/i.test(path), judge: () => { const m = forge('jira'); return { endpoint: m.jiraEndpoint, category: m.jiraApiCategory }; } },
];

// A request as a client sends it: method in upper case, the URL as written, the key=value fields read from its body, whether a body
// part stays unread, its GraphQL query where the body names one, and the body's raw texts.
type Request = { method: string; url: string; fields: string[]; input: boolean; query: string | null; raw: string[] };
// A body value: its text, and whether the client reads it from a file or stdin or encodes it (unread).
type Value = { text: string; unread: boolean };

// A field value as text: a list's items joined with commas, as gh's label lists are, an item {name} by its name.
const fieldText = (value: unknown): string =>
  typeof value === 'string' ? value
    : Array.isArray(value) ? value.map((item) => (typeof item?.name === 'string' ? item.name : fieldText(item))).join(',')
    : JSON.stringify(value);

// The fields of a body sent as is: one JSON object's members, or a JSON list as labels, which GitHub's labels endpoints take.
// Several values (curl joins them with &), an unread one or any other text leave the body unread.
function body(values: Value[]): Pick<Request, 'fields' | 'input' | 'query' | 'raw'> {
  const raw = values.map((v) => v.text);
  const unread = { fields: [], input: values.length > 0, query: null, raw };
  const [only] = values;
  if (values.length !== 1 || !only || only.unread || only.text.includes(FILLED)) return unread;
  let parsed: unknown;
  try {
    parsed = JSON.parse(only.text);
  } catch {
    return unread;
  }
  if (Array.isArray(parsed)) return { fields: [`labels=${fieldText(parsed)}`], input: false, query: null, raw };
  if (!parsed || typeof parsed !== 'object') return unread;
  const members = Object.entries(parsed);
  const query = members.find(([key]) => key === 'query')?.[1];
  return { fields: members.map(([key, value]) => `${key}=${fieldText(value)}`), input: false, query: typeof query === 'string' ? query : null, raw };
}


// A URL with query-string parameters added (each name=value, encoded), before any #fragment.
function withQuery(url: string, params: string[]) {
  if (!params.length) return url;
  const hash = url.indexOf('#');
  const [base, fragment] = hash < 0 ? [url, ''] : [url.slice(0, hash), url.slice(hash)];
  return `${base}${base.includes('?') ? '&' : '?'}${params.join('&')}${fragment}`;
}

// curl's options that take a value (curl --help all, 8.7.1): short letters and long names. One left out reads its value as a URL,
// which refuses at most a call whose value names an API endpoint; a flag listed here would hide the URL after it.
const CURL_SHORT = new Set('AbcCdDeEFHKmoPQrtTuUwxXyYz');
const CURL_LONG = new Set(['abstract-unix-socket', 'alt-svc', 'aws-sigv4', 'cacert', 'capath', 'cert', 'cert-type', 'ciphers', 'config', 'connect-timeout', 'connect-to', 'continue-at', 'cookie', 'cookie-jar', 'create-file-mode', 'crlfile', 'curves', 'data', 'data-ascii', 'data-binary', 'data-raw', 'data-urlencode', 'delegation', 'dns-interface', 'dns-ipv4-addr', 'dns-ipv6-addr', 'dns-servers', 'doh-url', 'dump-header', 'egd-file', 'engine', 'etag-compare', 'etag-save', 'expect100-timeout', 'form', 'form-string', 'ftp-account', 'ftp-alternative-to-user', 'ftp-method', 'ftp-port', 'ftp-ssl-ccc-mode', 'happy-eyeballs-timeout-ms', 'haproxy-clientip', 'header', 'hostpubmd5', 'hostpubsha256', 'hsts', 'interface', 'ipfs-gateway', 'json', 'keepalive-time', 'key', 'key-type', 'krb', 'libcurl', 'limit-rate', 'local-port', 'login-options', 'mail-auth', 'mail-from', 'mail-rcpt', 'max-filesize', 'max-redirs', 'max-time', 'netrc-file', 'noproxy', 'oauth2-bearer', 'output', 'output-dir', 'parallel-max', 'pass', 'pinnedpubkey', 'preproxy', 'proto', 'proto-default', 'proto-redir', 'proxy', 'proxy-cacert', 'proxy-capath', 'proxy-cert', 'proxy-cert-type', 'proxy-ciphers', 'proxy-crlfile', 'proxy-header', 'proxy-key', 'proxy-key-type', 'proxy-pass', 'proxy-pinnedpubkey', 'proxy-service-name', 'proxy-tls13-ciphers', 'proxy-tlsauthtype', 'proxy-tlspassword', 'proxy-tlsuser', 'proxy-user', 'proxy1.0', 'pubkey', 'quote', 'random-file', 'range', 'rate', 'referer', 'request', 'request-target', 'resolve', 'retry', 'retry-delay', 'retry-max-time', 'sasl-authzid', 'service-name', 'socks4', 'socks4a', 'socks5', 'socks5-gssapi-service', 'socks5-hostname', 'speed-limit', 'speed-time', 'stderr', 'telnet-option', 'tftp-blksize', 'time-cond', 'tls-max', 'tls13-ciphers', 'tlsauthtype', 'tlspassword', 'tlsuser', 'trace', 'trace-ascii', 'trace-config', 'unix-socket', 'upload-file', 'url', 'url-query', 'user', 'user-agent', 'variable', 'write-out']);
const CURL_SHORT_LONG: Record<string, string> = { X: 'request', d: 'data', F: 'form', T: 'upload-file', G: 'get', I: 'head', H: 'header', K: 'config', ':': 'next' };
// The data options: the ones that read @file (and @- for stdin), the ones that send their value as is, and the encoded ones.
const CURL_FILE_DATA = new Set(['data', 'data-ascii', 'data-binary', 'json']);
const CURL_RAW_DATA = new Set(['data-raw']);
const CURL_UNREAD_DATA = new Set(['data-urlencode', 'form', 'form-string']);

// The requests of a curl call (its words after curl): options apply to the URLs up to -: (--next), which starts a new set. The method
// is -X's, else PUT with -T, HEAD with -I, GET with -G, POST with a data option, else GET. With -G the data goes into the query, and
// --url-query adds to it. A URL
// is also sent with the path --request-target names, and one ending in / with each -T file's name after it. --expand-<option> sets
// <option> from variables (--variable): its value counts as written, a body from it as unread.
// A method override header (methodOverride) adds a reading with its method; one from a file (-H @file) a method the shell fills in. -K or
// --config reads options from a file (config).
const NEW_SET = () => ({ method: '', overrides: [] as string[], urls: [] as string[], data: [] as Value[], files: [] as string[], query: [] as string[], unreadQuery: false, target: '', head: false, get: false });
function curl(args: string[]): Parsed {
  const out: Request[] = [];
  let config = false;
  let set = NEW_SET();
  const finish = () => {
    const { method, overrides, urls, data, files, query, unreadQuery, target, head, get } = set;
    const verb = method || (files.length ? 'PUT' : head ? 'HEAD' : get ? 'GET' : data.length ? 'POST' : 'GET');
    const read = get && !method ? body([]) : files.length ? { ...body(data), input: true } : body(data);
    // A query value from a file leaves the request unread, whatever its method.
    const sent = unreadQuery ? { ...read, input: true } : read;
    for (const url of urls) {
      const origin = /^(?:[A-Za-z][A-Za-z0-9+.-]*:\/\/)?[^/?#]*/.exec(url)?.[0] ?? '';
      const named = url.endsWith('/') ? files.filter((f) => f !== '-').map((f) => url + (f.split('/').pop() ?? '')) : [];
      // --request-target is sent as written, without the --url-query parameters.
      for (const each of [url, ...named]) out.push(...withOverride([{ method: verb, url: withQuery(each, query), ...sent }], overrides));
      if (target) out.push(...withOverride([{ method: verb, url: origin + (target.startsWith('/') ? target : `/${target}`), ...read }], overrides));
    }
    set = NEW_SET();
  };
  const take = (name: string, value: string, expanded = false) => {
    if (name === 'request') set.method = value.toUpperCase();
    else if (name === 'config') config = true;
    else if (name === 'header') set.overrides.push(...(value.startsWith('@') ? ['$'] : [methodOverride(value) ?? []].flat()));
    else if (name === 'url') set.urls.push(value);
    else if (name === 'request-target') set.target = value;
    else if (name === 'upload-file') set.files.push(value);
    // --url-query adds name=content to the query string, content encoded unless + comes first; one from a file (name@file) is unread.
    else if (name === 'url-query') {
      const at = value.indexOf('=');
      if (expanded || value.includes(FILLED) || /^\+?[^=]*@/.test(value)) set.unreadQuery = true;
      else if (value.startsWith('+')) set.query.push(value.slice(1));
      else set.query.push(at < 0 ? encodeURIComponent(value) : at === 0 ? encodeURIComponent(value.slice(1)) : `${value.slice(0, at)}=${encodeURIComponent(value.slice(at + 1))}`);
    }
    else if (CURL_FILE_DATA.has(name)) set.data.push({ text: value, unread: expanded || value.startsWith('@') });
    else if (CURL_RAW_DATA.has(name)) set.data.push({ text: value, unread: expanded });
    else if (CURL_UNREAD_DATA.has(name)) set.data.push({ text: value, unread: true });
  };
  const flag = (name: string) => {
    if (name === 'next') finish();
    else if (name === 'head') set.head = true;
    else if (name === 'get') set.get = true;
  };
  let options = true;
  for (let i = 0; i < args.length; i++) {
    const a = args[i] ?? '';
    if (options && a === '--') options = false;
    else if (options && a.startsWith('--')) {
      // curl 8.16 and later take --name=value too.
      const eq = a.indexOf('=');
      const written = (eq < 0 ? a : a.slice(0, eq)).slice(2);
      const expanded = written.startsWith('expand-');
      // curl takes no abbreviation of a long name.
      const name = expanded ? written.slice(7) : written;
      if (CURL_LONG.has(name) || expanded) take(name, eq < 0 ? (args[++i] ?? '') : a.slice(eq + 1), expanded);
      else flag(name);
    } else if (options && a.startsWith('-') && a.length > 1) {
      // Short flags bundle; a letter that takes a value takes the rest of the word, else the next word.
      for (let k = 1; k < a.length; k++) {
        const letter = a[k]!;
        const name = CURL_SHORT_LONG[letter] ?? letter;
        if (CURL_SHORT.has(letter)) {
          take(name, k + 1 < a.length ? a.slice(k + 1) : (args[++i] ?? ''));
          break;
        }
        flag(name);
      }
    } else set.urls.push(a);
  }
  finish();
  return { requests: out, config };
}

// wget's options that take a value; wget takes --name=value and --name value, and an abbreviation of a long name, which the judge
// reads for the options that set the method, body or config file (REQUEST_OPTIONS) alone: a flag it took for an abbreviation could hide the URL.
const WGET_SHORT = new Set('oaeiBtOTwQPlARDIXU');
const WGET_LONG = new Set(['output-file', 'append-output', 'execute', 'input-file', 'base', 'config', 'bind-address', 'bind-dns-address', 'dns-servers', 'tries', 'output-document', 'backups', 'wait', 'waitretry', 'timeout', 'dns-timeout', 'connect-timeout', 'read-timeout', 'limit-rate', 'quota', 'directory-prefix', 'cut-dirs', 'default-page', 'http-user', 'http-password', 'user', 'password', 'header', 'max-redirect', 'proxy-user', 'proxy-password', 'referer', 'save-cookies', 'load-cookies', 'post-data', 'post-file', 'method', 'body-data', 'body-file', 'user-agent', 'secure-protocol', 'certificate', 'certificate-type', 'private-key', 'private-key-type', 'ca-certificate', 'ca-directory', 'crl-file', 'pinnedpubkey', 'random-file', 'egd-file', 'ciphers', 'hsts-file', 'ftp-user', 'ftp-password', 'level', 'accept', 'reject', 'accept-regex', 'reject-regex', 'regex-type', 'domains', 'exclude-domains', 'follow-tags', 'ignore-tags', 'include-directories', 'exclude-directories', 'local-encoding', 'remote-encoding', 'restrict-file-names', 'prefer-family', 'report-speed', 'progress', 'compression', 'start-pos', 'retry-on-http-error', 'warc-file', 'warc-header', 'warc-max-size', 'warc-dedup', 'warc-tempdir']);
const REQUEST_OPTIONS = ['method', 'post-data', 'post-file', 'body-data', 'body-file', 'execute', 'header', 'config'];
// A wget long name as written, or the request option it abbreviates, the first where it abbreviates two (post-data and post-file
// both make a POST).
const wgetName = (name: string) => WGET_LONG.has(name) ? name : REQUEST_OPTIONS.find((o) => o.startsWith(name)) ?? name;

// The requests of a wget call: each URL with --method's method, else POST with --post-data or --post-file, else GET; a method
// override header's method too. --config reads options from a file (config).
function wget(args: string[]): Parsed {
  let method = '';
  const overrides: string[] = [];
  let config = false;
  const urls: string[] = [];
  const data: Value[] = [];
  const take = (name: string, value: string) => {
    if (name === 'method') method = value.toUpperCase();
    else if (name === 'config') config = true;
    else if (name === 'header') overrides.push(...[methodOverride(value) ?? []].flat());
    else if (name === 'post-data' || name === 'body-data') data.push({ text: value, unread: false });
    else if (name === 'post-file' || name === 'body-file') data.push({ text: value, unread: true });
    // -e runs a wgetrc command, whose names (method, post_data) drop or keep their _ and -.
    else if (name === 'execute') {
      const at = value.indexOf('=');
      const command = value.slice(0, at < 0 ? value.length : at).trim().toLowerCase().replace(/[_-]/g, '');
      const named = { method: 'method', postdata: 'post-data', postfile: 'post-file', bodydata: 'body-data', bodyfile: 'body-file', header: 'header' }[command];
      if (named && at >= 0) take(named, value.slice(at + 1).trim());
    }
  };
  let options = true;
  for (let i = 0; i < args.length; i++) {
    const a = args[i] ?? '';
    if (options && a === '--') options = false;
    else if (options && a.startsWith('--')) {
      const eq = a.indexOf('=');
      const name = wgetName((eq < 0 ? a : a.slice(0, eq)).slice(2));
      if (eq >= 0) take(name, a.slice(eq + 1));
      else if (WGET_LONG.has(name)) take(name, args[++i] ?? '');
    } else if (options && a.startsWith('-') && a.length > 1) {
      for (let k = 1; k < a.length; k++) {
        if (!WGET_SHORT.has(a[k]!)) continue;
        const value = k + 1 < a.length ? a.slice(k + 1) : (args[++i] ?? '');
        if (a[k] === 'e') take('execute', value);
        break;
      }
    } else urls.push(a);
  }
  const verb = method || (data.length ? 'POST' : 'GET');
  return { requests: withOverride(urls.map((url) => ({ method: verb, url, ...body(data) })), overrides), config };
}

// HTTPie's options that take a value; it takes --name=value too.
const HTTPIE_SHORT = new Set('aAopPs');
const HTTPIE_LONG = new Set(['auth', 'auth-type', 'output', 'print', 'history-print', 'style', 'session', 'session-read-only', 'verify', 'cert', 'cert-key', 'cert-key-pass', 'timeout', 'max-redirects', 'max-headers', 'proxy', 'pretty', 'format-options', 'response-charset', 'response-mime', 'raw', 'boundary', 'ssl', 'ciphers', 'default-scheme']);
// HTTPie's request item separators, longest first where two start at one place.
const SEPARATORS = [':=@', '=@', ':=', '==', '=', '@', ':', ';'];

// The request of an HTTPie call: http [METHOD] URL [ITEM...]. A first word of letters alone before another is the method. Data
// items (key=value, key:=json, files) or --raw make the default method POST, and so does stdin, which feeds the body where no item
// does and --ignore-stdin is not given.
function httpie(args: string[]): Parsed {
  const words: string[] = [];
  const raw: Value[] = [];
  let ignoreStdin = false;
  let options = true;
  for (let i = 0; i < args.length; i++) {
    const a = args[i] ?? '';
    if (options && a === '--') options = false;
    else if (options && a.startsWith('--')) {
      const eq = a.indexOf('=');
      const name = (eq < 0 ? a : a.slice(0, eq)).slice(2);
      const value = eq >= 0 ? a.slice(eq + 1) : HTTPIE_LONG.has(name) ? (args[++i] ?? '') : undefined;
      if (name === 'raw' && value !== undefined) raw.push({ text: value, unread: false });
      if (name === 'ignore-stdin') ignoreStdin = true;
    } else if (options && a.startsWith('-') && a.length > 1) {
      for (let k = 1; k < a.length; k++) {
        if (a[k] === 'I') ignoreStdin = true;
        if (HTTPIE_SHORT.has(a[k]!)) { if (k + 1 === a.length) i++; break; }
      }
    } else words.push(a);
  }
  const named = words.length > 1 && /^[A-Za-z]+$/.test(words[0] ?? '');
  const [url, ...items] = named ? words.slice(1) : words;
  if (url === undefined) return { requests: [], config: false };
  const fields: string[] = [];
  const params = new URLSearchParams();
  // The data items as written, for the judges' raw texts; headers and query items are no body.
  const sentItems: string[] = [];
  let query: string | null = null;
  let data = raw.length > 0;
  let input = false;
  let unreadQuery = false;
  const overrides: string[] = [];
  for (const item of items) {
    const at = Math.min(...[':', '=', '@', ';'].map((c) => item.indexOf(c)).filter((n) => n >= 0));
    const separator = SEPARATORS.find((s) => item.startsWith(s, at));
    // A header item (Name:value) may override the method.
    if (separator === ':') overrides.push(...[methodOverride(item) ?? []].flat());
    if (!Number.isFinite(at) || !separator || [':', ';'].includes(separator)) continue;
    const key = item.slice(0, at);
    const value = item.slice(at + separator.length);
    // name==value adds to the query string; one the shell fills in leaves the request unread.
    if (separator === '==') {
      if (value.includes(FILLED)) unreadQuery = true;
      params.append(key, value);
      continue;
    }
    data = true;
    sentItems.push(item);
    if (separator === '=') {
      fields.push(`${key}=${value}`);
      // A query the shell fills in stays unread.
      if (key === 'query' && !value.includes(FILLED)) query = value;
    } else if (separator === ':=') {
      try {
        const parsed: unknown = JSON.parse(value);
        fields.push(`${key}=${fieldText(parsed)}`);
        if (key === 'query' && typeof parsed === 'string' && !value.includes(FILLED)) query = parsed;
      } catch {
        input = true;
      }
    } else input = true;
  }
  const stdin = !data && !ignoreStdin;
  const method = named ? words[0]!.toUpperCase() : data || stdin ? 'POST' : 'GET';
  const sent = raw.length ? body(raw) : { fields, input: input || stdin, query, raw: sentItems };
  const added = params.toString();
  return { requests: withOverride([{ method, url: withQuery(url, added ? [added] : []), ...sent, input: sent.input || unreadQuery }], overrides), config: false };
}

// The request of an az rest call (its words after rest): --method (GET by default, POST with a body), --url or --uri, --body (@file
// unread) and --uri-parameters added to the query string, each by any prefix of its name as az reads it; a method override among
// --headers (Name=value words or a JSON object; @file unread) too.
function azRest(args: string[]): Request[] {
  const { azOption } = forge('azure');
  const last = (long: string, short = '') => azOption(args, long, short).flat().at(-1);
  const url = last('url', 'u') ?? last('uri');
  if (url === undefined) return [];
  const text = last('body', 'b');
  const headers = azOption(args, 'headers').flat().flatMap((h): string[] => {
    if (h.startsWith('@')) return ['X-HTTP-Method-Override: $'];
    try {
      const parsed: unknown = JSON.parse(h);
      if (parsed && typeof parsed === 'object') return Object.entries(parsed).map(([k, v]) => `${k}: ${String(v)}`);
    } catch {
      // Name=value.
    }
    return [h.replace('=', ': ')];
  });
  const overrides = headers.map(methodOverride).filter((m) => m !== null);
  const method = (last('method', 'm') ?? (text === undefined ? 'GET' : 'POST')).toUpperCase();
  const params = [...azOption(args, 'uri-parameters'), ...azOption(args, 'url-parameters')].flat();
  return withOverride([{ method, url: withQuery(url, params), ...body(text === undefined ? [] : [{ text, unread: text.startsWith('@') }]) }], overrides);
}

// A client call's requests, and whether it reads options from a config file, which may hold any URL, method or body.
type Parsed = { requests: Request[]; config: boolean };
// The clients by program name.
export const CLIENTS: Record<string, (args: string[]) => Parsed> = { curl, wget, http: httpie, https: httpie };
// The variables that point a client at another config file: CURL_HOME's .curlrc, WGETRC.
// and HOME or XDG_CONFIG_HOME set in the command, where curl and wget look for theirs.
const CONFIG_VARIABLES: Record<string, RegExp> = { curl: /\bCURL_HOME\b|(?:^|[\s;&|(])(?:export\s+)?(?:XDG_CONFIG_HOME|HOME)\+?=/, wget: /\bWGETRC\b|(?:^|[\s;&|(])(?:export\s+)?HOME\+?=/ };

// A URL's host in lower case without a trailing dot, its path with dot segments resolved and repeated slashes squeezed, as the servers
// read it, its percent escapes left for each API's endpoint to decode, and its query string (?... or ''); a URL without a scheme reads
// as http, as the clients take it. null for a URL that does not parse.
function target(url: string): { host: string; path: string; query: string } | null {
  try {
    const parsed = new URL(/^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(url) ? url : `http://${url}`);
    return { host: parsed.hostname.toLowerCase().replace(/\.$/, ''), path: parsed.pathname.replace(/\/{2,}/g, '/'), query: parsed.search };
  } catch {
    return null;
  }
}

const parsedCall = (program: string, args: string[]): Parsed => CLIENTS[program]?.(args) ?? { requests: [], config: false };
// The rule of an HTTP client call (its program and words after it), or null: the first refused request's, each judged by GitHub's
// API alone where it claims the URL, else by each API whose endpoint the URL is. command: the whole tool command; allow: whether autonomy.actions.removals passes the call.
// A call that reads a config file the command names (-K, --config) or points to (CURL_HOME, WGETRC) is unread.
export function httpCategory(program: string, args: string[], command: string, allow: boolean) {
  const parsed = parsedCall(program, args);
  if ((parsed.config || CONFIG_VARIABLES[program]?.test(command)) && held('shell-unread')) return 'shell-unread';
  return judged(parsed.requests, command, allow);
}

// The rule of an az call's rest command (az rest), or null for any other az command.
export function azRestCategory(args: string[], command: string, allow: boolean) {
  const { words, rest } = positionals(args, false);
  return words[0] === 'rest' ? judged(azRest(rest), command, allow) : null;
}

// The rule of a client's requests, or null: the first refused request's, a ready label's last (it passes in some configs, so no other
// refusal hides behind it).
function judged(requests: Request[], command: string, allow: boolean): RuleId | null {
  let ready: RuleId | null = null;
  for (const request of requests) {
    // A host the shell fills in may be any API's: a write there is unread.
    const origin = /^(?:[A-Za-z][A-Za-z0-9+.-]*:\/\/)?[^/?#]*/.exec(request.url)?.[0] ?? '';
    if (/[$`]/.test(origin) || origin.includes(FILLED)) {
      if (filledWrite(request.method, request.url) && held('api-path-unread')) return 'api-path-unread';
      continue;
    }
    const at = target(request.url);
    if (!at) continue;
    // GitHub names its API hosts: a URL it claims is judged by its rules alone.
    const github = githubEndpoint(at.host, at.path);
    const claims = github !== null ? [{ endpoint: github, category: apiCategory }] : APIS.filter((api) => api.may(at.host, at.path)).flatMap((api) => {
      const { endpoint, category } = api.judge();
      const found = endpoint(at.host, at.path, at.query);
      return found === null ? [] : [{ endpoint: found, category }];
    });
    for (const { endpoint, category } of claims) {
      // A method the shell fills in, or a header file's, may be any.
      if ((/[$`]/.test(request.method) || request.method.includes(FILLED)) && held('api-path-unread')) return 'api-path-unread';
      // A URL whose query= the shell fills in carries the mark FILLED, which the URL parser encodes away.
      const unread = request.input || request.url.includes(FILLED) || (request.raw.length > 0 && request.query === null);
      const found = category({ method: request.method, endpoint, fields: request.fields, input: request.input, unread, own: [request.query ?? '', ...request.raw].join(' '), query: request.query }, command, allow);
      if (found && RULES[found].action === 'ready') ready = found;
      else if (found) return found;
      // A write whose path or method the shell fills in, on every API the guard judges.
      if (filledWrite(request.method, request.url) && held('api-path-unread')) return 'api-path-unread';
    }
  }
  return ready;
}

/** The forges whose API a client's or an az rest call's requests may reach; an az call needs azure's module loaded. */
export function forgesOf(program: string, args: string[]): Forge[] {
  const { words, rest } = program === 'az' ? positionals(args, false) : { words: [], rest: [] };
  const requests = words[0] === 'rest' ? azRest(rest) : parsedCall(program, args).requests;
  const urls = requests.flatMap((request) => target(request.url) ?? []).filter((at) => githubEndpoint(at.host, at.path) === null);
  return APIS.filter(({ may }) => urls.some((at) => may(at.host, at.path))).map(({ name }) => name);
}
