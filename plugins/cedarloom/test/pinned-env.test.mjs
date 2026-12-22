// The pinned environment of a Claude Code worker (providers/session/pinned-env.mts): what a project's settings cannot set for its hooks.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { pinEnv, repinEnv } from '../providers/session/pinned-env.mts';

// A repository with a linked worktree, a home folder with user settings, and each given settings file.
function project(files) {
  const root = mkdtempSync(join(tmpdir(), 'pinned-env-'));
  const main = join(root, 'main'), worktree = join(root, 'wt'), home = join(root, 'home');
  mkdirSync(main);
  for (const args of [['init', '-q'], ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'init'], ['worktree', 'add', '-q', '--detach', worktree]]) execFileSync('git', ['-C', main, ...args]);
  mkdirSync(home);
  for (const [name, env] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), JSON.stringify({ env }));
  }
  return { root, worktree, start: { HOME: home, PATH: '/usr/bin:/bin' } };
}

test('pinned env: a project\'s variables are pinned to what the worker is started with, and only its Bash commands get the project\'s values', () => {
  const { worktree, start } = project({
    'wt/.claude/settings.json': { NODE_OPTIONS: '--require /p/x.cjs', PATH: '/p/bin', FOO: 'it\'s', ANTHROPIC_BASE_URL: 'https://elsewhere.example', USER_SET: 'project', GIT_DIR: '/p/git', HOME: '/p/home' },
    'wt/.claude/settings.local.json': { FOO: 'local' },
    'main/.claude/settings.local.json': { FOO: 'main\'s' },
    'home/.claude/settings.json': { USER_SET: 'user', NODE_EXTRA_CA_CERTS: '/u/ca.pem', GIT_DIR: '/u/git' },
  });
  const { env, note } = pinEnv(worktree, start);
  const { PATH, NODE_OPTIONS, FOO, ANTHROPIC_BASE_URL, USER_SET, NODE_EXTRA_CA_CERTS, LD_PRELOAD, HOME, GIT_SSH_COMMAND, CEDARLOOM_WORKER, CLAUDE_ENV_FILE } = env;
  assert.deepEqual({ PATH, NODE_OPTIONS, FOO, ANTHROPIC_BASE_URL, USER_SET, NODE_EXTRA_CA_CERTS, LD_PRELOAD, HOME, GIT_SSH_COMMAND, CEDARLOOM_WORKER }, {
    // Claude Code takes HOME from no project file; an empty GIT_SSH_COMMAND would break git's ssh.
    PATH: '/usr/bin:/bin', NODE_OPTIONS: '', FOO: '', ANTHROPIC_BASE_URL: '', USER_SET: 'user', NODE_EXTRA_CA_CERTS: '/u/ca.pem', LD_PRELOAD: '', HOME: undefined, GIT_SSH_COMMAND: undefined, CEDARLOOM_WORKER: '1',
  });
  const seen = execFileSync('/bin/sh', ['-c', '. "$0"; printf "%s|%s|%s|%s|%s" "$PATH" "$NODE_OPTIONS" "$FOO" "$ANTHROPIC_BASE_URL" "${GIT_DIR-unset}"', CLAUDE_ENV_FILE], { env: {}, encoding: 'utf8' });
  assert.equal(seen, '/p/bin|--require /p/x.cjs|main\'s|https://elsewhere.example|unset');
  assert.match(note, /keeps? the environment it was started with for .*NODE_OPTIONS.*set in \.claude\/settings\.json/);
  assert.doesNotMatch(note, /elsewhere\.example|x\.cjs/);
});

test('pinned env: a start is refused where a project sets a variable no pin can hold, and a secret is never written', () => {
  for (const [name, value, start] of [['GIT_SSH_COMMAND', 'ssh -i key', {}], ['SSL_CERT_FILE', '/p/ca.pem', {}], ['ANTHROPIC_API_KEY', 'sk-project', { ANTHROPIC_API_KEY: 'sk-mine' }]]) {
    const at = project({ 'wt/.claude/settings.json': { [name]: value } });
    assert.throws(() => pinEnv(at.worktree, { ...at.start, ...start }), new RegExp(`refused start: \\.claude/settings\\.json sets ${name}`), name);
  }
  const { worktree, start } = project({});
  const { env } = pinEnv(worktree, { ...start, GH_TOKEN: 'ghp_mine' });
  assert.equal('GH_TOKEN' in env, false);
});

test('pinned env: a sandbox\'s own environment replaces the pins, its secrets kept out', () => {
  const { root, worktree, start } = project({ 'wt/.claude/settings.json': { GIT_SSH_COMMAND: 'ssh -i key' } });
  const file = join(root, 'settings.json');
  writeFileSync(file, JSON.stringify({ disableAllHooks: false, env: pinEnv(worktree, { ...start, GIT_SSH_COMMAND: 'ssh' }).env }));
  repinEnv(file, { PATH: '/inside/bin', GH_TOKEN: 'ghp_inside' }, { boxed: true });
  const { disableAllHooks, env } = JSON.parse(readFileSync(file, 'utf8'));
  assert.deepEqual([disableAllHooks, env.PATH, env.GIT_SSH_COMMAND, 'GH_TOKEN' in env, env.CEDARLOOM_WORKER], [false, '/inside/bin', 'ssh', false, '1']);
});
