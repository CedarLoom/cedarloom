import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { githubIssues } from '../providers/issues/github.mts';
import { github, githubLinks } from '../providers/repository/github.mts';
import { AGENT_LINE } from '../watcher/thread.mjs';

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

test('github pullRequests, reviewThreads and issues: app/<slug> uses --app, users keep --author, and GraphQL Bot actors get [bot]', () => {
  const seen = [];
  let capturedJq = '';
  const repo = github((args) => {
    seen.push(args);
    if (args[0] === 'pr') return '[]';
    const query = args[args.indexOf('-f') + 1];
    capturedJq = args[args.indexOf('--jq') + 1];
    assert.match(query, /newest: comments\(last: 1\) \{ totalCount nodes \{ author \{ __typename login \} body \} \}/);
    return '';
  });
  repo.pullRequests('o/r', { state: 'open', author: '@me', limit: 1000 });
  repo.pullRequests('o/r', { state: 'open', author: 'app/cedar-app', limit: 1000 });
  assert.deepEqual(seen[0].slice(0, 8), ['pr', 'list', '-R', 'o/r', '--state', 'open', '--author', '@me']);
  assert.deepEqual(seen[1].slice(0, 8), ['pr', 'list', '-R', 'o/r', '--state', 'open', '--app', 'cedar-app']);
  repo.unresolvedThreads('o/r', 7);
  assert.match(capturedJq, /\$r\.nodes\[0\]\.author\.__typename == "Bot"/);
  assert.match(capturedJq, /\$r\.nodes\[0\]\.author\.login \/\/ null/);

  // Evaluate the captured jq filter with jq when available to verify bot, deleted, human and non-agent replies end to end.
  const thread = (id, newest) => ({
    id, isResolved: false, isOutdated: false, path: 'a.mts', line: 1, originalLine: 1,
    comments: { nodes: [{ databaseId: 10, author: { __typename: 'Bot', login: 'rabbit' }, url: 'u', body: 'nit' }] },
    newest: { totalCount: 2, nodes: [newest] },
  });
  const sample = {
    data: {
      repository: {
        pullRequest: {
          reviewThreads: {
            nodes: [
              thread('T1', { author: { __typename: 'Bot', login: 'cedar-app' }, body: `Fixed.\n${AGENT_LINE}` }),
              thread('T2', { author: null, body: `Fixed.\n${AGENT_LINE}` }),
              thread('T3', { author: { __typename: 'User', login: 'me' }, body: `Fixed.\n${AGENT_LINE}` }),
              thread('T4', { author: { __typename: 'Bot', login: 'cedar-app' }, body: 'Plain reply without marker' }),
            ],
          },
        },
      },
    },
  };
  const jqRun = spawnSync('jq', ['-c', capturedJq], { input: JSON.stringify(sample), encoding: 'utf8' });
  if (jqRun.error?.code !== 'ENOENT') {
    assert.equal(jqRun.status, 0, jqRun.stderr);
    const parsed = jqRun.stdout.trim().split('\n').map((line) => JSON.parse(line));
    assert.deepEqual(parsed.map((t) => [t.id, t.answeredBy]), [
      ['T1', 'cedar-app[bot]'],
      ['T2', null],
      ['T3', 'me'],
      ['T4', null],
    ]);
  }

  // GitHub issues GraphQL labelled() and inventory() distinguish Bot actors/authors from User logins of the same name.
  let labelledQuery = '';
  const issues = githubIssues((args) => {
    const q = args[args.indexOf('-f') + 1] ?? '';
    if (q.includes('LABELED_EVENT')) {
      labelledQuery = q;
      return JSON.stringify({
        data: {
          t0: {
            issueOrPullRequest: {
              labels: { nodes: [{ name: 'cl:uncapped' }] },
              timelineItems: {
                nodes: [
                  { createdAt: '2026-12-01T10:00:00Z', label: { name: 'cl:uncapped', updatedAt: '2026-12-01T10:00:00Z' }, actor: { __typename: 'Bot', login: 'alice' } },
                  { createdAt: '2026-12-01T10:01:00Z', label: { name: 'cl:uncapped', updatedAt: '2026-12-01T10:01:00Z' }, actor: { __typename: 'User', login: 'alice' } },
                ],
              },
            },
          },
        },
      });
    }
    return JSON.stringify({
      data: {
        repository: {
          viewerPermission: 'ADMIN',
          issues: {
            pageInfo: { hasNextPage: false, endCursor: null },
            nodes: [{
              number: 1, title: 'T', body: 'B', author: { __typename: 'Bot', login: 'alice' },
              comments: { totalCount: 1, nodes: [{ author: { __typename: 'Bot', login: 'alice' }, body: 'C' }] },
            }],
          },
        },
      },
    });
  });
  const [labeled] = issues.labelled([{ repo: 'o/r', number: 1 }]);
  assert.match(labelledQuery, /actor \{ __typename login \}/);
  assert.deepEqual(labeled.added.map((e) => e.actor), ['alice[bot]', 'alice']);
  const inv = issues.inventory('o/r', 'open');
  assert.equal(inv.issues[0].author.login, 'alice[bot]');
  assert.equal(inv.issues[0].comments.nodes[0].author.login, 'alice[bot]');
});
