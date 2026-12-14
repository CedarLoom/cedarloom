import { RepoName } from '@cedarloom/core';
import type { Exec } from './command-runner.ts';

const SCHEME = /^(?:https?|ssh|git|git\+ssh|git\+https):\/\/(?:[^@/?#\\\s]*@)?([a-z0-9._-]*)(?::\d*)?(\/.*)?$/i;
const SCP = /^(?:[^@/:\s]+@)?([^@/:\s]+):(.*)$/;

// The host and path of a URL with a scheme, or of the scp form [user@]host:path, which is no such URL or Windows path.
const located = (url: string): { host: string; path: string; scp: boolean } | null => {
  const scheme = SCHEME.exec(url);
  if (scheme !== null) return { host: scheme[1] ?? '', path: scheme[2] ?? '', scp: false };
  const scp = /^[a-z][a-z0-9+.-]*:\/\/|^[a-z]:[\\/]/i.test(url) ? null : SCP.exec(url);
  return scp === null ? null : { host: scp[1] ?? '', path: scp[2] ?? '', scp: true };
};

// github.com, ssh.github.com, or an ssh alias of github.com: an scp host without a dot, or github.com with a -suffix.
const onGitHub = ({ host, scp }: { host: string; scp: boolean }): boolean => {
  const name = host.toLowerCase().replace(/^www\./, '');
  return (
    name === 'github.com' || name === 'ssh.github.com' || (scp && !name.replace(/^github\.com-/, '-').includes('.'))
  );
};

/**
 * The owner/repo a remote URL names on github.com, as CedarLoom reads it: a URL with a scheme, or the scp form, whose path
 * is exactly owner/repo once the slashes around it and a .git suffix are dropped. Another host, a local path or a longer
 * path names none.
 */
export const repoOfUrl = (url: string): string | null => {
  const at = located(url);
  if (at === null || !onGitHub(at)) return null;
  const [owner, repo, ...rest] = at.path.replace(/^\/+|\/+$/g, '').split('/');
  if (repo === undefined || rest.length > 0) return null;
  const name = `${owner ?? ''}/${repo.replace(/\.git$/, '')}`;
  return RepoName.safeParse(name).success ? name : null;
};

/**
 * The GitHub repository of the origin of the project folder the commands run in, from `git remote get-url origin`; null
 * without git, an origin (git exits 2) or a repository git may read (128), and for an origin elsewhere.
 */
export const originRepo = async (exec: Exec): Promise<string | null> => {
  const args = ['remote', 'get-url', 'origin'];
  const done = await exec('git', args);
  if (done === null || done.exitCode === 2 || done.exitCode === 128) return null;
  if (done.exitCode !== 0)
    throw new Error(`git ${args.join(' ')} exited with ${String(done.exitCode)}: ${done.stderr}`);
  return repoOfUrl(done.stdout.trim());
};
