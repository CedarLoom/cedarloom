import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { githubIssues } from '../providers/issues/github.mts';
import { github } from '../providers/repository/github.mts';

const SINCE = '2026-12-10T00:00:00Z';
const OLD = '2026-12-01T00:00:00Z';
const NEW = '2026-12-12T00:00:00Z';
const jqFound = spawnSync('jq', ['--version']).error === undefined;

// A recorded answer of GitHub's REST API by path, run through gh's --jq as gh would; an issue or pull request list by its arguments.
const fakeGh = (rest, lists = {}) => (args) => {
  if (args[0] === 'issue' || args[0] === 'pr') {
    const label = args.includes('--label') ? args[args.indexOf('--label') + 1] : undefined;
    const search = args.includes('--search') ? args[args.indexOf('--search') + 1] : undefined;
    return JSON.stringify(lists[`${args[0]} ${label ?? search ?? ''}`.trim()] ?? []);
  }
  const url = args.find((a) => a.startsWith('repos/'));
  const path = url.replace(/[?&]per_page=\d+$/, '');
  assert.ok(Object.hasOwn(rest, path), `no recorded answer for ${path}`);
  const jq = spawnSync('jq', ['-c', args[args.indexOf('--jq') + 1]], { input: JSON.stringify(rest[path]), encoding: 'utf8' });
  assert.equal(jq.status, 0, jq.stderr);
  return args.includes('-i') ? `HTTP/2 200\r\netag: "e1"\r\n\r\n${jq.stdout}` : jq.stdout;
};

const issue = (number, labels, extra = {}) => ({ number, title: `Issue ${number}`, html_url: `https://github.com/o/r/issues/${number}`, labels: labels.map((name) => ({ name })), ...extra });
const listed = (number) => ({ number, title: `Issue ${number}`, state: 'OPEN', body: '', url: `https://github.com/o/r/issues/${number}`, labels: [], createdAt: OLD, updatedAt: NEW, closedAt: null });
const keys = (matches) => matches.map((m) => m.key);

test('github issue events: each kind from recorded API answers, filtered, after the cursor, once per dedup key', { skip: !jqFound && 'jq is not installed' }, () => {
  const event = (id, type, at, extra) => ({ id, event: type, created_at: at, actor: { login: 'a' }, ...extra });
  const rest = {
    'repos/o/r/issues/events': [
      event(9, 'unlabeled', NEW, { label: { name: 'bug' }, issue: issue(1, []) }),
      event(8, 'unlabeled', NEW, { label: { name: 'docs' }, issue: issue(2, []) }),
      event(7, 'assigned', NEW, { assignee: { login: 'Ana' }, issue: issue(3, ['bug']) }),
      event(6, 'assigned', NEW, { assignee: { login: 'bo' }, issue: issue(4, ['bug']) }),
      event(5, 'closed', NEW, { issue: issue(5, ['bug']) }),
      event(4, 'closed', NEW, { issue: issue(6, ['bug'], { pull_request: {} }) }),
      event(3, 'reopened', NEW, { issue: issue(7, []) }),
      event(2, 'closed', OLD, { issue: issue(8, ['bug']) }),
    ],
    'repos/o/r/issues?state=all&sort=created&direction=desc': [
      { ...issue(11, ['bug']), created_at: NEW, user: { login: 'ana' } },
      { ...issue(12, ['bug']), created_at: NEW, user: { login: 'bo' } },
      { ...issue(13, ['bug']), created_at: NEW, user: { login: 'ana' }, pull_request: {} },
      { ...issue(14, ['bug']), created_at: OLD, user: { login: 'ana' } },
    ],
    'repos/o/r/issues/comments?sort=created&direction=desc': [
      { id: 21, created_at: NEW, user: { login: 'ana' }, html_url: 'https://github.com/o/r/issues/3#issuecomment-21', issue_url: 'https://api.github.com/repos/o/r/issues/3' },
      { id: 22, created_at: NEW, user: { login: 'ana' }, html_url: 'https://github.com/o/r/pull/6#issuecomment-22', issue_url: 'https://api.github.com/repos/o/r/issues/6' },
      { id: 23, created_at: NEW, user: { login: 'bo' }, html_url: 'https://github.com/o/r/issues/3#issuecomment-23', issue_url: 'https://api.github.com/repos/o/r/issues/3' },
    ],
  };
  const reader = githubIssues(fakeGh(rest, { 'issue ready': [listed(31), listed(32)], 'issue next': [listed(32), listed(33)], 'issue is:open no:assignee': [listed(34)] })).triggerEvents;
  const read = (event, filter = {}) => keys(reader('o/r', event, filter, SINCE));
  assert.deepEqual(read('issue.unlabeled', { labels: ['BUG'] }), ['event:9']);
  assert.deepEqual(read('issue.assigned', { assignees: ['ana'] }), ['event:7']);
  assert.deepEqual(read('issue.assigned'), ['event:7', 'event:6']);
  assert.deepEqual(read('issue.closed', { labels: ['bug'] }), ['event:5']);
  assert.deepEqual(read('issue.reopened'), ['event:3']);
  assert.deepEqual(read('issue.opened', { authors: ['ana'] }), ['issue:11']);
  assert.deepEqual(read('issue.opened', { labels: ['docs'] }), []);
  assert.deepEqual(read('issue.commented', { authors: ['ana'] }), ['comment:21']);
  assert.deepEqual(read('issue.labeled', { labels: ['ready', 'next'] }), ['issue:31', 'issue:32', 'issue:33']);
  assert.deepEqual(read('issue.matched', { query: ['is:open no:assignee'] }), ['issue:34']);
  assert.deepEqual(reader('o/r', 'issue.commented', {}, SINCE)[0].subject, { kind: 'issue', number: 3, title: null, url: 'https://github.com/o/r/issues/3#issuecomment-21' });
  assert.throws(() => reader('o/r', 'pr.merged', {}, SINCE), /not an issue event/);
});

test('github repository events: each kind from recorded API answers, filtered by branches, labels, states, workflows or conclusions, once per dedup key', { skip: !jqFound && 'jq is not installed' }, () => {
  const pull = (number, base, labels, times) => ({ number, title: `PR ${number}`, html_url: `https://github.com/o/r/pull/${number}`, base: { ref: base }, user: { login: 'ana' }, labels: labels.map((name) => ({ name })), created_at: OLD, updated_at: OLD, closed_at: null, merged_at: null, ...times });
  const check = (name, conclusion) => ({ __typename: 'CheckRun', name, workflowName: 'ci', status: 'COMPLETED', conclusion, startedAt: NEW, completedAt: NEW, detailsUrl: '' });
  const open = (number, base, rollup, mergeable = 'MERGEABLE') => ({ number, url: `https://github.com/o/r/pull/${number}`, title: `PR ${number}`, author: { login: 'ana' }, headRefName: `b${number}`, headRefOid: `h${number}`, baseRefName: base, isDraft: false, isCrossRepository: false, labels: [], mergeable, mergeStateStatus: 'CLEAN', reviewDecision: '', statusCheckRollup: rollup, createdAt: OLD, updatedAt: NEW, files: [], changedFiles: 0 });
  const rest = {
    'repos/o/r/pulls?state=all&sort=created&direction=desc': [pull(41, 'main', ['ship'], { created_at: NEW }), pull(42, 'dev', ['ship'], { created_at: NEW }), pull(43, 'main', [], { created_at: OLD })],
    'repos/o/r/pulls?state=closed&sort=updated&direction=desc': [
      pull(51, 'main', ['ship'], { merged_at: NEW, closed_at: NEW }),
      pull(52, 'main', ['ship'], { closed_at: NEW }),
      pull(53, 'dev', [], { merged_at: NEW, closed_at: NEW }),
      pull(54, 'main', [], { merged_at: OLD, closed_at: OLD }),
    ],
    'repos/o/r/pulls?state=all&sort=updated&direction=desc': [pull(61, 'main', [], { updated_at: NEW }), pull(62, 'dev', [], { updated_at: NEW })],
    'repos/o/r/pulls/61/reviews': [{ id: 71, state: 'APPROVED', submitted_at: NEW, html_url: 'u71' }, { id: 72, state: 'CHANGES_REQUESTED', submitted_at: NEW, html_url: 'u72' }, { id: 73, state: 'APPROVED', submitted_at: OLD, html_url: 'u73' }],
    'repos/o/r/pulls/62/reviews': [{ id: 74, state: 'COMMENTED', submitted_at: NEW, html_url: 'u74' }],
    'repos/o/r/issues/events': [
      { id: 81, event: 'ready_for_review', created_at: NEW, issue: issue(81, ['ship'], { pull_request: {} }) },
      { id: 82, event: 'review_requested', created_at: NEW, requested_reviewer: { login: 'Bo' }, issue: issue(82, [], { pull_request: {} }) },
      { id: 83, event: 'review_requested', created_at: NEW, requested_reviewer: { login: 'cy' }, issue: issue(83, [], { pull_request: {} }) },
    ],
    'repos/o/r/releases': [{ id: 91, name: 'v2', tag_name: 'v2', html_url: 'r91', published_at: NEW, draft: false }, { id: 92, name: null, tag_name: 'v3', html_url: 'r92', published_at: null, draft: true }, { id: 93, name: 'v1', tag_name: 'v1', html_url: 'r93', published_at: OLD, draft: false }],
    'repos/o/r/actions/runs?status=completed': { total_count: 3, workflow_runs: [
      { id: 101, run_attempt: 2, name: 'ci', head_branch: 'main', conclusion: 'timed_out', updated_at: NEW, html_url: 'w101', run_number: 7 },
      { id: 102, run_attempt: 1, name: 'ci', head_branch: 'main', conclusion: 'success', updated_at: NEW, html_url: 'w102', run_number: 8 },
      { id: 103, run_attempt: 1, name: 'docs', head_branch: 'main', conclusion: 'failure', updated_at: NEW, html_url: 'w103', run_number: 9 },
    ] },
    'repos/o/r/branches/release%2F1': { name: 'release/1', commit: { sha: 's1', commit: { committer: { date: NEW } } }, _links: { html: 'b1' } },
    'repos/o/r/branches/main': { name: 'main', commit: { sha: 's2', commit: { committer: { date: OLD } } }, _links: { html: 'b2' } },
  };
  const pr = { pr: [open(111, 'main', [check('test', 'FAILURE')]), open(112, 'main', [check('test', 'SUCCESS')]), open(113, 'dev', [check('test', 'CANCELLED')], 'CONFLICTING'), open(114, 'main', [])] };
  const reader = github(fakeGh(rest, pr)).triggerEvents;
  const read = (event, filter = {}) => keys(reader('o/r', event, filter, SINCE));
  assert.deepEqual(read('pr.opened', { branches: ['main'], labels: ['ship'] }), ['pr:41']);
  assert.deepEqual(read('pr.merged', { branches: ['main'] }), ['pr:51']);
  assert.deepEqual(read('pr.closed'), ['pr:52']);
  assert.deepEqual(read('pr.reviewed', { states: ['changes-requested', 'commented'] }), ['review:72', 'review:74']);
  assert.deepEqual(read('pr.reviewed', { branches: ['main'] }), ['review:71', 'review:72']);
  assert.deepEqual(read('pr.ready', { labels: ['ship'] }), ['event:81']);
  assert.deepEqual(read('pr.review-requested', { reviewers: ['bo'] }), ['event:82']);
  assert.deepEqual(read('pr.checks-failed'), ['pr:111:h111']);
  assert.deepEqual(read('pr.checks-passed'), ['pr:112:h112']);
  assert.deepEqual(read('pr.conflicted', { branches: ['dev'] }), ['pr:113:h113']);
  assert.deepEqual(read('release.published'), ['release:91']);
  assert.deepEqual(read('workflow.completed', { workflows: ['ci'], conclusions: ['timed-out'] }), ['run:101:2']);
  assert.deepEqual(read('branch.pushed', { branches: ['release/1', 'main'] }), ['push:release/1:s1', 'push:main:s2']);
  assert.throws(() => reader('o/r', 'issue.opened', {}, SINCE), /not a repository event/);
});
