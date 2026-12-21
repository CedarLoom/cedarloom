import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { githubIssues } from '../providers/tracker/github/issues.mts';
import { github, githubLinks } from '../providers/tracker/github/repository.mts';
import { AGENT_LINE } from '../core/thread.mts';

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
  const thread = (id, newest) => ({
    id, isResolved: false, isOutdated: false, path: 'a.mts', line: 1, originalLine: 1,
    comments: { nodes: [{ fullDatabaseId: '10', author: { __typename: 'Bot', login: 'rabbit' }, url: 'u', body: 'nit' }] },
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
  let jqRan = false;
  const repo = github((args) => {
    seen.push(args);
    if (args[0] === 'pr') return '[]';
    const query = args[args.indexOf('-f') + 1];
    const jq = args[args.indexOf('--jq') + 1];
    assert.match(query, /newest: comments\(last: 1\) \{ totalCount nodes \{ author \{ __typename login \} body \} \}/);
    const jqRun = spawnSync('jq', ['-c', jq], { input: JSON.stringify(sample), encoding: 'utf8', timeout: 10_000, killSignal: 'SIGKILL', windowsHide: true });
    if (jqRun.error?.code === 'ENOENT') {
      assert.match(jq, /\$r\.nodes\[0\]\.author\.__typename == "Bot"/);
      assert.match(jq, /\$r\.nodes\[0\]\.author\.login \/\/ null/);
      return '';
    }
    assert.equal(jqRun.status, 0, jqRun.stderr);
    jqRan = true;
    return jqRun.stdout;
  });
  repo.pullRequests('o/r', { state: 'open', author: '@me', limit: 1000 });
  repo.pullRequests('o/r', { state: 'open', author: 'app/cedar-app', limit: 1000 });
  assert.deepEqual(seen[0].slice(0, 8), ['pr', 'list', '-R', 'o/r', '--state', 'open', '--author', '@me']);
  assert.deepEqual(seen[1].slice(0, 8), ['pr', 'list', '-R', 'o/r', '--state', 'open', '--app', 'cedar-app']);
  const threads = repo.unresolvedThreads('o/r', 7);
  if (jqRan) {
    assert.deepEqual(threads.map((t) => [t.id, t.answeredBy]), [
      ['T1', 'cedar-app[bot]'],
      ['T2', null],
      ['T3', 'me'],
      ['T4', null],
    ]);
  }

  // GitHub issues GraphQL labelled() distinguishes Bot actors from User logins of the same name.
  let labelledQuery = '';
  const issues = githubIssues((args) => {
    labelledQuery = args[args.indexOf('-f') + 1] ?? '';
    return JSON.stringify({
      data: {
        t0: {
          issueOrPullRequest: {
            labels: { nodes: [{ name: 'cl:uncapped' }] },
            timelineItems: {
              nodes: [
                { createdAt: '2026-12-01T10:00:00Z', label: { name: 'cl:uncapped', updatedAt: '2026-12-01T10:00:00Z' }, actor: { __typename: 'Bot', login: 'alice' } },
                { createdAt: '2026-12-01T10:01:00Z', label: { name: 'cl:uncapped', updatedAt: '2026-12-01T10:01:00Z' }, actor: { __typename: 'User', login: 'alice' } },
                { createdAt: '2026-12-01T10:02:00Z', label: { name: 'cl:uncapped', updatedAt: '2026-12-01T10:02:00Z' }, actor: null },
              ],
            },
          },
        },
      },
    });
  });
  const [labeled] = issues.labelled([{ repo: 'o/r', number: 1 }]);
  assert.match(labelledQuery, /actor \{ __typename login \}/);
  assert.deepEqual(labeled.added.map((e) => e.actor), ['alice[bot]', 'alice', null]);
});

test('github issues: a listed issue and a read one give the logins they are assigned to', () => {
  const listed = githubIssues(() => JSON.stringify([{ number: 4, title: 't', state: 'OPEN', body: '', url: 'u', labels: [], assignees: [{ login: 'ada', id: 'x' }, { login: 'bo' }], createdAt: '', updatedAt: '', closedAt: '' }]));
  assert.deepEqual(listed.list('o/r', { state: 'open', limit: 1 })[0].assignees, ['ada', 'bo']);
  const read = githubIssues(() => JSON.stringify({ data: { repository: { issue: { state: 'OPEN', title: 't', body: '', createdAt: '', updatedAt: '', labels: { nodes: [] }, assignees: { nodes: [{ login: 'ada' }] }, closedByPullRequestsReferences: { nodes: [] } } } } }));
  assert.deepEqual(read.issue('o/r', 4).assignees, ['ada']);
});

test('github pull request rules: the most approving reviews, thread resolution and the checks of all pull request and check rules of a branch', () => {
  // GitHub's documented rule shapes (https://docs.github.com/en/rest/repos/rules#get-rules-for-a-branch), one per line as --jq '.[]' prints them.
  const rules = [
    { type: 'pull_request', parameters: { required_approving_review_count: 1, required_review_thread_resolution: false } },
    { type: 'pull_request', parameters: { required_approving_review_count: 2, required_review_thread_resolution: true } },
    { type: 'required_status_checks', parameters: { required_status_checks: [{ context: 'ci' }, { context: 'lint' }] } },
    { type: 'deletion' },
  ];
  const run = (args) => {
    if (args[1] === 'repos/o/r/branches/release%2F1') return '{}';
    assert.deepEqual(args, ['api', '--paginate', 'repos/o/r/rules/branches/release%2F1', '--jq', '.[]']);
    return rules.map((r) => JSON.stringify(r)).join('\n');
  };
  assert.deepEqual(github(run).pullRequestRules('o/r', 'release/1'), { approvals: 2, threadResolution: true, checks: ['ci', 'lint'], bound: [] });
});

test('github pullRequestRules classic protection: the checks classic branch protection requires join the ruleset ones, each name once, unless its enforcement is off', () => {
  const rules = `${JSON.stringify({ type: 'required_status_checks', parameters: { required_status_checks: [{ context: 'ci' }, { context: 'lint' }] } })}\n`;
  // GitHub's branch read (https://docs.github.com/en/rest/branches/branches#get-a-branch), its protection.required_status_checks as --jq prints it.
  const read = (classic) => github((args) => {
    if (args[1] === 'repos/o/r/branches/main') {
      assert.deepEqual(args, ['api', 'repos/o/r/branches/main', '--jq', '.protection.required_status_checks // {}']);
      return JSON.stringify(classic);
    }
    return rules;
  }).pullRequestRules('o/r', 'main').checks;
  assert.deepEqual(read({ enforcement_level: 'non_admins', contexts: ['lint', 'build (ubuntu-latest)'], checks: [] }), ['ci', 'lint', 'build (ubuntu-latest)']);
  assert.deepEqual(read({ enforcement_level: 'off', contexts: ['build (ubuntu-latest)'] }), ['ci', 'lint']);
  assert.deepEqual(read({}), ['ci', 'lint']);
});

test('github permission: URL-encodes valid logins, maps missing-user 404 to none, rethrows other errors, and rejects unsafe logins without calling gh', () => {
  const seen = [];
  const encoded = github((args) => {
    seen.push(args[1]);
    return JSON.stringify({ permission: 'write' });
  });
  assert.equal(encoded.permission('o/r', 'alice@example.com'), 'write');
  assert.equal(encoded.permission('o/r', 'alice+dev@example.com'), 'write');
  assert.equal(encoded.permission('o/r', 'marcel.amirault'), 'write');
  assert.deepEqual(seen, [
    'repos/o/r/collaborators/alice%40example.com/permission',
    'repos/o/r/collaborators/alice%2Bdev%40example.com/permission',
    'repos/o/r/collaborators/marcel.amirault/permission',
  ]);

  const failing = (stderr) => github(() => { throw Object.assign(new Error('gh failed'), { stderr }); });
  assert.equal(failing('gh: alice@example.com is not a user (HTTP 404)').permission('o/r', 'alice@example.com'), 'none');
  assert.throws(() => failing('gh: Not Found (HTTP 404)').permission('o/r', 'alice'), /gh failed/);
  assert.throws(() => failing('gh: Server Error (HTTP 500)').permission('o/r', 'alice'), /gh failed/);

  const refusing = github((args) => { throw new Error(`unexpected gh call: ${args.join(' ')}`); });
  for (const bad of ['', '.', '..', '../admin', 'alice?x=1', 'alice#y', 'alice%2f', 'alice\n', '-flag']) {
    assert.equal(refusing.permission('o/r', bad), 'none', JSON.stringify(bad));
  }
});
