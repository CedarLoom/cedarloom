import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before } from 'node:test';
import { fileURLToPath } from 'node:url';

export const HOOK = fileURLToPath(new URL('../hooks/role-guard/role-guard.mts', import.meta.url));
export const ASK = fileURLToPath(new URL('../hooks/ask/ask.mjs', import.meta.url));
// The hook asks git about the folder it runs in; a GIT_DIR of a surrounding git hook must not answer for it.
export const ENV = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_') && !['CEDARLOOM_ROLE', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_PROJECT_DIR'].includes(key)));

// trunk: checked out, the remote's default branch (origin/HEAD), with the tag release-candidate and the branch deps-1.2.3.
// feature: a repository on the branch feat/x whose remote's default branch is trunk.
// fresh: a repository on the branch feat/y whose remote origin, the bare repository develop with the default branch develop, was never fetched.
// fork: a repository on the branch develop that pushes to its remote upstream (develop, never fetched); origin's default branch is trunk.
// node --test runs each test file in its own process, so each file that imports this module makes its own repositories before its first test.
export let trunk;
export let feature;
export let fresh;
export let develop;
export let fork;
export const repo = (branch) => {
  const dir = mkdtempSync(join(tmpdir(), 'role-guard-'));
  const git = (...args) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', ...args], { env: ENV });
  git('init', '-q', '-b', branch);
  git('commit', '-q', '--allow-empty', '-m', 'x');
  return { dir, git };
};
export const withRemoteHead = (r) => {
  r.git('update-ref', 'refs/remotes/origin/trunk', 'HEAD');
  r.git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/trunk');
  return r;
};
before(() => {
  const t = withRemoteHead(repo('trunk'));
  t.git('tag', 'release-candidate');
  t.git('branch', 'deps-1.2.3');
  trunk = t.dir;
  feature = withRemoteHead(repo('feat/x')).dir;
  develop = mkdtempSync(join(tmpdir(), 'role-guard-'));
  execFileSync('git', ['init', '-q', '--bare', '-b', 'develop', develop], { env: ENV });
  const f = repo('feat/y');
  f.git('remote', 'add', 'origin', develop);
  fresh = f.dir;
  const k = withRemoteHead(repo('develop'));
  k.git('remote', 'add', 'upstream', develop);
  k.git('update-ref', 'refs/remotes/upstream/develop', 'HEAD');
  k.git('branch', '-q', '--set-upstream-to=upstream/develop');
  fork = k.dir;
});
after(() => {
  for (const dir of [trunk, feature, fresh, develop, fork]) rmSync(dir, { recursive: true, force: true });
});

export const run = (input, role, home, env) =>
  spawnSync(process.execPath, [HOOK], { input, env: { ...ENV, ...(role !== undefined && { CEDARLOOM_ROLE: role }), ...(home && { HOME: home, USERPROFILE: home }), ...env }, encoding: 'utf8' });
export const decision = (command, { role, cwd = trunk, tool = 'Bash', agent, home, env, toolInput = { command } } = {}) => {
  const input = { hook_event_name: 'PreToolUse', tool_name: tool, tool_input: toolInput, tool_use_id: 'toolu_01', cwd, ...(agent && { agent_id: agent }) };
  const r = run(JSON.stringify(input), role, home, env);
  assert.equal(r.status, 0, r.stderr);
  return r.stdout === '' ? 'none' : JSON.parse(r.stdout).hookSpecificOutput.permissionDecision;
};
