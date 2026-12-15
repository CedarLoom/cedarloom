import assert from 'node:assert/strict';
import { test } from 'node:test';
import { githubLinks } from '../providers/repository/github.mts';

// Runs fn with GH_HOST set to host, or unset without one.
const onHost = (host, fn) => {
  const before = process.env.GH_HOST;
  if (host === undefined) delete process.env.GH_HOST;
  else process.env.GH_HOST = host;
  try { return fn(); } finally {
    if (before === undefined) delete process.env.GH_HOST;
    else process.env.GH_HOST = before;
  }
};

test('github links: the owner/repo of a remote URL on gh\'s host as gh reads it', () => {
  for (const [url, repo, host] of [
    ['https://github.com/owner/repo.git', 'owner/repo'],
    ['https://user:token@www.github.com:443/owner/repo/', 'owner/repo'],
    ['ssh://git@github.com/owner/repo', 'owner/repo'],
    ['git+https://github.com/owner/repo', 'owner/repo'],
    ['git@github.com:owner/repo.git', 'owner/repo'],
    ['github.com-work:owner/re.po', 'owner/re.po'],
    ['git@github.com:/owner/repo', 'owner/repo'],
    ['https://ghe.example.com/owner/repo', 'owner/repo', 'ghe.example.com'],
    ['https://www.ghe.example.com/owner/repo.git', 'owner/repo', 'www.ghe.example.com'],
    ['https://github.com/owner/repo', 'owner/repo', 'www.github.com'],
    ['https://ghe.example.com/owner/repo', undefined],
    ['git@gitlab.com:owner/repo.git', undefined],
    ['https://evil.example#@github.com/owner/repo', undefined],
    ['https://github.com/group/sub/repo.git', undefined],
    ['/srv/git/owner/repo.git', undefined],
    ['file:///srv/owner/repo', undefined],
    ['C:\\git\\owner\\repo', undefined],
    ['https://github.com/owner', undefined],
  ]) assert.equal(onHost(host, () => githubLinks.parseRepository(url)), repo, url);
});

test('github links: an issue, pull request or run link names its repository and number only on gh\'s host', () => {
  for (const [url, found, host] of [
    ['https://github.com/owner/repo/issues/12', { repo: 'owner/repo', kind: 'issue', number: 12 }],
    ['https://github.com/owner/repo/pull/7', { repo: 'owner/repo', kind: 'pullRequest', number: 7 }],
    ['https://ghe.example.com/owner/repo/pull/7', { repo: 'owner/repo', kind: 'pullRequest', number: 7 }, 'ghe.example.com'],
    ['https://ghe.example.com/owner/repo/pull/7', undefined],
    ['https://github.com/owner/repo/issues/12', { repo: 'owner/repo', kind: 'issue', number: 12 }, 'www.github.com'],
    ['https://github.com/owner/repo/actions/runs/8/job/81', { repo: 'owner/repo', kind: 'run', number: 8 }],
    ['https://github.com/owner/repo/pull/7/files', undefined],
    ['https://github.com/owner/repo/pull/0', undefined],
    ['https://github.com/group/sub/repo/issues/3', undefined],
    ['http://github.com/owner/repo/issues/3', undefined],
    ['https://evil.example\\.github.com/owner/repo/pull/1', undefined],
    ['https://evil.example@github.com/owner/repo/pull/1', undefined],
  ]) assert.deepEqual(onHost(host, () => githubLinks.parseWebUrl(url)), found, url);
});
