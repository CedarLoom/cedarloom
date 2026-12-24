import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// git from a system folder, so the PATH search does not decide which program runs.
const GIT = ['/usr/bin/git', '/usr/local/bin/git', '/opt/homebrew/bin/git'].find((p) => existsSync(p)) ?? '';

// Makes dir a git repository on main with one commit (README.md) and returns a git runner in it.
export function initRepo(dir: string) {
  if (!GIT) throw new Error('git is not in /usr/bin, /usr/local/bin or /opt/homebrew/bin');
  const git = (...a: string[]) => execFileSync(GIT, ['-C', dir, ...a], { stdio: 'pipe' });
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 't@example.com');
  git('config', 'user.name', 't');
  git('config', 'commit.gpgsign', 'false');
  git('config', 'tag.gpgsign', 'false');
  writeFileSync(join(dir, 'README.md'), '# P\n');
  git('add', '-A');
  git('commit', '-qm', 'init');
  return git;
}

// A git runner in a folder, as initRepo returns one.
export const gitAt = (dir: string) => (...a: string[]) => execFileSync(GIT, ['-C', dir, ...a], { stdio: 'pipe' });

// root/clone, a clone of the bare root/origin.git whose main holds initRepo's commit, with origin/HEAD set as git clone sets it.
export function clonedRepo(root: string) {
  mkdirSync(join(root, 'seed'), { recursive: true });
  initRepo(join(root, 'seed'));
  execFileSync(GIT, ['clone', '-q', '--bare', join(root, 'seed'), join(root, 'origin.git')], { stdio: 'pipe' });
  const clone = join(root, 'clone');
  execFileSync(GIT, ['clone', '-q', join(root, 'origin.git'), clone], { stdio: 'pipe' });
  const git = gitAt(clone);
  git('config', 'user.email', 't@example.com');
  git('config', 'user.name', 't');
  git('config', 'commit.gpgsign', 'false');
  return clone;
}

// A job of the plain session provider under state (its XDG_STATE_HOME) whose worker no longer runs, in a new detached worktree of
// clone at origin/HEAD, beside the clone: its id, worktree and git folder.
export function plainJob(state: string, clone: string) {
  const id = randomUUID();
  const worktree = `${clone}.worktrees/slot-${id.slice(0, 8)}`;
  gitAt(clone)('worktree', 'add', '-q', '--detach', worktree, 'origin/HEAD');
  const dir = join(state, 'cedarloom', 'session', 'plain', id);
  mkdirSync(dir, { recursive: true });
  const gitDir = gitAt(worktree)('rev-parse', '--absolute-git-dir').toString().trim();
  writeFileSync(join(dir, 'job.json'), JSON.stringify({ job: id, pid: 2 ** 22 + 1, started: 'never', repo: clone, worktree, gitDir, branch: `feat/${id.slice(0, 8)}`, agent: 'claude' }));
  return { id, worktree, gitDir };
}
