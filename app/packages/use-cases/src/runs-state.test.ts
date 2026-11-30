import { RunsState } from '@cedarloom/core';
import { expect, it } from 'vitest';
import type { Exec } from './process-output.ts';
import { runsState } from './runs-state.ts';

const QUERY =
  'gh api graphql -f query=query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) {';
const BRANCH = `${QUERY} defaultBranchRef`;
const OPEN_PULLS =
  'gh pr list -R acme/widgets --state open --limit 100 --json number,title,url,isDraft,reviewDecision,statusCheckRollup';
const ALL_PULLS = 'gh pr list -R acme/widgets --state all --limit 1000 --json headRefName,state,isCrossRepository';
const QUESTIONS =
  'gh issue list -R acme/widgets --label cl:needs-human --state open --limit 1000 --json number,comments,author,body';
const SEARCH =
  'gh issue list -R acme/widgets --search "Issue: acme/widgets#" in:body --state open --limit 1000 --json number,comments,author,body';
const READY_ISSUES =
  'gh api --paginate --slurp repos/acme/widgets/issues?state=open&per_page=100&labels=cl%3Aready-for-agent';

const branch = (policy: string, state: string) =>
  JSON.stringify({
    data: {
      repository: {
        defaultBranchRef: { name: 'main', target: { statusCheckRollup: { state } } },
        policy: { text: policy },
      },
    },
  });

// A REST issue in the slurped list of gh api --paginate.
const issue = (number: number, created: string, labels: string[], [association, login] = ['OWNER', 'acme']) => ({
  number,
  title: `issue ${number}`,
  html_url: `u${number}`,
  created_at: `2026-11-${created}T10:00:00Z`,
  labels: labels.map((name) => ({ name })),
  user: { login },
  author_association: association,
  body: null,
  comments: 0,
});

// Recorded gh output, by the start of the command it answers; the first match wins.
const recorded =
  (recordings: [string, string][]): Exec =>
  (program, args) => {
    const line = [program, ...args].join(' ');
    const stdout = recordings.find(([start]) => line.startsWith(start))?.[1];
    return stdout === undefined ? { status: 1, stdout: '', stderr: 'unrecorded' } : { status: 0, stdout, stderr: '' };
  };

const PICK = recorded([
  [BRANCH, branch('{"startLabel":"agent:go","issues":{"labels":["area:core"]}}', 'FAILURE')],
  [
    'gh api --paginate --slurp repos/acme/widgets/issues?state=open&per_page=100&labels=agent%3Ago,area%3Acore',
    JSON.stringify([
      [
        issue(7, '20', ['agent:go', 'area:core']),
        issue(5, '01', ['agent:go', 'area:core', 'cl:in-progress']),
        issue(3, '02', ['agent:go', 'area:core']),
        issue(4, '03', ['agent:go', 'area:core'], ['MEMBER', 'writer']),
        issue(6, '04', ['agent:go']),
      ],
      [
        issue(8, '05', ['agent:go', 'area:core']),
        issue(9, '06', ['agent:go', 'area:core'], ['COLLABORATOR', 'reader']),
        issue(11, '07', ['agent:go', 'area:core'], ['NONE', 'stranger']),
        { ...issue(2, '08', ['agent:go', 'area:core']), pull_request: {} },
      ],
    ]),
  ],
  [
    ALL_PULLS,
    JSON.stringify([
      { headRefName: 'feat/8-parser', state: 'OPEN', isCrossRepository: false },
      { headRefName: 'fix/3-typo', state: 'CLOSED', isCrossRepository: false },
      { headRefName: 'feat/7-fork', state: 'OPEN', isCrossRepository: true },
    ]),
  ],
  [QUESTIONS, '[]'],
  [SEARCH, '[]'],
  ['gh api repos/acme/widgets/collaborators/writer/permission', '{"permission":"write"}'],
  ['gh api repos/acme/widgets/collaborators/reader/permission', '{"permission":"read"}'],
  [
    `${QUERY} i7: issue(number: 7)`,
    '{"data":{"repository":{"i7":{"number":7,"issueFieldValues":{"nodes":[{"name":"High","field":{"name":"Priority"}}]}},"i3":{"number":3,"issueFieldValues":{"nodes":[]}},"i4":{"number":4,"issueFieldValues":{"nodes":[]}}}}}',
  ],
  [
    OPEN_PULLS,
    JSON.stringify([
      {
        number: 9,
        title: 'feat: parser',
        url: 'u9',
        isDraft: false,
        reviewDecision: 'CHANGES_REQUESTED',
        statusCheckRollup: [
          { status: 'COMPLETED', conclusion: 'SUCCESS' },
          { status: 'COMPLETED', conclusion: 'FAILURE' },
        ],
      },
      {
        number: 10,
        title: 'docs: usage',
        url: 'u10',
        isDraft: true,
        reviewDecision: '',
        statusCheckRollup: [{ status: 'IN_PROGRESS', conclusion: null }, { state: 'SUCCESS' }],
      },
    ]),
  ],
]);

it('lists the issues the policy lets the coordinator pick in pick order, the open pull requests and a red branch', () => {
  const answer = runsState({ exec: PICK, cwd: '.', repositories: ['acme/widgets'] });

  expect(RunsState.parse(answer.result)).toEqual({
    projects: [
      {
        repository: 'acme/widgets',
        defaultBranch: 'main',
        defaultBranchRed: true,
        ready: [
          { number: 7, title: 'issue 7', url: 'u7', priority: 'high' },
          { number: 3, title: 'issue 3', url: 'u3', priority: null },
          { number: 4, title: 'issue 4', url: 'u4', priority: null },
        ],
        pullRequests: [
          { number: 9, title: 'feat: parser', url: 'u9', draft: false, checks: 'failing', review: 'changes-requested' },
          { number: 10, title: 'docs: usage', url: 'u10', draft: true, checks: 'pending', review: 'none' },
        ],
      },
    ],
  });
});

// A project with the default start label whose open issues are given; recordings before the defaults replace them.
const project = (
  issues: object[],
  recordings: [string, string][] = [],
  policy = '{"startLabel":"cl:ready-for-agent"}',
) =>
  recorded([
    ...recordings,
    [BRANCH, branch(policy, 'SUCCESS')],
    [READY_ISSUES, JSON.stringify([issues])],
    [ALL_PULLS, '[]'],
    [QUESTIONS, '[]'],
    [SEARCH, '[]'],
    ['gh api repos/acme/widgets/collaborators/owner/permission', '{"permission":"admin"}'],
    ['gh api repos/acme/widgets/collaborators/mallory/permission', '{"permission":"read"}'],
    [`${QUERY} i`, '{"data":{"repository":{}}}'],
    [OPEN_PULLS, '[]'],
  ]);

// An open question as gh issue list prints it, and an owner comment on it.
const question = (number: number, login: string, body: string, comments: object[] = []) => ({
  number,
  author: { login },
  body,
  comments,
});
const ownerSays = (body: string) => ({
  author: { login: 'acme' },
  authorAssociation: 'OWNER',
  body,
  createdAt: '2026-11-10T10:00:00Z',
});

const readyOf = (exec: Exec) =>
  RunsState.parse(runsState({ exec, cwd: '.', repositories: ['acme/widgets'] }).result).projects[0]?.ready;

const ISSUE_13 = { number: 13, title: 'issue 13', url: 'u13', priority: null };

it('leaves out an issue that an open owner question of a trusted asker names', () => {
  const exec = project(
    [issue(12, '01', ['cl:ready-for-agent']), issue(13, '02', ['cl:ready-for-agent'])],
    [
      [
        QUESTIONS,
        JSON.stringify([
          question(1, 'owner', 'What: merge acme/widgets#9: ship it\r\nIssue: acme/widgets#12\r\n'),
          question(2, 'mallory', 'Issue: acme/widgets#13'),
        ]),
      ],
    ],
  );

  expect(readyOf(exec)).toEqual([ISSUE_13]);
});

// An owner question on when to start the issue, with a Hold option.
const asked = (number: number) =>
  [
    `What: design acme/widgets#${number}: when to start`,
    `Issue: acme/widgets#${number}`,
    '',
    '| Option | Impact | Trade-off |',
    '| --- | --- | --- |',
    '| (a) Start now (Recommended) | ships sooner | the API may change |',
    '| (b) Hold until the API is stable | ships later | no rework |',
  ].join('\n');

it('keeps an issue held after the owner answers its question with a Hold option', () => {
  // The answers took cl:needs-human off both questions, so only the search for their Issue lines finds them.
  const exec = project(
    [issue(12, '01', ['cl:ready-for-agent']), issue(13, '02', ['cl:ready-for-agent'])],
    [
      [
        SEARCH,
        JSON.stringify([
          question(1, 'owner', asked(12), [ownerSays('b')]),
          question(2, 'owner', asked(13), [ownerSays('a')]),
        ]),
      ],
    ],
  );

  expect(readyOf(exec)).toEqual([ISSUE_13]);
});

it('leaves out a card edited after its approval', () => {
  const ownerComment = { created_at: '2026-11-10T10:00:00Z', user: { login: 'acme' }, author_association: 'OWNER' };
  const comments = (hash: string) => JSON.stringify([[{ ...ownerComment, body: `Approved card: sha256 ${hash}` }]]);
  const exec = project(
    [
      { ...issue(12, '01', ['cl:ready-for-agent']), body: 'Ship the lexer, now with a cache.', comments: 1 },
      { ...issue(13, '02', ['cl:ready-for-agent']), body: 'Ship the parser.', comments: 1 },
    ],
    [
      [
        'gh api --paginate --slurp repos/acme/widgets/issues/12/comments',
        // sha256 of "issue 12\nShip the lexer.", the text before the edit.
        comments('807e86b790e31901fdea6a3bdb5300121bdae8b46668100c1a697ad08912d3ff'),
      ],
      [
        'gh api --paginate --slurp repos/acme/widgets/issues/13/comments',
        // sha256 of "issue 13\nShip the parser."
        comments('c96266a858f8577ca8b0d9fdb0ecf88f0500e66804e2331761d1334248ce0415'),
      ],
    ],
  );

  expect(readyOf(exec)).toEqual([ISSUE_13]);
});

it('compares labels without case', () => {
  const exec = project([
    issue(12, '01', ['cl:ready-for-agent', 'CL:Deferred']),
    issue(13, '02', ['CL:Ready-For-Agent']),
  ]);

  expect(readyOf(exec)).toEqual([ISSUE_13]);
});

it.each(['{"startLabel":"CL:Triage"}', '{"startLabel":"cl:ready-for-agent","sandbox":{"allowedDomains":[]}}'])(
  'refuses a policy the coordinator refuses: %s',
  (policy) => {
    const answer = runsState({ exec: project([], [], policy), cwd: '.', repositories: ['acme/widgets'] });

    expect(answer.refusals).toEqual([{ code: 'policy.invalid', params: { repository: 'acme/widgets' } }]);
  },
);
