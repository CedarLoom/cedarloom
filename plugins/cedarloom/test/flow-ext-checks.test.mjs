import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const EXT = fileURLToPath(new URL('../extensions/ext.mts', import.meta.url));
const FLOWS = fileURLToPath(new URL('../core/flows.mts', import.meta.url));
const GIT_ENV = { ...process.env, GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.com', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.com', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
const git = (cwd, ...args) => execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd, env: GIT_ENV, encoding: 'utf8' });

// A home whose user-scope store holds merge-ext approved, its check licenses naming merge.before only and passing a pull request 10.
function approvedHome() {
  const root = mkdtempSync(join(tmpdir(), 'flow-ext-'));
  const env = { ...process.env, HOME: root, XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: join(root, 'config') };
  const repo = join(root, 'repo');
  mkdirSync(join(repo, 'bin'), { recursive: true });
  git(repo, 'init', '-q', '-b', 'main');
  writeFileSync(join(repo, 'bin', 'run.mjs'), `#!${process.execPath}\nconst input = JSON.parse(process.argv.at(-1));\nconsole.log(JSON.stringify({ pass: input.pr === 10, text: 'pr ' + input.pr }));\n`);
  chmodSync(join(repo, 'bin', 'run.mjs'), 0o755);
  writeFileSync(join(repo, 'cedarloom-extension.json'), JSON.stringify({ id: 'merge-ext', version: '1.0.0', description: 'Test extension.', checks: [{ name: 'licenses', points: ['merge.before'], argv: ['bin/run.mjs'], output: { type: 'object', required: ['pass'], properties: { pass: { type: 'boolean' }, text: { type: 'string' } } } }] }));
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'init');
  for (const args of [['add', pathToFileURL(repo).href], ['approve', 'merge-ext', '--confirm', 'merge-ext']]) {
    const r = spawnSync(process.execPath, [EXT, ...args], { env, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
  }
  return { root, env };
}

test('flow show --json: each ext step of the config with its point, extension and layer, attached only where ext run would start its check: approved, its folder at the approved commit, the check naming the point', () => {
  const { root, env } = approvedHome();
  mkdirSync(join(env.XDG_CONFIG_HOME, 'cedarloom'), { recursive: true });
  writeFileSync(join(env.XDG_CONFIG_HOME, 'cedarloom', 'cedarloom.json'), JSON.stringify({ flow: { points: {
    ready: { before: [{ ext: 'other-ext/scan' }] },
    review: { before: [{ ext: 'merge-ext/context' }] },
    pr: { before: [{ ext: 'merge-ext/licenses' }] },
    merge: { before: [{ ext: 'merge-ext/licenses' }] },
  } } }));
  const show = () => {
    const r = spawnSync(process.execPath, [FLOWS, 'show', 'builtin/default', '--json'], { cwd: root, env, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout).extensionChecks.map(({ why, ...c }) => ({ ...c, why: why !== null }));
  };
  assert.deepEqual(show(), [
    { point: 'ready.before', extension: 'other-ext', check: 'scan', layer: 'user', attached: false, why: true },
    { point: 'review.before', extension: 'merge-ext', check: 'context', layer: 'user', attached: false, why: true },
    { point: 'pr.before', extension: 'merge-ext', check: 'licenses', layer: 'user', attached: false, why: true },
    { point: 'merge.before', extension: 'merge-ext', check: 'licenses', layer: 'user', attached: true, why: false },
  ]);
  // ext run verifies the store folder against the approved commit before a check runs, and so does the listing.
  rmSync(join(env.XDG_STATE_HOME, 'cedarloom', 'extensions', 'merge-ext'), { recursive: true, force: true });
  assert.equal(show().at(-1).attached, false);
});
