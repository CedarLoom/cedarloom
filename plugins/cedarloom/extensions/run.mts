// Runs one declared command or provider of an approved extension from its verified approved commit, with a scrubbed environment,
// a process-group timeout and output cap, extension settings on stdin, and JSON Schema validation on stdout.
// These limits are not a sandbox: the process runs as the user with their files and network.
import { spawn } from 'node:child_process';
import { closeSync, constants, fstatSync, lstatSync, openSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { devNull } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { hookFreeGit, program } from '../core/git.mts';
import { escaped } from '../watcher/policy.mjs';
import { FULL_SHA, ID, inFolder, isObject, manifestErrors, NAME, parseUrl } from './manifest.mts';
import { schemaErrors, validateSchema } from './schema.mts';

// Same allowlist as CHECK_ENV in skills/workflow/scripts/text.mts: no GitHub, agent, cloud or provider tokens reach extension code.
const EXT_ENV_ALLOWLIST = ['PATH', 'HOME', 'USER', 'LOGNAME', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TMPDIR', 'TZ'] as const;
const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_OUTPUT_BYTES = 1024 * 1024;
const MAX_STDERR_BYTES = 64 * 1024;
const MAX_JSON_FILE_BYTES = 1024 * 1024;
const MAX_MANIFEST_BYTES = 64 * 1024;
const GIT_TIMEOUT_MS = 30_000;
const MANIFEST_FILE = 'cedarloom-extension.json';

export type RunOptions = {
  timeoutMs?: number;
  maxOutputBytes?: number;
  env?: NodeJS.ProcessEnv;
};

export type ProviderRunResult =
  | { status: 0 | 1; output: Record<string, unknown> }
  | { status: 3; stderr: string };

type ApprovedExtension = {
  realStore: string;
  realFolder: string;
  commit: string;
  manifest: Record<string, unknown>;
  localGit: (...args: string[]) => string;
};

type RawProcessResult = {
  code: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
};

const own = (o: Record<string, unknown>, key: string): unknown => (Object.hasOwn(o, key) ? o[key] : undefined);
const isStringArray = (v: unknown): v is string[] => Array.isArray(v) && v.every((a) => typeof a === 'string');

// Escapes C1 controls (including 8-bit CSI U+009B), format/bidi chars (including supplementary tags) and line/paragraph
// separators per UTF-16 code unit so output stays valid JSON while never emitting terminal escape or bidi sequences.
export function safeJson(value: unknown, space?: number): string {
  return JSON.stringify(value, null, space).replace(/[\u007f-\u009f\p{Cf}\p{Zl}\p{Zp}]/gu, (match) => {
    let out = '';
    for (let i = 0; i < match.length; i++) {
      out += `\\u${match.charCodeAt(i).toString(16).padStart(4, '0')}`;
    }
    return out;
  });
}

// Reads a regular JSON file without following symlinks or blocking on FIFOs, capped in size. Returns undefined on ENOENT.
function readRegularJsonFile(filePath: string, label: string): unknown {
  let fd: number;
  try {
    fd = openSync(filePath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') return undefined;
    if (code === 'ELOOP') throw new Error(`${label}: must be a regular file, not a symbolic link`);
    throw new Error(`${label}: cannot open: ${escaped((e as Error).message)}`);
  }
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) throw new Error(`${label}: must be a regular file`);
    if (st.size > MAX_JSON_FILE_BYTES) throw new Error(`${label}: larger than ${MAX_JSON_FILE_BYTES} bytes`);
    const raw = readFileSync(fd, 'utf8');
    try {
      return JSON.parse(raw);
    } catch (e) {
      throw new Error(`${label}: invalid JSON: ${escaped((e as Error).message)}`);
    }
  } finally {
    closeSync(fd);
  }
}

function gitStderr(error: unknown): string {
  const err = error as { stderr?: unknown; message?: unknown };
  const text = Buffer.isBuffer(err.stderr) ? err.stderr.toString('utf8') : typeof err.stderr === 'string' && err.stderr.trim() ? err.stderr : String(err.message ?? error);
  return escaped(text.trim());
}

function resolveLimits(opts: RunOptions): { timeoutMs: number; maxOutputBytes: number; env: NodeJS.ProcessEnv; git: string } {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxOutputBytes = opts.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES;
  if (typeof timeoutMs !== 'number' || !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new Error(`invalid timeoutMs: ${escaped(String(timeoutMs))}`);
  }
  if (typeof maxOutputBytes !== 'number' || !Number.isSafeInteger(maxOutputBytes) || maxOutputBytes < 0) {
    throw new Error(`invalid maxOutputBytes: ${escaped(String(maxOutputBytes))}`);
  }
  const env = opts.env ?? process.env;
  const git = program('git', env['PATH']);
  if (!git) throw new Error('git is in no absolute folder of PATH');
  return { timeoutMs, maxOutputBytes, env, git };
}

// Verifies store integrity, approval, folder integrity (no symlink escapes, no alternates, exact git dir/worktree),
// clean working tree at approvedCommit, and exact manifest match against the approved commit's git object before any extension code runs.
function verifyApprovedExtension(store: string, id: string, git: string): ApprovedExtension {
  let storeStat;
  try {
    storeStat = lstatSync(store);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') throw new Error(`${id} is not in the store`);
    throw new Error(`extensions store cannot be read: ${escaped((e as Error).message)}`);
  }
  if (!storeStat.isDirectory()) throw new Error('extensions store must be a directory, not a symbolic link');
  const realStore = realpathSync(store);

  const parsedRecords = readRegularJsonFile(join(realStore, 'extensions.json'), 'extensions.json');
  if (parsedRecords === undefined) throw new Error(`${id} is not in the store`);
  if (!isObject(parsedRecords)) throw new Error('extensions.json: must be a JSON object');
  if (!Object.hasOwn(parsedRecords, id)) throw new Error(`${id} is not in the store`);
  const record = parsedRecords[id];
  if (!isObject(record)) throw new Error(`extensions.json: invalid record for ${id}`);

  const source = own(record, 'source');
  const commit = own(record, 'commit');
  const approved = own(record, 'approved');
  const approvedCommit = own(record, 'approvedCommit');
  const manifest = own(record, 'manifest');

  if (typeof source !== 'string' || parseUrl(source) === null || typeof commit !== 'string' || !FULL_SHA.test(commit)) {
    throw new Error(`extensions.json: invalid record for ${id}`);
  }
  if (approved !== true || typeof approvedCommit !== 'string' || !FULL_SHA.test(approvedCommit) || approvedCommit !== commit) {
    throw new Error(`${id} is not approved at commit ${commit}; run cedarloom ext approve ${id} first`);
  }
  if (!isObject(manifest) || manifestErrors(manifest).length > 0 || own(manifest, 'id') !== id) {
    throw new Error(`extensions.json: invalid manifest for ${id}`);
  }

  const entries = readdirSync(realStore);
  if (!entries.includes(id)) throw new Error(`${id} folder is missing from the store`);

  const folder = join(realStore, id);
  let folderStat;
  try {
    folderStat = lstatSync(folder);
  } catch (e) {
    throw new Error(`${id} folder cannot be read: ${escaped((e as Error).message)}`);
  }
  if (!folderStat.isDirectory()) throw new Error(`${id} store entry must be a directory, not a symbolic link`);

  const realFolder = realpathSync(folder);
  if (realFolder !== join(realStore, id)) throw new Error(`${id} store folder resolves outside the extension store`);

  const gitDir = join(realFolder, '.git');
  let gitDirStat;
  try {
    gitDirStat = lstatSync(gitDir);
  } catch {
    throw new Error(`${id} store folder has no .git directory`);
  }
  if (!gitDirStat.isDirectory()) throw new Error(`${id} store folder .git must be a directory`);

  const objectsDir = join(gitDir, 'objects');
  let objectsStat;
  try {
    objectsStat = lstatSync(objectsDir);
  } catch (e) {
    throw new Error(`${id} store folder .git/objects cannot be read: ${escaped((e as Error).message)}`);
  }
  if (!objectsStat.isDirectory()) throw new Error(`${id} store folder .git/objects must be a directory, not a symbolic link`);

  const objectsInfoDir = join(objectsDir, 'info');
  let hasObjectsInfo = false;
  try {
    const infoStat = lstatSync(objectsInfoDir);
    if (!infoStat.isDirectory()) throw new Error(`${id} store folder .git/objects/info must be a directory, not a symbolic link`);
    hasObjectsInfo = true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
  }
  if (hasObjectsInfo) {
    let hasAlternates = false;
    try {
      lstatSync(join(objectsInfoDir, 'alternates'));
      hasAlternates = true;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    }
    if (hasAlternates) throw new Error(`${id}: extension git objects alternates file is not allowed`);
  }

  const configOverrides: [string, string][] = [
    ['core.untrackedCache', 'false'],
    ['core.ignoreStat', 'false'],
    ['core.sparseCheckout', 'false'],
    ...(process.platform !== 'win32'
      ? [['core.filemode', 'true'] as [string, string], ['core.symlinks', 'true'] as [string, string]]
      : []),
  ];
  // Omit GIT_DIR and GIT_WORK_TREE so core.worktree decoys and core.bare=true fail rev-parse --show-toplevel below.
  const gitEnv: Record<string, string | undefined> = {
    GIT_CEILING_DIRECTORIES: realStore,
    GIT_CONFIG_GLOBAL: devNull,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_LFS_SKIP_SMUDGE: '1',
    LC_ALL: 'C',
    GIT_CONFIG: undefined,
    GIT_CONFIG_PARAMETERS: undefined,
    GIT_CONFIG_COUNT: String(configOverrides.length),
  };
  configOverrides.forEach(([k, v], i) => {
    gitEnv[`GIT_CONFIG_KEY_${i}`] = k;
    gitEnv[`GIT_CONFIG_VALUE_${i}`] = v;
  });

  const localGit = hookFreeGit(realFolder, git, GIT_TIMEOUT_MS, gitEnv);

  let absGitDir: string;
  let commonGitDir: string;
  let topLevel: string;
  try {
    absGitDir = realpathSync(localGit('rev-parse', '--absolute-git-dir').trim());
    commonGitDir = realpathSync(localGit('rev-parse', '--path-format=absolute', '--git-common-dir').trim());
    topLevel = realpathSync(localGit('rev-parse', '--show-toplevel').trim());
  } catch (e) {
    throw new Error(`${id}: git verification failed: ${gitStderr(e)}`);
  }
  if (absGitDir !== gitDir || commonGitDir !== gitDir || topLevel !== realFolder) {
    throw new Error(`${id}: extension git directory or worktree does not match the store folder`);
  }

  let headCommit: string;
  try {
    headCommit = localGit('rev-parse', '--verify', '--end-of-options', 'HEAD^{commit}').trim().toLowerCase();
  } catch (e) {
    throw new Error(`${id} store HEAD could not be verified: ${gitStderr(e)}`);
  }
  if (headCommit !== approvedCommit) {
    throw new Error(`${id} store HEAD ${escaped(headCommit)} does not match approved commit ${approvedCommit}`);
  }

  let lsFiles: string;
  try {
    lsFiles = localGit('ls-files', '-v', '-z');
  } catch (e) {
    throw new Error(`${id} index check failed: ${gitStderr(e)}`);
  }
  for (const entry of lsFiles.split('\0')) {
    if (!entry) continue;
    if (!entry.startsWith('H ')) {
      throw new Error(`${id} store index has modified or hidden file flags; re-install or re-approve ${id}`);
    }
  }

  // Keep 'status' as args[0] so hookFreeGit's 160000 submodule guard runs.
  let statusOut: string;
  try {
    statusOut = localGit('status', '--porcelain=v1', '-z', '--untracked-files=all', '--ignored=matching');
  } catch (e) {
    throw new Error(`${id} working tree check failed: ${gitStderr(e)}`);
  }
  if (statusOut.length > 0) {
    throw new Error(`${id} store folder differs from approved commit ${approvedCommit}; run cedarloom ext update or ext remove`);
  }

  let tree: string;
  try {
    tree = localGit('ls-tree', approvedCommit, '--', MANIFEST_FILE).trim();
  } catch (e) {
    throw new Error(`${id} cannot read ${MANIFEST_FILE} at approved commit: ${gitStderr(e)}`);
  }
  const match = /^(100644|100755) blob ([0-9a-f]{40}|[0-9a-f]{64})\tcedarloom-extension\.json$/.exec(tree);
  if (!match) throw new Error(`${id} approved commit has no regular ${MANIFEST_FILE}`);
  const oid = match[2]!;

  let sizeText: string;
  try {
    sizeText = localGit('cat-file', '-s', oid).trim();
  } catch (e) {
    throw new Error(`${id} cannot read ${MANIFEST_FILE} size: ${gitStderr(e)}`);
  }
  const size = Number(sizeText);
  if (!Number.isSafeInteger(size) || size < 0 || size > MAX_MANIFEST_BYTES) {
    throw new Error(`${id} ${MANIFEST_FILE} exceeds ${MAX_MANIFEST_BYTES} bytes`);
  }

  let rawBlob: string;
  try {
    rawBlob = localGit('cat-file', 'blob', oid);
  } catch (e) {
    throw new Error(`${id} cannot read ${MANIFEST_FILE} blob: ${gitStderr(e)}`);
  }
  let blobManifest: unknown;
  try {
    blobManifest = JSON.parse(rawBlob);
  } catch (e) {
    throw new Error(`${id} ${MANIFEST_FILE} at approved commit is invalid JSON: ${escaped((e as Error).message)}`);
  }
  if (JSON.stringify(blobManifest) !== JSON.stringify(manifest)) {
    throw new Error(`${id} stored manifest does not match approved commit ${approvedCommit}`);
  }

  return { realStore, realFolder, commit: approvedCommit, manifest, localGit };
}

// Walks each relative path segment of programRel inside realFolder, rejecting .git segments and symbolic links,
// and verifies the exact path is a tracked regular blob in approvedCommit.
function verifyExecutableInFolder(
  realFolder: string,
  approvedCommit: string,
  localGit: (...args: string[]) => string,
  programRel: string,
): string {
  if (!inFolder(programRel)) throw new Error(`executable path is not strictly inside the extension folder: ${escaped(programRel)}`);
  let treeEntry: string;
  try {
    treeEntry = localGit('ls-tree', '-z', approvedCommit, '--', programRel);
  } catch (e) {
    throw new Error(`cannot verify executable ${escaped(programRel)} in approved commit: ${gitStderr(e)}`);
  }
  const treeParts = treeEntry.split('\0').filter(Boolean);
  const blobMatch = treeParts.length === 1
    ? /^(100644|100755) blob ([0-9a-f]{40}|[0-9a-f]{64})\t([\s\S]+)$/.exec(treeParts[0]!)
    : null;
  if (!blobMatch || blobMatch[3] !== programRel) {
    throw new Error(`executable ${escaped(programRel)} is not a tracked regular file in approved commit ${approvedCommit}`);
  }
  const parts = programRel.split('/');
  let cur = realFolder;
  for (let i = 0; i < parts.length; i++) {
    if (parts[i]!.toLowerCase() === '.git') {
      throw new Error(`executable path ${escaped(programRel)} must not enter .git`);
    }
    cur = join(cur, parts[i]!);
    let st;
    try {
      st = lstatSync(cur);
    } catch {
      throw new Error(`executable ${escaped(programRel)} does not exist in the extension folder`);
    }
    if (st.isSymbolicLink()) {
      throw new Error(`executable path ${escaped(programRel)} must not traverse a symbolic link`);
    }
    if (i < parts.length - 1) {
      if (!st.isDirectory()) throw new Error(`executable path ${escaped(programRel)} is invalid`);
    } else if (!st.isFile()) {
      throw new Error(`executable ${escaped(programRel)} must be a regular file`);
    }
  }
  const realProgram = realpathSync(resolve(realFolder, programRel));
  if (!realProgram.startsWith(`${realFolder}${sep}`)) {
    throw new Error(`executable ${escaped(programRel)} resolves outside the extension folder`);
  }
  return realProgram;
}

// Reads and validates an extension's saved settings from <realStore>/settings.json (defaulting to {} on ENOENT).
function readExtensionSettings(realStore: string, id: string, manifest: Record<string, unknown>): Record<string, unknown> {
  const allSettings = readRegularJsonFile(join(realStore, 'settings.json'), 'settings.json');
  if (allSettings === undefined) return {};
  if (!isObject(allSettings)) throw new Error('settings.json: must be a JSON object');
  if (!Object.hasOwn(allSettings, id)) return {};
  const raw = allSettings[id];
  if (!isObject(raw)) throw new Error(`settings.json: settings for ${id} must be a JSON object`);

  const declared = new Map<string, Record<string, unknown>>();
  const rawList = own(manifest, 'settings');
  if (Array.isArray(rawList)) {
    for (const item of rawList) {
      if (!isObject(item)) continue;
      const name = own(item, 'name');
      const schema = own(item, 'schema');
      if (typeof name === 'string' && isObject(schema)) declared.set(name, schema);
    }
  }

  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    const schema = declared.get(key);
    if (!schema) throw new Error(`settings.json: ${id} has undeclared setting ${escaped(key)}`);
    const errs = validateSchema(schema, value);
    if (errs.length) throw new Error(`settings.json: ${id}.${escaped(key)} failed schema:\n${errs.map((e) => `  ${e}`).join('\n')}`);
    out[key] = value;
  }
  return out;
}

function buildScrubbedEnv(sourceEnv: NodeJS.ProcessEnv): Record<string, string> {
  const env: Record<string, string> = {};
  for (const name of EXT_ENV_ALLOWLIST) {
    const val = sourceEnv[name];
    if (val !== undefined) env[name] = val;
  }
  env['GIT_TERMINAL_PROMPT'] = '0';
  return env;
}

// Spawns an extension executable in its own process group with scrubbed env, stdin settings JSON, timeout, and output caps.
function spawnExtensionProcess(
  label: string,
  realFolder: string,
  realProgram: string,
  args: string[],
  settings: Record<string, unknown>,
  opts: { timeoutMs: number; maxOutputBytes: number; env: NodeJS.ProcessEnv },
): Promise<RawProcessResult> {
  return new Promise((resolveRun, rejectRun) => {
    const env = buildScrubbedEnv(opts.env);
    const child = spawn(realProgram, args, {
      cwd: realFolder,
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
      detached: true,
      windowsHide: true,
    });

    let settled = false;
    let exited = false;
    const stdoutChunks: Buffer[] = [];
    let stdoutBytes = 0;
    const stderrChunks: Buffer[] = [];
    let stderrBytes = 0;

    const killGroup = () => {
      if (exited || !child.pid) return;
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {
        // process group already ended
      }
    };
    const destroyStreams = () => {
      child.stdin.destroy();
      child.stdout.destroy();
      child.stderr.destroy();
    };
    const failRun = (message: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      killGroup();
      destroyStreams();
      rejectRun(new Error(message));
    };

    const timer = setTimeout(() => {
      failRun(`${label} timed out after ${opts.timeoutMs}ms`);
    }, opts.timeoutMs);

    child.stdin.on('error', () => {
      // Child may exit before reading stdin (EPIPE / ECONNRESET / ERR_STREAM_DESTROYED).
    });
    child.stdin.end(`${JSON.stringify(settings)}\n`);

    child.stdout.on('data', (chunk: Buffer) => {
      if (settled) return;
      if (stdoutBytes + chunk.length > opts.maxOutputBytes) {
        failRun(`${label} output exceeded ${opts.maxOutputBytes} bytes`);
        return;
      }
      stdoutBytes += chunk.length;
      stdoutChunks.push(chunk);
    });

    child.stderr.on('data', (chunk: Buffer) => {
      if (settled || stderrBytes >= MAX_STDERR_BYTES) return;
      const room = MAX_STDERR_BYTES - stderrBytes;
      const kept = chunk.length > room ? chunk.subarray(0, room) : chunk;
      stderrBytes += kept.length;
      stderrChunks.push(kept);
    });

    child.on('error', (err) => {
      failRun(`${label} could not start: ${escaped(err.message)}`);
    });

    // Kill any lingering child processes in the group once at exit, then mark exited so a recycled PID/PGID is never signaled later.
    child.on('exit', () => {
      if (!settled) killGroup();
      exited = true;
    });

    child.on('close', (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      killGroup();
      resolveRun({
        code,
        signal,
        stdout: Buffer.concat(stdoutChunks).toString('utf8'),
        stderr: Buffer.concat(stderrChunks).toString('utf8').trim(),
      });
    });
  });
}

function escapeLines(text: string): string {
  return text.split('\n').map((line) => escaped(line)).join('\n');
}

// Verifies approval, folder integrity, output schema, and settings, then runs one declared command and returns its validated JSON.
export async function runExtensionCommand(store: string, id: string, commandName: string, opts: RunOptions = {}): Promise<unknown> {
  if (!ID.test(id)) throw new Error(`invalid extension id: ${escaped(id)}`);
  if (!NAME.test(commandName)) throw new Error(`invalid command name: ${escaped(commandName)}`);

  const { timeoutMs, maxOutputBytes, env, git } = resolveLimits(opts);
  const verified = verifyApprovedExtension(store, id, git);
  const rawCommands = own(verified.manifest, 'commands');
  const entry = Array.isArray(rawCommands)
    ? rawCommands.find((c) => isObject(c) && own(c, 'name') === commandName)
    : undefined;
  if (!isObject(entry)) throw new Error(`${id} has no command ${escaped(commandName)}`);

  const argv = own(entry, 'argv');
  const outputSchema = own(entry, 'output');
  if (!isStringArray(argv) || argv.length === 0 || !isObject(outputSchema)) {
    throw new Error(`${id} command ${commandName} has an invalid manifest entry`);
  }

  // Validate output schema BEFORE spawning any outside code.
  const sErrors = schemaErrors(outputSchema);
  if (sErrors.length) {
    throw new Error(`extension ${id} command ${commandName} output schema is invalid:\n${sErrors.map((e) => `  ${e}`).join('\n')}`);
  }

  const realProgram = verifyExecutableInFolder(verified.realFolder, verified.commit, verified.localGit, argv[0]!);
  const settings = readExtensionSettings(verified.realStore, id, verified.manifest);
  const label = `extension ${id} command ${commandName}`;
  const res = await spawnExtensionProcess(label, verified.realFolder, realProgram, argv.slice(1), settings, { timeoutMs, maxOutputBytes, env });

  if (res.signal !== null || res.code !== 0) {
    const detail = res.stderr ? `: ${escaped(res.stderr)}` : '';
    throw new Error(`${label} failed (${res.signal ? `signal ${res.signal}` : `exit ${res.code}`})${detail}`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(res.stdout);
  } catch (e) {
    throw new Error(`${label} output is not valid JSON: ${escaped((e as Error).message)}`);
  }

  const errs = validateSchema(outputSchema, parsed);
  if (errs.length) {
    throw new Error(`${label} output failed schema:\n${errs.map((e) => `  ${e}`).join('\n')}`);
  }
  return parsed;
}

// Verifies approval, folder integrity, provider capability, output schema, and settings, then runs one declared provider
// with subcommandArgs in the ext run environment and validates its JSON output against the provider's contract.
export async function runExtensionProvider(
  store: string,
  id: string,
  providerName: string,
  capability: string,
  subcommandArgs: string[],
  opts: RunOptions = {},
): Promise<ProviderRunResult> {
  if (!ID.test(id)) throw new Error(`invalid extension id: ${escaped(id)}`);
  if (!NAME.test(providerName)) throw new Error(`invalid provider name: ${escaped(providerName)}`);
  if (!NAME.test(capability)) throw new Error(`invalid capability name: ${escaped(capability)}`);
  if (!isStringArray(subcommandArgs) || subcommandArgs.some((a) => a.includes('\0'))) {
    throw new Error(`invalid provider arguments for ${id}/${providerName}`);
  }

  const { timeoutMs, maxOutputBytes, env, git } = resolveLimits(opts);
  const verified = verifyApprovedExtension(store, id, git);
  const rawProviders = own(verified.manifest, 'providers');
  const entry = Array.isArray(rawProviders)
    ? rawProviders.find((p) => isObject(p) && own(p, 'name') === providerName)
    : undefined;
  if (!isObject(entry)) throw new Error(`${id} has no provider ${escaped(providerName)}`);
  if (own(entry, 'capability') !== capability) {
    throw new Error(`${id}/${providerName} has capability ${escaped(String(own(entry, 'capability')))}, not ${capability}`);
  }

  const argv = own(entry, 'argv');
  const outputSchema = own(entry, 'output');
  if (!isStringArray(argv) || argv.length === 0 || !isObject(outputSchema)) {
    throw new Error(`${id} provider ${providerName} has an invalid manifest entry`);
  }

  // Validate output schema BEFORE spawning any outside code.
  const sErrors = schemaErrors(outputSchema);
  if (sErrors.length) {
    throw new Error(`extension ${id} provider ${providerName} output schema is invalid:\n${sErrors.map((e) => `  ${e}`).join('\n')}`);
  }

  const realProgram = verifyExecutableInFolder(verified.realFolder, verified.commit, verified.localGit, argv[0]!);
  const settings = readExtensionSettings(verified.realStore, id, verified.manifest);
  const label = `extension ${id} provider ${providerName}`;
  const res = await spawnExtensionProcess(label, verified.realFolder, realProgram, [...argv.slice(1), ...subcommandArgs], settings, { timeoutMs, maxOutputBytes, env });
  const subcommand = subcommandArgs[0];

  if (res.signal === null && res.code === 3 && capability === 'session' && (subcommand === 'start' || subcommand === 'continue')) {
    const clean = res.stderr ? escapeLines(res.stderr) : 'refused start';
    return { status: 3, stderr: clean };
  }

  const cleanupRefusal = res.signal === null && res.code === 1 && capability === 'session' && subcommand === 'cleanup';
  if (res.signal !== null || (res.code !== 0 && !cleanupRefusal)) {
    const detail = res.stderr ? `: ${escaped(res.stderr)}` : '';
    throw new Error(`${label} failed (${res.signal ? `signal ${res.signal}` : `exit ${res.code}`})${detail}`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(res.stdout);
  } catch (e) {
    throw new Error(`${label} output is not valid JSON: ${escaped((e as Error).message)}`);
  }
  if (!isObject(parsed)) {
    throw new Error(`${label} output must be a JSON object`);
  }
  const errs = validateSchema(outputSchema, parsed);
  if (errs.length) {
    throw new Error(`${label} output failed schema:\n${errs.map((e) => `  ${e}`).join('\n')}`);
  }
  if (cleanupRefusal) {
    if (own(parsed, 'removed') !== false) {
      throw new Error(`${label} cleanup exited 1 without removed: false`);
    }
    return { status: 1, output: parsed };
  }
  return { status: 0, output: parsed };
}
