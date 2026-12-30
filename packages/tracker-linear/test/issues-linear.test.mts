import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { hosted } from '@cedarloom/providers/registry';
import { linearIssues } from '../src/issues.mts';

const FIXTURES = fileURLToPath(new URL('./fixtures/linear', import.meta.url));
const load = (name: string) => {
  const f = JSON.parse(readFileSync(join(FIXTURES, `${name}.json`), 'utf8'));
  return JSON.stringify({ status: f.status, headers: f.headers ?? {}, body: JSON.stringify(f.body) });
};

const sentBy = (args: string[], input?: string) => {
  const parsed = input ? JSON.parse(input) : {};
  return { method: args[0]!, url: args[1]!, headers: parsed.headers ?? {}, body: parsed.body ? JSON.parse(parsed.body) : undefined };
};
// A query's points by Linear's published rules: 0.1 a property, 1 an object, a connection's children times its first, 50 without one.
const points = (query: string, variables: Record<string, unknown> = {}): number => {
  const tokens = query.slice(query.indexOf('{')).match(/"(?:[^"\\]|\\.)*"|\$?\w+|[^\s\w]/g) ?? [];
  let i = 0;
  // In tenths of a point: the fields up to the closing brace, and what one of nodes holds, which its connection multiplies.
  const fields = (): { sum: number; nodes: number | null } => {
    let sum = 0;
    let nodes: number | null = null;
    for (i++; tokens[i] !== '}'; ) {
      const name = tokens[i++];
      let first = 50;
      if (tokens[i] === '(') {
        for (let depth = 0; ; i++) {
          if (tokens[i] === '(') depth++;
          else if (tokens[i] === ')' && --depth === 0) break;
          else if (depth === 1 && tokens[i] === 'first') first = Number(tokens[i + 2]!.startsWith('$') ? variables[tokens[i + 2]!.slice(1)] : tokens[i + 2]);
        }
        i++;
      }
      if (tokens[i] !== '{') { sum += 1; continue; }
      const inner = fields();
      if (name === 'nodes') nodes = 10 + inner.sum;
      else sum += inner.nodes === null ? 10 + inner.sum : first * inner.nodes + inner.sum;
    }
    i++;
    return { sum, nodes };
  };
  return Math.ceil(fields().sum / 10);
};
// Replays the recorded answers, and holds every query sent below half of the 10,000 points Linear refuses above.
const replay = (steps: string[]) => {
  const calls: ReturnType<typeof sentBy>[] = [];
  let i = 0;
  const run = (args: string[], input?: string) => {
    const sent = sentBy(args, input);
    calls.push(sent);
    const cost = points(sent.body.query, sent.body.variables);
    assert.ok(cost < 5000, `${cost} points: ${sent.body.query}`);
    const next = steps[i++];
    assert.ok(next, `unexpected call #${i}: ${args.join(' ')}`);
    return next.startsWith('{') ? next : load(next);
  };
  return { run, calls };
};

test('linear registry: constructed through hosted', () => {
  const { run } = replay(['id']);
  const p = hosted({ repository: 'github', issues: 'linear' }, { issues: run }).issues;
  assert.equal(p.id('ENG', 42), '1a2b3c4d-5e6f-7a8b-9c0d-1e2f3a4b5c6d');
});

test('linear reads: list, updatedSince, view, read, closing, issue, labelled, id, lastComment', () => {
  const prevHost = process.env['LINEAR_HOST'];
  delete process.env['LINEAR_HOST'];
  try {
    const { run, calls } = replay(['list']);
    const listed = linearIssues(run).list('ENG', { state: 'open', label: 'cl:ready', search: 'in:title "OAuth" author:@me', limit: 10 });
    assert.equal(calls[0]!.url, 'https://api.linear.app/graphql');
    assert.deepEqual(calls[0]!.body.variables.filter, {
      team: { key: { eq: 'ENG' } },
      state: { type: { nin: ['completed', 'canceled', 'duplicate'] } },
      labels: { some: { name: { eqIgnoreCase: 'cl:ready' } } },
      title: { containsIgnoreCase: 'OAuth' },
      creator: { isMe: { eq: true } },
    });
    assert.equal(listed.length, 2);
    assert.deepEqual(listed[0], {
      number: 42,
      title: 'Fix OAuth token expiration bug',
      state: 'OPEN',
      body: 'Users are logged out randomly after token expiration.',
      url: 'https://linear.app/acme/issue/ENG-42/fix-oauth-token-expiration-bug',
      labels: [{ name: 'cl:ready' }, { name: 'bug' }],
      assignees: ['jane@example.com'],
      createdAt: '2026-12-10T10:00:00.000Z',
      updatedAt: '2026-12-11T12:00:00.000Z',
      closedAt: null,
    });
    assert.equal(listed[1]!.state, 'CLOSED');
    assert.equal(listed[1]!.closedAt, '2026-12-10T09:00:00.000Z');
  } finally {
    if (prevHost === undefined) delete process.env['LINEAR_HOST'];
    else process.env['LINEAR_HOST'] = prevHost;
  }
  {
    const { run } = replay(['updated-since']);
    assert.deepEqual(linearIssues(run).updatedSince('ENG', '2026-12-10T00:00:00.000Z', 20), [
      { number: 42, url: 'https://linear.app/acme/issue/ENG-42', title: 'Fix OAuth token expiration bug', user: { login: 'jane@acme.example' }, labels: ['cl:ready'], createdAt: '2026-12-10T08:00:00.000Z', pullRequest: false },
    ]);
  }
  {
    const { run } = replay(['view']);
    assert.deepEqual(linearIssues(run).view('ENG', 42), {
      state: 'CLOSED',
      stateReason: 'COMPLETED',
      title: 'Fix OAuth token expiration bug',
      body: 'Users are logged out randomly after token expiration.',
      labels: [{ name: 'bug' }],
      milestone: 'v1.2',
      createdAt: '2026-12-10T10:00:00.000Z',
      updatedAt: '2026-12-11T12:00:00.000Z',
    });
  }
  {
    const { run } = replay(['read']);
    assert.deepEqual(linearIssues(run).read('ENG', 42), {
      author: 'jane@acme.example',
      association: 'OWNER',
      editors: [],
      body: 'Users are logged out randomly.',
      at: '2026-12-10T10:00:00.000Z',
      url: 'https://linear.app/acme/issue/ENG-42/fix-oauth-token-expiration-bug',
      number: 42,
      title: 'Fix OAuth token expiration bug',
      state: 'OPEN',
      labels: [{ name: 'cl:ready' }],
      repo: 'ENG',
      pullRequest: false,
    });
  }
  {
    const { run } = replay(['closing', 'not-found']);
    const p = linearIssues(run);
    assert.deepEqual(p.closing('ENG', 42), {
      state: 'OPEN',
      labels: ['cl:ready'],
      closedBy: [
        { number: 101, state: 'OPEN', headRefName: 'fix/oauth', headRefOid: 'abc1234', isCrossRepository: false },
        { number: 99, state: 'CLOSED', headRefName: 'old/oauth', headRefOid: 'def5678', isCrossRepository: true },
      ],
    });
    assert.equal(p.closing('ENG', 999), null);
  }
  {
    const { run } = replay(['closing', 'not-found']);
    const p = linearIssues(run);
    assert.deepEqual(p.issue('ENG', 42), {
      state: 'OPEN',
      title: 'Fix OAuth token expiration bug',
      body: 'Users are logged out randomly.',
      createdAt: '2026-12-10T10:00:00.000Z',
      updatedAt: '2026-12-11T12:00:00.000Z',
      labels: ['cl:ready'],
      closedBy: [{ state: 'OPEN', isCrossRepository: false }],
    });
    assert.equal(p.issue('ENG', 999), null);
  }
  {
    const { run } = replay(['labelled']);
    assert.deepEqual(linearIssues(run).labelled([{ repo: 'ENG', number: 42 }, { repo: 'ENG', number: 999 }]), [
      {
        labels: ['cl:ready'],
        added: [{ label: 'cl:ready', labelUpdatedAt: '2026-12-01T00:00:00.000Z', at: '2026-12-10T11:00:00.000Z', actor: 'jane@acme.example' }],
      },
      null,
    ]);
  }
  {
    const { run } = replay(['last-comment']);
    assert.equal(linearIssues(run).lastComment('ENG', 42), 'Root cause identified in the auth module.');
  }
});

test('linear writes: create, edit, close, reopen, labels, comments, history and blockers', () => {
  {
    const { run, calls } = replay(['team', 'create-label', 'create']);
    const url = linearIssues(run).create('ENG', 'Fix authentication bug', ['bug', 'security'], 'Body');
    assert.equal(url, 'https://linear.app/acme/issue/ENG-43/fix-authentication-bug');
    assert.deepEqual(calls[2]!.body.variables.input.labelIds, ['lbl-bug', 'lbl-sec']);
  }
  {
    const refused = JSON.stringify({ status: 200, headers: {}, body: JSON.stringify({ data: { issueLabelCreate: { success: false, issueLabel: null } } }) });
    const { run } = replay(['team', refused]);
    assert.throws(() => linearIssues(run).create('ENG', 'Title', ['security'], 'Body'), /failed to create label security/);
  }
  {
    const { run, calls } = replay(['team', 'team', 'milestones', 'edit']);
    linearIssues(run).edit('ENG', 42, { title: 'Updated', body: 'New body', addLabels: ['bug'], removeLabels: ['cl:ready'], milestone: 'v1.2' });
    assert.deepEqual(calls[3]!.body.variables, {
      id: 'ENG-42',
      input: { title: 'Updated', description: 'New body', addedLabelIds: ['lbl-bug'], removedLabelIds: ['lbl-ready'], projectMilestoneId: 'ms-1' },
    });
  }
  {
    const { run, calls } = replay(['comment', 'add-blocker', 'team', 'edit']);
    const p = linearIssues(run);
    assert.equal(p.canCloseAsDuplicate(), true);
    p.close('ENG', 42, { duplicateOf: 10, comment: 'Duplicate of ENG-10' });
    assert.deepEqual(calls[1]!.body.variables.input, { issueId: 'ENG-42', relatedIssueId: 'ENG-10', type: 'duplicate' });
    assert.equal(calls.length, 2);
    p.close('ENG', 42, { reason: 'not planned' });
    assert.deepEqual(calls[3]!.body.variables.input, { stateId: 'st-canceled' });
  }
  {
    const { run, calls } = replay(['team', 'edit']);
    linearIssues(run).reopen('ENG', 42);
    assert.deepEqual(calls[1]!.body.variables.input, { stateId: 'st-todo' });
  }
  {
    const { run, calls } = replay(['team', 'add-label', 'issue-labels', 'remove-label', 'issue-labels']);
    const p = linearIssues(run);
    p.addLabel('ENG', 42, 'cl:ready');
    assert.deepEqual(calls[1]!.body.variables, { id: 'ENG-42', labelId: 'lbl-ready' });
    p.removeLabel('ENG', 42, 'cl:ready');
    assert.deepEqual(calls[3]!.body.variables, { id: '1a2b3c4d-5e6f-7a8b-9c0d-1e2f3a4b5c6d', labelId: 'lbl-ready' });
    assert.throws(() => p.removeLabel('ENG', 42, 'absent'), /HTTP 404/);
  }
  {
    const { run, calls } = replay(['team', 'create-label']);
    const p = linearIssues(run);
    p.createLabel('ENG', { name: 'security', description: 'Security issues', color: 'ef4444' });
    assert.deepEqual(calls[1]!.body.variables.input, { teamId: '9cfb482a-81e3-4154-b5b9-2c805e70a02d', name: 'security', description: 'Security issues', color: '#ef4444' });
  }
  {
    const { run } = replay(['comments', 'comment']);
    const p = linearIssues(run);
    assert.deepEqual(p.comments('ENG', 42, false), [
      { author: 'jane@acme.example', association: 'OWNER', editors: [], body: 'First comment', at: '2026-12-10T11:00:00.000Z', url: 'https://linear.app/acme/issue/ENG-42#comment-1' },
      { author: 'john@acme.example', association: 'NONE', editors: [], body: 'Second comment', at: '2026-12-10T12:00:00.000Z', url: 'https://linear.app/acme/issue/ENG-42#comment-2' },
    ]);
    assert.equal(p.comment('ENG', 42, 'New note'), 'https://linear.app/acme/issue/ENG-42#comment-3');
  }
  {
    const { run } = replay(['history', 'history']);
    const p = linearIssues(run);
    const expected = [
      { event: 'labeled', label: 'cl:ready', actor: 'jane@acme.example', at: '2026-12-10T10:30:00.000Z' },
      { event: 'unlabeled', label: 'cl:ready', actor: 'jane@acme.example', at: '2026-12-10T13:00:00.000Z' },
      { event: 'closed', label: null, actor: 'jane@acme.example', at: '2026-12-10T13:00:00.000Z' },
    ];
    assert.deepEqual(p.events('ENG', 42, false), expected);
    assert.deepEqual(p.timeline('ENG', 42), expected);
  }
  {
    const { run, calls } = replay(['blockers', 'add-blocker', 'blockers', 'remove-blocker']);
    const p = linearIssues(run);
    assert.deepEqual(p.blockers('ENG', 42, false), [{ repo: 'ENG', number: 12, state: 'OPEN', stateReason: null }]);
    p.addBlocker('ENG', 42, '9a8b7c6d-5e4f-3a2b-1c0d-9e8f7a6b5c4d');
    assert.deepEqual(calls[1]!.body.variables.input, { issueId: '9a8b7c6d-5e4f-3a2b-1c0d-9e8f7a6b5c4d', relatedIssueId: 'ENG-42', type: 'blocks' });
    p.removeBlocker('ENG', 42, '9a8b7c6d-5e4f-3a2b-1c0d-9e8f7a6b5c4d');
    assert.deepEqual(calls[3]!.body.variables, { id: 'rel-1' });
  }
});

test('linear: after a 429 no request goes out before its time', () => {
  let asked = 0;
  const run = () => { asked += 1; return JSON.stringify({ status: 429, headers: { 'retry-after': '30' }, body: '' }); };
  for (let i = 0; i < 2; i++) assert.throws(() => linearIssues(run).view('ENG', 1), /HTTP 429.*Retry-After: 30s/);
  assert.equal(asked, 1);
});

test('linear inventory and solved', () => {
  const { run } = replay([
    JSON.stringify({
      status: 200,
      headers: {},
      body: JSON.stringify({
        data: {
          issues: {
            nodes: [{
              id: 'lin-1',
              number: 42,
              title: 'Fix OAuth',
              description: 'Details',
              url: 'https://linear.app/acme/issue/ENG-42/fix-oauth',
              createdAt: '2026-12-10T10:00:00.000Z',
              updatedAt: '2026-12-11T12:00:00.000Z',
              completedAt: null,
              canceledAt: null,
              state: { id: 's1', name: 'In Progress', type: 'started' },
              creator: { displayName: 'jdoe', email: 'jane@acme.example' },
              assignee: { displayName: 'alice', email: 'alice@acme.example' },
              projectMilestone: { id: 'm1', name: 'v1.2' },
              labels: { nodes: [{ id: 'l1', name: 'bug' }] },
              comments: { nodes: [{ body: 'Looks good', createdAt: '2026-12-10T11:00:00.000Z', url: 'https://linear.app/c/1', user: { displayName: 'bob', email: 'bob@acme.example' } }], pageInfo: { hasNextPage: false } },
              attachments: { nodes: [{ url: 'https://github.com/acme/repo/pull/101', metadata: { number: 101, status: 'merged' } }] },
            }],
            pageInfo: { hasNextPage: false, endCursor: null },
          },
        },
      }),
    }),
    'closing',
    'not-found',
  ]);
  const p = linearIssues(run);
  const inv = p.inventory('ENG', 'open');
  assert.equal(inv.complete, true);
  assert.equal(inv.viewerPermission, null);
  assert.deepEqual(inv.failures, []);
  assert.equal(inv.issues.length, 1);
  assert.equal(inv.issues[0]!['number'], 42);
  assert.deepEqual(inv.issues[0]!['author'], { login: 'jane@acme.example' });
  assert.deepEqual((inv.issues[0]!['comments'] as { nodes: unknown }).nodes, [{ author: { login: 'bob@acme.example' }, body: 'Looks good', createdAt: '2026-12-10T11:00:00.000Z', url: 'https://linear.app/c/1' }]);
  assert.deepEqual((inv.issues[0]!['closedByPullRequestsReferences'] as { nodes: unknown }).nodes, [{ number: 101, state: 'MERGED', mergedAt: null }]);

  const solved = p.solved('ENG', [42, 999]);
  assert.equal(solved.repo, 'ENG');
  assert.deepEqual(solved.issues.get(42), {
    title: 'Fix OAuth token expiration bug',
    body: 'Users are logged out randomly.',
    labels: ['cl:ready'],
    closedBy: [
      { title: '', merged: false, mergedAt: null, baseRefOid: '', mergeCommit: null, baseRepository: 'acme/app', changedFiles: 0, files: [] },
      { title: '', merged: false, mergedAt: null, baseRefOid: '', mergeCommit: null, baseRepository: 'acme/app', changedFiles: 0, files: [] },
    ],
  });
  assert.equal(solved.issues.has(999), false);
});

test('linear pull request links: those of GitHub, GitLab, Gitea and Forgejo count, with their repository, and no other link', () => {
  const linked = (...urls: string[]) => JSON.stringify({ status: 200, headers: {}, body: JSON.stringify({ data: { issue: { title: 'T', state: { id: 's', name: 'Todo', type: 'unstarted' }, attachments: { nodes: urls.map((url) => ({ url, metadata: { status: 'merged' } })) } } } }) });
  const links = [
    'https://github.com/acme/app/pull/1', 'https://gitlab.com/acme/app/-/merge_requests/2', 'https://gitlab.example.com/acme/web/app/-/merge_requests/3/diffs',
    'https://gitea.com/acme/app/pulls/4', 'https://codeberg.org/acme/app/pulls/5#issuecomment-1', 'https://example.com/git/acme/app/pulls/6/files',
  ];
  const others = ['https://github.com/acme/app/issues/7', 'https://gitlab.com/acme/app/-/issues/8', 'https://gitea.com/acme/app/pulls', 'https://github.com/acme/app/blob/main/docs/pull/9', 'https://example.com/?next=/acme/app/pulls/10'];
  const p = linearIssues(replay([linked(...links, ...others), linked(...links, ...others)]).run);
  assert.deepEqual(p.closing('ENG', 1)!.closedBy.map((pr) => [pr.number, pr.state]), [[1, 'MERGED'], [2, 'MERGED'], [3, 'MERGED'], [4, 'MERGED'], [5, 'MERGED'], [6, 'MERGED']]);
  assert.deepEqual(p.solved('ENG', [1]).issues.get(1)!.closedBy.map((pr) => pr.baseRepository), ['acme/app', 'acme/app', 'acme/web/app', 'acme/app', 'acme/app', 'acme/app']);
});

// A Linear issue as the read query returns it, last changed with the given history entries, or at updatedAt; a comment as the comments query returns it.
const issueWith = (nodes: object[], hasNextPage = false, updatedAt = '2026-12-10T10:00:00.000Z') => JSON.stringify({ status: 200, headers: {}, body: JSON.stringify({ data: { issue: { id: 'i', number: 42, title: 'T', description: 'Body', url: 'u', createdAt: '2026-12-10T10:00:00.000Z', updatedAt, state: { id: 's', name: 'Todo', type: 'unstarted' }, creator: { email: 'jane@acme.example' }, team: { id: 't', key: 'ENG' }, labels: { nodes: [] }, history: { pageInfo: { hasNextPage }, nodes: nodes.map((n) => ({ updatedAt, ...n })) } } } }) });
const commentWith = (editedAt: string | null) => JSON.stringify({ status: 200, headers: {}, body: JSON.stringify({ data: { issue: { comments: { nodes: [{ body: 'C', createdAt: '2026-12-10T11:00:00.000Z', editedAt, url: 'c', user: { email: 'jane@acme.example' } }], pageInfo: { hasNextPage: false } } } } }) });

test('linear outside edit: a title or description edit by another account, an unnamed one or a cut-short history is listed, an unedited one is not', () => {
  const editors = (nodes: object[], more?: boolean, updatedAt?: string) => linearIssues(replay([issueWith(nodes, more, updatedAt)]).run).read('ENG', 42).editors;
  assert.deepEqual(editors([{ updatedDescription: true, actor: { email: 'mallory@acme.example' } }]), [{ author: 'mallory@acme.example', association: 'NONE' }]);
  assert.deepEqual(editors([{ updatedDescription: true, actor: null }]), [{ author: null, association: 'NONE' }]);
  assert.deepEqual(editors([{ updatedDescription: true, actor: { email: 'jane@acme.example' }, descriptionUpdatedBy: [{ email: 'mallory@acme.example' }, { email: 'jane@acme.example' }] }]).map((e) => e.author), ['mallory@acme.example', 'jane@acme.example', 'jane@acme.example']);
  assert.deepEqual(editors([{ updatedDescription: true, actor: { email: 'jane@acme.example' } }]), [{ author: 'jane@acme.example', association: 'NONE' }]);
  assert.deepEqual(editors([{ updatedDescription: true, actorId: 'gone', actor: null, descriptionUpdatedBy: [{ email: 'jane@acme.example' }] }]).map((e) => e.author), [null, 'jane@acme.example']);
  assert.deepEqual(editors([{ updatedDescription: false, actor: { email: 'mallory@acme.example' } }]), []);
  assert.deepEqual(editors([{ fromTitle: 'S', toTitle: 'T', actor: { email: 'mallory@acme.example' } }]), [{ author: 'mallory@acme.example', association: 'NONE' }]);
  assert.deepEqual(editors([{ fromTitle: 'S', toTitle: 'T', actor: null }]), [{ author: null, association: 'NONE' }]);
  assert.deepEqual(editors([{ fromTitle: 'S', toTitle: 'T', updatedDescription: true, actor: null, descriptionUpdatedBy: [{ email: 'jane@acme.example' }] }]).map((e) => e.author), [null, 'jane@acme.example']);
  assert.deepEqual(editors([], true), [{ author: null, association: 'NONE' }]);
  // Changed a minute after its creation, which no entry tells.
  assert.deepEqual(editors([], false, '2026-12-10T10:01:00.000Z'), [{ author: null, association: 'NONE' }]);
  assert.deepEqual(editors([{ updatedAt: '2026-12-10T10:20:00.000Z' }], false, '2026-12-10T10:30:00.000Z'), [{ author: null, association: 'NONE' }]);
});

test('linear outside edit: an edited comment names no editor and is listed as an unknown one', () => {
  assert.deepEqual(linearIssues(replay([commentWith('2026-12-11T00:00:00.000Z')]).run).comments('ENG', 42, false)[0]!.editors, [{ author: null, association: 'NONE' }]);
  assert.deepEqual(linearIssues(replay([commentWith(null)]).run).comments('ENG', 42, false)[0]!.editors, []);
});

// An issue jane created with labels, as the history and labelled queries return it.
const createdIssue = (labels: string[], updatedAt: string, more: object = {}, history: object = {}) => ({
  number: 42, createdAt: '2026-12-10T10:00:00.000Z', updatedAt, creator: { email: 'jane@acme.example' },
  labels: { nodes: labels.map((name) => ({ name, updatedAt: '2026-12-01T00:00:00.000Z' })) }, comments: { nodes: [] }, attachments: { nodes: [] },
  ...more, history: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null }, ...history },
});

test('linear created with a label: it counts as the creator\'s, as an unknown account\'s where a change is not recorded, and not at all where the history is cut short', () => {
  const at = '2026-12-10T10:00:00.000Z', later = '2026-12-10T10:01:00.000Z';
  const events = (issue: object) => linearIssues(replay([answer({ issue })]).run).events('ENG', 42, false).map((e) => [e.event, e.label, e.actor, e.at]);
  const added = (issue: object) => linearIssues(replay([answer({ issues: { nodes: [issue] } })]).run).labelled([{ repo: 'ENG', number: 42 }])[0]!.added;
  const own = createdIssue(['cl:ready'], '2026-12-10T10:00:00.040Z');
  assert.deepEqual(events(own), [['labeled', 'cl:ready', 'jane@acme.example', at]]);
  assert.deepEqual(added(own), [{ label: 'cl:ready', labelUpdatedAt: '2026-12-01T00:00:00.000Z', at, actor: 'jane@acme.example' }]);
  const changed = createdIssue(['cl:ready'], later);
  assert.deepEqual(events(changed), [['labeled', 'cl:ready', null, at]]);
  assert.equal(added(changed)[0]!.actor, null);
  // A comment is no entry of the history.
  assert.deepEqual(events(createdIssue(['cl:ready'], later, { comments: { nodes: [{ updatedAt: later }] } })), [['labeled', 'cl:ready', 'jane@acme.example', at]]);
  const entry = { createdAt: later, updatedAt: later, actor: { email: 'mallory@acme.example' }, addedLabels: [{ name: 'cl:ready', updatedAt: '2026-12-01T00:00:00.000Z' }] };
  assert.deepEqual(events(createdIssue(['bug', 'cl:ready'], later, {}, { nodes: [entry] })), [['labeled', 'bug', 'jane@acme.example', at], ['labeled', 'cl:ready', 'mallory@acme.example', later]]);
  assert.deepEqual(events(createdIssue(['cl:ready'], at, { creator: null })), [['labeled', 'cl:ready', null, at]]);
  assert.deepEqual(events(createdIssue(['cl:ready'], at, {}, { pageInfo: { hasNextPage: true, endCursor: null } })), []);
  assert.deepEqual(added(createdIssue(['cl:ready'], at, {}, { pageInfo: { hasNextPage: true } })), []);
});

const answer = (data: unknown) => JSON.stringify({ status: 200, headers: {}, body: JSON.stringify({ data }) });

test("linear points: Linear's own examples count as documented, and the reads of many issues stay below the limit at their full size", () => {
  assert.equal(points('query { user(id: "me") { createdIssues { nodes { id title createdAt } } } }'), 66);
  assert.equal(points('query { user(id: "me") { createdIssues(first: 10) { nodes { id title createdAt } } } }'), 14);
  const more = { hasNextPage: true, endCursor: 'c' };
  const numbers = Array.from({ length: 170 }, (_, n) => n + 1);
  const { run, calls } = replay([
    'list', 'updated-since', 'list', 'list', ...Array<string>(4).fill('list'), ...Array<string>(12).fill('labelled'),
    answer({ teams: { nodes: [{ id: 't', key: 'ENG', states: { nodes: [] }, labels: { nodes: [{ id: 'a', name: 'a' }], pageInfo: more } }] }, issueLabels: { nodes: [{ id: 'b', name: 'b' }], pageInfo: more } }),
    answer({ team: { labels: { nodes: [{ id: 'c', name: 'c' }] } } }),
    answer({ issueLabels: { nodes: [{ id: 'd', name: 'd' }] } }),
    answer({ issue: { relations: { nodes: [] } } }),
    answer({ viewer: { email: 'jane@acme.example' } }),
    answer({ viewer: { admin: true } }),
  ]);
  const p = linearIssues(run);
  p.list('ENG', { state: 'all', limit: 1000 });
  p.updatedSince('ENG', '2026-12-10T00:00:00.000Z', 1000);
  assert.deepEqual(p.inventory('ENG', 'all').failures, []);
  p.triggerEvents('ENG', 'issue.matched', { query: ['{}'] }, '2026-12-10T00:00:00Z');
  p.origins('ENG', numbers);
  p.labelled(numbers.map((number) => ({ repo: 'ENG', number })));
  assert.deepEqual(p.labelNames('ENG'), ['a', 'c', 'b', 'd']);
  p.blocking('ENG', 42);
  p.login();
  p.viewerPermission('ENG');
  assert.equal(calls.length, 26);
});

test('linear labelled: the tasks of two teams are read by number, a missing one leaves the others, whatever case the team key has', () => {
  const issue = (number: number, label: string) => ({ number, labels: { nodes: [{ name: label }] }, history: { nodes: [] } });
  const { run, calls } = replay([answer({ issues: { nodes: [issue(7, 'c'), issue(42, 'a')] } }), answer({ issues: { nodes: [issue(42, 'b')] } })]);
  assert.deepEqual(linearIssues(run).labelled([{ repo: 'eng', number: 42 }, { repo: 'OPS', number: 42 }, { repo: 'eng', number: 999 }, { repo: 'ENG', number: 7 }]), [
    { labels: ['a'], added: [] }, { labels: ['b'], added: [] }, null, { labels: ['c'], added: [] },
  ]);
  assert.deepEqual(calls[0]!.body.variables, { filter: { team: { key: { eqIgnoreCase: 'eng' } }, number: { in: [42, 999, 7] } }, first: 3 });
});

test('linear duplicate: an issue in the duplicate state is closed as a duplicate, also as a blocker, and the move to it closes', () => {
  const state = { id: 's', name: 'Merged away', type: 'duplicate' };
  const p = linearIssues(replay([
    answer({ issue: { number: 42, title: 'T', url: 'u', createdAt: 'c', updatedAt: 'u', state } }),
    answer({ issue: { id: 'i', inverseRelations: { nodes: [{ id: 'r', type: 'blocks', issue: { id: 'b', number: 12, state, team: { key: 'ENG' } } }] } } }),
    answer({ issue: { createdAt: '2026-12-10T10:00:00.000Z', updatedAt: '2026-12-10T10:00:00.000Z', history: { pageInfo: { hasNextPage: false }, nodes: [{ createdAt: '2026-12-10T10:00:00.000Z', updatedAt: '2026-12-10T10:00:00.000Z', actor: null, fromState: { type: 'started' }, toState: state }] } } }),
  ]).run);
  const { state: read, stateReason } = p.view('ENG', 42);
  assert.deepEqual([read, stateReason], ['CLOSED', 'DUPLICATE']);
  assert.deepEqual(p.blockers('ENG', 42, false), [{ repo: 'ENG', number: 12, state: 'CLOSED', stateReason: 'DUPLICATE' }]);
  assert.deepEqual(p.events('ENG', 42, false).map((e) => e.event), ['moved', 'closed']);
});

test('linear origins: one read by number, an issue it does not hold left out, an integration as a bot, unless it names the person it wrote for', () => {
  const nodes = [{ number: 42, title: 'A', description: 'B', creator: { email: 'ada@example.com', admin: true }, labels: { nodes: [{ name: 'cl:p1' }] } }, { number: 43, title: 'C', description: null, creator: null, botActor: { name: 'Sentry', userDisplayName: null }, labels: { nodes: [] } }, { number: 44, title: 'D', description: null, creator: null, botActor: { name: 'Slack', userDisplayName: 'Rita' }, labels: { nodes: [] } }];
  const { run, calls } = replay([JSON.stringify({ status: 200, headers: {}, body: JSON.stringify({ data: { issues: { nodes } } }) })]);
  assert.deepEqual([...linearIssues(run).origins('ENG', [42, 43, 44, 999])], [
    [42, { title: 'A', author: 'ada@example.com', association: 'OWNER', bot: false, labels: ['cl:p1'], body: 'B' }],
    [43, { title: 'C', author: 'Sentry', association: 'NONE', bot: true, labels: [], body: '' }],
    [44, { title: 'D', author: null, association: 'NONE', bot: false, labels: [], body: '' }],
  ]);
  assert.deepEqual(calls[0]!.body.variables, { filter: { team: { key: { eqIgnoreCase: 'ENG' } }, number: { in: [42, 43, 44, 999] } }, first: 4 });
});
