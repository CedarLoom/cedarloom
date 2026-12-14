import { expect, it } from 'vitest';
import { originRepo, repoOfUrl } from './origin-repo.ts';

it('reads owner/repo from a github.com remote URL in each form, and none from another host or path', () => {
  const urls = {
    'https://github.com/acme/app.git': 'acme/app',
    'https://user@www.github.com:443/acme/app/': 'acme/app',
    'ssh://git@ssh.github.com:443/acme/app.git': 'acme/app',
    'git@github.com:acme/app.git': 'acme/app',
    'github-work:acme/app': 'acme/app',
    'git@github.com-work:acme/app.git': 'acme/app',
    'https://gitlab.com/acme/app.git': null,
    'git@gitlab.com:acme/app.git': null,
    'https://github.com/acme/app/tree/main': null,
    'C:\\repos\\app': null,
    '/srv/git/app.git': null,
    'file:///srv/git/acme/app.git': null,
    'https://github.com/-acme/app': null,
  };
  expect(Object.fromEntries(Object.keys(urls).map((url) => [url, repoOfUrl(url)]))).toEqual(urls);
});

const said =
  (exitCode: number, stdout = '') =>
  async () => ({ exitCode, stdout, stderr: exitCode === 0 ? '' : 'fatal: bad config line 3' });

it('reads the origin with git, none without git, an origin or a repository, and throws on another failure', async () => {
  expect(await originRepo(said(0, 'git@github.com:acme/app.git\n'))).toBe('acme/app');
  expect(await originRepo(async () => null)).toBeNull();
  expect(await originRepo(said(2))).toBeNull();
  expect(await originRepo(said(128))).toBeNull();
  await expect(originRepo(said(1))).rejects.toThrow(
    'git remote get-url origin exited with 1: fatal: bad config line 3',
  );
});
