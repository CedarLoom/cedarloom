import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { closeOnSignal, installedVersion, probe, respawner, run } from './index.ts';
import type { AppIo } from './start.ts';

// The io run passes to start; start itself answers nothing, so no server listens.
const given = vi.hoisted(() => ({ stateDir: (_root: string) => '', storeDir: (_root: string) => '' }));
vi.mock('./start.ts', async (original) => ({
  ...(await original<typeof import('./start.ts')>()),
  start: (io: AppIo) => {
    Object.assign(given, { stateDir: io.stateDir, storeDir: io.storeDir });
    return new Promise(() => {});
  },
}));

const folders: string[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  for (const dir of folders.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('closeOnSignal', () => {
  it('exits with the code of a close that fails on the signal', async () => {
    const listeners = new Map<string, () => void>();
    const exited = new Promise<number>((exit) => {
      closeOnSignal(
        { close: () => Promise.resolve(5) },
        { once: (signal, listener) => listeners.set(signal, listener), exit },
      );
    });
    listeners.get('SIGTERM')?.();
    expect(await exited).toBe(5);
  });
});

describe('run', () => {
  it('places the page of a relative CEDARLOOM_STATE_DIR under the home folder and the store of a clone under its root', () => {
    const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'cedarloom-app-')));
    folders.push(root);
    vi.stubEnv('CEDARLOOM_STATE_DIR', 'state');
    run({ version: '0.0.0', engines: { node: '>=26' } });
    expect([given.stateDir, dirname(given.storeDir(root))]).toEqual([join(homedir(), 'state'), join(root, 'state')]);
  });
});

describe('the restart', () => {
  it('reads the version of the package the bin lies in, and none without one', () => {
    const root = mkdtempSync(join(tmpdir(), 'cedarloom-installed-'));
    folders.push(root);
    mkdirSync(join(root, 'bin'));
    const bin = join(root, 'bin', 'cedarloom-app.js');
    expect(installedVersion(bin)).toBeNull();
    writeFileSync(join(root, 'package.json'), '{"name":"@cedarloom/app","version":"0.49.0"}');
    expect(installedVersion(bin)).toBe('0.49.0');
  });

  it('gives what a program prints, and null when it exits with another code', async () => {
    expect(await probe(process.execPath, ['-e', 'console.log("0.49.0")'])).toBe('0.49.0\n');
    expect(await probe(process.execPath, ['-e', 'console.log("0.49.0"); process.exitCode = 1'])).toBeNull();
  });

  it('starts the app that follows with the handover on stdin and ends with its exit code', async () => {
    const ended = Promise.withResolvers<number>();
    const echo =
      'let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => (process.exitCode = s === "handed" ? 7 : 1));';
    respawner(ended.resolve)(process.execPath, ['-e', echo], 'handed');
    expect(await ended.promise).toBe(7);
  });

  it('stops the app that follows with SIGTERM', async () => {
    const ended = Promise.withResolvers<number>();
    const stop = respawner(ended.resolve)(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], '');
    stop();
    expect(await ended.promise).toBe(1);
  });
});
