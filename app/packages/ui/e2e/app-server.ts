import { type ChildProcessByStdio, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { createInterface } from 'node:readline';
import type { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { test } from '@playwright/test';

// The file in the project where the fakes list each command they do not record.
const NOT_RECORDED = 'not-recorded.txt';

/**
 * Runs the built UI, served by cedarloom-app from packages/app/dist/ui (`pnpm run build`), in an empty project for
 * the tests of the calling file, and returns the server's printed URL with its token. Its cedarloom, gh and git are the
 * fakes of packages/app/scripts/fake-bin, so no test reads the installed CLI, GitHub or the machine's watcher.
 */
export const appServer = (): (() => string) => {
  // An optional field, not a union with undefined: lint of this file alone does not resolve Node's types.
  const run: { root?: string; server?: ChildProcessByStdio<null, Readable, null>; url?: string } = {};

  test.beforeAll(async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'cedarloom-ui-')));
    run.root = root;
    mkdirSync(join(root, '.git'));
    const bin = fileURLToPath(new URL('../../app/bin/cedarloom-app.js', import.meta.url));
    const fakes = fileURLToPath(new URL('../../app/scripts/fake-bin', import.meta.url));
    const server = spawn(process.execPath, [bin, '--no-open', '--json', '--port', '0'], {
      cwd: root,
      env: {
        ...process.env,
        CEDARLOOM_STATE_DIR: join(root, '.state'),
        XDG_STATE_HOME: join(root, '.state'),
        PATH: `${fakes}${delimiter}${process.env['PATH'] ?? ''}`,
        FAKE_BIN_MISSES: join(root, NOT_RECORDED),
      },
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    run.server = server;
    // A server that exits before its first line fails the run instead of leaving it waiting.
    const [line] = await Promise.race([
      once(createInterface({ input: server.stdout }), 'line'),
      once(server, 'exit').then(([code]) => Promise.reject(new Error(`cedarloom-app exited with ${code}`))),
    ]);
    run.url = JSON.parse(String(line)).result.url;
  });

  // beforeAll may have failed before the spawn, or the server may have exited already.
  test.afterAll(async () => {
    try {
      const { server } = run;
      if (server?.exitCode === null && server.signalCode === null) {
        server.kill();
        await once(server, 'exit');
      }
      // The server may answer a failed command quietly, or after its test ended: the fakes' list of them fails the file.
      const missed = run.root !== undefined && join(run.root, NOT_RECORDED);
      if (missed && existsSync(missed)) throw new Error(readFileSync(missed, 'utf8'));
    } finally {
      if (run.root !== undefined) rmSync(run.root, { recursive: true, force: true });
    }
  });

  return () => {
    if (run.url === undefined) throw new Error('The app server has not started.');
    return run.url;
  };
};
