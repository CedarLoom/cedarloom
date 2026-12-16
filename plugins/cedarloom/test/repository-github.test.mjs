import assert from 'node:assert/strict';
import { test } from 'node:test';
import { github, githubLinks } from '../providers/repository/github.mts';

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
    ['https://user@www.github.com/owner/repo/pull/1', undefined],
  ]) assert.deepEqual(onHost(host, () => githubLinks.parseWebUrl(url)), found, url);
});

test('github rulesets: a ruleset deleted between the list and its read is left out, and any other failed read throws', () => {
  const RULESET = { target: 'tag', active: true, bypassed: false, include: ['~ALL'], exclude: [], rules: ['deletion'] };
  const failing = (stderr) => (args) => {
    if (args.join(' ').startsWith('api --paginate repos/o/r/rulesets')) return '1\n2\n';
    if (args[1] === 'repos/o/r/rulesets/1') return JSON.stringify(RULESET);
    throw Object.assign(new Error('gh failed'), { stderr });
  };
  assert.deepEqual(github(failing('gh: Not Found (HTTP 404)')).rulesets('o/r'), [RULESET]);
  assert.throws(() => github(failing('gh: Server Error (HTTP 500)')).rulesets('o/r'), /gh failed/);
});

test('github pullRequests and reviewThreads: app/<slug> uses --app, users keep --author, and bot answeredBy gets [bot]', () => {
  const seen = [];
  const repo = github((args) => {
    seen.push(args);
    if (args[0] === 'pr') return '[]';
    // Verify the GraphQL query fetches __typename on newest comment author and jq formats Bot as <slug>[bot] safely.
    const query = args[args.indexOf('-f') + 1];
    const jq = args[args.indexOf('--jq') + 1];
    assert.match(query, /newest: comments\(last: 1\) \{ totalCount nodes \{ author \{ __typename login \} body \} \}/);
    assert.match(jq, /\$r\.nodes\[0\]\.author\.__typename == "Bot"/);
    assert.match(jq, /\$r\.nodes\[0\]\.author\.login \/\/ null/);
    return JSON.stringify({ id: 'T1', comment: '10', path: 'a.mts', line: 1, outdated: false, author: 'rabbit[bot]', bot: true, url: 'u', body: 'b', answeredBy: 'cedar-app[bot]' });
  });
  repo.pullRequests('o/r', { state: 'open', author: '@me', limit: 1000 });
  repo.pullRequests('o/r', { state: 'open', author: 'app/cedar-app', limit: 1000 });
  assert.deepEqual(seen[0].slice(0, 8), ['pr', 'list', '-R', 'o/r', '--state', 'open', '--author', '@me']);
  assert.deepEqual(seen[1].slice(0, 8), ['pr', 'list', '-R', 'o/r', '--state', 'open', '--app', 'cedar-app']);
  assert.equal(repo.unresolvedThreads('o/r', 7)[0].answeredBy, 'cedar-app[bot]');
});
