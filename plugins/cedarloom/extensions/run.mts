// Runs one declared command of an approved extension from its verified approved commit, with a scrubbed environment,
// a process-group timeout and output cap, extension settings on stdin, and JSON Schema validation on stdout.
// These limits are not a sandbox: the process runs as the user with their files and network.
import { spawn } from 'node:child_process';
import { closeSync, constants, fstatSync, lstatSync, openSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { devNull } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { gitProgram, hookFreeGit } from '../core/git.mts';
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

type ApprovedExtension = {
  realFolder: string;
  commit: string;
  manifest: Record<string, unknown>;
  localGit: (...args: string[]) => string;
};

const own = (o: Record<string, unknown>, key: string): unknown => (Object.hasOwn(o, key) ? o[key] : undefined);
const isStringArray = (v: unknown): v is string[] => Array.isArray(v) && v.every((a) => typeof a === 'string');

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

// Verifies approval, folder integrity (no symlink escapes, exact git dir/worktree), clean working tree at approvedCommit,
// and exact manifest match against the approved commit's git object before any extension code can execute.
function verifyApprovedExtension(store: string, id: string, git: string): ApprovedExtension {
  const parsedRecords = readRegularJsonFile(join(store, 'extensions.json'), 'extensions.json');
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

  let entries: string[];
  try {
    entries = readdirSync(store);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') throw new Error(`${id} is not in the store`);
    throw e;
  }
  if (!entries.includes(id)) throw new Error(`${id} folder is missing from the store`);

  const folder = join(store, id);
  let folderStat;
  try {
    folderStat = lstatSync(folder);
  } catch (e) {
    throw new Error(`${id} folder cannot be read: ${escaped((e as Error).message)}`);
  }
  if (!folderStat.isDirectory()) throw new Error(`${id} store entry must be a directory, not a symbolic link`);

  const realStore = realpathSync(store);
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

  const configOverrides: [string, string][] = [
    ['core.untrackedCache', 'false'],
    ['core.ignoreStat', 'false'],
    ['core.sparseCheckout', 'false'],
    ...(process.platform !== 'win32'
      ? [['core.filemode', 'true'] as [string, string], ['core.symlinks', 'true'] as [string, string]]
      : []),
  ];
  const gitEnv: Record<string, string | undefined> = {
    GIT_DIR: gitDir,
    GIT_WORK_TREE: realFolder,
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
  try {
    absGitDir = localGit('rev-parse', '--absolute-git-dir').trim();
  } catch (e) {
    throw new Error(`${id} git verification failed: ${gitStderr(e)}`);
  }
  if (realpathSync(absGitDir) !== gitDir) throw new Error(`${id} store folder git directory does not match the store`);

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

  return { realFolder, commit: approvedCommit, manifest, localGit };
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

// Reads and validates an extension's saved settings from <store>/settings.json (defaulting to {} on ENOENT).
function readExtensionSettings(store: string, id: string, manifest: Record<string, unknown>): Record<string, unknown> {
  const allSettings = readRegularJsonFile(join(store, 'settings.json'), 'settings.json');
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

function runExtensionEntry(
  id: string,
  commandName: string,
  realFolder: string,
  realProgram: string,
  args: string[],
  outputSchema: Record<string, unknown>,
  settings: Record<string, unknown>,
  opts: { timeoutMs: number; maxOutputBytes: number; env: NodeJS.ProcessEnv },
): Promise<unknown> {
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
      failRun(`extension ${id} command ${commandName} timed out after ${opts.timeoutMs}ms`);
    }, opts.timeoutMs);

    child.stdin.on('error', () => {
      // Child may exit before reading stdin (EPIPE / ECONNRESET / ERR_STREAM_DESTROYED).
    });
    child.stdin.end(`${JSON.stringify(settings)}\n`);

    child.stdout.on('data', (chunk: Buffer) => {
      if (settled) return;
      if (stdoutBytes + chunk.length > opts.maxOutputBytes) {
        failRun(`extension ${id} command ${commandName} output exceeded ${opts.maxOutputBytes} bytes`);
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
      failRun(`extension ${id} command ${commandName} could not start: ${escaped(err.message)}`);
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

      try {
        if (signal !== null || code !== 0) {
          const rawErr = Buffer.concat(stderrChunks).toString('utf8').trim();
          const detail = rawErr ? `: ${escaped(rawErr)}` : '';
          rejectRun(new Error(`extension ${id} command ${commandName} failed (${signal ? `signal ${signal}` : `exit ${code}`})${detail}`));
          return;
        }

        const rawOut = Buffer.concat(stdoutChunks).toString('utf8');
        let parsed: unknown;
        try {
          parsed = JSON.parse(rawOut);
        } catch (e) {
          rejectRun(new Error(`extension ${id} command ${commandName} output is not valid JSON: ${escaped((e as Error).message)}`));
          return;
        }

        const errs = validateSchema(outputSchema, parsed);
        if (errs.length) {
          rejectRun(new Error(`extension ${id} command ${commandName} output failed schema:\n${errs.map((e) => `  ${e}`).join('\n')}`));
          return;
        }
        resolveRun(parsed);
      } catch (err) {
        rejectRun(err instanceof Error ? err : new Error(escaped(String(err))));
      }
    });
  });
}

// Verifies approval, folder integrity, output schema, and settings, then runs one declared command and returns its validated JSON.
export async function runExtensionCommand(store: string, id: string, commandName: string, opts: RunOptions = {}): Promise<unknown> {
  if (!ID.test(id)) throw new Error(`invalid extension id: ${escaped(id)}`);
  if (!NAME.test(commandName)) throw new Error(`invalid command name: ${escaped(commandName)}`);

  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxOutputBytes = opts.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES;
  if (typeof timeoutMs !== 'number' || !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new Error(`invalid timeoutMs: ${escaped(String(timeoutMs))}`);
  }
  if (typeof maxOutputBytes !== 'number' || !Number.isSafeInteger(maxOutputBytes) || maxOutputBytes < 0) {
    throw new Error(`invalid maxOutputBytes: ${escaped(String(maxOutputBytes))}`);
  }

  const git = gitProgram();
  if (!git) throw new Error('git is in no absolute folder of PATH');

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
  const settings = readExtensionSettings(store, id, verified.manifest);

  return runExtensionEntry(
    id,
    commandName,
    verified.realFolder,
    realProgram,
    argv.slice(1),
    outputSchema,
    settings,
    { timeoutMs, maxOutputBytes, env: opts.env ?? process.env },
  );
}
