// The child processes of the cedarloom command: a program run to its end, one started without waiting, each also as a command line
// for /bin/sh, and a gate on how many run.
import { spawn, spawnSync, type ChildProcess, type SpawnOptions, type SpawnSyncOptions, type SpawnSyncReturns } from 'node:child_process';
import { win32 } from 'node:path';

type StartOptions = SpawnOptions & { input?: string | undefined };

// A program that cannot start (not on PATH, say) fails as one that exits 127.
const ran = (file: string, out: SpawnSyncReturns<string | Buffer>) => {
  if (out.error) return { status: 127, stdout: '', stderr: `${file} did not run: ${out.error.message}` };
  return { status: out.status ?? 1, stdout: String(out.stdout ?? ''), stderr: String(out.stderr ?? '').trim() };
};

// What cmd.exe still reads in a quoted argument: a quote, %VAR% and !VAR! expansion, a line break, and a backslash before the
// closing quote, which the program's own parsing reads as an escaped quote.
const CMD_READS = /["%!\r\n]|\\$/;

/** How `file` starts with `args` on `platform`: as it is, or on Windows a .cmd or .bat program, such as npm.cmd, through System32's
 *  cmd.exe, which alone starts one, with each argument quoted. Null when an argument holds what cmd.exe would read. */
export const invocation = (file: string, args: string[], platform: NodeJS.Platform = process.platform, systemRoot = process.env['SystemRoot'] ?? 'C:\\Windows') => {
  if (platform !== 'win32' || !/\.(?:cmd|bat)$/i.test(file)) return { file, args, verbatim: false };
  if ([file, ...args].some((a) => CMD_READS.test(a))) return null;
  return { file: win32.join(systemRoot, 'System32', 'cmd.exe'), args: ['/d', '/s', '/c', `"${[file, ...args].map((a) => `"${a}"`).join(' ')}"`], verbatim: true };
};

const unsafe = (file: string) => ({ status: 127, stdout: '', stderr: `${file} did not run: an argument holds a character cmd.exe would read` });

// A program run without a shell, so an argument, such as a path read from the plugin's install folder, is never read as a command
// line: a command line runs through runLine or startedLine alone.
export const run = (file: string, args: string[], options: SpawnSyncOptions = {}) => {
  const how = invocation(file, args);
  if (how === null) return unsafe(file);
  return ran(file, spawnSync(how.file, how.args, { encoding: 'utf8', ...options, shell: false, windowsVerbatimArguments: how.verbatim }));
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

// run, without waiting for the child, so several run at once.
export const started = (file: string, args: string[], options: StartOptions = {}) => {
  const { input, ...rest } = options;
  const how = invocation(file, args);
  if (how === null) return Promise.resolve(unsafe(file));
  return settled(file, spawn(how.file, how.args, { windowsHide: true, ...rest, shell: false, windowsVerbatimArguments: how.verbatim }), input);
};

// runLine, without waiting for the child.
export const startedLine = (line: string, options: StartOptions = {}) => {
  const { input, ...rest } = options;
  return settled('/bin/sh', spawn('/bin/sh', ['-c', line], { windowsHide: true, ...rest }), input);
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
