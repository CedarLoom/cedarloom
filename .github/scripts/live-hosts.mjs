// Runs the live contract suite (packages/providers/test/live-contract.test.mts), the watcher's merge (packages/watcher/test/live-merge.test.mts)
// and its whole loop (packages/watcher/test/live-loop.test.mts) against hosts in containers of its own: starts each one's pinned image, makes an administrator's token there, runs the suite and removes the containers. No token is printed.
// Usage: node .github/scripts/live-hosts.mjs [podman|docker] [gitea|forgejo|gitlab ...]   (default: podman gitea forgejo)
// GitLab needs 6 GB of memory and some minutes to start.
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:net';
import { dirname, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
// Each host's image, by the digest of its index for every platform; the command of Gitea's and Forgejo's has the host's name.
// docs/providers/index.md names the versions of the supported ones, so change them there too.
const IMAGES = {
  gitea: 'docker.io/gitea/gitea:29.0.0@sha256:33bc0c980fc8e4b4760f14b4c0beeed6c0539127f8c14d7b1a474091b54b2605',
  forgejo: 'codeberg.org/forgejo/forgejo:17.0.5@sha256:cc87192575a363d76959d00d45a59d6412e965b48f06d43dca326fbbfaa0a8c5',
  gitlab: 'docker.io/gitlab/gitlab-ce:19.7.0-ce.0@sha256:ee679d1bf127f7494bf39b8028193b4fab2dc71705856c19fc6f78ef94fc3716',
};
const [engine = 'podman', ...named] = process.argv.slice(2);
if (!['podman', 'docker'].includes(engine) || !named.every((name) => Object.hasOwn(IMAGES, name))) {
  console.error('Usage: node .github/scripts/live-hosts.mjs [podman|docker] [gitea|forgejo|gitlab ...]');
  process.exit(2);
}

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

// Waits until up takes the answer of url, for some minutes at most.
async function answers(url, minutes, up) {
  for (const end = Date.now() + minutes * 60_000; Date.now() < end;) {
    if (await fetch(url).then(up, () => false)) return;
    await sleep(500);
  }
  throw new Error(`${url} did not answer within ${minutes} minutes`);
}

// Without what the suite needs nothing of: monitoring, the container registry, Pages, the agent server, certificates, mail and usage
// reports.
const GITLAB_OFF = [
  ...['prometheus_monitoring', 'registry', 'gitlab_pages', 'gitlab_kas', 'letsencrypt'].map((part) => `${part}['enable'] = false`),
  ...['gitlab_email_enabled', 'incoming_email_enabled', 'usage_ping_enabled', 'initial_gitlab_product_usage_data'].map((setting) => `gitlab_rails['${setting}'] = false`),
];
const ROOT_TOKEN = "puts User.find_by_username('root').personal_access_tokens.create!(name: 'live', scopes: %w[api sudo], expires_at: 2.days.from_now).token";
async function startGitlab(container, port, url) {
  // Its own nginx listens on the port external_url names.
  run('run', '--detach', '--name', container, '--memory', '6g', '--shm-size', '256m', '--publish', `127.0.0.1:${port}:${port}`,
    '--env', `GITLAB_OMNIBUS_CONFIG=${[`external_url '${url}'`, ...GITLAB_OFF].join('; ')}`, IMAGES.gitlab);
  // nginx answers 502 until the API asks for a login.
  try { await answers(`${url}/api/v4/version`, 12, (r) => r.status === 401); } catch (e) {
    spawnSync(engine, ['logs', '--tail', '60', container], { stdio: 'inherit' });
    throw e;
  }
  return run('exec', container, 'gitlab-rails', 'runner', ROOT_TOKEN).split('\n').at(-1);
}

// The variables the suite reads for a host it can use, once its container, noted in started, runs.
async function start(name, started) {
  const container = `cl-live-${name}-${process.pid}`, port = await freePort(), url = `http://localhost:${port}`, vars = name.toUpperCase();
  started.push(container);
  const given = (token) => ({ [`CEDARLOOM_LIVE_${vars}_HOST`]: url, [`CEDARLOOM_LIVE_${vars}_TOKEN`]: token });
  if (name === 'gitlab') return given(await startGitlab(container, port, url));
  run('run', '--detach', '--name', container, '--publish', `127.0.0.1:${port}:3000`,
    ...['security__INSTALL_LOCK=true', 'database__DB_TYPE=sqlite3', `server__ROOT_URL=${url}/`].flatMap((v) => ['--env', `${vars}__${v}`]), IMAGES[name]);
  await answers(`${url}/api/v1/version`, 1, (r) => r.ok);
  const admin = (...args) => run('exec', '--user', 'git', container, name, 'admin', 'user', ...args);
  admin('create', '--admin', '--username', 'cl-live', '--email', 'cl-live@example.invalid', '--random-password', '--must-change-password=false');
  return given(admin('generate-access-token', '--username', 'cl-live', '--scopes', 'all', '--raw'));
}

// An interrupt ends the running child; the containers are removed all the same.
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { process.exitCode = 1; });
const started = [];
try {
  const env = { ...process.env };
  for (const name of named.length ? named : ['gitea', 'forgejo']) Object.assign(env, await start(name, started));
  const suite = spawnSync(process.execPath, ['--import', new URL('./plugin-test-env.mjs', import.meta.url).href, '--test', '--test-reporter=spec', 'packages/providers/test/live-contract.test.mts', 'packages/watcher/test/live-merge.test.mts', 'packages/watcher/test/live-loop.test.mts'], { cwd: root, env, stdio: 'inherit' });
  if (suite.status !== 0) process.exitCode = 1;
} finally {
  for (const container of started) {
    const { stdout } = spawnSync(engine, ['exec', container, 'sh', '-c', 'cat /var/log/gitlab/sidekiq/current'], { encoding: 'utf8', maxBuffer: 2 ** 30 });
    for (const line of (stdout ?? '').split('\n')) {
      if (!/HeadPipeline|NewMergeRequest|PipelineCreated/.test(line)) continue;
      const at = line.indexOf('{');
      try { const j = JSON.parse(line.slice(at)); console.log('JOB', j.time, j.class, j.job_status, JSON.stringify(j.args), j.enqueued_at ?? '', j.deduplication_type ?? j['deduplicated.type'] ?? '', j.exception_message ?? j['exception.message'] ?? ''); } catch { /* not a job line */ }
    }
  }
  for (const container of started) spawnSync(engine, ['rm', '--force', '--volumes', container], { stdio: 'ignore' });
}
