// A sandboxed worker's credentials: read from the user config's workers at each start and continue, handed to the job's runner on its
// stdin, and a GitHub App's token renewed while the worker runs.
import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { closeSync, constants, mkdirSync, openSync, readSync, realpathSync, unlinkSync, writeFileSync, writeSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { configHome, isSecret, resolveConfig, SECRET_RULE } from '@cedarloom/config/config';
import { type ModelRoute, MODEL_ENV, type ModelSource } from '@cedarloom/contracts/model';
import { SANDBOXES, type SandboxJob, type SandboxProvider, type Tokens } from '@cedarloom/contracts/sandbox';
import { agent, type WorkerProvider } from '@cedarloom/hosts/agent/contract';
import { runsOpenModels, type Worker } from '@cedarloom/hosts/registry';
import { executable, hookFreeGit } from '@cedarloom/shared/git';
import { PLUGIN } from '@cedarloom/shared/plugin-folder';
import { sameRepo } from '@cedarloom/shared/repository';
import { REPOSITORY_PROVIDERS } from '@cedarloom/contracts/tracker';
import { watcherEnv } from '@cedarloom/shared/child';
import { links } from '../registry.mts';
import { sandbox } from '../sandbox/registry.mts';
import { writeAppToken } from '../sandbox/srt.mts';
import { openSecret, writableFolders } from './secret-file.mts';
import type { AppRights } from '@cedarloom/contracts/session';
import { apiBase, appSync, mintInChild } from '../tracker/github/app.mts';
import { github, runner } from '../tracker/github/repository.mts';
import { appRepository } from './origin.mts';
import { git, inside, realOr, refusal } from './worker.mts';

// A sandboxed worker's credentials: its tokens and signing key, held in memory only, and gh with the owner's git identity. Read with
// them from the user config: the hosts its sandboxDomains adds, the network its sandboxNetwork and the runtime its sandboxRuntime name, and the real folders a worker
// writes (workerFolders). app: what run renews a GitHub App's token with, for a workers.tokens.github of the app form.
export type Credentials = { tokens: Tokens; key: Buffer; git: NonNullable<SandboxJob['git']>; domains: string[]; network: string | null; runtime: string | null; writable: string[]; app?: App };
// A GitHub App's client ID and private key (PEM), the REST API base it mints at, the owner/repo its tokens are limited to, when the
// current token expires (ms since the epoch), and the proxy variables of start, which run's own environment (runEnv) leaves out and its
// renewal mints with. Only start's and run's memory holds it: run gets it on its stdin.
export type App = { client: string; key: string; api: string; repo: string; expires: number; proxy: Record<string, string> };
const PROXY_VARS = ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'NO_PROXY', 'no_proxy', 'NODE_USE_ENV_PROXY'];
// The permissions an App's token asks for, those a fine-grained token gets (docs/providers/sandbox.md): no Workflows, so a worker changes
// no workflow file.
const APP_PERMISSIONS = { contents: 'write', pull_requests: 'write' } as const;
// The time left before a token's expiry at which run renews it, and how often it looks; and the time one renewal's mint may take, its
// two API calls and the child's start.
const RENEW_MS = 15 * 60_000;
const RENEW_CALL_MS = 40_000;
const RENEW_TICK_MS = 60_000;
// The user config key of an agent's token and the variable its CLI reads it from (WorkerProvider token).
type AgentToken = NonNullable<WorkerProvider['token']>;
// The most bytes a secret's file or command gives.
const SECRET_MAX = 64 << 10;
// A token as a worker gets it: printable ASCII without spaces, which no environment or error text mangles.
const TOKEN = /^[\x21-\x7e]+$/;

// A secret file's bytes, at most 64 KiB (openSecret). No error holds what it read.
function secretFile(path: string) {
  const fd = openSecret(path);
  try {
    // One byte past the limit tells a longer file.
    const bytes = Buffer.alloc(SECRET_MAX + 1);
    let size = 0;
    for (let n = -1; n !== 0 && size < bytes.length; size += n) n = readSync(fd, bytes, size, bytes.length - size, size);
    if (size > SECRET_MAX) throw new Error(`${path} holds more than 64 KiB`);
    return bytes.subarray(0, size);
  } finally { closeSync(fd); }
}

// The time one secret command may take, and the time the commands and a GitHub App's mint may take together: the watcher gives a start
// 120 seconds (packages/watcher/src/common.mts exec), and its fetch and launch need the rest.
const COMMAND_MS = 10_000;
const COMMANDS_MS = 20_000;

// What a secret command prints: program, the checked real file of the configured one, run with args, no shell, no input and its stderr
// dropped, in the home folder with PATH, HOME, USER and LANG alone, for ms at most. No error holds its output.
function secretCommand(file: string, program: string, args: string[], ms: number) {
  let out: Buffer;
  const env = Object.fromEntries(['PATH', 'HOME', 'USER', 'LANG'].flatMap((k) => (process.env[k] === undefined ? [] : [[k, process.env[k]]])));
  if (ms <= 0) throw new Error(`the command ${file} did not run: the secret commands before it used up their time`);
  try {
    out = execFileSync(program, args, { cwd: homedir(), env, stdio: ['ignore', 'pipe', 'ignore'], timeout: ms, killSignal: 'SIGKILL', maxBuffer: SECRET_MAX, windowsHide: true });
  } catch (e) {
    const { status, signal, code } = e as { status?: number | null; signal?: string | null; code?: string };
    throw new Error(`the command ${file} ${code === 'ETIMEDOUT' ? `ran past ${Math.ceil(ms / 1000)} seconds` : code === 'ENOBUFS' ? 'printed more than 64 KiB' : typeof status === 'number' ? `exited with code ${status}` : signal ? `ended with ${signal}` : `did not run: ${code ?? 'no error code'}`}`);
  }
  if (!out.length) throw new Error(`the command ${file} printed nothing`);
  return out;
}

// Whether key, the bytes the job gets, is an SSH private key without a passphrase, by ssh-keygen. OpenSSH refuses a key on a pipe, which
// macOS gives mode 0660: it reads the key from a 0600 file of this user, unlinked before the key is written to it.
function unlockedKey(key: Buffer) {
  const path = join(tmpdir(), `cedarloom-key-${randomUUID()}`);
  const fd = openSync(path, constants.O_RDWR | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  try {
    unlinkSync(path);
    // At positions, so the descriptor ssh-keygen reads from stays at the start; a short write goes on where it stopped.
    for (let at = 0; at < key.length;) at += writeSync(fd, key, at, key.length - at, at);
    const checked = spawnSync('/usr/bin/ssh-keygen', ['-y', '-P', '', '-f', '/dev/stdin'], { stdio: [fd, 'ignore', 'ignore'], timeout: 10_000, killSignal: 'SIGKILL' });
    if (checked.error && (checked.error as NodeJS.ErrnoException).code !== 'ETIMEDOUT') throw new Error(`/usr/bin/ssh-keygen did not run: ${(checked.error as NodeJS.ErrnoException).code ?? 'no error code'}`);
    return checked.status === 0;
  } finally { closeSync(fd); }
}

// The credentials of a worker in box, read again at each start and continue: its agent's token, the token of each repository and issue
// provider of repo, or one a GitHub App mints for it, and the signing key, which the user config's workers names, and only the user config with its repos section, which
// no worker writes; gh, which git asks for the token; and the identity of the clone repo, which only the owner's own git writes. Any of them missing or failing refuses, naming the key and never a value, and so does any other
// error on the way. programs: the worker's CLI and the folders it reads besides (plugins).
// bound: the owner/repo a continued job's App token was minted for, which its new one must be for too.
export function credentialsOf(box: SandboxProvider, own: AgentToken, repo: string, programs: string[], folders: string[], bound: string | undefined): Credentials {
  const refuse = (why: string) => refusal(`refused start: ${box.name}: ${why}`);
  try { return readCredentials(box, own, repo, programs, folders, bound, refuse); } catch (e) { throw (e as { refused?: unknown }).refused ? e : refuse((e as Error).message); }
}

// The folders a sandboxed worker reads (readable) and those it or another worker writes (writable), real paths: a secret's file in either,
// or its command's program in one it writes, would be the worker's to read or swap. config: the resolved one, for the watched
// clones, and repo's, where there is one.
function workerFolders(box: SandboxProvider, repo: string | null, programs: string[], folders: string[], config: Pick<ReturnType<typeof resolveConfig>, 'repos'>) {
  const writable = writableFolders(repo === null ? [] : [git(repo, 'rev-parse', '--show-toplevel')], config);
  const readable = [...(box.reach?.(process.env, programs, configHome(process.env)) ?? []), PLUGIN, ...folders, process.execPath].map(realOr);
  return { readable, writable };
}

// A secret source of the user config, which no worker writes.
type Source = ReturnType<typeof resolveConfig>['workers']['tokens'][string] | null | undefined;
// A secret by its key, as workers.claudeToken, workers.tokens.github.app.key or notify.ntfy, read in the time left before deadline:
// a file in no folder a worker reads or writes, or a command whose program and configured path lie in none it writes (workerFolders).
function readSecret(key: string, source: Source, { readable, writable }: { readable: string[]; writable: string[] }, deadline: number, refuse: (why: string) => Error): Buffer {
  if (!source) throw refuse(`${key} is not set in the user config, and a sandboxed worker reaches no other credential`);
  if ('app' in source) throw refuse(`${key} is a GitHub App credential, which only workers.tokens.github may be: use a { file } or { command } source`);
  const [path = '', ...args] = 'file' in source ? [source.file] : source.command;
  const where = (root: string) => refuse(`${key}: ${path} lies in ${root}, which a sandboxed worker can ${'file' in source ? 'read or ' : ''}write: keep it elsewhere, as in ~/.local/share/cedarloom-secrets`);
  if ('file' in source) {
    // A file is no link, which secretFile refuses.
    const real = join(realOr(dirname(path)), basename(path));
    const root = [...writable, ...readable].find((r) => inside(real, r));
    if (root !== undefined) throw where(root);
  }
  let program = '';
  if (!('file' in source)) {
    // The program runs as its real file, resolved once here; neither it nor the configured path may lie in a folder a worker writes.
    try { program = realpathSync(path); } catch (e) { throw refuse(`${key}: the command ${path} cannot be found: ${(e as NodeJS.ErrnoException).code ?? 'no error code'}`); }
    const root = writable.find((r) => inside(resolve(path), r) || inside(program, r));
    if (root !== undefined) throw where(root);
  }
  try { return 'file' in source ? secretFile(path) : secretCommand(path, program, args, Math.min(COMMAND_MS, deadline - Date.now())); } catch (e) { throw refuse(`${key}: ${(e as Error).message}`); }
}

// The GitHub App of the user config's workers.tokens.github, or null for none or a token. Only the user config, which no worker writes,
// names it.
export function configuredApp() {
  const source = resolveConfig({ project: null, skipProject: true, env: process.env }).workers.tokens['github'];
  return source && 'app' in source ? source.app : null;
}

// The bot login of app, <slug>[bot], from GitHub's GET /app on the host gh asks, with the App's key read as a sandboxed worker's start
// reads it (readSecret). An error names no secret.
export const appBotLogin = (app: ConfiguredApp): string => withKey(app, (key, ms) => appSync('login', key, ms));
type ConfiguredApp = NonNullable<ReturnType<typeof configuredApp>>;
// What call gives with app's client ID, key and API, in the time the secret commands and one call of the App share.
function withKey<T>(app: ConfiguredApp, call: (key: { client: string; privateKeyPem: string; api: string }, ms: number) => T): T {
  const resolved = resolveConfig({ project: null, skipProject: true, env: process.env });
  const gh = executable('gh');
  const deadline = Date.now() + COMMANDS_MS;
  const privateKeyPem = readSecret('workers.tokens.github.app.key', app.key, workerFolders(sandbox(resolved.sandbox), null, gh ? [gh] : [], [], resolved), deadline, (why) => new Error(why)).toString('utf8');
  return call({ client: app.client, privateKeyPem, api: apiBase(process.env['GH_HOST'] || 'github.com') }, deadline - Date.now());
}
// The token the user config's workers.tokens names for provider, for the watcher's own calls where its environment lacks it; null for none
// or a GitHub App.
export function providerToken(provider: string): string | null {
  const resolved = resolveConfig({ project: null, skipProject: true, env: process.env }), source = resolved.workers.tokens[provider];
  if (!source || 'app' in source) return null;
  return ownToken(`tokens.${provider}`, source, resolved, Date.now() + COMMAND_MS);
}
// The token of a source of the user config's workers by its key there, for this host's own use, read as a sandboxed worker's start reads
// it (readSecret), so no worker can swap it. An error names no secret.
function ownToken(key: string, source: Source, resolved: ReturnType<typeof resolveConfig>, deadline: number): string {
  const refuse = (why: string) => new Error(why);
  const value = readSecret(`workers.${key}`, source, workerFolders(sandbox(resolved.sandbox), null, [], [], resolved), deadline, refuse).toString('utf8').trim();
  if (!TOKEN.test(value)) throw refuse(`workers.${key} gives no token: it is empty, or holds a space or a character no token has`);
  return value;
}

// The variables of the open-model routes the user config's workers.models names and this environment does not configure itself, whose own
// key and address go together; why a key was not read, by route; and the routes it names. The keys share one COMMAND_MS, and none is ever
// put in this process's environment, which other agents' workers inherit.
export function modelKeys(): { vars: Record<string, string>; unread: Partial<Record<ModelRoute, string>>; named: ModelRoute[] } {
  const resolved = resolveConfig({ project: null, skipProject: true, env: process.env }), deadline = Date.now() + COMMAND_MS;
  const vars: Record<string, string> = {}, unread: Partial<Record<ModelRoute, string>> = {};
  const sources = Object.entries(resolved.workers.models) as [ModelRoute, ModelSource][];
  for (const [name, source] of sources) {
    const variables: { key: string; baseUrl?: string } = MODEL_ENV[name];
    if (process.env[variables.baseUrl ?? variables.key]) continue;
    try {
      const key = 'file' in source || 'command' in source ? ownToken(`models.${name}`, source, resolved, deadline) : undefined;
      if (key !== undefined) vars[variables.key] = key;
      if (variables.baseUrl && 'baseUrl' in source) vars[variables.baseUrl] = source.baseUrl;
    } catch (e) { unread[name] = (e as Error).message; }
  }
  return { vars, unread, named: sources.map(([name]) => name) };
}
// What a worker that runs open models gets of modelKeys, as its subagents may run on any route; nothing for any other agent. A key of its
// own model's route that is not read refuses the start.
export function workerModelKeys(worker: Worker): Record<string, string> {
  if (!runsOpenModels(worker.agent)) return {};
  const { vars, unread } = modelKeys(), why = unread[worker.model?.split('/')[0] as ModelRoute];
  if (why !== undefined) throw refusal(`refused start: ${why}`);
  return vars;
}
// The address the user config doc names in notify by key, read as a sandboxed worker's start reads its secrets (readSecret). doc is the file
// as it is, also one the loader refuses: the notice that polls fail must still go out. A sandbox it does not know runs no worker. An error
// names the key and never the address.
export function notifyAddress(key: 'ntfy' | 'heartbeat', source: unknown, doc: Record<string, unknown>): string {
  const refuse = (why: string) => new Error(why);
  if (!isSecret(source)) throw refuse(`notify.${key}: ${SECRET_RULE}`);
  const box = sandbox(SANDBOXES.includes(doc['sandbox'] as string) ? doc['sandbox'] as string : 'none');
  const folders = workerFolders(box, null, [], [], { repos: (doc['repos'] ?? {}) as Record<string, { path?: string }> });
  return readSecret(`notify.${key}`, source, folders, Date.now() + COMMAND_MS, refuse).toString('utf8').trim();
}
// app's rights and its installation on each of repos.
export const appRights = (app: ConfiguredApp, repos: string[]): AppRights => withKey(app, (key, ms) => appSync('rights', { ...key, repos }, ms));
// GitHub as app, with a token minted for repo alone: it opens the pull request of a branch the watcher pushed.
export function asApp(app: ConfiguredApp, repo: string): Pick<ReturnType<typeof github>, 'createPullRequest'> {
  const { token } = withKey(app, (key, ms) => appSync('mint', { ...key, ownerRepo: repo, permissions: { contents: 'read', pull_requests: 'write' } }, ms));
  const env = REPOSITORY_PROVIDERS['github']!.env.token(process.env['GH_HOST']);
  return github(runner({ env: () => ({ ...watcherEnv(), [env]: token }) }));
}

function readCredentials(box: SandboxProvider, own: AgentToken, repo: string, programs: string[], folders: string[], bound: string | undefined, refuse: (why: string) => Error): Credentials {
  let resolved: ReturnType<typeof resolveConfig>;
  // The repository's providers come from its entry in the user config's repos section, by origin's owner/repo; never from its project config.
  try { resolved = resolveConfig({ project: repo, skipProject: true, env: process.env }); } catch (e) { throw refuse(`the user config: ${(e as Error).message}`); }
  const gh = executable('gh');
  if (!gh) throw refuse('gh is in no absolute folder of PATH, and a sandboxed worker runs it');
  const { readable, writable } = workerFolders(box, repo, [...programs, gh], folders, resolved);
  const deadline = Date.now() + COMMANDS_MS;
  const secret = (key: string, source: Source) => readSecret(`workers.${key}`, source, { readable, writable }, deadline, refuse);
  const token = (key: string, source: Source) => {
    const value = secret(key, source).toString('utf8').trim();
    if (!TOKEN.test(value)) throw refuse(`workers.${key} gives no token: it is empty, or holds a space or a character no token has`);
    return value;
  };
  const value = token(own.key, resolved.workers[own.key]);
  // The signing key before the provider tokens: a slow App mint, on the same deadline, is then not blamed on workers.signingKey.
  const key = secret('signingKey', resolved.workers.signingKey);
  if (!unlockedKey(key)) throw refuse('workers.signingKey gives no SSH private key without a passphrase: make one with ssh-keygen -N \'\'');
  let app: App | undefined;
  // A provider's token from its source, or one a GitHub App mints for origin's repository alone, in this start's time for secrets.
  const providerToken = (name: string) => {
    const source = resolved.workers.tokens[name];
    if (!source || !('app' in source)) return token(`tokens.${name}`, source);
    const pem = secret(`tokens.${name}.app.key`, source.app.key).toString('utf8');
    const repository = appRepository(repo, resolved.providers.repository, deadline, (why) => refuse(`workers.tokens.${name}: ${why}`));
    if (bound !== undefined && !sameRepo(repository, bound)) throw refuse(`workers.tokens.${name}: origin now names ${repository}, and this job started on ${bound}: start a new worker`);
    try {
      const api = apiBase(process.env['GH_HOST'] || 'github.com');
      const minted = appSync('mint', { client: source.app.client, privateKeyPem: pem, api, ownerRepo: repository, permissions: APP_PERMISSIONS }, deadline - Date.now());
      app = { client: source.app.client, key: pem, api, repo: repository, expires: minted.expiresAt, proxy: Object.fromEntries(PROXY_VARS.flatMap((k) => (process.env[k] ? [[k, process.env[k]]] : []))) };
      return minted.token;
    } catch (e) { throw refuse(`workers.tokens.${name}: ${(e as Error).message}`); }
  };
  const providers = Object.fromEntries([...new Set(Object.values(resolved.providers))].map((name) => [name, providerToken(name)]));
  const tokens: Tokens = { agent: { env: own.env, value }, providers, ...(app ? { app: true as const } : {}) };
  // Through the owner's git config alone: no GIT_CONFIG_* variable this process inherited adds to it or replaces a file of it.
  const ownConfig = Object.fromEntries(Object.keys(process.env).filter((k) => k.startsWith('GIT_CONFIG')).map((k) => [k, undefined]));
  const config = (name: string) => {
    try { return hookFreeGit(repo, undefined, undefined, ownConfig)(...['config', name]).trim(); } catch (e) { if ((e as { status?: number }).status === 1) return ''; throw e; }
  };
  const [name, email] = [config('user.name'), config('user.email')];
  if (!name || !email) throw refuse(`git config user.name and user.email must be set for ${repo}: a sandboxed worker commits as that identity`);
  known = [tokens.agent.value, ...Object.values(tokens.providers)];
  return { tokens, key, git: { gh, name, email, provider: resolved.providers.repository, origin: links(resolved.providers.repository).origin() }, domains: resolved.sandboxDomains, network: resolved.sandboxNetwork, runtime: resolved.sandboxRuntime, writable, ...(app ? { app } : {}) };
}

// The tokens this process resolved, which no error it prints holds (main).
export let known: string[] = [];
// text with each of tokens replaced.
export const scrubbed = (text: string, tokens: string[]) => tokens.reduce((t, token) => t.replaceAll(token, '[token]'), text);

// The signing key, written once before run starts to signing/key in the job folder: outside the folders the sandbox writes, read-only,
// in a new folder and a new file, never through a link.
export function stageKey(dir: string, key: Buffer) {
  mkdirSync(join(dir, 'signing'), { mode: 0o700 });
  const fd = openSync(join(dir, 'signing', 'key'), constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o400);
  try { writeFileSync(fd, key); } finally { closeSync(fd); }
}

// The tokens and a GitHub App's renewal input of worker as launch hands them to its sandboxed runner (credentialsInput), from its JSON
// text. Input JSON.parse refuses leaves no tokens, which wrap refuses, and no error that quotes it.
export function tokensOf(text: string, worker: Worker): { tokens: Tokens | undefined; app: App | undefined } {
  type Input = { agent?: { value?: unknown } | null; providers?: unknown; mint?: Record<string, unknown> | null } | null;
  const read = ((): Input => { try { return JSON.parse(text || 'null') as Input; } catch { return null; } })();
  const providers = read?.providers;
  const strings = typeof providers === 'object' && providers !== null && !Array.isArray(providers) && Object.values(providers).every((v) => typeof v === 'string');
  const value = read?.agent?.value, own = agent(worker.agent).token;
  const m = read?.mint;
  const proxy = m?.['proxy'];
  const app = m && ['client', 'key', 'api', 'repo'].every((k) => typeof m[k] === 'string') && typeof m['expires'] === 'number' && typeof proxy === 'object' && proxy !== null && Object.values(proxy).every((v) => typeof v === 'string') ? m as App : undefined;
  return { tokens: own && typeof value === 'string' && strings ? { agent: { env: own.env, value }, providers: providers as Record<string, string>, ...(app ? { app: true as const } : {}) } : undefined, app };
}
// What a sandboxed runner gets of credentials, as JSON: its tokens and a GitHub App's renewal input (tokensOf reads it).
export const credentialsInput = (credentials: Credentials) => JSON.stringify({ ...credentials.tokens, ...(credentials.app ? { mint: credentials.app } : {}) });

// Renews a GitHub App's token while the runs go on: a tick every RENEW_TICK_MS, and one at once, mints a new token once RENEW_MS or
// less is left before app's expiry, one mint at a time. A new token joins hidden first, then replaces the github one in tokens, the
// object each later wrap gets, and in the job's token file, which the worker's gh reads (srt.mts writeAppToken), and moves the expiry.
// A failed mint adds one line to worker.log and waits for the next tick: the worker runs on, and its gh and git fail once the token
// expires. Returns the stop of the ticks, after which no mint writes.
export function renewal(app: App, dir: string, tokens: Tokens, hidden: string[]) {
  let busy = false, over = false;
  const abort = new AbortController();
  const tick = async () => {
    if (busy || over || Date.now() < app.expires - RENEW_MS) return;
    busy = true;
    try {
      const minted = await mintInChild({ client: app.client, privateKeyPem: app.key, api: app.api, ownerRepo: app.repo, permissions: APP_PERMISSIONS }, { ...process.env, ...app.proxy }, RENEW_CALL_MS, abort.signal);
      if (over) return;
      hidden.push(minted.token);
      tokens.providers['github'] = minted.token;
      writeAppToken(dir, minted.token);
      app.expires = minted.expiresAt;
    } catch (e) {
      if (!over) console.error(scrubbed(`${new Date().toISOString()} the GitHub App token was not renewed: ${(e as Error).message}; tried again in ${RENEW_TICK_MS / 1000} s`, hidden));
    } finally { busy = false; }
  };
  const timer = setInterval(() => void tick(), RENEW_TICK_MS);
  timer.unref();
  void tick();
  return () => { over = true; abort.abort(); clearInterval(timer); };
}
