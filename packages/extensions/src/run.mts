// Runs one declared command, check or provider of an approved extension from its verified approved commit, with a scrubbed environment,
// a process-group timeout and output cap, extension settings on stdin, a check's input in a file only the user reads, and JSON Schema
// validation on stdout.
// These limits are not a sandbox: the process runs as the user with their files and network.
import { execFileSync, spawn } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import { lstatSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { devNull, tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { program } from '@cedarloom/shared/git';
import { killGroup } from '@cedarloom/shared/process-group';
import { stateFolder } from '@cedarloom/shared/state';
import { escaped } from '@cedarloom/shared/child';
import { FULL_SHA, inFolder, manifestErrors, PROVIDER_CAPABILITIES, type ProviderCapability } from '@cedarloom/contracts/manifest';
import { ID, NAME, parseExtensionProvider, parseUrl } from '@cedarloom/contracts/names';
import { isObject } from '@cedarloom/contracts/schema';
import { hasNonFiniteNumber, hasSecretSchema, schemaErrors, validateSchema } from '@cedarloom/contracts/schema';
import { isBuiltIn } from '@cedarloom/contracts/built-in';
import { verifyBuiltIn } from './built-in.mts';
import { gitStderr, readRegularJsonFile, type VerifiedExtension, verifyApprovedFolder, verifyStoreDir } from './verify.mts';

// Same allowlist as CHECK_ENV in skills/workflow/scripts/text.mts: no GitHub, agent, cloud or provider tokens reach extension code.
export const EXT_ENV_ALLOWLIST = ['PATH', 'HOME', 'USER', 'LOGNAME', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TMPDIR', 'TZ'] as const;
export const DEFAULT_TIMEOUT_MS = 30_000;
export const DEFAULT_MAX_OUTPUT_BYTES = 1024 * 1024;
const MAX_STDERR_BYTES = 64 * 1024;
export const MAX_REPLY_BYTES = 64 * 1024;

export type RunOptions = {
  timeoutMs?: number;
  maxOutputBytes?: number;
  env?: NodeJS.ProcessEnv;
  hasInput?: boolean;
  input?: unknown;
  // A flow point: runs the extension's check of that name, which must name the point, with the input file path as its last argument.
  point?: string;
  // The key of the table row a row action acts on.
  row?: string | number;
  // The commit the caller read the extension at: a run of the extension at another commit is refused before any code runs.
  commit?: string;
  // The owner confirmed this run of an action; an action not confirmed runs only where it is granted at the approved commit.
  confirmed?: boolean;
  // A long-running action's replies, one JSON text per line, read only where it declares reply.
  replies?: () => AsyncIterable<string>;
  // Each line a long-running action prints, as it comes, and last its checked output.
  onEvent?: (event: ActionEvent) => void;
};

// A line of a long-running action: progress to show, a question its next reply answers, or its output, always last.
type ActionEvent = { progress: string } | { ask: string } | { output: unknown };

export type ProviderRunResult =
  | { status: 0 | 1; output: Record<string, unknown> }
  | { status: 3; stderr: string };

type VerifiedWithStore = VerifiedExtension & { realStore: string };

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
// An extension that ships with CedarLoom is checked against its build instead, whatever the store holds under its id.
function verifyApprovedExtension(store: string, id: string, git: string, env: NodeJS.ProcessEnv): VerifiedWithStore {
  const realStore = verifyStoreDir(store);
  if (isBuiltIn(id)) return { ...verifyBuiltIn(id, env), realStore: realStore ?? store };
  if (!realStore) throw new Error(`${id} is not in the store`);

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

  const storeEntries = readdirSync(realStore);
  const verified = verifyApprovedFolder(realStore, realStore, storeEntries, id, approvedCommit, manifest, git);
  return { ...verified, realStore };
}

/** The folder, commit and manifest of an extension that may run, checked anew. */
export const approvedExtension = (id: string, env: NodeJS.ProcessEnv): VerifiedExtension =>
  verifyApprovedExtension(join(stateFolder(env), 'extensions'), id, resolveLimits({ env }).git, env);

// The command line of programRel: walks each of its path segments inside the extension's folder, rejecting .git segments and symbolic links,
// and verifies the exact path is a tracked regular blob in the approved commit. A bundle's files carry no executable bit, so Node runs a
// built-in extension's.
function verifiedCommand({ realFolder, commit, localGit }: VerifiedExtension, programRel: string): string[] {
  if (!inFolder(programRel)) throw new Error(`executable path is not strictly inside the extension folder: ${escaped(programRel)}`);
  if (localGit) {
    let treeEntry: string;
    try {
      treeEntry = localGit('ls-tree', '-z', commit, '--', programRel);
    } catch (e) {
      throw new Error(`cannot verify executable ${escaped(programRel)} in approved commit: ${gitStderr(e)}`);
    }
    const treeParts = treeEntry.split('\0').filter(Boolean);
    const blobMatch = treeParts.length === 1
      ? /^(100644|100755) blob ([0-9a-f]{40}|[0-9a-f]{64})\t([\s\S]+)$/.exec(treeParts[0]!)
      : null;
    if (!blobMatch || blobMatch[3] !== programRel) {
      throw new Error(`executable ${escaped(programRel)} is not a tracked regular file in approved commit ${commit}`);
    }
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
  return localGit ? [realProgram] : [process.execPath, realProgram];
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
    if (hasSecretSchema(schema)) throw new Error(`settings.json: ${id}.${escaped(key)} is marked secret: tokens stay out of extensions`);
    const errs = validateSchema(schema, value);
    if (errs.length) throw new Error(`settings.json: ${id}.${escaped(key)} failed schema:\n${errs.map((e) => `  ${e}`).join('\n')}`);
    out[key] = value;
  }
  return out;
}

function buildScrubbedEnv(sourceEnv: NodeJS.ProcessEnv, extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = { ...extra };
  for (const name of EXT_ENV_ALLOWLIST) {
    const val = sourceEnv[name];
    if (val !== undefined) env[name] = val;
  }
  env['GIT_TERMINAL_PROMPT'] = '0';
  return env;
}

// Spawns an extension executable in its own process group with scrubbed env, stdin settings JSON, timeout, and output caps.
// The process group of each extension process that runs, killed when this process exits, as a watcher that a signal ends mid-poll
// does: the group was started detached, so it would outlive its timeout.
const live = new Set<number>();
// Kills the process group of each extension process that runs: each run then ends with its signal, after its own clean-up.
export function stopExtensionRuns() {
  for (const group of live) killGroup(group);
}
process.on('exit', stopExtensionRuns);

// Kills a long-running action's group once the process that started it is gone: SIGKILL runs no exit handler. It ends when the group does.
// shortcut: it polls each second, so a group ends within about 2 seconds of the kill, and a reused parent pid keeps it alive until the group ends.
const WATCHDOG = `const [parent, group] = process.argv.slice(1).map(Number);
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
setInterval(() => {
  if (!alive(-group)) process.exit();
  if (!alive(parent)) { try { process.kill(-group, 'SIGKILL'); } catch {} process.exit(); }
}, 1000);`;

function spawnExtensionProcess(
  label: string,
  realFolder: string,
  [file = '', ...args]: string[],
  settings: Record<string, unknown>,
  opts: {
    timeoutMs: number;
    maxOutputBytes: number;
    env: NodeJS.ProcessEnv;
    extraEnv?: Record<string, string>;
    // Lines written after the settings line, stdin ending with them; a throw ends the run.
    stdin?: AsyncIterator<string>;
    // Each stdout line as it comes; true ends stdin, as no more lines are written; a throw ends the run.
    onLine?: (line: string) => boolean;
  },
): Promise<RawProcessResult> {
  return new Promise((resolveRun, rejectRun) => {
    const env = buildScrubbedEnv(opts.env, opts.extraEnv);
    const child = spawn(file, args, {
      cwd: realFolder,
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
      detached: true,
      windowsHide: true,
    });
    if (child.pid) {
      live.add(child.pid);
      if (opts.onLine) spawn(process.execPath, ['-e', WATCHDOG, String(process.pid), String(child.pid)], { detached: true, stdio: 'ignore', env: {} }).on('error', () => {}).unref();
    }

    let settled = false;
    let exited = false;
    const stdoutChunks: Buffer[] = [];
    let stdoutBytes = 0;
    const stderrChunks: Buffer[] = [];
    let stderrBytes = 0;

    const killRunning = () => { if (!exited) killGroup(child.pid); };
    const destroyStreams = () => {
      child.stdin.destroy();
      child.stdout.destroy();
      child.stderr.destroy();
    };
    const failRun = (message: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      killRunning();
      destroyStreams();
      void opts.stdin?.return?.();
      rejectRun(new Error(message));
    };
    const decoder = new StringDecoder('utf8');
    let inputDone = false;
    let partial = '';
    const lines = (text: string) => {
      const parts = (partial + text).split('\n');
      partial = parts.pop()!;
      for (const line of parts) {
        if (settled) return;
        try {
          if (opts.onLine?.(line) && !inputDone) { inputDone = true; child.stdin.end(); }
        } catch (e) { failRun((e as Error).message); }
      }
    };

    const timer = setTimeout(() => {
      failRun(`${label} timed out after ${opts.timeoutMs}ms`);
    }, opts.timeoutMs);

    child.stdin.on('error', () => {
      // Child may exit before reading stdin (EPIPE / ECONNRESET / ERR_STREAM_DESTROYED).
    });
    if (opts.stdin === undefined) child.stdin.end(`${JSON.stringify(settings)}\n`);
    else {
      const replies = opts.stdin;
      child.stdin.write(`${JSON.stringify(settings)}\n`);
      void (async () => {
        try {
          for (;;) {
            const next = await replies.next();
            if (settled || inputDone) return;
            if (next.done) { inputDone = true; child.stdin.end(); return; }
            // An action that does not read its replies holds the next one here, not in this process's memory.
            if (child.stdin.destroyed) return;
            // A write error goes to the stdin error listener above: the exit and output decide the run.
            if (!child.stdin.write(`${next.value}\n`)) await new Promise((go) => { child.stdin.once('drain', go); child.stdin.once('close', go); });
          }
        } catch (e) { failRun((e as Error).message); }
      })();
    }

    child.stdout.on('data', (chunk: Buffer) => {
      if (settled) return;
      if (stdoutBytes + chunk.length > opts.maxOutputBytes) {
        failRun(`${label} output exceeded ${opts.maxOutputBytes} bytes`);
        return;
      }
      stdoutBytes += chunk.length;
      if (opts.onLine) lines(decoder.write(chunk));
      else stdoutChunks.push(chunk);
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
      if (!settled) killRunning();
      exited = true;
      if (child.pid) live.delete(child.pid);
    });

    child.on('close', (code, signal) => {
      // The last line may lack its newline; a failed run's lines are not read, its exit says why.
      if (opts.onLine && code === 0 && signal === null) lines(`${decoder.end()}\n`);
      if (settled) return;
      settled = true;
      void opts.stdin?.return?.();
      clearTimeout(timer);
      killRunning();
      resolveRun({
        code,
        signal,
        stdout: Buffer.concat(stdoutChunks).toString('utf8'),
        stderr: Buffer.concat(stderrChunks).toString('utf8').trim(),
      });
    });
  });
}

export function escapeLines(text: string): string {
  return text.split('\n').map((line) => escaped(line)).join('\n');
}

// The commit an action was granted at (cedarloom ext grant), or undefined for none; a grants.json that cannot be read throws.
function grantedCommit(realStore: string, id: string, action: string): string | undefined {
  const all = readRegularJsonFile(join(realStore, 'grants.json'), 'grants.json');
  const mine = isObject(all) && Object.hasOwn(all, id) ? all[id] : undefined;
  const commit = isObject(mine) && Object.hasOwn(mine, action) ? mine[action] : undefined;
  return typeof commit === 'string' ? commit : undefined;
}

const CLONES = fileURLToPath(new URL('../../watcher/src/clones.mts', import.meta.url));
// The watched repositories with their clones that a command with repos gets, from packages/watcher/src/clones.mts as a child process: this layer never
// imports the watcher.
function watchedClones(): { repo: string; clone: string }[] {
  let out: string;
  try {
    out = execFileSync(process.execPath, [CLONES], { encoding: 'utf8', env: process.env, stdio: ['ignore', 'pipe', 'pipe'], timeout: 120_000, killSignal: 'SIGKILL', windowsHide: true });
  } catch (e) {
    throw new Error(`the watched repositories were not read: ${escaped(String((e as { stderr?: unknown }).stderr ?? '').trim().split('\n').at(-1) || String((e as { code?: unknown }).code ?? 'it ended without a reason'))}`);
  }
  let clones: unknown;
  try { clones = JSON.parse(out); } catch { /* refused below */ }
  if (!Array.isArray(clones) || !clones.every((c) => isObject(c) && typeof c['repo'] === 'string' && typeof c['clone'] === 'string')) throw new Error('the watched repositories were not read: no list of repositories and clones');
  return clones as { repo: string; clone: string }[];
}

// Verifies approval, folder integrity, input/output schemas, and settings, then runs one declared command or action and returns its validated JSON.
export async function runExtensionCommand(store: string, id: string, commandName: string, opts: RunOptions = {}): Promise<unknown> {
  if (!ID.test(id)) throw new Error(`invalid extension id: ${escaped(id)}`);
  if (!NAME.test(commandName)) throw new Error(`invalid command name: ${escaped(commandName)}`);

  const { timeoutMs, maxOutputBytes, env, git } = resolveLimits(opts);
  const verified = verifyApprovedExtension(store, id, git, env);
  if (opts.commit !== undefined && opts.commit !== verified.commit) throw new Error(`${id} is at commit ${verified.commit}, not ${opts.commit}`);
  if (opts.point !== undefined) return runCheck(verified, id, commandName, opts.point, opts, { timeoutMs, maxOutputBytes, env });
  const rawCommands = own(verified.manifest, 'commands');
  const rawActions = own(verified.manifest, 'actions');
  const commandEntry = Array.isArray(rawCommands)
    ? rawCommands.find((c) => isObject(c) && own(c, 'name') === commandName)
    : undefined;
  const actionEntry = Array.isArray(rawActions)
    ? rawActions.find((a) => isObject(a) && own(a, 'name') === commandName)
    : undefined;
  if (isObject(commandEntry) && isObject(actionEntry)) {
    throw new Error(`${id}: ${escaped(commandName)} matches both a command and an action`);
  }
  const kind = isObject(commandEntry) ? 'command' : isObject(actionEntry) ? 'action' : null;
  const entry = commandEntry ?? actionEntry;
  if (!kind || !isObject(entry)) throw new Error(`${id} has no command or action ${escaped(commandName)}`);
  // ext grant refuses an action that takes an input or runs long, so a grant of one is not one the owner gave.
  const askedEachRun = own(entry, 'input') !== undefined || own(entry, 'timeout') !== undefined;
  if (kind === 'action' && opts.confirmed !== true && (askedEachRun || grantedCommit(verified.realStore, id, commandName) !== verified.commit)) {
    throw new Error(`${id} action ${commandName} runs only on the owner's confirmation (ext run --confirm) or a grant at ${verified.commit} (cedarloom ext grant ${id} ${commandName})`);
  }

  const argv = own(entry, 'argv');
  const outputSchema = own(entry, 'output');
  if (!isStringArray(argv) || argv.length === 0 || !isObject(outputSchema)) {
    throw new Error(`${id} ${kind} ${commandName} has an invalid manifest entry`);
  }

  // Validate output schema and optional action input BEFORE spawning any outside code.
  const sErrors = schemaErrors(outputSchema);
  if (sErrors.length) {
    throw new Error(`extension ${id} ${kind} ${commandName} output schema is invalid:\n${sErrors.map((e) => `  ${e}`).join('\n')}`);
  }

  const extraArgs: string[] = [];
  const hasInput = opts.hasInput === true || opts.input !== undefined;
  const rowColumn = kind === 'action' ? own(entry, 'row') : undefined;
  if (kind === 'command') {
    if (hasInput) throw new Error(`extension ${id} command ${commandName} takes no --input`);
    if (opts.row !== undefined) throw new Error(`extension ${id} command ${commandName} takes no --row`);
    if (own(entry, 'repos') === true) extraArgs.push(JSON.stringify({ repos: watchedClones() }));
  } else {
    if (rowColumn === undefined && opts.row !== undefined) throw new Error(`extension ${id} action ${commandName} acts on no row`);
    if (rowColumn !== undefined && opts.row === undefined) throw new Error(`extension ${id} action ${commandName} requires --row`);
    const inputSchema = own(entry, 'input');
    if (inputSchema === undefined) {
      if (hasInput) throw new Error(`extension ${id} action ${commandName} declares no input schema`);
    } else {
      if (!isObject(inputSchema)) throw new Error(`extension ${id} action ${commandName} input schema is invalid`);
      const inSchemaErrors = schemaErrors(inputSchema);
      if (inSchemaErrors.length) {
        throw new Error(`extension ${id} action ${commandName} input schema is invalid:\n${inSchemaErrors.map((e) => `  ${e}`).join('\n')}`);
      }
      if (!hasInput) throw new Error(`extension ${id} action ${commandName} requires --input`);
      const inErrors = validateSchema(inputSchema, opts.input);
      if (inErrors.length) {
        throw new Error(`extension ${id} action ${commandName} input failed schema:\n${inErrors.map((e) => `  ${e}`).join('\n')}`);
      }
      if (JSON.stringify(opts.input) === undefined) {
        throw new Error(`extension ${id} action ${commandName} input could not be serialized as JSON`);
      }
      // A row action gets its row key beside its input, in the same one JSON argument.
      extraArgs.push(JSON.stringify(opts.row === undefined ? opts.input : { row: opts.row, input: opts.input }));
    }
    if (inputSchema === undefined && opts.row !== undefined) extraArgs.push(JSON.stringify({ row: opts.row }));
  }

  const command = verifiedCommand(verified, argv[0]!);
  const settings = readExtensionSettings(verified.realStore, id, verified.manifest);
  const label = `extension ${id} ${kind} ${commandName}`;
  // A long-running action: its declared limit, its replies checked against reply, and its stdout read as lines.
  const declared = kind === 'action' ? own(entry, 'timeout') : undefined;
  const long = typeof declared === 'number' ? { seconds: declared, reply: own(entry, 'reply'), output: undefined as { value: unknown } | undefined } : null;
  const res = await spawnExtensionProcess(label, verified.realFolder, [...command, ...argv.slice(1), ...extraArgs], settings, {
    timeoutMs: long && opts.timeoutMs === undefined ? long.seconds * 1000 : timeoutMs,
    maxOutputBytes,
    env,
    ...(long && isObject(long.reply) && opts.replies ? { stdin: checkedReplies(label, long.reply, opts.replies()) } : {}),
    ...(long ? { onLine: (line: string) => (long.output = actionLine(label, line, long.output, long.reply !== undefined, opts.onEvent)) !== undefined } : {}),
  });

  if (res.signal !== null || res.code !== 0) {
    const detail = res.stderr ? `: ${escaped(res.stderr)}` : '';
    throw new Error(`${label} failed (${res.signal ? `signal ${res.signal}` : `exit ${res.code}`})${detail}`);
  }

  let parsed: unknown;
  if (long) {
    if (!long.output) throw new Error(`${label} ended without an output line`);
    parsed = long.output.value;
  } else {
    try {
      parsed = JSON.parse(res.stdout);
    } catch (e) {
      throw new Error(`${label} output is not valid JSON: ${escaped((e as Error).message)}`);
    }
  }

  const errs = validateSchema(outputSchema, parsed);
  if (errs.length) {
    throw new Error(`${label} output failed schema:\n${errs.map((e) => `  ${e}`).join('\n')}`);
  }
  if (long) opts.onEvent?.({ output: parsed });
  return parsed;
}

// Each reply line as one JSON text, after its check against the action's reply schema; a line that fails ends the run.
async function* checkedReplies(label: string, schema: Record<string, unknown>, lines: AsyncIterable<string>): AsyncGenerator<string> {
  for await (const line of lines) {
    if (Buffer.byteLength(line, 'utf8') > MAX_REPLY_BYTES) throw new Error(`${label} reply is longer than ${MAX_REPLY_BYTES} bytes`);
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch (e) {
      // The parser quotes the text it read: a secret reply keeps it out of the error.
      throw new Error(`${label} reply must be valid JSON${hasSecretSchema(schema) ? '' : `: ${escaped((e as Error).message)}`}`);
    }
    if (hasNonFiniteNumber(value)) throw new Error(`${label} reply must not hold a number too large for JSON`);
    const errs = validateSchema(schema, value);
    if (errs.length) throw new Error(`${label} reply failed schema:\n${errs.map((e) => `  ${e}`).join('\n')}`);
    yield safeJson(value);
  }
}

// One stdout line of a long-running action: {"progress": text} and {"ask": text}, where it declares reply, go to onEvent,
// {"output": value} is kept and ends what it may print; a blank line is skipped, and any other line ends the run.
function actionLine(label: string, line: string, output: { value: unknown } | undefined, replies: boolean, onEvent: RunOptions['onEvent']): { value: unknown } | undefined {
  if (!line.trim()) return output;
  if (output) throw new Error(`${label} printed a line after its output`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch (e) {
    throw new Error(`${label} printed a line that is not JSON: ${escaped((e as Error).message)}`);
  }
  if (isObject(parsed) && Object.keys(parsed).length === 1) {
    const progress = own(parsed, 'progress');
    const ask = own(parsed, 'ask');
    if (typeof progress === 'string') { onEvent?.({ progress }); return undefined; }
    if (typeof ask === 'string') {
      if (!replies) throw new Error(`${label} asks, but declares no reply`);
      onEvent?.({ ask });
      return undefined;
    }
    if (Object.hasOwn(parsed, 'output')) return { value: parsed['output'] };
  }
  throw new Error(`${label} printed a line other than {"progress": text}, {"ask": text} or {"output": value}`);
}

// The check name of extension id's manifest, which must name point.
function checkAt(manifest: Record<string, unknown>, id: string, name: string, point: string): Record<string, unknown> {
  const rawChecks = own(manifest, 'checks');
  const entry = Array.isArray(rawChecks) ? rawChecks.find((c) => isObject(c) && own(c, 'name') === name) : undefined;
  if (!isObject(entry)) throw new Error(`${id} has no check ${escaped(name)}`);
  const points = own(entry, 'points');
  if (!Array.isArray(points) || !points.includes(point)) throw new Error(`extension ${id} check ${name} does not run at ${escaped(point)}`);
  return entry;
}

// Why the ext step <extension id>/<check> runs nothing at point, or null where ext run starts it: the checks ext run makes before the
// check's code runs (the store, the approval at the commit it holds, the folder against that commit, the check naming the point).
export function checkNotAt(ext: string, point: string, env: NodeJS.ProcessEnv = process.env): string | null {
  const step = parseExtensionProvider(ext);
  if (!step) return `${escaped(ext)} is no <extension id>/<check>`;
  try {
    checkAt(approvedExtension(step.id, env).manifest, step.id, step.provider, point);
    return null;
  } catch (e) { return (e as Error).message.split('\n')[0] ?? ''; }
}

// Runs the check of an approved extension (verified) that names point, with the path of its input file (mode 0600, in a folder of mode
// 0700 that it removes after) as its last argument, in a step environment: git without the system or global config and gh with an empty config folder, so no token of this machine reaches it (packages/flow/src/point-step.mts).
async function runCheck(verified: VerifiedWithStore, id: string, name: string, point: string, opts: RunOptions, limits: { timeoutMs: number; maxOutputBytes: number; env: NodeJS.ProcessEnv }): Promise<unknown> {
  const entry = checkAt(verified.manifest, id, name, point);
  const argv = own(entry, 'argv');
  const outputSchema = own(entry, 'output');
  if (!isStringArray(argv) || argv.length === 0 || !isObject(outputSchema)) throw new Error(`${id} check ${name} has an invalid manifest entry`);
  const sErrors = schemaErrors(outputSchema);
  if (sErrors.length) throw new Error(`extension ${id} check ${name} output schema is invalid:\n${sErrors.map((e) => `  ${e}`).join('\n')}`);
  const serialized = JSON.stringify(opts.input);
  if (serialized === undefined) throw new Error(`extension ${id} check ${name} requires point input`);
  const command = verifiedCommand(verified, argv[0]!);
  const settings = readExtensionSettings(verified.realStore, id, verified.manifest);
  const label = `extension ${id} check ${name}`;
  const dir = mkdtempSync(join(tmpdir(), 'cedarloom-check-'));
  let res: RawProcessResult;
  try {
    const gh = mkdtempSync(join(dir, 'gh-'));
    const inputFile = resolve(dir, 'input.json');
    writeFileSync(inputFile, serialized, { flag: 'wx', mode: 0o600 });
    res = await spawnExtensionProcess(label, verified.realFolder, [...command, ...argv.slice(1), inputFile], settings, { ...limits, extraEnv: { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: devNull, GH_CONFIG_DIR: gh } });
  } finally { rmSync(dir, { recursive: true, force: true }); }
  if (res.signal !== null || res.code !== 0) throw new Error(`${label} failed (${res.signal ? `signal ${res.signal}` : `exit ${res.code}`})${res.stderr ? `: ${escaped(res.stderr)}` : ''}`);
  let parsed: unknown;
  try { parsed = JSON.parse(res.stdout); } catch (e) { throw new Error(`${label} output is not valid JSON: ${escaped((e as Error).message)}`); }
  const errs = validateSchema(outputSchema, parsed);
  if (errs.length) throw new Error(`${label} output failed schema:\n${errs.map((e) => `  ${e}`).join('\n')}`);
  return parsed;
}

// The schemas core holds for capability's extension providers (providers/<capability>/extension.schema.json): <subcommand>.input, the
// one JSON argument core passes after the subcommand where the subcommand takes one, and <subcommand>.output, what it prints.
const capabilitySchemas = new Map<ProviderCapability, Record<string, unknown>>();
function providerSchema(capability: ProviderCapability, subcommand: string, part: 'input' | 'output'): Record<string, unknown> | undefined {
  let defs = capabilitySchemas.get(capability);
  if (!defs) {
    defs = (JSON.parse(readFileSync(new URL(`../../providers/src/${capability}/extension.schema.json`, import.meta.url), 'utf8')) as { $defs: Record<string, unknown> }).$defs;
    capabilitySchemas.set(capability, defs);
  }
  const schema = own(defs, `${subcommand}.${part}`);
  return isObject(schema) ? schema : undefined;
}

// The capabilities whose subcommand gets its JSON argument as the path of a file holding it (mode 0600, in a folder of mode 0700 that
// the run removes after): a batch's prompts can pass the size an argument may have.
const INPUT_IN_FILE: readonly ProviderCapability[] = ['batch'];

// Verifies approval, folder integrity, provider capability and settings, then runs one declared provider with subcommandArgs in the
// ext run environment and validates its JSON output against core's schema of the capability's subcommand.
export async function runExtensionProvider(
  store: string,
  id: string,
  providerName: string,
  capability: ProviderCapability,
  subcommandArgs: string[],
  opts: RunOptions = {},
): Promise<ProviderRunResult> {
  if (!ID.test(id)) throw new Error(`invalid extension id: ${escaped(id)}`);
  if (!NAME.test(providerName)) throw new Error(`invalid provider name: ${escaped(providerName)}`);
  if (!(PROVIDER_CAPABILITIES as readonly string[]).includes(capability)) throw new Error(`invalid capability name: ${escaped(capability)}`);
  if (!isStringArray(subcommandArgs) || subcommandArgs.some((a) => a.includes('\0'))) {
    throw new Error(`invalid provider arguments for ${id}/${providerName}`);
  }
  const subcommand = subcommandArgs[0] ?? '';
  const outputSchema = providerSchema(capability, subcommand, 'output');
  if (!outputSchema) throw new Error(`a ${capability} provider has no subcommand ${escaped(subcommand)}`);
  const inputSchema = providerSchema(capability, subcommand, 'input');
  if (inputSchema) {
    let input: unknown;
    try { input = subcommandArgs.length === 2 ? JSON.parse(subcommandArgs[1]!) : undefined; } catch { input = undefined; }
    const errs = input === undefined ? ['must be one JSON argument'] : validateSchema(inputSchema, input);
    if (errs.length) throw new Error(`${capability} ${subcommand} input for ${id}/${providerName}:\n${errs.map((e) => `  ${e}`).join('\n')}`);
  }

  const { timeoutMs, maxOutputBytes, env, git } = resolveLimits(opts);
  const verified = verifyApprovedExtension(store, id, git, env);
  const rawProviders = own(verified.manifest, 'providers');
  const entry = Array.isArray(rawProviders)
    ? rawProviders.find((p) => isObject(p) && own(p, 'name') === providerName)
    : undefined;
  if (!isObject(entry)) throw new Error(`${id} has no provider ${escaped(providerName)}`);
  if (own(entry, 'capability') !== capability) {
    throw new Error(`${id}/${providerName} has capability ${escaped(String(own(entry, 'capability')))}, not ${capability}`);
  }

  const argv = own(entry, 'argv');
  if (!isStringArray(argv) || argv.length === 0) {
    throw new Error(`${id} provider ${providerName} has an invalid manifest entry`);
  }

  const command = verifiedCommand(verified, argv[0]!);
  const settings = readExtensionSettings(verified.realStore, id, verified.manifest);
  const label = `extension ${id} provider ${providerName}`;
  const dir = inputSchema && INPUT_IN_FILE.includes(capability) ? mkdtempSync(join(tmpdir(), 'cedarloom-provider-')) : undefined;
  let res: RawProcessResult;
  try {
    let args = subcommandArgs;
    if (dir) {
      const inputFile = resolve(dir, 'input.json');
      writeFileSync(inputFile, subcommandArgs[1]!, { flag: 'wx', mode: 0o600 });
      args = [subcommand, inputFile];
    }
    res = await spawnExtensionProcess(label, verified.realFolder, [...command, ...argv.slice(1), ...args], settings, { timeoutMs, maxOutputBytes, env });
  } finally { if (dir) rmSync(dir, { recursive: true, force: true }); }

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
