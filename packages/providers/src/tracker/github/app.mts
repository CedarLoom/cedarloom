// A GitHub App's short-lived credentials, minted on the host from the App's client ID and RSA private key: an installation token
// limited to one repository (mintAppToken), for a sandboxed worker of the plain session provider, the
// App's bot login (appLogin), which the watcher counts as the owner's workers, and its rights with where it is installed (appRights). The key, the JWT and the token never reach an argument,
// a variable or an error. Usage: node app.mts mint|login|rights, with the input as JSON on stdin; prints the answer as JSON (appSync).
import { execFile, execFileSync } from 'node:child_process';
import { createPrivateKey, sign } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { text } from 'node:stream/consumers';
import { fileURLToPath } from 'node:url';
import { assertSafeUrl } from '../http.mts';
import type { AppRights } from '@cedarloom/contracts/session';
import { watcherEnv } from '@cedarloom/shared/child';

const SELF = fileURLToPath(import.meta.url);
const OWNER_REPO = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?\/[A-Za-z0-9._-]{1,100}$/;
const TOKEN_CHARS = /^[\x21-\x7e]{10,500}$/;
const HOST_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*(?::\d{1,5})?$/;
// A GitHub App slug, as GET /app returns it: 1 to 64 ASCII letters, digits or inner hyphens.
const APP_SLUG = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,62}[A-Za-z0-9])?$/;
// A GitHub App client ID, as the App's settings show it.
const CLIENT_ID = /^[A-Za-z0-9._-]{1,100}$/;
const MINUTE = 60_000;
// The time each API call may take.
const CALL_MS = 15_000;

type AppPermissions = { contents: 'read' | 'write'; pull_requests?: 'write' };

// Normalizes host as gh does and returns it lower-cased: www.github.com and ssh.github.com are github.com.
export function normalizeHost(host = 'github.com'): string {
  const name = host.toLowerCase().trim();
  if (!HOST_LABEL.test(name)) throw new Error('GH_HOST is no host name');
  if (name === 'www.github.com' || name === 'ssh.github.com') return 'github.com';
  return name;
}

// The REST API base of host: github.com's; a GHE.com tenant's at api.<tenant>.ghe.com; else a GitHub Enterprise Server's at /api/v3.
export function apiBase(host = 'github.com'): string {
  const name = normalizeHost(host);
  return name === 'github.com' ? 'https://api.github.com' : name.endsWith('.ghe.com') ? `https://api.${name}` : `https://${name}/api/v3`;
}

// An RS256 JWT for the App: iat a minute back against clock drift, exp within GitHub's 10 minutes.
function appJwt(client: string, privateKeyPem: string): string {
  let key: ReturnType<typeof createPrivateKey>;
  try { key = createPrivateKey(privateKeyPem); } catch { throw new Error('the GitHub App key is no private key'); }
  if (key.asymmetricKeyType !== 'rsa') throw new Error('the GitHub App key is no RSA private key');
  const now = Math.floor(Date.now() / 1000);
  const part = (v: object) => Buffer.from(JSON.stringify(v)).toString('base64url');
  const signed = `${part({ alg: 'RS256', typ: 'JWT' })}.${part({ iat: now - 60, exp: now + 540, iss: client })}`;
  return `${signed}.${sign('sha256', Buffer.from(signed), key).toString('base64url')}`;
}

// One App API request with jwt: HTTPS (loopback HTTP for tests), no redirects, CALL_MS or signal. An error names the step and the HTTP
// status, never the JWT or a response body.
async function appRequest(jwt: string, api: string, step: string, path: string, expected: number, body?: object, signal?: AbortSignal): Promise<Record<string, unknown>> {
  const url = `${api}${path}`;
  assertSafeUrl(url);
  let res: Response;
  try {
    res = await fetch(url, {
      method: body ? 'POST' : 'GET',
      headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', Authorization: `Bearer ${jwt}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
      redirect: 'error',
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(CALL_MS)]) : AbortSignal.timeout(CALL_MS),
    });
  } catch (e) {
    const cause = (e as { cause?: { code?: unknown } }).cause?.code;
    throw new Error(`the ${step} at ${api} failed (${typeof cause === 'string' ? cause : (e as Error).name})`);
  }
  if (res.status !== expected) throw new Error(`the ${step} answered HTTP ${res.status}`);
  let data: unknown;
  try { data = await res.json(); } catch { throw new Error(`the ${step} answered no JSON`); }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) throw new Error(`the ${step} answered no JSON object`);
  return data as Record<string, unknown>;
}

// A new installation token for ownerRepo alone with permissions: the installation of the repository, then the token. It must expire at
// least 20 minutes from now; a later expiry counts as an hour from now at most, GitHub's lifetime, so a slow local clock neither refuses
// the token nor delays its renewal past the real expiry. The answer's repository selection and permissions must be those asked.
async function mintAppToken({ client, privateKeyPem, api, ownerRepo, permissions, signal }: { client: string; privateKeyPem: string; api: string; ownerRepo: string; permissions: AppPermissions; signal?: AbortSignal }): Promise<{ token: string; expiresAt: number }> {
  if (!OWNER_REPO.test(ownerRepo)) throw new Error(`${ownerRepo} is not a valid owner/repo`);
  const [owner, repo] = ownerRepo.split('/');
  if (!owner || !repo || repo === '.' || repo === '..') throw new Error(`${ownerRepo} is not owner/repo`);
  const jwt = appJwt(client, privateKeyPem);
  const installation = (await appRequest(jwt, api, 'installation lookup', `/repos/${owner}/${repo}/installation`, 200, undefined, signal))['id'];
  if (!Number.isSafeInteger(installation) || (installation as number) <= 0) throw new Error('the installation lookup answered no installation id');
  const minted = await appRequest(jwt, api, 'token request', `/app/installations/${installation as number}/access_tokens`, 201, { repositories: [repo], permissions }, signal);
  const token = minted['token'];
  if (typeof token !== 'string' || !TOKEN_CHARS.test(token)) throw new Error('the token request answered no valid token');
  const expiresAt = Math.min(Date.parse(String(minted['expires_at'] ?? '')), Date.now() + 60 * MINUTE);
  if (!(expiresAt >= Date.now() + 20 * MINUTE)) throw new Error('the token request answered an expires_at less than 20 minutes ahead');
  if (minted['repository_selection'] !== undefined && minted['repository_selection'] !== 'selected') throw new Error(`the token request was not limited to selected repositories (${String(minted['repository_selection'])})`);
  if (minted['permissions'] !== undefined) {
    const got = minted['permissions'];
    if (typeof got !== 'object' || got === null || Array.isArray(got)) throw new Error('the token request answered invalid permissions');
    // GitHub may add metadata read, which every installation token holds.
    const extra = Object.keys(got).filter((k) => !Object.hasOwn(permissions, k) && !(k === 'metadata' && (got as Record<string, unknown>)[k] === 'read'));
    if (extra.length || Object.entries(permissions).some(([k, v]) => (got as Record<string, unknown>)[k] !== v)) throw new Error('the token request answered other permissions than those asked');
  }
  return { token, expiresAt };
}

// The App's bot login, <slug>[bot] in lower case, from GET /app, whose client_id must be client.
async function appLogin({ client, privateKeyPem, api, signal }: { client: string; privateKeyPem: string; api: string; signal?: AbortSignal }): Promise<string> {
  const data = await appRequest(appJwt(client, privateKeyPem), api, 'app lookup', '/app', 200, undefined, signal);
  if (data['client_id'] !== client) throw new Error('the app lookup answered another client_id than the configured App\'s');
  const slug = data['slug'];
  if (typeof slug !== 'string' || !APP_SLUG.test(slug)) throw new Error('the app lookup answered no App slug');
  return `${slug.toLowerCase()}[bot]`;
}

const rightsOf = (data: Record<string, unknown>) => Object.fromEntries(Object.entries(typeof data['permissions'] === 'object' && data['permissions'] !== null ? data['permissions'] : {}).map(([name, level]) => [name, String(level)]));
async function appRights({ client, privateKeyPem, api, repos }: { client: string; privateKeyPem: string; api: string; repos: string[] }): Promise<AppRights> {
  const jwt = appJwt(client, privateKeyPem), login = await appLogin({ client, privateKeyPem, api });
  const permissions = rightsOf(await appRequest(jwt, api, 'app lookup', '/app', 200)), found: AppRights['repos'] = {};
  for (const repo of repos) {
    try {
      const at = await appRequest(jwt, api, 'installation lookup', `/repos/${repo}/installation`, 200);
      found[repo] = { permissions: rightsOf(at), all: at['repository_selection'] === 'all' };
    } catch (e) {
      if (!(e as Error).message.endsWith('answered HTTP 404')) throw e;
      found[repo] = null;
    }
  }
  return { login, permissions, repos: found };
}

type MintInput = { client: string; privateKeyPem: string; api: string; ownerRepo: string; permissions: AppPermissions };
// The JSON a child run of this script printed: a parse error quotes its input, which may hold the token.
const answer = (out: string): unknown => { try { return JSON.parse(out) as unknown; } catch { throw new Error('the GitHub App call answered no JSON'); } };
const childError = (stderr: unknown) => new Error(String(stderr ?? '').trim().split('\n')[0] || 'the GitHub App call failed');
const late = (ms: number) => new Error(`the GitHub App call ran past ${Math.ceil(ms / 1000)} seconds`);

// mintAppToken, appLogin or appRights for a synchronous caller: this script as a child, the input on its stdin, for ms at most. Throws with the
// child's error line, which names no secret.
export function appSync(kind: 'mint', input: MintInput, ms: number): { token: string; expiresAt: number };
export function appSync(kind: 'login', input: { client: string; privateKeyPem: string; api: string }, ms: number): string;
export function appSync(kind: 'rights', input: { client: string; privateKeyPem: string; api: string; repos: string[] }, ms: number): AppRights;
export function appSync(kind: 'mint' | 'login' | 'rights', input: object, ms: number): unknown {
  if (ms <= 0) throw new Error('no time was left for the GitHub App call');
  let out: string;
  try {
    out = execFileSync(process.execPath, [SELF, kind], { input: JSON.stringify(input), env: watcherEnv(), encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], timeout: ms, killSignal: 'SIGKILL', windowsHide: true });
  } catch (e) {
    const { code, stderr } = e as { code?: string; stderr?: string };
    throw code === 'ETIMEDOUT' ? late(ms) : childError(stderr);
  }
  return answer(out);
}

// mintAppToken for an asynchronous caller, as a child with env, for ms at most or until signal aborts: env holds what the caller's own
// environment may lack, as a proxy, which Node.js reads as it starts. Rejects with the child's error line, which names no secret.
export const mintInChild = (input: MintInput, env: NodeJS.ProcessEnv, ms: number, signal: AbortSignal) => new Promise<{ token: string; expiresAt: number }>((resolve, reject) => {
  const child = execFile(process.execPath, [SELF, 'mint'], { env, encoding: 'utf8', timeout: ms, killSignal: 'SIGKILL', windowsHide: true, signal }, (e, out, stderr) => {
    if (e) { reject(e.killed && !signal.aborted ? late(ms) : childError(stderr)); return; }
    try { resolve(answer(out) as { token: string; expiresAt: number }); } catch (x) { reject(x); }
  });
  child.stdin?.end(JSON.stringify(input));
});

const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(SELF); } catch { return false; } };

// The child's stdin as exactly the fields its call needs, each checked: an extra field is dropped, a missing or malformed one throws, so
// nothing else reaches the request. The api is a bare HTTPS (loopback HTTP) URL, with no credentials, query or fragment.
export function appInput(raw: unknown, kind: 'mint' | 'login'): MintInput {
  const field = (name: string): unknown => (typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>)[name] : undefined);
  const str = (name: string, pattern?: RegExp) => {
    const v = field(name);
    if (typeof v !== 'string' || !v || (pattern && !pattern.test(v))) throw new Error(`the GitHub App input has no valid ${name}`);
    return v;
  };
  const api = str('api');
  let parsed: URL;
  try { parsed = new URL(api); } catch { throw new Error('the GitHub App input has no valid api'); }
  if (parsed.username || parsed.password || parsed.search || parsed.hash || /[?#]/.test(api)) throw new Error('the GitHub App input has no valid api');
  assertSafeUrl(api);
  const base = { client: str('client', CLIENT_ID), privateKeyPem: str('privateKeyPem'), api };
  if (kind === 'login') return base as MintInput;
  const p = field('permissions');
  const perm = (name: string) => (typeof p === 'object' && p !== null ? (p as Record<string, unknown>)[name] : undefined);
  const keys = typeof p === 'object' && p !== null ? Object.keys(p) : [];
  const contents = perm('contents');
  const pulls = perm('pull_requests');
  if ((contents !== 'read' && contents !== 'write') || (pulls !== undefined && pulls !== 'write') || keys.some((k) => k !== 'contents' && k !== 'pull_requests')) throw new Error('the GitHub App input has no valid permissions');
  return { ...base, ownerRepo: str('ownerRepo', OWNER_REPO), permissions: { contents, ...(pulls ? { pull_requests: pulls } : {}) } };
}

function repositoriesOf(raw: unknown): string[] {
  const repos = (raw as { repos?: unknown }).repos;
  if (!Array.isArray(repos) || !repos.every((r): r is string => typeof r === 'string' && OWNER_REPO.test(r))) throw new Error('the GitHub App input has no valid repos');
  return repos;
}

if (isMain()) {
  const kind = process.argv[2];
  try {
    if (kind !== 'mint' && kind !== 'login' && kind !== 'rights') throw new Error('usage: app.mts mint|login|rights, with the input as JSON on stdin');
    // stdin is a pipe from the parent, not a file: read it as a stream.
    // A JSON.parse error quotes its input, which holds the key.
    let raw: unknown;
    try { raw = JSON.parse(await text(process.stdin)); } catch { throw new Error('the GitHub App input is no JSON'); }
    const input = appInput(raw, kind === 'mint' ? 'mint' : 'login');
    process.stdout.write(JSON.stringify(kind === 'mint' ? await mintAppToken(input) : kind === 'login' ? await appLogin(input) : await appRights({ ...input, repos: repositoriesOf(raw) })));
  } catch (e) {
    console.error(String((e as Error).message).split('\n')[0]);
    process.exitCode = 2;
  }
}
