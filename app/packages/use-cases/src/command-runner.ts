import { execFile, execFileSync, spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { closeSync, constants, accessSync, mkdtempSync, openSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, posix, win32 } from 'node:path';

/** What a finished command printed, and its exit code. */
export interface Executed {
  exitCode: number;
  stdout: string;
  stderr: string;
}

/** Runs one of the commands the app reads; null when it is not installed. Optional `input` is written to stdin and closed. */
export type Exec = (
  command: 'cedarloom' | 'gh' | 'git',
  args: readonly string[],
  input?: string,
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
  // execFile starts no .cmd or .bat file without a shell, so only these.
  const names = platform === 'win32' ? [`${command}.com`, `${command}.exe`] : [command];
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

/** How long `execIn` waits before stopping a command: score runs, report and update need longer than other reads. */
export const timeoutFor = (command: Parameters<Exec>[0], args: readonly string[]): number => {
  if (command === 'cedarloom' && args[0] === 'score' && !args.includes('--dry-run')) return 600_000;
  if (command === 'cedarloom' && (args[0] === 'report' || args[0] === 'update')) return 300_000;
  return 120_000;
};

/**
 * The environment a command runs with, or undefined to inherit `base`: `cedarloom update` drops ORCA_PROVIDER_TREE so
 * a restarted watcher from an older CLI outlives the Orca session that started the app.
 */
export const envFor = (
  command: Parameters<Exec>[0],
  args: readonly string[],
  base: NodeJS.ProcessEnv,
): NodeJS.ProcessEnv | undefined => {
  if (command !== 'cedarloom' || args[0] !== 'update' || !('ORCA_PROVIDER_TREE' in base)) return undefined;
  const { ORCA_PROVIDER_TREE: _dropped, ...rest } = base;
  return rest;
};

// Runs a command from PATH in cwd by its full path and without a shell, so no argument is parsed again, and answers what it
// printed as bytes; a command killed by its timeout or over the output limit rejects.
// shortcut: on Windows npm installs cedarloom as a .cmd file, which execFile cannot start without a shell; add a cmd.exe path when the watcher runs there.
const run = (
  cwd: string,
  command: Parameters<Exec>[0],
  args: readonly string[],
  input?: string,
): Promise<{ exitCode: number; stdout: Buffer; stderr: Buffer } | null> =>
  new Promise((resolve, reject) => {
    const file = onPath(command, process.env['PATH'], process.platform, runnable);
    if (file === null) {
      resolve(null);
      return;
    }
    const timeout = timeoutFor(command, args);
    const env = envFor(command, args, process.env);
    const child = execFile(
      file,
      args,
      {
        cwd,
        timeout,
        windowsHide: true,
        maxBuffer: 16 * 1024 * 1024,
        encoding: 'buffer',
        ...(env === undefined ? {} : { env }),
      },
      (error, stdout, stderr) => {
        if (error === null) resolve({ exitCode: 0, stdout, stderr });
        else if (error.code === 'ENOENT') resolve(null);
        else if (typeof error.code === 'number') resolve({ exitCode: error.code, stdout, stderr });
        else reject(error);
      },
    );
    if (child.stdin !== null) {
      // Stdin write errors (such as EPIPE when the child exits early) are ignored; the execFile callback reports the exit status.
      child.stdin.on('error', () => {});
      if (input === undefined) child.stdin.end();
      else child.stdin.end(input, 'utf8');
    }
  });

/** Runs a command from PATH in cwd as `run` does, and answers what it printed as text. */
export const execIn =
  (cwd: string): Exec =>
  async (command, args, input) => {
    const done = await run(cwd, command, args, input);
    return done === null ? null : { ...done, stdout: done.stdout.toString(), stderr: done.stderr.toString() };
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

/**
 * Starts a command from PATH in cwd, as `run` finds it and without a shell, in a process group of its own that outlives this
 * app: a bench run, which records its own outcome. A command that exits with a failure in its first moments, as one refusing its
 * picks does, fails with what it said; its stderr goes to a file, so the command keeps writing after this app ends.
 */
export const startIn =
  (cwd: string): Start =>
  (command, args) => {
    const file = onPath(command, process.env['PATH'], process.platform, runnable);
    if (file === null) return Promise.resolve(null);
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
        const fd = openSync(log, 'w', 0o600);
        try {
          child = spawn(file, args, { cwd, detached: true, stdio: ['ignore', 'ignore', fd], windowsHide: true });
        } finally {
          closeSync(fd);
        }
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

/** Whether the process pid runs: signal 0 checks it and sends nothing; EPERM names one of another user, which runs. */
const exists = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error instanceof Error && 'code' in error && error.code === 'EPERM';
  }
};

/** When the process pid began, in ms, from `ps`; null where `ps` is not there to say. */
const beganAt = (pid: number): number | null => {
  const ps = onPath('ps', process.env['PATH'], process.platform, runnable);
  if (ps === null) return null;
  try {
    const out = execFileSync(ps, ['-o', 'lstart=', '-p', String(pid)], {
      env: { TZ: 'UTC', LC_ALL: 'C' },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 10_000,
    });
    const at = Date.parse(`${out.trim()} UTC`);
    return Number.isNaN(at) ? null : at;
  } catch {
    return null;
  }
};

// `ps` says when a process began to the second, on Linux from a boot time that drifts; a process that took the id later began well after.
const START_SLACK_MS = 5000;

/**
 * Whether the process pid is the one that began no later than `started`: a process of that id that began after is another one, which
 * took the id once the first ended. Without `ps` to say when it began, the id's existence decides.
 */
export const alive = (pid: number, started: string): boolean => {
  if (!exists(pid)) return false;
  const began = beganAt(pid);
  return began === null || began <= Date.parse(started) + START_SLACK_MS;
};

// The most of a spawned command's stderr kept, for the refusal of a run that failed.
const STDERR_KEPT = 64 * 1024;

/**
 * Starts a command from PATH in cwd, as `run` finds it and without a shell, in a process group of its own, so a stop ends
 * `cedarloom` and the `ext run` it starts, which then stops the extension's group.
 */
export const spawnIn =
  (cwd: string): Spawn =>
  (command, args) => {
    const file = onPath(command, process.env['PATH'], process.platform, runnable);
    if (file === null) return null;
    const child = spawn(file, args, { cwd, detached: true, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let stderr = '';
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      if (stderr.length < STDERR_KEPT) stderr += chunk.slice(0, STDERR_KEPT - stderr.length);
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
      stop: () => {
        if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) return;
        try {
          process.kill(-child.pid, 'SIGTERM');
        } catch {
          // The group already ended.
        }
      },
      exited,
    };
  };
