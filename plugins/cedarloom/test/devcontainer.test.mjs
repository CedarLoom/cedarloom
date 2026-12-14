import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { containerConfig, imageKey, imageRepository } from '../adapter/devcontainer.mts';
import { initRepo } from './git-repo.mjs';

test('devcontainer: two worktrees with the same config and lockfile share a key; a lockfile or config change makes a new one, a worktree .env does not', () => {
  const worktree = (env, lock) => {
    const dir = mkdtempSync(join(tmpdir(), 'devcontainer-'));
    mkdirSync(join(dir, '.devcontainer'));
    writeFileSync(join(dir, '.devcontainer', 'devcontainer.json'), '{ "build": { "dockerfile": "Dockerfile" } }');
    writeFileSync(join(dir, '.devcontainer', 'Dockerfile'), 'FROM node:22\n');
    writeFileSync(join(dir, '.devcontainer', '.env'), `WORKSPACE=${env}\n`);
    writeFileSync(join(dir, 'package-lock.json'), lock);
    return dir;
  };
  const key = (dir) => imageKey(join(dir, '.devcontainer', 'devcontainer.json'), {}, dir);
  const a = worktree('/a', '{}'), b = worktree('/b', '{}');
  assert.equal(key(a), key(b));
  assert.notEqual(key(worktree('/a', '{"v":2}')), key(a));
  writeFileSync(join(b, '.devcontainer', 'Dockerfile'), 'FROM node:24\n');
  assert.notEqual(key(b), key(a));
  // A config in the workspace root: the config and its Dockerfile, not the rest of the worktree.
  const root = worktree('/r', '{}');
  writeFileSync(join(root, 'Dockerfile'), 'FROM node:22\n');
  const rootKey = () => imageKey(join(root, '.devcontainer.json'), { build: { dockerfile: 'Dockerfile' } }, root);
  const before = rootKey();
  writeFileSync(join(root, 'src.js'), 'changed');
  assert.equal(rootKey(), before);
  writeFileSync(join(root, 'Dockerfile'), 'FROM node:24\n');
  assert.notEqual(rootKey(), before);
});

test('devcontainer: the image repository is a valid name that tells two clones of one name apart', () => {
  const root = mkdtempSync(join(tmpdir(), 'devcontainer-clones-'));
  const clone = (...path) => { const dir = join(root, ...path); mkdirSync(dir, { recursive: true }); initRepo(dir); return dir; };
  assert.match(imageRepository(clone('acme', '.github')), /^cedarloom-github-[0-9a-f]{8}$/);
  assert.notEqual(imageRepository(clone('acme', 'app')), imageRepository(clone('fork', 'app')));
});

test('devcontainer: the container config leaves to the image what it was built with, so no lifecycle command runs twice', () => {
  const config = { build: { dockerfile: 'Dockerfile' }, features: { x: {} }, postCreateCommand: 'npm ci', remoteUser: 'node', containerEnv: { A: '1' }, mounts: ['source=x,target=/x,type=volume'], runArgs: ['--init'], workspaceFolder: '/w', configFilePath: { fsPath: '/w/.devcontainer/devcontainer.json' } };
  assert.deepEqual(containerConfig(config, 'cedarloom-r:k', 'cedarloom-r-packages'), {
    runArgs: ['--init'],
    workspaceFolder: '/w',
    image: 'cedarloom-r:k',
    containerEnv: { npm_config_cache: '/cedarloom-packages/npm', npm_config_store_dir: '/cedarloom-packages/pnpm' },
    mounts: [{ type: 'volume', source: 'cedarloom-r-packages', target: '/cedarloom-packages' }],
  });
});

test('devcontainer: a file the Dockerfile copies from its build context changes the key; a file it does not copy, or copies from another stage, does not', () => {
  const dir = mkdtempSync(join(tmpdir(), 'devcontainer-'));
  mkdirSync(join(dir, '.devcontainer'));
  mkdirSync(join(dir, 'scripts'));
  writeFileSync(join(dir, '.devcontainer', 'Dockerfile'), 'FROM node:22 AS base\n# COPY src.js /src.js\nCOPY --chown=node:node \\\n  scripts/ /opt/scripts/\nCOPY ["tool.cfg", "/etc/"]\nCOPY --from=base /etc/hosts /stage\n');
  writeFileSync(join(dir, 'scripts', 'setup.sh'), 'echo 1\n');
  writeFileSync(join(dir, 'tool.cfg'), 'a\n');
  writeFileSync(join(dir, 'src.js'), 'a\n');
  const key = () => imageKey(join(dir, '.devcontainer', 'devcontainer.json'), { build: { dockerfile: 'Dockerfile', context: '..' } }, dir);
  const before = key();
  writeFileSync(join(dir, 'src.js'), 'changed');
  assert.equal(key(), before);
  writeFileSync(join(dir, 'scripts', 'setup.sh'), 'echo 2\n');
  const copied = key();
  assert.notEqual(copied, before);
  writeFileSync(join(dir, 'tool.cfg'), 'b\n');
  assert.notEqual(key(), copied);
});

test('devcontainer: a COPY . . config gives two worktrees of one commit the same key, by what Docker sends: a file .dockerignore leaves out, the .git file and the brief do not change it, an included file does', () => {
  const worktree = (gitdir) => {
    const dir = mkdtempSync(join(tmpdir(), 'devcontainer-'));
    for (const d of ['.devcontainer', '.cedarloom', 'node_modules/x', 'src/tmp']) mkdirSync(join(dir, d), { recursive: true });
    writeFileSync(join(dir, '.devcontainer', 'Dockerfile'), 'FROM node:22\nCOPY . /app\n');
    writeFileSync(join(dir, '.dockerignore'), '# dependencies\nnode_modules\n*.log\n!keep.log\n**/tmp\n');
    writeFileSync(join(dir, '.git'), `gitdir: ${gitdir}\n`);
    writeFileSync(join(dir, '.cedarloom', 'brief.md'), gitdir);
    writeFileSync(join(dir, 'src', 'app.js'), 'a\n');
    return dir;
  };
  const key = (dir) => imageKey(join(dir, '.devcontainer', 'devcontainer.json'), { build: { dockerfile: 'Dockerfile', context: '..' } }, dir);
  const a = worktree('/clone/.git/worktrees/a'), b = worktree('/clone/.git/worktrees/b');
  assert.equal(key(a), key(b));
  for (const ignored of ['debug.log', 'node_modules/x/index.js', 'src/tmp/cache']) writeFileSync(join(a, ignored), 'changed');
  assert.equal(key(a), key(b));
  writeFileSync(join(a, 'keep.log'), 'changed');
  const kept = key(a);
  assert.notEqual(kept, key(b));
  writeFileSync(join(a, 'src', 'app.js'), 'changed');
  assert.notEqual(key(a), kept);
  // A source that names an ARG takes the whole context.
  writeFileSync(join(b, '.devcontainer', 'Dockerfile'), 'FROM node:22\nARG DIR=src\nCOPY $DIR /app\n');
  const arg = key(b);
  writeFileSync(join(b, 'other.txt'), 'new');
  assert.notEqual(key(b), arg);
});
