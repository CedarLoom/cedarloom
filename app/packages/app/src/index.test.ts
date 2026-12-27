import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { closeOnSignal, installedVersion, probe, respawner, run } from './index.ts';
import type { AppIo } from './start.ts';

// The io run passes to start; start itself answers nothing, so no server listens.
const given = vi.hoisted(() => ({ stateDir: '' }));
vi.mock('./start.ts', async (original) => ({
  ...(await original<typeof import('./start.ts')>()),
  start: (io: AppIo) => {
    given.stateDir = io.stateDir;
    return new Promise(() => {});
  },
}));

const folders: string[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  for (const dir of folders.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('closeOnSignal', () => {
  it.each(['SIGTERM', 'SIGHUP'])('exits with the code of a close that fails on %s', async (sent) => {
    const listeners = new Map<string, () => void>();
    const exited = new Promise<number>((exit) => {
      closeOnSignal(Promise.resolve({ close: () => Promise.resolve(5) }), {
        on: (signal, listener) => listeners.set(signal, listener),
        exit,
      });
    });
    await setTimeout(0);
    listeners.get(sent)?.();
    expect(await exited).toBe(5);
  });
});

describe('run', () => {
  it('keeps its files where the plugin keeps its state, which ignores a relative CEDARLOOM_STATE_DIR', () => {
    vi.stubEnv('CEDARLOOM_STATE_DIR', 'state');
    vi.stubEnv('XDG_STATE_HOME', '/xdg');
    run({ version: '0.0.0' });
    expect(given.stateDir).toBe(join('/xdg', 'cedarloom'));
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

  // Windows has no SIGUSR1: kill() throws there for a signal it does not know.
  it.skipIf(process.platform === 'win32')('opens no debugger on SIGUSR1', async () => {
    const bin = fileURLToPath(new URL('../bin/cedarloom-app.js', import.meta.url));
    const root = mkdtempSync(join(tmpdir(), 'cedarloom-app-'));
    folders.push(root);
    const args = ['--inspect-port=0', bin, '--no-open', '--json', '--port', '0'];
    const app = spawn(process.execPath, args, { cwd: root, env: { HOME: root, CEDARLOOM_STATE_DIR: root } });
    onTestFinished(() => void app.kill('SIGKILL'));
    let errors = '';
    app.stderr.on('data', (chunk) => {
      errors += chunk;
    });
    await once(app.stdout, 'data');
    app.kill('SIGUSR1');
    // Node opens it on a thread of its own, within a few milliseconds.
    await setTimeout(300);
    app.kill('SIGTERM');
    await once(app, 'exit');
    expect(errors).not.toContain('Debugger');
  });
});
