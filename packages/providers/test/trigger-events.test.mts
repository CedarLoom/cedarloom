import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { hosted } from '../src/registry.mts';
import type { HostedProvider } from '@cedarloom/contracts/names';
import { type EventFilter, type EventMatch, type TriggerEvent, TRIGGER_EVENTS } from '@cedarloom/contracts/trigger-events';
import { ISSUE_PROVIDERS, type IssueEvent, type Post, type IssueProvider } from '@cedarloom/contracts/tracker';
import { githubIssues } from '../src/tracker/github/issues.mts';
import { jiraIssues } from '@cedarloom/tracker-jira/issues';
import { linearIssues } from '@cedarloom/tracker-linear/issues';
import { issueMatch, trackerEvents } from '../src/tracker/issue-events.mts';
import { azureRepository } from '@cedarloom/tracker-azure/repository';
import { REPOSITORY_PROVIDERS } from '@cedarloom/contracts/tracker';
import { azureIssues } from '@cedarloom/tracker-azure/issues';
import { giteaIssues } from '@cedarloom/tracker-gitea/issues';
import { gitlabIssues } from '@cedarloom/tracker-gitlab/issues';
import { giteaRepository } from '@cedarloom/tracker-gitea/repository';
import { github } from '../src/tracker/github/repository.mts';
import { gitlab } from '@cedarloom/tracker-gitlab/repository';

const SINCE = '2026-12-10T00:00:00Z';
const OLD = '2026-12-01T00:00:00Z';
const NEW = '2026-12-12T00:00:00Z';
const jqFound = spawnSync('jq', ['--version']).error === undefined;

// A recorded answer of GitHub's REST API by path, run through gh's --jq as gh would; an issue or pull request list by its arguments.
const fakeGh = (rest: Record<string, unknown>, lists: Record<string, unknown> = {}) => (args: string[]) => {
  if (args[0] === 'issue' || args[0] === 'pr') {
    const label = args.includes('--label') ? args[args.indexOf('--label') + 1] : undefined;
    const search = args.includes('--search') ? args[args.indexOf('--search') + 1] : undefined;
    return JSON.stringify(lists[`${args[0]} ${label ?? search ?? ''}`.trim()] ?? []);
  }
  const url = args.find((a) => a.startsWith('repos/'))!;
  const path = url.replace(/[?&]per_page=\d+$/, '');
  assert.ok(Object.hasOwn(rest, path), `no recorded answer for ${path}`);
  const jq = spawnSync('jq', ['-c', args[args.indexOf('--jq') + 1]!], { input: JSON.stringify(rest[path]), encoding: 'utf8' });
  assert.equal(jq.status, 0, jq.stderr);
  return args.includes('-i') ? `HTTP/2 200\r\netag: "e1"\r\n\r\n${jq.stdout}` : jq.stdout;
};

const issue = (number: number, labels: string[], extra = {}) => ({ number, title: `Issue ${number}`, html_url: `https://github.com/o/r/issues/${number}`, labels: labels.map((name) => ({ name })), ...extra });
const listed = (number: number) => ({ number, title: `Issue ${number}`, state: 'OPEN', body: '', url: `https://github.com/o/r/issues/${number}`, labels: [], createdAt: OLD, updatedAt: NEW, closedAt: null });
const keys = (matches: EventMatch[]) => matches.map((m) => m.key);

test('github issue events: each kind from recorded API answers, filtered, after the cursor, once per dedup key', { skip: !jqFound && 'jq is not installed' }, () => {
  const event = (id: number, type: string, at: string, extra: object) => ({ id, event: type, created_at: at, actor: { login: 'a' }, ...extra });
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
  const read = (event: TriggerEvent, filter: EventFilter = {}) => keys(reader('o/r', event, filter, SINCE));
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
  assert.deepEqual(reader('o/r', 'issue.commented', {}, SINCE)[0]!.subject, { kind: 'issue', number: 3, title: null, url: 'https://github.com/o/r/issues/3#issuecomment-21' });
  assert.throws(() => reader('o/r', 'pr.merged', {}, SINCE), /not an issue event/);
});

test('github repository events: each kind from recorded API answers, filtered by branches, labels, states, workflows or conclusions, once per dedup key', { skip: !jqFound && 'jq is not installed' }, () => {
  const pull = (number: number, base: string, labels: string[], times: object) => ({ number, title: `PR ${number}`, html_url: `https://github.com/o/r/pull/${number}`, base: { ref: base }, user: { login: 'ana' }, labels: labels.map((name) => ({ name })), created_at: OLD, updated_at: OLD, closed_at: null, merged_at: null, ...times });
  const check = (name: string, conclusion: string) => ({ __typename: 'CheckRun', name, workflowName: 'ci', status: 'COMPLETED', conclusion, startedAt: NEW, completedAt: NEW, detailsUrl: '' });
  const open = (number: number, base: string, rollup: unknown[], mergeable = 'MERGEABLE') => ({ number, url: `https://github.com/o/r/pull/${number}`, title: `PR ${number}`, author: { login: 'ana' }, headRefName: `b${number}`, headRefOid: `h${number}`, baseRefName: base, isDraft: false, isCrossRepository: false, labels: [], mergeable, mergeStateStatus: 'CLEAN', reviewDecision: '', statusCheckRollup: rollup, createdAt: OLD, updatedAt: NEW, files: [], changedFiles: 0 });
  const rest = {
    'repos/o/r/pulls?state=all&sort=updated&direction=desc': [
      pull(41, 'main', ['ship'], { created_at: NEW }), pull(42, 'dev', ['ship'], { created_at: NEW }), pull(43, 'main', [], { created_at: OLD }),
      pull(51, 'main', ['ship'], { merged_at: NEW, closed_at: NEW }),
      pull(52, 'main', ['ship'], { closed_at: NEW }),
      pull(53, 'dev', [], { merged_at: NEW, closed_at: NEW }),
      pull(54, 'main', [], { merged_at: OLD, closed_at: OLD }),
      pull(61, 'main', [], { updated_at: NEW }), pull(62, 'dev', [], { updated_at: NEW }),
    ],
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
      { id: 104, run_attempt: 1, name: 'ci', head_branch: 'main', conclusion: 'timed_out', updated_at: NEW, html_url: 'w104', run_number: 10, head_repository: { full_name: 'x/r' }, repository: { full_name: 'o/r' } },
      { id: 105, run_attempt: 1, name: 'ci', head_branch: 'cedarloom/flow-1-a1b2c3d4', conclusion: 'timed_out', updated_at: NEW, html_url: 'w105', run_number: 11 },
      { id: 107, run_attempt: 1, name: 'ci', event: 'push', head_branch: 'main', head_sha: 'tagged', conclusion: 'timed_out', updated_at: NEW, html_url: 'w107', run_number: 13 },
      { id: 109, run_attempt: 1, name: 'ci', event: 'push', head_branch: 'main', head_sha: 'other', conclusion: 'timed_out', updated_at: NEW, html_url: 'w109', run_number: 15 },
      { id: 108, run_attempt: 1, name: 'ci', event: 'release', head_branch: 'main', conclusion: 'timed_out', updated_at: NEW, html_url: 'w108', run_number: 14 },
      { id: 106, run_attempt: 1, name: 'ci', event: 'merge_group', head_branch: 'gh-readonly-queue/main/pr-7-abc', conclusion: 'timed_out', updated_at: NEW, html_url: 'w106', run_number: 12 },
    ] },
    'repos/o/r/tags': [{ name: 'main', commit: { sha: 'tagged' } }],
    'repos/o/r/branches/release%2F1': { name: 'release/1', commit: { sha: 's1', commit: { committer: { date: NEW } } }, _links: { html: 'b1' } },
    'repos/o/r/branches/main': { name: 'main', commit: { sha: 's2', commit: { committer: { date: OLD } } }, _links: { html: 'b2' } },
  };
  const pr = { pr: [open(111, 'main', [check('test', 'FAILURE')]), open(112, 'main', [check('test', 'SUCCESS')]), open(113, 'dev', [check('test', 'CANCELLED')], 'CONFLICTING'), open(114, 'main', [])] };
  const reader = github(fakeGh(rest, pr)).triggerEvents;
  const read = (event: TriggerEvent, filter: EventFilter = {}) => keys(reader('o/r', event, filter, SINCE));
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
  assert.deepEqual(read('workflow.completed', { workflows: ['ci'], conclusions: ['timed-out'], branches: ['main'] }), ['run:101:2', 'run:109:1']);
  assert.deepEqual(read('branch.pushed', { branches: ['release/1', 'main'] }), ['push:release/1:s1', 'push:main:s2']);
  assert.throws(() => reader('o/r', 'issue.opened', {}, SINCE), /not a repository event/);
});

// What fn gives with the environment variables vars set (undefined: unset), each restored after.
const withEnv = <T,>(vars: Record<string, string | undefined>, fn: () => T): T => {
  const before = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  const set = (all: Record<string, string | undefined>) => { for (const [k, v] of Object.entries(all)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } };
  set(vars);
  try { return fn(); } finally { set(before); }
};
const requested = (url: string, input?: string) => ({ url, body: input ? JSON.parse(JSON.parse(input).body ?? 'null') : null });
// An HTTP provider's runner (packages/providers/src/tracker/http.mts) answering each request by the first key its URL holds; sent, the requests.
const http = (answers: Record<string, unknown>) => {
  const sent: ReturnType<typeof requested>[] = [];
  const run = ([, url = '']: string[], input?: string) => {
    sent.push(requested(url, input));
    const key = Object.keys(answers).find((k) => url.includes(k));
    assert.ok(key !== undefined, `no recorded answer for ${url}`);
    return JSON.stringify({ status: 200, headers: {}, body: JSON.stringify(answers[key]) });
  };
  return { run, sent };
};

test('tracker events: each kind from an issue provider\'s updated issues, histories and comments, filtered and once per dedup key; Jira and Linear match their own query', () => {
  const rows = [
    { number: 1, url: 'u1', title: 'One', user: { login: 'ana' }, labels: ['bug'], createdAt: NEW, pullRequest: false },
    { number: 2, url: 'u2', title: 'Two', user: { login: 'bo' }, labels: [], createdAt: OLD, pullRequest: false },
    { number: 3, url: 'u3', title: 'A merge request', user: { login: 'ana' }, labels: ['bug'], createdAt: NEW, pullRequest: true },
  ];
  const histories: Record<number, IssueEvent[]> = {
    1: [{ event: 'unlabeled', label: 'ready', actor: null, at: NEW }, { event: 'assigned', label: null, actor: null, at: NEW, to: 'cy' }, { event: 'moved', label: null, actor: null, at: NEW, to: 'In Review' }],
    2: [{ event: 'closed', label: null, actor: null, at: NEW }, { event: 'reopened', label: null, actor: null, at: OLD }, { event: 'moved', label: null, actor: null, at: OLD, to: 'Done' }],
    3: [{ event: 'closed', label: null, actor: null, at: NEW }],
  };
  const notes: Record<number, Post[]> = { 1: [{ author: 'ana', association: 'NONE', body: '', at: NEW, url: 'c1', editors: [] }], 2: [{ author: 'bo', association: 'NONE', body: '', at: OLD, url: 'c2', editors: [] }] };
  const fake = {
    updatedSince: () => rows,
    events: (_repo: string, n: number) => histories[n] ?? [],
    comments: (_repo: string, n: number) => notes[n] ?? [],
    list: (_repo: string, { label }: { label?: string }) => (label === 'ready' ? [listed(9)] : []),
  } as Partial<IssueProvider> as IssueProvider;
  const reader = trackerEvents(() => fake, 'Test', (_repo, query) => (query === 'status = Open' ? [issueMatch('issue:4', NEW, 4, 'Four', 'u4')] : []));
  const read = (event: TriggerEvent, filter: EventFilter = {}) => keys(reader('o/r', event, filter, SINCE));
  assert.deepEqual(read('issue.opened'), ['issue:1']);
  assert.deepEqual(read('issue.opened', { authors: ['bo'] }), []);
  assert.deepEqual(read('issue.unlabeled', { labels: ['Ready'] }), [`unlabeled:1:${NEW}:ready`]);
  assert.deepEqual(read('issue.assigned', { assignees: ['CY'] }), [`assigned:1:${NEW}:cy`]);
  assert.deepEqual(read('issue.status-changed'), [`moved:1:${NEW}:In Review`]);
  assert.deepEqual(read('issue.status-changed', { statuses: ['done'] }), []);
  assert.deepEqual(read('issue.status-changed', { statuses: ['in review'] }), [`moved:1:${NEW}:In Review`]);
  assert.deepEqual(read('issue.closed'), [`closed:2:${NEW}:`]);
  assert.deepEqual(read('issue.reopened'), []);
  assert.deepEqual(read('issue.commented'), ['comment:c1']);
  assert.deepEqual(read('issue.labeled', { labels: ['ready'] }), ['issue:9']);
  assert.deepEqual(read('issue.matched', { query: ['status = Open'] }), ['issue:4']);
  assert.throws(() => trackerEvents(() => fake, 'Test')('o/r', 'issue.matched', { query: ['x'] }, SINCE), /not an issue event the Test issue provider reports/);

  withEnv({ JIRA_URL: 'https://acme.atlassian.net', JIRA_EMAIL: 'bot@example.com', JIRA_API_TOKEN: 'tok' }, () => {
    const { run, sent } = http({ '/search/jql': { issues: [{ id: '10004', key: 'PROJ-4', fields: { summary: 'Four', updated: NEW } }], isLast: true } });
    assert.deepEqual(jiraIssues(run).triggerEvents('PROJ', 'issue.matched', { query: ['assignee is EMPTY'] }, SINCE), [
      { key: 'issue:4', at: NEW, subject: { kind: 'issue', number: 4, title: 'Four', url: 'https://acme.atlassian.net/browse/PROJ-4' } },
    ]);
    assert.equal(sent[0]!.body.jql, 'project = "PROJ" AND statusCategory != Done AND (assignee is EMPTY) ORDER BY updated DESC');
  });
  withEnv({ LINEAR_API_KEY: 'lin', LINEAR_HOST: undefined }, () => {
    const { run, sent } = http({ graphql: { data: { issues: { nodes: [{ number: 5, title: 'Five', url: 'https://linear.app/acme/issue/ENG-5', updatedAt: NEW }] } } } });
    const linear = linearIssues(run).triggerEvents;
    assert.deepEqual(keys(linear('ENG', 'issue.matched', { query: ['{"priority":{"eq":1}}'] }, SINCE)), ['issue:5']);
    assert.deepEqual(sent[0]!.body.variables.filter.and.slice(0, 2), [{ priority: { eq: 1 } }, { team: { key: { eq: 'ENG' } } }]);
    assert.throws(() => linear('ENG', 'issue.matched', { query: ['priority = 1'] }, SINCE), /no IssueFilter as JSON/);
  });
});

test('forge events: GitLab, Gitea and Azure DevOps read their pull request, conflict, push, release and CI events from recorded API answers, filtered and once per dedup key', () => {
  const mr = (iid: number, fields: object) => ({ iid, title: `MR ${iid}`, web_url: `m${iid}`, target_branch: 'main', author: { username: 'ana' }, labels: [], created_at: OLD, closed_at: null, merged_at: null, ...fields });
  const gitlabAnswers: Record<string, unknown> = {
    'merge_requests/1/notes': [
      { id: 101, system: true, body: 'marked this merge request as **ready**', created_at: NEW }, { id: 102, system: true, body: 'requested review from @bo and @cy and removed review request for @di', created_at: NEW },
      { id: 103, system: true, body: 'approved this merge request', created_at: NEW }, { id: 105, system: true, body: 'requested changes', created_at: NEW }, { id: 104, system: false, body: 'approved this merge request', created_at: NEW },
    ],
    'merge_requests/2/notes': [], 'merge_requests/3/notes': [],
    'pipelines?sha=h4': [{ id: 30, status: 'failed', source: 'merge_request_event', ref: 'refs/merge-requests/4/head', sha: 'h4', name: null, web_url: 'p30', created_at: NEW, updated_at: NEW }],
    'pipelines/30/jobs': [{ id: 1, name: 'test', status: 'failed', allow_failure: false, started_at: NEW, finished_at: NEW, web_url: 'j1' }],
    'pipelines?sha=h5': [], 'statuses?': [],
    'merge_requests?state=opened': [mr(4, { state: 'opened', sha: 'h4', has_conflicts: true, updated_at: NEW }), mr(5, { state: 'opened', sha: 'h5', has_conflicts: false, updated_at: NEW })],
    'repository/branches/release%2F1': { name: 'release/1', commit: { id: 's9' } },
    'repository/commits/s9': { id: 's9', message: 'm', committed_date: OLD, author_email: null, parent_ids: [] },
    'merge_requests?': [mr(1, { labels: ['ship'], created_at: NEW }), mr(2, { merged_at: NEW }), mr(3, { closed_at: NEW, target_branch: 'dev' })],
    'releases?': [{ tag_name: 'v2', name: '', released_at: NEW, _links: { self: 'r2' } }, { tag_name: 'v3', name: 'Next', released_at: NEW, upcoming_release: true }],
    'pipelines?': [{ id: 11, iid: 4, status: 'failed', source: 'push', ref: 'main', sha: 's', name: null, web_url: 'p11', created_at: NEW, updated_at: NEW }, { id: 12, iid: 5, status: 'success', source: 'push', ref: 'main', sha: 's', name: null, web_url: 'p12', created_at: NEW, updated_at: NEW },
      { id: 13, iid: 6, status: 'failed', source: 'merge_request_event', ref: 'refs/merge-requests/6/head', sha: 's', name: null, web_url: 'p13', created_at: NEW, updated_at: NEW },
      { id: 14, iid: 7, status: 'failed', source: 'merge_request_event', ref: 'refs/merge-requests/7/head', sha: 's', name: null, web_url: 'p14', created_at: NEW, updated_at: NEW }],
    'merge_requests/6': mr(6, { source_branch: 'cedarloom/flow-1-a1b2c3d4', source_project_id: 1, target_project_id: 1 }),
    'merge_requests/7': mr(7, { source_branch: 'main', source_project_id: 9, target_project_id: 1 }),
  };
  const asked: string[] = [];
  const lab = withEnv({ GITLAB_HOST: 'gitlab.example.com' }, () => gitlab((args) => {
    const endpoint = args.at(-1)!;
    asked.push(endpoint);
    const answer = gitlabAnswers[Object.keys(gitlabAnswers).find((k) => endpoint.includes(k)) ?? ''];
    return args.includes('--paginate') ? (answer as unknown[]).map((item) => JSON.stringify(item)).join('\n') : JSON.stringify(answer);
  }).triggerEvents);
  const fromLab = (event: TriggerEvent, filter: EventFilter = {}) => keys(withEnv({ GITLAB_HOST: 'gitlab.example.com' }, () => lab('acme/app', event, filter, SINCE)));
  assert.deepEqual(fromLab('pr.opened', { labels: ['ship'] }), ['pr:1']);
  assert.deepEqual(fromLab('pr.merged'), ['pr:2']);
  assert.deepEqual(fromLab('pr.closed', { branches: ['dev'] }), ['pr:3']);
  assert.deepEqual(fromLab('release.published'), ['release:v2']);
  assert.deepEqual(fromLab('workflow.completed', { conclusions: ['failure'] }), ['run:11:1']);
  assert.deepEqual(fromLab('pr.conflicted'), ['pr:4:h4']);
  assert.deepEqual(fromLab('pr.checks-failed'), ['pr:4:h4']);
  assert.deepEqual(fromLab('pr.checks-passed'), []);
  assert.deepEqual(fromLab('pr.ready'), ['ready:101']);
  assert.deepEqual(fromLab('pr.review-requested', { reviewers: ['BO'] }), ['review-requested:102:bo']);
  assert.deepEqual(fromLab('pr.reviewed', { states: ['approved'] }), ['review:103']);
  assert.deepEqual(fromLab('pr.reviewed', { states: ['changes-requested'] }), ['review:105']);
  assert.deepEqual(fromLab('pr.review-requested', { reviewers: ['di'] }), []);
  assert.deepEqual(fromLab('branch.pushed', { branches: ['release/1'] }), ['push:release/1:s9']);
  assert.ok(asked.some((a) => a.includes(`updated_after=${encodeURIComponent(SINCE)}`)));
  assert.throws(() => fromLab('issue.opened'), /not a repository event the GitLab provider reports/);

  withEnv({ GITEA_HOST: 'https://gitea.example.com', GITEA_TOKEN: 'gt' }, () => {
    const pull = (number: number, fields: object) => ({ number, title: `PR ${number}`, html_url: `g${number}`, base: { ref: 'main' }, user: { login: 'ana' }, labels: [], created_at: OLD, updated_at: NEW, closed_at: null, merged: false, ...fields });
    const tea = giteaRepository(http({
      'pulls?state=open&sort=recentupdate': [pull(5, { mergeable: false, head: { sha: 'g5' } }), pull(6, { mergeable: false, draft: true, head: { sha: 'g6' } }), pull(7, { mergeable: false, head: { sha: 'g7' } }), pull(8, { updated_at: OLD, mergeable: false, head: { sha: 'g8' } })],
      'commits/g5/statuses': [{ id: 1, context: 'ci', status: 'success' }], 'commits/g6/statuses': [], 'commits/g7/statuses': [{ id: 2, context: 'ci', status: 'pending' }], 'commits/g8/statuses': [],
      'issues/5/timeline': [
        { id: 1, type: 'change_title', old_title: 'WIP: x', new_title: 'x', created_at: NEW }, { id: 2, type: 'change_title', old_title: 'x', new_title: 'y', created_at: NEW },
        { id: 3, type: 'review_request', assignee: { login: 'bo' }, created_at: NEW }, { id: 4, type: 'review_request', removed_assignee: true, assignee: { login: 'bo' }, created_at: NEW },
      ],
      'issues/6/timeline': [], 'issues/7/timeline': [],
      'pulls/5/reviews': [{ id: 9, state: 'APPROVED', user: { login: 'bo' }, submitted_at: NEW, html_url: 'rv9' }, { id: 10, state: 'PENDING' }, { id: 11, state: 'REQUEST_CHANGES', submitted_at: NEW }],
      'pulls/6/reviews': [], 'pulls/7/reviews': [],
      'actions/runs?status=completed': { workflow_runs: [
        { id: 30, path: 'ci.yml@refs/heads/main', status: 'completed', conclusion: 'failure', head_branch: 'main', updated_at: NEW, html_url: 'r30', run_number: 4, head_repository: { full_name: 'acme/app' }, repository: { full_name: 'acme/app' } },
        { id: 31, path: 'ci.yml@refs/heads/main', status: 'completed', conclusion: 'failure', head_branch: 'main', updated_at: NEW, html_url: 'r31', run_number: 5, head_repository: { full_name: 'fork/app' }, repository: { full_name: 'acme/app' } },
      ] },
      'pulls?state=all&sort=recentupdate': [pull(5, { created_at: NEW }), pull(6, { merged: true, merged_at: NEW, closed_at: NEW }), pull(7, { closed_at: OLD })],
      'releases?draft=false': [{ id: 8, tag_name: 'v1', name: 'v1', html_url: 'g8', draft: false, published_at: NEW }],
    }).run).triggerEvents;
    const fromTea = (event: TriggerEvent) => keys(tea('acme/app', event, {}, SINCE));
    assert.deepEqual([fromTea('pr.opened'), fromTea('pr.merged'), fromTea('pr.closed'), fromTea('release.published')], [['pr:5'], ['pr:6'], [], ['release:8']]);
    assert.deepEqual([fromTea('pr.checks-passed'), fromTea('pr.checks-failed')], [['pr:5:g5'], []]);
    assert.deepEqual([fromTea('pr.ready'), fromTea('pr.review-requested'), fromTea('pr.reviewed')], [['ready:1'], ['review-requested:3'], ['review:9', 'review:11']]);
    assert.deepEqual(keys(tea('acme/app', 'pr.reviewed', { states: ['changes-requested'] }, SINCE)), ['review:11']);
    assert.deepEqual(keys(tea('acme/app', 'workflow.completed', { workflows: ['ci.yml'], conclusions: ['failure'] }, SINCE)), ['run:30:1']);
  });

  withEnv({ AZURE_DEVOPS_EXT_PAT: 'pat', AZURE_DEVOPS_ORG_URL: undefined }, () => {
    const pr = (id: number, fields: object) => ({ pullRequestId: id, title: `PR ${id}`, status: 'active', creationDate: OLD, repository: { project: { id: 'p1' } }, reviewers: [{ displayName: 'Bo Lee', uniqueName: 'bo@example.com' }], targetRefName: 'refs/heads/main', createdBy: { uniqueName: 'ana@example.com' }, ...fields });
    const { run, sent } = http({
      '/statuses?': { value: [{ id: 1, state: 'failed', context: { name: 'ci', genre: 'x' }, iterationId: 1 }] },
      'policy/evaluations': { value: [] },
      '/threads?': { value: [
        { id: 1, comments: [{ id: 1, commentType: 'system', content: 'Ana published the pull request', publishedDate: NEW, author: { uniqueName: 'ana@example.com' } }] },
        { id: 2, comments: [{ id: 1, commentType: 'system', content: 'Ana added Bo Lee as a required reviewer', publishedDate: NEW }] },
        { id: 3, properties: { CodeReviewThreadType: { $value: 'VoteUpdate' }, CodeReviewVoteResult: { $value: '10' } }, comments: [{ id: 1, commentType: 'system', content: 'Bo voted 10', publishedDate: NEW, author: { uniqueName: 'bo@example.com' } }] },
        { id: 4, comments: [{ id: 1, commentType: 'text', content: 'Ana published the pull request', publishedDate: NEW }] },
      ] },
      'searchCriteria.status=active': { value: [pr(11, { mergeStatus: 'conflicts', lastMergeSourceCommit: { commitId: 'h11' } }), pr(12, { mergeStatus: 'succeeded', lastMergeSourceCommit: { commitId: 'h12' } })] },
      '/pullrequests?': { value: [pr(8, { creationDate: NEW, labels: [{ name: 'ship', active: true }] }), pr(9, { status: 'completed', closedDate: NEW }), pr(10, { status: 'abandoned', closedDate: NEW, targetRefName: 'refs/heads/dev' })] },
      '/build/builds?': { value: [{ id: 20, status: 'completed', result: 'failed', sourceBranch: 'refs/heads/main', definition: { name: 'ci' }, lastChangedDate: NEW, _links: { web: { href: 'b20' } } }, { id: 21, status: 'completed', result: 'failed', sourceBranch: 'refs/heads/main', definition: { name: 'ci' }, lastChangedDate: NEW, triggerInfo: { 'pr.isFork': 'True' }, _links: { web: { href: 'b21' } } }, { id: 22, status: 'completed', result: 'failed', sourceBranch: 'refs/pull/3/merge', definition: { name: 'ci' }, lastChangedDate: NEW, triggerInfo: { 'pr.sourceBranch': 'refs/heads/cedarloom/flow-1-a1b2c3d4' }, _links: { web: { href: 'b22' } } }] },
      '/_apis/git/repositories/app?': { id: 'r1', name: 'app' },
    });
    const az = azureRepository(run).triggerEvents;
    const fromAz = (event: TriggerEvent, filter: EventFilter = {}) => keys(az('acme/web/app', event, filter, SINCE));
    assert.deepEqual(fromAz('pr.opened', { authors: ['ANA@example.com'], labels: ['ship'] }), ['pr:8']);
    assert.deepEqual(fromAz('pr.merged'), ['pr:9']);
    assert.deepEqual(fromAz('pr.closed', { branches: ['dev'] }), ['pr:10']);
    assert.deepEqual(fromAz('workflow.completed', { workflows: ['ci'], conclusions: ['failure'] }), ['run:20:1']);
    assert.deepEqual(fromAz('pr.conflicted'), ['pr:11:h11']);
    assert.deepEqual(fromAz('pr.checks-failed'), ['pr:11:h11', 'pr:12:h12']);
    assert.deepEqual(fromAz('pr.ready'), ['ready:11:1', 'ready:12:1']);
    assert.deepEqual(fromAz('pr.review-requested', { reviewers: ['BO@example.com'] }), ['review-requested:11:2', 'review-requested:12:2']);
    assert.deepEqual(fromAz('pr.reviewed', { states: ['approved'] }), ['review:11:3', 'review:12:3']);
    assert.deepEqual(fromAz('pr.reviewed', { states: ['changes-requested'] }), []);
    assert.ok(sent.some((r) => r.url.includes('searchCriteria.queryTimeRangeType=closed')));
  });
});

test('declared events read: no provider refuses an event its supportedEvents names', () => {
  const offline = () => { throw new Error('offline'); };
  const values: EventFilter = { labels: ['x'], branches: ['main'], query: ['{}'] };
  for (const [capability, providers] of [['issues', ISSUE_PROVIDERS], ['repository', REPOSITORY_PROVIDERS]] as const) {
    for (const [name, provider] of Object.entries<HostedProvider>(providers)) {
      const names = capability === 'issues' ? { issues: name, repository: 'github' } : { issues: 'github', repository: name };
      const reader = hosted(names, { issues: offline, repository: offline })[capability].triggerEvents;
      for (const event of provider.supportedEvents) {
        const filter = Object.fromEntries(TRIGGER_EVENTS[event].filter.filter((f) => f.required).map((f) => [f.key, values[f.key]]));
        try { reader('o/r', event, filter, SINCE); } catch (e) { assert.doesNotMatch(String(e), /not an? (issue|repository) event/, `${name} ${event}`); }
      }
    }
  }
});

test('forge issue events: issue.matched takes each host\'s own query language, checked before it is sent, and assignee changes come from each host\'s history', () => {
  withEnv({ GITLAB_HOST: 'https://gitlab.example.com', GITLAB_TOKEN: 'gl' }, () => {
    const { run, sent } = http({ 'issues?': [{ iid: 3, title: 'Three', web_url: 'g3', updated_at: NEW }] });
    const lab = gitlabIssues(run).triggerEvents;
    assert.deepEqual(keys(lab('acme/app', 'issue.matched', { query: ['{"labels":["bug","ui"],"assignee_username":"ana"}'] }, SINCE)), ['issue:3']);
    const url = new URL(sent[0]!.url);
    assert.deepEqual([url.searchParams.get('state'), url.searchParams.get('labels'), url.searchParams.get('assignee_username')], ['opened', 'bug,ui', 'ana']);
    assert.throws(() => lab('acme/app', 'issue.matched', { query: ['labels = bug'] }, SINCE), /no filter as JSON/);
    assert.throws(() => lab('acme/app', 'issue.matched', { query: ['{"state":"closed"}'] }, SINCE), /takes labels/);
    assert.throws(() => lab('acme/app', 'issue.matched', { query: ['{"assignee_username":["ana","bo"]}'] }, SINCE), /takes a text/);
    assert.equal(sent.length, 1);
  });
  withEnv({ GITEA_HOST: 'https://gitea.example.com', GITEA_TOKEN: 'gt' }, () => {
    const { run, sent } = http({
      'issues?': [{ number: 4, title: 'Four', html_url: 'g4', updated_at: NEW }],
      'issues/4/timeline': [{ id: 1, type: 'assignees', assignee: { login: 'cy' }, user: { login: 'ana' }, created_at: NEW }, { id: 2, type: 'assignees', removed_assignee: true, assignee: { login: 'cy' }, created_at: NEW }],
    });
    const tea = giteaIssues(run).triggerEvents;
    assert.deepEqual(keys(tea('acme/app', 'issue.matched', { query: ['crash on start'] }, SINCE)), ['issue:4']);
    assert.equal(new URL(sent[0]!.url).searchParams.get('q'), 'crash on start');
    assert.deepEqual(keys(tea('acme/app', 'issue.assigned', { assignees: ['CY'] }, SINCE)), [`assigned:4:${NEW}:cy`]);
    assert.throws(() => tea('acme/app', 'issue.matched', { query: ['  '] }, SINCE), /no search text/);
  });
  withEnv({ AZURE_DEVOPS_ORG_URL: undefined, AZURE_DEVOPS_EXT_PAT: 'pat' }, () => {
    const item = (id: number, project: string) => ({ id, fields: { 'System.Title': `Item ${id}`, 'System.TeamProject': project, 'System.State': id === 7 ? 'Done' : 'Active', 'System.ChangedDate': NEW } });
    const { run, sent } = http({ '/workitemtypes?': { value: [{ name: 'Issue', states: [{ name: 'Done', category: 'Completed' }] }] }, '/wiql?': { workItems: [{ id: 5 }, { id: 6 }, { id: 7 }] }, '/workitemsbatch?': { value: [item(5, 'web'), item(6, 'other'), item(7, 'web')] } });
    const az = azureIssues(run).triggerEvents;
    assert.deepEqual(keys(az('acme/web', 'issue.matched', { query: ["[System.AssignedTo] = @Me"] }, SINCE)), ['issue:5']);
    assert.match(sent.find((r) => r.url.includes('/wiql?'))!.body.query, /AND \[System.State\] NOT IN \('Done'\) AND \(\[System.AssignedTo\] = @Me\) ORDER BY/);
    assert.throws(() => az('acme/web', 'issue.matched', { query: ['[System.Id] > 0 ORDER BY [System.Id]'] }, SINCE), /leave ORDER BY out/);
  });
});

test('github issue editors: a bot is named with its mark, and a deleted account or a history cut short is unknown', { skip: !jqFound }, () => {
  const editors = (edits: unknown[], renames: unknown[], hasNextPage = false) => githubIssues((args: string[]) => (args[1] === 'graphql'
    ? JSON.stringify({ data: { repository: { issueOrPullRequest: { userContentEdits: { pageInfo: { hasNextPage }, nodes: edits.map((editor) => ({ editor })) }, timelineItems: { pageInfo: { hasNextPage: false }, nodes: renames.map((actor) => ({ actor })) } } } } })
    : fakeGh({ 'repos/o/r/issues/1': { ...issue(1, []), state: 'open', body: '', created_at: OLD, user: { login: 'ana' }, author_association: 'OWNER', repository_url: 'https://api.github.com/repos/o/r' } })(args))).read('o/r', 1, true).editors.map((e) => e.author);
  assert.deepEqual(editors([{ __typename: 'Bot', login: 'ana' }, null], [{ __typename: 'Bot', login: 'app' }, { __typename: 'User', login: 'bo' }]), ['ana[bot]', null, 'app[bot]', 'bo']);
  assert.deepEqual(editors([{ __typename: 'User', login: 'bo' }], [], true), [null]);
});

// A gh that answers the REST reads by paths and the editors of each node by edits, null for a node it does not know; asked: the nodes asked for.
const withEdits = (paths: Record<string, unknown>, edits: Record<string, ({ __typename: string; login: string } | null)[]>, hasNextPage = false) => {
  const asked: string[] = [];
  const gh = (args: string[]) => {
    const ids = /nodes\(ids: (\[.*?\])\)/.exec(args.join(' '))?.[1];
    if (ids === undefined) return fakeGh(paths)(args);
    const nodes = JSON.parse(ids) as string[];
    asked.push(...nodes);
    return JSON.stringify({ data: { nodes: nodes.map((id) => (edits[id] ? { userContentEdits: { pageInfo: { hasNextPage }, nodes: edits[id].map((editor) => ({ editor })) } } : null)) } });
  };
  return { gh, asked };
};
const written = (node: string, extra: object = {}) => ({ id: 7, node_id: node, user: { login: 'ana', type: 'User' }, author_association: 'OWNER', body: 'text', created_at: OLD, updated_at: OLD, html_url: 'https://github.com/o/r/text', ...extra });
const names = (posts: { editors: { author: string | null }[] }[]) => posts.map((p) => p.editors.map((e) => e.author));

test('github comment editors: only an edited comment is looked up, each of its editors is named, and one the answer lacks or cuts short is unknown', { skip: !jqFound }, () => {
  const comments = [written('A'), written('B', { updated_at: NEW }), written('C', { updated_at: NEW }), written('D', { updated_at: NEW })];
  const people = { B: [{ __typename: 'User', login: 'ana' }, { __typename: 'User', login: 'bo' }, { __typename: 'Bot', login: 'app' }], C: [null] };
  const issueComments = withEdits({ 'repos/o/r/issues/1/comments': comments }, people);
  assert.deepEqual(names(githubIssues(issueComments.gh).comments('o/r', 1, false)), [[], ['ana', 'bo', 'app[bot]'], [null], [null]]);
  assert.deepEqual(issueComments.asked, ['B', 'C', 'D']);
  assert.deepEqual(names(githubIssues(withEdits({ 'repos/o/r/issues/1/comments': comments.slice(0, 2) }, people, true).gh).comments('o/r', 1, false)), [[], [null]]);
  assert.deepEqual(names(github(withEdits({ 'repos/o/r/issues/1/comments': comments.slice(0, 2) }, people).gh).pullRequestComments('o/r', 1, false)), [[], ['ana', 'bo', 'app[bot]']]);
  assert.deepEqual(names(github(withEdits({ 'repos/o/r/pulls/1/comments': comments.slice(0, 2) }, people).gh).reviewComments('o/r', 1, false)), [[], ['ana', 'bo', 'app[bot]']]);
});

test('github review editors: every review with a text is looked up, as REST dates no edit of one', { skip: !jqFound }, () => {
  const review = (node: string, body: string) => ({ ...written(node, { body, state: 'COMMENTED', submitted_at: OLD }), updated_at: undefined });
  const { gh, asked } = withEdits({ 'repos/o/r/pulls/1/reviews': [review('A', ''), review('B', 'text'), review('C', 'text')] }, { B: [{ __typename: 'User', login: 'bo' }], C: [] });
  assert.deepEqual(names(github(gh).reviews('o/r', 1, false)), [[], ['bo'], []]);
  assert.deepEqual(asked, ['B', 'C']);
});

test('github inventory: an issue names its editors with the listing, and its edited comments theirs', () => {
  const none = { pageInfo: { hasNextPage: false }, nodes: [] }, by = (login: string, __typename = 'User') => ({ __typename, login });
  const node = {
    number: 1, title: 'T', body: 'B', author: by('app', 'Bot'), userContentEdits: { ...none, nodes: [{ editor: by('bo') }] }, timelineItems: { ...none, nodes: [{ actor: by('cy') }] },
    comments: { totalCount: 2, nodes: [{ id: 'A', author: by('ana'), body: 'a', createdAt: OLD, lastEditedAt: null, url: 'u1' }, { id: 'B', author: by('ana'), body: 'b', createdAt: OLD, lastEditedAt: NEW, url: 'u2' }] },
  };
  const gh = (args: string[]) => JSON.stringify(args.join(' ').includes('nodes(ids: ["B"])') ? { data: { nodes: [{ userContentEdits: { ...none, nodes: [{ editor: by('bo') }] } }] } }
    : { data: { repository: { viewerPermission: 'WRITE', issues: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [node] } } } });
  const editor = (author: string) => ({ author, association: 'NONE' });
  assert.deepEqual(githubIssues(gh).inventory('o/r', 'open').issues, [{
    number: 1, title: 'T', body: 'B', author: { login: 'app[bot]' }, editors: [editor('bo'), editor('cy')],
    comments: { totalCount: 2, nodes: [{ author: { login: 'ana' }, body: 'a', createdAt: OLD, url: 'u1', editors: [] }, { author: { login: 'ana' }, body: 'b', createdAt: OLD, url: 'u2', editors: [editor('bo')] }] },
  }]);
  // The editors' read failed: the fetch keeps the pages before it and says so.
  const { issues, complete, failures } = githubIssues((args) => { if (args.join(' ').includes('nodes(ids: ')) throw new Error('API rate limit exceeded'); return gh(args); }).inventory('o/r', 'open');
  assert.deepEqual([issues, complete, failures.map((f) => f.error)], [[], false, ['API rate limit exceeded']]);
});
