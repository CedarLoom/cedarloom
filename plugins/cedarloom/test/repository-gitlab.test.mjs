import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, test } from 'node:test';
import { gitlab, gitlabLinks } from '../providers/repository/gitlab.mts';

// The example response of each operation in GitLab's API docs (https://docs.gitlab.com/api/rest/), by its path.
const API = JSON.parse(readFileSync(new URL('./fixtures/gitlab/api.json', import.meta.url), 'utf8'));
const route = (endpoint) => endpoint.split('?')[0].replace(/^projects\/[^/]+/, 'projects/:id').replace(/^groups\/[^/]+(?=\/)/, 'groups/:id').replace(/(commits|branches)\/[^/]+/, '$1/:ref').replace(/\/\d+(?=\/|$)/g, '/:n');
const failed = (status) => Object.assign(new Error('glab failed'), { stderr: `glab: failed (HTTP ${status})` });

// The provider over the documented responses, changes in place of those it names (an error is thrown), and the calls it made.
const provider = (changes = {}) => {
  const calls = [];
  const run = (args, input) => {
    assert.deepEqual(args.slice(0, args.at(-1).includes(':fullpath') ? 1 : 3), args.at(-1).includes(':fullpath') ? ['api'] : ['api', '--hostname', 'gitlab.example.com']);
    const method = args.includes('-X') ? `${args[args.indexOf('-X') + 1]} ` : '';
    const at = method + route(args.at(-1));
    calls.push({ call: method + args.at(-1), ...(input === undefined ? {} : { body: JSON.parse(input) }) });
    const found = Object.hasOwn(changes, at) ? changes[at] : API[at];
    if (found instanceof Error) throw found;
    if (found === undefined) throw new Error(`no response recorded for ${at}`);
    if (typeof found === 'string') return found;
    return args.includes('ndjson') ? found.map((item) => JSON.stringify(item)).join('\n') : JSON.stringify(found);
  };
  return { calls, on: gitlab(run) };
};
const changed = (at, fields) => ({ [at]: { ...API[at], ...fields } });
const MR = 'projects/:id/merge_requests/:n';
const SHA = '6104942438c14ec7bd21c6cd5bd995272b3faff6';

const before = process.env.GITLAB_HOST;
beforeEach(() => { process.env.GITLAB_HOST = 'gitlab.example.com'; });
afterEach(() => { if (before === undefined) delete process.env.GITLAB_HOST; else process.env.GITLAB_HOST = before; });

test('gitlab links: a remote URL or page link names its project only on GitLab\'s own host and base URL', () => {
  for (const [host, url, repo] of [
    ['gitlab.com', 'git@gitlab.com:group/project.git', 'group/project'],
    ['gitlab.com', 'https://gitlab.com/marcel.amirault/test_project.v2.git', 'marcel.amirault/test_project.v2'],
    ['gitlab.com', 'https://gitlab.com/group/../project', undefined],
    ['gitlab.com', 'https://user:token@gitlab.com/group/project/', 'group/project'],
    ['https://git.example.com/gitlab/', 'https://git.example.com/gitlab/group/project.git', 'group/project'],
    ['gitlab.com', 'https://gitlab.com/group/sub/project.git', undefined],
    ['gitlab.com', 'https://github.com/group/project', undefined],
    ['gitlab.com', 'https://evil.example#@gitlab.com/group/project', undefined],
  ]) { process.env.GITLAB_HOST = host; assert.equal(gitlabLinks.parseRepository(url), repo, url); }
  for (const [host, url, found] of [
    ['gitlab.com', 'https://gitlab.com/g/p/-/issues/12', { repo: 'g/p', kind: 'issue', number: 12 }],
    ['gitlab.com', 'https://gitlab.com/g/p/-/merge_requests/7', { repo: 'g/p', kind: 'pullRequest', number: 7 }],
    ['gitlab.com', 'https://gitlab.com/marcel.amirault/test-project/-/merge_requests/133', { repo: 'marcel.amirault/test-project', kind: 'pullRequest', number: 133 }],
    ['https://git.example.com/gitlab', 'https://git.example.com/gitlab/g/p/-/pipelines/8/builds', { repo: 'g/p', kind: 'run', number: 8 }],
    ['gitlab.com', 'https://gitlab.com/g/p/-/merge_requests/7/diffs', undefined],
    ['gitlab.com', 'https://gitlab.com/g/s/p/-/issues/3', undefined],
    ['gitlab.com', 'https://gitlab.com/g/p/-/', undefined],
    ['gitlab.com', 'https://gitlab.com.evil.example/g/p/-/issues/3', undefined],
  ]) { process.env.GITLAB_HOST = host; assert.deepEqual(gitlabLinks.parseWebUrl(url), found, url); }
});

test('gitlab: each read keeps the contract against the documented response', () => {
  const { on } = provider({ 'projects/:id/repository/files/a%2Fb.md/raw': 'text', 'projects/:id/jobs/:n/trace': 'log', [`projects/:id/repository/blobs/${SHA}/raw`]: '../target' });
  for (const [op, args, expected] of [
    ['login', [], 'john_smith'],
    ['viewerPermission', ['o/r'], 'ADMIN'],
    ['permission', ['o/r', 'raymond_smith'], 'write'],
    ['admins', ['o/r'], []],
    ['teamMembers', ['o', 'team'], ['raymond_smith', 'john_doe']],
    ['teamSlug', [1, 4], 'twitter'],
    ['ownerAccount', ['o/r'], { type: 'Organization', id: 3 }],
    ['repository', ['o/r'], { admin: true, defaultBranch: 'main' }],
    ['rulesets', ['o/r'], [
      { target: 'branch', active: true, bypassed: false, include: ['refs/heads/main'], exclude: [], rules: ['non_fast_forward', 'deletion'] },
      { target: 'branch', active: true, bypassed: false, include: ['refs/heads/release/*'], exclude: [], rules: ['non_fast_forward', 'deletion'] },
      { target: 'tag', active: true, bypassed: false, include: ['refs/tags/release-1-0'], exclude: [], rules: ['update', 'deletion'] },
    ]],
    ['ruleTypes', ['o/r', 'release/1/x'], ['non_fast_forward', 'deletion']],
    ['ruleTypes', ['o/r', 'maintenance'], []],
    ['branchTip', ['o/r', 'main'], '7b5c3cc8be40ee161ae89a06bba6229da1032a0c'],
    ['commit', ['o/r', SHA], { message: 'Sanitize for network graph', date: '2021-09-20T09:06:12.300+03:00' }],
    ['commitParents', ['o/r', SHA], ['ae1d9fb46aa2b07ee9836d49862ec4e2c46fbbba']],
    ['treeFiles', ['o/r', 'main'], ['files/whitespace']],
    ['folderFiles', ['o/r', 'files'], ['whitespace']],
    ['rawFile', ['o/r', 'a/b.md'], 'text'],
    ['blobText', ['o/r', SHA], '../target'],
    ['pullRequests', ['o/r', { state: 'merged' }], [{ number: 1, headRefName: 'test1', headRefOid: '8888888888888888888888888888888888888888', isCrossRepository: true, labels: [{ name: 'Community contribution' }, { name: 'Manage' }], createdAt: '2017-04-29T08:46:00Z', closedAt: '2018-09-07T11:16:17.520Z' }]],
    ['pullRequest', ['o/r', 133], { number: 133, state: 'OPEN', author: { login: 'marcel.amirault' }, body: '', headRefName: 'manual-job-rules', headRefOid: 'e82eb4a098e32c796079ca3915e07487fc4db24c', baseRefName: 'main', isDraft: false, isCrossRepository: false, labels: [], mergeStateStatus: 'CLEAN', autoMerge: false, createdAt: '2022-05-13T07:26:38.402Z', closedAt: null, mergedAt: null, mergeCommit: null }],
    ['pullRequestCommits', ['o/r', 133], ['6104942438c14ec7bd21c6cd5bd995272b3faff6', 'ed899a2f4b50b4370feeea94676502b42383c746']],
    ['closingIssues', ['o/r', 133], [{ repo: 'my-group/my-project', number: 6 }]],
    ['testMerge', ['o/r', 133], { merge: '854a3a7a17acbcc0bbbea170986df1eb60435f34', head: 'e82eb4a098e32c796079ca3915e07487fc4db24c' }],
    ['pullRequestFiles', ['o/r', 133], ['README', 'VERSION']],
    ['commitVerifications', ['o/r', 133], ['true', 'true']],
    ['requestedReviewers', ['o/r', 133], { users: ['user1'], teams: [] }],
    ['reviews', ['o/r', 133], [{ author: 'root', association: 'NONE', body: '', at: '2016-06-09T01:45:21.720Z', url: 'https://gitlab.example.com/o/r/-/merge_requests/133', state: 'APPROVED' }]],
    ['reviewComments', ['o/r', 133], [{ author: 'root', association: 'NONE', body: 'diff comment', at: '2018-03-04T09:17:22.520Z', url: 'https://gitlab.example.com/o/r/-/merge_requests/133#note_1128' }]],
    ['runHeadRepository', ['o/r', 287], 'o/r'],
    ['runJobs', ['o/r', 287], [
      { id: 6, name: 'rspec:other', conclusion: 'failure', startedAt: '2015-12-24T17:54:24.729Z', completedAt: '2015-12-24T17:54:24.921Z', steps: [] },
      { id: 7, name: 'teaspoon', conclusion: 'failure', startedAt: '2015-12-24T17:54:27.722Z', completedAt: '2015-12-24T17:54:27.895Z', steps: [] },
    ]],
    ['jobLog', ['o/r', 6], 'log'],
    ['ownerRepositories', ['Diaspora'], [{ nameWithOwner: 'diaspora/diaspora-client', isArchived: false, isFork: false, viewerPermission: null }]],
    ['defaultBranch', ['o/r', ['a/b.md']], { name: 'main', head: { oid: 'ed899a2f4b50b4370feeea94676502b42383c746', state: 'PENDING', history: [{ oid: 'ed899a2f4b50b4370feeea94676502b42383c746', bot: false }, { oid: '6104942438c14ec7bd21c6cd5bd995272b3faff6', bot: false }] }, files: ['text'] }],
    ['headFiles', ['o/r', [133]], [{ number: 133, head: 'e82eb4a098e32c796079ca3915e07487fc4db24c', files: ['README', 'VERSION'] }]],
  ]) assert.deepEqual(on[op](...args), expected, op);
  assert.deepEqual(on.headRuns('o/r', SHA)[1], { id: 48, name: 'Build pipeline', path: '.gitlab-ci.yml', workflowId: 1, event: 'workflow_dispatch', status: 'queued', conclusion: null, attempt: 1, headSha: 'eb94b618fb5865b26e80fdd8ae531b7a63ad851a', headRepository: 'o/r', createdAt: '2016-08-12T10:06:04.561Z', updatedAt: '2016-08-12T10:09:56.223Z', url: 'https://example.com/foo/bar/pipelines/48' });
  assert.deepEqual(on.unresolvedThreads('o/r', 133)[2], { id: 'projects/o%2Fr/merge_requests/133/discussions/87805b7c09016a7058e91bdbe7b29d1f284a39e6', comment: '1128', bot: false, author: 'root', path: 'package.json', line: 27, outdated: true, url: 'https://gitlab.com/marcel.amirault/test-project/-/merge_requests/133#note_1128', body: 'diff comment', answeredBy: null });
  const [open] = on.openPullRequests([{ repo: 'o/r', list: 1 }]);
  assert.deepEqual([open.count, open.head, open.prs[0].mergeStateStatus, open.prs[0].checks.length], [1, { oid: SHA, state: 'PENDING' }, 'BLOCKED', 6]);
});

test('gitlab merge: pinned to the head, squashed and never left to auto-merge', () => {
  const { on, calls } = provider();
  on.mergePullRequest('o/r', 133, SHA);
  assert.deepEqual(calls, [{ call: 'PUT projects/o%2Fr/merge_requests/133/merge', body: { sha: SHA, squash: true } }]);
});

test('gitlab texts: no line of a description or reply runs as a quick action', () => {
  const { on, calls } = provider({ 'PUT projects/:id/merge_requests/:n': {}, [`POST ${MR}/discussions/6a9c1750b37d513a43987b574953fceb50b03ce7/notes`]: { id: 9 } });
  on.editPullRequestBody('o/r', 133, 'Text\n/merge\n  /approve\nsee /etc/hosts');
  on.createPullRequest('o/r', 'topic', 'Title', '/label ~"owner"');
  assert.equal(on.replyInThread('o/r', 133, 1126, '/close'), 'https://gitlab.com/marcel.amirault/test-project/-/merge_requests/133#note_9');
  assert.deepEqual(calls.flatMap(({ body }) => (body ? [body] : [])), [
    { description: 'Text\n\\/merge\n  \\/approve\nsee /etc/hosts' },
    { source_branch: 'topic', target_branch: 'main', title: 'Title', description: '\\/label ~"owner"' },
    { body: '\\/close' },
  ]);
});

test('gitlab comparison: a file\'s patch and added lines, and none at all where GitLab cut the comparison short', () => {
  const at = 'projects/:id/repository/compare';
  const [file] = provider().on.comparedFiles('o/r', 'a', 'b');
  assert.deepEqual([file.path, file.status, file.previousPath, file.additions, file.patch.startsWith('@@ -24,8 +24,10 @@')], ['files/js/application.js', 'modified', null, 4, true]);
  assert.equal(provider(changed(at, { compare_timeout: true })).on.comparedFiles('o/r', 'a', 'b'), null);
  const [large] = provider(changed(at, { diffs: [{ ...API[at].diffs[0], diff: '', too_large: true }] })).on.comparedFiles('o/r', 'a', 'b');
  assert.equal(large.patch, null);
});

test('gitlab merge state: only a mergeable merge request is clean, and one GitLab cannot merge has no test merge', () => {
  for (const [status, state] of [['mergeable', 'CLEAN'], ['not_approved', 'BLOCKED'], ['discussions_not_resolved', 'BLOCKED'], ['conflict', 'DIRTY'], ['need_rebase', 'BEHIND'], ['checking', 'UNKNOWN'], ['a_new_status', 'BLOCKED']]) {
    assert.equal(provider(changed(MR, { detailed_merge_status: status })).on.pullRequest('o/r', 133).mergeStateStatus, state, status);
  }
  assert.equal(provider({ [`${MR}/merge_ref`]: failed(400) }).on.testMerge('o/r', 133).merge, '');
  assert.throws(() => provider({ [`${MR}/merge_ref`]: failed(500) }).on.testMerge('o/r', 133), /glab failed/);
});

test('gitlab checks: a job counts once, an allowed failure is neutral, and a blocking manual job needs an action', () => {
  const [job] = API['projects/:id/pipelines/:n/jobs'];
  const [status] = API['projects/:id/repository/commits/:ref/statuses'];
  const [pipeline] = API['projects/:id/pipelines'];
  const { on } = provider({
    'projects/:id/pipelines': [pipeline, { ...pipeline, id: 46 }],
    'projects/:id/pipelines/:n/jobs': [{ ...job, allow_failure: true }, { ...job, id: 8, name: 'deploy', status: 'manual' }],
    'projects/:id/repository/commits/:ref/statuses': [{ ...status, name: 'rspec:other', target_url: 'https://gitlab.example.com/o/r/-/jobs/6' }, { ...status, name: 'external', status: 'success', target_url: 'https://ci.example.com/1' }],
  });
  assert.deepEqual(on.commitChecks('o/r', SHA).map((c) => [c.name, c.workflow, c.conclusion, c.runId]), [['rspec:other', 'Build pipeline', 'NEUTRAL', 47], ['deploy', 'Build pipeline', 'ACTION_REQUIRED', 47], ['external', null, 'SUCCESS', null]]);
});

test('gitlab reviews: an approval stands only for a head GitLab saw before it', () => {
  const HEAD = '33e2ee8579fda5bc36accc9c6fbd0b4fefda9e30';
  const approvals = (at) => provider(changed(`${MR}/approvals`, { approved_by: [{ user: { id: 1, username: 'root' }, approved_at: at }] })).on;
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

test('gitlab alerts: none below Ultimate, the numbered findings of the kind with it', () => {
  const at = 'projects/:id/vulnerability_findings';
  assert.deepEqual(provider({ [at]: failed(403) }).on.alerts('o/r', 'code-scanning'), []);
  assert.throws(() => provider({ [at]: failed(500) }).on.alerts('o/r', 'code-scanning'), /glab failed/);
  const { on } = provider({ [at]: [...API[at], { ...API[at][0], id: 12 }] });
  assert.deepEqual(on.alerts('o/r', 'code-scanning'), [{ number: 12, severity: 'high', ecosystem: null, package: null, manifest: null, patched: null }]);
  assert.deepEqual(on.alerts('o/r', 'secret-scanning'), []);
});

test('gitlab merge trains: a project with one requires the queue, which the provider never joins', () => {
  const at = 'projects/:id';
  assert.deepEqual(provider().on.mergeQueue('o/r', 133), { required: false, queued: false, entries: 0 });
  const { on } = provider(changed(at, { merge_trains_enabled: true }));
  assert.equal(on.mergeQueue('o/r', 133).required, true);
  assert.throws(() => on.enqueuePullRequest('o/r', 133, SHA), /merge train/);
});
