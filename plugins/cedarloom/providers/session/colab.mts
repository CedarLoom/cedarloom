// The experimental colab session provider (docs/providers/colab.md, docs/providers/session.md): runs a routine worker job in one
// Google Colab GPU session (H100, else A100) through the Colab CLI (`colab`). Zero GitHub credentials ever enter the Colab VM:
// Step 1 mints a single-repository read-only GitHub App token on the host, clones/bundles the repository locally and uploads the
// bundle to the VM; Step 2 runs localhost-only vLLM + pinned OpenCode with zero GitHub credentials; Step 3 exports a git bundle
// from the VM (zero tokens) and pushes the branch and opens/reuses the PR from the host with a fresh single-repository write token.
// Usage: node colab.mts capabilities --agent <agent>
//   | start --repo <path> --branch <name> [--base <name>] [--merge <commit>] --brief-file <path> --agent <agent> [--model <model>] [--effort <level>] [--session-name <name>] [--keep-session]
//   | status <job> | stop <job> | cleanup <job> [--dry-run] [--salvage <folder>] | ensure-session <session> | stop-session <session>
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { createPrivateKey, randomBytes, randomUUID, sign } from 'node:crypto';
import { closeSync, constants, copyFileSync, existsSync, fstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, realpathSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { resolveConfig } from '../../core/config.mts';
import { gitProgram, hookFreeGit, program } from '../../core/git.mts';
import { help } from '../../core/help.mts';
import { stateFolder } from '../../core/state.mts';
import { AGENTS } from '../agent/contract.mts';
import { assertSafeUrl } from '../issues/http.mts';
import { githubLinks } from '../repository/github.mts';
import { watcherEnv } from '../../watcher/policy.mjs';
import { git, mergeArg, readJob, readResult, RESULT, running, startTime } from './plain.mts';
import type { Capabilities } from './run.mts';

const HTTP_HELPER = fileURLToPath(new URL('../issues/http.mts', import.meta.url));
const DIGITS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'] as const;

export const DEFAULT_MODEL = 'Qwen/Qwen3.8-27B-FP8';
export const OPENCODE_VERSION = '1.19.6';
const GPUS = ['H100', 'A100'];
// A Hugging Face repo id (<owner>/<repo>), validated before interpolation into VM code.
const REPO_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}\/[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/;
const OWNER_REPO = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?\/[A-Za-z0-9._-]{1,100}$/;
const SESSION_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const TOKEN_CHARS = /^[\x21-\x7e]{10,500}$/;
const HOST_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*(?::\d{1,5})?$/;
const COMMIT_SHA = /^[0-9a-f]{40}$/;
const MINUTE = 60_000;
const QUIET_SECONDS = 1800;
const AGENT_MS = 180 * MINUTE;
const STEP_MS = 10 * MINUTE;
const INSTALL_MS = 30 * MINUTE;
const MINT_CALL_MS = 15_000;
const SECRET_MAX = 64 << 10;
const STDOUT_MAX = 256 << 10;
const STDERR_MAX = 64 << 10;
const CONTEXT = 131_072;
const VLLM_PORT = 8000;
const SELF = fileURLToPath(import.meta.url);

export const COLAB_CAPABILITIES: Capabilities = {
  permissionMode: false,
  plugins: false,
  worktreesBesideClone: false,
  terminalCommand: false,
  needsYou: false,
  limit: false,
  link: false,
  account: false,
};

type SecretSource = { file: string } | { command: string[] };
export type GitHubAppSource = { app: { client: string; key: SecretSource } };

export type ColabJob = {
  job: string;
  session: string;
  colabConfig: string;
  repo: string;
  ownerRepo: string;
  originUrl: string;
  host: string;
  branch: string;
  base?: string;
  merge?: string;
  model: string;
  agent: string;
  gitUserName: string;
  gitUserEmail: string;
  pid: number;
  started: string;
  startedAt: string;
  status: 'running' | 'done' | 'failed' | 'stopped';
  reason?: string;
  endedAt?: string;
  keepSession?: boolean;
  reusedSession?: boolean;
  stopRequested?: boolean;
  completed?: boolean;
  pushed?: boolean;
  published?: boolean;
  teardownFailed?: string;
};

type SessionOwner = { job: string; pid: number; started: string };

const jobsRoot = (env: NodeJS.ProcessEnv = process.env) => join(stateFolder(env), 'session', 'colab');
const sharedSessionConfig = (root: string, session: string) => join(root, 'sessions', `${session}.json`);
const sharedSessionOwnerPath = (root: string, session: string) => join(root, 'sessions', `${session}.owner`);
const sanitizeLine = (text: string) => text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '?');

// Atomically writes a file using a unique temp path so concurrent writers never collide on a shared .tmp path.
function writeAtomic(path: string, text: string, mode = 0o600): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const temp = `${path}.${process.pid}.${randomUUID()}.tmp`;
  writeFileSync(temp, text, { mode });
  renameSync(temp, path);
}

function writeColabJob(root: string, job: ColabJob): void {
  writeAtomic(join(root, job.job, 'job.json'), JSON.stringify(job, null, 2));
}

function readSessionOwner(root: string, session: string): SessionOwner | null {
  const path = sharedSessionOwnerPath(root, session);
  if (!existsSync(path)) return null;
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as Partial<SessionOwner>;
    if (typeof parsed.job === 'string' && typeof parsed.pid === 'number' && typeof parsed.started === 'string') {
      return { job: parsed.job, pid: parsed.pid, started: parsed.started };
    }
  } catch { /* corrupt lock */ }
  return null;
}

function isOwnerAlive(root: string, owner: SessionOwner): boolean {
  if (owner.pid > 0 && owner.started !== '') return running({ pid: owner.pid, started: owner.started });
  try {
    const j = readJob<ColabJob>(root, owner.job);
    if (j.status !== 'running') return false;
    if (j.pid > 0 && j.started !== '') return running({ pid: j.pid, started: j.started });
    // Grace window while start() spawns run() for the owner.
    return Date.now() - Date.parse(j.startedAt) < 15_000;
  } catch {
    return false;
  }
}

// Atomically acquires exclusive ownership of a named shared session, reclaiming stale locks whose owner process exited.
function acquireSessionOwner(root: string, session: string, owner: SessionOwner): void {
  const path = sharedSessionOwnerPath(root, session);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      writeFileSync(path, JSON.stringify(owner), { flag: 'wx', mode: 0o600 });
      return;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      const existing = readSessionOwner(root, session);
      if (existing && existing.job === owner.job) {
        writeAtomic(path, JSON.stringify(owner));
        return;
      }
      if (existing && isOwnerAlive(root, existing)) {
        throw new Error(`colab: named session ${session} is already owned by active job ${existing.job}`);
      }
      try { unlinkSync(path); } catch { /* raced */ }
    }
  }
  throw new Error(`colab: could not acquire exclusive ownership of named session ${session}`);
}

function updateSessionOwner(root: string, session: string, owner: SessionOwner): void {
  const existing = readSessionOwner(root, session);
  if (!existing || existing.job === owner.job) {
    writeAtomic(sharedSessionOwnerPath(root, session), JSON.stringify(owner));
  }
}

function releaseSessionOwner(root: string, session: string, jobId: string): void {
  const existing = readSessionOwner(root, session);
  if (existing && existing.job === jobId) {
    try { unlinkSync(sharedSessionOwnerPath(root, session)); } catch { /* absent */ }
  }
}

function ownsSharedSession(root: string, session: string, jobId: string): boolean {
  const existing = readSessionOwner(root, session);
  return !existing || existing.job === jobId || !isOwnerAlive(root, existing);
}

// Scrubs raw tokens, base64 Basic credentials, RS256 JWTs and PEM private keys from any error string or log line.
export function scrubSecrets(text: string, secrets: string[] = []): string {
  let out = text.replace(/-----BEGIN [A-Z0-9 ]+PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]+PRIVATE KEY-----/g, '[redacted-key]');
  for (const s of secrets) {
    if (!s) continue;
    out = out.replaceAll(s, '[redacted]');
    const b64 = Buffer.from(`x-access-token:${s}`, 'utf8').toString('base64');
    out = out.replaceAll(b64, '[redacted]');
  }
  out = out.replace(/eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, '[redacted-jwt]');
  return out.replace(/ghs_[A-Za-z0-9_]+|ghp_[A-Za-z0-9_]+|github_pat_[A-Za-z0-9_]+/g, '[redacted]');
}

// Resolves a start --model value to a validated Hugging Face repo id. Strips an optional "colab/" prefix, refuses malformed
// "colab/<bad>" strings, and defaults to DEFAULT_MODEL when unset or when a non-Hugging-Face alias (such as "opus") is passed.
export function parseColabModel(raw: string | undefined): string {
  if (!raw) return DEFAULT_MODEL;
  if (raw.startsWith('colab/')) {
    const id = raw.slice('colab/'.length);
    if (!REPO_ID.test(id)) throw new Error(`colab: ${raw} is no Hugging Face repo id`);
    return id;
  }
  if (REPO_ID.test(raw)) return raw;
  if (raw.includes('/')) throw new Error(`colab: ${raw} is no Hugging Face repo id`);
  return DEFAULT_MODEL;
}

// Normalizes host and returns its GitHub REST API base (matching CedarLoom's GitHub host rules).
export function normalizeHost(host = 'github.com'): string {
  const name = host.toLowerCase().trim();
  if (!HOST_LABEL.test(name)) throw new Error('GH_HOST is no host name');
  if (name === 'www.github.com' || name === 'ssh.github.com') return 'github.com';
  return name;
}

export function apiBase(host = 'github.com'): string {
  const name = normalizeHost(host);
  return name === 'github.com' ? 'https://api.github.com' : name.endsWith('.ghe.com') ? `https://api.${name}` : `https://${name}/api/v3`;
}

// Refuses origin URLs that embed HTTP userinfo credentials (https://user:pass@host/...) so secrets never persist in job.json.
export function assertCleanOriginUrl(originUrl: string): void {
  if (/^https?:\/\//i.test(originUrl)) {
    let parsed: URL;
    try { parsed = new URL(originUrl); } catch { throw new Error('colab: origin URL is malformed'); }
    if (parsed.username || parsed.password) throw new Error('colab: origin URL embeds credentials; remove them from the remote URL');
  }
}

// Reads a SecretSource (file or command) with CedarLoom's secret hardening: O_NOFOLLOW, regular file, owner-only permissions
// (mode & 0o077 === 0), 64 KiB cap, minimal command env, ignored stderr, and sanitized error reporting.
export function readSecretSource(source: SecretSource, env: NodeJS.ProcessEnv): string {
  if ('file' in source) {
    let fd: number;
    try {
      fd = openSync(source.file, constants.O_RDONLY | constants.O_NONBLOCK | (constants.O_NOFOLLOW ?? 0));
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      throw new Error(`colab: cannot open GitHub App key file (${code === 'ELOOP' ? 'symlinks are refused' : code ?? 'open failed'})`);
    }
    try {
      const st = fstatSync(fd);
      if (!st.isFile()) throw new Error('colab: GitHub App key path must be a regular file');
      if (process.getuid && st.uid !== process.getuid()) throw new Error('colab: GitHub App key file is not owned by the current user');
      if (process.platform !== 'win32' && (st.mode & 0o077) !== 0) throw new Error('colab: GitHub App key file must not be group- or world-accessible (run chmod 600)');
      if (st.size > SECRET_MAX) throw new Error(`colab: GitHub App key file exceeds ${SECRET_MAX} bytes`);
      const buf = readFileSync(fd);
      if (buf.byteLength > SECRET_MAX) throw new Error(`colab: GitHub App key file exceeds ${SECRET_MAX} bytes`);
      return buf.toString('utf8').trim();
    } finally {
      closeSync(fd);
    }
  }
  const [cmd, ...args] = source.command;
  if (!cmd) throw new Error('colab: empty secret command');
  let realCmd: string;
  try { realCmd = realpathSync(cmd); } catch (e) { throw new Error(`colab: secret command cannot be found (${(e as NodeJS.ErrnoException).code ?? 'not found'})`); }
  const cleanEnv = Object.fromEntries(['PATH', 'HOME', 'USER', 'LANG'].flatMap((k) => (env[k] ? [[k, env[k]]] : [])));
  try {
    return execFileSync(realCmd, args, {
      env: cleanEnv,
      cwd: env['HOME'] || homedir(),
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: SECRET_MAX,
      timeout: 10_000,
      killSignal: 'SIGKILL',
      windowsHide: true,
    }).trim();
  } catch (e) {
    const code = (e as { code?: unknown; status?: unknown }).code ?? (e as { status?: unknown }).status ?? 'failed';
    throw new Error(`colab: GitHub App key command failed (${String(code)})`);
  }
}

// Signs an RS256 JWT for GitHub App authentication (iat -60s for clock drift, exp +540s within GitHub's 10m limit).
function appJwt(client: string, privateKeyPem: string): string {
  let key: ReturnType<typeof createPrivateKey>;
  try { key = createPrivateKey(privateKeyPem); } catch { throw new Error('colab: the GitHub App key is no private key'); }
  if (key.asymmetricKeyType !== 'rsa') throw new Error('colab: the GitHub App key is no RSA private key');
  const now = Math.floor(Date.now() / 1000);
  const part = (v: object) => Buffer.from(JSON.stringify(v)).toString('base64url');
  const signed = `${part({ alg: 'RS256', typ: 'JWT' })}.${part({ iat: now - 60, exp: now + 540, iss: client })}`;
  return `${signed}.${sign('sha256', Buffer.from(signed), key).toString('base64url')}`;
}

async function githubApiRequest(
  token: string,
  api: string,
  step: string,
  method: 'GET' | 'POST',
  path: string,
  expected: number,
  body?: object,
  signal?: AbortSignal,
): Promise<unknown> {
  const url = `${api}${path}`;
  assertSafeUrl(url);
  const payload = JSON.stringify({
    method,
    url,
    headers: {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      Authorization: `Bearer ${token}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  let out: { stdout: string; stderr: string };
  try {
    out = await execAsync(process.execPath, [HTTP_HELPER], {
      env: watcherEnv(),
      input: payload,
      timeout: MINT_CALL_MS,
      maxStdout: 4 << 20,
      ...(signal ? { signal } : {}),
    });
  } catch (e) {
    const code = (e as { code?: unknown }).code;
    throw new Error(`colab: ${step} at ${api} failed (${typeof code === 'string' ? code : (e as Error).name})`);
  }
  let res: { status: number; body?: string };
  try {
    res = JSON.parse(out.stdout) as { status: number; body?: string };
  } catch {
    throw new Error(`colab: ${step} answered no JSON`);
  }
  if (res.status !== expected) throw new Error(`colab: ${step} answered HTTP ${res.status}`);
  try {
    return JSON.parse(res.body ?? '');
  } catch {
    throw new Error(`colab: ${step} answered no JSON`);
  }
}

async function appRequest(jwt: string, api: string, step: string, path: string, expected: number, body?: object, signal?: AbortSignal): Promise<Record<string, unknown>> {
  const data = await githubApiRequest(jwt, api, step, body ? 'POST' : 'GET', path, expected, body, signal);
  if (typeof data !== 'object' || data === null || Array.isArray(data)) throw new Error(`colab: ${step} answered no JSON object`);
  return data as Record<string, unknown>;
}

// Mints a fresh single-repository GitHub App installation token with explicit permissions (contents: read for host clone, or
// contents: write + pull_requests: write for host push/PR), verifying expiry is 20 to 65 minutes ahead and checking
// repository_selection/permissions when returned.
export async function mintAppToken({
  client,
  privateKeyPem,
  api,
  ownerRepo,
  permissions,
  signal,
}: {
  client: string;
  privateKeyPem: string;
  api: string;
  ownerRepo: string;
  permissions: { contents: 'read' | 'write'; pull_requests?: 'write' };
  signal?: AbortSignal;
}): Promise<{ token: string; expiresAt: number }> {
  if (!OWNER_REPO.test(ownerRepo)) throw new Error(`colab: ${ownerRepo} is not a valid owner/repo`);
  const [owner, repo] = ownerRepo.split('/');
  if (!owner || !repo || repo === '.' || repo === '..') throw new Error(`colab: ${ownerRepo} is not owner/repo`);
  const jwt = appJwt(client, privateKeyPem);
  const inst = await appRequest(jwt, api, 'installation lookup', `/repos/${owner}/${repo}/installation`, 200, undefined, signal);
  const installationId = inst['id'];
  if (!Number.isSafeInteger(installationId) || (installationId as number) <= 0) throw new Error('colab: installation lookup answered no installation id');
  const minted = await appRequest(jwt, api, 'token request', `/app/installations/${installationId as number}/access_tokens`, 201, {
    repositories: [repo],
    permissions,
  }, signal);
  const token = minted['token'];
  const expiresAt = Date.parse(String(minted['expires_at'] ?? ''));
  if (typeof token !== 'string' || !TOKEN_CHARS.test(token)) throw new Error('colab: token request answered no valid token');
  if (!(expiresAt >= Date.now() + 20 * MINUTE && expiresAt <= Date.now() + 65 * MINUTE)) throw new Error('colab: token request answered an expires_at not 20 to 65 minutes ahead');
  if (minted['repository_selection'] !== undefined && minted['repository_selection'] !== 'selected') {
    throw new Error(`colab: token request was not scoped to selected repositories (${String(minted['repository_selection'])})`);
  }
  if (minted['permissions'] !== undefined) {
    const perms = minted['permissions'];
    if (typeof perms !== 'object' || perms === null || Array.isArray(perms)) throw new Error('colab: token request returned invalid permissions');
    const rec = perms as Record<string, unknown>;
    if (rec['contents'] !== permissions.contents) throw new Error('colab: token request returned unexpected contents permission');
    if (permissions.pull_requests && rec['pull_requests'] !== permissions.pull_requests) throw new Error('colab: token request returned unexpected pull_requests permission');
    if (!permissions.pull_requests && rec['pull_requests'] !== undefined) throw new Error('colab: read-only token unexpectedly included pull_requests permission');
  }
  return { token, expiresAt };
}

// Resolves the configured GitHub App credential from the user config; refuses file or unscoped command sources because colab
// requires separate single-repository read-only (host clone) and write (host push/PR) short-lived tokens.
export function resolveGitHubApp(env: NodeJS.ProcessEnv): GitHubAppSource {
  const cfg = resolveConfig({ project: null, env });
  const source = cfg.workers.tokens['github'];
  if (!source || !('app' in source)) {
    throw new Error('colab: workers.tokens.github must configure a GitHub App { "app": { "client", "key" } } so clone and push mint short-lived single-repository tokens');
  }
  return source;
}

// Prepends VM execution instructions to the worker brief so Step 2 (OpenCode, which holds no GitHub token) commits locally on
// branch and writes .cedarloom/result.json without attempting git push or gh pr create.
export function adaptBriefForVm(brief: string, branch: string): string {
  const note = [
    '## Colab VM environment',
    '',
    `You run inside a Colab GPU VM with no GitHub token. Commit your work locally on branch \`${branch}\` and write \`.cedarloom/result.json\` (\`summary\`, and \`question\`, \`reason\` or \`done\` when applicable).`,
    'Do not run `git push`, `gh`, host-only scripts, or devcontainer commands: after you exit, the host runner bundles your commits, pushes the branch, and opens or updates the pull request from the host.',
    '',
  ].join('\n');
  return `${note}${brief.trimEnd()}\n`;
}

function buildHostGitEnvs(env: NodeJS.ProcessEnv, token: string): { baseGitEnv: NodeJS.ProcessEnv; authGitEnv: NodeJS.ProcessEnv } {
  const b64 = Buffer.from(`x-access-token:${token}`, 'utf8').toString('base64');
  const cleanEnv: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined) continue;
    if (/^(?:GH_TOKEN|GITHUB_TOKEN|HTTP_PROXY|HTTPS_PROXY|ALL_PROXY|NO_PROXY|GIT_CONFIG.*|GIT_DIR|GIT_WORK_TREE|GIT_INDEX_FILE|GIT_OBJECT_DIRECTORY|GIT_ALTERNATE_OBJECT_DIRECTORIES|GIT_COMMON_DIR)$/i.test(k)) continue;
    cleanEnv[k] = v;
  }
  const baseGitEnv: NodeJS.ProcessEnv = {
    ...cleanEnv,
    GIT_TERMINAL_PROMPT: '0',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_COUNT: '4',
    GIT_CONFIG_KEY_0: 'core.hooksPath',
    GIT_CONFIG_VALUE_0: '/dev/null',
    GIT_CONFIG_KEY_1: 'core.fsmonitor',
    GIT_CONFIG_VALUE_1: 'false',
    GIT_CONFIG_KEY_2: 'protocol.ext.allow',
    GIT_CONFIG_VALUE_2: 'never',
    GIT_CONFIG_KEY_3: 'submodule.recurse',
    GIT_CONFIG_VALUE_3: 'false',
  };
  const authGitEnv: NodeJS.ProcessEnv = {
    ...baseGitEnv,
    GIT_CONFIG_COUNT: '5',
    GIT_CONFIG_KEY_4: 'http.extraheader',
    GIT_CONFIG_VALUE_4: `AUTHORIZATION: basic ${b64}`,
  };
  return { baseGitEnv, authGitEnv };
}

// Host-side Step 1: fetches the repository using the fresh single-repo read-only token and writes a self-contained git bundle
// holding refs/heads/<branch> (plus refs/cedarloom/merge if --merge was given). Zero tokens ever reach the Colab VM.
export function prepareInputBundle({
  ownerRepo,
  host,
  remoteUrl,
  branch,
  base,
  merge,
  readToken,
  bundlePath,
  env = process.env,
}: {
  ownerRepo: string;
  host: string;
  remoteUrl?: string;
  branch: string;
  base?: string | undefined;
  merge?: string | undefined;
  readToken: string;
  bundlePath: string;
  env?: NodeJS.ProcessEnv;
}): { startHead: string } {
  const gitBin = program('git', env['PATH']) ?? gitProgram();
  if (!gitBin) throw new Error('colab: git is not on PATH on the host');
  const targetRemote = remoteUrl ?? `https://${normalizeHost(host)}/${ownerRepo}.git`;
  const targetRef = base ?? branch;
  const { baseGitEnv, authGitEnv } = buildHostGitEnvs(env, readToken);
  const runGit = (cwd: string, args: string[], gitEnv: NodeJS.ProcessEnv) =>
    execFileSync(gitBin, args, { cwd, env: gitEnv, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: STEP_MS, killSignal: 'SIGKILL', maxBuffer: 1 << 24, windowsHide: true }).trim();

  const work = mkdtempSync(join(tmpdir(), 'cedarloom-colab-in-'));
  try {
    runGit(work, ['init', '--bare', '-q'], baseGitEnv);
    runGit(work, ['fetch', '--no-tags', targetRemote, `refs/heads/${targetRef}:refs/heads/${branch}`], authGitEnv);
    const startHead = runGit(work, ['rev-parse', `refs/heads/${branch}`], baseGitEnv);
    const bundleRefs = [`refs/heads/${branch}`];
    if (merge) {
      let hasMerge = false;
      try {
        runGit(work, ['cat-file', '-e', `${merge}^{commit}`], baseGitEnv);
        hasMerge = true;
      } catch { /* fetch merge commit explicitly below */ }
      if (!hasMerge) {
        runGit(work, ['fetch', '--no-tags', targetRemote, `${merge}:refs/cedarloom/merge`], authGitEnv);
      } else {
        runGit(work, ['update-ref', 'refs/cedarloom/merge', merge], baseGitEnv);
      }
      bundleRefs.push('refs/cedarloom/merge');
    }
    mkdirSync(dirname(bundlePath), { recursive: true, mode: 0o700 });
    runGit(work, ['bundle', 'create', bundlePath, ...bundleRefs], baseGitEnv);
    return { startHead };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

// VM Step 1 unpack script (ZERO tokens): clones /content/repo from the uploaded host bundle /content/cedarloom-in.bundle,
// checks out branch, strictly checks --merge against MERGE_HEAD, rejects symlinked .cedarloom paths, and records startHead.
export function vmUnpackBundleScript({ branch, merge }: { branch: string; merge?: string | undefined }): string {
  return [
    'import os, shutil, subprocess',
    'if "GH_TOKEN" in os.environ: raise RuntimeError("GH_TOKEN must not reach the VM")',
    'env = {k: v for k, v in os.environ.items() if k.upper() not in {"GH_TOKEN", "HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "NO_PROXY"}}',
    'env.update({"GIT_TERMINAL_PROMPT": "0", "GIT_CONFIG_NOSYSTEM": "1", "GIT_CONFIG_GLOBAL": "/dev/null", "GIT_CONFIG_COUNT": "4", "GIT_CONFIG_KEY_0": "core.hooksPath", "GIT_CONFIG_VALUE_0": "/dev/null", "GIT_CONFIG_KEY_1": "core.fsmonitor", "GIT_CONFIG_VALUE_1": "false", "GIT_CONFIG_KEY_2": "protocol.ext.allow", "GIT_CONFIG_VALUE_2": "never", "GIT_CONFIG_KEY_3": "submodule.recurse", "GIT_CONFIG_VALUE_3": "false"})',
    'shutil.rmtree("/content/repo", ignore_errors=True)',
    `r = subprocess.run(["git", "clone", "--no-tags", "--branch", ${JSON.stringify(branch)}, "/content/cedarloom-in.bundle", "/content/repo"], env=env, capture_output=True, text=True)`,
    'if r.returncode != 0: raise RuntimeError(f"git bundle clone failed with status {r.returncode}")',
    ...(merge ? [
      'mf = subprocess.run(["git", "-C", "/content/repo", "fetch", "--no-tags", "/content/cedarloom-in.bundle", "refs/cedarloom/merge:refs/cedarloom/merge"], env=env, capture_output=True, text=True)',
      'if mf.returncode != 0: raise RuntimeError(f"git bundle merge ref fetch failed with status {mf.returncode}")',
      `anc = subprocess.run(["git", "-C", "/content/repo", "merge-base", "--is-ancestor", ${JSON.stringify(merge)}, "HEAD"], env=env, capture_output=True, text=True)`,
      'if anc.returncode != 0:',
      `  r3 = subprocess.run(["git", "-C", "/content/repo", "merge", "--no-commit", "--no-ff", ${JSON.stringify(merge)}], env=env, capture_output=True, text=True)`,
      '  if r3.returncode == 1:',
      '    mh = subprocess.run(["git", "-C", "/content/repo", "rev-parse", "--verify", "--quiet", "MERGE_HEAD"], env=env, capture_output=True, text=True).stdout.strip()',
      `    if mh != ${JSON.stringify(merge)}: raise RuntimeError(f"git merge failed without matching MERGE_HEAD (got {mh or 'none'})")`,
      '  elif r3.returncode != 0:',
      '    raise RuntimeError(f"git merge failed with status {r3.returncode}")',
    ] : []),
    'try: os.remove("/content/cedarloom-in.bundle")',
    'except OSError: pass',
    'head = subprocess.run(["git", "-C", "/content/repo", "rev-parse", "HEAD"], env=env, capture_output=True, text=True, check=True).stdout.strip()',
    'open("/content/.cedarloom-start-head", "w").write(head + "\\n")',
    'cl_dir = "/content/repo/.cedarloom"',
    'if os.path.islink(cl_dir): raise RuntimeError("refused: repository .cedarloom is a symlink")',
    'os.makedirs(cl_dir, exist_ok=True)',
    'if os.path.islink(os.path.join(cl_dir, "brief.md")): raise RuntimeError("refused: repository .cedarloom/brief.md is a symlink")',
    'if os.path.islink(os.path.join(cl_dir, "result.json")): raise RuntimeError("refused: repository .cedarloom/result.json is a symlink")',
    'with open("/content/repo/.git/info/exclude", "a") as f:',
    '  f.write("\\n/.cedarloom/brief.md\\n/.cedarloom/result.json\\n")',
    '',
  ].join('\n');
}

// VM Step 2 script (agent): asserts GH_TOKEN is absent, refuses untrusted OpenCode config files case-insensitively across /,
// /content, /root and /content/repo, enforces pinned opencode-ai@${OPENCODE_VERSION} (installing into an isolated prefix if absent
// or mismatched), starts vLLM strictly on 127.0.0.1 with a random per-session API key and proxy env vars stripped (using
// ProxyHandler({}) for readiness checks), configures isolated OPENCODE_CONFIG_DIR and XDG_CONFIG_HOME with git commit identity,
// runs OpenCode, and tears down vLLM and ephemeral config in finally.
export function vmAgentScript({
  model,
  gitUserName,
  gitUserEmail,
  keepVllm = false,
}: {
  model: string;
  gitUserName: string;
  gitUserEmail: string;
  keepVllm?: boolean;
}): string {
  return [
    'import json, os, secrets, shutil, subprocess, time, urllib.request',
    'if "GH_TOKEN" in os.environ: raise RuntimeError("GH_TOKEN must not reach the agent step")',
    'FORBIDDEN = {".opencode", "opencode.json", "opencode.jsonc"}',
    'for base_dir in ("/", "/content", "/root", "/root/.config"):',
    '  if not os.path.isdir(base_dir): continue',
    '  for entry in os.listdir(base_dir):',
    '    if entry.lower() in FORBIDDEN or (base_dir == "/root/.config" and entry.lower() == "opencode"):',
    '      raise RuntimeError(f"refused: untrusted OpenCode config {os.path.join(base_dir, entry)}")',
    'for root, dirs, files in os.walk("/content/repo"):',
    '  if ".git" in dirs: dirs.remove(".git")',
    '  for name in dirs + files:',
    '    if name.lower() in FORBIDDEN: raise RuntimeError(f"refused: untrusted OpenCode config in repo ({os.path.join(root, name)})")',
    `PINNED_OC = ${JSON.stringify(OPENCODE_VERSION)}`,
    'oc_bin = shutil.which("opencode")',
    'oc_ok = False',
    'if oc_bin:',
    '  ver = subprocess.run([oc_bin, "--version"], capture_output=True, text=True)',
    '  if ver.returncode == 0 and PINNED_OC in (ver.stdout + ver.stderr): oc_ok = True',
    'if not oc_ok:',
    '  oc_prefix = "/tmp/cedarloom-oc-prefix"',
    '  os.makedirs(oc_prefix, mode=0o700, exist_ok=True)',
    '  r = subprocess.run(["npm", "install", "--prefix", oc_prefix, f"opencode-ai@{PINNED_OC}"], capture_output=True, text=True)',
    '  if r.returncode != 0: raise RuntimeError(f"opencode install failed with status {r.returncode}")',
    '  oc_bin = os.path.join(oc_prefix, "node_modules", ".bin", "opencode")',
    '  if not os.path.exists(oc_bin): raise RuntimeError("pinned opencode binary missing after install")',
    'api_key = secrets.token_hex(32)',
    'base_env = {k: v for k, v in os.environ.items() if k.upper() not in {"GH_TOKEN", "HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "NO_PROXY"}}',
    'cfg_dir = "/tmp/cedarloom-opencode"',
    'xdg_dir = "/tmp/cedarloom-xdg"',
    'shutil.rmtree(cfg_dir, ignore_errors=True)',
    'shutil.rmtree(xdg_dir, ignore_errors=True)',
    'os.makedirs(cfg_dir, mode=0o700, exist_ok=True)',
    'os.makedirs(xdg_dir, mode=0o700, exist_ok=True)',
    `vllm_cmd = ["vllm", "serve", ${JSON.stringify(model)}, "--host", "127.0.0.1", "--port", ${JSON.stringify(String(VLLM_PORT))}, "--api-key", api_key, "--max-model-len", ${JSON.stringify(String(CONTEXT))}, "--enable-auto-tool-choice", "--tool-call-parser", "qwen3_coder", "--reasoning-parser", "qwen3"]`,
    'vllm_log = open("/content/cedarloom-vllm.log", "w")',
    'server = subprocess.Popen(vllm_cmd, stdout=vllm_log, stderr=subprocess.STDOUT, env=base_env)',
    'no_proxy_opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))',
    'try:',
    '  ready = False',
    '  for _ in range(300):',
    '    if server.poll() is not None: raise RuntimeError(f"vllm serve exited with {server.returncode}")',
    '    try:',
    `      req = urllib.request.Request("http://127.0.0.1:${VLLM_PORT}/v1/models", headers={"Authorization": f"Bearer {api_key}"})`,
    '      with no_proxy_opener.open(req, timeout=2) as resp:',
    '        if resp.status == 200: ready = True; break',
    '    except Exception: time.sleep(2)',
    '  if not ready: raise RuntimeError("vllm serve did not become ready on 127.0.0.1")',
    `  oc_cfg = {"$schema": "https://opencode.ai/config.json", "permission": {"edit": "allow", "bash": "allow", "webfetch": "allow"}, "provider": {"openai-compatible": {"npm": "@ai-sdk/openai-compatible", "options": {"baseURL": "{env:OPENAI_COMPATIBLE_BASE_URL}", "apiKey": "{env:OPENAI_COMPATIBLE_API_KEY}"}, "models": {${JSON.stringify(model)}: {"name": ${JSON.stringify(model)}, "limit": {"context": ${CONTEXT}, "output": 16384}}}}}}`,
    '  with open(os.path.join(cfg_dir, "opencode.json"), "w") as f: json.dump(oc_cfg, f)',
    `  oc_env = {**base_env, "OPENCODE_CONFIG_DIR": cfg_dir, "XDG_CONFIG_HOME": xdg_dir, "OPENAI_COMPATIBLE_BASE_URL": "http://127.0.0.1:${VLLM_PORT}/v1", "OPENAI_COMPATIBLE_API_KEY": api_key, "GIT_AUTHOR_NAME": ${JSON.stringify(gitUserName)}, "GIT_AUTHOR_EMAIL": ${JSON.stringify(gitUserEmail)}, "GIT_COMMITTER_NAME": ${JSON.stringify(gitUserName)}, "GIT_COMMITTER_EMAIL": ${JSON.stringify(gitUserEmail)}, "GIT_CONFIG_NOSYSTEM": "1", "GIT_CONFIG_GLOBAL": "/dev/null", "GIT_CONFIG_COUNT": "2", "GIT_CONFIG_KEY_0": "core.hooksPath", "GIT_CONFIG_VALUE_0": "/dev/null", "GIT_CONFIG_KEY_1": "core.fsmonitor", "GIT_CONFIG_VALUE_1": "false"}`,
    '  with open("/content/cedarloom-run.log", "w") as logf:',
    `    proc = subprocess.Popen([oc_bin, "run", "--format", "json", "--model", ${JSON.stringify(`openai-compatible/${model}`)}, "Read .cedarloom/brief.md in this folder and do what it says."], cwd="/content/repo", env=oc_env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)`,
    '    for line in proc.stdout: logf.write(line); print(line, end="", flush=True)',
    '    rc = proc.wait()',
    '  if rc != 0: raise RuntimeError(f"opencode run exited with {rc}")',
    'finally:',
    '  shutil.rmtree(cfg_dir, ignore_errors=True)',
    '  shutil.rmtree(xdg_dir, ignore_errors=True)',
    ...(keepVllm ? [] : [
      '  server.terminate()',
      '  try: server.wait(timeout=15)',
      '  except Exception: server.kill()',
    ]),
    '  vllm_log.close()',
    '',
  ].join('\n');
}

// VM Step 3 bundle script (ZERO tokens): validates result.json is a non-symlink regular file with valid JSON (skipping push on
// question/reason/done), fails loudly on git errors instead of silently reporting no commits, and creates
// /content/cedarloom-out.bundle so the host pushes and opens the PR without ever sending a write token into the VM.
export const VM_BUNDLE_SCRIPT = [
  'import json, os, subprocess',
  'if "GH_TOKEN" in os.environ: raise RuntimeError("GH_TOKEN must not reach the bundle step")',
  'res_path = "/content/repo/.cedarloom/result.json"',
  'skip = False',
  'if os.path.lexists(res_path):',
  '  if os.path.islink(res_path) or not os.path.isfile(res_path): raise RuntimeError("refused: result.json is not a regular file")',
  '  try:',
  '    data = json.load(open(res_path))',
  '    if not isinstance(data, dict): raise RuntimeError("result.json is not a JSON object")',
  '    if data.get("question") is not None or data.get("reason") is not None or data.get("done") is not None: skip = True',
  '  except json.JSONDecodeError as e: raise RuntimeError(f"result.json is invalid JSON: {e}")',
  'if skip:',
  '  print("CEDARLOOM_BUNDLE=no")',
  'else:',
  '  if not os.path.exists("/content/.cedarloom-start-head"): raise RuntimeError("missing /content/.cedarloom-start-head")',
  '  start = open("/content/.cedarloom-start-head").read().strip()',
  '  if not start: raise RuntimeError("empty /content/.cedarloom-start-head")',
  '  git_env = {k: v for k, v in os.environ.items() if k != "GH_TOKEN"}',
  '  git_env.update({"GIT_CONFIG_NOSYSTEM": "1", "GIT_CONFIG_GLOBAL": "/dev/null", "GIT_CONFIG_COUNT": "3", "GIT_CONFIG_KEY_0": "core.hooksPath", "GIT_CONFIG_VALUE_0": "/dev/null", "GIT_CONFIG_KEY_1": "core.fsmonitor", "GIT_CONFIG_VALUE_1": "false", "GIT_CONFIG_KEY_2": "protocol.ext.allow", "GIT_CONFIG_VALUE_2": "never"})',
  '  r = subprocess.run(["git", "-C", "/content/repo", "rev-list", "--count", f"{start}..HEAD"], env=git_env, capture_output=True, text=True)',
  '  if r.returncode != 0 or not r.stdout.strip().isdigit(): raise RuntimeError(f"git rev-list failed with status {r.returncode}")',
  '  count = int(r.stdout.strip())',
  '  if count == 0:',
  '    print("CEDARLOOM_BUNDLE=no")',
  '  else:',
  '    hr = subprocess.run(["git", "-C", "/content/repo", "rev-parse", "HEAD"], env=git_env, capture_output=True, text=True)',
  '    if hr.returncode != 0 or not hr.stdout.strip(): raise RuntimeError(f"git rev-parse HEAD failed with status {hr.returncode}")',
  '    head = hr.stdout.strip()',
  '    b = subprocess.run(["git", "-C", "/content/repo", "bundle", "create", "/content/cedarloom-out.bundle", f"{start}..HEAD"], env=git_env, capture_output=True, text=True)',
  '    if b.returncode != 0: raise RuntimeError(f"git bundle create failed with status {b.returncode}")',
  '    print(f"CEDARLOOM_BUNDLE=yes {start} {head}")',
  '',
].join('\n');

// Host-side push and PR open/reuse from a downloaded VM git bundle, using a fresh single-repository write token that never
// entered the VM. Validates result.json contract before pushing, checks cancellation before push and before PR creation, and
// reconstructs canonical PR URLs before writing result.json.
export async function pushBundleAndOpenPr({
  bundlePath,
  localRepo,
  startHead,
  headSha,
  ownerRepo,
  host,
  api,
  remoteUrl,
  branch,
  base,
  writeToken,
  resultPath,
  env = process.env,
  signal,
  isStopped,
  onPushed,
}: {
  bundlePath: string;
  localRepo: string;
  startHead: string;
  headSha: string;
  ownerRepo: string;
  host: string;
  api: string;
  remoteUrl?: string;
  branch: string;
  base?: string | undefined;
  writeToken: string;
  resultPath: string;
  env?: NodeJS.ProcessEnv;
  signal?: AbortSignal;
  isStopped?: () => boolean;
  onPushed?: () => void;
}): Promise<string> {
  if (!COMMIT_SHA.test(startHead) || !COMMIT_SHA.test(headSha)) throw new Error('colab: bundle reported invalid commit SHA');
  const gitBin = program('git', env['PATH']) ?? gitProgram();
  if (!gitBin) throw new Error('colab: git is not on PATH on the host');
  const normHost = normalizeHost(host);
  const targetRemote = remoteUrl ?? `https://${normHost}/${ownerRepo}.git`;
  const canonicalOrigin = `https://${normHost}/${ownerRepo}.git`;

  // Validate result.json against readResult's contract BEFORE pushing or opening a PR so malformed fields fail early.
  let resultObj: Record<string, unknown> = {};
  if (existsSync(resultPath)) {
    readResult(dirname(dirname(resultPath)), () => canonicalOrigin);
    const parsed = JSON.parse(readFileSync(resultPath, 'utf8'));
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('colab: result.json is not a JSON object');
    resultObj = parsed as Record<string, unknown>;
  }

  if (signal?.aborted || isStopped?.()) throw new Error('interrupted before push');

  const { baseGitEnv, authGitEnv } = buildHostGitEnvs(env, writeToken);
  const runGit = (cwd: string, args: string[], gitEnv: NodeJS.ProcessEnv) =>
    execFileSync(gitBin, args, { cwd, env: gitEnv, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: STEP_MS, killSignal: 'SIGKILL', maxBuffer: 1 << 24, windowsHide: true }).trim();

  const work = mkdtempSync(join(tmpdir(), 'cedarloom-colab-push-'));
  let subject = '';
  let commitBody = '';
  try {
    runGit(work, ['init', '--bare', '-q'], baseGitEnv);
    // Seed prerequisite startHead from the local clone when present, else fetch it from remoteUrl with the write token.
    let seeded = false;
    if (existsSync(localRepo)) {
      try {
        runGit(work, ['fetch', '--no-tags', localRepo, `${startHead}:refs/heads/_cedarloom_base`], baseGitEnv);
        seeded = true;
      } catch { /* fallback to remote fetch below */ }
    }
    if (!seeded) {
      runGit(work, ['fetch', '--no-tags', targetRemote, `${startHead}:refs/heads/_cedarloom_base`], authGitEnv);
    }
    runGit(work, ['fetch', '--no-tags', bundlePath, `${headSha}:refs/heads/${branch}`], baseGitEnv);
    subject = runGit(work, ['log', '-1', '--format=%s', headSha], baseGitEnv) || `feat: ${branch}`;
    commitBody = runGit(work, ['log', '-1', '--format=%b', headSha], baseGitEnv);
    if (signal?.aborted || isStopped?.()) throw new Error('interrupted before push');
    runGit(work, ['push', targetRemote, `refs/heads/${branch}:refs/heads/${branch}`], authGitEnv);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  onPushed?.();

  if (signal?.aborted || isStopped?.()) throw new Error(`branch ${branch} was pushed before stop interrupted PR creation`);

  const [owner = ''] = ownerRepo.split('/');
  const queryParams: Record<string, string> = { state: 'open', head: `${owner}:${branch}` };
  if (base) queryParams['base'] = base;
  const query = new URLSearchParams(queryParams).toString();
  const existing = await githubApiRequest(writeToken, api, 'pull request lookup', 'GET', `/repos/${ownerRepo}/pulls?${query}`, 200, undefined, signal);

  const formatPositiveInt = (n: number): string => {
    let v = n;
    let out = '';
    while (v > 0) {
      out = `${DIGITS[v % 10]}${out}`;
      v = Math.floor(v / 10);
    }
    return out;
  };

  const parseCanonicalPrUrl = (raw: unknown): string => {
    if (typeof raw !== 'string') throw new Error('colab: pull request API answered no html_url');
    const m = /^https:\/\/([a-z0-9.-]+(?::\d+)?)\/([A-Za-z0-9._-]+\/[A-Za-z0-9._-]+)\/pull\/(\d+)$/i.exec(raw.trim());
    const num = m ? Number(m[3]) : 0;
    if (!m || normalizeHost(m[1]) !== normHost || (m[2] ?? '').toLowerCase() !== ownerRepo.toLowerCase() || !Number.isSafeInteger(num) || num <= 0) {
      throw new Error('colab: pull request API answered an unexpected html_url');
    }
    return `https://${normHost}/${ownerRepo}/pull/${formatPositiveInt(num)}`;
  };

  let prUrl = '';
  if (Array.isArray(existing) && existing.length > 0 && typeof (existing[0] as Record<string, unknown>)?.['html_url'] === 'string') {
    prUrl = parseCanonicalPrUrl((existing[0] as Record<string, unknown>)['html_url']);
  } else {
    if (signal?.aborted || isStopped?.()) throw new Error(`branch ${branch} was pushed before stop interrupted PR creation`);
    let targetBase = base;
    if (!targetBase) {
      const repoInfo = await githubApiRequest(writeToken, api, 'repository lookup', 'GET', `/repos/${ownerRepo}`, 200, undefined, signal) as Record<string, unknown>;
      targetBase = typeof repoInfo['default_branch'] === 'string' && repoInfo['default_branch'] ? repoInfo['default_branch'] : 'main';
    }
    const summaryText = typeof resultObj['summary'] === 'string' && resultObj['summary'].trim() ? resultObj['summary'].trim() : (commitBody || subject);
    const issueMatch = /^(?:feat|fix|chore|docs|refactor|test)\/(\d+)-/.exec(branch);
    const closes = issueMatch && !summaryText.includes(`#${issueMatch[1]}`) ? `\n\nCloses ${ownerRepo}#${issueMatch[1]}` : '';
    const created = await githubApiRequest(writeToken, api, 'pull request creation', 'POST', `/repos/${ownerRepo}/pulls`, 201, {
      title: subject,
      head: branch,
      base: targetBase,
      body: `${summaryText}${closes}\n\n<!-- cedarloom: agent -->`,
    }, signal) as Record<string, unknown>;
    prUrl = parseCanonicalPrUrl(created['html_url']);
  }

  resultObj['pr'] = prUrl;
  writeAtomic(resultPath, JSON.stringify(resultObj, null, 2));
  return prUrl;
}

const LEFT = 'the account\'s Colab sessions changed; colab sessions lists them, and colab stop -s <name or endpoint> or colab stop --all stops one this run left';
const failureLine = (e: unknown, secrets: string[]) => sanitizeLine(scrubSecrets(
  (e as { code?: unknown }).code === 'ETIMEDOUT' ? 'ran past its time limit' : String((e as { stderr?: unknown }).stderr || (e as Error).message).trim().split('\n').at(-1) ?? '',
  secrets,
));

// Removes google-colab-cli's local history log for session across HOME, XDG_CONFIG_HOME and configPath as defense-in-depth.
export function scrubLocalHistory(session: string, configPath: string, env: NodeJS.ProcessEnv): void {
  const home = env['HOME'] || homedir();
  const candidates = new Set<string>([
    join(home, '.config', 'colab-cli', 'history', `${session}.jsonl`),
    join(dirname(configPath), 'history', `${session}.jsonl`),
    join(dirname(configPath), '..', 'history', `${session}.jsonl`),
  ]);
  if (env['XDG_CONFIG_HOME']) {
    candidates.add(join(env['XDG_CONFIG_HOME'], 'colab-cli', 'history', `${session}.jsonl`));
  }
  for (const p of candidates) {
    try { unlinkSync(p); } catch { /* absent */ }
  }
}

// Appends chunk to tail-bounded buffer so host memory stays O(maxBytes) even for multi-hour agent streams.
function appendTail(current: string, chunk: string, maxBytes: number): string {
  const combined = current + chunk;
  return combined.length > maxBytes ? combined.slice(combined.length - maxBytes) : combined;
}

// Runs a subprocess asynchronously with timeout, abort-signal support, and bounded stdout/stderr memory retention.
function execAsync(
  file: string,
  args: string[],
  {
    env,
    input = '',
    timeout,
    signal,
    retainStdout = true,
    maxStdout = STDOUT_MAX,
    maxStderr = STDERR_MAX,
  }: {
    env: NodeJS.ProcessEnv;
    input?: string;
    timeout: number;
    signal?: AbortSignal;
    retainStdout?: boolean;
    maxStdout?: number;
    maxStderr?: number;
  },
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolvePromise, rejectPromise) => {
    if (signal?.aborted) { rejectPromise(new Error('interrupted by stop signal')); return; }
    const child: ChildProcess = spawn(file, args, { env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const finish = (err: Error | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      if (err) rejectPromise(err);
      else resolvePromise({ stdout, stderr });
    };
    const killHard = () => {
      try { child.kill('SIGTERM'); } catch { /* exited */ }
      setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* exited */ } }, 2_000).unref();
    };
    const onAbort = () => {
      killHard();
      finish(new Error('interrupted by stop signal'));
    };
    const timer = setTimeout(() => {
      killHard();
      const err = Object.assign(new Error('ran past its time limit'), { code: 'ETIMEDOUT', stderr });
      finish(err);
    }, timeout);
    signal?.addEventListener('abort', onAbort, { once: true });
    child.stdout?.on('data', (chunk: Buffer) => {
      if (retainStdout) stdout = appendTail(stdout, chunk.toString('utf8'), maxStdout);
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr = appendTail(stderr, chunk.toString('utf8'), maxStderr);
    });
    child.on('error', (err) => finish(err));
    child.on('close', (code) => {
      if (code === 0) finish(null);
      else finish(Object.assign(new Error(stderr.trim() || `exited with ${code}`), { status: code, stderr }));
    });
    if (child.stdin) {
      child.stdin.on('error', () => { /* ignore EPIPE if child exits early */ });
      child.stdin.end(input);
    }
  });
}

// Stops a Colab session via `colab stop -s <session>`, returning { ok: true } when stopped or explicitly not found, or
// { ok: false, error } so stop/cleanup never silently discard a running GPU session.
function stopColabSession(session: string, colabConfig: string | null, env: NodeJS.ProcessEnv, secrets: string[] = []): { ok: true } | { ok: false; error: string } {
  const file = program('colab', env['PATH']);
  if (!file) return { ok: false, error: `colab is not on PATH; stop session ${session} by hand` };
  const args = [...(colabConfig ? ['--config', colabConfig] : []), 'stop', '-s', session];
  try {
    execFileSync(file, args, { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 2 * MINUTE, killSignal: 'SIGKILL', windowsHide: true });
    return { ok: true };
  } catch (e) {
    const line = failureLine(e, secrets);
    if (/not found|no session|does not exist|already stopped/i.test(line)) return { ok: true };
    return { ok: false, error: `colab stop -s ${session} failed (${line}); run \`colab sessions\` and \`colab stop -s ${session}\` by hand` };
  } finally {
    scrubLocalHistory(session, colabConfig ?? join(env['HOME'] || homedir(), '.config', 'colab-cli', 'sessions.json'), env);
  }
}

// Executes the full Colab job lifecycle inside the detached runner: provision (H100 else A100), Step 1 host-side read-only clone
// + bundle upload + zero-token VM unpack, Step 2 localhost vLLM + pinned OpenCode with zero GitHub credentials (best-effort log
// and result.json download in finally), Step 3 zero-token VM bundle + host-side write-token push & PR, and guaranteed stop in
// finally (reporting teardown failures in job status).
export async function runColabJob(
  jobId: string,
  env: NodeJS.ProcessEnv = process.env,
  opts: { remoteUrl?: string; apiUrl?: string } = {},
): Promise<void> {
  const root = jobsRoot(env);
  const jobDir = join(root, jobId);
  const job = readJob<ColabJob>(root, jobId);
  const file = program('colab', env['PATH']);
  if (!file) throw new Error('colab: the Colab CLI is not on PATH; install google-colab-cli');
  const colabConfig = job.colabConfig || join(jobDir, 'colab', 'sessions.json');
  const sharedPath = sharedSessionConfig(root, job.session);
  const isShared = Boolean(job.keepSession) || colabConfig === sharedPath;
  mkdirSync(dirname(colabConfig), { recursive: true, mode: 0o700 });
  const secrets: string[] = [];

  // Record runner PID/start time immediately if still running so stop() can signal us even before start() returns.
  const myStarted = startTime(process.pid) ?? '';
  if (job.status === 'running' && (job.pid !== process.pid || !job.started)) {
    writeColabJob(root, { ...job, pid: process.pid, started: myStarted });
  }
  if (isShared) {
    updateSessionOwner(root, job.session, { job: jobId, pid: process.pid, started: myStarted });
  }

  const abort = new AbortController();
  let signalStop = false;
  const onSignal = () => {
    signalStop = true;
    abort.abort();
  };
  process.on('SIGINT', onSignal).on('SIGTERM', onSignal);

  const isStopped = () => {
    if (signalStop || abort.signal.aborted) return true;
    try { return Boolean(readJob<ColabJob>(root, jobId).stopRequested); } catch { return false; }
  };

  const call = (args: string[], ms: number, input = '', { useSignal = true, retainStdout = true } = {}) =>
    execAsync(file, ['--config', colabConfig, ...args], { env, input, timeout: ms, retainStdout, ...(useSignal ? { signal: abort.signal } : {}) }).then((r) => r.stdout);
  const colab = async (args: string[], ms: number, input = '', optsCall: { useSignal?: boolean; retainStdout?: boolean } = {}) => {
    try { return await call([args[0]!, '-s', job.session, ...args.slice(1)], ms, input, optsCall); } catch (e) { throw new Error(`colab ${args[0]}: ${failureLine(e, secrets)}`); }
  };
  const listing = async () => { try { return (await call(['sessions'], 2 * MINUTE, '', { useSignal: false })).trim(); } catch { return null; } };

  const resultPath = join(jobDir, RESULT);
  const downloadResultAtomically = async () => {
    const tmpResult = join(jobDir, `result.${process.pid}.${randomUUID()}.tmp`);
    try {
      await colab(['download', '/content/repo/.cedarloom/result.json', tmpResult], STEP_MS, '', { useSignal: false });
      mkdirSync(dirname(resultPath), { recursive: true, mode: 0o700 });
      renameSync(tmpResult, resultPath);
    } catch {
      try { unlinkSync(tmpResult); } catch { /* absent */ }
    }
  };

  let startedSession = Boolean(job.reusedSession);
  let succeeded = false;
  let before: string | null = null;
  const inBundlePath = join(jobDir, 'in.bundle');

  try {
    const appSource = resolveGitHubApp(env);
    const privateKeyPem = readSecretSource(appSource.app.key, env);
    secrets.push(privateKeyPem);
    const api = opts.apiUrl ?? apiBase(job.host);

    // Step 1a (host-side, read-only token): clone/fetch on host into a git bundle so ZERO GitHub tokens ever reach the VM.
    const readMint = await mintAppToken({ client: appSource.app.client, privateKeyPem, api, ownerRepo: job.ownerRepo, permissions: { contents: 'read' }, signal: abort.signal });
    secrets.push(readMint.token);
    prepareInputBundle({
      ownerRepo: job.ownerRepo,
      host: job.host,
      ...(opts.remoteUrl ? { remoteUrl: opts.remoteUrl } : {}),
      branch: job.branch,
      base: job.base,
      merge: job.merge,
      readToken: readMint.token,
      bundlePath: inBundlePath,
      env,
    });
    if (isStopped()) throw new Error('interrupted by stop signal');

    if (!job.reusedSession) {
      before = await listing();
      const errors: string[] = [];
      for (const gpu of GPUS) {
        try { await colab(['new', '--gpu', gpu], STEP_MS); } catch (e) {
          errors.push(`${gpu}: ${(e as Error).message}`);
          if (before === null || (await listing()) !== before) throw new Error(`colab: no session started (${errors.join('; ')}), and ${before === null ? 'colab sessions was unreadable before it' : LEFT}`);
          continue;
        }
        startedSession = true;
        break;
      }
      if (!startedSession) throw new Error(`colab: no session started (${errors.join('; ')})`);
    }

    // Step 1b (VM, ZERO tokens): upload host bundle and unpack /content/repo cleanly.
    try {
      await colab(['upload', inBundlePath, '/content/cedarloom-in.bundle'], STEP_MS);
    } finally {
      try { unlinkSync(inBundlePath); } catch { /* absent */ }
    }
    await colab(['exec', '--timeout', String(QUIET_SECONDS)], STEP_MS, vmUnpackBundleScript({ branch: job.branch, merge: job.merge }));

    // Upload adapted brief for Step 2.
    const brief = readFileSync(join(jobDir, 'brief.md'), 'utf8');
    const vmBrief = join(jobDir, 'vm-brief.md');
    writeFileSync(vmBrief, adaptBriefForVm(brief, job.branch), { mode: 0o600 });
    await colab(['upload', vmBrief, '/content/repo/.cedarloom/brief.md'], STEP_MS);

    // Step 2: localhost-only vLLM + pinned OpenCode with ZERO GitHub credentials; drain stdout to bound host RAM and download
    // logs/result.json on a best-effort basis in finally.
    await colab(['install', 'vllm>=0.19.0'], INSTALL_MS, '', { retainStdout: false });
    try {
      await colab(['exec', '--timeout', String(QUIET_SECONDS)], AGENT_MS, vmAgentScript({ model: job.model, gitUserName: job.gitUserName, gitUserEmail: job.gitUserEmail }), { retainStdout: false });
    } finally {
      try { await colab(['download', '/content/cedarloom-run.log', join(jobDir, 'run.log')], STEP_MS, '', { useSignal: false }); } catch { /* optional */ }
      try { await colab(['download', '/content/cedarloom-vllm.log', join(jobDir, 'vllm.log')], STEP_MS, '', { useSignal: false }); } catch { /* optional */ }
      await downloadResultAtomically();
    }

    if (isStopped()) throw new Error('interrupted by stop signal');

    // Step 3: zero-token VM bundle -> require explicit marker -> download to host -> validate result.json -> host-side write-token push and PR.
    const bundleOut = await colab(['exec', '--timeout', '180'], STEP_MS, VM_BUNDLE_SCRIPT);
    const yesMatch = /CEDARLOOM_BUNDLE=yes ([0-9a-f]{40}) ([0-9a-f]{40})/.exec(bundleOut);
    const noMatch = /CEDARLOOM_BUNDLE=no\b/.test(bundleOut);
    if (!yesMatch && !noMatch) {
      throw new Error('colab: bundle export step returned no CEDARLOOM_BUNDLE marker');
    }
    if (yesMatch) {
      const [, startHead = '', headSha = ''] = yesMatch;
      const bundlePath = join(jobDir, 'out.bundle');
      await colab(['download', '/content/cedarloom-out.bundle', bundlePath], STEP_MS);
      // Validate result.json BEFORE minting a write token or pushing.
      if (existsSync(resultPath)) {
        readResult(jobDir, () => job.originUrl);
      }
      if (isStopped()) throw new Error('interrupted before push');
      const writeMint = await mintAppToken({ client: appSource.app.client, privateKeyPem, api, ownerRepo: job.ownerRepo, permissions: { contents: 'write', pull_requests: 'write' }, signal: abort.signal });
      secrets.push(writeMint.token);
      if (isStopped()) throw new Error('interrupted before push');
      await pushBundleAndOpenPr({
        bundlePath,
        localRepo: job.repo,
        startHead,
        headSha,
        ownerRepo: job.ownerRepo,
        host: job.host,
        api,
        ...(opts.remoteUrl ? { remoteUrl: opts.remoteUrl } : {}),
        branch: job.branch,
        base: job.base,
        writeToken: writeMint.token,
        resultPath,
        env,
        signal: abort.signal,
        isStopped,
        onPushed: () => {
          const cur = readJob<ColabJob>(root, jobId);
          writeColabJob(root, { ...cur, pushed: true });
        },
      });
      try { unlinkSync(bundlePath); } catch { /* absent */ }
      const pub = readJob<ColabJob>(root, jobId);
      writeColabJob(root, { ...pub, published: true });
    }

    succeeded = true;
    const latest = readJob<ColabJob>(root, jobId);
    writeColabJob(root, { ...latest, completed: true, status: latest.stopRequested || signalStop ? 'stopped' : 'done', endedAt: new Date().toISOString() });
  } catch (e) {
    const reason = sanitizeLine(scrubSecrets((e as Error).message, secrets));
    const latest = readJob<ColabJob>(root, jobId);
    writeColabJob(root, { ...latest, status: latest.stopRequested || signalStop ? 'stopped' : 'failed', reason, endedAt: new Date().toISOString() });
  } finally {
    try { unlinkSync(inBundlePath); } catch { /* absent */ }
    scrubLocalHistory(job.session, colabConfig, env);
    let stopRequested = signalStop;
    try { stopRequested = stopRequested || Boolean(readJob<ColabJob>(root, jobId).stopRequested); } catch { /* ignore */ }
    const shouldKeep = Boolean(job.keepSession) && succeeded && !stopRequested;
    if (startedSession && !shouldKeep) {
      try {
        await colab(['stop'], 2 * MINUTE, '', { useSignal: false });
        if (isShared && existsSync(sharedPath)) {
          try { unlinkSync(sharedPath); } catch { /* ignore */ }
        }
      } catch (e) {
        const msg = `colab: could not stop session ${job.session} (${failureLine(e, secrets)})`;
        console.error(msg);
        try {
          const latest = readJob<ColabJob>(root, jobId);
          writeColabJob(root, { ...latest, teardownFailed: msg, reason: latest.reason ? `${latest.reason}; ${msg}` : msg });
        } catch { /* ignore */ }
      }
      if (before !== null && (await listing()) !== before) {
        console.error(`colab: after session ${job.session}, ${LEFT}`);
      }
    }
    if (isShared) releaseSessionOwner(root, job.session, jobId);
    process.off('SIGINT', onSignal).off('SIGTERM', onSignal);
  }
}

async function waitProcessExit(pid: number, started: string, ms: number): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (!running({ pid, started })) return true;
    await new Promise((r) => setTimeout(r, 150));
  }
  return !running({ pid, started });
}

function readGitIdentity(repoPath: string): { name: string; email: string } {
  const ownConfig = Object.fromEntries(Object.keys(process.env).filter((k) => k.startsWith('GIT_CONFIG')).map((k) => [k, undefined]));
  const readKey = (key: string) => {
    try { return hookFreeGit(repoPath, undefined, undefined, ownConfig)('config', key).trim(); } catch (e) { if ((e as { status?: number }).status === 1) return ''; throw e; }
  };
  const name = readKey('user.name');
  const email = readKey('user.email');
  if (!name || !email) throw new Error(`colab: git config user.name and user.email must be set for ${repoPath}`);
  return { name, email };
}

async function main(): Promise<number> {
  const [sub, ...rest] = process.argv.slice(2);
  const env = process.env;
  const root = jobsRoot(env);

  if (sub === 'capabilities') {
    const { values } = parseArgs({ args: rest, options: { agent: { type: 'string' } } });
    if (!values.agent || !(AGENTS as readonly string[]).includes(values.agent)) throw new Error(`usage: --agent must be one of ${AGENTS.join(', ')}`);
    console.log(JSON.stringify(COLAB_CAPABILITIES));
    return 0;
  }

  if (sub === 'start') {
    const { values } = parseArgs({
      args: rest,
      options: {
        repo: { type: 'string' },
        branch: { type: 'string' },
        base: { type: 'string' },
        merge: { type: 'string' },
        'brief-file': { type: 'string' },
        agent: { type: 'string' },
        model: { type: 'string' },
        effort: { type: 'string' },
        'permission-mode': { type: 'string' },
        'session-name': { type: 'string' },
        'keep-session': { type: 'boolean', default: false },
      },
    });
    if (!values.repo || !values.branch || !values['brief-file'] || !values.agent) throw new Error('usage: start --repo <path> --branch <name> --brief-file <path> --agent <agent>');
    if (!(AGENTS as readonly string[]).includes(values.agent)) throw new Error(`usage: --agent must be one of ${AGENTS.join(', ')}`);
    mergeArg(values.merge);
    if (values['session-name'] !== undefined && !SESSION_NAME.test(values['session-name'])) throw new Error('usage: --session-name is not a valid session name');
    const brief = readFileSync(resolve(values['brief-file']), 'utf8');
    if (!brief.trim()) throw new Error(`brief-empty: ${values['brief-file']} is empty`);
    const model = parseColabModel(values.model);
    const repoPath = resolve(values.repo);
    try { git(repoPath, 'check-ref-format', '--branch', values.branch); } catch { throw new Error('usage: --branch is not a valid branch name'); }
    if (values.base !== undefined) {
      try { git(repoPath, 'check-ref-format', '--branch', values.base); } catch { throw new Error('usage: --base is not a valid branch name'); }
    }
    const rawOriginUrl = git(repoPath, 'remote', 'get-url', 'origin');
    assertCleanOriginUrl(rawOriginUrl);
    const ownerRepo = githubLinks.parseRepository(rawOriginUrl);
    if (!ownerRepo || !OWNER_REPO.test(ownerRepo)) throw new Error(`colab: origin of ${repoPath} is not a GitHub repository`);
    const host = normalizeHost(env['GH_HOST'] || 'github.com');
    const originUrl = `https://${host}/${ownerRepo}.git`;
    apiBase(host);
    const identity = readGitIdentity(repoPath);
    if (!program('colab', env['PATH'])) throw new Error('colab: the Colab CLI is not on PATH; install google-colab-cli');
    resolveGitHubApp(env);

    const jobId = randomUUID();
    const session = values['session-name'] ?? `cedarloom-job-${randomBytes(4).toString('hex')}`;
    const jobDir = join(root, jobId);
    const isShared = Boolean(values['session-name'] || values['keep-session']);
    const colabConfig = isShared ? sharedSessionConfig(root, session) : join(jobDir, 'colab', 'sessions.json');
    if (isShared) {
      acquireSessionOwner(root, session, { job: jobId, pid: 0, started: '' });
    }
    const reusedSession = Boolean(values['session-name']) && existsSync(colabConfig);
    try {
      mkdirSync(jobDir, { recursive: true, mode: 0o700 });
      mkdirSync(dirname(colabConfig), { recursive: true, mode: 0o700 });
      writeFileSync(join(jobDir, 'brief.md'), brief, { mode: 0o600 });
      const record: ColabJob = {
        job: jobId,
        session,
        colabConfig,
        repo: repoPath,
        ownerRepo,
        originUrl,
        host,
        branch: values.branch,
        ...(values.base ? { base: values.base } : {}),
        ...(values.merge ? { merge: values.merge } : {}),
        model,
        agent: values.agent,
        gitUserName: identity.name,
        gitUserEmail: identity.email,
        pid: 0,
        started: '',
        startedAt: new Date().toISOString(),
        status: 'running',
        ...(values['keep-session'] ? { keepSession: true } : {}),
        ...(reusedSession ? { reusedSession: true } : {}),
      };
      writeColabJob(root, record);
      const runnerLogFd = openSync(join(jobDir, 'runner.log'), 'a', 0o600);
      let child: ChildProcess;
      try {
        child = spawn(process.execPath, [SELF, 'run', jobId], { detached: true, stdio: ['ignore', runnerLogFd, runnerLogFd], env, windowsHide: true });
      } finally {
        closeSync(runnerLogFd);
      }
      child.on('error', () => { /* runner spawn error handled via missing pid check below */ });
      if (child.pid === undefined) throw new Error('colab: could not spawn detached runner');
      child.unref();
      const pid = child.pid;
      const started = startTime(pid) ?? '';
      const current = readJob<ColabJob>(root, jobId);
      if (current.status === 'running' && current.pid === 0) {
        writeColabJob(root, { ...current, pid, started });
        if (isShared) updateSessionOwner(root, session, { job: jobId, pid, started });
      }
    } catch (e) {
      if (isShared) releaseSessionOwner(root, session, jobId);
      throw e;
    }
    console.log(JSON.stringify({ job: jobId, worktree: '', branch: values.branch }));
    return 0;
  }

  if (sub === 'run') {
    const [jobId] = rest;
    if (!jobId) throw new Error('usage: run <job>');
    await runColabJob(jobId, env);
    return 0;
  }

  if (sub === 'status') {
    const [jobId] = rest;
    if (!jobId) throw new Error('usage: status <job>');
    const job = readJob<ColabJob>(root, jobId);
    const alive = job.pid > 0 && job.started !== '' && running({ pid: job.pid, started: job.started });
    const jobDir = join(root, jobId);
    if (alive && job.status === 'running') {
      console.log(JSON.stringify({ job: job.job, status: 'running', worktree: '', branch: job.branch, result: null, session: null }));
      return 0;
    }
    let result: ReturnType<typeof readResult> = null;
    let parseError: string | undefined;
    try { result = readResult(jobDir, () => job.originUrl); } catch (e) { parseError = (e as Error).message; }
    if (parseError) {
      console.log(JSON.stringify({ job: job.job, status: 'failed', worktree: '', branch: job.branch, result: null, session: null, reason: parseError }));
      return 0;
    }
    // Expose failed GPU teardown even if PR publication succeeded, while preserving the result object.
    if (job.teardownFailed) {
      console.log(JSON.stringify({ job: job.job, status: 'failed', worktree: '', branch: job.branch, result, session: null, reason: job.teardownFailed }));
      return 0;
    }
    if (job.status === 'failed' || (!alive && job.status === 'running')) {
      console.log(JSON.stringify({ job: job.job, status: 'failed', worktree: '', branch: job.branch, result, session: null, reason: result?.reason ?? job.reason ?? 'colab runner ended without reporting' }));
      return 0;
    }
    // Do not report an interrupted run as done merely because OpenCode left a partial result.json before publication.
    if (job.status === 'stopped' && !job.completed) {
      console.log(JSON.stringify({ job: job.job, status: 'stopped', worktree: '', branch: job.branch, result, session: null, ...(job.reason ? { reason: job.reason } : {}) }));
      return 0;
    }
    if (result) {
      const finalStatus = result.reason ? 'failed' : 'done';
      console.log(JSON.stringify({ job: job.job, status: finalStatus, worktree: '', branch: job.branch, result, session: null, ...(result.reason ? { reason: result.reason } : {}) }));
      return 0;
    }
    if (job.status === 'stopped') {
      console.log(JSON.stringify({ job: job.job, status: 'stopped', worktree: '', branch: job.branch, result: null, session: null }));
      return 0;
    }
    console.log(JSON.stringify({ job: job.job, status: 'failed', worktree: '', branch: job.branch, result: null, session: null, reason: 'worker ended without a result file' }));
    return 0;
  }

  if (sub === 'stop') {
    const [jobId] = rest;
    if (!jobId) throw new Error('usage: stop <job>');
    const job = readJob<ColabJob>(root, jobId);
    const alive = job.pid > 0 && job.started !== '' && running({ pid: job.pid, started: job.started });
    writeColabJob(root, { ...job, stopRequested: true, status: 'stopped', endedAt: job.endedAt ?? new Date().toISOString() });
    if (alive) {
      try { process.kill(-job.pid, 'SIGTERM'); } catch { /* already gone */ }
      const exited = await waitProcessExit(job.pid, job.started, 10_000);
      if (!exited) {
        try { process.kill(-job.pid, 'SIGKILL'); } catch { /* already gone */ }
        await waitProcessExit(job.pid, job.started, 2_000);
      }
    }
    const colabConfig = job.colabConfig || join(root, jobId, 'colab', 'sessions.json');
    const sharedPath = sharedSessionConfig(root, job.session);
    const isShared = Boolean(job.keepSession) || colabConfig === sharedPath;
    if (!isShared || (alive && ownsSharedSession(root, job.session, jobId))) {
      const stopped = stopColabSession(job.session, existsSync(colabConfig) ? colabConfig : null, env);
      if (!stopped.ok) throw new Error(stopped.error);
      if (isShared) {
        if (existsSync(sharedPath)) { try { unlinkSync(sharedPath); } catch { /* ignore */ } }
        releaseSessionOwner(root, job.session, jobId);
      }
    }
    console.log(JSON.stringify(alive ? { job: job.job, stopped: true } : { job: job.job, stopped: false, reason: 'worker was not running' }));
    return 0;
  }

  if (sub === 'cleanup') {
    const { values, positionals } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: { 'dry-run': { type: 'boolean', default: false }, salvage: { type: 'string' } },
    });
    const [jobId] = positionals;
    if (!jobId) throw new Error('usage: cleanup <job> [--dry-run] [--salvage <folder>]');
    const job = readJob<ColabJob>(root, jobId);
    const jobDir = join(root, jobId);
    const alive = job.pid > 0 && job.started !== '' && running({ pid: job.pid, started: job.started });
    const bundlePath = join(jobDir, 'out.bundle');
    const hasUnpublishedBundle = !job.published && existsSync(bundlePath);

    if (values['dry-run']) {
      if (alive) {
        console.log(JSON.stringify({ job: job.job, removed: false, dryRun: true, reason: 'worker still running' }));
        return 1;
      }
      if (hasUnpublishedBundle) {
        console.log(JSON.stringify({ job: job.job, removed: false, dryRun: true, wouldRemove: false, salvage: true, reason: 'unpublished git bundle out.bundle' }));
        return 1;
      }
      console.log(JSON.stringify({ job: job.job, removed: false, dryRun: true, wouldRemove: true }));
      return 1;
    }
    if (alive) {
      console.log(JSON.stringify({ job: job.job, removed: false, reason: 'worker still running' }));
      return 1;
    }
    if (hasUnpublishedBundle) {
      if (!values.salvage) {
        console.log(JSON.stringify({ job: job.job, removed: false, salvage: true, reason: 'unpublished git bundle out.bundle' }));
        return 1;
      }
      const salvageDir = resolve(values.salvage);
      mkdirSync(salvageDir, { recursive: true, mode: 0o700 });
      copyFileSync(bundlePath, join(salvageDir, 'out.bundle'));
      const resFile = join(jobDir, RESULT);
      if (existsSync(resFile)) copyFileSync(resFile, join(salvageDir, 'result.json'));
    }
    const colabConfig = job.colabConfig || join(jobDir, 'colab', 'sessions.json');
    const isShared = Boolean(job.keepSession) || colabConfig === sharedSessionConfig(root, job.session);
    if (!isShared) {
      const stopped = stopColabSession(job.session, existsSync(colabConfig) ? colabConfig : null, env);
      if (!stopped.ok) throw new Error(stopped.error);
    }
    rmSync(jobDir, { recursive: true, force: true });
    console.log(JSON.stringify({ job: job.job, removed: true, containers: { stopped: [], removed: [], images: [], volumes: [], kept: [] } }));
    return 0;
  }

  if (sub === 'ensure-session') {
    const [session] = rest;
    if (!session || !SESSION_NAME.test(session)) throw new Error('usage: ensure-session <session>');
    const file = program('colab', env['PATH']);
    if (!file) throw new Error('colab: the Colab CLI is not on PATH; install google-colab-cli');
    resolveGitHubApp(env);
    const colabConfig = sharedSessionConfig(root, session);
    mkdirSync(dirname(colabConfig), { recursive: true, mode: 0o700 });
    const callSync = (args: string[], ms: number) =>
      execFileSync(file, ['--config', colabConfig, ...args], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: ms, killSignal: 'SIGKILL', maxBuffer: 1 << 24, windowsHide: true });
    const listingSync = () => { try { return callSync(['sessions'], 15_000).trim(); } catch { return null; } };
    const hasExactSession = (text: string, name: string) => text.split(/\r?\n/).some((line) => line.trim().split(/\s+/)[0] === name);
    if (existsSync(colabConfig)) {
      const current = listingSync();
      if (current === null) throw new Error(`colab: could not verify existing session ${session}; colab sessions failed`);
      if (hasExactSession(current, session)) {
        console.log(JSON.stringify({ session, ready: true, reused: true }));
        return 0;
      }
      try { unlinkSync(colabConfig); } catch { /* ignore */ }
    }
    const before = listingSync();
    const errors: string[] = [];
    for (const gpu of GPUS) {
      try {
        callSync(['new', '-s', session, '--gpu', gpu], 45_000);
        console.log(JSON.stringify({ session, ready: true, reused: false, gpu }));
        return 0;
      } catch (e) {
        errors.push(`${gpu}: ${failureLine(e, [])}`);
        if (before === null || listingSync() !== before) {
          throw new Error(`colab: no session started (${errors.join('; ')}), and ${before === null ? 'colab sessions was unreadable before it' : LEFT}`);
        }
      }
    }
    throw new Error(`colab: no session started (${errors.join('; ')})`);
  }

  if (sub === 'stop-session') {
    const [session, configPath] = rest;
    if (!session || !SESSION_NAME.test(session)) throw new Error('usage: stop-session <session> [<colab-config>]');
    const shared = sharedSessionConfig(root, session);
    const resolvedConfig = configPath ?? (existsSync(shared) ? shared : null);
    const stopped = stopColabSession(session, resolvedConfig, env);
    if (!stopped.ok) throw new Error(stopped.error);
    if (existsSync(shared)) { try { unlinkSync(shared); } catch { /* ignore */ } }
    const ownerPath = sharedSessionOwnerPath(root, session);
    if (existsSync(ownerPath)) { try { unlinkSync(ownerPath); } catch { /* ignore */ } }
    console.log(JSON.stringify({ session, stopped: true }));
    return 0;
  }

  throw new Error('usage: node colab.mts capabilities|start|status|stop|cleanup|ensure-session|stop-session ...');
}

const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(SELF); } catch { return false; } };
if (isMain() && !help(import.meta.url, process.argv.slice(2))) {
  main().then((code) => { process.exitCode = code; }, (e: unknown) => {
    console.error(sanitizeLine(scrubSecrets(e instanceof Error ? e.message : String(e))));
    process.exitCode = 2;
  });
}
