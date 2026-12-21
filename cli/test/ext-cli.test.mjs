import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setup } from './fixtures.mjs';

const CLI = fileURLToPath(new URL('../src/cedarloom.mts', import.meta.url));

test('cedarloom ext run: a stop signal to the command stops the process group of the long-running action it runs', async (t) => {
  const { home, env, cli } = setup('{}');
  const pids = [];
  t.after(() => {
    for (const pid of pids) { try { process.kill(pid, 'SIGKILL'); } catch { /* ended */ } }
    rmSync(home, { recursive: true, force: true });
  });
  const pidFile = join(home, 'pids');
  // An extension whose action starts a grandchild, writes both pids, asks and waits for a reply that never comes.
  const repo = join(home, 'repo');
  mkdirSync(join(repo, 'bin'), { recursive: true });
  writeFileSync(join(repo, 'bin', 'run.mjs'), `#!${process.execPath}
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
const g = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
writeFileSync(${JSON.stringify(pidFile)}, process.pid + ' ' + g.pid);
console.log(JSON.stringify({ ask: 'Enter the code' }));
setTimeout(() => {}, 60000);
`);
  chmodSync(join(repo, 'bin', 'run.mjs'), 0o755);
  writeFileSync(join(repo, 'cedarloom-extension.json'), JSON.stringify({
    id: 'long-ext',
    version: '1.0.0',
    description: 'Long-running action.',
    commands: [{ name: 'status', description: 'Status.', argv: ['bin/run.mjs'], output: { type: 'object' } }],
    views: [{ name: 'accounts', kind: 'table', command: 'status' }],
    actions: [{ name: 'wait', description: 'Wait.', view: 'accounts', argv: ['bin/run.mjs'], timeout: 600, reply: { type: 'string' }, output: { type: 'object' } }],
  }));
  const git = (...args) => execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd: repo, env: { ...env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } });
  git('init', '-q', '-b', 'main');
  git('add', '-A');
  git('commit', '-q', '-m', 'init');
  assert.equal(cli('ext', 'add', pathToFileURL(repo).href).status, 0);
  assert.equal(cli('ext', 'approve', 'long-ext', '--confirm', 'long-ext').status, 0);

  const running = spawn(process.execPath, [CLI, 'ext', 'run', 'long-ext', 'wait', '--confirm'], { env, stdio: ['pipe', 'pipe', 'pipe'] });
  await new Promise((resolve) => running.stdout.on('data', (chunk) => { if (String(chunk).includes('"ask"')) resolve(); }));
  assert.equal(existsSync(pidFile), true);
  const [action, grandchild] = readFileSync(pidFile, 'utf8').split(' ').map(Number);
  pids.push(action, grandchild);
  const exited = new Promise((resolve) => running.on('exit', (code) => resolve(code)));
  running.kill('SIGTERM');
  assert.equal(await exited, 143);
  for (const pid of [action, grandchild]) {
    let alive = true;
    for (let i = 0; i < 40 && alive; i++) {
      try { process.kill(pid, 0); await new Promise((r) => setTimeout(r, 25)); } catch { alive = false; }
    }
    assert.equal(alive, false, `pid ${pid} outlived the stopped command`);
  }
});
