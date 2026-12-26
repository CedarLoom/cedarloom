// The child processes of the cedarloom command: a program found on PATH and run to its end, one started without waiting, each also as
// a command line for /bin/sh, and a gate on how many run.
import { type ChildProcess, spawn, type SpawnOptions, spawnSync, type SpawnSyncOptions, type SpawnSyncReturns } from 'node:child_process';
import { statSync } from 'node:fs';
import { delimiter, isAbsolute, join, win32 } from 'node:path';
import { killGroup } from '@cedarloom/shared/process-group';

type StartOptions = SpawnOptions & { input?: string | undefined };
type Ran = { status: number; signal?: NodeJS.Signals | null; stdout: string; stderr: string };

// A program that cannot start (not on PATH, say) fails as one that exits 127.
const ran = (file: string, out: SpawnSyncReturns<string | Buffer>): Ran => {
  if (out.error) return { status: 127, stdout: '', stderr: `${file} did not run: ${out.error.message}` };
  return { status: out.status ?? 1, signal: out.signal, stdout: String(out.stdout ?? ''), stderr: String(out.stderr ?? '').trim() };
};

// What cmd.exe still reads inside quotes: a quote, %VAR% expansion, a line break, and a backslash before the closing quote, which
// the program's own parsing reads as an escaped quote. An argument may not hold ! either, which a batch file that turns delayed
// expansion on would read; the program's own path may, as a user name can, since /v:off keeps cmd.exe from reading it.
const CMD_READS = /["%\r\n]|\\$/;
const ARG_READS = /["%!\r\n]|\\$/;

/** Starts cmd.exe with the command line in argv[4], verbatim, and after argv[1] milliseconds, if above 0 and cmd.exe still runs,
 *  ends its process tree with taskkill at argv[2], since a kill of cmd.exe alone leaves the program it started running; should
 *  taskkill fail, it kills cmd.exe itself. Exits with the program's code, 124 at the time limit. */
export const SUPERVISOR = `const [, limit, taskkill, cmd, line] = process.argv;
const { spawn, spawnSync } = require('node:child_process');
const child = spawn(cmd, ['/d', '/v:off', '/s', '/c', line], { stdio: 'inherit', windowsVerbatimArguments: true, windowsHide: true });
let late = false;
const stop = () => {
  late = true;
  if (child.exitCode !== null) return;
  spawnSync(taskkill, ['/T', '/F', '/PID', String(child.pid)], { windowsHide: true });
  if (child.exitCode === null) child.kill('SIGKILL');
};
const timer = Number(limit) > 0 ? setTimeout(stop, Number(limit)) : undefined;
child.on('error', (error) => { clearTimeout(timer); console.error(error.message); process.exitCode = 127; });
child.on('exit', (code) => { clearTimeout(timer); if (late) console.error('stopped at the time limit of ' + limit + ' ms'); process.exitCode = late ? 124 : code ?? 1; });`;

type Invocation = { file: string; args: string[]; supervised: boolean } | { refused: string };

/** How `file` starts with `args` on `platform`: as it is, or on Windows a .cmd or .bat program, such as npm.cmd, through System32's
 *  cmd.exe, which alone starts one, with each argument quoted, under SUPERVISOR, which takes over the `timeout`. Refused when the
 *  path or an argument holds what cmd.exe would read. */
export const invocation = (file: string, args: string[], timeout = 0, platform: NodeJS.Platform = process.platform, systemRoot = process.env['SystemRoot'] ?? 'C:\\Windows'): Invocation => {
  if (platform !== 'win32' || !/\.(?:cmd|bat)$/i.test(file)) return { file, args, supervised: false };
  if (CMD_READS.test(file)) return { refused: 'its path holds a character cmd.exe would read' };
  if (args.some((a) => ARG_READS.test(a))) return { refused: 'an argument holds a character cmd.exe would read' };
  const system = win32.join(systemRoot, 'System32');
  const line = `"${[file, ...args].map((a) => `"${a}"`).join(' ')}"`;
  return { file: process.execPath, args: ['-e', SUPERVISOR, String(timeout), win32.join(system, 'taskkill.exe'), win32.join(system, 'cmd.exe'), line], supervised: true };
};

// The options of a supervised start, which keeps the time limit to itself.
const unlimited = <T extends { timeout?: number | undefined; killSignal?: unknown }>(options: T, supervised: boolean) => {
  if (!supervised) return options;
  const { timeout: _timeout, killSignal: _killSignal, ...rest } = options;
  return rest;
};

const unsafe = (file: string, refused: string): Ran => ({ status: 127, stdout: '', stderr: `${file} did not run: ${refused}` });

// A program run without a shell, so an argument, such as a path read from the plugin's install folder, is never read as a command
// line: a command line runs through runLine or startedLine alone.
export const run = (file: string, args: string[], options: SpawnSyncOptions = {}) => {
  const how = invocation(file, args, options.timeout);
  if ('refused' in how) return unsafe(file, how.refused);
  return ran(file, spawnSync(how.file, how.args, { encoding: 'utf8', ...unlimited(options, how.supervised), shell: false }));
};

// A command line, such as a session provider's open command, run by /bin/sh.
export const runLine = (line: string, options: SpawnSyncOptions = {}) => ran('/bin/sh', spawnSync('/bin/sh', ['-c', line], { encoding: 'utf8', ...options }));

// The output and exit status of a child started, once it closes.
const settled = (file: string, child: ChildProcess, input: string | undefined) => new Promise<ReturnType<typeof ran>>((done) => {
  let stdout = '', stderr = '';
  child.stdout?.setEncoding('utf8').on('data', (d: string) => { stdout += d; });
  child.stderr?.setEncoding('utf8').on('data', (d: string) => { stderr += d; });
  child.on('error', (e) => done({ status: 127, stdout: '', stderr: `${file} did not run: ${e.message}` }));
  child.on('close', (status) => done({ status: status ?? 1, stdout, stderr: stderr.trim() }));
  child.stdin?.on('error', () => { /* a child that exits before reading its input fails by its status */ }).end(input ?? '');
});

// The process groups that run under a time limit. No signal of the terminal reaches a group of its own, so one that stops this command
// ends them first.
const groups = new Set<number>();
const STOPS = ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGQUIT'] as const;
const listening = (on: boolean) => { for (const signal of STOPS) { process.off(signal, stopAll); if (on) process.on(signal, stopAll); } };
function stopAll(signal: NodeJS.Signals) {
  for (const pid of groups) killGroup(pid);
  listening(false);
  process.kill(process.pid, signal);
}

// Whether a start with this time limit gets a process group of its own; Windows has none.
const grouped = (timeout: number | undefined) => Boolean(timeout) && process.platform !== 'win32';
// The options of a start, its time limit and input apart.
const apart = ({ input, timeout, killSignal: _killSignal, ...rest }: StartOptions) => ({ limits: { input, timeout }, options: { windowsHide: true, ...rest, detached: grouped(timeout) } });
// The output and exit status of the child that start gives, with the options of apart, whose group ends at its time limit: a kill of the program
// alone leaves one it started, which may hold the output open. On Windows the program alone ends.
async function toEnd(file: string, start: () => ChildProcess, { input, timeout }: ReturnType<typeof apart>['limits']) {
  const own = grouped(timeout);
  // Before the start: a stop signal right after it would end this command alone.
  if (own) listening(true);
  const child = start(), { pid } = child;
  if (own && pid) groups.add(pid);
  let late = false;
  const timer = timeout ? setTimeout(() => {
    late = true;
    if (own) killGroup(pid); else child.kill('SIGKILL');
    // What left the group may still hold the output.
    child.stdout?.destroy();
    child.stderr?.destroy();
  }, timeout) : undefined;
  // What was cut off is a failure, also where the program itself had ended well.
  try { const out = await settled(file, child, input); return late ? { ...out, status: out.status || 1 } : out; } finally {
    clearTimeout(timer);
    if (pid) groups.delete(pid);
    if (!groups.size) listening(false);
  }
}

// run, without waiting for the child, so several run at once.
export const started = (file: string, args: string[], options: StartOptions = {}) => {
  const how = invocation(file, args, options.timeout);
  if ('refused' in how) return Promise.resolve(unsafe(file, how.refused));
  const { limits, options: given } = apart(unlimited(options, how.supervised));
  return toEnd(file, () => spawn(how.file, how.args, { ...given, shell: false }), limits);
};

// runLine, without waiting for the child.
export const startedLine = (line: string, options: StartOptions = {}) => {
  const { limits, options: given } = apart(options);
  return toEnd('/bin/sh', () => spawn('/bin/sh', ['-c', line], given), limits);
};

// Runs each task it is given, at most limit at once, the others waiting in turn.
export function gate(limit: number) {
  let free = limit;
  const waiting: (() => void)[] = [];
  return async <T,>(task: () => Promise<T>): Promise<T> => {
    if (free > 0) free -= 1;
    else await new Promise<void>((go) => waiting.push(go));
    try { return await task(); } finally {
      const next = waiting.shift();
      if (next) next();
      else free += 1;
    }
  };
}

// A user tool as the watcher's capacity check finds it: a file in PATH's absolute folders.
// The file names a program goes by: on Windows its name with each extension in PATHEXT, such as npm.cmd, as Windows looks it up.
const programFiles = (name: string, env: NodeJS.ProcessEnv, platform: NodeJS.Platform) =>
  platform === 'win32' ? (env['PATHEXT'] ?? '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean).map((ext) => name + ext.toLowerCase()) : [name];
export const onPath = (name: string, env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform) => (env['PATH'] ?? '').split(delimiter).filter((f) => isAbsolute(f)).flatMap((f) => programFiles(name, env, platform).map((file) => join(f, file))).find((p) => { try { return statSync(p).isFile(); } catch { return false; } });
