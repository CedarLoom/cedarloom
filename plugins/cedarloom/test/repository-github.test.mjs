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

test('github pull request rules: the most approving reviews, thread resolution and the checks of all pull request and check rules of a branch', () => {
  // GitHub's documented rule shapes (https://docs.github.com/en/rest/repos/rules#get-rules-for-a-branch), one per line as --jq '.[]' prints them.
  const rules = [
    { type: 'pull_request', parameters: { required_approving_review_count: 1, required_review_thread_resolution: false } },
    { type: 'pull_request', parameters: { required_approving_review_count: 2, required_review_thread_resolution: true } },
    { type: 'required_status_checks', parameters: { required_status_checks: [{ context: 'ci' }, { context: 'lint' }] } },
    { type: 'deletion' },
  ];
  const run = (args) => {
    assert.deepEqual(args, ['api', '--paginate', 'repos/o/r/rules/branches/release%2F1', '--jq', '.[]']);
    return rules.map((r) => JSON.stringify(r)).join('\n');
  };
  assert.deepEqual(github(run).pullRequestRules('o/r', 'release/1'), { approvals: 2, threadResolution: true, checks: ['ci', 'lint'] });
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
