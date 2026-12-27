import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { hosted } from '@cedarloom/providers/registry';
import { status } from '@cedarloom/contracts/names';
import { forgejoIssues, giteaIssues } from '../src/issues.mts';

const FIXTURES = fileURLToPath(new URL('./fixtures/gitea', import.meta.url));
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

test('gitea and forgejo registry and host/token selection', () => {
  assert.equal(status('issues', 'gitea').experimental, true);
  assert.equal(status('issues', 'gitea').guarded, true);
  assert.equal(status('issues', 'forgejo').experimental, true);
  assert.equal(status('issues', 'forgejo').guarded, true);
  withEnv({ FORGEJO_HOST: 'https://forgejo.example.org', FORGEJO_TOKEN: 'fj-tok' }, () => {
    const { run, calls } = replay(['issue']);
    const p = hosted({ repository: 'github', issues: 'forgejo' }, { issues: run }).issues;
    assert.equal(p.id('octocat/Hello-World', 42), 'octocat/Hello-World#42');
    assert.equal(calls[0]!.url, 'https://forgejo.example.org/api/v1/repos/octocat/Hello-World/issues/42');
    assert.equal(calls[0]!.headers.Authorization, 'token fj-tok');
  });
  withEnv({ FORGEJO_HOST: undefined, FORGEJO_TOKEN: undefined }, () => {
    const { run, calls } = replay(['issue']);
    forgejoIssues(run).id('octocat/Hello-World', 42);
    assert.equal(calls[0]!.url, 'https://codeberg.org/api/v1/repos/octocat/Hello-World/issues/42');
  });
});

test('gitea reads: list, updatedSince, view, read, closing, issue, labelled, lastComment', () => withEnv(
  { GITEA_HOST: 'https://code.example.org', GITEA_TOKEN: 'gt-tok' },
  () => {
    const { run, calls } = replay([
      'list', 'list', 'issue', 'issue',
      'issue', 'timeline', 'pull-open', 'pull-closed', 'not-found',
      'issue', 'timeline', 'pull-open', 'pull-closed', 'not-found',
      'issue', 'timeline', 'not-found', 'comments',
    ]);
    const p = hosted({ repository: 'github', issues: 'gitea' }, { issues: run }).issues;
    const listed = p.list('octocat/Hello-World', { state: 'open', label: 'cl:ready', search: 'memory', limit: 20 });
    assert.equal(calls[0]!.headers.Authorization, 'token gt-tok');
    assert.deepEqual(listed[0], {
      number: 42,
      title: 'Fix memory leak in background worker',
      state: 'OPEN',
      body: 'The background worker process leaks memory when handling malformed payloads.',
      url: 'https://code.example.org/octocat/Hello-World/issues/42',
      labels: [{ name: 'kind/bug' }, { name: 'cl:ready' }],
      createdAt: '2026-06-05T08:30:15Z',
      updatedAt: '2026-06-06T14:20:00Z',
      closedAt: null,
    });
    assert.deepEqual(p.updatedSince('octocat/Hello-World', '2026-06-05T00:00:00Z', 10), [
      { number: 42, url: 'https://code.example.org/octocat/Hello-World/issues/42', createdAt: '2026-06-05T08:30:15Z', pullRequest: false, title: 'Fix memory leak in background worker', user: { login: 'octocat' }, labels: ['kind/bug', 'cl:ready'] },
    ]);
    assert.deepEqual(p.view('octocat/Hello-World', 42), {
      state: 'OPEN',
      stateReason: null,
      title: 'Fix memory leak in background worker',
      body: 'The background worker process leaks memory when handling malformed payloads.',
      labels: [{ name: 'kind/bug' }, { name: 'cl:ready' }],
      milestone: 'v1.2.0',
      createdAt: '2026-06-05T08:30:15Z',
      updatedAt: '2026-06-06T14:20:00Z',
    });
    assert.deepEqual(p.read('octocat/Hello-World', 42), {
      author: 'octocat',
      association: 'OWNER',
      editors: [{ author: null, association: 'COLLABORATOR' }],
      body: 'The background worker process leaks memory when handling malformed payloads.',
      at: '2026-06-05T08:30:15Z',
      url: 'https://code.example.org/octocat/Hello-World/issues/42',
      number: 42,
      title: 'Fix memory leak in background worker',
      state: 'OPEN',
      labels: [{ name: 'kind/bug' }, { name: 'cl:ready' }],
      repo: 'octocat/Hello-World',
      pullRequest: false,
    });
    assert.deepEqual(p.closing('octocat/Hello-World', 42), {
      state: 'OPEN',
      labels: ['kind/bug', 'cl:ready'],
      closedBy: [
        { number: 45, state: 'OPEN', headRefName: 'fix/memory-leak', headRefOid: 'abc123def', isCrossRepository: false },
        { number: 44, state: 'CLOSED', headRefName: 'fork-fix', headRefOid: '999888777', isCrossRepository: true },
      ],
    });
    assert.equal(p.closing('octocat/Hello-World', 999), null);
    assert.deepEqual(p.issue('octocat/Hello-World', 42), {
      state: 'OPEN',
      title: 'Fix memory leak in background worker',
      body: 'The background worker process leaks memory when handling malformed payloads.',
      createdAt: '2026-06-05T08:30:15Z',
      updatedAt: '2026-06-06T14:20:00Z',
      labels: ['kind/bug', 'cl:ready'],
      closedBy: [{ state: 'OPEN', isCrossRepository: false }],
    });
    assert.equal(p.issue('octocat/Hello-World', 999), null);
    assert.deepEqual(p.labelled([{ repo: 'octocat/Hello-World', number: 42 }, { repo: 'octocat/Hello-World', number: 999 }]), [
      { labels: ['kind/bug', 'cl:ready'], added: [{ label: 'cl:ready', labelUpdatedAt: '9999-12-31T23:59:59.000Z', at: '2026-06-05T09:00:00Z', actor: 'octocat' }] },
      null,
    ]);
    assert.equal(p.lastComment('octocat/Hello-World', 42), 'Reproduced on main.');
  },
));

test('gitea writes: create, edit, duplicate close, label by id, timeline and dependencies', () => withEnv(
  { GITEA_HOST: 'https://code.example.org', GITEA_TOKEN: 'gt-tok' },
  () => {
    const { run, calls } = replay([
      'labels', 'issue',
      'milestones', 'issue', 'labels', 'labels', 'labels', 'no-content',
      'comment-create', 'labels', 'label-create', 'labels', 'issue', 'issue',
      'labels', 'labels', 'labels', 'no-content', 'labels',
      'label-create',
      'comments', JSON.stringify({ status: 304, headers: {}, body: '' }), 'comment-create',
      'timeline', 'timeline',
      'dependencies', 'issue', 'issue',
    ]);
    const p = giteaIssues(run);
    assert.equal(p.create('octocat/Hello-World', 'New issue', ['cl:ready'], 'Body'), 'https://code.example.org/octocat/Hello-World/issues/42');
    assert.deepEqual(calls[1]!.body, { title: 'New issue', body: 'Body', labels: [512] });
    p.edit('octocat/Hello-World', 42, { title: 'Edited', body: 'New', addLabels: ['cl:ready'], removeLabels: ['kind/bug'], milestone: 'v1.2.0' });
    assert.deepEqual(calls[3]!.body, { title: 'Edited', body: 'New', milestone: 7 });
    assert.equal(calls[7]!.method, 'DELETE');
    assert.match(calls[7]!.url, /\/issues\/42\/labels\/314$/);
    assert.equal(p.canCloseAsDuplicate(), true);
    p.close('octocat/Hello-World', 42, { duplicateOf: 10, comment: 'Duplicate of #10' });
    assert.deepEqual(calls[11]!.body, { labels: [600] });
    assert.deepEqual(calls[12]!.body, { state: 'closed' });
    p.reopen('octocat/Hello-World', 42);
    assert.deepEqual(calls[13]!.body, { state: 'open' });
    p.addLabel('octocat/Hello-World', 42, 'cl:ready');
    p.removeLabel('octocat/Hello-World', 42, 'kind/bug');
    assert.match(calls[17]!.url, /\/issues\/42\/labels\/314$/);
    assert.throws(() => p.removeLabel('octocat/Hello-World', 42, 'absent'), /HTTP 404/);
    p.createLabel('octocat/Hello-World', { name: 'duplicate', description: 'Dup', color: '428bca' });
    const c1 = p.comments('octocat/Hello-World', 42, true);
    const c2 = p.comments('octocat/Hello-World', 42, true);
    assert.deepEqual(c2, c1);
    assert.equal(calls[21]!.headers['If-None-Match'], '"gt-cmt-1"');
    assert.equal(p.comment('octocat/Hello-World', 42, 'Hi'), 'https://code.example.org/octocat/Hello-World/issues/42#issuecomment-901');
    const expectedEvents = [
      { event: 'labeled', label: 'cl:ready', actor: 'octocat', at: '2026-06-05T09:00:00Z' },
      { event: 'unlabeled', label: 'kind/bug', actor: 'octocat', at: '2026-06-05T10:00:00Z' },
      { event: 'closed', label: null, actor: 'developer_joe', at: '2026-06-06T11:00:00Z' },
    ];
    assert.deepEqual(p.events('octocat/Hello-World', 42, false), expectedEvents);
    assert.deepEqual(p.timeline('octocat/Hello-World', 42), expectedEvents);
    assert.deepEqual(p.blockers('octocat/Hello-World', 42, false), [{ repo: 'octocat/Hello-World', number: 10, state: 'OPEN' }]);
    p.addBlocker('octocat/Hello-World', 42, 'octocat/Hello-World#10');
    assert.deepEqual(calls[26]!.body, { owner: 'octocat', repo: 'Hello-World', index: 10 });
    p.removeBlocker('octocat/Hello-World', 42, 'octocat/Hello-World#10');
    assert.equal(calls[27]!.method, 'DELETE');
    assert.deepEqual(calls[27]!.body, { owner: 'octocat', repo: 'Hello-World', index: 10 });
    // Non-owner commenters (including instance admins) must fail closed with association NONE.
    const adminBody = JSON.parse(readFileSync(join(FIXTURES, 'issue.json'), 'utf8')).body;
    const nonOwnerAdmin = replay([JSON.stringify({ status: 200, headers: {}, body: JSON.stringify({ ...adminBody, user: { login: 'site-admin', is_admin: true }, repository: { full_name: 'other/Hello-World' } }) })]);
    assert.equal(giteaIssues(nonOwnerAdmin.run).read('other/Hello-World', 42).association, 'NONE');
    // Pull requests must return null from issue-only reads (closing, issue).
    const prAsIssue = JSON.stringify({ status: 200, headers: {}, body: JSON.stringify({ ...adminBody, pull_request: { merged: false } }) });
    assert.equal(giteaIssues(replay([prAsIssue]).run).closing('octocat/Hello-World', 45), null);
    assert.equal(giteaIssues(replay([prAsIssue]).run).issue('octocat/Hello-World', 45), null);
    assert.throws(() => giteaIssues(replay([]).run).view('bad/repo?x=1/extra', 1), /Invalid Gitea\/Forgejo repository/);
  },
));

test('gitea inventory and solved', () => withEnv(
  { GITEA_HOST: 'https://code.example.org', GITEA_TOKEN: 'gt-tok' },
  () => {
    const mergedPr = JSON.stringify({
      status: 200,
      headers: {},
      body: JSON.stringify({
        number: 45,
        title: 'fix: memory leak',
        state: 'closed',
        merged: true,
        merged_at: '2026-06-06T15:00:00Z',
        merge_commit_sha: 'merge45',
        changed_files: 2,
        base: { sha: 'base45', repo: { full_name: 'octocat/Hello-World' } },
      }),
    });
    const prFiles = JSON.stringify({
      status: 200,
      headers: {},
      body: JSON.stringify([
        { filename: 'src/worker.ts', status: 'modified' },
        { filename: 'src/dead.ts', status: 'deleted' },
      ]),
    });
    const singleCloseTimeline = JSON.stringify({
      status: 200,
      headers: {},
      body: JSON.stringify([{ id: 1, type: 'pull_ref', ref_action: 'closes', created_at: '2026-06-06T15:00:00Z', ref_issue: { number: 45, pull_request: { merged: true } } }]),
    });
    const { run } = replay(['list', 'comments', 'timeline', 'pull-open', 'pull-closed', 'issue', singleCloseTimeline, mergedPr, prFiles, 'not-found']);
    const p = giteaIssues(run);
    const inv = p.inventory('octocat/Hello-World', 'open');
    assert.equal(inv.complete, true);
    assert.deepEqual(inv.failures, []);
    assert.equal(inv.issues.length, 1);
    assert.equal(inv.issues[0]!['number'], 42);
    assert.equal((inv.issues[0]!['comments'] as { totalCount: number }).totalCount, 1);

    const solved = p.solved('octocat/Hello-World', [42, 999]);
    assert.equal(solved.repo, 'octocat/Hello-World');
    assert.deepEqual(solved.issues.get(42), {
      title: 'Fix memory leak in background worker',
      body: 'The background worker process leaks memory when handling malformed payloads.',
      labels: ['kind/bug', 'cl:ready'],
      closedBy: [{
        title: 'fix: memory leak',
        merged: true,
        mergedAt: '2026-06-06T15:00:00Z',
        baseRefOid: 'base45',
        mergeCommit: 'merge45',
        baseRepository: 'octocat/Hello-World',
        changedFiles: 2,
        files: [
          { path: 'src/worker.ts', deleted: false },
          { path: 'src/dead.ts', deleted: true },
        ],
      }],
    });
    assert.equal(solved.issues.has(999), false);
  },
));

test('gitea outside edit: Gitea names no editor, so an issue changed since it was created lists an unnamed writer, and a comment an unknown account', () => {
  const reply = (body: unknown) => JSON.stringify({ status: 200, headers: {}, body: JSON.stringify(body) });
  const issue = JSON.parse(readFileSync(join(FIXTURES, 'issue.json'), 'utf8')).body;
  const editors = (updated_at: string) => giteaIssues(replay([reply({ ...issue, updated_at })]).run).read('octocat/Hello-World', 42).editors;
  assert.deepEqual(editors(issue.created_at), []);
  assert.deepEqual(editors('2026-06-07T00:00:00Z'), [{ author: null, association: 'COLLABORATOR' }]);
  const comment = (updated_at: string) => reply([{ id: 1, body: 'C', html_url: 'u', created_at: '2026-06-05T12:00:00Z', updated_at, user: { login: 'developer_joe' } }]);
  assert.deepEqual(giteaIssues(replay([comment('2026-06-05T12:00:00Z')]).run).comments('octocat/Hello-World', 42, false)[0]!.editors, []);
  assert.deepEqual(giteaIssues(replay([comment('2026-06-06T12:00:00Z')]).run).comments('octocat/Hello-World', 42, false)[0]!.editors, [{ author: null, association: 'NONE' }]);
});

test('gitea editors: where the host counts body edits, an issue lists who renamed it and an unnamed writer for an edited body, and no other activity', () => {
  const reply = (body: unknown) => JSON.stringify({ status: 200, headers: {}, body: JSON.stringify(body) });
  const issue = JSON.parse(readFileSync(join(FIXTURES, 'issue.json'), 'utf8')).body;
  const event = (type: string, login: string | null) => ({ id: 1, type, created_at: '2026-06-06T12:00:00Z', user: login === null ? null : { login } });
  const editors = (content_version: number, events: object[]) => giteaIssues(replay([reply({ ...issue, updated_at: '2026-06-07T00:00:00Z', content_version }), reply(events)]).run).read('octocat/Hello-World', 42).editors;
  assert.deepEqual(editors(0, [event('label', 'planner'), event('comment', 'planner')]), []);
  assert.deepEqual(editors(0, [event('change_title', 'planner'), event('change_title', null)]), [{ author: 'planner', association: 'NONE' }, { author: null, association: 'NONE' }]);
  assert.deepEqual(editors(2, []), [{ author: null, association: 'COLLABORATOR' }]);
  // An issue from before Gitea gave the count may have edits it does not hold.
  issue.created_at = '2026-03-01T00:00:00Z';
  assert.deepEqual(editors(0, []), [{ author: null, association: 'COLLABORATOR' }]);
});

test('gitea origins: each issue read, a missing one left out, a bot by its login', () => withEnv({ GITEA_HOST: 'https://gitea.example.org', GITEA_TOKEN: 'gt-tok' }, () => {
  const reply = (status: number, body: object) => JSON.stringify({ status, headers: {}, body: JSON.stringify(body) });
  const { run } = replay([reply(200, { number: 1, title: 'A', body: 'B', user: { login: 'ada' }, labels: [{ id: 1, name: 'cl:p1' }] }), reply(404, { message: 'not found' }), reply(200, { number: 3, title: 'C', body: '', user: { login: 'renovate[bot]' }, labels: [] })]);
  assert.deepEqual([...giteaIssues(run).origins('octocat/Hello-World', [1, 2, 3])], [
    [1, { title: 'A', author: 'ada', association: null, bot: false, labels: ['cl:p1'], body: 'B' }],
    [3, { title: 'C', author: 'renovate[bot]', association: null, bot: true, labels: [], body: '' }],
  ]);
}));

test('gitea and forgejo issues: a list by a label the host does not know, which it answers with every issue, is empty', () => {
  for (const issues of [giteaIssues, forgejoIssues]) {
    const listed = (label: string) => issues(replay(['list']).run).list('octocat/Hello-World', { state: 'open', label, limit: 20 }).map((i) => i.number);
    assert.deepEqual(listed('cl:absent'), []);
    assert.deepEqual(listed('CL:Ready'), [42]);
  }
});

test('gitea issues: a timeline without entries, which the host answers with null, is empty', () => {
  const { run } = replay([JSON.stringify({ status: 200, headers: {}, body: 'null' })]);
  assert.deepEqual(giteaIssues(run).events('octocat/Hello-World', 42, false), []);
});

test('gitea and forgejo: after a 429 no request of either provider goes out before its time', () => {
  for (const name of ['gitea', 'forgejo']) {
    let asked = 0;
    const run = () => { asked += 1; return JSON.stringify({ status: 429, headers: { 'retry-after': '30' }, body: '' }); };
    assert.throws(() => hosted({ repository: name, issues: name }, { repository: run, issues: run }).issues.view('octocat/Hello-World', 42), /HTTP 429.*Retry-After: 30s/);
    assert.throws(() => hosted({ repository: name, issues: name }, { repository: run, issues: run }).repository.login(), /HTTP 429.*Retry-After: 30s/);
    assert.equal(asked, 1);
  }
});
