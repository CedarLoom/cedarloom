// Usage: node ext.mts add <git url | catalog id> [--commit <sha>] | list [--json] [--catalog] | approve <id> [--yes | --confirm <id>] | update <id> [--commit <sha>] | set <id> <key> <value> | grant <id> <action> [--commit <sha>] | revoke <id> <action> | run <id> <command> [--commit <sha>] [--row <json>] [--input <json>] [--confirm] [--json] | run <id> <check> --point <point> (JSON on stdin) | view <id> <view> [--json] | remove <id>
// User-scope extension store ($XDG_STATE_HOME/cedarloom/extensions/): fetches one pinned commit with hooks, submodules and filters
// off, checks cedarloom-extension.json from git's object database, records it as not approved, lists installed or catalog
// extensions, approves an extension after showing its source, commit, catalog status and contributions, updates an extension
// (clearing approval and grants when changed), stores schema-checked settings, grants or revokes running an action from the app
// without asking (grants.json), runs an approved extension command or action with a scrubbed
// environment, timeout, output cap and schema check, or a check at a flow point (core/point-step.mts), prints a view's data (views.mts),
// or removes one. Only ext run and ext view execute extension code.
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { devNull } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { text } from 'node:stream/consumers';
import { fileURLToPath } from 'node:url';
import { gitProgram, hookFreeGit } from '../core/git.mts';
import { POINTS, type PointName } from '../core/flow.mts';
import { help } from '../core/help.mts';
import { withLock } from '../core/lock.mts';
import { stateFolder } from '../core/state.mts';
import { escaped, sh } from '../core/policy.mts';
import { catalogStatus, DEFAULT_CATALOG, loadCatalog } from './catalog.mts';
import { contributions, FULL_SHA, ID, isObject, manifestErrors, NAME, parseUrl, type Scheme } from './manifest.mts';
import { escapeLines, runExtensionCommand, safeJson } from './run.mts';
import { forgetViews, hasKeptViews, viewData } from './views.mts';
import { hasNonFiniteNumber, hasSecretSchema, schemaErrors, validateSchema } from './schema.mts';
import { MAX_JSON_FILE_BYTES, readRegularJsonFile, storeLock, verifyStoreDir } from './verify.mts';

const USAGE = 'usage: cedarloom ext add <git url | catalog id> [--commit <sha>] | list [--json] [--catalog] | approve <id> [--yes | --confirm <id>] | update <id> [--commit <sha>] | set <id> <key> <value> | grant <id> <action> [--commit <sha>] | revoke <id> <action> | run <id> <command> [--commit <sha>] [--row <json>] [--input <json>] [--confirm] [--json] | run <id> <check> --point <point> (JSON on stdin) | view <id> <view> [--json] | remove <id>';
const VIEW_USAGE = 'ext view <id> <view> [--json]';
const COMMIT = /^[0-9a-fA-F]{40}$|^[0-9a-fA-F]{64}$/;
const UNADVERTISED = /unadvertised object|not our ref|Server does not allow request|couldn't find remote ref|no such remote ref/i;
const MANIFEST_FILE = 'cedarloom-extension.json';
const MAX_MANIFEST_BYTES = 64 * 1024;
const GIT_TIMEOUT_MS = 300_000;
// A view's run holds the store lock up to its 30 s timeout (views.mts), so a change waits that long and more.
const LOCK_WAIT_MS = 45_000;

// NO_FSCK_CFG for the source-ref fetch, whose objects are thrown away (onSourceRef); REMOTE_CFG for every other remote call.
const NO_FSCK_CFG = [
  '-c', 'transfer.bundleURI=false',
  '-c', 'fetch.recurseSubmodules=false',
  '-c', 'maintenance.auto=false',
  '-c', 'gc.auto=0',
] as const;
const REMOTE_CFG = [...NO_FSCK_CFG, '-c', 'fetch.fsckObjects=true', '-c', 'transfer.fsckObjects=true'] as const;

const LOCAL_GIT_ENV = {
  GIT_CONFIG_GLOBAL: devNull,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_LFS_SKIP_SMUDGE: '1',
  LC_ALL: 'C',
};

export type ExtOptions = {
  catalogFile?: string;
  stdin?: NodeJS.ReadableStream;
  stdout?: (s: string) => void;
  stderr?: (s: string) => void;
  isTTY?: boolean;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  maxOutputBytes?: number;
};

type Runtime = {
  catalogFile: string;
  stdin: NodeJS.ReadableStream;
  stdout: (s: string) => void;
  stderr: (s: string) => void;
  isTTY: boolean;
  env: NodeJS.ProcessEnv;
  timeoutMs?: number;
  maxOutputBytes?: number;
};

type ExtensionRecord = {
  source: string;
  commit: string;
  approved: boolean;
  approvedAt?: string;
  approvedCommit?: string;
  added: string;
  updated?: string;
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

const own = (o: Record<string, unknown>, key: string): unknown => (Object.hasOwn(o, key) ? o[key] : undefined);
const storeDir = (env: NodeJS.ProcessEnv) => join(stateFolder(env), 'extensions');
const recordsPath = (store: string) => join(store, 'extensions.json');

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

// settings.json (each extension's setting values) or grants.json (each extension's actions the app runs without asking, each with
// the commit it was granted at): an object of objects, one per extension id.
type StoreMap = 'settings.json' | 'grants.json';

function readMap(realStore: string, name: StoreMap): Record<string, Record<string, unknown>> {
  let raw: unknown;
  try {
    raw = readRegularJsonFile(join(realStore, name), name);
  } catch (e) {
    fail(e instanceof Error ? e.message : escaped(String(e)));
  }
  if (raw === undefined) return {};
  if (!isObject(raw)) fail(`${name}: must be a JSON object`);
  const out = Object.create(null) as Record<string, Record<string, unknown>>;
  for (const [k, v] of Object.entries(raw)) {
    if (!isObject(v)) fail(`${name}: the entry for ${escaped(k)} must be a JSON object`);
    out[k] = { ...v };
  }
  return out;
}

function writeMap(realStore: string, name: StoreMap, map: Record<string, Record<string, unknown>>): void {
  const payload = `${JSON.stringify(map, null, 2)}\n`;
  if (Buffer.byteLength(payload, 'utf8') > MAX_JSON_FILE_BYTES) {
    fail(`${name}: larger than ${MAX_JSON_FILE_BYTES} bytes`);
  }
  const file = join(realStore, name);
  const tmp = `${file}.${randomUUID()}.tmp`;
  try {
    writeFileSync(tmp, payload, { flag: 'wx', mode: 0o600 });
    renameSync(tmp, file);
  } finally {
    rmSync(tmp, { force: true });
  }
}

// The transports a fetch of a URL of scheme may use. git checks GIT_ALLOW_PROTOCOL after the user's url.<base>.insteadOf rewrites, and
// the common one turns https://github.com/ into git@github.com:, so an https or ssh source may go over either; file stays file.
const transports = (scheme: Scheme) => (scheme === 'file' ? 'file' : 'https:ssh');

function loadCatalogOrFail(file: string) {
  try {
    return loadCatalog(file);
  } catch (e) {
    fail(e instanceof Error ? e.message : escaped(String(e)));
  }
}

// Refuses a pinned commit that no branch or tag of url holds: GitHub serves any commit of a repository's fork network by its id, so a
// commit only a fork holds would install as url. A branch or tag tip passes by ls-remote; else every branch and tag of url, their
// whole history, is fetched into a scratch repository inside store, removed after, whose refs must then reach the commit. Each call
// runs in that scratch folder, where GIT_CEILING_DIRECTORIES stops git at store, and names the bare repository by GIT_DIR, which
// safe.bareRepository=explicit asks for. The fetch skips fsck: its objects are thrown away, and an old malformed commit of the
// source would refuse a good pin.
function onSourceRef(store: string, git: string, url: string, scheme: Scheme, commit: string): void {
  const scratch = mkdtempSync(join(store, '.add-'));
  try {
    const remoteEnv = { GIT_ALLOW_PROTOCOL: transports(scheme), GIT_LFS_SKIP_SMUDGE: '1', GIT_CEILING_DIRECTORIES: store };
    let refs: string;
    try {
      refs = hookFreeGit(scratch, git, GIT_TIMEOUT_MS, remoteEnv)(...REMOTE_CFG, 'ls-remote', '--heads', '--tags', '--', url);
    } catch (e) {
      fail(`git ls-remote failed: ${gitStderr(e)}`);
    }
    if (refs.split(/\r?\n/).some((l) => l.split('\t')[0]?.toLowerCase() === commit)) return;
    try {
      sh(scratch, git, ['init', '-q', '--bare', '--template=', `--object-format=${commit.length === 64 ? 'sha256' : 'sha1'}`], GIT_TIMEOUT_MS, LOCAL_GIT_ENV);
    } catch (e) {
      fail(`git init failed: ${gitStderr(e)}`);
    }
    try {
      hookFreeGit(scratch, git, GIT_TIMEOUT_MS, { ...remoteEnv, GIT_DIR: scratch })(...NO_FSCK_CFG, 'fetch', '-q', '--no-tags', '--no-recurse-submodules', '--', url, '+refs/heads/*:refs/heads/*', '+refs/tags/*:refs/tags/*');
    } catch (e) {
      fail(`git fetch of the branches and tags failed: ${gitStderr(e)}`);
    }
    const local = hookFreeGit(scratch, git, GIT_TIMEOUT_MS, { ...LOCAL_GIT_ENV, GIT_DIR: scratch });
    const refused = `commit ${commit} is on no branch or tag of ${escaped(url)}: a commit only another repository holds, as a fork does, is not installed`;
    // cat-file -e exits 1, and says nothing, for an object the fetch did not bring: no ref holds it.
    try { local('cat-file', '-e', commit); } catch (e) {
      if ((e as { status?: unknown }).status === 1) fail(refused);
      fail(`git cat-file failed: ${gitStderr(e)}`);
    }
    let holding: string;
    try {
      holding = local('for-each-ref', '--count=1', '--format=%(refname)', '--contains', commit, 'refs/heads', 'refs/tags').trim();
    } catch (e) {
      fail(`git for-each-ref failed: ${gitStderr(e)}`);
    }
    if (!holding) fail(refused);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

// Fetches one commit into a temporary staging folder inside store, validates cedarloom-extension.json from git objects,
// and checks it out detached with hooks, submodules and filters disabled. Always removes staging on error.
function fetchAndValidate(
  store: string,
  git: string,
  url: string,
  scheme: Scheme,
  givenCommit: string | undefined,
  expectedId?: string,
): { staging: string; commit: string; manifest: Record<string, unknown>; id: string; version: string } {
  const staging = mkdtempSync(join(store, '.add-'));
  try {
    const remoteGit = hookFreeGit(staging, git, GIT_TIMEOUT_MS, { GIT_ALLOW_PROTOCOL: transports(scheme), GIT_LFS_SKIP_SMUDGE: '1', GIT_CEILING_DIRECTORIES: store });
    const localGit = hookFreeGit(staging, git, GIT_TIMEOUT_MS, { GIT_CONFIG_GLOBAL: devNull, GIT_CONFIG_NOSYSTEM: '1', GIT_LFS_SKIP_SMUDGE: '1' });

    let commit = givenCommit;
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
    } else {
      onSourceRef(store, git, url, scheme, commit);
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
    if (expectedId !== undefined && id !== expectedId) {
      fail(`manifest id ${escaped(id)} does not match expected ${expectedId}`);
    }

    try {
      localGit('checkout', '-q', '--detach', commit);
    } catch (e) {
      fail(`git checkout failed: ${gitStderr(e)}`);
    }

    return { staging, commit, manifest, id, version };
  } catch (e) {
    rmSync(staging, { recursive: true, force: true });
    throw e;
  }
}

function parseAddArgs(args: string[], catalogFile: string): { url: string; scheme: Scheme; commit?: string; expectedId?: string } {
  let rawTarget: string | undefined;
  let commit: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? '';
    if (arg === '--commit') {
      const value = args[++i];
      if (commit !== undefined || !value || !COMMIT.test(value)) usage('ext add: --commit must be a full 40- or 64-character hex commit id');
      commit = value.toLowerCase();
    } else if (arg.startsWith('-')) {
      usage(USAGE);
    } else if (rawTarget === undefined) {
      rawTarget = arg;
    } else {
      usage(USAGE);
    }
  }
  if (rawTarget === undefined) usage(USAGE);
  if (ID.test(rawTarget)) {
    const catalog = loadCatalogOrFail(catalogFile);
    const entry = catalog.find((e) => e.id === rawTarget);
    if (!entry) usage(`ext add: invalid git URL or unknown catalog id: ${escaped(rawTarget)}`);
    const parsed = parseUrl(entry.repository);
    if (!parsed) fail(`extension catalog: invalid repository URL for ${entry.id}`);
    return { ...parsed, commit: commit ?? entry.commit, expectedId: entry.id };
  }
  const parsed = parseUrl(rawTarget);
  if (!parsed) usage(`ext add: invalid git URL: ${escaped(rawTarget)}`);
  return commit === undefined ? parsed : { ...parsed, commit };
}

function addExtension(args: string[], rt: Runtime): void {
  const { url, scheme, commit: given, expectedId } = parseAddArgs(args, rt.catalogFile);
  const git = gitProgram();
  if (!git) fail('git is in no absolute folder of PATH');
  const store = storeDir(rt.env);
  mkdirSync(store, { recursive: true, mode: 0o700 });
  const fetched = fetchAndValidate(store, git, url, scheme, given, expectedId);
  try {
    withLock(storeLock(store), () => {
      const records = readRecords(store);
      const existsInStore = readdirSync(store).some((e) => e.toLowerCase() === fetched.id);
      if (Object.hasOwn(records, fetched.id) || existsInStore) fail(`${fetched.id} is in the store already; ext remove ${fetched.id} first`);
      const dest = join(store, fetched.id);
      renameSync(fetched.staging, dest);
      const record: ExtensionRecord = { source: url, commit: fetched.commit, approved: false, added: new Date().toISOString(), manifest: fetched.manifest };
      try {
        writeRecords(store, { ...records, [fetched.id]: record });
      } catch (e) {
        rmSync(dest, { recursive: true, force: true });
        throw e;
      }
    }, LOCK_WAIT_MS);

    rt.stdout(`${escaped(fetched.id)} ${escaped(fetched.version)} at ${fetched.commit} from ${escaped(url)}: added, not approved; nothing of it runs until it is approved\n`);
  } finally {
    rmSync(fetched.staging, { recursive: true, force: true });
  }
}

function formatContributionLines(manifest: Record<string, unknown>): string[] {
  const lines: string[] = [];
  const formatArgv = (v: unknown) => (Array.isArray(v) ? v.map((item) => escaped(String(item))).join(' ') : '');
  const listOf = (point: string) => {
    const raw = own(manifest, point);
    return Array.isArray(raw) ? raw.filter(isObject) : [];
  };
  for (const e of listOf('commands')) {
    lines.push(`  commands: ${escaped(String(own(e, 'name') ?? ''))} (${formatArgv(own(e, 'argv'))}${own(e, 'repos') === true ? ', gets the watched repositories and the paths of their clones' : ''}) - ${escaped(String(own(e, 'description') ?? ''))}`);
  }
  for (const e of listOf('views')) {
    const slot = own(e, 'slot');
    const refresh = own(e, 'refresh');
    lines.push(`  views: ${escaped(String(own(e, 'name') ?? ''))} (${escaped(String(own(e, 'kind') ?? ''))} -> ${escaped(String(own(e, 'command') ?? ''))}${typeof slot === 'string' ? `, slot ${escaped(slot)}` : ''}${typeof refresh === 'number' ? `, the watcher runs it every ${refresh} minutes` : ''})`);
  }
  for (const e of listOf('actions')) {
    const view = own(e, 'view');
    const slot = own(e, 'slot');
    const when = own(e, 'when');
    const row = own(e, 'row');
    const timeout = own(e, 'timeout');
    const target = typeof slot === 'string' ? `slot ${escaped(slot)}` : `view ${escaped(String(view ?? ''))}`;
    const whenParts = isObject(when)
      ? Object.entries(when)
          .filter(([k]) => !k.startsWith('//'))
          .map(([k, v]) => `${escaped(k)}=${Array.isArray(v) ? v.map((item) => escaped(String(item))).join('|') : escaped(String(v))}`)
      : [];
    const meta = [
      target,
      ...(whenParts.length ? [`when ${whenParts.join(', ')}`] : []),
      ...(typeof row === 'string' ? [`row ${escaped(row)}`] : []),
      ...(typeof own(e, 'role') === 'string' ? [`role ${escaped(own(e, 'role') as string)}`] : []),
      ...(typeof timeout === 'number' ? [`runs up to ${timeout} seconds${own(e, 'reply') === undefined ? '' : ' and takes replies while it runs'}`] : []),
      formatArgv(own(e, 'argv')),
    ].join(', ');
    lines.push(`  actions: ${escaped(String(own(e, 'name') ?? ''))} (${meta}) - ${escaped(String(own(e, 'description') ?? ''))}`);
  }
  for (const e of listOf('settings')) {
    const slot = own(e, 'slot');
    lines.push(`  settings: ${escaped(String(own(e, 'name') ?? ''))}${typeof slot === 'string' ? ` (slot ${escaped(slot)})` : ''} - ${escaped(String(own(e, 'description') ?? ''))}`);
  }
  for (const e of listOf('providers')) {
    lines.push(`  providers: ${escaped(String(own(e, 'name') ?? ''))} (capability ${escaped(String(own(e, 'capability') ?? ''))}, ${formatArgv(own(e, 'argv'))})`);
  }
  for (const e of listOf('agentPlugins')) {
    lines.push(`  agentPlugins: ${escaped(String(own(e, 'name') ?? ''))} (path ${escaped(String(own(e, 'path') ?? ''))})`);
  }
  for (const e of listOf('checks')) {
    const pts = Array.isArray(own(e, 'points')) ? (own(e, 'points') as unknown[]).map((p) => escaped(String(p))).join(', ') : '';
    lines.push(`  checks: ${escaped(String(own(e, 'name') ?? ''))} (points ${pts}, ${formatArgv(own(e, 'argv'))})`);
  }
  return lines;
}

async function readPromptLine(prompt: string, input: NodeJS.ReadableStream, writeOut: (s: string) => void): Promise<string | undefined> {
  writeOut(prompt);
  const rl = createInterface({ input, crlfDelay: Infinity });
  try {
    for await (const line of rl) return line;
    return undefined;
  } finally {
    rl.close();
  }
}

function parseApproveArgs(args: string[]): { id: string; yes: boolean; confirm?: string } {
  let id: string | undefined;
  let yes = false;
  let confirm: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? '';
    if (arg === '--yes') {
      if (yes || confirm !== undefined) usage('ext approve <id> [--yes | --confirm <id>]');
      yes = true;
    } else if (arg === '--confirm') {
      const value = args[++i];
      if (yes || confirm !== undefined || !value || value.startsWith('-')) usage('ext approve <id> [--yes | --confirm <id>]');
      confirm = value;
    } else if (arg.startsWith('-')) {
      usage('ext approve <id> [--yes | --confirm <id>]');
    } else if (id === undefined) {
      id = arg;
    } else {
      usage('ext approve <id> [--yes | --confirm <id>]');
    }
  }
  if (id === undefined || !ID.test(id)) usage(`ext approve: invalid extension id: ${escaped(id ?? '')}`);
  return confirm === undefined ? { id, yes } : { id, yes, confirm };
}

async function approveExtension(args: string[], rt: Runtime): Promise<void> {
  const { id, yes, confirm } = parseApproveArgs(args);
  const catalog = loadCatalogOrFail(rt.catalogFile);
  const store = storeDir(rt.env);
  const initialRecords = readRecords(store);
  if (!Object.hasOwn(initialRecords, id)) fail(`${id} is not in the store`);
  const record = initialRecords[id];
  if (!isObject(record)) fail(`extensions.json: invalid record for ${id}`);
  const source = own(record, 'source');
  const commit = own(record, 'commit');
  const manifest = own(record, 'manifest');
  if (
    typeof source !== 'string' || parseUrl(source) === null
    || typeof commit !== 'string' || !FULL_SHA.test(commit)
    || !isObject(manifest) || manifestErrors(manifest).length > 0 || own(manifest, 'id') !== id
  ) {
    fail(`extensions.json: invalid record for ${id}`);
  }
  try {
    if (!readdirSync(store).some((e) => e.toLowerCase() === id)) fail(`${id} folder is missing from the store`);
  } catch (e) {
    if (e instanceof CliError) throw e;
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') fail(`${id} is not in the store`);
    throw e;
  }

  const status = catalogStatus(catalog, id, source, commit);
  const manifestSnapshot = JSON.stringify(manifest);
  const version = String(own(manifest, 'version') ?? '');
  const description = String(own(manifest, 'description') ?? '');
  const catalogLine = status === 'match'
    ? 'Catalog: approved catalog match'
    : status === 'different-commit'
      ? 'Catalog: different commit from approved catalog'
      : 'Catalog: NOT in approved catalog (unreviewed outside code)';

  rt.stdout(`${escaped(id)} ${escaped(version)}\n`);
  rt.stdout(`Source: ${escaped(source)}\n`);
  rt.stdout(`Commit: ${commit}\n`);
  rt.stdout(`${catalogLine}\n`);
  rt.stdout(`Description: ${escaped(description)}\n`);
  const contribLines = formatContributionLines(manifest);
  if (contribLines.length) {
    rt.stdout('Contributions:\n');
    for (const line of contribLines) rt.stdout(`${line}\n`);
  } else {
    rt.stdout('Contributions: none\n');
  }

  if (status === 'match') {
    if (confirm !== undefined) {
      if (confirm !== id) fail(`confirmation did not match ${id}`);
    } else if (!yes) {
      if (!rt.isTTY) fail(`ext approve requires an interactive terminal, --yes, or --confirm ${id}`);
      const answer = await readPromptLine(`Approve ${id}? [y/N]: `, rt.stdin, rt.stdout);
      if (answer === undefined || !/^(?:y|yes)$/i.test(answer.trim())) fail('Approval cancelled.');
    }
  } else {
    rt.stdout(`WARNING: ${escaped(id)} at ${commit} is not in the approved catalog. Only approve code you have reviewed.\n`);
    if (yes) usage(`${id} is not in the approved catalog; pass --confirm ${id} or type its id interactively`);
    if (confirm !== undefined) {
      if (confirm !== id) fail(`confirmation did not match ${id}`);
    } else {
      if (!rt.isTTY) fail(`ext approve requires an interactive terminal or --confirm ${id}`);
      const answer = await readPromptLine(`Type "${id}" to approve: `, rt.stdin, rt.stdout);
      if (answer === undefined || answer.trim() !== id) fail('Approval cancelled.');
    }
  }

  withLock(storeLock(store), () => {
    const records = readRecords(store);
    const cur = Object.hasOwn(records, id) ? records[id] : undefined;
    const folderPresent = readdirSync(store).some((e) => e.toLowerCase() === id);
    if (
      !isObject(cur)
      || own(cur, 'source') !== source
      || own(cur, 'commit') !== commit
      || JSON.stringify(own(cur, 'manifest')) !== manifestSnapshot
      || !folderPresent
    ) {
      fail(`${id} changed while waiting for approval; run ext approve ${id} again`);
    }
    const updated: ExtensionRecord = {
      ...cur,
      source,
      commit,
      approved: true,
      approvedAt: new Date().toISOString(),
      approvedCommit: commit,
      added: typeof own(cur, 'added') === 'string' ? (own(cur, 'added') as string) : new Date().toISOString(),
      manifest,
    };
    writeRecords(store, { ...records, [id]: updated });
  }, LOCK_WAIT_MS);

  rt.stdout(`Approved ${id} at ${commit}.\n`);
}

function parseUpdateArgs(args: string[]): { id: string; commit?: string } {
  let id: string | undefined;
  let commit: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? '';
    if (arg === '--commit') {
      const value = args[++i];
      if (commit !== undefined || !value || !COMMIT.test(value)) usage('ext update: --commit must be a full 40- or 64-character hex commit id');
      commit = value.toLowerCase();
    } else if (arg.startsWith('-')) {
      usage('ext update <id> [--commit <sha>]');
    } else if (id === undefined) {
      id = arg;
    } else {
      usage('ext update <id> [--commit <sha>]');
    }
  }
  if (id === undefined || !ID.test(id)) usage(`ext update: invalid extension id: ${escaped(id ?? '')}`);
  return commit === undefined ? { id } : { id, commit };
}

function updateExtension(args: string[], rt: Runtime): void {
  const { id, commit: given } = parseUpdateArgs(args);
  const store = storeDir(rt.env);
  const initialRecords = readRecords(store);
  if (!Object.hasOwn(initialRecords, id)) fail(`${id} is not in the store`);
  const record = initialRecords[id];
  if (!isObject(record)) fail(`extensions.json: invalid record for ${id}`);
  const sourceVal = own(record, 'source');
  const parsed = typeof sourceVal === 'string' ? parseUrl(sourceVal) : null;
  if (!parsed) fail(`extensions.json: invalid source URL for ${id}`);

  const git = gitProgram();
  if (!git) fail('git is in no absolute folder of PATH');
  const fetched = fetchAndValidate(store, git, parsed.url, parsed.scheme, given, id);
  try {
    const changed = withLock(storeLock(store), () => {
      const records = readRecords(store);
      const cur = Object.hasOwn(records, id) ? records[id] : undefined;
      if (!isObject(cur) || own(cur, 'source') !== parsed.url) {
        fail(`${id} changed while updating; run ext update ${id} again`);
      }
      const existing = readdirSync(store).find((e) => e.toLowerCase() === id);
      if (
        fetched.commit === own(cur, 'commit')
        && existing !== undefined
        && JSON.stringify(fetched.manifest) === JSON.stringify(own(cur, 'manifest'))
      ) {
        return false;
      }

      // Grants hold for the commit they were given at; they go first, so an update that fails after leaves none to clean up.
      const grants = readMap(store, 'grants.json');
      if (Object.hasOwn(grants, id)) {
        delete grants[id];
        writeMap(store, 'grants.json', grants);
      }
      const dest = join(store, id);
      const backup = join(store, `.old-${randomUUID()}`);
      let backedUp = false;
      let swapped = false;
      if (existing) {
        try {
          renameSync(join(store, existing), backup);
          backedUp = true;
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
        }
      }
      const updatedRecord: ExtensionRecord = {
        source: parsed.url,
        commit: fetched.commit,
        approved: false,
        added: typeof own(cur, 'added') === 'string' ? (own(cur, 'added') as string) : new Date().toISOString(),
        updated: new Date().toISOString(),
        manifest: fetched.manifest,
      };
      try {
        renameSync(fetched.staging, dest);
        swapped = true;
        writeRecords(store, { ...records, [id]: updatedRecord });
      } catch (e) {
        if (swapped) rmSync(dest, { recursive: true, force: true });
        if (backedUp) renameSync(backup, dest);
        throw e;
      }
      if (backedUp) rmSync(backup, { recursive: true, force: true });
      return true;
    }, LOCK_WAIT_MS);

    if (!changed) {
      rt.stdout(`${escaped(id)} is already at ${fetched.commit}.\n`);
    } else {
      rt.stdout(`${escaped(id)} ${escaped(fetched.version)} updated to ${fetched.commit}: not approved; run cedarloom ext approve ${id} before use\n`);
    }
  } finally {
    rmSync(fetched.staging, { recursive: true, force: true });
  }
}

function listExtensions(args: string[], rt: Runtime): void {
  let json = false;
  let showCatalog = false;
  for (const arg of args) {
    if (arg === '--json' && !json) json = true;
    else if (arg === '--catalog' && !showCatalog) showCatalog = true;
    else usage('ext list [--json] [--catalog]');
  }
  const catalog = loadCatalogOrFail(rt.catalogFile);
  if (showCatalog) {
    if (json) {
      rt.stdout(`${JSON.stringify(catalog, null, 2)}\n`);
      return;
    }
    if (!catalog.length) {
      rt.stdout('No catalog extensions.\n');
      return;
    }
    for (const entry of catalog) {
      rt.stdout(`${escaped(entry.id)} ${entry.commit} ${escaped(entry.repository)}\n`);
      if (entry.description !== undefined) rt.stdout(`  ${escaped(entry.description)}\n`);
    }
    return;
  }

  const store = storeDir(rt.env);
  let realStore: string | null = null;
  try {
    realStore = verifyStoreDir(store);
  } catch (e) {
    fail(e instanceof Error ? e.message : escaped(String(e)));
  }
  const records = realStore ? readRecords(realStore) : {};
  const allSettings = realStore ? readMap(realStore, 'settings.json') : {};
  // A grants.json that cannot be read hides no extension: none counts as granted, so the app asks each time, and the error is said.
  let allGrants: Record<string, Record<string, unknown>> = {};
  try {
    if (realStore) allGrants = readMap(realStore, 'grants.json');
  } catch (e) {
    if (!(e instanceof CliError)) throw e;
    rt.stderr(`${e.message}: no action counts as granted until the file is fixed or removed\n`);
  }
  const rows = Object.keys(records)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    .map((id) => {
      const rec = isObject(records[id]) ? (records[id] as Record<string, unknown>) : {};
      const manifestVal = own(rec, 'manifest');
      const manifest = isObject(manifestVal) ? manifestVal : {};
      const versionVal = own(manifest, 'version');
      const sourceVal = own(rec, 'source');
      const commitVal = own(rec, 'commit');
      const approvedVal = own(rec, 'approved');
      const approvedCommitVal = own(rec, 'approvedCommit');
      const source = typeof sourceVal === 'string' ? sourceVal : '';
      const commit = typeof commitVal === 'string' ? commitVal : '';
      const approved = approvedVal === true && typeof approvedCommitVal === 'string' && FULL_SHA.test(approvedCommitVal) && approvedCommitVal === commit;
      const extSettings = Object.hasOwn(allSettings, id) ? allSettings[id]! : {};
      const extGrants = Object.hasOwn(allGrants, id) ? allGrants[id]! : {};
      const rawViews = own(manifest, 'views');
      const views = Array.isArray(rawViews)
        ? rawViews.filter(isObject).map((v) => {
            const slot = own(v, 'slot');
            return {
              name: typeof own(v, 'name') === 'string' ? own(v, 'name') as string : '',
              kind: typeof own(v, 'kind') === 'string' ? own(v, 'kind') as string : '',
              command: typeof own(v, 'command') === 'string' ? own(v, 'command') as string : '',
              ...(typeof slot === 'string' ? { slot } : {}),
            };
          })
        : [];
      const rawActions = own(manifest, 'actions');
      const actions = Array.isArray(rawActions)
        ? rawActions.filter(isObject).map((a) => {
            const view = own(a, 'view');
            const slot = own(a, 'slot');
            const rawWhen = own(a, 'when');
            const whenEntries = isObject(rawWhen)
              ? Object.entries(rawWhen).filter(([k]) => !k.startsWith('//'))
              : [];
            const when = whenEntries.length ? Object.fromEntries(whenEntries) : undefined;
            const input = own(a, 'input');
            const row = own(a, 'row');
            const role = own(a, 'role');
            const timeout = own(a, 'timeout');
            const reply = own(a, 'reply');
            const name = typeof own(a, 'name') === 'string' ? own(a, 'name') as string : '';
            return {
              name,
              description: typeof own(a, 'description') === 'string' ? own(a, 'description') as string : '',
              ...(typeof view === 'string' ? { view } : {}),
              ...(typeof slot === 'string' ? { slot } : {}),
              ...(when !== undefined ? { when } : {}),
              ...(typeof row === 'string' ? { row } : {}),
              ...(typeof role === 'string' ? { role } : {}),
              ...(isObject(input) ? { input } : {}),
              ...(typeof timeout === 'number' ? { timeout } : {}),
              ...(isObject(reply) ? { reply } : {}),
              // Only a grant of the approved commit counts: an update or a changed manifest asks again.
              granted: approved && name !== '' && Object.hasOwn(extGrants, name) && extGrants[name] === commit,
            };
          })
        : [];
      const rawSettings = own(manifest, 'settings');
      const settings = Array.isArray(rawSettings)
        ? rawSettings.filter(isObject).map((s) => {
            const name = typeof own(s, 'name') === 'string' ? own(s, 'name') as string : '';
            const schema = own(s, 'schema');
            const slot = own(s, 'slot');
            return {
              name,
              description: typeof own(s, 'description') === 'string' ? own(s, 'description') as string : '',
              schema: isObject(schema) ? schema : {},
              ...(typeof slot === 'string' ? { slot } : {}),
              ...(name && Object.hasOwn(extSettings, name) ? { value: extSettings[name] } : {}),
            };
          })
        : [];
      return {
        id,
        version: typeof versionVal === 'string' ? versionVal : '',
        source,
        commit,
        approved,
        catalog: catalogStatus(catalog, id, source, commit),
        contributions: contributions(manifest),
        views,
        actions,
        settings,
      };
    });
  if (json) {
    rt.stdout(`${safeJson(rows, 2)}\n`);
    return;
  }
  if (!rows.length) {
    rt.stdout('No extensions.\n');
    return;
  }
  for (const row of rows) {
    rt.stdout(`${escaped(row.id)} ${escaped(row.version)} ${escaped(row.commit)} ${row.approved ? 'approved' : 'not approved'} ${row.catalog} ${escaped(row.source)}\n`);
    const parts = Object.entries(row.contributions).map(([point, names]) => `${point}: ${names.map((n) => escaped(n)).join(', ')}`);
    if (parts.length) rt.stdout(`  ${parts.join('; ')}\n`);
    const granted = row.actions.filter((a) => a.granted).map((a) => escaped(a.name));
    if (granted.length) rt.stdout(`  runs without asking in the app: ${granted.join(', ')}\n`);
  }
}

function removeExtension(args: string[], rt: Runtime): void {
  if (args.length !== 1) usage('ext remove <id>');
  const id = args[0]!;
  if (!ID.test(id)) usage(`ext remove: invalid extension id: ${escaped(id)}`);
  const store = storeDir(rt.env);
  let realStore: string | null;
  try {
    realStore = verifyStoreDir(store);
  } catch (e) {
    fail(e instanceof Error ? e.message : escaped(String(e)));
  }
  if (!realStore) fail(`${id} is not in the store`);
  withLock(storeLock(realStore), () => {
    const records = readRecords(realStore);
    const hasRecord = Object.hasOwn(records, id);
    const folder = readdirSync(realStore).find((e) => e.toLowerCase() === id);
    // A removal that failed while it deleted the kept view output leaves only that output, which this one deletes.
    if (!hasRecord && !folder && !hasKeptViews(rt.env, id)) fail(`${id} is not in the store`);
    // Validate settings.json BEFORE mutating extensions.json so a corrupt or symlinked settings file leaves state intact.
    const allSettings = readMap(realStore, 'settings.json');
    const hasSettings = Object.hasOwn(allSettings, id);
    const allGrants = readMap(realStore, 'grants.json');
    const hasGrants = Object.hasOwn(allGrants, id);
    if (hasRecord) {
      delete records[id];
      writeRecords(realStore, records);
    }
    if (hasSettings) {
      delete allSettings[id];
      writeMap(realStore, 'settings.json', allSettings);
    }
    if (hasGrants) {
      delete allGrants[id];
      writeMap(realStore, 'grants.json', allGrants);
    }
    if (folder) rmSync(join(realStore, folder), { recursive: true, force: true });
    forgetViews(rt.env, id);
  }, LOCK_WAIT_MS);
  rt.stdout(`Removed ${id}.\n`);
}

function setExtensionSetting(args: string[], rt: Runtime): void {
  if (args.length !== 3) usage('ext set <id> <key> <value>');
  const [id, key, rawValue] = args as [string, string, string];
  if (!ID.test(id)) usage(`ext set: invalid extension id: ${escaped(id)}`);
  if (!NAME.test(key)) usage(`ext set: invalid setting key: ${escaped(key)}`);
  let parsedValue: unknown;
  try {
    parsedValue = JSON.parse(rawValue);
  } catch (e) {
    fail(`ext set: value must be valid JSON: ${escaped((e as Error).message)}`);
  }
  if (hasNonFiniteNumber(parsedValue)) {
    fail('ext set: value must not contain non-finite numbers');
  }

  const store = storeDir(rt.env);
  let realStore: string | null;
  try {
    realStore = verifyStoreDir(store);
  } catch (e) {
    fail(e instanceof Error ? e.message : escaped(String(e)));
  }
  if (!realStore) fail(`${id} is not in the store`);

  withLock(storeLock(realStore), () => {
    let parsedRecords: unknown;
    try {
      parsedRecords = readRegularJsonFile(recordsPath(realStore), 'extensions.json');
    } catch (e) {
      fail(e instanceof Error ? e.message : escaped(String(e)));
    }
    if (parsedRecords === undefined || !isObject(parsedRecords) || !Object.hasOwn(parsedRecords, id)) {
      fail(`${id} is not in the store`);
    }
    const rec = parsedRecords[id];
    const manifest = isObject(rec) ? own(rec, 'manifest') : undefined;
    if (!isObject(manifest)) fail(`extensions.json: invalid manifest for ${id}`);

    const rawSettings = own(manifest, 'settings');
    const entry = Array.isArray(rawSettings)
      ? rawSettings.find((s) => isObject(s) && own(s, 'name') === key)
      : undefined;
    if (!isObject(entry)) fail(`${id} has no setting ${escaped(key)}`);
    const schema = own(entry, 'schema');
    if (!isObject(schema)) fail(`${id} setting ${key} has an invalid schema`);
    if (hasSecretSchema(schema)) fail(`${id} setting ${key} is marked secret: tokens stay out of extensions`);
    const sErrors = schemaErrors(schema);
    if (sErrors.length) fail(`${id} setting ${key} schema is invalid:\n${sErrors.map((e) => `  ${e}`).join('\n')}`);
    const vErrors = validateSchema(schema, parsedValue);
    if (vErrors.length) fail(`${id} setting ${key} failed schema:\n${vErrors.map((e) => `  ${e}`).join('\n')}`);

    const allSettings = readMap(realStore, 'settings.json');
    const current = Object.hasOwn(allSettings, id) ? { ...allSettings[id] } : {};
    current[key] = parsedValue;
    allSettings[id] = current;
    writeMap(realStore, 'settings.json', allSettings);
  }, LOCK_WAIT_MS);
  rt.stdout(`Set ${id}.${key}.\n`);
}

// The store's real folder, which a grant and a revoke need: no store means nothing is installed.
function realStoreOf(rt: Runtime, id: string): string {
  let realStore: string | null;
  try {
    realStore = verifyStoreDir(storeDir(rt.env));
  } catch (e) {
    fail(e instanceof Error ? e.message : escaped(String(e)));
  }
  if (!realStore) fail(`${id} is not in the store`);
  return realStore;
}

// The full commit a --commit option names.
function commitArg(value: string | undefined, usageText: string): string {
  if (value === undefined || !FULL_SHA.test(value)) usage(usageText);
  return value;
}

function parseGrantArgs(verb: 'grant' | 'revoke', args: string[]): { id: string; action: string; commit?: string } {
  const usageText = verb === 'grant' ? 'ext grant <id> <action> [--commit <sha>]' : 'ext revoke <id> <action>';
  const flag = verb === 'grant' ? args.indexOf('--commit') : -1;
  const commit = flag < 0 ? undefined : commitArg(args[flag + 1], usageText);
  const rest = flag < 0 ? args : args.filter((_, k) => k !== flag && k !== flag + 1);
  if (rest.length !== 2) usage(usageText);
  const [id, action] = rest as [string, string];
  if (!ID.test(id)) usage(`ext ${verb}: invalid extension id: ${escaped(id)}`);
  if (!NAME.test(action)) usage(`ext ${verb}: invalid action name: ${escaped(action)}`);
  return { id, action, ...(commit === undefined ? {} : { commit }) };
}

// grant <id> <action>: the app runs that action of the approved commit without asking. An action with an input or a timeout
// is refused: the app asks for its value, or follows its run, in the confirmation each time. With --commit, an extension at another
// commit than the caller read is refused, so a decision on one commit grants nothing at the next.
function grantAction(args: string[], rt: Runtime): void {
  const { id, action, commit: expected } = parseGrantArgs('grant', args);
  const realStore = realStoreOf(rt, id);
  const granted = withLock(storeLock(realStore), () => {
    const records = readRecords(realStore);
    const rec = Object.hasOwn(records, id) ? records[id] : undefined;
    if (!isObject(rec)) fail(`${id} is not in the store`);
    const commit = own(rec, 'commit');
    if (own(rec, 'approved') !== true || typeof commit !== 'string' || !FULL_SHA.test(commit) || own(rec, 'approvedCommit') !== commit) {
      fail(`${id} is not approved; run cedarloom ext approve ${id} first`);
    }
    if (expected !== undefined && expected !== commit) fail(`${id} is at commit ${commit}, not ${expected}`);
    const manifest = own(rec, 'manifest');
    const actions = isObject(manifest) ? own(manifest, 'actions') : undefined;
    const entry = Array.isArray(actions) ? actions.find((a) => isObject(a) && own(a, 'name') === action) : undefined;
    if (!isObject(entry)) fail(`${id} has no action ${escaped(action)}`);
    if (own(entry, 'input') !== undefined || own(entry, 'timeout') !== undefined) {
      fail(`${id} action ${action} takes an input or runs long, so the app asks before each run`);
    }
    const grants = readMap(realStore, 'grants.json');
    grants[id] = { ...(Object.hasOwn(grants, id) ? grants[id] : {}), [action]: commit };
    writeMap(realStore, 'grants.json', grants);
    return commit;
  }, LOCK_WAIT_MS);
  rt.stdout(`Granted ${id} ${action} at ${granted}: the app runs it without asking until the extension changes or you run cedarloom ext revoke ${id} ${action}.\n`);
}

// revoke <id> <action>: the app asks before each run of that action again.
function revokeAction(args: string[], rt: Runtime): void {
  const { id, action } = parseGrantArgs('revoke', args);
  const realStore = realStoreOf(rt, id);
  withLock(storeLock(realStore), () => {
    const grants = readMap(realStore, 'grants.json');
    const extGrants = Object.hasOwn(grants, id) ? grants[id]! : {};
    if (!Object.hasOwn(extGrants, action)) fail(`${id} action ${action} has no grant`);
    delete extGrants[action];
    if (Object.keys(extGrants).length) grants[id] = extGrants;
    else delete grants[id];
    writeMap(realStore, 'grants.json', grants);
  }, LOCK_WAIT_MS);
  rt.stdout(`Revoked ${id} ${action}: the app asks before each run again.\n`);
}

const RUN_USAGE = 'ext run <id> <command> [--commit <sha>] [--row <json>] [--input <json>] [--confirm] [--json] | run <id> <check> --point <point> (JSON on stdin)';

async function parseRunArgs(args: string[], stdin: NodeJS.ReadableStream): Promise<{ id: string; command: string; hasInput: boolean; input?: unknown; confirmed: boolean; row?: string | number; point?: string; commit?: string }> {
  let id: string | undefined;
  let command: string | undefined;
  let json = false;
  let rawInput: string | undefined;
  let rawRow: string | undefined;
  let point: string | undefined;
  let commit: string | undefined;
  let confirmed = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === '--json' && !json) json = true;
    else if (arg === '--confirm' && !confirmed) confirmed = true;
    else if (arg === '--commit' && commit === undefined) commit = commitArg(args[++i], RUN_USAGE);
    else if (arg === '--row' && rawRow === undefined) {
      const value = args[i + 1];
      if (value === undefined) usage(RUN_USAGE);
      rawRow = value;
      i++;
    } else if (arg === '--input' && rawInput === undefined) {
      const value = args[i + 1];
      if (value === undefined) usage(RUN_USAGE);
      rawInput = value;
      i++;
    } else if (arg === '--point' && point === undefined && args[i + 1] !== undefined) {
      point = args[++i];
    } else if (arg.startsWith('-')) usage(RUN_USAGE);
    else if (id === undefined) id = arg;
    else if (command === undefined) command = arg;
    else usage(RUN_USAGE);
  }
  if (id === undefined || command === undefined) usage(RUN_USAGE);
  if (!ID.test(id)) usage(`ext run: invalid extension id: ${escaped(id)}`);
  if (!NAME.test(command)) usage(`ext run: invalid command name: ${escaped(command)}`);
  if (point !== undefined) {
    if (rawInput !== undefined || rawRow !== undefined || confirmed) usage(RUN_USAGE);
    rawInput = await text(stdin);
  }
  let input: unknown;
  if (rawInput !== undefined) {
    const source = point === undefined ? '--input' : 'stdin';
    try {
      input = JSON.parse(rawInput);
    } catch (e) {
      fail(`ext run: ${source} must be valid JSON: ${escaped((e as Error).message)}`);
    }
    if (hasNonFiniteNumber(input)) {
      fail(`ext run: ${source} must not contain non-finite numbers`);
    }
  }
  return { id, command, hasInput: rawInput !== undefined, input, confirmed, ...(rawRow === undefined ? {} : { row: parseRow(rawRow) }), ...(point === undefined ? {} : { point }), ...(commit === undefined ? {} : { commit }) };
}

// A row key: the JSON text of one table cell that keys a row, a string or a finite number.
function parseRow(raw: string): string | number {
  let row: unknown;
  try {
    row = JSON.parse(raw);
  } catch (e) {
    fail(`ext run: --row must be valid JSON: ${escaped((e as Error).message)}`);
  }
  if (typeof row === 'string' || (typeof row === 'number' && Number.isFinite(row))) return row;
  fail('ext run: --row must be a JSON string or finite number');
}

async function runExtension(args: string[], rt: Runtime): Promise<void> {
  const { id, command, hasInput, input, confirmed, row, point, commit } = await parseRunArgs(args, rt.stdin);
  let result: unknown;
  // A long-running action prints each line as it comes, its output last; one that declares reply reads stdin from its start.
  let lines = false;
  let replies: ReturnType<typeof createInterface> | undefined;
  try {
    result = await runExtensionCommand(storeDir(rt.env), id, command, {
      env: rt.env,
      confirmed,
      ...(hasInput ? { hasInput: true, input } : {}),
      ...(row === undefined ? {} : { row }),
      ...(commit === undefined ? {} : { commit }),
      ...(point === undefined ? {} : { point }),
      // A check gets its point's timeout (core/flow.mts POINTS); point-step.mts waits longer, so this one kills the check's group.
      ...(rt.timeoutMs !== undefined ? { timeoutMs: rt.timeoutMs } : point !== undefined && Object.hasOwn(POINTS, point) ? { timeoutMs: POINTS[point as PointName].timeout * 1000 } : {}),
      ...(rt.maxOutputBytes !== undefined ? { maxOutputBytes: rt.maxOutputBytes } : {}),
      replies: () => (replies ??= createInterface({ input: rt.stdin, crlfDelay: Infinity })),
      onEvent: (event) => { lines = true; rt.stdout(`${safeJson(event)}\n`); },
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    fail(escapeLines(msg));
  } finally {
    replies?.close();
  }
  if (!lines) rt.stdout(`${safeJson(result, 2)}\n`);
}

// view <id> <view> [--json]: prints the view's data as ext run prints its command's output (views.mts).
async function showView(args: string[], rt: Runtime): Promise<void> {
  const names = args.filter((a) => a !== '--json');
  const [id, view] = names;
  if (names.length !== 2 || args.length - names.length > 1 || id === undefined || view === undefined) usage(VIEW_USAGE);
  if (!ID.test(id)) usage(`ext view: invalid extension id: ${escaped(id)}`);
  if (!NAME.test(view)) usage(`ext view: invalid view name: ${escaped(view)}`);
  let shown: unknown;
  try {
    shown = await viewData(rt.env, id, view, Date.now(), (line) => rt.stderr(`${line}\n`));
  } catch (e) {
    fail(escapeLines(e instanceof Error ? e.message : String(e)));
  }
  rt.stdout(`${safeJson(shown, 2)}\n`);
}

export async function runExt(argv: string[], opts: ExtOptions = {}): Promise<number> {
  const rt: Runtime = {
    catalogFile: opts.catalogFile ?? DEFAULT_CATALOG,
    stdin: opts.stdin ?? process.stdin,
    stdout: opts.stdout ?? ((s) => { process.stdout.write(s); }),
    stderr: opts.stderr ?? ((s) => { process.stderr.write(s); }),
    isTTY: opts.isTTY ?? Boolean(process.stdin.isTTY && process.stdout.isTTY),
    env: opts.env ?? process.env,
    ...(opts.timeoutMs !== undefined ? { timeoutMs: opts.timeoutMs } : {}),
    ...(opts.maxOutputBytes !== undefined ? { maxOutputBytes: opts.maxOutputBytes } : {}),
  };
  try {
    const [sub, ...rest] = argv;
    if (sub === 'add') addExtension(rest, rt);
    else if (sub === 'list') listExtensions(rest, rt);
    else if (sub === 'approve') await approveExtension(rest, rt);
    else if (sub === 'update') updateExtension(rest, rt);
    else if (sub === 'set') setExtensionSetting(rest, rt);
    else if (sub === 'grant') grantAction(rest, rt);
    else if (sub === 'revoke') revokeAction(rest, rt);
    else if (sub === 'run') await runExtension(rest, rt);
    else if (sub === 'view') await showView(rest, rt);
    else if (sub === 'remove') removeExtension(rest, rt);
    else usage(USAGE);
    return 0;
  } catch (error: unknown) {
    if (error instanceof CliError) {
      rt.stderr(`${error.message}\n`);
      return error.code;
    }
    rt.stderr(`${escaped(error instanceof Error ? error.message : String(error))}\n`);
    return 1;
  }
}

const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain() && !help(import.meta.url, process.argv.slice(2))) {
  // A caller that stops ext run stops the extension's process group too: exit runs run.mts's kill of each live group.
  for (const [signal, code] of [['SIGHUP', 129], ['SIGINT', 130], ['SIGTERM', 143]] as const) process.on(signal, () => process.exit(code));
  process.exitCode = await runExt(process.argv.slice(2));
}
