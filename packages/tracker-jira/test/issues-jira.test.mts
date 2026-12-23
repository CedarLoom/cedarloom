import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { hosted } from '@cedarloom/providers/registry';
import { status } from '@cedarloom/contracts/names';
import { adfToMarkdown, markdownToAdf } from '../src/adf.mts';
import { jiraIssues } from '../src/issues.mts';

const FIXTURES = fileURLToPath(new URL('./fixtures/jira', import.meta.url));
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

test('jira registry and ADF round-trip conversion', () => {
  assert.equal(status('issues', 'jira').experimental, true);
  assert.equal(status('issues', 'jira').guarded, true);
  const md = '## Summary\n\nCheck **bold**, *italic*, `code` and [docs](https://example.com).\n\n- first\n- second\n\n```ts\nconst x = 1;\n```';
  const adf = markdownToAdf(md);
  assert.equal(adf.type, 'doc');
  assert.equal(adf.version, 1);
  assert.equal(adfToMarkdown(adf), md);
  assert.equal(adfToMarkdown('plain text'), 'plain text');
  assert.deepEqual(markdownToAdf('```\n```').content, [{ type: 'codeBlock', content: [] }]);
  // Bare heading markers and malformed fences must always advance without looping.
  assert.equal(markdownToAdf('# \n``` ts').content!.length, 2);
});

test('jira Cloud (/rest/api/3, Basic auth, ADF) reads and writes', () => withEnv(
  { JIRA_URL: 'https://your-domain.atlassian.net', JIRA_EMAIL: 'bot@example.com', JIRA_API_TOKEN: 'tok' },
  () => {
    {
      const { run, calls } = replay(['search']);
      const p = hosted({ repository: 'github', issues: 'jira' }, { issues: run }).issues;
      const list = p.list('PROJ', { state: 'closed', label: 'urgent', search: 'in:title "Example" author:@me', limit: 25 });
      assert.equal(calls[0]!.url, 'https://your-domain.atlassian.net/rest/api/3/search/jql');
      assert.ok(calls[0]!.headers.Authorization.startsWith('Basic '));
      assert.match(calls[0]!.body.jql, /project = "PROJ" AND statusCategory = Done AND labels = "urgent" AND summary ~ "Example" AND reporter = currentUser\(\)/);
      assert.deepEqual(list[0], {
        number: 1,
        title: 'Example issue summary',
        state: 'CLOSED',
        body: 'Detailed description of the issue using Atlassian Document Format (ADF).',
        url: 'https://your-domain.atlassian.net/browse/PROJ-1',
        labels: [{ name: 'backend' }, { name: 'urgent' }],
        createdAt: '2026-02-28T09:15:00.000+0000',
        updatedAt: '2026-03-01T14:30:00.000+0000',
        closedAt: '2026-03-01T14:30:00.000+0000',
      });
    }
    {
      const changelogPage = JSON.stringify({
        status: 200,
        headers: {},
        body: JSON.stringify({
          isLast: true,
          total: 2,
          values: JSON.parse(readFileSync(join(FIXTURES, 'issue.json'), 'utf8')).body.changelog.histories,
        }),
      });
      const { run } = replay(['search', 'issue', 'issue', 'issue', 'remotelinks', 'not-found', 'issue', 'remotelinks', 'not-found', 'issue', changelogPage, 'not-found', 'issue', 'comments']);
      const p = jiraIssues(run);
      assert.deepEqual(p.updatedSince('PROJ', '2026-02-28T00:00:00Z', 10), [
        { number: 1, url: 'https://your-domain.atlassian.net/browse/PROJ-1', createdAt: '2026-02-28T09:15:00.000+0000', pullRequest: false, title: 'Example issue summary', user: { login: 'admin@example.com' }, labels: ['backend', 'urgent'] },
      ]);
      assert.deepEqual(p.view('PROJ', 123), {
        state: 'CLOSED',
        stateReason: 'COMPLETED',
        title: 'Login fails on expired session',
        body: '## Summary\n\nSee `auth.ts`',
        labels: [{ name: 'cl:ready' }, { name: 'bug' }],
        milestone: 'v2.0',
        createdAt: '2026-03-20T09:00:00.000+0000',
        updatedAt: '2026-03-28T15:30:00.000+0000',
      });
      assert.deepEqual(p.read('PROJ', 123), {
        author: 'cat@example.com',
        association: 'NONE',
        editors: [],
        body: '## Summary\n\nSee `auth.ts`',
        at: '2026-03-20T09:00:00.000+0000',
        url: 'https://your-domain.atlassian.net/browse/PROJ-123',
        number: 123,
        title: 'Login fails on expired session',
        state: 'CLOSED',
        labels: [{ name: 'cl:ready' }, { name: 'bug' }],
        repo: 'PROJ',
        pullRequest: false,
      });
      assert.deepEqual(p.closing('PROJ', 123), {
        state: 'CLOSED',
        labels: ['cl:ready', 'bug'],
        closedBy: [
          { number: 55, state: 'OPEN', headRefName: 'fix/PROJ-123-login', headRefOid: '', isCrossRepository: false },
          { number: 50, state: 'CLOSED', headRefName: 'old/PROJ-123', headRefOid: '', isCrossRepository: false },
        ],
      });
      assert.equal(p.closing('PROJ', 999), null);
      assert.deepEqual(p.issue('PROJ', 123), {
        state: 'CLOSED',
        title: 'Login fails on expired session',
        body: '## Summary\n\nSee `auth.ts`',
        createdAt: '2026-03-20T09:00:00.000+0000',
        updatedAt: '2026-03-28T15:30:00.000+0000',
        labels: ['cl:ready', 'bug'],
        closedBy: [{ state: 'OPEN', isCrossRepository: false }],
      });
      assert.equal(p.issue('PROJ', 999), null);
      assert.deepEqual(p.labelled([{ repo: 'PROJ', number: 123 }, { repo: 'PROJ', number: 999 }]), [
        { labels: ['cl:ready', 'bug'], added: [{ label: 'cl:ready', labelUpdatedAt: '2026-03-21T10:00:00.000+0000', at: '2026-03-21T10:00:00.000+0000', actor: 'cat@example.com' }] },
        null,
      ]);
      assert.equal(p.id('PROJ', 123), '10002');
      assert.equal(p.lastComment('PROJ', 123), 'This is a new comment added via the REST API v3.');
    }
    {
      const { run, calls } = replay(['create', 'no-content', 'comment-create', 'no-content', 'transitions', 'no-content', 'transitions', 'no-content', 'transitions', 'no-content']);
      const p = jiraIssues(run);
      assert.equal(p.create('PROJ', 'New task', ['cl:ready'], 'Body text'), 'https://your-domain.atlassian.net/browse/PROJ-124');
      assert.equal(calls[0]!.body.fields.description.type, 'doc');
      p.edit('PROJ', 123, { title: 'Edited', body: 'Updated', addLabels: ['a'], removeLabels: ['b'], milestone: 'v3.0' });
      assert.deepEqual(calls[1]!.body.update.labels, [{ add: 'a' }, { remove: 'b' }]);
      assert.equal(p.canCloseAsDuplicate(), true);
      p.close('PROJ', 123, { duplicateOf: 100, comment: 'Dup of PROJ-100' });
      assert.deepEqual(calls[3]!.body, { type: { name: 'Duplicate' }, outwardIssue: { key: 'PROJ-123' }, inwardIssue: { key: 'PROJ-100' } });
      assert.deepEqual(calls[5]!.body, { transition: { id: '31' }, fields: { resolution: { name: 'Duplicate' } } });
      p.close('PROJ', 123, { reason: 'not planned' });
      assert.deepEqual(calls[7]!.body, { transition: { id: '31' }, fields: { resolution: { name: "Won't Do" } } });
      p.reopen('PROJ', 123);
      assert.deepEqual(calls[9]!.body, { transition: { id: '11' } });
    }
    {
      const changelogPage = JSON.stringify({
        status: 200,
        headers: {},
        body: JSON.stringify({
          isLast: true,
          total: 2,
          values: JSON.parse(readFileSync(join(FIXTURES, 'issue.json'), 'utf8')).body.changelog.histories,
        }),
      });
      const { run, calls } = replay(['no-content', 'issue', 'no-content', 'issue', 'comments', JSON.stringify({ status: 304, headers: {}, body: '' }), 'comment-create', changelogPage, changelogPage, 'issue', 'no-content', 'issue', 'no-content']);
      const p = jiraIssues(run);
      p.createLabel('PROJ', { name: 'ignored', description: 'noop' });
      p.addLabel('PROJ', 123, 'triage');
      p.removeLabel('PROJ', 123, 'bug');
      assert.throws(() => p.removeLabel('PROJ', 123, 'missing'), /HTTP 404/);
      const firstComments = p.comments('PROJ', 123, true);
      const cachedComments = p.comments('PROJ', 123, true);
      assert.deepEqual(cachedComments, firstComments);
      assert.equal(calls[5]!.headers['If-None-Match'], '"cmt-v1"');
      assert.equal(p.comment('PROJ', 123, 'Hello'), 'https://your-domain.atlassian.net/browse/PROJ-123?focusedCommentId=10001');
      const events = [
        { event: 'labeled', label: 'cl:ready', actor: 'cat@example.com', at: '2026-03-21T10:00:00.000+0000' },
        { event: 'moved', label: null, actor: 'cat@example.com', at: '2026-03-28T15:30:00.000+0000', to: 'Done' },
        { event: 'closed', label: null, actor: 'cat@example.com', at: '2026-03-28T15:30:00.000+0000' },
      ];
      assert.deepEqual(p.events('PROJ', 123, false), events);
      assert.deepEqual(p.timeline('PROJ', 123), events);
      assert.deepEqual(p.blockers('PROJ', 123, false), [{ repo: 'PROJ', number: 125, state: 'OPEN' }]);
      p.addBlocker('PROJ', 123, '10004');
      assert.deepEqual(calls[10]!.body, { type: { name: 'Blocks' }, outwardIssue: { id: '10004' }, inwardIssue: { key: 'PROJ-123' } });
      p.removeBlocker('PROJ', 123, '10004');
      assert.equal(calls[12]!.method, 'DELETE');
      assert.equal(calls[12]!.url, 'https://your-domain.atlassian.net/rest/api/3/issueLink/10001');
      // Editable displayName must never be returned as author login when name/emailAddress are absent.
      const displayOnly = JSON.stringify({
        status: 200,
        headers: {},
        body: JSON.stringify({ id: '1', key: 'PROJ-2', fields: { summary: 'Test', status: { name: 'Open' }, creator: { displayName: 'trusted-login', accountId: 'acct-99' } } }),
      });
      assert.equal(jiraIssues(replay([displayOnly]).run).read('PROJ', 2).author, 'acct-99');
    }
  },
));

test('jira Data Center (/rest/api/2, Bearer token, plain text body)', () => withEnv(
  { JIRA_URL: 'https://jira.internal.example', JIRA_EMAIL: undefined, JIRA_API_TOKEN: 'dc-pat' },
  () => {
    const { run, calls } = replay(['issue-dc', 'create']);
    const p = jiraIssues(run);
    const viewed = p.view('OPS', 7);
    assert.equal(calls[0]!.url, 'https://jira.internal.example/rest/api/2/issue/OPS-7');
    assert.equal(calls[0]!.headers.Authorization, 'Bearer dc-pat');
    assert.equal(viewed.state, 'OPEN');
    assert.equal(viewed.body, 'Plain text body in Jira Data Center v2.');
    p.create('OPS', 'Server task', [], 'Plain markdown body');
    assert.equal(calls[1]!.url, 'https://jira.internal.example/rest/api/2/issue');
    assert.equal(calls[1]!.body.fields.description, 'Plain markdown body');
  },
));

test('jira labelNames: Cloud lists every label by page, Data Center none', () => {
  const page = (startAt: number, values: unknown[], isLast: boolean) => JSON.stringify({ status: 200, headers: {}, body: JSON.stringify({ startAt, maxResults: 1000, total: 3, isLast, values }) });
  withEnv({ JIRA_URL: 'https://your-domain.atlassian.net', JIRA_EMAIL: 'bot@example.com', JIRA_API_TOKEN: 'tok' }, () => {
    const { run, calls } = replay([page(0, ['bug', 'cl:ready'], false), page(2, ['triage'], true)]);
    assert.deepEqual(jiraIssues(run).labelNames('PROJ'), ['bug', 'cl:ready', 'triage']);
    assert.deepEqual(calls.map((c) => c.url), ['https://your-domain.atlassian.net/rest/api/3/label?startAt=0&maxResults=1000', 'https://your-domain.atlassian.net/rest/api/3/label?startAt=2&maxResults=1000']);
  });
  withEnv({ JIRA_URL: 'https://jira.internal.example', JIRA_EMAIL: undefined, JIRA_API_TOKEN: 'dc-pat' }, () => {
    assert.equal(jiraIssues(replay([]).run).labelNames('OPS'), null);
  });
});

test('jira inventory and solved', () => withEnv(
  { JIRA_URL: 'https://your-domain.atlassian.net', JIRA_EMAIL: 'bot@example.com', JIRA_API_TOKEN: 'tok' },
  () => {
    const { run } = replay(['search', 'remotelinks', 'issue', 'remotelinks', 'not-found']);
    const p = jiraIssues(run);
    const inv = p.inventory('PROJ', 'all');
    assert.equal(inv.complete, true);
    assert.equal(inv.viewerPermission, null);
    assert.deepEqual(inv.failures, []);
    assert.equal(inv.issues.length, 1);
    assert.equal(inv.issues[0]!['number'], 1);
    assert.deepEqual(inv.issues[0]!['author'], { login: 'admin@example.com' });

    const solved = p.solved('PROJ', [123, 999]);
    assert.equal(solved.repo, 'PROJ');
    assert.deepEqual(solved.issues.get(123), {
      title: 'Login fails on expired session',
      body: '## Summary\n\nSee `auth.ts`',
      labels: ['cl:ready', 'bug'],
      closedBy: [
        { title: 'PROJ-123: Fix login session', merged: false, mergedAt: null, baseRefOid: '', mergeCommit: null, baseRepository: 'acme/app', changedFiles: 0, files: [] },
        { title: 'PROJ-123 old attempt', merged: false, mergedAt: null, baseRefOid: '', mergeCommit: null, baseRepository: 'acme/app', changedFiles: 0, files: [] },
      ],
    });
    assert.equal(solved.issues.has(999), false);
  },
));

const jiraReply = (body: unknown) => JSON.stringify({ status: 200, headers: {}, body: JSON.stringify(body) });
const user = (emailAddress: string) => ({ accountId: emailAddress, emailAddress });
const issueOf = (changelog: unknown) => jiraReply({ id: '1', key: 'PROJ-2', changelog, fields: { summary: 'T', description: 'Body', status: { name: 'Open' }, creator: user('jane@example.com'), reporter: user('mallory@example.com') } });
const edit = (who: string | null, field = 'description') => ({ created: '2026-03-21T10:00:00.000+0000', author: who && user(who), items: [{ field }] });

test('jira outside edit: a title or description edit by another account or an unnamed one, or a cut-short changelog, is listed; the creator, not the reporter, is the author', () => {
  const read = (changelog: unknown) => jiraIssues(replay([issueOf(changelog)]).run).read('PROJ', 2);
  assert.equal(read({ total: 0, histories: [] }).author, 'jane@example.com');
  assert.deepEqual(read({ total: 1, histories: [edit('mallory@example.com')] }).editors, [{ author: 'mallory@example.com', association: 'NONE' }]);
  assert.deepEqual(read({ total: 1, histories: [edit(null)] }).editors, [{ author: null, association: 'NONE' }]);
  assert.deepEqual(read({ total: 1, histories: [edit('mallory@example.com', 'summary')] }).editors, [{ author: 'mallory@example.com', association: 'NONE' }]);
  assert.deepEqual(read({ total: 1, histories: [edit(null, 'summary')] }).editors, [{ author: null, association: 'NONE' }]);
  assert.deepEqual(read({ total: 1, histories: [edit('mallory@example.com', 'labels')] }).editors, []);
  assert.deepEqual(read({ total: 200, histories: [edit('jane@example.com')] }).editors, [{ author: null, association: 'NONE' }]);
});

test('jira outside edit: an edited comment lists its last editor, or an unknown one where none is named', () => {
  const comment = (extra: object) => jiraReply({ startAt: 0, maxResults: 100, total: 1, comments: [{ id: '1', author: user('jane@example.com'), body: 'C', created: '2026-03-21T10:00:00.000+0000', ...extra }] });
  const editors = (extra: object) => jiraIssues(replay([comment(extra)]).run).comments('PROJ', 2, false)[0]!.editors;
  assert.deepEqual(editors({ updated: '2026-03-22T10:00:00.000+0000', updateAuthor: user('mallory@example.com') }), [{ author: 'mallory@example.com', association: 'NONE' }]);
  assert.deepEqual(editors({ updated: '2026-03-22T10:00:00.000+0000' }), [{ author: null, association: 'NONE' }]);
  assert.deepEqual(editors({ updated: '2026-03-21T10:00:00.000+0000', updateAuthor: user('jane@example.com') }), []);
});

test('jira origins: one search, an app account marked; a search refused for unknown keys runs again without them', () => withEnv({ JIRA_URL: 'https://your-domain.atlassian.net', JIRA_EMAIL: 'bot@example.com', JIRA_API_TOKEN: 'tok' }, () => {
  const reply = (status: number, body: object) => JSON.stringify({ status, headers: {}, body: JSON.stringify(body) });
  const issue = (n: number, creator: object) => ({ id: String(n), key: `PROJ-${n}`, fields: { summary: 'A', creator, labels: ['cl:p1'] } });
  const person = issue(1, { emailAddress: 'ada@example.com', accountType: 'atlassian' });
  const shown = { title: 'A', author: 'ada@example.com', association: 'NONE', bot: false, labels: ['cl:p1'] };
  const found = [...jiraIssues(replay([reply(200, { issues: [person, issue(2, { displayName: 'Automation', accountType: 'app' }), { ...person, key: 'OPS-1', fields: { ...person.fields, summary: 'Moved' } }], isLast: true })]).run).origins('proj', [1, 2])];
  assert.deepEqual([found[0], found[1]![1].bot], [[1, shown], true]);
  const refused = replay([reply(400, { errorMessages: ["An issue with key 'PROJ-9' does not exist for field 'key'."] }), reply(200, { issues: [person], isLast: true })]);
  assert.deepEqual([...jiraIssues(refused.run).origins('PROJ', [1, 9])], [[1, shown]]);
}));
