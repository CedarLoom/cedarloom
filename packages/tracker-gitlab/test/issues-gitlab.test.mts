import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { hosted } from '@cedarloom/providers/registry';
import { gitlabIssues } from '../src/issues.mts';

const FIXTURES = fileURLToPath(new URL('./fixtures/gitlab', import.meta.url));
const load = (name: string) => {
  const f = JSON.parse(readFileSync(join(FIXTURES, `${name}.json`), 'utf8'));
  return JSON.stringify({ status: f.status, headers: f.headers ?? {}, body: typeof f.body === 'string' ? f.body : JSON.stringify(f.body) });
};

const withEnv = <T,>(vars: Record<string, string | undefined>, fn: () => T): T => {
  const prev: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(vars)) {
    prev[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try { return fn(); } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
};

const graphqlReply = (issue: unknown) => JSON.stringify({ status: 200, headers: {}, body: JSON.stringify({ data: { project: { issue } } }) });
// An issue's system notes, each by its action and account.
const notesReply = (notes: [action: string | null, by: string | null][], hasNextPage = false) => graphqlReply({ notes: { pageInfo: { hasNextPage }, nodes: notes.map(([action, by]) => ({ author: by && { username: by }, systemNoteMetadata: action && { action } })) } });
const unedited = notesReply([]);

const sentBy = (args: string[], input?: string) => {
  const parsed = input ? JSON.parse(input) : {};
  return { method: args[0]!, url: args[1]!, headers: parsed.headers ?? {}, body: parsed.body ? JSON.parse(parsed.body) : undefined };
};
const replay = (steps: string[]) => {
  const calls: ReturnType<typeof sentBy>[] = [];
  let i = 0;
  const run = (args: string[], input?: string) => {
    calls.push(sentBy(args, input));
    const next = steps[i++];
    assert.ok(next, `unexpected call #${i}: ${args.join(' ')}`);
    return next.startsWith('{') ? next : load(next);
  };
  return { run, calls };
};

test('gitlab registry and reads', () => withEnv(
  { GITLAB_HOST: 'https://gitlab.example.com', GITLAB_TOKEN: 'glpat-test' },
  () => {
    const updatedMrs = JSON.stringify({
      status: 200,
      headers: {},
      body: JSON.stringify([{ iid: 7, title: 'MR: login fix', updated_at: '2026-01-06T12:00:00Z', author: { username: 'alice' }, labels: ['mr'] }]),
    });
    const { run, calls } = replay(['list', 'list', updatedMrs, 'issue', 'issue', unedited, 'issue', 'closed-by', 'not-found', 'issue', 'closed-by', 'not-found', 'issue', 'label-events', 'not-found', 'issue', 'notes']);
    const p = hosted({ repository: 'github', issues: 'gitlab' }, { issues: run }).issues;
    const listed = p.list('example/project', { state: 'open', label: 'bug', search: 'in:title "login" author:@me', limit: 20 });
    assert.match(calls[0]!.url, /^https:\/\/gitlab\.example\.com\/api\/v4\/projects\/example%2Fproject\/issues\?/);
    assert.match(calls[0]!.url, /search=login/);
    assert.match(calls[0]!.url, /in=title/);
    assert.match(calls[0]!.url, /scope=created_by_me/);
    assert.equal(calls[0]!.headers['PRIVATE-TOKEN'], 'glpat-test');
    assert.deepEqual(listed[0], {
      number: 1,
      title: 'Bug fix in login page',
      state: 'CLOSED',
      body: 'The login button disappears on smaller viewport sizes.',
      url: 'https://gitlab.example.com/example/project/-/issues/1',
      labels: [{ name: 'bug' }, { name: 'frontend' }],
      assignees: ['janedoe'],
      createdAt: '2026-01-04T15:31:46.176Z',
      updatedAt: '2026-01-05T15:31:46.176Z',
      closedAt: '2026-01-05T15:31:46.176Z',
    });
    assert.deepEqual(p.updatedSince('example/project', '2026-01-04T00:00:00Z', 10), [
      { number: 7, url: '', title: 'MR: login fix', user: { login: 'alice' }, labels: ['mr'], createdAt: '', pullRequest: true },
      { number: 1, url: 'https://gitlab.example.com/example/project/-/issues/1', title: 'Bug fix in login page', user: { login: 'johndoe' }, labels: ['bug', 'frontend'], createdAt: '2026-01-04T15:31:46.176Z', pullRequest: false },
    ]);
    assert.deepEqual(p.view('example/project', 1), {
      state: 'CLOSED',
      stateReason: 'COMPLETED',
      title: 'Bug fix in login page',
      body: 'The login button disappears on smaller viewport sizes.',
      labels: [{ name: 'bug' }, { name: 'frontend' }],
      milestone: 'v1.0',
      createdAt: '2026-01-04T15:31:46.176Z',
      updatedAt: '2026-01-05T15:31:46.176Z',
    });
    assert.deepEqual(p.read('example/project', 1), {
      author: 'johndoe',
      association: 'NONE',
      editors: [],
      body: 'The login button disappears on smaller viewport sizes.',
      at: '2026-01-04T15:31:46.176Z',
      url: 'https://gitlab.example.com/example/project/-/issues/1',
      number: 1,
      title: 'Bug fix in login page',
      state: 'CLOSED',
      labels: [{ name: 'bug' }, { name: 'frontend' }],
      repo: 'example/project',
      pullRequest: false,
    });
    assert.deepEqual(p.closing('example/project', 1), {
      state: 'CLOSED',
      labels: ['bug', 'frontend'],
      closedBy: [
        { number: 7, state: 'OPEN', headRefName: 'fix/login', headRefOid: '38002cb5eed6e268c1d6b5e0c65a4c5aa9174f83', isCrossRepository: false },
        { number: 5, state: 'CLOSED', headRefName: 'fork-fix', headRefOid: 'aa002cb5eed6e268c1d6b5e0c65a4c5aa9174f83', isCrossRepository: true },
      ],
    });
    assert.equal(p.closing('example/project', 999), null);
    assert.deepEqual(p.issue('example/project', 1), {
      state: 'CLOSED',
      title: 'Bug fix in login page',
      body: 'The login button disappears on smaller viewport sizes.',
      createdAt: '2026-01-04T15:31:46.176Z',
      updatedAt: '2026-01-05T15:31:46.176Z',
      labels: ['bug', 'frontend'],
      closedBy: [{ state: 'OPEN', isCrossRepository: false }],
    });
    assert.equal(p.issue('example/project', 999), null);
    assert.deepEqual(p.labelled([{ repo: 'example/project', number: 1 }, { repo: 'example/project', number: 999 }]), [
      { labels: ['bug', 'frontend'], added: [{ label: 'a1', labelUpdatedAt: '9999-12-31T23:59:59.000Z', at: '2018-08-20T13:38:20.077Z', actor: 'root' }] },
      null,
    ]);
    assert.equal(p.id('example/project', 1), '4:1');
    assert.equal(p.lastComment('example/project', 1), 'Text of the comment');
  },
));

test('gitlab writes, quick actions, events and blockers', () => withEnv(
  { GITLAB_HOST: 'https://gitlab.example.com', GITLAB_TOKEN: 'glpat-test' },
  () => {
    const { run, calls } = replay([
      'issue', 'milestones', 'issue', 'note-create', 'note-create', 'issue', 'issue',
      'issue', 'issue', 'issue', 'issue',
      'label',
      'notes', JSON.stringify({ status: 304, headers: {}, body: '' }), 'note-create',
      'label-events', 'state-events', 'system-notes', 'label-events', 'state-events', 'system-notes',
      'links', 'links', 'links', 'no-content',
    ]);
    const p = gitlabIssues(run);
    assert.equal(p.create('example/project', 'New issue', ['bug'], 'Body'), 'https://gitlab.example.com/example/project/-/issues/1');
    p.edit('example/project', 1, { title: 'Edited', body: 'Updated', addLabels: ['a'], removeLabels: ['b'], milestone: 'v1.0' });
    assert.deepEqual(calls[2]!.body, { title: 'Edited', description: 'Updated', add_labels: 'a', remove_labels: 'b', milestone_id: 12 });
    assert.equal(p.canCloseAsDuplicate(), true);
    p.close('example/project', 1, { duplicateOf: 2, comment: 'Closing as duplicate' });
    assert.deepEqual(calls[4]!.body, { body: '/duplicate #2' });
    p.close('example/project', 1, { reason: 'completed' });
    assert.deepEqual(calls[5]!.body, { state_event: 'close' });
    p.reopen('example/project', 1);
    assert.deepEqual(calls[6]!.body, { state_event: 'reopen' });
    p.addLabel('example/project', 1, 'cl:ready');
    p.removeLabel('example/project', 1, 'bug');
    assert.throws(() => p.removeLabel('example/project', 1, 'missing'), /HTTP 404/);
    p.createLabel('example/project', { name: 'bug', description: 'Bug', color: 'd9534f' });
    const c1 = p.comments('example/project', 1, true);
    const c2 = p.comments('example/project', 1, true);
    assert.deepEqual(c1, [{ author: 'pipin', association: 'NONE', editors: [], body: 'Text of the comment', at: '2013-10-02T09:22:45Z', url: 'https://gitlab.example.com/example/project/-/issues/1#note_305' }]);
    assert.deepEqual(c2, c1);
    assert.equal(calls[13]!.headers['If-None-Match'], '"gl-notes-1"');
    assert.equal(p.comment('example/project', 1, 'Hi'), 'https://gitlab.example.com/example/project/-/issues/1#note_306');
    const expectedEvents = [
      { event: 'labeled', label: 'a1', actor: 'root', at: '2018-08-20T13:38:20.077Z' },
      { event: 'unlabeled', label: 'p1', actor: 'root', at: '2018-08-20T13:39:20.077Z' },
      { event: 'assigned', label: null, actor: 'root', at: '2018-08-20T13:40:00.000Z', to: 'alice' },
      { event: 'assigned', label: null, actor: 'root', at: '2018-08-20T13:40:00.000Z', to: 'bob' },
      { event: 'moved', label: null, actor: 'root', at: '2018-08-20T13:41:00.000Z', to: 'In progress' },
      { event: 'closed', label: null, actor: 'root', at: '2018-08-21T14:38:20.077Z' },
    ];
    assert.deepEqual(p.events('example/project', 1, false), expectedEvents);
    assert.deepEqual(p.timeline('example/project', 1), expectedEvents);
    assert.deepEqual(p.blockers('example/project', 1, false), [{ repo: 'example/project', number: 14, state: 'OPEN', stateReason: null }]);
    p.addBlocker('example/project', 1, '4:14');
    assert.deepEqual(calls[22]!.body, { target_project_id: '4', target_issue_iid: '14', link_type: 'is_blocked_by' });
    p.removeBlocker('example/project', 1, '4:14');
    assert.equal(calls[24]!.method, 'DELETE');
    assert.match(calls[24]!.url, /\/issues\/1\/links\/1$/);
    // Reject cross-origin Link: rel="next" headers so tokens never leave the configured GitLab host.
    const badLink = replay([JSON.stringify({ status: 200, headers: { link: '<https://evil.example/api/v4/issues?page=2>; rel="next"' }, body: '[]' })]);
    assert.throws(() => gitlabIssues(badLink.run).list('example/project', { state: 'open', limit: 20 }), /origin mismatch/);
  },
));

test('gitlab issues: one closed as a duplicate says so, also as a blocker, and a blocker in another project keeps that project, by its /-/work_items/ address', () => withEnv(
  { GITLAB_HOST: 'https://gitlab.example.com', GITLAB_TOKEN: 'glpat-test' },
  () => {
    const reply = (body: unknown) => JSON.stringify({ status: 200, headers: {}, body: JSON.stringify(body) });
    const [link] = JSON.parse(readFileSync(join(FIXTURES, 'links.json'), 'utf8')).body;
    const issue = JSON.parse(readFileSync(join(FIXTURES, 'issue.json'), 'utf8')).body;
    const duplicate = { closed_as_duplicate_of: 'https://gitlab.example.com/api/v4/projects/4/issues/2' };
    const { run } = replay([
      reply([{ ...link, state: 'closed', _links: duplicate, web_url: 'https://gitlab.example.com/other/tool/-/work_items/14' }]),
      reply({ ...issue, _links: duplicate }),
    ]);
    const p = gitlabIssues(run);
    assert.deepEqual(p.blockers('example/project', 1, false), [{ repo: 'other/tool', number: 14, state: 'CLOSED', stateReason: 'DUPLICATE' }]);
    assert.equal(p.view('example/project', 1).stateReason, 'DUPLICATE');
  },
));

test('gitlab issues under a subpath: GITLAB_SUBFOLDER leads the API path, and an issue\'s address names its project without it', () => {
  const issue = (web_url: string) => JSON.stringify({ status: 200, headers: {}, body: JSON.stringify({ ...JSON.parse(readFileSync(join(FIXTURES, 'issue.json'), 'utf8')).body, web_url }) });
  for (const [host, sub, origin] of [
    ['https://example.com:8443', 'gitlab', 'https://example.com:8443'],
    ['https://example.com/gitlab', undefined, 'https://example.com'],
  ] as const) withEnv({ GITLAB_HOST: host, GITLAB_SUBFOLDER: sub, GITLAB_TOKEN: 'glpat-test' }, () => {
    // The second project's group has the subpath's name.
    for (const repo of ['group/project', 'gitlab/project']) {
      const { run, calls } = replay([issue(`${origin}/gitlab/${repo}/-/work_items/1`), unedited]);
      assert.equal(gitlabIssues(run).read(repo, 1).repo, repo);
      assert.equal(calls[0]!.url, `${origin}/gitlab/api/v4/projects/${encodeURIComponent(repo)}/issues/1`);
    }
  });
});

test('gitlab inventory and solved', () => withEnv(
  { GITLAB_HOST: 'https://gitlab.example.com', GITLAB_TOKEN: 'glpat-test' },
  () => {
    const closedBySummary = JSON.stringify({
      status: 200,
      headers: {},
      body: JSON.stringify([{ iid: 7, title: 'fix: login button', state: 'merged', target_project_id: 4 }]),
    });
    const mrDetail = JSON.stringify({
      status: 200,
      headers: {},
      body: JSON.stringify({
        iid: 7,
        title: 'fix: login button',
        state: 'merged',
        merged_at: '2026-01-05T15:31:46Z',
        merge_commit_sha: 'abc999',
        changes_count: '2',
        diff_refs: { base_sha: 'base111', head_sha: 'head222' },
        target_project_id: 4,
      }),
    });
    const diffs = JSON.stringify({
      status: 200,
      headers: {},
      body: JSON.stringify([
        { old_path: 'src/login.ts', new_path: 'src/login.ts', deleted_file: false },
        { old_path: 'src/old.ts', new_path: 'src/old.ts', deleted_file: true },
      ]),
    });
    const { run } = replay(['list', 'notes', 'closed-by', 'issue', closedBySummary, mrDetail, diffs, 'not-found']);
    const p = gitlabIssues(run);
    const inv = p.inventory('example/project', 'all');
    assert.equal(inv.complete, true);
    assert.deepEqual(inv.failures, []);
    assert.equal(inv.issues.length, 1);
    assert.equal(inv.issues[0]!['number'], 1);
    assert.equal((inv.issues[0]!['comments'] as { totalCount: number }).totalCount, 1);
    assert.equal((inv.issues[0]!['closedByPullRequestsReferences'] as { nodes: unknown[] }).nodes.length, 2);

    const solved = p.solved('example/project', [1, 999]);
    assert.equal(solved.repo, 'example/project');
    assert.deepEqual(solved.issues.get(1), {
      title: 'Bug fix in login page',
      body: 'The login button disappears on smaller viewport sizes.',
      labels: ['bug', 'frontend'],
      closedBy: [{
        title: 'fix: login button',
        merged: true,
        mergedAt: '2026-01-05T15:31:46Z',
        baseRefOid: 'base111',
        mergeCommit: 'abc999',
        baseRepository: 'example/project',
        changedFiles: 2,
        files: [
          { path: 'src/login.ts', deleted: false },
          { path: 'src/old.ts', deleted: true },
        ],
      }],
    });
    assert.equal(solved.issues.has(999), false);
  },
));

test('gitlab outside edit: a title, description or checklist edit lists its editor, and an unreadable or cut-short edit record or an edited note lists an unknown one', () => {
  const read = (reply: string) => gitlabIssues(replay(['issue', reply]).run).read('example/project', 1).editors;
  const by = (author: string | null) => ({ author, association: 'NONE' });
  assert.deepEqual(read(notesReply([['title', 'mallory'], ['cross_reference', 'bob'], ['title', 'jane']])), [by('mallory'), by('jane')]);
  assert.deepEqual(read(notesReply([['description', 'mallory'], ['task', 'bob']])), [by('mallory'), by('bob')]);
  assert.deepEqual(read(notesReply([['title', null]])), [by(null)]);
  assert.deepEqual(read(notesReply([[null, 'jane']])), [by(null)]);
  assert.deepEqual(read(notesReply([], true)), [by(null)]);
  assert.deepEqual(read(graphqlReply(null)), [{ author: null, association: 'NONE' }]);
  assert.deepEqual(read(JSON.stringify({ status: 200, headers: {}, body: JSON.stringify({ errors: [{ message: 'denied' }] }) })), [{ author: null, association: 'NONE' }]);
  const note = (updated_at: string) => JSON.stringify({ status: 200, headers: {}, body: JSON.stringify([{ id: 1, body: 'C', author: { username: 'jane' }, created_at: '2026-01-01T00:00:00Z', updated_at, system: false }]) });
  assert.deepEqual(gitlabIssues(replay([note('2026-01-02T00:00:00Z')]).run).comments('example/project', 1, false)[0]!.editors, [{ author: null, association: 'NONE' }]);
  assert.deepEqual(gitlabIssues(replay([note('2026-01-01T00:00:00Z')]).run).comments('example/project', 1, false)[0]!.editors, []);
});

test('gitlab outside edit: every page of 250 system notes is read for its editors, and a missing, failed or 21st page lists an unknown one', () => {
  // Bob ticked a checklist item in note 1, Mallory changed the title in note 150 and Jane the description in note 250.
  const edits: Record<number, [string, string]> = { 1: ['task', 'bob'], 150: ['title', 'mallory'], 250: ['description', 'jane'] };
  const read = (total: number, broken?: string) => {
    let pages = 0;
    const run = (args: string[], input?: string) => {
      if (!args[1]!.endsWith('/graphql')) return load('issue');
      pages++;
      const from = Number(sentBy(args, input).body.variables.after ?? 0);
      if (from === 100 && broken !== undefined) return broken;
      const nodes = Array.from({ length: Math.min(100, total - from) }, (_, i) => edits[from + i + 1] ?? ['label', 'ada']).map(([action, username]) => ({ author: { username }, systemNoteMetadata: { action } }));
      return graphqlReply({ notes: { pageInfo: { hasNextPage: from + 100 < total, endCursor: String(from + nodes.length) }, nodes } });
    };
    return { editors: gitlabIssues(run).read('example/project', 1).editors.map((e) => e.author), pages };
  };
  assert.deepEqual(read(250), { editors: ['bob', 'mallory', 'jane'], pages: 3 });
  assert.deepEqual(read(250, graphqlReply(null)).editors, [null]);
  assert.deepEqual(read(250, graphqlReply({ notes: { pageInfo: { hasNextPage: true, endCursor: null }, nodes: [] } })).editors, [null]);
  assert.deepEqual(read(250, JSON.stringify({ status: 500, headers: {}, body: '' })).editors, [null]);
  assert.deepEqual(read(2000).editors, ['bob', 'mallory', 'jane']);
  assert.deepEqual(read(2001), { editors: [null], pages: 20 });
});

test('gitlab origins: one read of the numbers, a token\'s bot user marked', () => withEnv({ GITLAB_HOST: undefined, GITLAB_TOKEN: 'gl-tok' }, () => {
  const issues = [{ iid: 1, title: 'A', description: 'B', author: { username: 'ada' }, labels: ['cl:p1'] }, { iid: 2, title: 'C', description: null, author: { username: 'project_7_bot_ab' }, labels: [] }];
  const { run, calls } = replay([JSON.stringify({ status: 200, headers: {}, body: JSON.stringify(issues) })]);
  assert.deepEqual([...gitlabIssues(run).origins('example/project', [1, 2, 999])], [
    [1, { title: 'A', author: 'ada', association: null, bot: false, labels: ['cl:p1'], body: 'B' }],
    [2, { title: 'C', author: 'project_7_bot_ab', association: null, bot: true, labels: [], body: '' }],
  ]);
  assert.match(calls[0]!.url, /iids\[\]=1&iids\[\]=2&iids\[\]=999$/);
}));
