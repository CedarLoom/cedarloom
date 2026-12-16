import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { sandbox } from '../providers/sandbox/contract.mts';
import { jobContainers, program, removeContainers, stopContainers } from '../providers/session/plain.mts';
import { gitAt, initRepo } from './git-repo.mjs';

// The container sandbox against a real engine, Podman here and Docker Engine in CI's devcontainer.yml: the shared image of a pinned config, the pinned tools downloaded into the engine's
// tools volume, the CLI run in the job's container, and its stop and removal. It downloads the pinned Claude Code, gh and Node.js the
// first time, starts a container of its own and removes it; the tools volume and the shared image stay for the next run. It runs only when asked, and alone:
// the plugin test env puts stub engines on PATH.
const ENGINE = process.env.CEDARLOOM_ENGINE_TEST;
const skip = ENGINE ? false : 'run it alone against an engine: CEDARLOOM_ENGINE_TEST=podman node --test plugins/cedarloom/test/container-engine.test.mjs';
const PLUGIN = realpathSync(fileURLToPath(new URL('..', import.meta.url)));
const IMAGE = 'docker.io/library/buildpack-deps:bookworm-scm';

test('container sandbox on a real engine: the pinned Claude Code, gh and Node.js run in the job\'s container from the read-only tools volume, the brief is read-only, a second run reuses the container, and stop and cleanup reach it', { skip, timeout: 900_000 }, () => {
  const box = sandbox(ENGINE);
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'container-')));
  const worktree = join(root, 'worktree'), dir = join(root, 'job');
  let found;
  try {
    // An origin whose default branch holds the config, the user's clone of it, and the job's.
    const seed = join(root, 'seed');
    mkdirSync(join(seed, '.devcontainer'), { recursive: true });
    const seedGit = initRepo(seed);
    // The container runs as the user CEDARLOOM_ENGINE_TEST_USER names, where set (the Docker CI step: on Docker Engine, which runs as
    // root, the container's root would leave files the runner cannot remove).
    const user = process.env.CEDARLOOM_ENGINE_TEST_USER;
    writeFileSync(join(seed, '.devcontainer', 'devcontainer.json'), JSON.stringify({ image: IMAGE, ...(user ? { containerUser: user, remoteUser: user, updateRemoteUserUID: false } : {}) }));
    seedGit('add', '-A');
    seedGit('commit', '-qm', 'dev container');
    const clone = join(root, 'clone');
    for (const to of [clone, worktree]) execFileSync('git', ['clone', '-q', seed, to]);
    mkdirSync(join(worktree, '.cedarloom'));
    writeFileSync(join(worktree, '.cedarloom', 'brief.md'), 'do it');
    // The job folder as plain.mts launch leaves it: private, with the settings and the staged key.
    mkdirSync(join(dir, 'signing'), { recursive: true, mode: 0o700 });
    execFileSync('/usr/bin/ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', join(dir, 'signing', 'key')]);
    writeFileSync(join(dir, 'settings.json'), '{}\n');
    const configHome = join(root, 'config');
    mkdirSync(join(configHome, 'cedarloom'), { recursive: true });
    writeFileSync(join(configHome, 'cedarloom', 'cedarloom.json'), '{}\n');

    const checked = box.check([root]);
    assert.ok('program' in checked, JSON.stringify(checked));
    const job = { dir, worktree, repo: clone, plugin: PLUGIN, plugins: [], read: [], configHome, domains: [], program: checked.program, git: { gh: program('gh'), name: 'Owner', email: 'owner@example.com' } };
    const tokens = { claude: 'test-claude-token', providers: { github: 'test-gh-token' } };
    const ran = () => {
      const c = box.wrap({ file: '/usr/local/bin/claude', args: ['--version'], env: process.env }, job, tokens);
      return spawnSync(c.file, c.args, { env: c.env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 << 20 });
    };
    const first = ran();
    assert.equal(first.status, 0, first.stderr.slice(-4000));
    assert.equal(first.stdout.trim(), '2.1.345 (Claude Code)');
    const started = JSON.parse(readFileSync(join(dir, 'container.json'), 'utf8'));
    const second = ran();
    assert.equal(second.status, 0, second.stderr.slice(-4000));
    assert.doesNotMatch(second.stderr, /devcontainer/);

    // gh and Node.js at their pins, from the tools volume, which the worker cannot write, nor its brief.
    const inside = (script) => spawnSync(checked.program, ['exec', '--user', started.user, started.id, 'sh', '-c', script], { encoding: 'utf8' });
    const arch = started.arch;
    const versions = inside(`/cedarloom-tools/gh-2.107.0-${arch}/bin/gh --version | head -1; /cedarloom-tools/node-24.24.0-${arch}/bin/node --version`);
    assert.match(versions.stdout, /^gh version 2\.107\.0 .*\nv24\.24\.0\n$/, versions.stderr);
    for (const path of ['/cedarloom-tools/planted', join(worktree, '.cedarloom', 'brief.md')]) assert.notEqual(inside(`echo x >> '${path}'`).status, 0, path);

    found = jobContainers([worktree], [ENGINE]);
    assert.deepEqual(found.containers.map((c) => [c.id, c.running]), [[started.id, true]]);
    assert.deepEqual(stopContainers(found).kept, []);
    assert.deepEqual(jobContainers([worktree], [ENGINE]).containers.map((c) => c.running), [false]);
  } finally {
    const left = removeContainers(jobContainers([worktree], [ENGINE]), undefined, new Set());
    rmSync(root, { recursive: true, force: true });
    assert.deepEqual(left.kept, []);
  }
});
