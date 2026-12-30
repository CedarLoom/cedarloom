import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { Page, RepositoryProvider } from '@cedarloom/contracts/tracker';
import { trusts, writers } from '@cedarloom/shared/precheck';
import { coversTag } from '../src/repository-rules.mts';
import { forgejoLinks, forgejoRepository, giteaLinks, giteaRepository } from '../src/repository.mts';
// A branch without rules, as branchRules reads it.
const NO_RULES = { signedCommits: false, linearHistory: false, mergeMethods: null, requiredChecks: [], upToDate: false, approvals: 0, codeOwners: false, lastPushApproval: false, staleApprovals: false, resolvedThreads: false, requiredReviewers: [], commitPattern: [], branchPattern: [], pathLimits: { paths: [], extensions: [], maxPathLength: null, maxFileSize: null }, queue: null, noDeletion: false, noForcePush: false, bypassed: [], bypassable: [], other: [], unread: [], bound: [] };

const FIXTURES = fileURLToPath(new URL('./fixtures/gitea', import.meta.url));
const load = (name: string) => {
  const f = JSON.parse(readFileSync(join(FIXTURES, `${name}.json`), 'utf8'));
  return { status: f.status, headers: f.headers ?? {}, body: typeof f.body === 'string' ? f.body : JSON.stringify(f.body) };
};

const SHA = 'bbbb2222bbbb2222bbbb2222bbbb2222bbbb2222';
const BASE_SHA = 'aaaa1111aaaa1111aaaa1111aaaa1111aaaa1111';

type Reply = { status: number; headers: Record<string, string>; body: string };
type Route = string | Reply | ((path: string) => Reply);
const sentBy = (method: string, path: string, input?: string) => {
  const parsed = input ? JSON.parse(input) : {};
  return { method, path, headers: parsed.headers ?? {}, body: parsed.body ? JSON.parse(parsed.body) : undefined, bytes: Buffer.from(parsed.base64 ?? '', 'base64').toString('latin1') };
};
const DIFF = 'diff --git a/src/app.ts b/src/app.ts\nindex 1111111..2222222 100644\n--- a/src/app.ts\n+++ b/src/app.ts\n@@ -1 +1,2 @@\n-one\n+two\n+three\n';
const CHANGED = { path: 'src/app.ts', previousPath: null, status: 'modified', additions: 2, patch: '@@ -1 +1,2 @@\n-one\n+two\n+three' };
const diffReply = (body: string): Reply => ({ status: 200, headers: {}, body });
// Routes each HTTP request (method + path below /api/v1) to a fixture or custom handler.
const makeProvider = (overrides: Record<string, Route> = {}, flavor = 'gitea') => {
  const calls: ReturnType<typeof sentBy>[] = [];
  const base = flavor === 'forgejo' ? 'https://forgejo.example.com/api/v1' : 'https://gitea.example.com/api/v1';
  const routes: Record<string, Route> = {
    'GET /user': 'repo-user',
    'GET /repos/acme/app': 'repo-repo',
    'GET /repos/acme/app/collaborators/owner1/permission': { status: 200, headers: {}, body: JSON.stringify({ permission: 'owner', user: { id: 1, login: 'owner1' } }) },
    'GET /repos/acme/app/collaborators/alice/permission': 'repo-permission',
    'GET /repos/acme/app/collaborators': 'repo-collaborators',
    'GET /orgs/acme/teams': 'repo-teams',
    'GET /teams/7': 'repo-team',
    'GET /teams/7/members': 'repo-team-members',
    'GET /orgs/acme': 'repo-org',
    'GET /orgs/acme/repos': 'repo-org-repos',
    'GET /repos/acme/app/branch_protections': 'repo-branch-protections',
    'GET /repos/acme/app/tag_protections': 'repo-tag-protections',
    'GET /repos/acme/app/releases/latest': { status: 200, headers: {}, body: JSON.stringify({ id: 3, tag_name: 'v1.2.0', name: 'v1.2.0', draft: false, prerelease: false }) },
    'GET /repos/acme/app/branches/main': 'repo-branch',
    [`GET /repos/acme/app/git/commits/${SHA}`]: 'repo-commit',
    'GET /repos/acme/app/commits': 'repo-commits',
    [`GET /repos/acme/app/compare/${BASE_SHA}...${SHA}`]: (path) => (path.endsWith('?output=diff') ? diffReply(DIFF) : load('repo-compare')),
    [`GET /repos/acme/app/compare/${SHA}...${BASE_SHA}`]: 'repo-compare-empty',
    'GET /repos/acme/app/git/trees/main': 'repo-tree',
    [`GET /repos/acme/app/git/trees/${SHA}`]: 'repo-tree',
    'GET /repos/acme/app/git/blobs/2222': 'repo-blob',
    'GET /repos/acme/app/contents/docs': 'repo-contents-dir',
    'GET /repos/acme/app/contents/cedarloom.json': 'repo-contents-file',
    'GET /repos/acme/app/raw/README.md': 'repo-raw',
    'GET /repos/acme/app/pulls': 'repo-pulls',
    'GET /repos/acme/app/pulls/12': 'repo-pr',
    'GET /repos/acme/app/pulls/12/commits': 'repo-commits',
    'GET /repos/acme/app/pulls/12/files': 'repo-pr-files',
    'GET /repos/acme/app/issues/12/timeline': 'timeline',
    'GET /repos/acme/app/issues/12/comments': 'comments',
    'POST /repos/acme/app/pulls': 'repo-pr',
    'PATCH /repos/acme/app/pulls/12': 'repo-pr',
    'POST /repos/acme/app/pulls/12/merge': 'no-content',
    'DELETE /repos/acme/app/pulls/12/merge': 'no-content',
    [`GET /repos/acme/app/commits/${SHA}/statuses`]: 'repo-statuses',
    [`GET /repos/acme/app/commits/${BASE_SHA}/status`]: 'repo-combined-status',
    [`GET /repos/acme/app/commits/${SHA}/status`]: 'repo-combined-status',
    'GET /repos/acme/app/pulls/12/reviews': 'repo-reviews',
    'GET /repos/acme/app/pulls/12/reviews/101/comments': 'repo-review-comments',
    'POST /repos/acme/app/pulls/12/requested_reviewers': 'no-content',
    'POST /repos/acme/app/pulls/12/comments/201/replies': 'repo-review-reply',
    'POST /repos/acme/app/pulls/comments/201/resolve': 'no-content',
    'GET /repos/acme/app/actions/runs': 'repo-action-runs',
    'GET /repos/acme/app/actions/runs/50': 'repo-action-run',
    'GET /repos/acme/app/actions/workflows': 'repo-action-workflows',
    'GET /repos/acme/app/actions/runs/50/jobs': 'repo-action-jobs',
    'GET /repos/acme/app/actions/jobs/70/logs': 'repo-job-log',
    'POST /repos/acme/app/actions/runs/50/rerun-failed-jobs': 'no-content',
    'POST /repos/acme/app/actions/runs/50/rerun': 'no-content',
    'GET /repos/acme/app/labels': { status: 200, headers: {}, body: JSON.stringify([{ id: 5, name: 'cl:needs-human' }]) },
    'GET /repos/acme/app/issues/12/labels': { status: 200, headers: {}, body: JSON.stringify([{ id: 5, name: 'cl:needs-human' }]) },
    'POST /repos/acme/app/issues/12/labels': { status: 200, headers: {}, body: JSON.stringify([{ id: 5, name: 'cl:needs-human' }]) },
    'DELETE /repos/acme/app/issues/12/labels/5': 'no-content',
    'POST /repos/acme/app/issues/12/comments': { status: 201, headers: {}, body: JSON.stringify({ id: 204, html_url: 'https://gitea.example.com/acme/app/pulls/12#issuecomment-204' }) },
  };
  const run = ([method = '', url = '']: string[], input?: string) => {
    assert.ok(url.startsWith(base), `unexpected host url: ${url}`);
    const pathAndQuery = url.slice(base.length);
    const [pathname] = pathAndQuery.split('?');
    const key = `${method} ${pathname}`;
    calls.push(sentBy(method, pathAndQuery, input));
    const handler = Object.hasOwn(overrides, key) ? overrides[key] : routes[key];
    assert.ok(handler !== undefined, `no fixture for ${key}`);
    const out = typeof handler === 'function' ? handler(pathAndQuery) : typeof handler === 'string' ? load(handler) : handler;
    return JSON.stringify(out);
  };
  return { calls, on: flavor === 'forgejo' ? forgejoRepository(run) : giteaRepository(run) };
};

const envBefore = {
  GITEA_HOST: process.env['GITEA_HOST'],
  GITEA_TOKEN: process.env['GITEA_TOKEN'],
  FORGEJO_HOST: process.env['FORGEJO_HOST'],
  FORGEJO_TOKEN: process.env['FORGEJO_TOKEN'],
};
beforeEach(() => {
  process.env['GITEA_HOST'] = 'https://gitea.example.com';
  process.env['GITEA_TOKEN'] = 'gt-secret';
  process.env['FORGEJO_HOST'] = 'https://forgejo.example.com';
  process.env['FORGEJO_TOKEN'] = 'fj-secret';
});
afterEach(() => {
  for (const [k, v] of Object.entries(envBefore)) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
});

test('gitea and forgejo links: parse remotes, subpaths, ports, web URLs, and reject malformed hosts', () => {
  const remotes: [string, string, string | undefined][] = [
    ['gitea.com', 'git@gitea.com:acme/app.git', 'acme/app'],
    ['https://git.example.com/gitea/', 'https://git.example.com/gitea/acme/app.git', 'acme/app'],
    ['https://git.example.com/gitea/', 'https://git.example.com/other/app.git', undefined],
    ['https://git.example.com/gitea/', 'git@git.example.com:gitea/my-app.git', 'gitea/my-app'],
    ['https://git.example.com/gitea/', 'git@git.example.com:gitea/sub/app.git', undefined],
    ['https://git.example.com:8443', 'https://git.example.com:8443/acme/app.git', 'acme/app'],
    ['https://git.example.com:8443', 'https://git.example.com:9999/acme/app.git', undefined],
    ['gitea.com', 'https://github.com/acme/app.git', undefined],
    ['bad host', 'https://gitea.com/acme/app.git', undefined],
  ];
  for (const [host, url, repo] of remotes) {
    process.env['GITEA_HOST'] = host;
    assert.equal(giteaLinks.parseRepository(url), repo, `${host} ${url}`);
  }
  const urls: [string, string, object | undefined][] = [
    ['codeberg.org', 'https://codeberg.org/acme/app/issues/5', { repo: 'acme/app', kind: 'issue', number: 5 }],
    ['Codeberg.ORG', 'https://codeberg.org/acme/app/pulls/12', { repo: 'acme/app', kind: 'pullRequest', number: 12 }],
    ['https://git.example.com/fj', 'https://git.example.com/fj/acme/app/actions/runs/50/jobs/70', undefined],
    ['codeberg.org', 'https://codeberg.org/acme/app/pulls/12/files', undefined],
    ['codeberg.org', 'https://codeberg.org/acme/app/pull/12', undefined],
    ['bad host', 'https://codeberg.org/acme/app/pulls/12', undefined],
  ];
  for (const [host, url, found] of urls) {
    process.env['FORGEJO_HOST'] = host;
    assert.deepEqual(forgejoLinks.parseWebUrl(url), found, `${host} ${url}`);
  }
  process.env['GITEA_HOST'] = 'https://git.example.com/gitea';
  assert.equal(giteaLinks.cloneUrl('acme/app'), 'https://git.example.com/gitea/acme/app.git');
  assert.equal(giteaLinks.closingLine('acme/app', 7), 'Closes acme/app#7');
  const pages: [Page, string][] = [
    [{ kind: 'issue', number: 3 }, 'https://git.example.com/gitea/acme/app/issues/3'],
    [{ kind: 'pullRequest', number: 4 }, 'https://git.example.com/gitea/acme/app/pulls/4'],
    [{ kind: 'run', number: 5 }, 'https://git.example.com/gitea/acme/app/actions/runs/5'],
    [{ kind: 'commit', sha: SHA }, `https://git.example.com/gitea/acme/app/commit/${SHA}`],
    [{ kind: 'checks', sha: SHA }, `https://git.example.com/gitea/acme/app/commit/${SHA}`],
    [{ kind: 'alert', alert: 'code-scanning', number: 6 }, 'https://git.example.com/gitea/acme/app/security/advisories/6'],
  ];
  for (const [page, expected] of pages) assert.equal(giteaLinks.webUrl('acme/app', page), expected, page.kind);
});

// An operation, its arguments and what it gives.
type Operation = { [K in keyof RepositoryProvider]: [K, Parameters<RepositoryProvider[K]>, unknown] }[keyof RepositoryProvider];

test('gitea: every RepositoryProvider operation keeps the contract against documented REST v1 responses', () => {
  const { on, calls } = makeProvider();
  const exercised = new Set<string>();
  const callOp = <K extends keyof RepositoryProvider>(op: K, ...args: Parameters<RepositoryProvider[K]>) => { exercised.add(op); return (on[op] as (...args: unknown[]) => unknown)(...args) as ReturnType<RepositoryProvider[K]>; };

  const operations: Operation[] = [
    ['webUrl', ['acme/app', { kind: 'pullRequest', number: 12 }], 'https://gitea.example.com/acme/app/pulls/12'],
    ['cloneUrl', ['acme/app'], 'https://gitea.example.com/acme/app.git'],
    ['origin', [], 'https://gitea.example.com'],
    ['closingLine', ['acme/app', 12], 'Closes acme/app#12'],
    ['parseRepository', ['https://gitea.example.com/acme/app.git'], 'acme/app'],
    ['parseWebUrl', ['https://gitea.example.com/acme/app/pulls/12'], { repo: 'acme/app', kind: 'pullRequest', number: 12 }],
    ['login', [], 'gitea-bot'],
    ['account', [], { host: 'gitea.example.com', id: '1', login: 'gitea-bot' }],
    ['viewerPermission', ['acme/app'], 'ADMIN'],
    ['permission', ['acme/app', 'alice'], 'write'],
    ['admins', ['acme/app'], ['owner1']],
    ['teamMembers', ['acme', 'core'], ['alice', 'bob']],
    ['teamSlug', [10, 7], 'core'],
    ['ownerAccount', ['acme/app'], { type: 'Organization', id: 10 }],
    ['rateLimits', [], { core: { limit: 0, remaining: 0, reset: 0 }, graphql: { limit: 0, remaining: 0, reset: 0 } }],
    ['repository', ['acme/app'], { admin: true, defaultBranch: 'main' }],
    ['visibility', ['acme/app'], 'private'],
    ['repositorySettings', ['acme/app'], {}],
    ['rulesets', ['acme/app'], [
      { target: 'branch', active: true, bypassed: false, include: ['refs/heads/main'], exclude: [], rules: ['pull_request', 'required_status_checks', 'required_signatures', 'non_fast_forward', 'deletion'] },
      { target: 'branch', active: true, bypassed: false, include: ['refs/heads/release/*'], exclude: [], rules: ['non_fast_forward', 'deletion'] },
      { target: 'tag', active: true, bypassed: false, include: ['refs/tags//^v[0-9]/', 'refs/tags/v1.2.0'], exclude: [], rules: ['update', 'deletion'] },
      { target: 'tag', active: true, bypassed: false, include: ['refs/tags/nightly-*'], exclude: [], rules: ['update', 'deletion', 'creation'] },
    ]],
    ['branchRules', ['acme/app', 'release/v1'], { ...NO_RULES, noDeletion: true, noForcePush: true }],
    ['branchRules', ['acme/app', 'main'], { ...NO_RULES, signedCommits: true, approvals: 1, requiredChecks: ['ci'], upToDate: true, noDeletion: true, noForcePush: true, bypassed: ['the merge rules of main, as an administrator'], bypassable: ['requiredChecks', 'upToDate', 'approvals'] }],
    ['latestRelease', ['acme/app'], 'v1.2.0'],
    ['previewUrl', ['acme/app', BASE_SHA], null],
    ['branchTip', ['acme/app', 'main'], BASE_SHA],
    ['branchHead', ['acme/app', 'main'], BASE_SHA],
    ['commit', ['acme/app', SHA], { message: 'feat: add cache', date: '2026-12-15T10:00:00Z' }],
    ['commitDate', ['acme/app', SHA], '2026-12-15T10:00:00Z'],
    ['commitParents', ['acme/app', SHA], [BASE_SHA]],
    ['compareStatus', ['acme/app', BASE_SHA, SHA, true], 'ahead'],
    ['comparedFiles', ['acme/app', BASE_SHA, SHA], [CHANGED]],
    ['treeFiles', ['acme/app', 'main'], ['README.md', 'docs/link']],
    ['treeLinks', ['acme/app', SHA], { truncated: false, links: [['docs/link', '2222']] }],
    ['treeBlobs', ['acme/app', SHA, 'readme.md'], { truncated: false, blobs: [['README.md', '1111']] }],
    ['blobText', ['acme/app', '2222'], '../target'],
    ['folderFiles', ['acme/app', 'docs'], ['a.md']],
    ['rawFile', ['acme/app', 'README.md'], 'raw file text\n'],
    ['pullRequests', ['acme/app', { state: 'open' }], [{ number: 12, title: 'Add feature', url: 'https://gitea.example.com/acme/app/pulls/12', headRefName: 'feat/cache', headRefOid: SHA, isCrossRepository: false, labels: [{ name: 'ready' }], createdAt: '2026-12-15T09:00:00Z', closedAt: null }]],
    ['pullRequest', ['acme/app', 12], { number: 12, title: 'Add feature', url: 'https://gitea.example.com/acme/app/pulls/12', state: 'OPEN', author: { login: 'alice' }, body: 'Closes #5\nCloses acme/other#9', headRefName: 'feat/cache', headRefOid: SHA, baseRefName: 'main', isDraft: false, isCrossRepository: false, labels: [{ name: 'ready' }], mergeStateStatus: 'CLEAN', reviewDecision: 'APPROVED', autoMerge: false, createdAt: '2026-12-15T09:00:00Z', closedAt: null, mergedAt: null, mergeCommit: null }],
    ['pullRequestCommits', ['acme/app', 12], [BASE_SHA, SHA]],
    ['closingIssues', ['acme/app', 12], [{ repo: 'acme/app', number: 5 }, { repo: 'acme/other', number: 9 }]],
    ['pullRequestState', ['acme/app', 12], { state: 'open', merged: false }],
    ['testMerge', ['acme/app', 12], { head: SHA, merge: null }],
    ['pullRequestFiles', ['acme/app', 12], ['src/app.ts', 'src/new.ts', 'src/old.ts']],
    ['commitVerifications', ['acme/app', 12], ['false', 'true']],
    ['requestedReviewers', ['acme/app', 12], { users: ['bob'], teams: ['core'] }],
    ['reviewersAt', ['acme/app', 12, SHA], ['bob']],
    ['reviews', ['acme/app', 12, false], [{ author: 'bob', association: 'COLLABORATOR', body: 'Looks good', at: '2026-12-15T10:05:00Z', url: 'https://gitea.example.com/acme/app/pulls/12#issuecomment-101', editors: [], state: 'APPROVED' }]],
    ['reviewComments', ['acme/app', 12, false], [
      { author: 'bob', association: 'COLLABORATOR', body: 'Check nil', at: '2026-12-15T10:05:00Z', url: 'https://gitea.example.com/acme/app/pulls/12#issuecomment-201', editors: [], thread: '201', bot: false, path: 'src/app.ts', line: 10, commit: 'bbbb2222bbbb2222bbbb2222bbbb2222bbbb2222' },
      { author: 'alice', association: 'COLLABORATOR', body: 'Fixed', at: '2026-12-15T10:06:00Z', url: 'https://gitea.example.com/acme/app/pulls/12#issuecomment-202', editors: [{ author: null, association: 'NONE' }], thread: '202', bot: false, path: 'src/old.ts', line: 4, commit: 'bbbb2222bbbb2222bbbb2222bbbb2222bbbb2222' },
    ]],
    ['pullRequestComments', ['acme/app', 12, false], [{ author: 'developer_joe', association: 'COLLABORATOR', body: 'Reproduced on main.', at: '2026-06-05T12:00:00Z', url: 'https://code.example.org/octocat/Hello-World/issues/42#issuecomment-900', editors: [] }]],
    ['pullRequestLabelEvents', ['acme/app', 12, false], [{ event: 'labeled', label: 'cl:ready', at: '2026-06-05T09:00:00Z', by: 'octocat' }, { event: 'unlabeled', label: 'kind/bug', at: '2026-06-05T10:00:00Z', by: 'octocat' }]],
    ['unresolvedThreads', ['acme/app', 12], [{ id: 'gitea:acme/app#201', comment: '201', bot: false, author: 'bob', path: 'src/app.ts', line: 10, outdated: false, url: 'https://gitea.example.com/acme/app/pulls/12#issuecomment-201', body: 'Check nil', answeredBy: null }]],
    ['runHeadRepository', ['acme/app', 50], 'acme/app'],
    ['activeWorkflows', ['acme/app'], [1362221488]],
    ['runJobs', ['acme/app', 50], [{ id: 70, name: 'test', conclusion: 'failure', startedAt: '2026-12-15T10:01:10Z', completedAt: '2026-12-15T10:02:10Z', steps: [{ name: 'unit', conclusion: 'failure', startedAt: '2026-12-15T10:01:20Z', completedAt: '2026-12-15T10:02:00Z' }] }]],
    ['stoppedJobs', ['acme/app', 50], []],
    ['jobLog', ['acme/app', 70], 'step failed: exit 1\n'],
    ['alerts', ['acme/app', 'code-scanning'], []],
    ['alertTool', ['acme/app'], 'none'],
    ['alertUpdates', ['acme/app'], {}],
    ['ownerRepositories', ['acme'], [{ nameWithOwner: 'acme/app', isArchived: false, isFork: false, viewerPermission: 'ADMIN' }]],
    ['defaultBranch', ['acme/app', ['cedarloom.json']], { name: 'main', head: { oid: SHA, state: 'SUCCESS', history: [{ oid: SHA, bot: false }, { oid: BASE_SHA, bot: true }] }, files: ['{"merge":true}'] }],
    ['defaultBranchHead', ['acme/app'], BASE_SHA],
    ['headFiles', ['acme/app', [12]], [{ number: 12, head: SHA, files: ['src/app.ts', 'src/new.ts'] }]],
  ];
  for (const [op, args, expected] of operations) assert.deepEqual(callOp(op, ...args), expected, op);

  assert.equal(callOp('openPullRequestList', 'acme/app', 5)[0]!.changedFiles, 2);
  assert.equal(callOp('createPullRequest', 'acme/app', 'feat/cache', 'main', 'Add feature', 'Body'), 'https://gitea.example.com/acme/app/pulls/12');
  callOp('editPullRequestBody', 'acme/app', 12, 'Updated');
  callOp('mergePullRequest', 'acme/app', 12, SHA);
  assert.deepEqual(callOp('mergeQueue', 'acme/app', 12), { required: false, queued: false, removed: null });
  assert.throws(() => callOp('enqueuePullRequest', 'acme/app', 12, SHA), /unsupported/);
  assert.throws(() => callOp('dequeuePullRequest', 'acme/app', 12), /unsupported/);
  callOp('uploadPullRequestImages', 'acme/app', 12, fileURLToPath(import.meta.url), []);
  for (const op of ['stackPullRequest', 'mergeStack'] as const) assert.throws(() => callOp(op, 'acme/app', 12, 13), /no stacked pull requests/, op);
  assert.equal(callOp('stackBelow', 'acme/app', 12), null);
  assert.throws(() => callOp('approvePullRequest', 'acme/app', 12, SHA, ''), /approves no pull request/);
  assert.throws(() => callOp('dismissApprovals', 'acme/app', 12, 'me', null), /approves no pull request/);
  for (const op of ['pageReads', 'projectFacts'] as const) assert.throws(() => callOp(op, []), /reads no p/, op);
  callOp('disableAutoMerge', 'acme/app', 12);
  assert.equal(callOp('pullRequestChecks', '12', 'acme/app').length, 2);
  callOp('requestReviewers', 'acme/app', 12, { users: ['bob'], teams: ['core'] });
  assert.equal(callOp('replyInThread', 'acme/app', 12, 201, 'Handled'), 'https://gitea.example.com/acme/app/pulls/12#issuecomment-203');
  callOp('resolveThread', 'gitea:acme/app#201');
  assert.deepEqual(callOp('headRuns', 'acme/app', SHA).map((r) => [r.id, r.name, r.path, r.workflowId]), [[50, 'ci.yml', 'ci.yml', 1362221488]]);
  assert.equal(callOp('branchRuns', 'acme/app', 'main')[0]!.id, 50);
  assert.equal(callOp('completedRuns', 'acme/app', 'main')[0]!.id, 50);
  callOp('rerunFailed', 'acme/app', 50);
  const [open] = callOp('openPullRequests', [{ repo: 'acme/app', list: 1 }]);
  assert.deepEqual([open?.count, open?.head, open?.prs?.[0]?.mergeStateStatus, open?.prs?.[0]?.checks.length], [1, { oid: BASE_SHA, state: 'SUCCESS' }, 'CLEAN', 2]);
  assert.deepEqual(callOp('commitChecks', 'acme/app', SHA).map((c) => [c.name, c.conclusion]), [['ci/test', 'SUCCESS'], ['ci/lint', 'NEUTRAL']]);
  assert.deepEqual(callOp('checkDetails', 'acme/app', SHA).map((c) => [c.name, c.title, c.url]), [['ci/test', '', 'https://gitea.example.com/acme/app/actions/runs/50'], ['ci/lint', '2 warnings', 'https://ci.example.com/3']]);
  assert.equal(callOp('recentPullRequestChecks', 'acme/app').length, 2);
  assert.equal(typeof callOp('pullRequestDigest', 'acme/app', [12]), 'string');
  assert.ok(Array.isArray(callOp('triggerEvents', 'acme/app', 'pr.opened', {}, '2026-01-01T00:00:00Z')));
  callOp('addPullRequestLabel', 'acme/app', 12, 'cl:needs-human');
  assert.deepEqual(calls.at(-1)!.body, { labels: [5] });
  callOp('removePullRequestLabel', 'acme/app', 12, 'cl:needs-human');
  assert.throws(() => callOp('removePullRequestLabel', 'acme/app', 12, 'absent'), /HTTP 404/);
  assert.equal(callOp('commentPullRequest', 'acme/app', 12, 'Note'), 'https://gitea.example.com/acme/app/pulls/12#issuecomment-204');

  callOp('reviewPullRequest', 'acme/app', 12, 'a'.repeat(40), 'Two findings', [{ path: 'src/a.ts', line: 3, body: 'broken' }]);
  assert.deepEqual(calls.at(-1)!.body, { body: 'Two findings\n\n`src/a.ts:3`\n\nbroken' });

  // The stand-in keeps the pull request no draft, as a server whose prefixes lack WIP: does: the title goes back.
  assert.throws(() => callOp('setPullRequestDraft', 'acme/app', 12, true), /reads no draft from the title prefix WIP:/);
  const [prefixed, back] = calls.slice(-2).map((c) => (c.body as { title: string }).title);
  assert.equal(prefixed, `WIP: ${back}`);
  assert.equal(callOp('pullRequestDraftedAt', 'acme/app', 12), null);

  // An unprotected branch gets a protection of its own, a protected one a change of its protection.
  const none = makeProvider({ 'GET /repos/acme/app/branch_protections': { status: 200, headers: {}, body: '[]' }, 'POST /repos/acme/app/branch_protections': { status: 201, headers: {}, body: '{}' } });
  const target = { branch: 'main', tag: null, check: { name: 'ci/test', app: null } }, change = { method: 'POST' as const, path: '/repos/acme/app/branch_protections', body: { rule_name: 'main', enable_push: false, enable_status_check: true, status_check_contexts: ['ci/test'] } };
  assert.deepEqual(none.on.ruleOffer('acme/app', 'checks', target), { change });
  exercised.add('applyRuleChange');
  none.on.applyRuleChange('acme/app', change);
  assert.deepEqual(none.calls.at(-1)!.body, change.body);
  assert.throws(() => none.on.applyRuleChange('acme/app', { method: 'POST', path: '/repos/acme/other/branch_protections', body: {} }), /refused/);
  assert.deepEqual(callOp('ruleOffer', 'acme/app', 'pull', target), { change: { method: 'PATCH', path: '/repos/acme/app/branch_protections/main', body: { enable_push: false } } });
  assert.equal(callOp('identity', 'acme/app', true), null);

  // Every single RepositoryProvider operation must be exercised.
  assert.deepEqual(Object.keys(on).filter((k) => !exercised.has(k)), []);
  // Auth token goes in headers, never URL.
  assert.equal(calls[0]!.headers.Authorization, 'token gt-secret');
});

test('gitea merge: pins head_commit_id with squash and never sends merge_when_checks_succeed; disableAutoMerge tolerates 404', () => {
  const { on, calls } = makeProvider({ 'DELETE /repos/acme/app/pulls/12/merge': 'not-found' });
  on.mergePullRequest('acme/app', 12, SHA);
  assert.deepEqual(calls[0]!.body, { Do: 'squash', head_commit_id: SHA });
  assert.equal('merge_when_checks_succeed' in calls[0]!.body, false);
  on.disableAutoMerge('acme/app', 12);
  assert.equal(calls[1]!.method, 'DELETE');
});

test('gitea merge: a merge the host still tests fails as a server error, which the watcher tries again, and any other refusal stays one', () => {
  const merge = (message: string) => makeProvider({ 'POST /repos/acme/app/pulls/12/merge': { status: 405, headers: {}, body: JSON.stringify({ message }) } }).on.mergePullRequest('acme/app', 12, SHA);
  assert.throws(() => merge('Please try again later'), { message: 'HTTP 503: the host still tests the merge, try again later' });
  assert.throws(() => merge('Does not have enough approvals'), { status: 405 });
});

test('forgejo flavor: uses FORGEJO_HOST/FORGEJO_TOKEN, falls back from rerun-failed-jobs to rerun, replies by a comment on the line of the thread, and reports unsupported on 404 resolve', () => {
  const { on, calls } = makeProvider({
    'POST /repos/acme/app/pulls/comments/201/resolve': 'not-found',
    'POST /repos/acme/app/actions/runs/50/rerun-failed-jobs': 'not-found',
    'GET /repos/acme/app/actions/runs': 'not-found',
    'GET /repos/acme/app/contents/.forgejo/workflows': 'not-found',
    'GET /repos/acme/app/contents/.gitea/workflows': 'not-found',
    'GET /repos/acme/app/contents/.github/workflows': 'not-found',
    'GET /repos/acme/app/actions/runs/50': 'not-found',
    'GET /repos/acme/app/actions/runs/50/jobs': 'not-found',
    'POST /repos/acme/app/pulls/12/reviews/101/comments': 'repo-review-reply',
    [`GET /repos/acme/app/compare/${BASE_SHA}...${SHA}`]: { status: 200, headers: {}, body: JSON.stringify({ total_commits: 1, commits: [{ sha: SHA, parents: [{ sha: BASE_SHA }] }], files: [{ filename: 'src/app.ts', status: 'modified' }] }) },
    [`GET /repos/acme/app/git/commits/${SHA}.diff`]: diffReply(DIFF),
  }, 'forgejo');
  assert.equal(on.login(), 'gitea-bot');
  assert.equal(calls[0]!.headers.Authorization, 'token fj-secret');
  // Older servers without Actions degrade cleanly.
  assert.deepEqual(on.headRuns('acme/app', SHA), []);
  assert.deepEqual(on.activeWorkflows('acme/app'), []);
  assert.equal(on.runHeadRepository('acme/app', 50), '');
  assert.deepEqual(on.runJobs('acme/app', 50), []);
  // Forgejo lacks rerun-failed-jobs and falls back to /rerun.
  on.rerunFailed('acme/app', 50);
  assert.equal(calls.some((c) => c.method === 'POST' && c.path === '/repos/acme/app/actions/runs/50/rerun'), true);
  assert.throws(() => on.resolveThread('forgejo:acme/app#201'), /unsupported/);
  on.replyInThread('acme/app', 12, 201, 'hi');
  assert.deepEqual(calls.at(-1)!.body, { path: 'src/app.ts', body: 'hi', new_position: 10 });
  assert.throws(() => on.replyInThread('acme/app', 12, 999, 'hi'), /HTTP 404/);
  assert.deepEqual(on.comparedFiles('acme/app', BASE_SHA, SHA), [CHANGED]);
});

test('gitea and forgejo: a search for merged pull requests reads no page past the one that fills its limit', () => {
  const pr = JSON.parse(load('repo-pr').body);
  // Three full pages of closed pull requests: each page's first is merged.
  const page = (at: number) => Array.from({ length: 50 }, (_, i) => ({ ...pr, number: at * 100 + i, state: 'closed', merged: i === 0 }));
  for (const flavor of ['gitea', 'forgejo']) {
    const { calls, on } = makeProvider({ 'GET /repos/acme/app/pulls': (path) => {
      const at = Number(/[?&]page=(\d+)/.exec(path)![1]);
      return { status: 200, headers: {}, body: JSON.stringify(at <= 3 ? page(at) : []) };
    } }, flavor);
    const pages = () => calls.splice(0).map((c) => Number(/[?&]page=(\d+)/.exec(c.path)![1]));
    assert.deepEqual(on.pullRequests('acme/app', { state: 'merged', limit: 1 }).map((p) => p.number), [100]);
    assert.deepEqual(pages(), [1]);
    assert.deepEqual(on.pullRequests('acme/app', { state: 'merged', limit: 2 }).map((p) => p.number), [100, 200]);
    assert.deepEqual(pages(), [1, 2]);
    assert.deepEqual(on.pullRequests('acme/app', { state: 'merged', limit: 9 }).map((p) => p.number), [100, 200, 300]);
    assert.deepEqual(pages(), [1, 2, 3, 4]);
  }
});

test('gitea pagination, comparedFiles fail-closed, review normalization, and injection guards', () => {
  const pr = JSON.parse(load('repo-pr').body);
  const { on } = makeProvider({
    'GET /repos/acme/app/pulls': (pathAndQuery) => {
      if (pathAndQuery.includes('page=2')) return { status: 200, headers: {}, body: JSON.stringify([{ ...pr, number: 13 }]) };
      return { status: 200, headers: { link: '<https://gitea.example.com/api/v1/repos/acme/app/pulls?state=open&page=2>; rel="next"' }, body: JSON.stringify([pr]) };
    },
    [`GET /repos/acme/app/compare/${BASE_SHA}...${SHA}`]: 'repo-compare-empty',
    'GET /repos/acme/app/pulls/12/reviews': {
      status: 200,
      headers: {},
      body: JSON.stringify([
        { id: 1, user: { login: 'bob' }, state: 'REQUEST_CHANGES', dismissed: false, commit_id: SHA, submitted_at: '2026-12-15T10:00:00Z' },
        { id: 2, user: { login: 'carol' }, state: 'APPROVED', dismissed: true, commit_id: SHA, submitted_at: '2026-12-15T10:01:00Z' },
        { id: 3, user: { login: 'dave' }, state: 'COMMENT', dismissed: false, commit_id: SHA, submitted_at: '2026-12-15T10:02:00Z' },
      ]),
    },
  });
  assert.deepEqual(on.pullRequests('acme/app', { state: 'open' }).map((p) => p.number), [12, 13]);
  assert.equal(on.comparedFiles('acme/app', BASE_SHA, SHA), null);
  assert.deepEqual(on.reviews('acme/app', 12, false).map((r) => r.state), ['CHANGES_REQUESTED', 'DISMISSED', 'COMMENTED']);
  assert.equal(on.pullRequest('acme/app', 12).mergeStateStatus, 'BLOCKED');

  // Injection guards
  for (const bad of ['forgejo:acme/app#201', 'gitea:../app#201', 'gitea:acme/app#0', 'gitea:acme/app#1/merge', 'PRRT_abc']) {
    assert.throws(() => on.resolveThread(bad), /Invalid gitea thread id/, bad);
  }
  assert.throws(() => on.pullRequestState('../evil', 12), /Invalid Gitea\/Forgejo repository/);
  assert.throws(() => on.pullRequestState('acme/app', '12/merge'), /Invalid pull request number/);
  assert.throws(() => on.rawFile('acme/app', '../secret'), /Invalid file path/);
  assert.throws(() => on.folderFiles('acme/app', 'docs/../../etc'), /Invalid folder path/);
  assert.throws(() => on.mergePullRequest('acme/app', 12, ''), /Invalid commit sha for pinned merge/);
  assert.throws(() => on.mergePullRequest('acme/app', 12, 'not-a-sha'), /Invalid commit sha for pinned merge/);
  assert.throws(() => on.mergePullRequest('acme/app', 12, 'a'.repeat(45)), /Invalid commit sha for pinned merge/);
  assert.throws(() => on.compareStatus('acme/app', 'a...b', SHA, false), /Invalid base ref/);
});

test('gitea and forgejo comparedFiles: a diff cut off anywhere, or one that lacks a listed file, gives no files, never fewer', () => {
  const compare = { total_commits: 1, commits: [{ sha: SHA, parents: [{ sha: BASE_SHA }], files: [{ filename: 'src/app.ts' }] }], files: [{ filename: 'src/app.ts' }] };
  const read = (flavor: string, diff: string, listed = compare) => makeProvider({
    [`GET /repos/acme/app/compare/${BASE_SHA}...${SHA}`]: (path) => diffReply(path.endsWith('?output=diff') ? diff : JSON.stringify(listed)),
    [`GET /repos/acme/app/git/commits/${SHA}.diff`]: diffReply(diff),
  }, flavor).on.comparedFiles('acme/app', BASE_SHA, SHA);
  const two = { total_commits: 1, commits: [{ ...compare.commits[0]!, files: [...compare.files, { filename: 'b.ts' }] }], files: [...compare.files, { filename: 'b.ts' }] };
  for (const flavor of ['gitea', 'forgejo']) {
    assert.deepEqual(read(flavor, DIFF), [CHANGED]);
    for (let end = 1; end < DIFF.length; end++) assert.equal(read(flavor, DIFF.slice(0, end)), null, `${flavor} cut at ${end}`);
    assert.equal(read(flavor, DIFF, two), null);
    // A host whose git fails halfway writes its error behind the part it sent.
    for (let end = 0; end <= DIFF.length; end++) assert.equal(read(flavor, `${DIFF.slice(0, end)}{"message":"","url":"https://git.example.com/api/swagger"}\n`), null, `${flavor} failed at ${end}`);
    const json = '{"message":"Not Found","url":"https://x"}';
    assert.deepEqual(read(flavor, DIFF.replace('three', json)), [{ ...CHANGED, patch: `@@ -1 +1,2 @@\n-one\n+two\n+${json}` }]);
  }
});

test('forgejo comparedFiles: a pull request whose stored head or merge base is behind, and histories with nothing in common, give no files', () => {
  const OLD = '3'.repeat(40), pull = { number: 12, head: { sha: SHA }, base: { ref: 'main', sha: BASE_SHA }, merge_base: BASE_SHA };
  const reply = (data: unknown) => diffReply(JSON.stringify(data));
  const range = (...shas: string[]) => reply({ total_commits: shas.length, commits: shas.map((sha) => ({ sha })) });
  const read = (routes: Record<string, Route> = {}) => makeProvider({
    [`GET /repos/acme/app/compare/main...${SHA}`]: range(SHA, OLD),
    [`GET /repos/acme/app/compare/${BASE_SHA}...${SHA}`]: range(SHA, OLD),
    [`GET /repos/acme/app/compare/${SHA}...main`]: range(),
    'GET /repos/acme/app/pulls': reply([pull]),
    'GET /repos/acme/app/pulls/12': reply(pull),
    'GET /repos/acme/app/pulls/12/commits': reply([{ sha: SHA }]),
    'GET /repos/acme/app/pulls/12/files': reply([{ filename: 'src/app.ts' }]),
    'GET /repos/acme/app/pulls/12.diff': diffReply(DIFF),
    ...routes,
  }, 'forgejo').on.comparedFiles('acme/app', 'main', SHA);
  assert.deepEqual(read(), [CHANGED]);
  assert.equal(read({ 'GET /repos/acme/app/pulls/12/commits': reply([{ sha: OLD }]) }), null);
  assert.equal(read({ [`GET /repos/acme/app/compare/${BASE_SHA}...${SHA}`]: range(SHA, OLD, BASE_SHA) }), null);
  assert.equal(read({ 'GET /repos/acme/app/pulls/12': reply({ ...pull, head: { sha: OLD } }) }), null);
  assert.equal(read({ [`GET /repos/acme/app/compare/main...${SHA}`]: range() }), null);
});

test('gitea review editors: a review whose timeline entry changed, or that has none, lists an unknown editor', () => {
  const review = (id: number, body: string) => ({ id, user: { login: 'bob' }, body, state: 'COMMENT', commit_id: SHA, submitted_at: '2026-12-15T10:00:00Z' });
  const entry = (review_id: number, updated_at: string) => ({ id: review_id + 100, type: 'review', review_id, created_at: '2026-12-15T10:00:00Z', updated_at });
  const answer = (body: object) => ({ status: 200, headers: {}, body: JSON.stringify(body) });
  const { on } = makeProvider({
    'GET /repos/acme/app/pulls/12/reviews': answer([review(1, 'as written'), review(2, 'changed'), review(3, 'no entry'), review(4, '')]),
    'GET /repos/acme/app/issues/12/timeline': answer([entry(1, '2026-12-15T10:00:00Z'), entry(2, '2026-12-15T11:00:00Z')]),
  });
  const unknown = [{ author: null, association: 'NONE' }];
  assert.deepEqual(on.reviews('acme/app', 12, false).map((r) => r.editors), [[], unknown, unknown, []]);
});

test('gitea and forgejo trust: a change request, a comment and a review comment count from an account with write access alone', () => {
  const json = (body: unknown): Reply => ({ status: 200, headers: {}, body: JSON.stringify(body) });
  const by = (...logins: string[]) => logins.map((login, i) => ({ id: i + 1, user: { login }, body: 'Please change this', state: 'REQUEST_CHANGES', commit_id: SHA, submitted_at: '2026-12-15T10:00:00Z', created_at: '2026-12-15T10:00:00Z', updated_at: '2026-12-15T10:00:00Z', html_url: 'u' }));
  // alice may write, mallory only read, ghost is gone, and the host refuses to tell of hidden.
  const authors = ['alice', 'mallory', 'ghost', 'hidden'];
  for (const flavor of ['gitea', 'forgejo']) {
    const { on } = makeProvider({
      'GET /repos/acme/app/collaborators/mallory/permission': json({ permission: 'read' }),
      'GET /repos/acme/app/collaborators/ghost/permission': 'not-found',
      'GET /repos/acme/app/collaborators/hidden/permission': { status: 403, headers: {}, body: '{}' },
      'GET /repos/acme/app/pulls/12/reviews': json(by(...authors)),
      ...Object.fromEntries(authors.map((login, i) => [`GET /repos/acme/app/pulls/12/reviews/${i + 1}/comments`, json(by(login))])),
      'GET /repos/acme/app/issues/12/comments': json(by(...authors)),
    }, flavor);
    const counts = trusts({}, writers((login) => on.permission('acme/app', login)));
    for (const op of ['reviews', 'pullRequestComments', 'reviewComments'] as const) assert.deepEqual(on[op]('acme/app', 12, false).filter(counts).map((p) => p.author), ['alice'], `${flavor} ${op}`);
  }
});

test('gitea and forgejo owner: a refused organization read is a user, a failed one throws', () => {
  for (const flavor of ['gitea', 'forgejo']) {
    const account = (status: number) => makeProvider({ 'GET /repos/acme/app': { status: 200, headers: {}, body: '{"full_name":"acme/app","owner":{"id":10,"login":"acme"}}' }, 'GET /orgs/acme': { status, headers: {}, body: '{}' } }, flavor).on.ownerAccount('acme/app').type;
    assert.equal(account(403), 'User');
    assert.throws(() => account(500), /HTTP 500/);
  }
});

test('gitea edge cases: owner permission, @me author filter, stale change requests, empty repo 409, slash branches, and unsafe closingIssues', () => {
  const pr = JSON.parse(load('repo-pr').body);
  const { on, calls } = makeProvider({
    'GET /repos/acme/app/branches/feat/1638-gitea': 'repo-branch',
    [`GET /repos/acme/app/compare/release/1.0...${SHA}`]: 'repo-compare',
    [`GET /repos/acme/app/compare/${SHA}...release/1.0`]: 'repo-compare-empty',
    'GET /repos/acme/app/git/trees/release%2F1.0': 'repo-tree',
    'GET /repos/acme/app/pulls': { status: 200, headers: {}, body: JSON.stringify([pr, { ...pr, number: 14, user: { login: 'gitea-bot' } }]) },
    'GET /repos/acme/app/pulls/12': { status: 200, headers: {}, body: JSON.stringify({ ...pr, body: 'Closes ../evil#5\nCloses #5' }) },
    'GET /repos/acme/app/pulls/12/reviews': {
      status: 200,
      headers: {},
      body: JSON.stringify([
        { id: 1, user: { login: 'bob' }, state: 'REQUEST_CHANGES', dismissed: false, commit_id: BASE_SHA, submitted_at: '2026-12-15T09:00:00Z' },
        { id: 2, user: { login: 'carol' }, state: 'REQUEST_CHANGES', dismissed: false, commit_id: SHA, submitted_at: '2026-12-15T10:00:00Z' },
      ]),
    },
  });
  assert.equal(on.permission('acme/app', 'owner1'), 'admin');
  assert.deepEqual(on.pullRequests('acme/app', { state: 'open', author: '@me' }).map((p) => p.number), [14]);
  assert.deepEqual(on.reviewersAt('acme/app', 12, SHA), ['carol']);
  assert.equal(on.branchHead('acme/app', 'feat/1638-gitea'), BASE_SHA);
  assert.equal(calls.some((c) => c.path === '/repos/acme/app/branches/feat/1638-gitea'), true);
  assert.equal(on.compareStatus('acme/app', 'release/1.0', SHA, false), 'ahead');
  assert.deepEqual(on.treeFiles('acme/app', 'release/1.0'), ['README.md', 'docs/link']);
  assert.deepEqual(on.closingIssues('acme/app', 12), [{ repo: 'acme/app', number: 5 }]);

  // Empty repo (both empty: true and HTTP 409 on /commits).
  const emptyFlag = makeProvider({ 'GET /repos/acme/app': { status: 200, headers: {}, body: JSON.stringify({ full_name: 'acme/app', default_branch: 'main', empty: true }) } }).on;
  assert.equal(emptyFlag.defaultBranch('acme/app', ['cedarloom.json']), null);
  assert.equal(emptyFlag.defaultBranchHead('acme/app'), null);
  const empty409 = makeProvider({ 'GET /repos/acme/app/commits': { status: 409, headers: {}, body: '{"message":"Git Repository is empty."}' } }).on;
  assert.equal(empty409.defaultBranch('acme/app', ['cedarloom.json']), null);
});

test('gitea and forgejo trigger events: a conflict by mergeable_state, else by a rested mergeable false; Forgejo runs by their own fields', () => {
  const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
  const json = (body: unknown): Reply => ({ status: 200, headers: {}, body: JSON.stringify(body) });
  const pull = (number: number, fields: object) => ({ number, title: 't', html_url: 'u', mergeable: false, head: { sha: `h${number}` }, base: { ref: 'main', sha: 'b1' }, state: 'open', updated_at: ago(60), ...fields });
  const keys = (p: RepositoryProvider, event: 'pr.conflicted' | 'workflow.completed', filter = {}) => p.triggerEvents('acme/app', event, filter, '2026-01-01T00:00:00Z').map((m) => m.key);
  // 1 rested, 2 a draft, 3 just pushed, 4 untouched for 8 days, 5 mergeable, 6 on a base that just moved.
  const pulls = [pull(1, {}), pull(2, { draft: true }), pull(3, { updated_at: ago(1) }), pull(4, { updated_at: ago(8 * 1440) }), pull(5, { mergeable: true }), pull(6, { base: { ref: 'dev', sha: 'd1' } })];
  const host = (flavor: string, states: Record<number, string> = {}) => makeProvider({
    'GET /repos/acme/app/branches/main': 'not-found',
    'GET /repos/acme/app/pulls': json(pulls),
    ...Object.fromEntries(pulls.flatMap((p) => [
      [`GET /repos/acme/app/pulls/${p.number}`, json({ ...p, mergeable_state: states[p.number] })],
      [`GET /repos/acme/app/pulls/${p.number}/reviews`, json([])], [`GET /repos/acme/app/commits/h${p.number}/statuses`, json([])],
    ])),
    'GET /repos/acme/app/git/commits/b1': json({ commit: { committer: { date: ago(60) } } }),
    'GET /repos/acme/app/git/commits/d1': json({ commit: { committer: { date: ago(1) } } }),
  }, flavor).on;
  const conflicted = (flavor: string, states: Record<number, string> = {}) => keys(host(flavor, states), 'pr.conflicted');

  assert.deepEqual(conflicted('gitea'), ['pr:1:h1']);
  assert.deepEqual(conflicted('gitea', { 1: 'unknown', 2: 'dirty', 3: 'blocked', 4: 'unknown', 6: 'dirty' }), ['pr:6:h6']);
  assert.deepEqual(conflicted('forgejo'), ['pr:1:h1', 'pr:4:h4']);

  // The list and the single read tell the same: a conflict, or that it is not known yet.
  const states = (on: RepositoryProvider) => {
    const listed = on.openPullRequests([{ repo: 'acme/app', list: 10 }])[0]!.prs!;
    assert.deepEqual(pulls.map((p) => on.pullRequest('acme/app', p.number).mergeStateStatus), listed.map((p) => p.mergeStateStatus));
    return listed.map((p) => `${p.mergeable} ${p.mergeStateStatus}`);
  };
  const real = 'CONFLICTING DIRTY', open = 'UNKNOWN UNKNOWN', draft = 'UNKNOWN DRAFT', clean = 'MERGEABLE CLEAN';
  assert.deepEqual(states(host('gitea')), [real, draft, open, open, clean, open]);
  assert.deepEqual(states(host('gitea', { 1: 'unknown', 2: 'dirty', 3: 'blocked', 4: 'unknown', 6: 'dirty' })), [open, draft, open, open, clean, real]);
  assert.deepEqual(states(host('forgejo')), [real, draft, open, real, clean, open]);

  const run = (id: number, fields: object) => ({ id, workflow_id: 'ci.yml', status: 'failure', prettyref: 'main', updated: '2026-12-12T00:00:00Z', stopped: '2026-12-12T00:00:00Z', index_in_repo: id, html_url: 'r', is_fork_pull_request: false, ...fields });
  const payload = (ref: string) => JSON.stringify({ pull_request: { head: { ref } } });
  // Forgejo pages a list only when asked for a page.
  const runs = json({ workflow_runs: [
    run(1, {}), run(2, { prettyref: '#7', event_payload: payload('feature') }), run(3, { prettyref: '#8', event_payload: payload('cedarloom/flow-1') }),
    run(4, { is_fork_pull_request: true }), run(5, { status: 'success' }),
  ] });
  const forge = makeProvider({ 'GET /repos/acme/app/actions/runs': (path) => (path.includes('&page=1') ? runs : json({ workflow_runs: [] })) }, 'forgejo').on;
  assert.deepEqual(keys(forge, 'workflow.completed', { workflows: ['ci.yml'], conclusions: ['failure'] }), ['run:1:1797033600', 'run:2:1797033600']);
  assert.deepEqual(keys(forge, 'workflow.completed', { branches: ['feature'] }), ['run:2:1797033600']);
});

test('forgejo run reads: head, branch and completed runs ask what Forgejo reads and map its fields', () => {
  // The shape of modules/structs/action.go ActionRun, Forgejo v15.
  const push = { id: 7, title: 'fix: cache', workflow_id: 'ci.yml', index_in_repo: 3, prettyref: 'main', commit_sha: SHA, is_fork_pull_request: false, event: 'push', trigger_event: 'push', event_payload: '{}', status: 'failure', created: '2026-12-15T10:00:00Z', updated: '2026-12-15T10:05:00Z', html_url: 'https://forgejo.example.com/acme/app/actions/runs/3' };
  const fork = { ...push, id: 8, prettyref: '#12', is_fork_pull_request: true, event: 'pull_request', trigger_event: 'pull_request', status: 'running', event_payload: JSON.stringify({ pull_request: { head: { ref: 'feat/cache', repo: { full_name: 'eve/app' } } } }) };
  // A scheduled run's ref is the bare branch; an AGit pull request's run is a fork's though its payload names the base repository.
  const nightly = { ...push, id: 9, event: 'schedule', trigger_event: 'schedule' };
  const agit = { ...fork, id: 10, event_payload: JSON.stringify({ pull_request: { head: { ref: 'x', repo: { full_name: 'acme/app' } } } }) };
  const reply = (...workflow_runs: object[]) => ({ status: 200, headers: {}, body: JSON.stringify({ total_count: workflow_runs.length, workflow_runs }) });
  const { on, calls } = makeProvider({
    'GET /repos/acme/app/actions/runs': (url: string) => (url.includes('ref=main&') ? reply(nightly) : url.includes('ref=refs%2Fheads') ? reply(push) : reply(fork, push)),
    'GET /repos/acme/app/actions/runs/10': { status: 200, headers: {}, body: JSON.stringify(agit) },
    'GET /repos/acme/app/contents/.forgejo/workflows': 'not-found',
    'GET /repos/acme/app/contents/.gitea/workflows': { status: 200, headers: {}, body: JSON.stringify([{ name: 'nightly', type: 'dir' }, { name: 'README.md', type: 'file' }]) },
    'GET /repos/acme/app/contents/.gitea/workflows/nightly': { status: 200, headers: {}, body: JSON.stringify([{ name: 'scan.yml', type: 'file' }]) },
  }, 'forgejo');
  const seen = (runs: ReturnType<typeof on.headRuns>) => runs.map((r) => [r.id, r.name, r.event, r.status, r.conclusion, r.headSha, r.headRepository]);
  const pushed = [7, 'ci.yml', 'push', 'completed', 'failure', SHA, 'acme/app'];
  const forked = [8, 'ci.yml', 'pull_request', 'in_progress', null, SHA, 'eve/app'];
  assert.deepEqual(seen(on.headRuns('acme/app', SHA)), [forked, pushed]);
  assert.deepEqual(seen(on.branchRuns('acme/app', 'feat/cache')), [forked]);
  assert.deepEqual(on.completedRuns('acme/app', 'main').map((r) => [r.id, r.event]), [[9, 'schedule'], [7, 'push']]);
  assert.equal(on.runHeadRepository('acme/app', 10), '');
  assert.deepEqual(on.branchRuns('acme/app', 'refs/pull/12/head').map((r) => r.id), [8, 7]);
  assert.deepEqual(on.activeWorkflows('acme/app'), [1413405713]); // the hash of nightly/scan.yml
  assert.deepEqual(calls.map((c) => c.path), [
    `/repos/acme/app/actions/runs?head_sha=${SHA}&limit=50&page=1`,
    '/repos/acme/app/actions/runs?limit=50&page=1',
    '/repos/acme/app/actions/runs?ref=refs%2Fheads%2Fmain&status=success&status=failure&status=cancelled&status=skipped&limit=50&page=1',
    '/repos/acme/app/actions/runs?ref=main&status=success&status=failure&status=cancelled&status=skipped&limit=50&page=1',
    '/repos/acme/app/actions/runs/10',
    '/repos/acme/app/actions/runs?ref=refs%2Fpull%2F12%2Fhead&limit=50&page=1',
    '/repos/acme/app/contents/.forgejo/workflows',
    '/repos/acme/app/contents/.gitea/workflows',
    '/repos/acme/app/contents/.gitea/workflows/nightly',
  ]);
});

test('gitea: a merged pull request whose head branch is deleted keeps the branch as its head, an AGit one its ref', () => {
  const pr = (number: number, label: string) => ({ number, title: 't', state: 'closed', merged: true, html_url: 'u', created_at: '2026-12-15T10:05:00Z', updated_at: '2026-12-15T10:05:00Z', head: { label, ref: `refs/pull/${number}/head`, sha: SHA } });
  const { on } = makeProvider({ 'GET /repos/acme/app/pulls': { status: 200, headers: {}, body: JSON.stringify([pr(12, 'feat/cache'), pr(13, '')]) } });
  assert.deepEqual(on.pullRequests('acme/app', { state: 'merged' }).map((p) => p.headRefName), ['feat/cache', 'refs/pull/13/head']);
});

test('forgejo trigger events: a tag\'s run has no branch', () => {
  const run = (id: number, payload: object) => ({ id, workflow_id: 'ci.yml', status: 'success', prettyref: 'main', event_payload: JSON.stringify(payload), updated: '2026-12-15T10:05:00Z', index_in_repo: id, html_url: 'u' });
  const workflow_runs = [run(1, { ref: 'refs/heads/main' }), run(2, { ref: 'refs/tags/main' }), run(3, { ref_type: 'tag', ref: 'main' }), run(4, { release: {} }), { ...run(5, { ref_type: 'tag', ref: 'refs/tags/v1' }), event: 'delete' }];
  const { on } = makeProvider({ 'GET /repos/acme/app/actions/runs': { status: 200, headers: {}, body: JSON.stringify({ workflow_runs }) } }, 'forgejo');
  assert.equal(on.triggerEvents('acme/app', 'workflow.completed', { branches: ['main'] }, '2026-01-01T00:00:00Z').length, 2);
});

test('forgejo run jobs: a failed job listed without steps is a lost runner only where the job itself has none', () => {
  const jobs = (...list: object[]) => ({ status: 200, headers: {}, body: JSON.stringify(list) });
  const { on } = makeProvider({
    'GET /repos/acme/app/actions/runs/50/jobs': jobs({ id: 1, name: 'test', status: 'failure' }, { id: 2, name: 'lost', status: 'failure' }, { id: 3, name: 'old', status: 'failure' }),
    'GET /repos/acme/app/actions/jobs/1': { status: 200, headers: {}, body: JSON.stringify({ id: 1, name: 'test', status: 'failure', steps: [{ number: 1, name: 'run', status: 'failure', started: '2026-12-15T10:00:00Z', stopped: '2026-12-15T10:01:00Z' }] }) },
    'GET /repos/acme/app/actions/jobs/2': { status: 200, headers: {}, body: JSON.stringify({ id: 2, name: 'lost', status: 'failure' }) },
    'GET /repos/acme/app/actions/jobs/3': 'not-found',
  }, 'forgejo');
  assert.deepEqual(on.runJobs('acme/app', 50).map((j) => j.steps.map((s) => [s.name, s.conclusion, s.startedAt])), [[['run', 'failure', '2026-12-15T10:00:00Z']], [], [['old', 'failure', null]]]);
});

test('gitea and forgejo: a picture becomes an attachment of the pull request, linked only below the configured host', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'gitea-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'body.md'), '![After](a.png)');
  writeFileSync(join(dir, 'a.png'), 'picture');
  for (const flavor of ['gitea', 'forgejo']) {
    // The Attachment of the API's swagger file.
    const upload = (host: string) => {
      const { on, calls } = makeProvider({ 'POST /repos/acme/app/issues/12/assets': { status: 201, headers: {}, body: JSON.stringify({ id: 9, name: 'a.png', size: 7, download_count: 0, created_at: '2026-01-02T03:04:05Z', uuid: 'b3e1', browser_download_url: `https://${host}/attachments/b3e1` }) } }, flavor);
      return { calls, send: () => on.uploadPullRequestImages('acme/app', 12, join(dir, 'body.md'), [join(dir, 'a.png')]) };
    };
    const good = upload(`${flavor}.example.com`);
    good.send();
    assert.match(good.calls[0]!.bytes, /name="attachment"; filename="a\.png"\r\n[^]*\r\n\r\npicture\r\n--/);
    assert.deepEqual(good.calls.map((c) => [c.method, c.path, c.body]), [['POST', '/repos/acme/app/issues/12/assets', undefined], ['PATCH', '/repos/acme/app/pulls/12', { body: `![After](https://${flavor}.example.com/attachments/b3e1)` }]]);
    const bad = upload('evil.example');
    assert.throws(bad.send, /not below/);
    assert.deepEqual(bad.calls.at(-1)!.body, { body: '![After](a.png)' });
  }
});

test('gitea and forgejo: a skipped commit status is a completed, skipped check', () => {
  for (const flavor of ['gitea', 'forgejo']) {
    const statuses = { status: 200, headers: {}, body: JSON.stringify([{ id: 1, context: 'ci', status: 'skipped' }]) };
    const [check] = makeProvider({ [`GET /repos/acme/app/commits/${SHA}/statuses`]: statuses }, flavor).on.commitChecks('acme/app', SHA);
    assert.deepEqual([check?.state, check?.conclusion], ['completed', 'SKIPPED'], flavor);
  }
});

test('gitea rules: a protected tag counts by its glob or regex, and one this cannot run, or a refused read, is unread', () => {
  for (const [pattern, tag, covered] of [['v*', 'v1.2.0', true], ['*', 'release/v1', true], ['v?', 'v10', false], ['{v,w}[0-9]*', 'w1.0', true], ['v1.2', 'v1x2', false], ['v[!0-9]*', 'v1', false], ['/^v\\d+\\./', 'v1.2.0', true], ['/^w/', 'v1.2.0', false], ['/(/', 'v1', null]] as const) assert.equal(coversTag(pattern, tag), covered, pattern);
  const tags = (reply: Route) => makeProvider({ 'GET /repos/acme/app/branch_protections': { status: 200, headers: {}, body: '[]' }, 'GET /repos/acme/app/tag_protections': reply }).on.rulesets('acme/app');
  const unread = { target: 'tag', active: false, bypassed: false, include: [], exclude: [], rules: [], unread: ['the protected tags'] };
  for (const status of [403, 404]) assert.deepEqual(tags({ status, headers: {}, body: '{}' }), [unread]);
  assert.deepEqual(tags({ status: 200, headers: {}, body: JSON.stringify([{ name_pattern: '/(/' }]) }), [unread]);
  assert.throws(() => tags({ status: 500, headers: {}, body: '{}' }));
});

test('gitea rules: the merge allowlist bars who is not on it, by name or team, and the push allowlist and an administrator pass the rules', () => {
  const read = (over: object, routes: Record<string, Route> = {}) => {
    const { on } = makeProvider({ 'GET /repos/acme/app/tag_protections': { status: 200, headers: {}, body: '[]' }, 'GET /repos/acme/app/branch_protections': { status: 200, headers: {}, body: JSON.stringify([{ rule_name: 'main', enable_push: false, required_approvals: 1, block_admin_merge_override: true, ...over }]) }, ...routes });
    const [{ barred, unread } = {}] = on.rulesets('acme/app'), { bypassed, bypassable } = on.branchRules('acme/app', 'main');
    return { barred, unread, bypassed, bypassable };
  };
  const met = { barred: undefined, unread: undefined, bypassed: [], bypassable: [] };
  const merges = (users: string[], teams: string[] = []) => ({ enable_merge_whitelist: true, merge_whitelist_usernames: users, merge_whitelist_teams: teams });
  const team = (login: string): Record<string, Route> => ({ 'GET /orgs/acme/teams': { status: 200, headers: {}, body: '[{"id":7,"name":"Core"}]' }, 'GET /teams/7/members': { status: 200, headers: {}, body: JSON.stringify([{ id: 1, login }]) } });
  assert.deepEqual(read({}), met);
  assert.deepEqual(read(merges(['Gitea-Bot'])), met);
  assert.deepEqual(read(merges(['alice'])), { ...met, barred: true });
  assert.deepEqual(read(merges([], ['core']), team('gitea-bot')), met);
  assert.deepEqual(read(merges([], ['core']), team('alice')), { ...met, barred: true });
  assert.deepEqual(read(merges([], ['core']), { 'GET /orgs/acme/teams': { status: 403, headers: {}, body: '{}' } }), { ...met, unread: ['whether the merge allowlist of main holds this login'] });
  assert.deepEqual(read({ enable_push: true, enable_push_whitelist: true, push_whitelist_usernames: ['gitea-bot'] }), { ...met, bypassed: ['the push allowlist of main'], bypassable: ['approvals'] });
  const admin = (yes: boolean): Record<string, Route> => ({ 'GET /repos/acme/app': { status: 200, headers: {}, body: JSON.stringify({ full_name: 'acme/app', permissions: { admin: yes } }) } });
  assert.deepEqual(read({ block_admin_merge_override: false }, admin(true)), { ...met, bypassed: ['the merge rules of main, as an administrator'], bypassable: ['approvals'] });
  assert.deepEqual(read({ block_admin_merge_override: false }, admin(false)), met);
  assert.deepEqual(read({ block_admin_merge_override: undefined, apply_to_admins: true }, admin(true)), met);
});
