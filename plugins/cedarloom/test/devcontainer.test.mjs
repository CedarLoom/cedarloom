import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { containerConfig, imageKey, imageRepository } from '../adapter/devcontainer.mts';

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
  const name = imageRepository('/clones/acme/.github');
  assert.match(name, /^cedarloom-github-[0-9a-f]{8}$/);
  assert.notEqual(imageRepository('/clones/acme/app'), imageRepository('/clones/fork/app'));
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
