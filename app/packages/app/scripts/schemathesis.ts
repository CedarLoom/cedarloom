import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SESSION_MARKS } from '@cedarloom/core';
import { openSession, startApp } from './started-app.ts';

// Runs Schemathesis against cedarloom-app whose watch list names acme/docs, a fixture clone, with a session of its token.
const root = realpathSync(mkdtempSync(join(tmpdir(), 'cedarloom-schemathesis-')));
mkdirSync(join(root, '.git'));
const CLONE = 'acme/docs';
// The fake cedarloom first on the PATH, and a state folder of its own: no route changes real ones.
const env = {
  // Its writes are the test, also where an agent's session runs it.
  ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !SESSION_MARKS.includes(name))),
  CEDARLOOM_STATE_DIR: join(root, '.state'),
  XDG_STATE_HOME: join(root, '.state'),
  CEDARLOOM_FAKE_WATCH_LIST: JSON.stringify({
    repos: [
      { repo: CLONE, workMode: 'active', modeFrom: 'own', wouldStart: null, merges: 'high', clone: root, cloned: true },
    ],
    owners: [],
    pages: {},
  }),
  PATH: `${fileURLToPath(new URL('fake-bin', import.meta.url))}${delimiter}${process.env['PATH'] ?? ''}`,
};

const path = (relative: string): string => fileURLToPath(new URL(relative, import.meta.url));
const { server, url, port } = await startApp(root, env);
try {
  const base = `http://127.0.0.1:${port}`;
  const { cookie, csrf, key } = await openSession(url, fetch);
  // Every operation documents its 4XX answers, so a run whose cookie, key or CSRF header the server refuses would still pass.
  const credentials = { cookie, 'x-cedarloom-session': key, 'x-cedarloom-csrf': csrf };
  const session = await fetch(`${base}/api/session`, { headers: credentials });
  if (session.status !== 200)
    throw new Error(`GET /api/session with the cookie and the key answered ${session.status}`);
  // Only unsafe methods check the CSRF header; a revert of a history entry that does not exist passes it and answers 404.
  const unsafe = await fetch(`${base}/api/history/revert`, {
    method: 'POST',
    headers: { ...credentials, 'content-type': 'application/json' },
    body: JSON.stringify({ at: '2026-01-01T00:00:00.000Z', target: 'user none' }),
  });
  if (unsafe.status !== 404) throw new Error(`POST /api/history/revert with the CSRF header answered ${unsafe.status}`);
  // unsupported_method expects 405 with Allow; the server answers every method it does not route with 404 api.not-found.
  const checks = ['--checks', 'all', '--exclude-checks', 'unsupported_method', '--workers', '4'];
  const sent = { ...credentials, host: `127.0.0.1:${port}` };
  const headers = Object.entries(sent).flatMap(([name, value]) => ['-H', `${name}: ${value}`]);
  const config = ['--config-file', path('schemathesis.toml')];
  const run = spawn('schemathesis', [...config, 'run', path('../openapi.json'), '--url', base, ...headers, ...checks], {
    cwd: root,
    env,
    stdio: 'inherit',
  });
  const [code] = await once(run, 'exit');
  process.exitCode = code ?? 1;
} finally {
  server.kill();
}
