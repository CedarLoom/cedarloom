import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { imageRepository, SCRIPT } from '../src/sandbox/devcontainer.mts';
import { composeProject } from '../src/session/worker.mts';
import { jobContainers, removeContainers } from '../src/session/containers.mts';
import { requireProgram } from '@cedarloom/shared/lock';
import { initRepo } from '../../shared/test/git-repo.mts';

// The shared dev container image, package cache volume and cleanup against a real engine and the dev container CLI: CI's
// The devcontainer job of ci.yml runs it on Docker Engine. It builds, starts and removes images, containers and volumes of that engine, its own
// alone: names unique to the run, and each cleanup scoped to the fixture's repository. It runs only when asked, and alone.
const ENGINE = process.env['CEDARLOOM_ENGINE_TEST'] ?? '';
const skip = ENGINE ? false : 'run it alone against an engine: CEDARLOOM_ENGINE_TEST=docker (or podman) node --test packages/providers/test/devcontainer-engine.test.mts';
const BASE = 'FROM mirror.gcr.io/library/alpine:3.21@sha256:bc21487101ae47172509130ee1092cc273a831968d64b617776d1f69c81e42ab\n';

const engine = () => requireProgram(ENGINE);
const sh = (...args: string[]) => execFileSync(engine(), args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const tryRun = (...args: string[]) => spawnSync(engine(), args, { stdio: 'ignore' });
// The shared images of repository, without Podman's localhost/.
const images = () => sh('images', '--format', '{{.Repository}}:{{.Tag}}').split('\n').map((r) => r.replace(/^localhost\//, ''));
const shared = (repository: string) => images().filter((r) => r.startsWith(`${repository}:`) || r.startsWith(`${repository}/`)).sort();
const volumes = () => sh('volume', 'ls', '--format', '{{.Name}}').split('\n');
const hasVolume = (repository: string) => volumes().includes(`${repository}-packages`);
type Worktree = { dir: string; env: NodeJS.ProcessEnv; id: string };
type Fixture = { root: string; clone: string; repository: string; worktrees: [Worktree, Worktree] };

// What a run must leave: every image, volume and container the engine held before it, and another repository's package cache volume
// without a shared image, which a cleanup of every repository would remove. check fails on any of them gone.
function untouched(f: Fixture) {
  const decoy = `cedarloom-decoy${f.worktrees[0].id.slice(0, 8)}-0000abcd-packages`;
  sh('volume', 'create', decoy);
  const held = () => new Set([...images(), ...volumes(), ...sh('ps', '-a', '-q', '--no-trunc').split('\n')].filter(Boolean));
  const before = held();
  return { decoy, check: () => { const now = held(); assert.deepEqual([...before].filter((r) => !now.has(r)), []); } };
}

// A clone with the files given and linked worktrees named like job ids, as the session providers name them, each with its Compose project.
function fixture(files: Record<string, string>): Fixture {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'engine-')));
  const clone = join(root, 'clone');
  mkdirSync(join(clone, '.devcontainer'), { recursive: true });
  const git = initRepo(clone);
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(clone, file)), { recursive: true });
    writeFileSync(join(clone, file), text, file.endsWith('.sh') ? { mode: 0o755 } : undefined);
  }
  git('add', '-A');
  git('commit', '-qm', 'devcontainer');
  const worktree = (): Worktree => {
    const id = randomUUID(), dir = join(root, id);
    git('worktree', 'add', '-q', dir);
    return { dir, env: { ...process.env, COMPOSE_PROJECT_NAME: composeProject(clone, id) }, id };
  };
  return { root, clone, repository: imageRepository(clone), worktrees: [worktree(), worktree()] };
}

const up = (w: Worktree, ...extra: string[]) => {
  const r = spawnSync(process.execPath, [SCRIPT, 'up', '--workspace-folder', w.dir, '--docker-path', engine(), ...extra], { encoding: 'utf8', env: w.env, maxBuffer: 64 << 20 });
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`.slice(-4000));
};
const exec = (w: Worktree, command: string) => execFileSync(requireProgram('devcontainer'), ['exec', '--workspace-folder', w.dir, '--docker-path', engine(), 'sh', '-c', command], { encoding: 'utf8', env: w.env, stdio: ['ignore', 'pipe', 'pipe'] }).trim();

// One worktree writes into the package cache volume as its container's user; the other reads it, with npm pointed into it.
function sharesVolume([a, b]: [Worktree, Worktree]) {
  exec(a, 'echo shared > /cedarloom-packages/probe');
  assert.equal(exec(b, 'echo "$npm_config_cache"; cat /cedarloom-packages/probe'), '/cedarloom-packages/npm\nshared');
}

// Whatever a failed run left, without failing itself: the containers, the images of the repository and of the worktrees, the volume,
// Compose's networks and the folders.
function sweep({ root, clone, repository, worktrees }: Fixture) {
  for (const c of jobContainers(worktrees.map((w) => w.dir), [ENGINE]).containers) tryRun('rm', '-f', '-v', c.id);
  const ours = (r: string) => r.startsWith(repository) || worktrees.some((w) => r.includes(w.id.slice(0, 8)));
  let refs: string[] = [];
  try { refs = images().filter(ours); } catch { /* the engine is gone: nothing to remove */ }
  for (const ref of refs) tryRun('rmi', '-f', ref);
  tryRun('volume', 'rm', '-f', `${repository}-packages`);
  // The dev container CLI drops - and _ from the project name for an older Compose (podman-compose).
  for (const p of worktrees.map((w) => composeProject(clone, w.id))) for (const n of new Set([p, p.replace(/[-_]/g, '')])) tryRun('network', 'rm', `${n}_default`);
  rmSync(root, { recursive: true, force: true });
}

test('devcontainer engine: two worktrees start from one shared image and one package cache volume; cleanup keeps the newest key until the repository is no longer watched', { skip, timeout: 480_000 }, () => {
  // A user that is not root, so on Linux the dev container CLI builds its -uid image on top of the shared one.
  const f = fixture({ '.devcontainer/devcontainer.json': '{ "build": { "dockerfile": "Dockerfile" } }', '.devcontainer/Dockerfile': `${BASE}RUN adduser -D dev\nUSER dev\n` });
  const [a, b] = f.worktrees;
  const guard = untouched(f), only = new Set([f.repository]);
  try {
    up(a);
    up(b);
    const [first, ...more] = shared(f.repository);
    assert.deepEqual(more, []);
    sharesVolume(f.worktrees);

    // A changed Dockerfile in one worktree is a new key: its container starts from a new image, the other's keeps the old one. (A
    // change that builds the same image, such as a lockfile the Dockerfile does not copy, leaves one image with both keys.)
    writeFileSync(join(b.dir, '.devcontainer', 'Dockerfile'), `${BASE}RUN adduser -D dev && touch /v2\nUSER dev\n`);
    up(b, '--remove-existing-container');
    assert.equal(shared(f.repository).length, 2);
    const newest = shared(f.repository).find((r) => r !== first);
    // a's container still uses the old key's image: on Linux through the -uid image the dev container CLI builds on top of it.
    assert.deepEqual(removeContainers({ containers: [], kept: [] }, { watched: only, engines: [ENGINE] }, only).kept, []);
    assert.equal(shared(f.repository).length, 2);
    const out = removeContainers(jobContainers([a.dir], [ENGINE]), undefined, only);
    assert.deepEqual(out.kept, []);
    assert.equal(out.removed.length, 1);
    assert.deepEqual(shared(f.repository), [newest]);
    assert.ok(hasVolume(f.repository));

    // The watcher's daily cleanup of a repository it no longer watches: the image and the volume go with the last container.
    const last = removeContainers(jobContainers([b.dir], [ENGINE]), { watched: new Set(), engines: [ENGINE] }, only);
    assert.deepEqual(last.kept, []);
    assert.deepEqual(shared(f.repository), []);
    assert.ok(!hasVolume(f.repository));
    guard.check();
  } finally {
    sweep(f);
    tryRun('volume', 'rm', '-f', guard.decoy);
  }
});

test('devcontainer engine: two worktrees of a Compose repository start from one shared image per service that builds and share the external volume; cleanup removes them once unwatched', { skip, timeout: 480_000 }, () => {
  // A service whose main process ends on SIGTERM, so each stop takes no 5 seconds.
  const service = (dockerfile: string) => `    build:\n      context: .\n      dockerfile: ${dockerfile}\n    command: ["sh", "-c", "trap 'exit 0' TERM; while sleep 1; do :; done"]\n`;
  const f = fixture({
    '.devcontainer/devcontainer.json': '{ "dockerComposeFile": "compose.yml", "service": "app", "features": { "./probe": {} }, "workspaceFolder": "/workspace" }',
    '.devcontainer/dep/devcontainer-feature.json': '{ "id": "dep", "version": "1.0.0", "name": "Dep" }',
    '.devcontainer/dep/install.sh': '#!/bin/sh\nset -e\necho dep > /dep-installed\n',
    '.devcontainer/probe/devcontainer-feature.json': '{ "id": "probe", "version": "1.0.0", "name": "Probe", "dependsOn": { "./dep": {} }, "installsAfter": ["./dep"] }',
    '.devcontainer/probe/install.sh': '#!/bin/sh\nset -e\ncat /dep-installed > /probe-installed\necho installed >> /probe-installed\n',
    '.devcontainer/compose.yml': `services:\n  app:\n${service('Dockerfile')}    volumes:\n      - ..:/workspace\n  tool:\n${service('tool.Dockerfile')}`,
    '.devcontainer/Dockerfile': BASE,
    '.devcontainer/tool.Dockerfile': `${BASE}RUN touch /tool\n`,
  });
  const guard = untouched(f), only = new Set([f.repository]);
  try {
    for (const w of f.worktrees) up(w);
    const images = shared(f.repository);
    assert.equal(images.length, 2);
    assert.deepEqual(images.map((r) => r.replace(/:.*/, '')), [`${f.repository}/app`, `${f.repository}/tool`]);
    assert.equal(exec(f.worktrees[0], 'cat /probe-installed'), 'dep\ninstalled');
    sharesVolume(f.worktrees);

    // Each worker's cleanup: its containers and the images its Compose project built go; the shared set stays for the next worker.
    const out = removeContainers(jobContainers(f.worktrees.map((w) => w.dir), [ENGINE]), { watched: only, engines: [ENGINE] }, only);
    assert.deepEqual(out.kept, []);
    assert.equal(out.removed.length, 4);
    assert.deepEqual(shared(f.repository), images);
    assert.ok(hasVolume(f.repository));

    const last = removeContainers({ containers: [], kept: [] }, { watched: new Set(), engines: [ENGINE] }, only);
    assert.deepEqual(last.kept, []);
    assert.deepEqual(shared(f.repository), []);
    assert.ok(!hasVolume(f.repository));
    guard.check();
  } finally {
    sweep(f);
    tryRun('volume', 'rm', '-f', guard.decoy);
  }
});
