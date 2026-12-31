import { execFile, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { constants, homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { text } from 'node:stream/consumers';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { printable } from '@cedarloom/core';
import {
  cedarloomState,
  execBytesIn,
  execIn,
  readConfigFile,
  spawnIn,
  startIn,
  userConfigFile,
  stopCommands,
} from '@cedarloom/use-cases';
import { z } from 'zod';
import { opener } from './opener.ts';
import type { StartedAs } from './restart.ts';
import { type AppIo, crashed, type Started, start } from './start.ts';

// An opener that still runs by then has the file open, as xdg-open may wait for the program it starts.
const OPENED_MS = 2_000;

const openFile = (path: string): Promise<boolean> =>
  new Promise((resolve) => {
    const { command, args, env } = opener(process.platform, process.env['SystemRoot'], path);
    const child = spawn(command, args, {
      detached: true,
      stdio: 'ignore',
      env: { ...process.env, ...env },
      windowsVerbatimArguments: process.platform === 'win32',
    });
    const running = setTimeout(() => resolve(true), OPENED_MS);
    const ended = (opened: boolean): void => {
      clearTimeout(running);
      resolve(opened);
    };
    child.on('error', (error) => {
      process.stderr.write(`${printable(error.message)}\n`);
      ended(false);
    });
    child.on('exit', (code) => ended(code === 0));
    child.unref();
  });

// The bin this process runs, by its real path: under npx the .bin link leads into npm's cache.
const binPath = (): string => {
  const bin = process.argv[1] ?? '';
  try {
    return realpathSync.native(bin);
  } catch {
    return bin;
  }
};

const Manifest = z.object({ version: z.string() });

// The version of the package the bin lies in now, which an update may have replaced; null when unreadable.
export const installedVersion = (bin: string): string | null => {
  try {
    const manifest = Manifest.safeParse(JSON.parse(readFileSync(join(dirname(bin), '..', 'package.json'), 'utf8')));
    return manifest.success ? manifest.data.version : null;
  } catch {
    return null;
  }
};

const startedAs = (): StartedAs => {
  const bin = binPath();
  return {
    execPath: process.execPath,
    bin,
    argv: process.argv.slice(2),
    npm: process.env['npm_execpath'],
    installed: installedVersion(bin),
  };
};

const SIGNALS = ['SIGHUP', 'SIGINT', 'SIGTERM'] as const;

/** What a server needs of its process: the signals that stop it, and the exit with a code. */
export interface Host {
  on: (signal: (typeof SIGNALS)[number], listener: () => void) => void;
  exit: (exitCode: number) => void;
}

/** Closes the server on the first SIGINT, SIGTERM or SIGHUP, which a closed terminal sends, then exits with the close's code, or while the server still starts with the signal's; a failed close may hold the process open, as a running update does until it ends. */
export const closeOnSignal = (starting: Promise<Started>, host: Host): void => {
  let close: (() => Promise<number>) | undefined;
  starting.then(
    (started) => {
      if ('close' in started) close = started.close;
    },
    // The caller reports a start that failed.
    () => {},
  );
  let closing = false;
  // One close only: a SIGTERM after a SIGINT would close twice and could exit with the second close's code.
  const stop = (signal: (typeof SIGNALS)[number]): void => {
    if (closing) return;
    closing = true;
    // Before the close, which waits for the requests that wait for a command.
    const stopped = stopCommands();
    const code = close === undefined ? 128 + constants.signals[signal] : close();
    void Promise.all([code, stopped]).then(([exitCode]) => host.exit(exitCode));
  };
  // Kept after the first signal: a second one would else end the process at once, without its exit hook.
  for (const signal of SIGNALS) host.on(signal, () => stop(signal));
};

// An exit drops what a pipe has not taken yet, so it waits for the writes before it on stdout and stderr.
const exit = (exitCode: number): void => {
  process.exitCode = exitCode;
  process.stdout.write('', () => process.stderr.write('', () => process.exit()));
};

// Under npx the first run of a version downloads it, which can take a while on a slow network.
const PROBE_MS = 5 * 60_000;
const execFileText = promisify(execFile);

/** Runs a program to its end and gives its stdout; null when it does not start, fails or runs past PROBE_MS. */
export const probe: AppIo['probe'] = async (command, args) => {
  try {
    return (await execFileText(command, args, { timeout: PROBE_MS, encoding: 'utf8' })).stdout;
  } catch {
    return null;
  }
};

/** Starts the app that follows a restart, not detached and on this terminal, so Ctrl+C reaches it; the handover goes
 *  through a pipe, never argv or env. `end` ends this process with the child's exit code. */
export const respawner =
  (end: (exitCode: number) => void): AppIo['respawn'] =>
  (command, args, input) => {
    const child = spawn(command, args, { stdio: ['pipe', 'inherit', 'inherit'] });
    child.on('error', (error) => {
      process.stderr.write(`${printable(error.message)}\n`);
      end(1);
    });
    child.on('exit', (code) => end(code ?? 1));
    child.stdin.end(input);
    return () => child.kill('SIGTERM');
  };

// A removed working folder has no name; the app still starts.
const startFolder = (home: string): { cwd: string; lost?: string } => {
  try {
    return { cwd: process.cwd() };
  } catch (error) {
    return { cwd: home, lost: `${printable(`${String(error)}; starting in ${home}`)}\n` };
  }
};

/** The bin's entry: serves until SIGINT or SIGTERM, then closes the server and exits with the close's code; the manifest is the package's own. */
export const run = (manifest: { version: string }): void => {
  const home = homedir();
  const cedarloom = cedarloomState(process.env, home);
  const { cwd, lost } = startFolder(home);
  const io: AppIo = {
    argv: process.argv.slice(2),
    env: process.env,
    stateDir: cedarloom,
    uiDir: fileURLToPath(new URL('../dist/ui', import.meta.url)),
    clock: { now: () => new Date() },
    version: manifest.version,
    // Monotonic, so a change of the system clock does not stretch or cut the token's 10 minutes.
    now: () => performance.now(),
    nonce: () => randomBytes(32).toString('base64url'),
    open: openFile,
    exec: execIn,
    execBytes: execBytesIn,
    spawn: spawnIn,
    startIn,
    home,
    cwd,
    watcher: join(cedarloom, 'watcher'),
    userConfig: userConfigFile(process.env),
    config: readConfigFile,
    platform: process.platform,
    stdout: (line) => process.stdout.write(line),
    stderr: (line) => process.stderr.write(line),
    input: () => text(process.stdin),
    startedAs,
    probe,
    respawn: respawner(exit),
  };
  const starting = start(io);
  closeOnSignal(starting, { on: (signal, listener) => process.on(signal, listener), exit });
  starting.then(
    (started) => {
      if ('exitCode' in started) process.exitCode = started.exitCode;
      // Only a served app uses the folder.
      else if (lost !== undefined) io.stderr(lost);
    },
    (error: unknown) => {
      process.exitCode = crashed(io, error);
    },
  );
};
