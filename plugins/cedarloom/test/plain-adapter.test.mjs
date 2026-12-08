import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { containersOf } from '../adapter/plain.mts';
import { initRepo } from './git-repo.mjs';

const SCRIPT = fileURLToPath(new URL('../adapter/plain.mts', import.meta.url));

// A stand-in for claude -p: it prints its arguments to the worker log, reads the brief from stdin, commits a file when the brief says so, and writes the result file.
const FAKE_CLAUDE = `#!/bin/sh
echo "$@"
brief=$(cat)
if [ "$brief" = commit ]; then
  echo x > x.txt
  git add x.txt
  git -c user.email=t@example.com -c user.name=t -c commit.gpgsign=false commit -qm x
fi
mkdir -p .cedarloom
printf '{"pr":null,"summary":"%s","followUps":[]}\\n' "$brief" > .cedarloom/result.json
`;

test('plain adapter: start runs claude in the permission mode, model and effort given and refuses another mode; cleanup removes a finished clean worktree, also one beside the clone, and refuses one with an unpushed commit', async () => {
  const root = mkdtempSync(join(tmpdir(), 'plain-adapter-'));
  const origin = join(root, 'origin');
  mkdirSync(origin);
  initRepo(origin);
  const repo = join(root, 'repo');
  execFileSync('git', ['clone', '-q', origin, repo]);
  const bin = join(root, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'claude'), FAKE_CLAUDE, { mode: 0o755 });
  const env = { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, XDG_STATE_HOME: join(root, 'state') };
  const adapter = (...args) => {
    const r = spawnSync(process.execPath, [SCRIPT, ...args], { env, encoding: 'utf8' });
    assert.equal(r.stderr, '');
    return { code: r.status, out: JSON.parse(r.stdout) };
  };
  const finished = async (job) => {
    for (let i = 0; i < 100; i++) {
      const { out } = adapter('status', job);
      if (out.status !== 'running') return out;
      await sleep(100);
    }
    throw new Error('the fake worker did not end');
  };
  const brief = (text) => {
    const path = join(root, `${text}.md`);
    writeFileSync(path, text);
    return path;
  };

  const refusedMode = spawnSync(process.execPath, [SCRIPT, 'start', '--repo', repo, '--branch', 'main', '--brief-file', brief('clean'), '--permission-mode', 'plan'], { env, encoding: 'utf8' });
  assert.equal(refusedMode.status, 2);
  assert.match(refusedMode.stderr, /--permission-mode must be one of default, acceptEdits, auto, dontAsk, bypassPermissions/);

  const clean = adapter('start', '--repo', repo, '--branch', 'main', '--brief-file', brief('clean'), '--permission-mode', 'acceptEdits', '--model', 'sonnet', '--effort', 'high').out;
  assert.equal((await finished(clean.job)).status, 'done');
  assert.equal(readFileSync(join(root, 'state', 'cedarloom', 'plain-adapter', clean.job, 'worker.log'), 'utf8'), '-p --permission-mode acceptEdits --model sonnet --effort high\n');
  assert.deepEqual(adapter('cleanup', clean.job), { code: 0, out: { job: clean.job, removed: true } });
  assert.equal(existsSync(clean.worktree), false);

  const beside = adapter('start', '--repo', repo, '--branch', 'main', '--brief-file', brief('beside'), '--permission-mode', 'auto', '--worktrees-beside-clone').out;
  assert.equal(beside.worktree, join(realpathSync(root), 'repo.worktrees', beside.job));
  assert.equal((await finished(beside.job)).status, 'done');
  assert.equal(existsSync(join(root, 'state', 'cedarloom', 'plain-adapter', beside.job, 'job.json')), true);
  assert.deepEqual(adapter('cleanup', beside.job), { code: 0, out: { job: beside.job, removed: true } });
  assert.equal(existsSync(beside.worktree), false);
  assert.equal(existsSync(join(root, 'state', 'cedarloom', 'plain-adapter', beside.job)), false);

  const dirty = adapter('start', '--repo', repo, '--base', 'main', '--branch', 'feat/x', '--brief-file', brief('commit'), '--permission-mode', 'auto').out;
  const status = await finished(dirty.job);
  assert.equal(status.status, 'done');
  assert.equal(status.result.summary, 'commit');
  const refused = adapter('cleanup', dirty.job);
  assert.equal(refused.code, 1);
  assert.equal(refused.out.removed, false);
  assert.equal(existsSync(join(dirty.worktree, 'x.txt')), true);
});

test('plain adapter: the container lookup takes only containers labelled with exactly the worktree', () => {
  const id = (c) => c.repeat(64);
  const inspected = [
    { Id: id('a'), Name: '/docker-name', Config: { Labels: { 'devcontainer.local_folder': '/state/job/worktree' } } },
    { Id: id('b'), Name: 'podman-name', Config: { Labels: { 'devcontainer.local_folder': '/real/state/job/worktree' } } },
    { Id: id('c'), Name: 'sibling', Config: { Labels: { 'devcontainer.local_folder': '/state/job/worktree-2' } } },
    { Id: id('d'), Name: 'below', Config: { Labels: { 'devcontainer.local_folder': '/state/job/worktree/sub' } } },
    { Id: id('e'), Name: 'other-label', Config: { Labels: { 'devcontainer.config_file': '/state/job/worktree' } } },
    { Id: id('f'), Name: 'no-labels', Config: { Labels: null } },
    { Id: '--all', Name: 'flag-id', Config: { Labels: { 'devcontainer.local_folder': '/state/job/worktree' } } },
    { Id: id('1'), Name: '', Config: { Labels: { 'devcontainer.local_folder': '/state/job/worktree' } } },
  ];
  assert.deepEqual(containersOf(inspected, ['/state/job/worktree', '/real/state/job/worktree']), [
    { id: id('a'), name: 'docker-name' },
    { id: id('b'), name: 'podman-name' },
    { id: id('1'), name: id('1') },
  ]);
});
