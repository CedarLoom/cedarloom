import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// git from a system folder, so the PATH search does not decide which program runs.
const GIT = ['/usr/bin/git', '/usr/local/bin/git', '/opt/homebrew/bin/git'].find((p) => existsSync(p));

// A stand-in for ssh: git gives it options, the host and last the command, as git-upload-pack 'owner/project.git', and it serves the local repository the calling repository's fixture.origin names. GIT_PROTOCOL, which git sets for OpenSSH, reaches upload-pack: protocol v2 serves a single object a blobless clone asks for.
const SSH = `#!/bin/sh
for command; do :; done
dir=$(${GIT} config --get fixture.origin) || exit 1
case "$command" in git-receive-pack*) exec ${GIT} receive-pack "$dir" ;; *) exec ${GIT} upload-pack "$dir" ;; esac
`;

// Points origin of the repository in dir at git@github.com:<repo>.git, which the policy reader accepts, served from the local repository at origin: the stand-in ssh is set for this process and its children.
export function githubOrigin(dir, origin, repo = 'owner/project') {
  if (!process.env.GIT_SSH_COMMAND?.endsWith('/fake-ssh')) {
    const bin = mkdtempSync(join(tmpdir(), 'fake-ssh-'));
    writeFileSync(join(bin, 'fake-ssh'), SSH, { mode: 0o755 });
    Object.assign(process.env, { GIT_SSH_COMMAND: join(bin, 'fake-ssh'), GIT_SSH_VARIANT: 'ssh' });
  }
  execFileSync(GIT, ['-C', dir, 'config', 'fixture.origin', origin]);
  execFileSync(GIT, ['-C', dir, 'remote', 'set-url', 'origin', `git@github.com:${repo}.git`]);
}

// Makes dir a git repository on main with one commit (README.md) and returns a git runner in it.
export function initRepo(dir) {
  if (!GIT) throw new Error('git is not in /usr/bin, /usr/local/bin or /opt/homebrew/bin');
  const git = (...a) => execFileSync(GIT, ['-C', dir, ...a], { stdio: 'pipe' });
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 't@example.com');
  git('config', 'user.name', 't');
  writeFileSync(join(dir, 'README.md'), '# P\n');
  git('add', '-A');
  git('commit', '-qm', 'init');
  return git;
}
