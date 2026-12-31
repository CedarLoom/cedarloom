import { type ChildProcess, execFile, spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { closeSync, constants, accessSync, mkdtempSync, openSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, posix, win32 } from 'node:path';
import { killGroup } from '@cedarloom/shared/process-group';

/** What a finished command printed, and its exit code. */
export interface Executed {
  exitCode: number;
  stdout: string;
  stderr: string;
}

/**
 * Runs one of the commands the app reads; null when it is not installed. Optional `input` is written to stdin and closed; an abort
 * of `signal` stops the command, which then failed.
 */
export type Exec = (
  command: 'cedarloom' | 'git',
  args: readonly string[],
  input?: string,
  signal?: AbortSignal,
) => Promise<Executed | null>;

/**
 * A command that runs while the page follows it: its stdout lines as they come, a line to write to its stdin, a stop of its
 * process group, and its exit code and stderr once it ended.
 */
export interface Spawned {
  lines: AsyncIterable<string>;
  write: (line: string) => void;
  stop: () => void;
  exited: Promise<{ exitCode: number; stderr: string }>;
}

/** Starts a cedarloom command that runs while the page follows it; null when it is not installed. */
export type Spawn = (command: 'cedarloom', args: readonly string[]) => Spawned | null;

/** Runs a cedarloom command that prints bytes, such as a run's artifact; null when it is not installed. */
export type ExecBytes = (
  command: 'cedarloom',
  args: readonly string[],
) => Promise<{ exitCode: number; stdout: Buffer; stderr: string } | null>;

/**
 * The first file of a command in the absolute folders of PATH that `runnable` accepts, or null. By a bare name, Windows
 * looks in the working folder, the project, before PATH, and a relative PATH folder is the project's too.
 */
export const onPath = (
  command: string,
  path: string | undefined,
  platform: NodeJS.Platform,
  runnable: (file: string) => boolean,
): string | null => {
  const paths = platform === 'win32' ? win32 : posix;
  const names = platform === 'win32' ? [`${command}.com`, `${command}.exe`] : [command];
  if (platform === 'win32' && command === 'cedarloom') names.push('cedarloom.cmd');
  for (const folder of (path ?? '').split(paths.delimiter).filter((entry) => paths.isAbsolute(entry))) {
    const found = names.map((name) => paths.join(folder, name)).find(runnable);
    if (found !== undefined) return found;
  }
  return null;
};

const runnable = (file: string): boolean => {
  try {
    accessSync(file, constants.X_OK);
    return statSync(file).isFile();
  } catch (error) {
    // A system error (a missing file, no permission) means not runnable; any other is a bug.
    if (error instanceof Error && 'code' in error) return false;
    throw error;
  }
};

/** Whether `execIn` rejected for a command it stopped at its timeout or output limit, or that a signal ended. */
export const stoppedEarly = (error: unknown): boolean =>
  error instanceof Error &&
  (('signal' in error && typeof error.signal === 'string') ||
    ('code' in error && error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'));

const isTrial = (command: string, args: readonly string[]): boolean =>
  command === 'cedarloom' && args[0] === 'scorer' && args[1] === 'try' && !args.includes('--dry-run');

// A restart waits for the watcher's poll, and a stop for its step and each worker: cut off, either leaves a part done.
const LONG = new Map([
  // `notify test` sends to one place after the other, each request up to 30 s.
  ['notify', 600_000],
  ['report', 300_000],
  ['update', 300_000],
  ['setup --machine --yes', 300_000],
  ['restart', 1_800_000],
  ['stop', 1_800_000],
  // Reads, and creates, the labels of each repository of an owner.
  ['watch plan', 600_000],
  ['watch add', 600_000],
]);
const longOf = (args: readonly string[]): number | undefined =>
  LONG.get(args[0] ?? '') ?? LONG.get(args.slice(0, 2).join(' ')) ?? LONG.get(args.join(' '));

// It asks the model once per 20 tickets, of up to 1000 tickets per tracker.
const isTriageRun = (command: string, args: readonly string[]): boolean =>
  command === 'cedarloom' && args[0] === 'triage' && !args.includes('--last');

/** How long `execIn` waits before stopping a command: score and triage runs, report and update need longer than other reads. */
export const timeoutFor = (command: Parameters<Exec>[0], args: readonly string[]): number => {
  if (
    command === 'cedarloom' &&
    args[0] === 'score' &&
    !['--dry-run', '--mine', '--wrong'].some((flag) => args.includes(flag))
  )
    return 600_000 * Math.max(1, args.filter((a) => a.includes('#')).length);
  if (isTriageRun(command, args)) return 3_600_000;
  // A trial asks the judge once per job of ten tasks.
  if (isTrial(command, args)) return 1_800_000;
  return (command === 'cedarloom' ? longOf(args) : undefined) ?? 120_000;
};

/**
 * The environment a command runs with over `base`: git fetches nothing by itself, a cedarloom command gets CEDARLOOM_ACTOR=app, which
 * its history records (but not `start`, `restart` and `update`, whose watcher outlives the app), and `cedarloom update` and `restart` lose ORCA_PROVIDER_TREE so a restarted watcher outlives the
 * Orca session that started the app.
 */
export const envFor = (
  command: Parameters<Exec>[0],
  args: readonly string[],
  base: NodeJS.ProcessEnv,
): NodeJS.ProcessEnv => {
  // A read of a partial clone fetches no object it lacks.
  if (command === 'git') return { ...base, GIT_NO_LAZY_FETCH: '1' };
  const env: NodeJS.ProcessEnv = { ...base, CEDARLOOM_ACTOR: 'app' };
  if (args[0] === 'update' || args[0] === 'restart') delete env['ORCA_PROVIDER_TREE'];
  // The watcher started or updated from here runs workers, whose commands are not the app's.
  if (['update', 'start', 'restart'].includes(args[0] ?? '')) delete env['CEDARLOOM_ACTOR'];
  return env;
};

const systemTool = (name: string) => win32.join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', name);

/**
 * How to launch the resolved command, or a refusal text. npm's Windows shim follows the quoting rules of
 * cli/src/process.mts, and is refused when the path or an argument holds what cmd.exe would interpret.
 */
export const invocation = (file: string, args: readonly string[], platform: NodeJS.Platform) => {
  if (platform !== 'win32' || !file.endsWith('.cmd')) return { file, args, windowsVerbatimArguments: false };
  if (/["%\r\n]|\\$/.test(file) || args.some((arg) => /["%!\r\n]|\\$/.test(arg))) {
    return { refused: 'The command path or an argument contains a character cmd.exe would interpret' };
  }
  const line = `"${[file, ...args].map((arg) => `"${arg}"`).join(' ')}"`;
  return { file: systemTool('cmd.exe'), args: ['/d', '/v:off', '/s', '/c', line], windowsVerbatimArguments: true };
};

type Launch = Exclude<ReturnType<typeof invocation>, { refused: string }>;

/** What a refused command answers, as a command that failed to start does: exit code 127 and the reason. */
const refusal = (reason: string) => ({ exitCode: 127, stderr: reason });

// How to launch `command`: null when it is not installed, a refusal text, or the launch.
const resolveCommand = (command: string, args: readonly string[]): Launch | { refused: string } | null => {
  const file = onPath(command, process.env['PATH'], process.platform, runnable);
  return file === null ? null : invocation(file, args, process.platform);
};

/** Ends a started process and the processes it started: on Windows the whole tree, which a kill of cmd.exe alone leaves running. */
const endTree = (child: ChildProcess, kill: () => boolean = () => child.kill()): void => {
  if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === 'win32') {
    execFile(
      systemTool('taskkill.exe'),
      ['/T', '/F', '/PID', String(child.pid)],
      { windowsHide: true, timeout: 10000 },
      (error) => {
        if (error) kill();
      },
    );
    return;
  }
  try {
    process.kill(-child.pid, 'SIGTERM');
  } catch {
    // The group already ended.
  }
};

/** The most of each output a command run to its end may print, in bytes. */
export const MAX_OUTPUT = 16 * 1024 * 1024;
// How long its group has to end before SIGKILL.
const KILL_AFTER_MS = 5000;
const POLL_MS = 100;

// The stop of each command `run` waits for: no signal of the terminal reaches a process group of its own.
const awaited = new Set<() => void>();

// The commands no closing app stops: between two of their steps the plugin is gone, or the watcher ended or its workers run on.
const UNSTOPPABLE = new Set(['update', 'setup --machine --yes', 'restart', 'stop']);
const unstoppable = new Set<Promise<void>>();

let closing = false;

/** Stops each command that runs to its end and starts no other, so that the app can close; resolves once a running update, install, restart or stop ended. */
export const stopCommands = async (): Promise<void> => {
  closing = true;
  for (const stop of awaited) stop();
  await Promise.all(unstoppable);
};

// The groups told to stop whose SIGKILL is still due: an app that exits first sends it then, as its timers go with it.
const ending = new Set<number>();
process.on('exit', () => {
  for (const pid of ending) killGroup(pid);
});

// Ends a command `run` started, with what it started: its process group, also once the command itself exited.
const stopRun = (child: ChildProcess): void => {
  const { pid } = child;
  if (process.platform === 'win32') endTree(child);
  else if (pid !== undefined) {
    ending.add(pid);
    let polls = KILL_AFTER_MS / POLL_MS;
    // The system may give the ID of an ended group to another one, so the first signal that finds no group is the last.
    const send = (signal: NodeJS.Signals | 0): void => {
      try {
        process.kill(-pid, signal);
        if (signal !== 'SIGKILL') return;
      } catch {
        // The group already ended.
      }
      clearInterval(timer);
      ending.delete(pid);
    };
    const timer = setInterval(() => send(--polls > 0 ? 0 : 'SIGKILL'), POLL_MS).unref();
    send('SIGTERM');
  }
  // What left the group may still hold the output.
  child.stdout?.destroy();
  child.stderr?.destroy();
};

// Why `run` stopped a command, as the fields `stoppedEarly` reads.
type Stopped = { signal: 'SIGTERM' } | { code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' };

// Stops the command at its time limit, on an abort of `signal` or, but for an unstoppable one, on `stopCommands`, until `settle`.
const stoppable = (
  child: ChildProcess,
  command: Parameters<Exec>[0],
  args: readonly string[],
  signal: AbortSignal | undefined,
) => {
  let why: Stopped | undefined;
  const stop = (reason: Stopped = { signal: 'SIGTERM' }) => {
    if (why !== undefined) return;
    why = reason;
    stopRun(child);
  };
  const abort = () => stop();
  const timer = setTimeout(abort, timeoutFor(command, args));
  signal?.addEventListener('abort', abort);
  const ended = Promise.withResolvers<void>();
  if (command === 'cedarloom' && (UNSTOPPABLE.has(args[0] ?? '') || UNSTOPPABLE.has(args.join(' '))))
    unstoppable.add(ended.promise);
  else awaited.add(abort);
  const settle = () => {
    ended.resolve();
    unstoppable.delete(ended.promise);
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
    awaited.delete(abort);
  };
  return { stop, settle, why: () => why };
};

// Keeps what a stream prints, up to MAX_OUTPUT.
const collect = (stream: ChildProcess['stdout'], full: () => void): (() => Buffer) => {
  const chunks: Buffer[] = [];
  let bytes = 0;
  stream?.on('data', (chunk: Buffer) => {
    bytes += chunk.length;
    if (bytes > MAX_OUTPUT) full();
    else chunks.push(chunk);
  });
  return () => Buffer.concat(chunks);
};

const run = (
  cwd: string,
  command: Parameters<Exec>[0],
  args: readonly string[],
  { input, signal }: { input?: string | undefined; signal?: AbortSignal | undefined } = {},
): Promise<{ exitCode: number; stdout: Buffer; stderr: Buffer } | null> =>
  new Promise((resolve, reject) => {
    const how = resolveCommand(command, args);
    if (how === null) {
      resolve(null);
      return;
    }
    if ('refused' in how) {
      resolve({ exitCode: 127, stdout: Buffer.alloc(0), stderr: Buffer.from(how.refused) });
      return;
    }
    if (closing || signal?.aborted === true) {
      resolve({ exitCode: 130, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) });
      return;
    }
    const env = envFor(command, args, process.env);
    // Without its streams when the app is out of file handles: the error event then says so.
    const child: ChildProcess = spawn(how.file, how.args, {
      windowsVerbatimArguments: how.windowsVerbatimArguments,
      cwd,
      // A process group of its own, so a stop reaches what the command started; Windows ends the tree by taskkill.
      detached: process.platform !== 'win32',
      windowsHide: true,
      env,
    });
    const { stop, settle, why } = stoppable(child, command, args, signal);
    const full = () => stop({ code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' });
    const stdout = collect(child.stdout, full);
    const stderr = collect(child.stderr, full);
    child.on('error', (error: NodeJS.ErrnoException) => {
      settle();
      if (error.code === 'ENOENT') resolve(null);
      else reject(error);
    });
    child.on('close', (code, killedBy) => {
      settle();
      if (signal?.aborted === true) resolve({ exitCode: 130, stdout: stdout(), stderr: stderr() });
      else if (why() !== undefined || code === null)
        reject(Object.assign(new Error('The command was stopped'), why() ?? { signal: killedBy }));
      else resolve({ exitCode: code, stdout: stdout(), stderr: stderr() });
    });
    // Stdin write errors (such as EPIPE when the child exits early) are ignored; the exit status reports them.
    child.stdin?.on('error', () => {});
    child.stdin?.end(input, 'utf8');
  });

/** Runs a command from PATH in cwd as `run` does, and answers what it printed as text. */
export const execIn =
  (cwd: string): Exec =>
  async (command, args, input, signal) => {
    const done = await run(cwd, command, args, { input, signal });
    return done === null ? null : { ...done, stdout: done.stdout.toString(), stderr: done.stderr.toString() };
  };

// The cedarloom commands that only read, by their first word or two. `watch list` is none: a write asks it which clones are watched now.
// Nor is `accounts`: a followed run, such as a sign-in, changes them past this runner, and the read after it must be its own.
const READS = new Set([
  'capabilities',
  'choices',
  'doctor',
  'export',
  'health',
  'improvements',
  'inventory',
  'list',
  'logs',
  'measures',
  'mishaps',
  'overview',
  'pr',
  'report',
  'resources',
  'scores',
  'status',
  'task',
  'tasks',
  'todo',
  'usage',
  'attention list',
  'bench list',
  'bench runs',
  'bench show',
  'bench today',
  'bench use',
  'config compare',
  'config schema',
  'config show',
  'ext list',
  'flow catalog',
  'flow list',
  'flow show',
  'history --json',
  'model --json',
  'model choices',
  'project --json',
  'proposals list',
  'queue --json',
  'run list',
  'run log',
  'run show',
  'scorer list',
  'triggers events',
  'triggers list',
]);
const reads = (args: readonly string[]): boolean =>
  READS.has(args[0] ?? '') ||
  READS.has(args.slice(0, 2).join(' ')) ||
  // `setup --machine` with `--yes` installs.
  args.join(' ') === 'setup --machine --json';

/**
 * `execIn` whose equal cedarloom reads in one folder share the run that is under way. Any other cedarloom command may change what
 * they read, so a read after it starts a run of its own.
 */
export const sharingReads = (exec: (cwd: string) => Exec): ((cwd: string) => Exec) => {
  const running = new Map<string, ReturnType<Exec>>();
  return (cwd) => async (command, args, input, signal) => {
    if (command !== 'cedarloom') return exec(cwd)(command, args, input, signal);
    // It changes nothing, so the reads under way stay shared.
    if (args[0] === 'accounts') return exec(cwd)(command, args, input, signal);
    if (!reads(args)) return exec(cwd)(command, args, input, signal).finally(() => running.clear());
    // An abort must stop the caller's own run, never one that others wait for.
    if (signal !== undefined) return exec(cwd)(command, args, input, signal);
    const key = JSON.stringify([cwd, args]);
    const under = running.get(key);
    if (under !== undefined) return under;
    const begun = exec(cwd)(command, args, input).finally(() => {
      if (running.get(key) === begun) running.delete(key);
    });
    running.set(key, begun);
    return begun;
  };
};

/**
 * `exec` that runs its commands one after the other. One whose `signal` aborts while it waits never starts, and answers as a
 * stopped one. One that runs goes on to its end: what a stopped one started may take a moment to end, beside the next.
 */
export const oneAtATime = (exec: Exec): Exec => {
  let last: Promise<unknown> = Promise.resolve();
  return async (command, args, input, signal) => {
    const turn = last.then(() =>
      signal?.aborted === true ? { exitCode: 130, stdout: '', stderr: '' } : exec(command, args, input),
    );
    last = turn.catch(() => undefined);
    return turn;
  };
};

/** Runs a cedarloom command in cwd as `run` does, and answers its output as bytes and what it said as text. */
export const execBytesIn =
  (cwd: string): ExecBytes =>
  async (command, args) => {
    const done = await run(cwd, command, args);
    return done === null ? null : { ...done, stderr: done.stderr.toString() };
  };

/** Starts a command on its own: started, how it failed within its first moments, or null when it is not installed. */
export type Start = (
  command: 'cedarloom',
  args: readonly string[],
) => Promise<'started' | { exitCode: number; stderr: string } | null>;

// How long a started command may take to refuse its arguments before it counts as started.
const START_GRACE_MS = 3000;

const startLogged = (how: Launch, cwd: string, log: string) => {
  const fd = openSync(log, 'w', 0o600);
  try {
    return spawn(how.file, how.args, {
      windowsVerbatimArguments: how.windowsVerbatimArguments,
      cwd,
      // Windows processes outlive their parent without it, and a detached cmd.exe does not pass the log on to its program.
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'ignore', fd],
      windowsHide: true,
    });
  } finally {
    closeSync(fd);
  }
};

/**
 * Starts a command from PATH in cwd, as `run` finds it, in a process group of its own that outlives this
 * app: a bench run, which records its own outcome. A command that exits with a failure in its first moments, as one refusing its
 * picks does, fails with what it said; its stderr goes to a file, so the command keeps writing after this app ends.
 */
export const startIn =
  (cwd: string): Start =>
  (command, args) => {
    const how = resolveCommand(command, args);
    if (how === null) return Promise.resolve(null);
    if ('refused' in how) return Promise.resolve(refusal(how.refused));
    return new Promise((resolve) => {
      const folder = mkdtempSync(join(tmpdir(), 'cedarloom-start-'));
      const log = join(folder, 'stderr');
      const cleanup = () => rmSync(folder, { recursive: true, force: true });
      let settled = false;
      const timer = setTimeout(() => {
        child.unref();
        if (process.platform !== 'win32') {
          child.removeAllListeners('exit');
          cleanup();
        }
        done('started');
      }, START_GRACE_MS);
      const done = (result: 'started' | { exitCode: number; stderr: string }) => {
        clearTimeout(timer);
        if (!settled) resolve(result);
        settled = true;
      };
      let child: ReturnType<typeof spawn>;
      try {
        child = startLogged(how, cwd, log);
      } catch (error) {
        clearTimeout(timer);
        cleanup();
        throw error;
      }
      child.once('error', (error) => {
        cleanup();
        done({ exitCode: 127, stderr: error.message });
      });
      child.once('exit', (code) => {
        const stderr = settled ? '' : readFileSync(log, 'utf8').slice(0, STDERR_KEPT);
        cleanup();
        done(code === 0 ? 'started' : { exitCode: code ?? 1, stderr });
      });
    });
  };

// The most of a spawned command's stderr kept, its end, for the refusal of a run that failed; `startIn` keeps the start.
const STDERR_KEPT = 64 * 1024;

/**
 * Starts a command from PATH in cwd, as `run` finds it, in a process group of its own, so a stop ends
 * `cedarloom` and the `ext run` or `try` it starts, which then stops the groups it started. On Windows, a stop ends the whole
 * process tree at once, with no chance to clean up.
 */
export const spawnIn =
  (cwd: string): Spawn =>
  (command, args) => {
    const how = resolveCommand(command, args);
    if (how === null) return null;
    if ('refused' in how) {
      return {
        lines: (async function* () {})(),
        write: () => {},
        stop: () => {},
        exited: Promise.resolve(refusal(how.refused)),
      };
    }
    const child = spawn(how.file, how.args, {
      windowsVerbatimArguments: how.windowsVerbatimArguments,
      cwd,
      // A process group of its own, which only a signal to the group needs; Windows ends the tree by taskkill.
      detached: process.platform !== 'win32',
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      env: envFor(command, args, process.env),
    });
    let stderr = '';
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      stderr = (stderr + chunk).slice(-STDERR_KEPT);
    });
    child.stdin.on('error', () => {
      // A command that exited before reading its stdin fails by its exit code.
    });
    const exited = new Promise<{ exitCode: number; stderr: string }>((resolve) => {
      child.on('error', (error) => resolve({ exitCode: 127, stderr: error.message }));
      child.on('close', (code) => resolve({ exitCode: code ?? 1, stderr }));
    });
    return {
      lines: createInterface({ input: child.stdout, crlfDelay: Infinity }),
      write: (line) => {
        child.stdin.write(`${line}\n`);
      },
      stop: () => endTree(child),
      exited,
    };
  };
