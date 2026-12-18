import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir, tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { storeDir } from '@cedarloom/use-cases';
import { z } from 'zod';
import { recordChange } from './recorded-change.ts';
import { openSession, startApp } from './started-app.ts';

// Runs Schemathesis against cedarloom-app whose watch list names acme/docs, a fixture clone that holds change r1, with a
// session of its token. Each undo case gets a change recorded for it in that clone (schemathesis_hooks.py asks the fixture
// server below), as an undo settles its change.
const root = realpathSync(mkdtempSync(join(tmpdir(), 'cedarloom-schemathesis-')));
mkdirSync(join(root, '.git'));
const CLONE = 'acme/docs';
// The fake cedarloom, gh and git first on the PATH, and a state folder of its own: no route changes real ones.
const env = {
  ...process.env,
  CEDARLOOM_STATE_DIR: join(root, '.state'),
  XDG_STATE_HOME: join(root, '.state'),
  CEDARLOOM_FAKE_WATCH_LIST: JSON.stringify({
    repos: [{ repo: CLONE, paused: false, merge: true, clone: root, cloned: true }],
  }),
  PATH: `${fileURLToPath(new URL('fake-bin', import.meta.url))}${delimiter}${process.env['PATH'] ?? ''}`,
};
const machine = { env, platform: process.platform, home: homedir(), cwd: root };
const store = storeDir({ ...machine, projectRoot: root, realpath: realpathSync.native });
recordChange(root, store);

const path = (relative: string): string => fileURLToPath(new URL(relative, import.meta.url));
const fixtures = createServer();
const { server, url, port } = await startApp(root, env);
try {
  const base = `http://127.0.0.1:${port}`;
  const { cookie, csrf } = await openSession(url, fetch);
  // Every operation documents its 4XX answers, so a run whose cookie or CSRF header the server refuses would still pass.
  const credentials = { cookie, 'x-cedarloom-csrf': csrf };
  const session = await fetch(`${base}/api/session`, { headers: credentials });
  if (session.status !== 200) throw new Error(`GET /api/session with the cookie answered ${session.status}`);
  // Only unsafe methods check the CSRF header; an undo of a change that does not exist passes it and answers 404.
  const unsafe = await fetch(`${base}/api/changes/none/undo?clone=${CLONE}`, {
    method: 'POST',
    headers: { ...credentials, 'content-type': 'application/json' },
    body: JSON.stringify({ planHash: '0'.repeat(64) }),
  });
  if (unsafe.status !== 404)
    throw new Error(`POST /api/changes/none/undo with the CSRF header answered ${unsafe.status}`);
  let recorded = 0;
  fixtures.on('request', async (_request, reply) => {
    try {
      const id = `u${++recorded}`;
      recordChange(root, store, id, `${id}.md`);
      const preview = await fetch(`${base}/api/changes/${id}/undo?clone=${CLONE}`, { headers: { cookie } });
      if (!preview.ok) throw new Error(`GET /api/changes/${id}/undo answered ${preview.status}`);
      const { planHash } = z.object({ planHash: z.string() }).parse(await preview.json());
      reply.end(JSON.stringify({ id, planHash, clone: CLONE }));
    } catch (error) {
      console.error(error);
      reply.writeHead(500).end(String(error));
    }
  });
  fixtures.listen(0, '127.0.0.1');
  await once(fixtures, 'listening');
  const fixtureUrl = `http://127.0.0.1:${z.object({ port: z.number() }).parse(fixtures.address()).port}`;
  // unsupported_method expects 405 with Allow; the server answers every method it does not route with 404 api.not-found.
  const checks = ['--checks', 'all', '--exclude-checks', 'unsupported_method'];
  const headers = ['-H', `Cookie: ${cookie}`, '-H', `x-cedarloom-csrf: ${csrf}`, '-H', `Host: 127.0.0.1:${port}`];
  const hooked = { ...env, SCHEMATHESIS_HOOKS: path('schemathesis_hooks.py'), CEDARLOOM_FIXTURES: fixtureUrl };
  const config = ['--config-file', path('schemathesis.toml')];
  const run = spawn('schemathesis', [...config, 'run', path('../openapi.json'), '--url', base, ...headers, ...checks], {
    cwd: root,
    env: hooked,
    stdio: 'inherit',
  });
  const [code] = await once(run, 'exit');
  process.exitCode = code ?? 1;
  // The hooks record a change for each undo case; none recorded means they stopped firing and the undo route went untested.
  if (recorded === 0) {
    console.error('schemathesis_hooks.py recorded no change');
    process.exitCode = 1;
  }
} finally {
  fixtures.close();
  server.kill();
}
