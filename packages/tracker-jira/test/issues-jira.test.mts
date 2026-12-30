import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { hosted } from '@cedarloom/providers/registry';
import { accountIds } from '../src/accounts.mts';
import { NoClosingStep } from '@cedarloom/contracts/no-closing-step';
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

// Each test's site, but where it names another.
beforeEach(() => { process.env['JIRA_URL'] = 'https://your-domain.atlassian.net'; });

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

test('jira ADF round-trip conversion', () => {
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

test('jira ADF: checkboxes, statuses, dates, emoji, link cards, expands and nested lists keep their text both ways', () => {
  const text = (value: string) => ({ type: 'text', text: value });
  const paragraph = (...content: object[]) => ({ type: 'paragraph', content });
  const item = (...content: object[]) => ({ type: 'listItem', content });
  const task = (state: string, ...content: object[]) => ({ type: 'taskItem', attrs: { localId: 'i', state }, content });
  const tasks = (...content: object[]) => ({ type: 'taskList', attrs: { localId: 'l' }, content });
  const doc = { type: 'doc', version: 1, content: [
    paragraph({ type: 'status', attrs: { text: 'IN REVIEW', color: 'blue' } }, text(' by '), { type: 'date', attrs: { timestamp: '1772323200000' } }, text(' '), { type: 'emoji', attrs: { shortName: ':tada:', text: '\u{1f389}' } }, { type: 'emoji', attrs: { shortName: ':custom:' } }),
    { type: 'blockCard', attrs: { url: 'https://example.com/a' } },
    { type: 'embedCard', attrs: { url: 'https://example.com/b', layout: 'center' } },
    { type: 'blockCard', attrs: { data: { url: 'https://example.com/c' } } },
    { type: 'expand', attrs: { title: 'Done when' }, content: [
      tasks(task('TODO', text('Open '), { type: 'text', text: 'item', marks: [{ type: 'strong' }] }, { type: 'hardBreak' }, text('Check: it runs')), tasks(task('DONE', text('Nested')), task('TODO', text('Second'))), task('DONE', text('Last'))),
    ] },
    { type: 'bulletList', content: [
      item(paragraph(text('One')), { type: 'bulletList', content: [item(paragraph(text('Deep')), { type: 'orderedList', content: [item(paragraph(text('Deeper'))), item(paragraph(text('Next')))] }), item(paragraph(text('Deep two')))] }),
      item(paragraph(text('Two')), { type: 'codeBlock', attrs: { language: 'sh' }, content: [text('a\n\n\tb')] }, tasks(task('DONE', text('Box')))),
    ] },
  ] };
  const markdown = [
    'IN REVIEW by 2026-03-01 \u{1f389}:custom:', '', 'https://example.com/a', '', 'https://example.com/b', '', 'https://example.com/c', '',
    '**Done when**', '', '- [ ] Open **item**', '  Check: it runs', '  - [x] Nested', '  - [ ] Second', '- [x] Last', '',
    '- One', '  - Deep', '    1. Deeper', '    2. Next', '  - Deep two', '- Two', '  ```sh', '  a', '', '  \tb', '  ```', '  - [x] Box',
  ].join('\n');
  assert.equal(adfToMarkdown(doc), markdown);
  const back = markdownToAdf(markdown);
  assert.equal(adfToMarkdown(back), markdown);
  type Node = { type: string; attrs?: { state?: string }; content?: Node[] };
  // The document without its text: which node holds which.
  const shape = (n: Node): unknown => (n.type === 'taskItem' ? n.attrs?.state : { [n.type]: (n.content ?? []).filter((c) => c.type !== 'text').map(shape) });
  assert.deepEqual(back.content!.slice(-2).map(shape), [
    { taskList: ['TODO', { taskList: ['DONE', 'TODO'] }, 'DONE'] },
    { bulletList: [
      { listItem: [{ paragraph: [] }, { bulletList: [{ listItem: [{ paragraph: [] }, { orderedList: [{ listItem: [{ paragraph: [] }] }, { listItem: [{ paragraph: [] }] }] }] }, { listItem: [{ paragraph: [] }] }] }] },
      { listItem: [{ paragraph: [] }, { codeBlock: [] }, { taskList: ['DONE'] }] },
    ] },
  ]);
  // Jira refuses a document with a block its schema does not allow in an item: that item keeps all of it as text.
  for (const [md, expected] of [
    ['- [ ] Box\n  * detail\n  * more\n\n  ```\n  code\n  ```', { taskList: ['TODO'] }],
    ['1. Item\n   > quote\n   # heading', { orderedList: [{ listItem: [{ paragraph: [] }] }] }],
  ] as const) {
    assert.deepEqual(markdownToAdf(md).content!.map(shape), [expected]);
    assert.equal(adfToMarkdown(markdownToAdf(md)), md);
  }
  assert.equal(adfToMarkdown(markdownToAdf('- a\n\t- b\n\t\t- c\n\t- d')), '- a\n  - b\n    - c\n  - d');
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
      assert.match(calls[0]!.body.jql, /project = "PROJ" AND statusCategory = Done AND labels = "urgent" AND summary ~ "Example" AND creator = currentUser\(\)/);
      assert.deepEqual(list[0], {
        number: 1,
        title: 'Example issue summary',
        state: 'CLOSED',
        body: 'Detailed description of the issue using Atlassian Document Format (ADF).',
        url: 'https://your-domain.atlassian.net/browse/PROJ-1',
        labels: [{ name: 'backend' }, { name: 'urgent' }],
        assignees: ['70121:9f1c2d3e'],
        createdAt: '2026-02-28T09:15:00.000+0000',
        updatedAt: '2026-03-01T14:30:00.000+0000',
        closedAt: '2026-03-01T14:30:00.000+0000',
      });
    }
    {
      const { run } = replay(['search', 'issue', 'issue', 'issue', 'remotelinks', 'not-found', 'issue', 'remotelinks', 'not-found', 'issue', 'statuses', 'not-found', 'issue', 'comments']);
      const p = jiraIssues(run);
      assert.deepEqual(p.updatedSince('PROJ', '2026-02-28T00:00:00Z', 10), [
        { number: 1, url: 'https://your-domain.atlassian.net/browse/PROJ-1', createdAt: '2026-02-28T09:15:00.000+0000', pullRequest: false, title: 'Example issue summary', user: { login: '70121:2e64627b' }, labels: ['backend', 'urgent'] },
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
        author: '5b10ac8d',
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
        { labels: ['cl:ready', 'bug'], added: [
          { label: 'bug', labelUpdatedAt: '2026-03-20T09:00:00.000+0000', at: '2026-03-20T09:00:00.000+0000', actor: '5b10ac8d' },
          { label: 'cl:ready', labelUpdatedAt: '2026-03-21T10:00:00.000+0000', at: '2026-03-21T10:00:00.000+0000', actor: '5b10ac8d' },
        ] },
        null,
      ]);
      assert.equal(p.id('PROJ', 123), '10002');
      assert.equal(p.lastComment('PROJ', 123), 'This is a new comment added via the REST API v3.');
    }
    {
      const { run, calls } = replay(['project', 'create', 'no-content', 'transitions', 'comment-create', 'no-content', 'no-content', 'transitions', 'no-content', 'transitions', 'no-content']);
      const p = jiraIssues(run);
      assert.equal(p.create('PROJ', 'New task', ['cl:ready'], 'Body text'), 'https://your-domain.atlassian.net/browse/PROJ-124');
      assert.equal(calls[1]!.body.fields.description.type, 'doc');
      assert.deepEqual(calls[1]!.body.fields.issuetype, { id: '3' });
      p.edit('PROJ', 123, { title: 'Edited', body: 'Updated', addLabels: ['a'], removeLabels: ['b'], milestone: 'v3.0' });
      assert.deepEqual(calls[2]!.body.update.labels, [{ add: 'a' }, { remove: 'b' }]);
      assert.equal(p.canCloseAsDuplicate(), true);
      p.close('PROJ', 123, { duplicateOf: 100, comment: 'Dup of PROJ-100' });
      assert.deepEqual(calls[5]!.body, { type: { name: 'Duplicate' }, inwardIssue: { key: 'PROJ-123' }, outwardIssue: { key: 'PROJ-100' } });
      assert.deepEqual(calls[6]!.body, { transition: { id: '31' }, fields: { resolution: { name: 'Duplicate' } } });
      p.close('PROJ', 123, { reason: 'not planned' });
      assert.deepEqual(calls[8]!.body, { transition: { id: '31' }, fields: { resolution: { name: "Won't Do" } } });
      p.reopen('PROJ', 123);
      assert.deepEqual(calls[10]!.body, { transition: { id: '11' } });
    }
    {
      const { run, calls } = replay(['no-content', 'issue', 'no-content', 'issue', 'comments', JSON.stringify({ status: 304, headers: {}, body: '' }), 'comment-create', 'issue', 'statuses', 'issue', 'issue', 'no-content', 'issue', 'no-content']);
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
        { event: 'labeled', label: 'bug', actor: '5b10ac8d', at: '2026-03-20T09:00:00.000+0000' },
        { event: 'labeled', label: 'cl:ready', actor: '5b10ac8d', at: '2026-03-21T10:00:00.000+0000' },
        { event: 'moved', label: null, actor: '5b10ac8d', at: '2026-03-28T15:30:00.000+0000', to: 'Done' },
        { event: 'closed', label: null, actor: '5b10ac8d', at: '2026-03-28T15:30:00.000+0000' },
      ];
      assert.deepEqual(p.events('PROJ', 123, false), events);
      assert.deepEqual(p.timeline('PROJ', 123), events);
      assert.deepEqual(p.blockers('PROJ', 123, false), [{ repo: 'PROJ', number: 125, state: 'OPEN', stateReason: null }]);
      p.addBlocker('PROJ', 123, '10004');
      assert.deepEqual(calls[11]!.body, { type: { name: 'Blocks' }, inwardIssue: { id: '10004' }, outwardIssue: { key: 'PROJ-123' } });
      p.removeBlocker('PROJ', 123, '10004');
      assert.equal(calls[13]!.method, 'DELETE');
      assert.equal(calls[13]!.url, 'https://your-domain.atlassian.net/rest/api/3/issueLink/10001');
      // An account is its id, never the displayName anyone edits nor the email, which its privacy settings may hide.
      const displayOnly = JSON.stringify({
        status: 200,
        headers: {},
        body: JSON.stringify({ id: '1', key: 'PROJ-2', fields: { summary: 'Test', status: { name: 'Open' }, creator: { displayName: 'trusted-login', emailAddress: 'cat@example.com', accountId: 'acct-99' } } }),
      });
      assert.equal(jiraIssues(replay([displayOnly]).run).read('PROJ', 2).author, 'acct-99');
    }
  },
));

test('jira gateway (api.atlassian.com): Cloud calls by Basic or Bearer, links to the site serverInfo names, read before a write', () => {
  const gateway = 'https://api.atlassian.com/ex/jira/11223344-a1b2-4c3d-8e9f-a1b2c3d4e5f6';
  const info = jiraReply({ baseUrl: 'https://your-domain.atlassian.net', displayUrl: 'https://jira.example.com' });
  withEnv({ JIRA_URL: gateway, JIRA_EMAIL: 'bot@example.com', JIRA_API_TOKEN: 'tok' }, () => {
    // A failed serverInfo stops a write before it is sent.
    const failed = replay([JSON.stringify({ status: 503, headers: {}, body: '' })]);
    assert.throws(() => jiraIssues(failed.run).comment('PROJ', 123, 'Hello'), /HTTP 503/);
    assert.deepEqual(failed.calls.map((c) => c.method), ['GET']);
    const { run, calls } = replay([info, 'search', 'project', 'create', 'comment-create']);
    const p = jiraIssues(run);
    assert.equal(p.list('PROJ', { state: 'all', limit: 25 })[0]!.url, 'https://your-domain.atlassian.net/browse/PROJ-1');
    assert.equal(p.create('PROJ', 'New task', [], 'Body text'), 'https://your-domain.atlassian.net/browse/PROJ-124');
    assert.equal(p.comment('PROJ', 123, 'Hello'), 'https://your-domain.atlassian.net/browse/PROJ-123?focusedCommentId=10001');
    assert.deepEqual(calls.map((c) => `${c.method} ${c.url.replace(gateway, '')}`), ['GET /rest/api/3/serverInfo', 'POST /rest/api/3/search/jql', 'GET /rest/api/3/project/PROJ', 'POST /rest/api/3/issue', 'POST /rest/api/3/issue/PROJ-123/comment']);
    assert.equal(calls[3]!.body.fields.description.type, 'doc');
    assert.deepEqual([...new Set(calls.map((c) => c.headers.Authorization))], ['Basic Ym90QGV4YW1wbGUuY29tOnRvaw==']);
  });
  withEnv({ JIRA_URL: gateway, JIRA_EMAIL: undefined, JIRA_API_TOKEN: 'tok' }, () => {
    const { run, calls } = replay(['issue', 'no-content']);
    const p = jiraIssues(run);
    assert.equal(p.view('PROJ', 123).title, 'Login fails on expired session');
    p.addLabel('PROJ', 123, 'triage');
    assert.deepEqual(calls.map((c) => [c.url, c.headers.Authorization]), [[`${gateway}/rest/api/3/issue/PROJ-123`, 'Bearer tok'], [`${gateway}/rest/api/3/issue/PROJ-123`, 'Bearer tok']]);
  });
});

test('jira Data Center (/rest/api/2, Bearer token, plain text body)', () => withEnv(
  { JIRA_URL: 'https://jira.internal.example', JIRA_EMAIL: undefined, JIRA_API_TOKEN: 'dc-pat' },
  () => {
    const { run, calls } = replay(['issue-dc', 'project', 'create']);
    const p = jiraIssues(run);
    const viewed = p.view('OPS', 7);
    assert.equal(calls[0]!.url, 'https://jira.internal.example/rest/api/2/issue/OPS-7');
    assert.equal(calls[0]!.headers.Authorization, 'Bearer dc-pat');
    assert.equal(viewed.state, 'OPEN');
    assert.equal(viewed.body, 'Plain text body in Jira Data Center v2.');
    p.create('OPS', 'Server task', [], 'Plain markdown body');
    assert.equal(calls[2]!.url, 'https://jira.internal.example/rest/api/2/issue');
    assert.equal(calls[2]!.body.fields.description, 'Plain markdown body');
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
    assert.deepEqual(inv.issues[0]!['author'], { login: '70121:2e64627b' });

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
test('jira backlog: only a ticket whose changelog names a remote link, or is cut short, is asked for its links', () => {
  const entry = (field: string) => ({ created: '2026-03-21T10:00:00.000+0000', items: [{ field }] });
  const changelogs: Record<number, unknown> = {
    7: { total: 1, histories: [entry('RemoteIssueLink')] },
    8: { total: 2, histories: [entry('status'), entry('RemoteWorkItemLink')] },
    9: { total: 41, histories: [entry('status')] },
  };
  const backlog = (cloud: boolean, changelogOf: (n: number) => unknown) => {
    const calls: ReturnType<typeof sentBy>[] = [];
    const run = (args: string[], input?: string) => {
      const sent = sentBy(args, input);
      calls.push(sent);
      const key = /issue\/(PROJ-\d+)\/remotelink$/.exec(sent.url)?.[1];
      if (key) return jiraReply([{ object: { url: 'https://github.com/acme/app/pull/12', title: `${key}: fix` } }]);
      const from = Number(cloud ? sent.body.nextPageToken ?? 0 : sent.body.startAt);
      const issues = Array.from({ length: 50 }, (_, i) => ({ id: String(from + i + 1), key: `PROJ-${from + i + 1}`, fields: { summary: 'T' }, changelog: changelogOf(from + i + 1) }));
      return jiraReply({ issues, total: 100, ...(from ? { isLast: true } : { nextPageToken: '50' }) });
    };
    const env = cloud ? { JIRA_URL: 'https://your-domain.atlassian.net', JIRA_EMAIL: 'bot@example.com', JIRA_API_TOKEN: 'tok' } : { JIRA_URL: 'https://jira.example.com', JIRA_EMAIL: undefined, JIRA_API_TOKEN: 'tok' };
    const read = withEnv(env, () => jiraIssues(run).inventory('PROJ', 'open'));
    assert.deepEqual([read.complete, read.failures, read.issues.length], [true, [], 100]);
    const linked = read.issues.filter((i) => (i['closedByPullRequestsReferences'] as { nodes: unknown[] }).nodes.length).map((i) => i['number']);
    return { calls, linked };
  };
  for (const [cloud, expand] of [[true, 'changelog'], [false, ['changelog']]] as const) {
    const none = backlog(cloud, () => ({ total: 1, histories: [entry('status')] }));
    assert.deepEqual([none.calls.length, none.linked, none.calls[0]!.body.expand], [2, [], expand]);
    const some = backlog(cloud, (n) => changelogs[n] ?? { total: 0, histories: [] });
    assert.deepEqual([some.calls.length, some.linked], [5, [7, 8, 9]]);
  }
});

const edit = (who: string | null, field = 'description') => ({ created: '2026-03-21T10:00:00.000+0000', author: who && user(who), items: [{ field }] });

test('jira: after a 429 no request goes out before its time', () => withEnv({ JIRA_URL: 'https://your-domain.atlassian.net', JIRA_EMAIL: 'bot@example.com', JIRA_API_TOKEN: 'tok' }, () => {
  let asked = 0;
  const run = () => { asked += 1; return JSON.stringify({ status: 429, headers: { 'retry-after': '30' }, body: '' }); };
  for (let i = 0; i < 2; i++) assert.throws(() => jiraIssues(run).view('PROJ', 1), /HTTP 429.*Retry-After: 30s/);
  assert.equal(asked, 1);
}));

test('jira outside edit: a title or description edit by another account or an unnamed one, or a cut-short changelog, is listed; the creator, not the reporter, is the author', () => {
  const read = (changelog: unknown) => jiraIssues(replay([issueOf(changelog)]).run).read('PROJ', 2);
  assert.equal(read({ total: 0, histories: [] }).author, 'jane@example.com');
  assert.deepEqual(read({ total: 1, histories: [edit('mallory@example.com')] }).editors, [{ author: 'mallory@example.com', association: 'NONE' }]);
  assert.deepEqual(read({ total: 1, histories: [edit(null)] }).editors, [{ author: null, association: 'NONE' }]);
  assert.deepEqual(read({ total: 1, histories: [edit('mallory@example.com', 'summary')] }).editors, [{ author: 'mallory@example.com', association: 'NONE' }]);
  assert.deepEqual(read({ total: 1, histories: [edit(null, 'summary')] }).editors, [{ author: null, association: 'NONE' }]);
  assert.deepEqual(read({ total: 1, histories: [edit('mallory@example.com', 'labels')] }).editors, []);
  // Data Center gives no pages of a changelog cut short.
  withEnv({ JIRA_URL: 'https://jira.example.com' }, () => assert.deepEqual(read({ total: 200, histories: [edit('jane@example.com')] }).editors, [{ author: null, association: 'NONE' }]));
});

test('jira outside edit: every page of 250 changes is read for its editors on Cloud, and a missing, failed or 21st page lists an unknown one', () => withEnv({ JIRA_URL: 'https://your-domain.atlassian.net', JIRA_EMAIL: 'bot@example.com', JIRA_API_TOKEN: 'tok' }, () => {
  // Mallory changed the title in entry 1 and Jane the description in entry 250; the issue's own answer holds the newest 100.
  const entry = (i: number) => (i === 1 ? edit('mallory@example.com', 'summary') : i === 250 ? edit('jane@example.com') : edit('ada@example.com', 'labels'));
  const entries = (from: number, to: number) => Array.from({ length: Math.max(0, to - from) }, (_, i) => entry(from + i + 1));
  const read = (total: number, broken?: string) => {
    let pages = 0;
    const run = (args: string[]) => {
      const url = new URL(args[1]!);
      if (!url.pathname.endsWith('/changelog')) return issueOf({ total, histories: entries(total - 100, total).toReversed() });
      pages++;
      const from = Number(url.searchParams.get('startAt'));
      if (from === 100 && broken !== undefined) return broken;
      return jiraReply({ total, isLast: from + 100 >= total, values: entries(from, Math.min(total, from + 100)) });
    };
    return { editors: jiraIssues(run).read('PROJ', 2).editors.map((e) => e.author), pages };
  };
  assert.deepEqual(read(250), { editors: ['mallory@example.com', 'jane@example.com'], pages: 3 });
  assert.deepEqual(read(250, jiraReply({ total: 250, isLast: false, values: [] })).editors, [null]);
  assert.deepEqual(read(250, jiraReply({ total: 250, isLast: true, values: [] })).editors, [null]);
  assert.deepEqual(read(250, JSON.stringify({ status: 500, headers: {}, body: '' })).editors, [null]);
  assert.deepEqual(read(2000).editors, ['mallory@example.com', 'jane@example.com']);
  assert.deepEqual(read(2001), { editors: [null], pages: 20 });
}));

test('jira outside edit: an edited comment lists an unknown editor, as Jira names its last one only', () => {
  const comment = (extra: object) => jiraReply({ startAt: 0, maxResults: 100, total: 1, comments: [{ id: '1', author: user('jane@example.com'), body: 'C', created: '2026-03-21T10:00:00.000+0000', ...extra }] });
  const editors = (extra: object) => jiraIssues(replay([comment(extra)]).run).comments('PROJ', 2, false)[0]!.editors;
  assert.deepEqual(editors({ updated: '2026-03-22T10:00:00.000+0000', updateAuthor: user('jane@example.com') }), [{ author: null, association: 'NONE' }]);
  assert.deepEqual(editors({ updated: '2026-03-21T10:00:00.000+0000', updateAuthor: user('jane@example.com') }), []);
});

test('jira origins: one search, an app account marked; a search refused for unknown keys runs again without them', () => withEnv({ JIRA_URL: 'https://your-domain.atlassian.net', JIRA_EMAIL: 'bot@example.com', JIRA_API_TOKEN: 'tok' }, () => {
  const reply = (status: number, body: object) => JSON.stringify({ status, headers: {}, body: JSON.stringify(body) });
  const issue = (n: number, creator: object) => ({ id: String(n), key: `PROJ-${n}`, fields: { summary: 'A', description: 'B', creator, labels: ['cl:p1'] } });
  const person = issue(1, { accountId: 'acct-ada', emailAddress: 'ada@example.com', accountType: 'atlassian' });
  const shown = { title: 'A', author: 'acct-ada', association: 'NONE', bot: false, labels: ['cl:p1'], body: 'B' };
  const found = [...jiraIssues(replay([reply(200, { issues: [person, issue(2, { displayName: 'Automation', accountType: 'app' }), { ...person, key: 'OPS-1', fields: { ...person.fields, summary: 'Moved' } }], isLast: true })]).run).origins('proj', [1, 2])];
  assert.deepEqual([found[0], found[1]![1].bot], [[1, shown], true]);
  const refused = replay([reply(400, { errorMessages: ["An issue with key 'PROJ-9' does not exist for field 'key'."] }), reply(200, { issues: [person], isLast: true })]);
  assert.deepEqual([...jiraIssues(refused.run).origins('PROJ', [1, 9])], [[1, shown]]);
}));

test('jira links: an added blocker is listed on the blocked issue and removed again; a duplicate link gives the reason where no resolution does', () => withEnv({ JIRA_URL: 'https://your-domain.atlassian.net', JIRA_EMAIL: 'bot@example.com', JIRA_API_TOKEN: 'tok' }, () => {
  // Jira's own link store: a link shows its other end on each issue, the inward issue of the request as inwardIssue on the outward one.
  type End = { id?: string; key?: string };
  let links: { id: string; type: { name: string }; inwardIssue: End; outwardIssue: End }[] = [];
  const statuses: Record<string, object> = {};
  const full = (end: End) => { const n = end.key?.split('-')[1] ?? end.id!.slice(3); return { id: `100${n}`, key: `PROJ-${n}`, fields: { status: statuses[`PROJ-${n}`] } }; };
  const run = (args: string[], input?: string) => {
    const { method, url, body } = sentBy(args, input);
    const path = url.split('/rest/api/3')[1]!.split('?')[0]!;
    const key = path.split('/')[2]!;
    if (path === '/issueLink') links.push({ id: String(links.length + 1), type: body.type, inwardIssue: full(body.inwardIssue), outwardIssue: full(body.outwardIssue) });
    else if (method === 'DELETE') links = links.filter((l) => l.id !== key);
    else if (path.endsWith('/transitions') && method === 'POST') statuses[key] = { name: 'Released', statusCategory: { key: 'done' } };
    else if (path.endsWith('/transitions')) return jiraReply({ transitions: [{ id: '5', name: 'Release', to: { name: 'Released', statusCategory: { key: 'done' } }, fields: {} }] });
    else {
      const issuelinks = links.flatMap(({ id, type, inwardIssue, outwardIssue }): object[] => (outwardIssue.key === key ? [{ id, type, inwardIssue }] : inwardIssue.key === key ? [{ id, type, outwardIssue }] : []));
      return jiraReply({ id: full({ key }).id, key, fields: { summary: 'T', status: statuses[key] ?? { name: 'Open', statusCategory: { key: 'new' } }, resolution: null, issuelinks } });
    }
    return jiraReply({});
  };
  const p = jiraIssues(run);
  p.addBlocker('PROJ', 1, p.id('PROJ', 2));
  assert.deepEqual(p.blockers('PROJ', 1, false), [{ repo: 'PROJ', number: 2, state: 'OPEN', stateReason: null }]);
  assert.deepEqual(p.blocking('PROJ', 2), [{ repo: 'PROJ', number: 1, state: 'OPEN' }]);
  assert.deepEqual(p.blockers('PROJ', 2, false), []);
  p.removeBlocker('PROJ', 1, '1002');
  assert.deepEqual(p.blockers('PROJ', 1, false), []);
  p.close('PROJ', 3, { duplicateOf: 4 });
  assert.equal(p.view('PROJ', 3).stateReason, 'DUPLICATE');
  p.addBlocker('PROJ', 1, p.id('PROJ', 3));
  assert.deepEqual(p.blockers('PROJ', 1, false), [{ repo: 'PROJ', number: 3, state: 'CLOSED', stateReason: 'DUPLICATE' }]);
  p.close('PROJ', 4, { reason: 'completed' });
  assert.equal(p.view('PROJ', 4).stateReason, 'COMPLETED');
}));

test('jira created with a label: it counts as the creator\'s by account id, a later one as its adder\'s, and one is left out where the changelog is not read in full', () => withEnv({ JIRA_URL: 'https://your-domain.atlassian.net', JIRA_EMAIL: 'bot@example.com', JIRA_API_TOKEN: 'tok' }, () => {
  const at = '2026-03-20T09:00:00.000+0000', later = '2026-03-21T10:00:00.000+0000';
  const jane = { accountId: '712020:jane', emailAddress: 'jane@example.com' };
  const issue = (labels: string[], changelog: object) => jiraReply({ id: '1', key: 'PROJ-2', changelog, fields: { labels, created: at, creator: jane, summary: 'T', description: 'Body', status: { name: 'Open' } } });
  const relabel = (from: string, to: string) => ({ created: later, author: { accountId: '712020:mallory' }, items: [{ field: 'labels', fromString: from, toString: to }] });
  const events = (...steps: string[]) => jiraIssues(replay(steps).run).events('PROJ', 2, false).map((e) => [e.event, e.label, e.actor, e.at]);
  const created = issue(['cl:ready'], { total: 0, histories: [] });
  assert.deepEqual(events(created), [['labeled', 'cl:ready', '712020:jane', at]]);
  assert.deepEqual(jiraIssues(replay([created]).run).labelled([{ repo: 'PROJ', number: 2 }])[0]!.added, [{ label: 'cl:ready', labelUpdatedAt: at, at, actor: '712020:jane' }]);
  assert.deepEqual(events(issue(['bug', 'cl:ready'], { total: 1, histories: [relabel('bug', 'bug cl:ready')] })), [['labeled', 'bug', '712020:jane', at], ['labeled', 'cl:ready', '712020:mallory', later]]);
  // More entries than the issue's answer holds: the pages name who added it, or, cut short too, nobody.
  const cut = issue(['cl:ready'], { total: 101, histories: [] });
  assert.deepEqual(events(cut, jiraReply({ total: 1, isLast: true, values: [relabel('', 'cl:ready')] })), [['labeled', 'cl:ready', '712020:mallory', later]]);
  assert.deepEqual(events(cut, jiraReply({ total: 101, isLast: false, values: [] })), []);
  // A question filed with its label can be answered.
  const read = jiraIssues(replay([jiraReply(jane), created, created, jiraReply({ permissions: {} }), jiraReply({ total: 0, comments: [] })]).run).questionRead('PROJ', 2, 'cl:ready');
  assert.deepEqual([read.viewer, read.issue.author, read.needsHuman.labelled], ['712020:jane', '712020:jane', at]);
}));

test('jira account of an email: the one that shows it, never one whose display name is the email; Data Center is not asked', () => {
  const found = [{ accountId: 'mallory', displayName: 'ada@example.com' }, { accountId: '712020:ada', displayName: 'Ada', emailAddress: 'Ada@example.com' }];
  withEnv({ JIRA_URL: 'https://your-domain.atlassian.net', JIRA_EMAIL: 'bot@example.com', JIRA_API_TOKEN: 'tok' }, () => {
    assert.deepEqual(accountIds(['ada@example.com', 'bob@example.com'], replay([jiraReply(found), jiraReply([{ accountId: 'mallory', displayName: 'bob@example.com' }])]).run), { 'ada@example.com': '712020:ada', 'bob@example.com': null });
  });
  withEnv({ JIRA_URL: 'https://jira.internal.example', JIRA_EMAIL: undefined, JIRA_API_TOKEN: 'dc-pat' }, () => assert.equal(accountIds(['ada@example.com'], replay([]).run), null));
});

test('jira done is the category of a status, whatever its name', () => withEnv({ JIRA_URL: 'https://your-domain.atlassian.net', JIRA_EMAIL: 'bot@example.com', JIRA_API_TOKEN: 'tok' }, () => {
  const at = '2026-03-28T15:30:00.000+0000';
  const move = (from: string, to: string, name: string) => ({ created: at, author: user('jane@example.com'), items: [{ field: 'status', from, fromString: 'x', to, toString: name }] });
  const history = (...histories: object[]) => jiraReply({ id: '1', key: 'PROJ-1', fields: {}, changelog: { total: histories.length, histories } });
  const { run } = replay([history(move('3', '10007', 'Released'), move('10007', '10001', 'Done'), move('10001', '3', 'In Progress')), 'statuses']);
  assert.deepEqual(jiraIssues(run).events('PROJ', 1, false).map((e) => e.event), ['moved', 'closed', 'moved', 'moved', 'reopened']);
}));

test('jira close: the step and resolution go by the reason, whatever comes first; without a fitting step nothing is written and the error names the steps', () => {
  const step = (id: string, name: string, to: string, fields: object = {}, key = 'done') => ({ id, name, to: { name: to, statusCategory: { key } }, fields });
  const resolution = (required: boolean, ...names: string[]) => ({ resolution: { required, allowedValues: names.map((name) => ({ name })) } });
  const start = step('1', 'Start', 'In Progress', {}, 'indeterminate'), rejected = step('2', 'Reject', 'Rejected'), done = step('3', 'Finish', 'Done');
  const closed = (how: Parameters<ReturnType<typeof jiraIssues>['close']>[2], ...transitions: object[]) => {
    const { run, calls } = replay([jiraReply({ transitions }), ...Array<string>(3).fill('no-content')]);
    jiraIssues(run).close('PROJ', 1, how);
    const { transition, fields } = calls.at(-1)!.body;
    return [transition.id, fields?.resolution.name];
  };
  assert.deepEqual(closed({ reason: 'completed' }, start, rejected, done), ['3', undefined]);
  assert.deepEqual(closed({ reason: 'not planned' }, start, done, rejected), ['2', undefined]);
  assert.deepEqual(closed({ duplicateOf: 2 }, start, rejected, done), ['3', undefined]);
  // A step into a plain status takes its meaning from the step's name, and a resolution from those Jira offers.
  const plain = (...names: string[]) => step('4', 'Close', 'Closed', resolution(true, ...names));
  assert.deepEqual(closed({ reason: 'completed' }, step('5', 'Reject', 'Closed'), plain('Duplicate', 'Incomplete', "Won't Fix", 'Fixed')), ['4', 'Fixed']);
  assert.deepEqual(closed({ reason: 'not planned' }, plain('Fixed', 'Cannot Reproduce', 'Declined')), ['4', 'Declined']);
  assert.deepEqual(closed({ duplicateOf: 2 }, plain('Done', 'Duplicate')), ['4', 'Duplicate']);
  const refused = (how: Parameters<typeof closed>[0], ...transitions: object[]) => {
    const { run, calls } = replay([jiraReply({ transitions })]);
    assert.throws(() => jiraIssues(run).close('PROJ', 1, { ...how, comment: 'Closed' }), (e: Error) => e instanceof NoClosingStep && transitions.every((t) => e.message.includes(`"${(t as typeof start).name}" (to "${(t as typeof start).to.name}")`)));
    assert.deepEqual(calls.map((c) => c.method), ['GET']);
  };
  refused({ reason: 'completed' }, start, rejected);
  refused({ reason: 'completed' }, step('6', 'Ablehnen', 'Abgelehnt'));
  refused({ reason: 'completed' }, plain("Won't Do", 'Duplicate'));
  refused({ reason: 'not planned' }, start, done);
  refused({ duplicateOf: 2 }, plain('Done'));
});

test('jira without JIRA_URL: no request goes out, and the error names the variable', () => withEnv({ JIRA_URL: undefined, JIRA_EMAIL: 'bot@example.com', JIRA_API_TOKEN: 'tok' }, () => {
  const p = jiraIssues(replay([]).run);
  assert.throws(() => p.view('PROJ', 1), /JIRA_URL is not set/);
  assert.throws(() => p.comment('PROJ', 1, 'Hello'), /JIRA_URL is not set/);
  assert.match(p.inventory('PROJ', 'open').failures[0]!.error, /JIRA_URL is not set/);
}));

test('jira create: a project without the type Task takes its first standard type, no epic or subtask', () => withEnv({ JIRA_URL: 'https://your-domain.atlassian.net', JIRA_EMAIL: 'bot@example.com', JIRA_API_TOKEN: 'tok' }, () => {
  const project = (...issueTypes: object[]) => jiraReply({ issueTypes });
  const epic = { id: '1', name: 'Epic', subtask: false, hierarchyLevel: 1 }, subtask = { id: '2', name: 'Subtask', subtask: true, hierarchyLevel: -1 };
  const { run, calls } = replay([project(epic, subtask, { id: '7', name: 'Story', subtask: false, hierarchyLevel: 0 }, { id: '8', name: 'Bug', subtask: false, hierarchyLevel: 0 }), 'create']);
  jiraIssues(run).create('PROJ', 'T', [], 'B');
  assert.deepEqual(calls[1]!.body.fields.issuetype, { id: '7' });
  assert.throws(() => jiraIssues(replay([project(epic, subtask)]).run).create('PROJ', 'T', [], 'B'), /no standard issue type/);
}));
