import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { containerConfig, imageKey, imageName } from '../adapter/devcontainer.mts';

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
  const key = (dir) => imageKey(join(dir, '.devcontainer'), dir);
  const a = worktree('/a', '{}'), b = worktree('/b', '{}');
  assert.equal(key(a), key(b));
  assert.notEqual(key(worktree('/a', '{"v":2}')), key(a));
  writeFileSync(join(b, '.devcontainer', 'Dockerfile'), 'FROM node:24\n');
  assert.notEqual(key(b), key(a));
  assert.equal(imageName('/clones/My.Repo', 'k'), 'cedarloom-my.repo:k');
});

test('devcontainer: the container config leaves to the image what it was built with, so no lifecycle command runs twice', () => {
  const config = { build: { dockerfile: 'Dockerfile' }, features: { x: {} }, postCreateCommand: 'npm ci', remoteUser: 'node', containerEnv: { A: '1' }, mounts: ['source=x,target=/x,type=volume'], runArgs: ['--init'], workspaceFolder: '/w', configFilePath: { fsPath: '/w/.devcontainer/devcontainer.json' } };
  assert.deepEqual(containerConfig(config, 'cedarloom-r:k'), {
    runArgs: ['--init'],
    workspaceFolder: '/w',
    image: 'cedarloom-r:k',
    containerEnv: { npm_config_cache: '/cedarloom-packages/npm', npm_config_store_dir: '/cedarloom-packages/pnpm' },
    mounts: [{ type: 'volume', source: 'cedarloom-packages', target: '/cedarloom-packages' }],
  });
});
