// Usage: node ext.mts add <git url> [--commit <sha>] | list [--json] | remove <id>
// User-scope extension store ($XDG_STATE_HOME/cedarloom/extensions/): fetches one pinned commit with hooks, submodules and filters
// off, checks cedarloom-extension.json from git's object database, records it as not approved, lists installed extensions, or
// removes one. Nothing from an extension runs here.
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { devNull } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gitProgram, hookFreeGit } from '../core/git.mts';
import { help } from '../core/help.mts';
import { withLock } from '../core/lock.mts';
import { stateFolder } from '../core/state.mts';
import { escaped, sh } from '../watcher/policy.mjs';
import { contributions, ID, isObject, manifestErrors } from './manifest.mts';

const USAGE = 'usage: cedarloom ext add <git url> [--commit <sha>] | list [--json] | remove <id>';
const COMMIT = /^[0-9a-fA-F]{40}$|^[0-9a-fA-F]{64}$/;
const FULL_SHA = /^[0-9a-f]{40}$|^[0-9a-f]{64}$/;
const UNSAFE_URL = /[\s\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
const SCP_URL = /^[A-Za-z0-9._][A-Za-z0-9._-]*@[A-Za-z0-9][A-Za-z0-9.-]*:[^\s]+$/;
const UNADVERTISED = /unadvertised object|not our ref|Server does not allow request|couldn't find remote ref|no such remote ref/i;
const MANIFEST_FILE = 'cedarloom-extension.json';
const MAX_MANIFEST_BYTES = 64 * 1024;
const GIT_TIMEOUT_MS = 300_000;
const LOCK_WAIT_MS = 10_000;

const REMOTE_CFG = [
  '-c', 'transfer.bundleURI=false',
  '-c', 'fetch.fsckObjects=true',
  '-c', 'transfer.fsckObjects=true',
  '-c', 'fetch.recurseSubmodules=false',
  '-c', 'maintenance.auto=false',
  '-c', 'gc.auto=0',
] as const;

const LOCAL_GIT_ENV = {
  GIT_CONFIG_GLOBAL: devNull,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_LFS_SKIP_SMUDGE: '1',
  LC_ALL: 'C',
};

type Scheme = 'https' | 'ssh' | 'file';

type ExtensionRecord = {
  source: string;
  commit: string;
  approved: boolean;
  added: string;
  manifest: Record<string, unknown>;
};

class CliError extends Error {
  readonly code: number;
  constructor(message: string, code: number) {
    super(message);
    this.code = code;
  }
}

function usage(message: string): never { throw new CliError(message, 2); }
function fail(message: string): never { throw new CliError(message, 1); }

// Validates a git remote URL and returns its protocol scheme for GIT_ALLOW_PROTOCOL, or null.
function parseUrl(raw: string): { url: string; scheme: Scheme } | null {
  if (!raw || raw.includes('\\') || UNSAFE_URL.test(raw)) return null;
  if (/^(?:https|ssh|file):\/\//.test(raw)) {
    let parsed: URL;
    try { parsed = new URL(raw); } catch { return null; }
    if (parsed.protocol === 'https:') {
      if (!parsed.hostname || parsed.hostname.startsWith('-') || parsed.username || parsed.password) return null;
      return { url: raw, scheme: 'https' };
    }
    if (parsed.protocol === 'ssh:') {
      // Git scans for / (not ? or #) to end ssh:// authority, so reject ? and # to prevent authority differential bypasses.
      if (raw.includes('?') || raw.includes('#') || parsed.search || parsed.hash || parsed.pathname.length <= 1) return null;
      if (!parsed.hostname || parsed.hostname.startsWith('-') || parsed.hostname.includes('%') || parsed.password || parsed.username.startsWith('-') || parsed.username.includes('%')) return null;
      return { url: raw, scheme: 'ssh' };
    }
    if (parsed.protocol === 'file:') {
      if ((parsed.hostname !== '' && parsed.hostname !== 'localhost') || parsed.username || parsed.password || parsed.pathname.length <= 1) return null;
      return { url: raw, scheme: 'file' };
    }
    return null;
  }
  if (SCP_URL.test(raw) && !raw.includes('::')) return { url: raw, scheme: 'ssh' };
  return null;
}

const storeDir = () => join(stateFolder(), 'extensions');
const recordsPath = (store: string) => join(store, 'extensions.json');
const lockPath = (store: string) => join(store, 'extensions.lock');

function gitStderr(error: unknown): string {
  const err = error as { stderr?: unknown; message?: unknown };
  const text = Buffer.isBuffer(err.stderr) ? err.stderr.toString('utf8') : typeof err.stderr === 'string' && err.stderr.trim() ? err.stderr : String(err.message ?? error);
  return escaped(text.trim());
}

function readRecords(store: string): Record<string, ExtensionRecord> {
  let raw: string;
  try {
    raw = readFileSync(recordsPath(store), 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw e;
  }
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch (e) { fail(`extensions.json: invalid JSON: ${escaped((e as Error).message)}`); }
  if (!isObject(parsed)) fail('extensions.json: must be a JSON object');
  return parsed as Record<string, ExtensionRecord>;
}

function writeRecords(store: string, records: Record<string, ExtensionRecord>): void {
  const file = recordsPath(store);
  const tmp = `${file}.${randomUUID()}.tmp`;
  try {
    writeFileSync(tmp, `${JSON.stringify(records, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
    renameSync(tmp, file);
  } finally {
    rmSync(tmp, { force: true });
  }
}

function parseAddArgs(args: string[]): { url: string; scheme: Scheme; commit?: string } {
  let rawUrl: string | undefined;
  let commit: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? '';
    if (arg === '--commit') {
      const value = args[++i];
      if (commit !== undefined || !value || !COMMIT.test(value)) usage('ext add: --commit must be a full 40- or 64-character hex commit id');
      commit = value.toLowerCase();
    } else if (arg.startsWith('-')) {
      usage(USAGE);
    } else if (rawUrl === undefined) {
      rawUrl = arg;
    } else {
      usage(USAGE);
    }
  }
  if (rawUrl === undefined) usage(USAGE);
  const parsed = parseUrl(rawUrl);
  if (!parsed) usage(`ext add: invalid git URL: ${escaped(rawUrl)}`);
  return commit === undefined ? parsed : { ...parsed, commit };
}

function addExtension(args: string[]): void {
  const { url, scheme, commit: given } = parseAddArgs(args);
  const git = gitProgram();
  if (!git) fail('git is in no absolute folder of PATH');
  const store = storeDir();
  mkdirSync(store, { recursive: true, mode: 0o700 });
  const staging = mkdtempSync(join(store, '.add-'));
  try {
    const remoteGit = hookFreeGit(staging, git, GIT_TIMEOUT_MS, { GIT_ALLOW_PROTOCOL: scheme, GIT_LFS_SKIP_SMUDGE: '1', GIT_CEILING_DIRECTORIES: store });
    const localGit = hookFreeGit(staging, git, GIT_TIMEOUT_MS, { GIT_CONFIG_GLOBAL: devNull, GIT_CONFIG_NOSYSTEM: '1', GIT_LFS_SKIP_SMUDGE: '1' });

    let commit = given;
    if (!commit) {
      let out: string;
      try {
        out = remoteGit(...REMOTE_CFG, 'ls-remote', '--', url, 'HEAD');
      } catch (e) {
        fail(`git ls-remote failed: ${gitStderr(e)}`);
      }
      const line = out.split(/\r?\n/).find((l) => l.endsWith('\tHEAD'));
      const sha = line?.split('\t')[0]?.toLowerCase() ?? '';
      if (!FULL_SHA.test(sha)) fail(`remote HEAD not found at ${escaped(url)}`);
      commit = sha;
    }

    try {
      sh(staging, git, ['init', '-q', '--template=', `--object-format=${commit.length === 64 ? 'sha256' : 'sha1'}`], GIT_TIMEOUT_MS, LOCAL_GIT_ENV);
    } catch (e) {
      fail(`git init failed: ${gitStderr(e)}`);
    }

    try {
      remoteGit(...REMOTE_CFG, 'fetch', '--depth', '1', '--no-tags', '--no-recurse-submodules', '--', url, commit);
    } catch (e) {
      const detail = gitStderr(e);
      if (!UNADVERTISED.test(detail)) fail(`git fetch failed: ${detail}`);
      try {
        remoteGit(...REMOTE_CFG, 'fetch', '--no-tags', '--no-recurse-submodules', '--', url, 'HEAD');
      } catch (fallbackError) {
        fail(`git fetch failed: ${gitStderr(fallbackError)}`);
      }
    }

    let verified: string;
    try {
      verified = localGit('rev-parse', '--verify', '--end-of-options', `${commit}^{commit}`).trim().toLowerCase();
    } catch (e) {
      fail(`commit ${commit} not found: ${gitStderr(e)}`);
    }
    if (verified !== commit) fail(`commit ${commit} resolved to ${escaped(verified)}`);

    let tree: string;
    try {
      tree = localGit('ls-tree', commit, '--', MANIFEST_FILE).trim();
    } catch (e) {
      fail(`cannot read ${MANIFEST_FILE}: ${gitStderr(e)}`);
    }
    const match = /^(100644|100755) blob ([0-9a-f]{40}|[0-9a-f]{64})\tcedarloom-extension\.json$/.exec(tree);
    if (!match) fail(`${MANIFEST_FILE}: must be a regular file at the repository root (not missing or a symbolic link)`);
    const oid = match[2]!;

    let sizeText: string;
    try {
      sizeText = localGit('cat-file', '-s', oid).trim();
    } catch (e) {
      fail(`cannot read ${MANIFEST_FILE} size: ${gitStderr(e)}`);
    }
    const size = Number(sizeText);
    if (!Number.isSafeInteger(size) || size < 0 || size > MAX_MANIFEST_BYTES) fail(`${MANIFEST_FILE}: larger than ${MAX_MANIFEST_BYTES} bytes`);

    let rawManifest: string;
    try {
      rawManifest = localGit('cat-file', 'blob', oid);
    } catch (e) {
      fail(`cannot read ${MANIFEST_FILE}: ${gitStderr(e)}`);
    }

    let parsed: unknown;
    try { parsed = JSON.parse(rawManifest); } catch (e) { fail(`${MANIFEST_FILE}: invalid JSON: ${escaped((e as Error).message)}`); }
    const errors = manifestErrors(parsed);
    if (errors.length) fail(`${MANIFEST_FILE}:\n${errors.map((err) => `  ${err}`).join('\n')}`);
    const manifest = parsed as Record<string, unknown>;
    const id = manifest['id'] as string;
    const version = manifest['version'] as string;

    try {
      localGit('checkout', '-q', '--detach', commit);
    } catch (e) {
      fail(`git checkout failed: ${gitStderr(e)}`);
    }

    withLock(lockPath(store), () => {
      const records = readRecords(store);
      const existsInStore = readdirSync(store).some((e) => e.toLowerCase() === id);
      if (Object.hasOwn(records, id) || existsInStore) fail(`${id} is in the store already; ext remove ${id} first`);
      const dest = join(store, id);
      renameSync(staging, dest);
      const record: ExtensionRecord = { source: url, commit, approved: false, added: new Date().toISOString(), manifest };
      try {
        writeRecords(store, { ...records, [id]: record });
      } catch (e) {
        rmSync(dest, { recursive: true, force: true });
        throw e;
      }
    }, LOCK_WAIT_MS);

    console.log(`${escaped(id)} ${escaped(version)} at ${commit} from ${escaped(url)}: added, not approved; nothing of it runs until it is approved`);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

function listExtensions(args: string[]): void {
  if (args.length > 1 || (args.length === 1 && args[0] !== '--json')) usage('ext list [--json]');
  const json = args[0] === '--json';
  const records = readRecords(storeDir());
  const rows = Object.keys(records)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    .map((id) => {
      const rec = isObject(records[id]) ? (records[id] as Record<string, unknown>) : {};
      const manifestVal = Object.hasOwn(rec, 'manifest') ? rec['manifest'] : undefined;
      const manifest = isObject(manifestVal) ? manifestVal : {};
      const versionVal = Object.hasOwn(manifest, 'version') ? manifest['version'] : undefined;
      const sourceVal = Object.hasOwn(rec, 'source') ? rec['source'] : undefined;
      const commitVal = Object.hasOwn(rec, 'commit') ? rec['commit'] : undefined;
      const approvedVal = Object.hasOwn(rec, 'approved') ? rec['approved'] : undefined;
      return {
        id,
        version: typeof versionVal === 'string' ? versionVal : '',
        source: typeof sourceVal === 'string' ? sourceVal : '',
        commit: typeof commitVal === 'string' ? commitVal : '',
        approved: approvedVal === true,
        contributions: contributions(manifest),
      };
    });
  if (json) {
    console.log(JSON.stringify(rows, null, 2));
    return;
  }
  if (!rows.length) {
    console.log('No extensions.');
    return;
  }
  for (const row of rows) {
    console.log(`${escaped(row.id)} ${escaped(row.version)} ${escaped(row.commit)} ${row.approved ? 'approved' : 'not approved'} ${escaped(row.source)}`);
    const parts = Object.entries(row.contributions).map(([point, names]) => `${point}: ${names.map((n) => escaped(n)).join(', ')}`);
    if (parts.length) console.log(`  ${parts.join('; ')}`);
  }
}

function removeExtension(args: string[]): void {
  if (args.length !== 1) usage('ext remove <id>');
  const id = args[0]!;
  if (!ID.test(id)) usage(`ext remove: invalid extension id: ${escaped(id)}`);
  const store = storeDir();
  try {
    readdirSync(store);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') fail(`${id} is not in the store`);
    throw e;
  }
  withLock(lockPath(store), () => {
    const records = readRecords(store);
    const hasRecord = Object.hasOwn(records, id);
    const folder = readdirSync(store).find((e) => e.toLowerCase() === id);
    if (!hasRecord && !folder) fail(`${id} is not in the store`);
    if (hasRecord) {
      delete records[id];
      writeRecords(store, records);
    }
    if (folder) rmSync(join(store, folder), { recursive: true, force: true });
  }, LOCK_WAIT_MS);
  console.log(`Removed ${id}.`);
}

function main(argv: string[]): void {
  const [sub, ...rest] = argv;
  if (sub === 'add') addExtension(rest);
  else if (sub === 'list') listExtensions(rest);
  else if (sub === 'remove') removeExtension(rest);
  else usage(USAGE);
}

const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain() && !help(import.meta.url, process.argv.slice(2))) {
  try {
    main(process.argv.slice(2));
  } catch (error: unknown) {
    if (error instanceof CliError) {
      console.error(error.message);
      process.exitCode = error.code;
    } else {
      console.error(escaped(error instanceof Error ? error.message : String(error)));
      process.exitCode = 1;
    }
  }
}
