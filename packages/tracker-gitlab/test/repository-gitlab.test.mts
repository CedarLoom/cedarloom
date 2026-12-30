import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { Page, RepositoryProvider } from '@cedarloom/contracts/tracker';
import { gitlab, gitlabLinks, inert } from '../src/repository.mts';
// A branch without rules, as branchRules reads it.
const NO_RULES = { signedCommits: false, linearHistory: false, mergeMethods: null, requiredChecks: [], upToDate: false, approvals: 0, codeOwners: false, lastPushApproval: false, staleApprovals: false, resolvedThreads: false, requiredReviewers: [], commitPattern: [], branchPattern: [], pathLimits: { paths: [], extensions: [], maxPathLength: null, maxFileSize: null }, queue: null, noDeletion: false, noForcePush: false, bypassed: [], bypassable: [], other: [], unread: [], bound: [] };

// The example response of each operation in GitLab's API docs (https://docs.gitlab.com/api/rest/), by its path.
const API = JSON.parse(readFileSync(new URL('./fixtures/gitlab/api.json', import.meta.url), 'utf8'));
const route = (endpoint: string) => endpoint.split('?')[0]!.replace(/^projects\/[^/]+/, 'projects/:id').replace(/^groups\/[^/]+(?=\/)/, 'groups/:id').replace(/(commits|branches)\/[^/]+/, '$1/:ref').replace(/\/discussions\/[A-Za-z0-9]+(?=\/|$)/, '/discussions/:n').replace(/\/\d+(?=\/|$)/g, '/:n');
// An answer of the host with an error status.
const failed = (status: number) => ({ failed: status });
const answer = (data: unknown, status = 200, headers: Record<string, string> = {}) => JSON.stringify({ status, headers, body: typeof data === 'string' ? data : JSON.stringify(data) });
const sentBy = (call: string, body?: string) => ({ call, ...(body === undefined ? {} : { body: JSON.parse(body) }) });

// The provider over the documented responses, changes in place of those it names (a function runs with the full endpoint and the body sent), and
// the requests it made. A list with as many entries as a page holds links to its next page, as GitLab does.
const provider = (changes: Record<string, unknown> = {}) => {
  const calls: ReturnType<typeof sentBy>[] = [];
  const run = (args: string[], input?: string) => {
    const [method, url] = args as [string, string];
    const { headers, body } = JSON.parse(input!) as { headers: Record<string, string>; body?: string };
    assert.equal(headers['PRIVATE-TOKEN'], 'invented');
    const endpoint = /^https:\/\/gitlab\.example\.com\/api\/(?:v4\/)?(.+)$/.exec(url)![1]!;
    const verb = method === 'GET' ? '' : `${method} `;
    const at = verb + route(endpoint);
    calls.push(sentBy(verb + endpoint, body));
    const raw = Object.hasOwn(changes, at) ? changes[at] : API[at];
    let found = typeof raw === 'function' ? raw(endpoint, body) : raw;
    if (at === 'projects/:id/merge_requests' && Array.isArray(found)) {
      assert.match(endpoint, /[?&]with_labels_details=true(&|$)/, 'GitLab answers this list out of date');
      found = found.map((mr: { labels: string[] }) => ({ ...mr, labels: mr.labels.map((name) => ({ name })) }));
    }
    if (found === undefined) throw new Error(`no response recorded for ${at}`);
    if (Object.hasOwn(found, 'failed')) return answer({ message: 'failed' }, found.failed);
    const next = new URL(url), full = Array.isArray(found) && found.length === Number(next.searchParams.get('per_page'));
    next.searchParams.set('page', String(Number(next.searchParams.get('page') ?? 1) + 1));
    return answer(found, 200, full ? { Link: `<${next.href}>; rel="next"` } : {});
  };
  return { calls, on: gitlab(run) };
};
const changed = (at: string, fields: object) => ({ [at]: { ...API[at], ...fields } });
const MR = 'projects/:id/merge_requests/:n';
const SHA = '6104942438c14ec7bd21c6cd5bd995272b3faff6';

const VARIABLES = ['GITLAB_HOST', 'GITLAB_SUBFOLDER', 'GITLAB_TOKEN'] as const;
const before = VARIABLES.map((name) => [name, process.env[name]] as const);
beforeEach(() => { Object.assign(process.env, { GITLAB_HOST: 'gitlab.example.com', GITLAB_TOKEN: 'invented' }); delete process.env['GITLAB_SUBFOLDER']; });
afterEach(() => { for (const [name, value] of before) if (value === undefined) delete process.env[name]; else process.env[name] = value; });

test('gitlab links: a remote URL or page link names its project only on GitLab\'s own host, port and base URL', () => {
  const remotes: [string, string | undefined, string, string | undefined][] = [
    ['gitlab.com', undefined, 'git@gitlab.com:group/project.git', 'group/project'],
    ['gitlab.com', undefined, 'https://gitlab.com/marcel.amirault/test_project.v2.git', 'marcel.amirault/test_project.v2'],
    ['gitlab.com', undefined, 'https://gitlab.com/group/../project', undefined],
    ['gitlab.com', undefined, 'https://user:token@gitlab.com/group/project/', 'group/project'],
    ['https://git.example.com/gitlab/', undefined, 'https://git.example.com/gitlab/group/project.git', 'group/project'],
    ['https://git.example.com/gitlab/', undefined, 'https://git.example.com/other/project.git', undefined],
    ['https://git.example.com/gitlab/', undefined, 'git@git.example.com:group/project.git', 'group/project'],
    ['https://git.example.com/gitlab/', undefined, 'git@git.example.com:gitlab/my-app.git', 'gitlab/my-app'],
    ['https://git.example.com/gitlab/', undefined, 'git@git.example.com:gitlab/team/app.git', 'gitlab/team/app'],
    ['bad host', undefined, 'https://github.com/group/project.git', undefined],
    ['https://', undefined, 'https://gitlab.com/group/project.git', undefined],
    ['git.example.com', 'gitlab', 'https://git.example.com/gitlab/group/project.git', 'group/project'],
    ['git.example.com', 'gitlab', 'https://git.example.com/other/project.git', undefined],
    ['https://git.example.com:8443', undefined, 'https://git.example.com:8443/group/project.git', 'group/project'],
    ['https://git.example.com:8443', undefined, 'https://git.example.com:9999/group/project.git', undefined],
    ['gitlab.com', undefined, 'https://gitlab.com/group/sub/project.git', 'group/sub/project'],
    ['gitlab.com', undefined, 'git@gitlab.com:g/2/3/4/5/6/7/8/9/10/11/12/13/14/15/16/17/18/19/20/p.git', 'g/2/3/4/5/6/7/8/9/10/11/12/13/14/15/16/17/18/19/20/p'],
    ['gitlab.com', undefined, 'git@gitlab.com:g/2/3/4/5/6/7/8/9/10/11/12/13/14/15/16/17/18/19/20/21/p.git', undefined],
    ['gitlab.com', undefined, 'git@gitlab.com:project.git', undefined],
    ['gitlab.com', undefined, 'git@gitlab.com:group/../project.git', undefined],
    ['gitlab.com', undefined, 'git@gitlab.com:group/-/project.git', undefined],
    ['gitlab.com', undefined, 'git@gitlab.com:group/sub.git/project.git', undefined],
    ['gitlab.com', undefined, 'git@gitlab.com:group//project.git', undefined],
    ['gitlab.com', undefined, 'https://github.com/group/project', undefined],
    ['gitlab.com', undefined, 'https://evil.example#@gitlab.com/group/project', undefined],
  ];
  for (const [host, sub, url, repo] of remotes) {
    process.env['GITLAB_HOST'] = host;
    if (sub === undefined) delete process.env['GITLAB_SUBFOLDER']; else process.env['GITLAB_SUBFOLDER'] = sub;
    assert.equal(gitlabLinks.parseRepository(url), repo, `${host} ${url}`);
  }
  const urls: [string, string | undefined, string, object | undefined][] = [
    ['gitlab.com', undefined, 'https://gitlab.com/g/p/-/issues/12', { repo: 'g/p', kind: 'issue', number: 12 }],
    ['GitLab.COM', undefined, 'https://gitlab.com/g/p/-/merge_requests/7', { repo: 'g/p', kind: 'pullRequest', number: 7 }],
    ['gitlab.com', undefined, 'https://gitlab.com/marcel.amirault/test-project/-/merge_requests/133', { repo: 'marcel.amirault/test-project', kind: 'pullRequest', number: 133 }],
    ['https://git.example.com/gitlab', undefined, 'https://git.example.com/gitlab/g/p/-/pipelines/8/builds', { repo: 'g/p', kind: 'run', number: 8 }],
    ['git.example.com', 'gitlab', 'https://git.example.com/gitlab/g/p/-/issues/5', { repo: 'g/p', kind: 'issue', number: 5 }],
    ['gitlab.com', undefined, 'https://gitlab.com/g/p/-/merge_requests/7/diffs', undefined],
    ['gitlab.com', undefined, 'https://gitlab.com/g/s/p/-/issues/3', { repo: 'g/s/p', kind: 'issue', number: 3 }],
    ['gitlab.com', undefined, 'https://gitlab.com/g/p/-/', undefined],
    ['gitlab.com', undefined, 'https://gitlab.com.evil.example/g/p/-/issues/3', undefined],
    ['bad host', undefined, 'https://gitlab.com/g/p/-/issues/3', undefined],
  ];
  for (const [host, sub, url, found] of urls) {
    process.env['GITLAB_HOST'] = host;
    if (sub === undefined) delete process.env['GITLAB_SUBFOLDER']; else process.env['GITLAB_SUBFOLDER'] = sub;
    assert.deepEqual(gitlabLinks.parseWebUrl(url), found, `${host} ${url}`);
  }
  process.env['GITLAB_HOST'] = 'https://git.example.com/gitlab';
  delete process.env['GITLAB_SUBFOLDER'];
  assert.equal(gitlabLinks.cloneUrl('g/p'), 'https://git.example.com/gitlab/g/p.git');
  assert.equal(gitlabLinks.origin(), 'https://git.example.com');
  assert.equal(gitlabLinks.closingLine('g/p', 9), 'Closes g/p#9');
  const pages: [Page, string][] = [
    [{ kind: 'issue', number: 3 }, 'https://git.example.com/gitlab/g/p/-/issues/3'],
    [{ kind: 'pullRequest', number: 4 }, 'https://git.example.com/gitlab/g/p/-/merge_requests/4'],
    [{ kind: 'run', number: 5 }, 'https://git.example.com/gitlab/g/p/-/pipelines/5'],
    [{ kind: 'commit', sha: SHA }, `https://git.example.com/gitlab/g/p/-/commit/${SHA}`],
    [{ kind: 'checks', sha: SHA }, `https://git.example.com/gitlab/g/p/-/commit/${SHA}/pipelines`],
    [{ kind: 'alert', alert: 'code-scanning', number: 6 }, 'https://git.example.com/gitlab/g/p/-/security/vulnerabilities/6'],
  ];
  for (const [page, expected] of pages) assert.equal(gitlabLinks.webUrl('g/p', page), expected, page.kind);
});

// An operation, its arguments and what it gives.
type Operation = { [K in keyof RepositoryProvider]: [K, Parameters<RepositoryProvider[K]>, unknown] }[keyof RepositoryProvider];

test('gitlab: every RepositoryProvider operation keeps the contract against documented responses', () => {
  const { on, calls } = provider({
    'projects/:id/repository/files/a%2Fb.md/raw': 'text',
    'projects/:id/jobs/:n/trace': 'log',
    [`projects/:id/repository/blobs/${SHA}/raw`]: '../target',
    // https://docs.gitlab.com/api/project_push_rules/#get-project-push-rules
    'projects/:id/push_rule': { id: 1, project_id: 3, commit_message_regex: 'Fixed \\d+\\..*', commit_message_negative_regex: '', branch_name_regex: '^(feat|fix)/', deny_delete_tag: false, member_check: false, prevent_secrets: false, author_email_regex: '', file_name_regex: '', max_file_size: 5, reject_unsigned_commits: true },
    'projects/:id/approval_rules': [{ id: 1, name: 'security', rule_type: 'regular', approvals_required: 3 }, { id: 2, name: 'docs', rule_type: 'regular', approvals_required: 1 }],
    'projects/:id/deployments': [],
    'projects/:id/releases': [{ tag_name: 'v0.2', name: 'Awesome app v0.2 beta', released_at: '2019-01-03T01:56:19.539Z' }],
    'projects/:id/members/all': [...API['projects/:id/members/all'], { id: 9, username: 'owner_user', state: 'active', access_level: 50 }, { id: 10, username: 'blocked_owner', state: 'blocked', access_level: 50 }],
    'projects/:id/repository/tree': [...API['projects/:id/repository/tree'], { id: 'lnk1', name: 'link', type: 'blob', path: 'files/link', mode: '120000' }],
    'PUT projects/:id/merge_requests/:n': {},
    [`POST ${MR}/discussions/:n/notes`]: { id: 9 },
    [`POST ${MR}/notes`]: { id: 306 },
    [`${MR}/notes`]: [
      { id: 3, body: 'marked this merge request as **ready**', created_at: '2018-08-21T14:39:00Z', system: true },
      { id: 2, body: 'marked this merge request as **draft**', created_at: '2018-08-21T14:38:00Z', system: true },
    ],
    [`${MR}/resource_label_events`]: [
      { created_at: '2018-08-21T14:38:20.077Z', action: 'remove', label: { name: 'cl:needs-human' }, user: { username: 'alice' } },
      { created_at: '2018-08-20T13:38:20.077Z', action: 'add', label: { name: 'cl:needs-human' } },
    ],
  });
  const exercised = new Set<string>();
  const callOp = <K extends keyof RepositoryProvider>(op: K, ...args: Parameters<RepositoryProvider[K]>) => { exercised.add(op); return (on[op] as (...args: unknown[]) => unknown)(...args) as ReturnType<RepositoryProvider[K]>; };
  const operations: Operation[] = [
    ['webUrl', ['o/r', { kind: 'issue', number: 1 }], 'https://gitlab.example.com/o/r/-/issues/1'],
    ['cloneUrl', ['o/r'], 'https://gitlab.example.com/o/r.git'],
    ['origin', [], 'https://gitlab.example.com'],
    ['closingLine', ['o/r', 1], 'Closes o/r#1'],
    ['parseRepository', ['https://gitlab.example.com/o/r.git'], 'o/r'],
    ['parseWebUrl', ['https://gitlab.example.com/o/r/-/issues/1'], { repo: 'o/r', kind: 'issue', number: 1 }],
    ['login', [], 'john_smith'],
    ['account', [], { host: 'gitlab.example.com', id: '1', login: 'john_smith' }],
    ['viewerPermission', ['o/r'], 'ADMIN'],
    ['permission', ['o/r', 'raymond_smith'], 'write'],
    ['admins', ['o/r'], ['owner_user']],
    ['teamMembers', ['o', 'team'], ['raymond_smith', 'john_doe']],
    ['teamSlug', [1, 4], 'twitter'],
    ['ownerAccount', ['o/r'], { type: 'Organization', id: 3 }],
    ['rateLimits', [], { core: { limit: 0, remaining: 0, reset: 0 }, graphql: { limit: 0, remaining: 0, reset: 0 } }],
    ['repository', ['o/r'], { admin: true, defaultBranch: 'main' }],
    ['visibility', ['o/r'], 'private'],
    ['repositorySettings', ['o/r'], { mergeNeedsPipeline: false }],
    ['rulesets', ['o/r'], [
      { target: 'branch', active: true, bypassed: false, include: ['refs/heads/main'], exclude: [], rules: ['non_fast_forward', 'deletion'] },
      { target: 'branch', active: true, bypassed: false, include: ['refs/heads/release/*'], exclude: [], rules: ['non_fast_forward', 'deletion'] },
      { target: 'tag', active: true, bypassed: false, include: ['refs/tags/release-1-0'], exclude: [], rules: ['update', 'deletion'] },
    ]],
    ['branchRules', ['o/r', 'release/1/x'], { ...NO_RULES, approvals: 3, noDeletion: true, noForcePush: true, signedCommits: true, commitPattern: [{ operator: 'regex', pattern: 'Fixed \\d+\\..*', negate: false }], branchPattern: [{ operator: 'regex', pattern: '^(feat|fix)/', negate: false }] }],
    ['branchRules', ['o/r', 'maintenance'], { ...NO_RULES, approvals: 3, signedCommits: true, commitPattern: [{ operator: 'regex', pattern: 'Fixed \\d+\\..*', negate: false }], branchPattern: [{ operator: 'regex', pattern: '^(feat|fix)/', negate: false }] }],
    ['latestRelease', ['o/r'], 'v0.2'],
    ['previewUrl', ['o/r', SHA], null],
    ['branchTip', ['o/r', 'main'], '7b5c3cc8be40ee161ae89a06bba6229da1032a0c'],
    ['branchHead', ['o/r', 'main'], '7b5c3cc8be40ee161ae89a06bba6229da1032a0c'],
    ['commit', ['o/r', SHA], { message: 'Sanitize for network graph', date: '2021-09-20T09:06:12.300+03:00' }],
    ['commitDate', ['o/r', SHA], '2021-09-20T09:06:12.300+03:00'],
    ['commitParents', ['o/r', SHA], ['ae1d9fb46aa2b07ee9836d49862ec4e2c46fbbba']],
    ['compareStatus', ['o/r', 'a', 'b', true], 'identical'],
    ['treeFiles', ['o/r', 'main'], ['files/whitespace', 'files/link']],
    ['treeLinks', ['o/r', SHA], { truncated: false, links: [['files/link', 'lnk1']] }],
    ['treeBlobs', ['o/r', SHA, 'Whitespace'], { truncated: false, blobs: [['files/whitespace', '7d70e02340bac451f281cecf0a980907974bd8be']] }],
    ['folderFiles', ['o/r', 'files'], ['whitespace', 'link']],
    ['rawFile', ['o/r', 'a/b.md'], 'text'],
    ['blobText', ['o/r', SHA], '../target'],
    ['pullRequests', ['o/r', { state: 'merged' }], [{ number: 1, title: 'test1', url: 'http://gitlab.example.com/my-group/my-project/merge_requests/1', headRefName: 'test1', headRefOid: '8888888888888888888888888888888888888888', isCrossRepository: true, labels: [{ name: 'Community contribution' }, { name: 'Manage' }], createdAt: '2017-04-29T08:46:00Z', closedAt: '2018-09-07T11:16:17.520Z' }]],
    ['pullRequest', ['o/r', 133], { number: 133, title: 'Manual job rules', url: 'https://gitlab.com/marcel.amirault/test-project/-/merge_requests/133', state: 'OPEN', author: { login: 'marcel.amirault' }, body: '', headRefName: 'manual-job-rules', headRefOid: 'e82eb4a098e32c796079ca3915e07487fc4db24c', baseRefName: 'main', isDraft: false, isCrossRepository: false, labels: [], mergeStateStatus: 'CLEAN', reviewDecision: '', autoMerge: false, createdAt: '2022-05-13T07:26:38.402Z', closedAt: null, mergedAt: null, mergeCommit: null }],
    ['pullRequestCommits', ['o/r', 133], ['6104942438c14ec7bd21c6cd5bd995272b3faff6', 'ed899a2f4b50b4370feeea94676502b42383c746']],
    ['closingIssues', ['o/r', 133], [{ repo: 'my-group/my-project', number: 6 }]],
    ['pullRequestState', ['o/r', 133], { state: 'open', merged: false }],
    ['testMerge', ['o/r', 133], { merge: '854a3a7a17acbcc0bbbea170986df1eb60435f34', head: 'e82eb4a098e32c796079ca3915e07487fc4db24c' }],
    ['pullRequestFiles', ['o/r', 133], ['README', 'VERSION']],
    ['commitVerifications', ['o/r', 133], ['true', 'true']],
    ['requestedReviewers', ['o/r', 133], { users: ['user1'], teams: [] }],
    ['reviews', ['o/r', 133, false], [{ author: 'root', association: 'NONE', body: '', at: '2016-06-09T01:45:21.720Z', url: 'https://gitlab.example.com/o/r/-/merge_requests/133', editors: [], state: 'APPROVED' }]],
    ['reviewComments', ['o/r', 133, false], [{ author: 'root', association: 'NONE', body: 'diff comment', at: '2018-03-04T09:17:22.520Z', url: 'https://gitlab.example.com/o/r/-/merge_requests/133#note_1128', editors: [], thread: '1128', bot: false, path: 'package.json', line: 27, commit: '4803c71e6b1833ca72b8b26ef2ecd5adc8a38031' }]],
    ['pullRequestComments', ['o/r', 133, false], [
      { author: 'root', association: 'NONE', body: 'discussion text', at: '2018-03-03T21:54:39.668Z', url: 'https://gitlab.example.com/o/r/-/merge_requests/133#note_1126', editors: [], thread: '1126' },
      { author: 'root', association: 'NONE', body: 'a single comment', at: '2018-03-04T09:17:22.520Z', url: 'https://gitlab.example.com/o/r/-/merge_requests/133#note_1128', editors: [], thread: '1128' },
      { author: 'root', association: 'NONE', body: 'reply to the discussion', at: '2018-03-04T13:38:02.127Z', url: 'https://gitlab.example.com/o/r/-/merge_requests/133#note_1129', editors: [], thread: '1126' },
    ]],
    ['pullRequestLabelEvents', ['o/r', 133, false], [{ event: 'labeled', label: 'cl:needs-human', at: '2018-08-20T13:38:20.077Z', by: null }, { event: 'unlabeled', label: 'cl:needs-human', at: '2018-08-21T14:38:20.077Z', by: 'alice' }]],
    ['runHeadRepository', ['o/r', 287], 'o/r'],
    ['activeWorkflows', ['o/r'], [1]],
    ['runJobs', ['o/r', 287], [
      { id: 6, name: 'rspec:other', conclusion: 'failure', startedAt: '2015-12-24T17:54:24.729Z', completedAt: '2015-12-24T17:54:24.921Z', steps: [] },
      { id: 7, name: 'teaspoon', conclusion: 'failure', startedAt: '2015-12-24T17:54:27.722Z', completedAt: '2015-12-24T17:54:27.895Z', steps: [{ name: 'script', conclusion: 'failure', startedAt: null, completedAt: null }] },
    ]],
    ['stoppedJobs', ['o/r', 287], []],
    ['jobLog', ['o/r', 6], 'log'],
    ['ownerRepositories', ['Diaspora'], [{ nameWithOwner: 'diaspora/diaspora-client', isArchived: false, isFork: false, viewerPermission: null }]],
    ['defaultBranch', ['o/r', ['a/b.md']], { name: 'main', head: { oid: 'ed899a2f4b50b4370feeea94676502b42383c746', state: 'PENDING', history: [{ oid: 'ed899a2f4b50b4370feeea94676502b42383c746', bot: false }, { oid: '6104942438c14ec7bd21c6cd5bd995272b3faff6', bot: false }] }, files: ['text'] }],
    ['defaultBranchHead', ['o/r'], '7b5c3cc8be40ee161ae89a06bba6229da1032a0c'],
    ['headFiles', ['o/r', [133]], [{ number: 133, head: 'e82eb4a098e32c796079ca3915e07487fc4db24c', files: ['README', 'VERSION'] }]],
  ];
  for (const [op, args, expected] of operations) assert.deepEqual(callOp(op, ...args), expected, op);

  assert.equal(callOp('comparedFiles', 'o/r', 'a', 'b')?.length, 1);
  assert.equal(callOp('openPullRequestList', 'o/r', 5)[0]!.changedFiles, 2);
  assert.equal(callOp('createPullRequest', 'o/r', 'topic', 'main', 'Title', 'Body'), 'http://gitlab.example.com/my-group/my-project/merge_requests/1');
  const listed = (full_path: string) => ({ ...API['projects'][0], path_with_namespace: `${full_path}/app`, namespace: { ...API['projects'][0].namespace, full_path } });
  assert.deepEqual(provider({ projects: ['group', 'Group/team/web', 'groups', 'other/group'].map(listed) }).on.ownerRepositories('group').map((r) => r.nameWithOwner), ['group/app', 'Group/team/web/app']);
  callOp('editPullRequestBody', 'o/r', 133, 'Body');
  callOp('mergePullRequest', 'o/r', 133, SHA);
  assert.deepEqual(callOp('mergeQueue', 'o/r', 133), { required: false, queued: false, removed: null });
  callOp('uploadPullRequestImages', 'o/r', 133, fileURLToPath(import.meta.url), []);
  assert.equal(callOp('mergeStack', 'o/r', 133, SHA), 'merged');
  assert.deepEqual(callOp('stackBelow', 'o/r', 133), []);
  assert.throws(() => callOp('stackPullRequest', 'o/r', 133, 134), /not on the branch of an open !133/);
  assert.throws(() => callOp('approvePullRequest', 'o/r', 133, SHA, ''), /approves no merge request/);
  assert.throws(() => callOp('dismissApprovals', 'o/r', 133, 'me', null), /approves no merge request/);
  for (const op of ['pageReads', 'projectFacts'] as const) assert.throws(() => callOp(op, []), /reads no p/, op);
  callOp('disableAutoMerge', 'o/r', 133);
  callOp('enqueuePullRequest', 'o/r', 133, SHA);
  callOp('dequeuePullRequest', 'o/r', 133);
  assert.equal(calls.some((c) => c.call === 'POST projects/o%2Fr/merge_requests/133/cancel_auto_merge'), true);
  assert.equal(callOp('pullRequestChecks', '133', 'o/r').length, 6);
  assert.deepEqual(callOp('reviewersAt', 'o/r', 133, '33e2ee8579fda5bc36accc9c6fbd0b4fefda9e30'), []);
  callOp('requestReviewers', 'o/r', 133, { users: ['john_smith'], teams: [] });
  assert.deepEqual(callOp('unresolvedThreads', 'o/r', 133)[2], { id: 'projects/o%2Fr/merge_requests/133/discussions/87805b7c09016a7058e91bdbe7b29d1f284a39e6', comment: '1128', bot: false, author: 'root', path: 'package.json', line: 27, outdated: true, url: 'https://gitlab.com/marcel.amirault/test-project/-/merge_requests/133#note_1128', body: 'diff comment', answeredBy: null });
  assert.equal(callOp('replyInThread', 'o/r', 133, 1126, 'Answer'), 'https://gitlab.com/marcel.amirault/test-project/-/merge_requests/133#note_9');
  callOp('resolveThread', 'projects/o%2Fr/merge_requests/133/discussions/6a9c1750b37d513a43987b574953fceb50b03ce7');
  assert.deepEqual(callOp('headRuns', 'o/r', SHA)[1], { id: 48, name: 'Build pipeline', path: '.gitlab-ci.yml', workflowId: 1, event: 'workflow_dispatch', status: 'queued', conclusion: null, attempt: 1, headSha: 'eb94b618fb5865b26e80fdd8ae531b7a63ad851a', headRepository: 'o/r', createdAt: '2016-08-12T10:06:04.561Z', updatedAt: '2016-08-12T10:09:56.223Z', url: 'https://example.com/foo/bar/pipelines/48' });
  assert.equal(callOp('branchRuns', 'o/r', 'main').length, 2);
  assert.equal(callOp('completedRuns', 'o/r', 'main').length, 2);
  callOp('rerunFailed', 'o/r', 287);
  assert.deepEqual(callOp('alerts', 'o/r', 'code-scanning'), []);
  assert.deepEqual([callOp('alertTool', 'o/r'), callOp('alertUpdates', 'o/r')], ['none', {}]);
  const [open] = callOp('openPullRequests', [{ repo: 'o/r', list: 1 }]);
  assert.deepEqual([open?.count, open?.head, open?.prs?.[0]?.mergeStateStatus, open?.prs?.[0]?.checks.length], [1, { oid: SHA, state: 'PENDING' }, 'BLOCKED', 6]);
  assert.equal(callOp('commitChecks', 'o/r', SHA).length, 6);
  assert.equal(callOp('checkDetails', 'o/r', SHA).length, 2);
  assert.equal(callOp('recentPullRequestChecks', 'o/r').length, 6);
  assert.equal(typeof callOp('pullRequestDigest', 'o/r', [133]), 'string');
  assert.ok(Array.isArray(callOp('triggerEvents', 'o/r', 'pr.conflicted', {}, '2026-01-01T00:00:00Z')));
  callOp('addPullRequestLabel', 'o/r', 133, 'cl:needs-human');
  assert.throws(() => callOp('removePullRequestLabel', 'o/r', 133, 'cl:needs-human'), /HTTP 404/);
  assert.equal(callOp('commentPullRequest', 'o/r', 133, 'Note'), 'https://gitlab.com/marcel.amirault/test-project/-/merge_requests/133#note_306');

  assert.equal(callOp('pullRequestDraftedAt', 'o/r', 133), '2018-08-21T14:38:00Z');
  callOp('setPullRequestDraft', 'o/r', 133, true);
  assert.ok(JSON.stringify(calls.at(-1)).includes('Draft: Manual job rules'));
  const drafted = provider({ [MR]: { ...API[MR], draft: true, title: 'Draft: [Draft] Manual job rules' }, 'PUT projects/:id/merge_requests/:n': {} });
  drafted.on.setPullRequestDraft('o/r', 133, false);
  assert.ok(/[^\]] ?"?Manual job rules/.test(JSON.stringify(drafted.calls.at(-1))) && !/draft/i.test(JSON.stringify(drafted.calls.at(-1))), JSON.stringify(drafted.calls.at(-1)));

  callOp('reviewPullRequest', 'o/r', 133, 'a'.repeat(40), 'Two findings', [{ path: 'src/a.ts', line: 3, body: 'broken' }]);
  assert.ok(JSON.stringify(calls.at(-1)).includes('src/a.ts:3'));

  // main is protected here, so only its force push is offered; an unprotected branch gets one protection for all three rules.
  assert.deepEqual(callOp('ruleOffer', 'o/r', 'force', { branch: 'main', tag: null }), { change: { method: 'PATCH', path: 'projects/o%2Fr/protected_branches/main', body: { allow_force_push: false } } });
  assert.ok('why' in callOp('ruleOffer', 'o/r', 'pull', { branch: 'main', tag: null }));
  const bare = provider({ 'projects/:id/protected_branches': [] });
  for (const rule of ['pull', 'force', 'deletion'] as const) assert.deepEqual(bare.on.ruleOffer('o/r', rule, { branch: 'main', tag: null }), { change: { method: 'POST', path: 'projects/o%2Fr/protected_branches', body: { name: 'main', push_access_level: 0, merge_access_level: 40, allow_force_push: false } } });
  assert.deepEqual(callOp('ruleOffer', 'o/r', 'tagUpdate', { branch: 'main', tag: 'v1.2' }), { change: { method: 'POST', path: 'projects/o%2Fr/protected_tags', body: { name: 'v*.*', create_access_level: 40 } } });
  const ruled = provider({ 'PUT projects/:id': {} });
  exercised.add('applyRuleChange');
  ruled.on.applyRuleChange('o/r', { method: 'PUT', path: 'projects/o%2Fr', body: { only_allow_merge_if_pipeline_succeeds: true } });
  assert.match(JSON.stringify(ruled.calls), /PUT projects\/o%2Fr.*only_allow_merge_if_pipeline_succeeds/);
  assert.throws(() => ruled.on.applyRuleChange('o/r', { method: 'PUT', path: 'projects/o%2Fr2', body: {} }), /refused/);
  assert.equal(callOp('identity', 'o/r', true), null);

  // Verify every single operation on the provider was exercised.
  const missing = Object.keys(on).filter((k) => !exercised.has(k));
  assert.deepEqual(missing, []);
  // Keyset pagination on repository/tree.
  assert.equal(calls.some((c) => c.call.includes('/repository/tree?') && c.call.includes('pagination=keyset')), true);
});

test('gitlab pagination & missing resources: fetches multiple pages up to limit, handles 404 branchHead and unsigned commits', () => {
  const mr = API['projects/:id/merge_requests'][0];
  const { on, calls } = provider({
    'projects/:id/merge_requests': (ep: string) => {
      const page = Number(new URLSearchParams(ep.split('?')[1]).get('page') ?? 1);
      if (page === 1) return Array.from({ length: 100 }, (_, i) => ({ ...mr, iid: i + 1 }));
      if (page === 2) return [{ ...mr, iid: 101 }, { ...mr, iid: 102 }];
      return [];
    },
    'projects/:id/repository/branches/:ref': failed(404),
    'projects/:id/repository/commits/:ref/signature': failed(404),
  });
  const listed = on.pullRequests('o/r', { state: 'all', limit: 101 });
  assert.equal(listed.length, 101);
  assert.equal(listed[100]!.number, 101);
  assert.equal(calls.filter((c) => c.call.includes('merge_requests?')).length, 2);
  assert.equal(on.branchHead('o/r', 'missing'), null);
  assert.deepEqual(on.commitVerifications('o/r', 133), ['false', 'false']);
});

test('gitlab merge: pinned to the head, squashed and never left to auto-merge, and reads auto_merge flag', () => {
  const { on, calls } = provider(changed(MR, { auto_merge: true, merge_when_pipeline_succeeds: false }));
  assert.equal(on.pullRequest('o/r', 133).autoMerge, true);
  on.mergePullRequest('o/r', 133, SHA);
  assert.deepEqual(calls.at(-1), { call: 'PUT projects/o%2Fr/merge_requests/133/merge', body: { sha: SHA, squash: true } });
});

test('gitlab auto-merge off: cancelled where the merge request has one, and nothing sent where it has none, which GitLab answers with 409', () => {
  const cancel = 'POST projects/:id/merge_requests/:n/cancel_auto_merge';
  const none = provider({ ...changed(MR, { auto_merge: false, merge_when_pipeline_succeeds: false }), [cancel]: failed(409) });
  none.on.disableAutoMerge('o/r', 133);
  const one = provider(changed(MR, { auto_merge: true, merge_when_pipeline_succeeds: false }));
  one.on.disableAutoMerge('o/r', 133);
  assert.equal(one.calls.at(-1)!.call, 'POST projects/o%2Fr/merge_requests/133/cancel_auto_merge');
});

test('gitlab calls: one token serves an instance below a subpath on a port of its own, and an unchanged answer is not read again', () => {
  Object.assign(process.env, { GITLAB_HOST: 'https://git.example.com:8443', GITLAB_SUBFOLDER: 'gitlab' });
  const sent: unknown[][] = [];
  const on = gitlab((args, input) => {
    const { headers } = JSON.parse(input!);
    sent.push([...args, headers['PRIVATE-TOKEN'], headers['If-None-Match']]);
    if (headers['If-None-Match'] === 'W/"v1"') return answer('', 304);
    return answer(API[args[1]!.includes('/commits') ? `${MR}/commits` : MR], 200, { ETag: 'W/"v1"' });
  });
  const at = 'https://git.example.com:8443/gitlab/api/v4/projects/o%2Fr/merge_requests/133';
  for (let i = 0; i < 2; i++) {
    assert.equal(on.pullRequest('o/r', 133).title, 'Manual job rules');
    assert.deepEqual(on.pullRequestCommits('o/r', 133), ['6104942438c14ec7bd21c6cd5bd995272b3faff6', 'ed899a2f4b50b4370feeea94676502b42383c746']);
  }
  assert.deepEqual(sent, [
    ['GET', at, 'invented', undefined], ['GET', `${at}/commits?per_page=100`, 'invented', undefined],
    ['GET', at, 'invented', 'W/"v1"'], ['GET', `${at}/commits?per_page=100`, 'invented', 'W/"v1"'],
  ]);
});

test('gitlab injection guards: resolveThread and mrAt refuse crafted paths and flags', () => {
  const { on } = provider();
  for (const bad of [
    'projects/o%2Fr/merge_requests/1/merge',
    '--hostname=evil.example',
    'projects/o%2Fr/merge_requests/1/discussions/../../merge',
    'projects/o%2Fr%2e%2e/merge_requests/1/discussions/abc123',
  ]) assert.throws(() => on.resolveThread(bad), /invalid GitLab discussion thread id/);
  assert.throws(() => on.pullRequestState('o/r', '1/merge'), /invalid merge request number/);
  assert.throws(() => on.pullRequestState('o/r', '../1'), /invalid merge request number/);
});

test('gitlab pull request labels and notes: a merge request takes them by its own iid, never the issue of that number', () => {
  const { on, calls } = provider({ ...changed(MR, { labels: ['CL:Needs-Human'] }), 'PUT projects/:id/merge_requests/:n': {}, [`POST ${MR}/notes`]: { id: 306 } });
  on.addPullRequestLabel('o/r', 133, 'cl:needs-human');
  on.removePullRequestLabel('o/r', 133, 'cl:needs-human');
  assert.throws(() => on.removePullRequestLabel('o/r', 133, 'absent'), /HTTP 404/);
  assert.equal(on.commentPullRequest('o/r', 133, '/close'), 'https://gitlab.com/marcel.amirault/test-project/-/merge_requests/133#note_306');
  assert.deepEqual(calls.filter((c) => c.body), [
    { call: 'PUT projects/o%2Fr/merge_requests/133', body: { add_labels: 'cl:needs-human' } },
    { call: 'PUT projects/o%2Fr/merge_requests/133', body: { remove_labels: 'CL:Needs-Human' } },
    { call: 'POST projects/o%2Fr/merge_requests/133/notes', body: { body: '\\/close' } },
  ]);
});

test('gitlab texts: no line of a description or reply runs as a quick action, and an escaped line is not escaped again', () => {
  const { on, calls } = provider({ 'PUT projects/:id/merge_requests/:n': {}, [`POST ${MR}/discussions/:n/notes`]: { id: 9 } });
  on.editPullRequestBody('o/r', 133, 'Text\n/merge\n  /approve\nsee /etc/hosts');
  on.createPullRequest('o/r', 'topic', 'feat/lower', 'Title', '/label ~"owner"');
  assert.equal(on.replyInThread('o/r', 133, 1126, '/close'), 'https://gitlab.com/marcel.amirault/test-project/-/merge_requests/133#note_9');
  assert.deepEqual(calls.flatMap(({ body }) => (body ? [body] : [])), [
    { description: 'Text\n\\/merge\n  \\/approve\nsee /etc/hosts' },
    { source_branch: 'topic', target_branch: 'feat/lower', title: 'Title', description: '\\/label ~"owner"' },
    { body: '\\/close' },
  ]);
  assert.equal(inert('a\n\\/merge'), 'a\n\\/merge');
});

test('gitlab comparison: a file\'s patch and added lines, and none at all where GitLab cut the comparison short', () => {
  const at = 'projects/:id/repository/compare';
  const [file] = provider().on.comparedFiles('o/r', 'a', 'b') ?? [];
  assert.deepEqual([file?.path, file?.status, file?.previousPath, file?.additions, file?.patch?.startsWith('@@ -24,8 +24,10 @@')], ['files/js/application.js', 'modified', null, 4, true]);
  assert.equal(provider(changed(at, { compare_timeout: true })).on.comparedFiles('o/r', 'a', 'b'), null);
  const [large] = provider(changed(at, { diffs: [{ ...API[at].diffs[0], diff: '', too_large: true }] })).on.comparedFiles('o/r', 'a', 'b') ?? [];
  assert.equal(large?.patch, null);
});

test('gitlab merge state: only a mergeable merge request is clean, and one GitLab cannot merge has no test merge', () => {
  for (const [status, state] of [['mergeable', 'CLEAN'], ['not_approved', 'BLOCKED'], ['discussions_not_resolved', 'BLOCKED'], ['conflict', 'DIRTY'], ['need_rebase', 'BEHIND'], ['checking', 'UNKNOWN'], ['a_new_status', 'BLOCKED']]) {
    assert.equal(provider(changed(MR, { detailed_merge_status: status })).on.pullRequest('o/r', 133).mergeStateStatus, state, status);
  }
  assert.equal(provider({ [`${MR}/merge_ref`]: failed(400) }).on.testMerge('o/r', 133).merge, '');
  assert.throws(() => provider({ [`${MR}/merge_ref`]: failed(500) }).on.testMerge('o/r', 133), /HTTP 500/);
});

test('gitlab checks: a job counts once (deduping both /-/jobs/ and /builds/), a status that failed and then passed counts as passed, an allowed failure is neutral, and a blocking manual job needs an action', () => {
  const [job] = API['projects/:id/pipelines/:n/jobs'];
  const [status] = API['projects/:id/repository/commits/:ref/statuses'];
  const [pipeline] = API['projects/:id/pipelines'];
  const { on } = provider({
    'projects/:id/pipelines': [pipeline, { ...pipeline, id: 46 }],
    'projects/:id/pipelines/:n/jobs': [{ ...job, allow_failure: true }, { ...job, id: 8, name: 'deploy', status: 'manual' }],
    // With all=true GitLab lists a status another one replaced too.
    'projects/:id/repository/commits/:ref/statuses': (ep: string) => [
      ...(ep.includes('all=true') ? [{ ...status, name: 'external', status: 'failed', target_url: 'https://ci.example.com/1' }] : []),
      { ...status, name: 'rspec:other', target_url: 'https://gitlab.example.com/o/r/-/jobs/6' },
      { ...status, name: 'rspec:legacy', target_url: 'https://gitlab.example.com/o/r/builds/7' },
      { ...status, name: 'external', status: 'success', description: '2 warnings', target_url: 'https://ci.example.com/1' },
    ],
  });
  assert.deepEqual(on.commitChecks('o/r', SHA).map((c) => [c.name, c.workflow, c.conclusion, c.runId]), [['rspec:other', 'Build pipeline', 'NEUTRAL', 47], ['deploy', 'Build pipeline', 'ACTION_REQUIRED', 47], ['external', null, 'SUCCESS', null]]);
  assert.deepEqual(on.checkDetails('o/r', SHA).map((c) => [c.name, c.conclusion, c.title, c.url]), [['external', 'SUCCESS', '2 warnings', 'https://ci.example.com/1']]);
});

test('gitlab reviews: an approval stands only for a head GitLab saw before it', () => {
  const HEAD = '33e2ee8579fda5bc36accc9c6fbd0b4fefda9e30';
  const approvals = (at: string) => provider(changed(`${MR}/approvals`, { approved_by: [{ user: { id: 1, username: 'root' }, approved_at: at }] })).on;
  assert.deepEqual(approvals('2016-07-26T14:44:00Z').reviewersAt('o/r', 133, HEAD), []);
  assert.deepEqual(approvals('2016-07-26T14:45:00Z').reviewersAt('o/r', 133, HEAD), ['root']);
  assert.deepEqual(approvals('2016-07-26T14:45:00Z').reviewersAt('o/r', 133, SHA), []);
});

test('gitlab runs: a fork\'s merge request pipeline belongs to the fork, and a retry raises the attempt', () => {
  const [job] = API['projects/:id/pipelines/:n/jobs'];
  const { on } = provider({
    'projects/:id/pipelines': [{ ...API['projects/:id/pipelines'][0], ref: 'refs/merge-requests/133/head', source: 'merge_request_event', status: 'failed' }],
    'projects/:id/pipelines/:n/jobs': [job, { ...job, id: 9 }],
    ...changed(MR, { source_project_id: 7 }),
  });
  assert.deepEqual(on.headRuns('o/r', SHA).map((r) => [r.event, r.status, r.conclusion, r.attempt, r.headRepository]), [['pull_request', 'completed', 'failure', 2, 'diaspora/diaspora-project-site']]);
});

test('gitlab stoppedJobs: the failure reason of a job that never started tells a wait for a runner that ran out from one no runner takes, and a cancelled job counts as a person\'s', () => {
  const [job] = API['projects/:id/pipelines/:n/jobs'];
  const lost = { ...job, started_at: null, finished_at: '2026-12-22T18:00:00Z', allow_failure: false, status: 'failed' };
  const { on } = provider({ 'projects/:id/pipelines/:n/jobs': [
    { ...lost, name: 'mac', failure_reason: 'stuck_or_timeout_failure' },
    { ...lost, name: 'gpu', failure_reason: 'no_matching_runner' },
    { ...lost, name: 'began', started_at: '2026-12-22T17:59:00Z', failure_reason: 'stuck_or_timeout_failure' },
    { ...lost, name: 'may fail', allow_failure: true, failure_reason: 'stuck_or_timeout_failure' },
    { ...lost, name: 'test', failure_reason: 'script_failure' },
    { ...lost, name: 'ended', status: 'canceled', failure_reason: undefined },
  ] });
  assert.deepEqual(on.stoppedJobs('o/r', 287), [
    { name: 'mac', endedAt: '2026-12-22T18:00:00Z', by: 'runner', why: 'no runner was free' },
    { name: 'gpu', endedAt: '2026-12-22T18:00:00Z', by: 'blocked', why: 'no runner matches its tags' },
    { name: 'ended', endedAt: '2026-12-22T18:00:00Z', by: 'person', why: 'it was cancelled' },
  ]);
});

test('gitlab alerts: none on Community Edition or without access, and with Ultimate the open findings of every page that the default branch still has', () => {
  const at = 'POST graphql';
  // Community Edition's answer: its schema has no such field.
  const lacking = { errors: [{ message: "Field 'vulnerabilities' doesn't exist on type 'Project'", extensions: { code: 'undefinedField', typeName: 'Project', fieldName: 'vulnerabilities' } }, { message: 'Variable $after is declared by anonymous query but not used', extensions: { code: 'variableNotUsed', variableName: 'after' } }] };
  for (const none of [lacking, { data: { project: null } }, failed(403)]) assert.deepEqual(provider({ [at]: none }).on.alerts('o/r', 'code-scanning'), []);
  assert.throws(() => provider({ [at]: failed(500) }).on.alerts('o/r', 'code-scanning'), /HTTP 500/);
  assert.throws(() => provider({ [at]: { errors: [{ message: 'Timeout on Project.vulnerabilities' }] } }).on.alerts('o/r', 'code-scanning'), /Timeout/);
  const finding = (id: number, severity: string, location: object | null, resolvedOnDefaultBranch = false) => ({ id: `gid://gitlab/Vulnerability/${id}`, severity, scanner: location && { name: 'Gemnasium' }, resolvedOnDefaultBranch, location });
  const page = (nodes: object[], endCursor: string | null) => ({ data: { project: { vulnerabilities: { pageInfo: { hasNextPage: endCursor !== null, endCursor }, nodes } } } });
  const { on, calls } = provider({
    [at]: (_: string, body: string) => (JSON.parse(body).variables.after === null
      ? page([finding(12, 'HIGH', { file: 'yarn.lock', dependency: { package: { name: 'lodash' } } }), finding(13, 'HIGH', {}, true)], 'next')
      : page([finding(14, 'UNKNOWN', null)], null)),
  });
  assert.deepEqual(on.alerts('o/r', 'dependabot'), [
    { number: 12, severity: 'high', ecosystem: null, package: 'lodash', manifest: 'yarn.lock', patched: null, tool: 'Gemnasium', createdAt: null },
    { number: 14, severity: null, ecosystem: null, package: null, manifest: null, patched: null, tool: null, createdAt: null },
  ]);
  assert.deepEqual(calls.map((c) => c.body.variables), [{ path: 'o/r', after: null }, { path: 'o/r', after: 'next' }]);
});

test('gitlab merge trains: a project with one requires the queue; a car in the train is queued, a removal note is the reason and the newest train pipeline its commit, and enqueue adds the merge request pinned by sha', () => {
  const at = 'projects/:id';
  const car = 'projects/:id/merge_trains/merge_requests/:n';
  assert.deepEqual(provider().on.mergeQueue('o/r', 133), { required: false, queued: false, removed: null });
  const base = changed(at, { merge_trains_enabled: true });
  // Newest first: a person's comment that quotes the text is no reason.
  const notes = [{ id: 2, system: false, body: 'removed this merge request from the merge train' }, { id: 1, system: true, body: 'removed this merge request from the merge train because the pipeline failed', created_at: '2026-12-22T10:00:00Z' }];
  const pipelines = [{ id: 3, ref: 'refs/merge-requests/133/head', sha: SHA }, { id: 2, ref: 'refs/merge-requests/133/train', sha: 'd'.repeat(40) }, { id: 1, ref: 'refs/merge-requests/133/train', sha: 'c'.repeat(40) }];
  const out = provider({ ...base, [car]: failed(404), 'projects/:id/merge_requests/:n/notes': notes, 'projects/:id/merge_requests/:n/pipelines': pipelines }).on.mergeQueue('o/r', 133);
  assert.deepEqual(out, { required: true, queued: false, removed: { reason: 'removed this merge request from the merge train because the pipeline failed', at: '2026-12-22T10:00:00Z', commit: 'd'.repeat(40) } });
  for (const status of ['idle', 'merging']) assert.deepEqual(provider({ ...base, [car]: { status } }).on.mergeQueue('o/r', 133), { required: true, queued: true, removed: null }, status);
  // The add itself answers whatever it likes; the car read after it says whether the merge request is in the train.
  assert.equal(provider({ ...base, [`POST ${car}`]: {}, [car]: failed(404) }).on.enqueuePullRequest('o/r', 133, SHA), null);
  assert.equal(provider({ ...base, [`POST ${car}`]: {}, [car]: { status: 'complete' } }).on.enqueuePullRequest('o/r', 133, SHA), null);
  assert.throws(() => provider(base).on.enqueuePullRequest('o/r', '133/../1' as unknown as number, SHA), /invalid merge request number/);
  const { on, calls } = provider({ ...base, [`POST ${car}`]: [{ id: 267 }], [car]: { status: 'idle' } });
  assert.equal(on.enqueuePullRequest('o/r', 133, SHA), API[MR].sha);
  assert.deepEqual(calls[0]!.body, { sha: SHA, squash: true });
  assert.match(calls[0]!.call, /^POST projects\/.*\/merge_trains\/merge_requests\/133/);
  on.dequeuePullRequest('o/r', 133);
  assert.match(calls.at(-1)!.call, /^POST projects\/.*\/merge_requests\/133\/cancel_auto_merge/);
  assert.deepEqual(provider({ ...base, 'projects/:id/protected_branches': [], 'projects/:id/approval_rules': [], 'projects/:id/push_rule': failed(404) }).on.branchRules('o/r', 'main').queue, { kind: 'train', method: null, groupSize: null, timeoutMinutes: null });
});

test('gitlab stack: a part on an open merge request has that one delete its branch as it merges, one on a merged branch is retargeted, and any other is refused with nothing written', () => {
  const lower = { ...API[MR], iid: 4, source_branch: 'a', target_branch: 'main', force_remove_source_branch: false }, part = { ...API[MR], iid: 5, source_branch: 'b', target_branch: 'a' };
  const stack = (below: object, on: object, after: object = {}) => {
    const p = provider({ [MR]: (e: string) => (e.endsWith('/4') ? { ...lower, ...below } : { ...part, ...on }), [`PUT ${MR}`]: { ...lower, ...below, ...after } });
    return { link: () => p.on.stackPullRequest('o/r', 4, 5), written: () => p.calls.filter((c) => c.call.startsWith('PUT ')) };
  };
  const removes = { call: 'PUT projects/o%2Fr/merge_requests/4', body: { remove_source_branch: true } }, retargets = { call: 'PUT projects/o%2Fr/merge_requests/5', body: { target_branch: 'main' } };
  const linked: [string, object, object, object, object[]][] = [
    ['open', {}, {}, {}, [removes]],
    ['open, deletes its branch already', { force_remove_source_branch: true }, {}, {}, []],
    ['merged, its branch kept', { state: 'merged' }, {}, {}, [retargets]],
    ['merged while it is linked', {}, {}, { state: 'merged' }, [removes, retargets]],
    ['merged and retargeted', { state: 'merged' }, { target_branch: 'main' }, {}, []],
  ];
  for (const [name, below, on, after, expected] of linked) {
    const { link, written } = stack(below, on, after);
    link();
    assert.deepEqual(written(), expected, name);
  }
  const refused: [object, object][] = [[{ state: 'closed' }, {}], [{}, { target_branch: 'other' }], [{ source_project_id: 1 }, {}]];
  for (const [below, on] of refused) {
    const { link, written } = stack(below, on);
    assert.throws(link, /not on the branch of an open !4/);
    assert.deepEqual(written(), []);
  }
});

test('gitlab stack merge: only the bottom part merges, pinned to its head, by the train where the project has one, and its branch goes along only where a merge request is on it', () => {
  const car = 'projects/:id/merge_trains/merge_requests/:n', head = 'e82eb4a098e32c796079ca3915e07487fc4db24c', at = 'projects/o%2Fr/merge_requests/133';
  const merge = ({ mr = {}, above = [], train = false, entry = { status: 'idle' } }: { mr?: object; above?: object[]; train?: boolean; entry?: unknown }) => {
    const p = provider({
      ...changed('projects/:id', { merge_trains_enabled: train }), ...changed(MR, { source_branch: 'a', force_remove_source_branch: false, ...mr }),
      'projects/:id/merge_requests': (e: string) => { assert.match(e, /state=opened&target_branch=a&/); return above; },
      [`PUT ${MR}`]: API[MR], [`POST ${car}`]: {}, [car]: entry,
    });
    return { land: () => p.on.mergeStack('o/r', 133, head), written: () => p.calls.filter((c) => /^(PUT|POST) /.test(c.call)) };
  };
  const removes = { call: `PUT ${at}`, body: { remove_source_branch: true } }, merges = { call: `PUT ${at}/merge`, body: { sha: head, squash: true } }, joins = { call: 'POST projects/o%2Fr/merge_trains/merge_requests/133', body: { sha: head, squash: true } };
  const landed: [Parameters<typeof merge>[0], string, object[]][] = [
    [{ above: [API[MR]] }, 'merged', [removes, merges]],
    [{}, 'merged', [merges]],
    [{ above: [API[MR]], train: true }, 'queued', [removes, joins]],
  ];
  for (const [on, result, expected] of landed) {
    const { land, written } = merge(on);
    assert.equal(land(), result);
    assert.deepEqual(written(), expected);
  }
  const upper = merge({ mr: { target_branch: 'lower' }, above: [API[MR]] });
  assert.throws(upper.land, /goes into lower, not the default branch/);
  assert.deepEqual(upper.written(), []);
  assert.throws(merge({ train: true, entry: failed(404) }).land, /gave no entry/);
  assert.throws(merge({ train: true, mr: { sha: SHA } }).land, /its head was 6104942/);
});

test('gitlab stack: a merge request is in one with an open one on its branch or below it, never by a fork\'s branch of the same name or one of the default branch', () => {
  const mr = { ...API[MR], iid: 133, source_branch: 'a', target_branch: 'main' }, fork = { source_project_id: 1 };
  const below = (own: object, open: { iid: number; source_branch: string; target_branch: string; source_project_id?: number }[]) => provider({
    ...changed('projects/:id', { default_branch: 'main' }), [MR]: { ...mr, ...own },
    'projects/:id/merge_requests': (e: string) => { const [, side, name] = /&(source_branch|target_branch)=([^&]+)/.exec(e)!; return open.map((o) => ({ ...API[MR], ...o })).filter((o) => o[side as 'source_branch'] === name); },
  }).on.stackBelow('o/r', 133);
  const upper = { iid: 5, source_branch: 'b', target_branch: 'a' }, release = { iid: 6, source_branch: 'main', target_branch: 'release' };
  assert.deepEqual(below({}, [upper]), []);
  assert.deepEqual(below({ target_branch: 'low' }, [{ iid: 4, source_branch: 'low', target_branch: 'main' }]), [4]);
  assert.equal(below({}, [release]), null);
  assert.equal(below({ ...fork, source_branch: 'main' }, [{ iid: 133, source_branch: 'main', target_branch: 'main' }]), null);
  assert.equal(below({ target_branch: 'low' }, [{ iid: 4, source_branch: 'low', target_branch: 'main', ...fork }]), null);
});

test('gitlab up-to-date branch: the fast-forward and semi-linear merge methods ask for one, the merge commit method does not', () => {
  for (const [method, upToDate] of [['merge', false], ['rebase_merge', true], ['ff', true]] as const) {
    assert.equal(provider({ ...changed('projects/:id', { merge_method: method }), 'projects/:id/protected_branches': [], 'projects/:id/approval_rules': [], 'projects/:id/push_rule': failed(404) }).on.branchRules('o/r', 'main').upToDate, upToDate, method);
  }
});

test('gitlab permission: URL-encodes valid logins, returns none for unknown users, and rejects empty or unsafe logins without asking GitLab', () => {
  const { on, calls } = provider({
    users: (ep: string) => (ep === 'users?username=marcel.amirault' ? [{ id: 1, username: 'marcel.amirault' }] : []),
  });
  assert.equal(on.permission('o/r', 'alice+dev@example.com'), 'none');
  assert.equal(on.permission('o/r', 'marcel.amirault'), 'write');
  assert.deepEqual(
    calls.filter((c) => c.call.startsWith('users?')).map((c) => c.call),
    ['users?username=alice%2Bdev%40example.com', 'users?username=marcel.amirault'],
  );

  const refusing = gitlab((args) => { throw new Error(`unexpected request: ${args.join(' ')}`); });
  for (const bad of ['', '.', '..', '../admin', 'alice?admin=true', 'alice&x=1', 'alice\n', '-flag']) {
    assert.equal(refusing.permission('o/r', bad), 'none', JSON.stringify(bad));
  }
});

test('gitlab pull request texts: merge request 7\'s notes and label events are read from the merge request, never from issue 7', () => {
  const { on, calls } = provider({ [`${MR}/resource_label_events`]: [] });
  on.pullRequestComments('o/r', 7, true);
  on.pullRequestLabelEvents('o/r', 7, true);
  const read = calls.map((c) => c.call.split('?')[0]!);
  assert.ok(read.includes('projects/o%2Fr/merge_requests/7/discussions') && read.includes('projects/o%2Fr/merge_requests/7/resource_label_events'), read.join('\n'));
  assert.ok(!read.some((c) => c.includes('/issues/')), read.join('\n'));
});

test('gitlab required reviewers: the code owner groups of a branch that requires code owner approval, by the paths of each CODEOWNERS entry', () => {
  const protectedBranch = 'projects/:id/protected_branches';
  const CODEOWNERS = [
    '# owners', '* @acme/devs', '[Security] @acme/sec @alice', '/src/auth/ @acme/sec', 'docs/ @alice', '^[Optional] @acme/opt', 'tmp/ @acme/opt',
    '[Ops][2] @acme/ops', 'infra/main.tf', '!infra/old/',
  ].join('\n');
  const changes = (required = true) => ({
    [protectedBranch]: [{ name: 'ma*', push_access_levels: [], allow_force_push: false, code_owner_approval_required: required }],
    'projects/:id/approval_rules': failed(404), 'projects/:id/push_rule': failed(404),
    'projects/:id/repository/files/CODEOWNERS/raw': CODEOWNERS,
    'groups/acme%2Fdevs': { id: 11 }, 'groups/acme%2Fsec': { id: 12 }, 'groups/acme%2Fops': { id: 13 }, 'groups/alice': failed(404),
  });
  assert.deepEqual(provider(changes()).on.branchRules('o/r', 'main').requiredReviewers, [
    { patterns: ['**/*', '**/*/**'], team: 11 },
    { patterns: ['src/auth/**'], team: 12 },
    { patterns: ['**/infra/main.tf', '**/infra/main.tf/**'], team: 13 },
  ]);
  assert.deepEqual(provider(changes(false)).on.branchRules('o/r', 'main').requiredReviewers, []);
  assert.throws(() => provider({ [protectedBranch]: failed(500) }).on.branchRules('o/r', 'main').requiredReviewers, /HTTP 500/);
});

test('gitlab reviews: a change request is dated by its system note, not by when the reviewer was added', () => {
  const note = (id: number, at: string, username: string) => ({ id: `d${id}`, notes: [{ id, type: null, body: 'requested changes', author: { id: 1, username }, created_at: at, system: true, resolvable: false }] });
  const { on } = provider({
    [`${MR}/approvals`]: { approved_by: [] },
    [`${MR}/reviewers`]: [{ user: { id: 1, username: 'root' }, state: 'requested_changes', created_at: '2016-07-01T00:00:00Z' }],
    [`${MR}/discussions`]: [note(1, '2016-07-02T00:00:00Z', 'root'), note(2, '2016-07-05T00:00:00Z', 'root'), note(3, '2016-07-06T00:00:00Z', 'other')],
  });
  // Added on 07-01, a push on 07-03, the change request after it.
  const afterPush = on.reviews('o/r', 133, false).filter((r) => Date.parse(r.at) > Date.parse('2016-07-03T00:00:00Z'));
  assert.deepEqual(afterPush.map((r) => [r.state, r.at]), [['CHANGES_REQUESTED', '2016-07-05T00:00:00Z']]);
});

test('gitlab comment editors: a merge request note changed since it was created lists an unknown editor', () => {
  const note = (id: number, updated_at: string, type: string | null) => ({ id: `d${id}`, notes: [{ id, type, body: 'text', author: { id: 1, username: 'root' }, created_at: '2016-07-01T00:00:00Z', updated_at, system: false, resolvable: false }] });
  const { on } = provider({ [`${MR}/discussions`]: [note(1, '2016-07-01T00:00:00Z', null), note(2, '2016-07-02T00:00:00Z', null), note(3, '2016-07-02T00:00:00Z', 'DiffNote')] });
  const unknown = [{ author: null, association: 'NONE' }];
  assert.deepEqual(on.pullRequestComments('o/r', 133, false).map((c) => c.editors), [[], unknown]);
  assert.deepEqual(on.reviewComments('o/r', 133, false).map((c) => c.editors), [unknown]);
});

test('gitlab: a picture goes through the project uploads, and the description links the path answered', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'gitlab-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'body.md'), '![After](a.png)');
  writeFileSync(join(dir, 'a.png'), 'pixels');
  // The example answer of https://docs.gitlab.com/api/project_markdown_uploads/.
  const upload = (url: string) => {
    const sent: unknown[] = [], uploads: string[] = [];
    const on = gitlab((args, input) => {
      const { headers, body, base64 } = JSON.parse(input!);
      if (base64 === undefined) sent.push(JSON.parse(body));
      else uploads.push(args.join(' '), headers['Content-Type'].split(';')[0], Buffer.from(base64, 'base64').toString().split('\r\n').slice(1, -2).join('\n'));
      return answer(base64 === undefined ? {} : { id: 5, alt: 'dk', url, full_path: `/-/project/1234${url}`, markdown: `![dk](${url})` });
    });
    return { sent, uploads, send: () => on.uploadPullRequestImages('o/r', 133, join(dir, 'body.md'), [join(dir, 'a.png')]) };
  };
  const good = upload('/uploads/66dbcd21ec5d24ed6ea225176098d52b/dk.png');
  good.send();
  assert.deepEqual(good.uploads, ['POST https://gitlab.example.com/api/v4/projects/o%2Fr/uploads', 'multipart/form-data', 'Content-Disposition: form-data; name="file"; filename="a.png"\nContent-Type: application/octet-stream\n\npixels']);
  assert.deepEqual(good.sent, [{ description: '![After](/uploads/66dbcd21ec5d24ed6ea225176098d52b/dk.png)' }]);
  for (const url of ['//evil.example/uploads/66db/dk.png', 'https://evil.example/uploads/66db/dk.png', '/uploads/66db/../../x']) {
    const bad = upload(url);
    assert.throws(bad.send, /no upload of the project/);
    assert.deepEqual(bad.sent, [{ description: '![After](a.png)' }]);
  }
});

test('gitlab branch rules: a refused read of the approval rules is named unread only where the project\'s tier has them', () => {
  const { approvals_before_merge: _, ...free } = API['projects/:id'];
  const read = (project: object, status: number) => {
    const { approvals, unread } = provider({ 'projects/:id': project, 'projects/:id/approval_rules': failed(status), 'projects/:id/push_rule': failed(404) }).on.branchRules('o/r', 'main');
    return [approvals, unread.includes('approval rules')];
  };
  const premium = { ...free, approvals_before_merge: 0 };
  assert.deepEqual([read(premium, 403), read(premium, 404), read(free, 403)], [[0, true], [0, false], [0, false]]);
});

test('gitlab previewUrl: the newest deployment of the commit with an https address, of the successful ones alone', () => {
  const deployment = (sha: string, external_url: string | null) => ({ sha, status: 'success', environment: { id: 9, name: 'review', external_url } });
  const { on, calls } = provider({ 'projects/:id/deployments': [
    deployment('a91957a858320c0e17f3a0eca7cfacbff50ea29a', 'https://other.example.com'), deployment(SHA, null), deployment(SHA, 'http://plain.example.com'),
    deployment(SHA, 'https://new.example.com/app'), deployment(SHA, 'https://old.example.com'),
  ] });
  assert.equal(on.previewUrl('o/r', SHA), 'https://new.example.com/app');
  assert.equal(on.previewUrl('o/r', 'b'.repeat(40)), null);
  assert.match(calls[0]!.call, /\/deployments\?status=success&order_by=id&sort=desc&/);
});
