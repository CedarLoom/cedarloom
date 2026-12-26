// Runs the live contract suite (packages/providers/test/live-contract.test.mts) against Gitea and Forgejo in containers of its own: starts
// each pinned image, makes an administrator and its token there, runs the suite and removes the containers. No token is printed.
// Usage: node .github/scripts/live-hosts.mjs [podman|docker]   (default: podman)
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:net';
import { dirname, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const engine = process.argv[2] ?? 'podman';
if (!['podman', 'docker'].includes(engine)) {
  console.error('Usage: node .github/scripts/live-hosts.mjs [podman|docker]');
  process.exit(2);
}
// Each host's image, by the digest of its index for every platform; its command has the host's name.
const IMAGES = {
  gitea: 'docker.io/gitea/gitea:28.5.0@sha256:619803f3608fee9d3689e7747343f09ca341230a0c32122740802609b097fa3d',
  forgejo: 'codeberg.org/forgejo/forgejo:17.0.5@sha256:cc87192575a363d76959d00d45a59d6412e965b48f06d43dca326fbbfaa0a8c5',
};

// stdout holds the password and the token of the administrator, so a failure names stderr alone.
function run(...args) {
  const r = spawnSync(engine, args, { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`${engine} ${args[0]} failed: ${r.error?.message ?? r.stderr.trim()}`);
  return r.stdout.trim();
}

function freePort() {
  return new Promise((done, fail) => {
    const server = createServer().once('error', fail).listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => done(port));
    });
  });
}

async function answers(url) {
  for (let i = 0; i < 120; i++) {
    if (await fetch(`${url}/api/v1/version`).then((r) => r.ok, () => false)) return;
    await sleep(500);
  }
  throw new Error(`${url} did not answer within a minute`);
}

// The variables the suite reads for a host it can use, once its container, noted in started, runs.
async function start(name, started) {
  const container = `cl-live-${name}-${process.pid}`, port = await freePort(), url = `http://localhost:${port}`, vars = name.toUpperCase();
  started.push(container);
  run('run', '--detach', '--name', container, '--publish', `127.0.0.1:${port}:3000`,
    ...['security__INSTALL_LOCK=true', 'database__DB_TYPE=sqlite3', `server__ROOT_URL=${url}/`].flatMap((v) => ['--env', `${vars}__${v}`]), IMAGES[name]);
  await answers(url);
  const admin = (...args) => run('exec', '--user', 'git', container, name, 'admin', 'user', ...args);
  admin('create', '--admin', '--username', 'cl-live', '--email', 'cl-live@example.invalid', '--random-password', '--must-change-password=false');
  return { [`CEDARLOOM_LIVE_${vars}_HOST`]: url, [`CEDARLOOM_LIVE_${vars}_TOKEN`]: admin('generate-access-token', '--username', 'cl-live', '--scopes', 'all', '--raw') };
}

// An interrupt ends the running child; the containers are removed all the same.
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { process.exitCode = 1; });
const started = [];
try {
  const env = { ...process.env };
  for (const name of Object.keys(IMAGES)) Object.assign(env, await start(name, started));
  const suite = spawnSync(process.execPath, ['--import', './.github/scripts/plugin-test-env.mjs', '--test', '--test-reporter=spec', 'packages/providers/test/live-contract.test.mts'], { cwd: root, env, stdio: 'inherit' });
  if (suite.status !== 0) process.exitCode = 1;
} finally {
  for (const container of started) spawnSync(engine, ['rm', '--force', '--volumes', container], { stdio: 'ignore' });
}
