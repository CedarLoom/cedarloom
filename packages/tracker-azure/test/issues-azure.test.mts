import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { hosted } from '@cedarloom/providers/registry';
import { azureIssues } from '../src/issues.mts';

const FIXTURES = fileURLToPath(new URL('./fixtures/azure', import.meta.url));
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

// A work item's revisions, one per description given, each with the title and changed by the account at the same index of titles and by.
const revisionsOf = (descriptions: string[], by: { uniqueName: string }[] = [], titles: string[] = []) => JSON.stringify({ status: 200, headers: {}, body: JSON.stringify({ count: descriptions.length, value: descriptions.map((d, i) => ({ rev: i + 1, fields: { 'System.Title': titles[i] ?? 'T', 'System.Description': d, ...(by[i] === undefined ? {} : { 'System.ChangedBy': by[i] }) } })) }) });

// The work item 294 at a revision.
const itemAt = (rev: number) => { const { status, headers, body } = JSON.parse(load('work-item')); return JSON.stringify({ status, headers, body: JSON.stringify({ ...JSON.parse(body), rev }) }); };

const ok = (body: unknown) => JSON.stringify({ status: 200, headers: {}, body: JSON.stringify(body) });

// The answer that lists a project's work item types with their states, each a name and its category.
const typesOf = (types: Record<string, Record<string, string>>) => ok({ value: Object.entries(types).map(([name, states]) => ({ name, states: Object.entries(states).map(([state, category]) => ({ name: state, category })) })) });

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

test('azure registry and Services reads', () => withEnv(
  { AZURE_DEVOPS_ORG_URL: undefined, AZURE_DEVOPS_EXT_PAT: 'az-pat' },
  () => {
    const statesResp = typesOf({ Issue: { New: 'Proposed', Active: 'InProgress', Resolved: 'Resolved', Closed: 'Completed' } });
    const { run, calls } = replay([
      statesResp, 'wiql', 'batch', 'wiql', 'batch', 'work-item', itemAt(2), revisionsOf(['Update session renewal flow.', 'Update session renewal flow.']),
      'work-item', 'pr-active', 'pr-abandoned', 'not-found',
      'work-item', 'pr-active', 'pr-abandoned', 'not-found',
      'work-item', 'updates', 'not-found', 'work-item', 'comments',
    ]);
    const p = hosted({ repository: 'github', issues: 'azure' }, { issues: run }).issues;
    const repo = 'fabrikam/Fabrikam-Fiber-Git/Fabrikam-Fiber-Git';
    const listed = p.list(repo, { state: 'open', label: 'cl:ready', search: 'in:title "auth" author:@me', limit: 20 });
    assert.match(calls[1]!.url, /^https:\/\/dev\.azure\.com\/fabrikam\/Fabrikam-Fiber-Git\/_apis\/wit\/wiql\?api-version=7\.1&timePrecision=true&/);
    assert.equal(calls[1]!.headers.Authorization, `Basic ${Buffer.from(':az-pat').toString('base64')}`);
    assert.match(calls[1]!.body.query, /\[System\.Tags\] CONTAINS 'cl:ready'/);
    assert.match(calls[1]!.body.query, /\[System\.Title\] CONTAINS 'auth'/);
    assert.match(calls[1]!.body.query, /\[System\.CreatedBy\] = @Me/);
    assert.deepEqual(listed[0], {
      number: 294,
      title: 'User authentication updates',
      state: 'OPEN',
      body: 'Update session renewal flow.',
      url: 'https://dev.azure.com/fabrikam/Fabrikam-Fiber-Git/_workitems/edit/294',
      labels: [{ name: 'cl:ready' }, { name: 'auth' }],
      assignees: ['fabrikamfiber16@hotmail.com'],
      createdAt: '2026-06-01T10:00:00Z',
      updatedAt: '2026-06-06T14:32:00Z',
      closedAt: null,
    });
    assert.deepEqual(p.updatedSince(repo, '2026-06-01T00:00:00Z', 10), [
      { number: 294, url: 'https://dev.azure.com/fabrikam/Fabrikam-Fiber-Git/_workitems/edit/294', createdAt: '2026-06-01T10:00:00Z', pullRequest: false, title: 'User authentication updates', user: { login: 'fabrikamfiber4@hotmail.com' }, labels: ['cl:ready', 'auth'] },
    ]);
    assert.deepEqual(p.view(repo, 294), {
      state: 'OPEN',
      stateReason: null,
      title: 'User authentication updates',
      body: 'Update session renewal flow.',
      labels: [{ name: 'cl:ready' }, { name: 'auth' }],
      milestone: 'Fabrikam-Fiber-Git\\Release 1',
      createdAt: '2026-06-01T10:00:00Z',
      updatedAt: '2026-06-06T14:32:00Z',
    });
    assert.deepEqual(p.read(repo, 294), {
      author: 'fabrikamfiber4@hotmail.com',
      association: 'NONE',
      editors: [],
      body: 'Update session renewal flow.',
      at: '2026-06-01T10:00:00Z',
      url: 'https://dev.azure.com/fabrikam/Fabrikam-Fiber-Git/_workitems/edit/294',
      number: 294,
      title: 'User authentication updates',
      state: 'OPEN',
      labels: [{ name: 'cl:ready' }, { name: 'auth' }],
      repo,
      pullRequest: false,
    });
    assert.deepEqual(p.closing(repo, 294), {
      state: 'OPEN',
      labels: ['cl:ready', 'auth'],
      closedBy: [
        { number: 22, state: 'OPEN', headRefName: 'npaulk/my_work', headRefOid: 'b60280bc6e62e2f880f1b63c1e24987664d3bda3', isCrossRepository: false },
        { number: 21, state: 'CLOSED', headRefName: 'old-work', headRefOid: '111222333', isCrossRepository: true },
      ],
    });
    assert.equal(p.closing(repo, 999), null);
    assert.deepEqual(p.issue(repo, 294), {
      state: 'OPEN',
      title: 'User authentication updates',
      body: 'Update session renewal flow.',
      createdAt: '2026-06-01T10:00:00Z',
      updatedAt: '2026-06-06T14:32:00Z',
      labels: ['cl:ready', 'auth'],
      closedBy: [{ state: 'OPEN', isCrossRepository: false }],
    });
    assert.equal(p.issue(repo, 999), null);
    assert.deepEqual(p.labelled([{ repo, number: 294 }, { repo, number: 999 }]), [
      {
        labels: ['cl:ready', 'auth'],
        added: [
          { label: 'cl:ready', labelUpdatedAt: '2019-01-16T03:03:28.97Z', at: '2019-01-16T03:03:28.97Z', actor: 'fabrikamfiber4@hotmail.com' },
          { label: 'auth', labelUpdatedAt: '2019-01-16T03:03:28.97Z', at: '2019-01-16T03:03:28.97Z', actor: 'fabrikamfiber4@hotmail.com' },
        ],
      },
      null,
    ]);
    assert.equal(p.id(repo, 294), '294');
    assert.equal(p.lastComment(repo, 294), 'Moving to the right area path - Fabrikam-Git');
  },
));

test('azure writes, Server collection URL, tags, updates, Predecessor and Duplicate links', () => withEnv(
  { AZURE_DEVOPS_ORG_URL: 'https://tfs.internal.example/tfs/DefaultCollection', AZURE_DEVOPS_EXT_PAT: 'srv-pat' },
  () => {
    const statesResp = typesOf({ Issue: { 'To Do': 'Proposed', Doing: 'InProgress', Done: 'Completed', Closed: 'Completed' } });
    const { run, calls } = replay([
      ok({ defaultWorkItemType: { name: 'Issue' } }), 'work-item', 'work-item', 'work-item',
      'work-item', statesResp, 'comment-create', 'work-item',
      'work-item', 'work-item',
      'work-item', 'work-item', 'work-item', 'work-item', 'work-item',
      'comments', JSON.stringify({ status: 304, headers: {}, body: '' }), 'comment-create',
      'updates', 'updates',
      'work-item', 'batch-blockers', 'work-item', 'work-item', 'work-item',
    ]);
    const p = azureIssues(run);
    const repo = 'Fabrikam-Fiber-Git/WebRepo';
    assert.equal(p.create(repo, 'New work item', ['cl:ready', 'auth'], 'Details'), 'https://dev.azure.com/fabrikam/Fabrikam-Fiber-Git/_workitems/edit/294');
    assert.equal(calls[1]!.url, 'https://tfs.internal.example/tfs/DefaultCollection/Fabrikam-Fiber-Git/_apis/wit/workitems/$Issue?api-version=7.1');
    assert.equal(calls[1]!.headers['Content-Type'], 'application/json-patch+json');
    p.edit(repo, 294, { title: 'Updated', addLabels: ['triage'], removeLabels: ['auth'], milestone: 'Fabrikam-Fiber-Git\\Release 2' });
    assert.deepEqual(calls[3]!.body.find((op: { path: string }) => op.path === '/fields/System.Tags'), { op: 'replace', path: '/fields/System.Tags', value: 'cl:ready; triage' });
    assert.equal(p.canCloseAsDuplicate(), true);
    p.close(repo, 294, { duplicateOf: 100, comment: 'Duplicate of 100' });
    assert.deepEqual(calls[7]!.body, [
      { op: 'add', path: '/fields/System.State', value: 'Done' },
      { op: 'add', path: '/relations/-', value: { rel: 'System.LinkTypes.Duplicate-Reverse', url: 'https://tfs.internal.example/tfs/DefaultCollection/Fabrikam-Fiber-Git/_apis/wit/workItems/100' } },
    ]);
    p.reopen(repo, 294);
    assert.deepEqual(calls[9]!.body, [{ op: 'add', path: '/fields/System.State', value: 'Doing' }]);
    p.createLabel(repo, { name: 'noop', description: 'auto' });
    p.addLabel(repo, 294, 'new-tag');
    assert.deepEqual(calls[11]!.body, [
      { op: 'test', path: '/rev', value: 5 },
      { op: 'add', path: '/fields/System.Tags', value: 'cl:ready; auth; new-tag' },
    ]);
    p.removeLabel(repo, 294, 'auth');
    assert.deepEqual(calls[13]!.body, [
      { op: 'test', path: '/rev', value: 5 },
      { op: 'replace', path: '/fields/System.Tags', value: 'cl:ready' },
    ]);
    assert.throws(() => p.removeLabel(repo, 294, 'missing'), /HTTP 404/);
    const c1 = p.comments(repo, 294, true);
    const c2 = p.comments(repo, 294, true);
    assert.deepEqual(c2, c1);
    assert.equal(c1[0]!.url, 'https://tfs.internal.example/tfs/DefaultCollection/Fabrikam-Fiber-Git/_workitems/edit/294#50');
    assert.equal(calls[16]!.headers['If-None-Match'], '"az-cmt-1"');
    assert.equal(p.comment(repo, 294, 'Note'), 'https://tfs.internal.example/tfs/DefaultCollection/Fabrikam-Fiber-Git/_workitems/edit/294#51');
    const expectedEvents = [
      { event: 'labeled', label: 'cl:ready', actor: 'fabrikamfiber4@hotmail.com', at: '2019-01-16T03:03:28.97Z' },
      { event: 'labeled', label: 'auth', actor: 'fabrikamfiber4@hotmail.com', at: '2019-01-16T03:03:28.97Z' },
      { event: 'unlabeled', label: 'cl:ready', actor: 'fabrikamfiber4@hotmail.com', at: '2019-01-17T04:00:00Z' },
      { event: 'moved', label: null, actor: 'fabrikamfiber4@hotmail.com', at: '2019-01-17T04:00:00Z', to: 'Closed' },
      { event: 'closed', label: null, actor: 'fabrikamfiber4@hotmail.com', at: '2019-01-17T04:00:00Z' },
    ];
    assert.deepEqual(p.events(repo, 294, false), expectedEvents);
    assert.deepEqual(p.timeline(repo, 294), expectedEvents);
    assert.deepEqual(p.blockers(repo, 294, false), [{ repo, number: 152, state: 'OPEN', stateReason: null }]);
    p.addBlocker(repo, 294, '152');
    assert.deepEqual(calls[22]!.body, [{ op: 'add', path: '/relations/-', value: { rel: 'System.LinkTypes.Dependency-Reverse', url: 'https://tfs.internal.example/tfs/DefaultCollection/Fabrikam-Fiber-Git/_apis/wit/workItems/152' } }]);
    p.removeBlocker(repo, 294, '152');
    assert.deepEqual(calls[24]!.body, [
      { op: 'test', path: '/rev', value: 5 },
      { op: 'remove', path: '/relations/0' },
    ]);
    // Revision conflict (HTTP 412) re-reads the work item and retries with the latest revision.
    const revConflict = JSON.stringify({ status: 412, headers: {}, body: 'Revision mismatch' });
    const retry = replay(['work-item', revConflict, 'work-item', 'work-item']);
    azureIssues(retry.run).addLabel(repo, 294, 'retry-tag');
    assert.equal(retry.calls.length, 4);
    assert.deepEqual(retry.calls[3]!.body, [
      { op: 'test', path: '/rev', value: 5 },
      { op: 'add', path: '/fields/System.Tags', value: 'cl:ready; auth; retry-tag' },
    ]);
  },
));

test('azure labelNames lists the project\'s tags in each shape the docs give', () => withEnv(
  { AZURE_DEVOPS_ORG_URL: undefined, AZURE_DEVOPS_EXT_PAT: 'az-pat' },
  () => {
    const tags = (body: unknown) => JSON.stringify({ status: 200, headers: {}, body: JSON.stringify(body) });
    const { run, calls } = replay([tags({ count: 2, value: [{ id: 'a', name: 'auth' }, { id: 'b', name: 'cl:ready' }] }), tags([{ id: 'c', name: 'ui' }]), tags([{ count: 1, value: [{ id: 'd', name: 'api' }] }])]);
    const p = azureIssues(run);
    assert.deepEqual(p.labelNames('fabrikam/Fabrikam-Fiber-Git/Fabrikam-Fiber-Git'), ['auth', 'cl:ready']);
    assert.deepEqual(p.labelNames('fabrikam/Fabrikam-Fiber-Git/Fabrikam-Fiber-Git'), ['ui']);
    assert.deepEqual(p.labelNames('fabrikam/Fabrikam-Fiber-Git/Fabrikam-Fiber-Git'), ['api']);
    assert.equal(calls[0]!.url, 'https://dev.azure.com/fabrikam/Fabrikam-Fiber-Git/_apis/wit/tags?api-version=7.1');
  },
));

test('azure inventory and solved', () => withEnv(
  { AZURE_DEVOPS_ORG_URL: undefined, AZURE_DEVOPS_EXT_PAT: 'az-pat' },
  () => {
    const repo = 'fabrikam/Fabrikam-Fiber-Git/Fabrikam-Fiber-Git';
    const prDone = JSON.stringify({
      status: 200,
      headers: {},
      body: JSON.stringify({
        pullRequestId: 22,
        title: 'fix: auth renewal',
        status: 'completed',
        closedDate: '2026-06-07T10:00:00Z',
        lastMergeTargetCommit: { commitId: 'base22' },
        lastMergeCommit: { commitId: 'merge22' },
        repository: { name: 'Fabrikam-Fiber-Git', project: { name: 'Fabrikam-Fiber-Git' } },
      }),
    });
    const iters = JSON.stringify({ status: 200, headers: {}, body: JSON.stringify({ value: [{ id: 1 }, { id: 2 }] }) });
    const changes = JSON.stringify({
      status: 200,
      headers: {},
      body: JSON.stringify({
        changeEntries: [
          { item: { path: '/src/auth.ts' }, changeType: 'edit' },
          { item: { path: '/src/old.ts' }, changeType: 'delete' },
        ],
      }),
    });
    const onePrWorkItem = JSON.stringify({
      status: 200,
      headers: {},
      body: JSON.stringify({
        id: 294,
        fields: { 'System.Title': 'Auth updates', 'System.Description': 'Details', 'System.State': 'Closed' },
        relations: [{ rel: 'ArtifactLink', url: 'vstfs:///Git/PullRequestId/proj-1%2Frepo-1%2F22' }],
      }),
    });
    const statesResp = typesOf({ Issue: { 'To Do': 'Proposed', Doing: 'InProgress', Shipped: 'Completed' } });
    const { run } = replay([statesResp, 'wiql', 'batch', 'comments', onePrWorkItem, prDone, iters, changes, 'not-found']);
    const p = azureIssues(run);
    const inv = p.inventory(repo, 'open');
    assert.equal(inv.complete, true);
    assert.deepEqual(inv.failures, []);
    assert.equal(inv.issues.length, 1);
    assert.equal(inv.issues[0]!['number'], 294);
    assert.equal((inv.issues[0]!['comments'] as { totalCount: number }).totalCount, 1);

    // Custom Completed-category state ('Shipped') is classified as CLOSED across reads, WIQL and events.
    const shippedWi = JSON.stringify({
      status: 200,
      headers: {},
      body: JSON.stringify({ id: 300, fields: { 'System.Title': 'Shipped item', 'System.State': 'Shipped', 'System.WorkItemType': 'Issue' } }),
    });
    const shippedUpdates = JSON.stringify({
      status: 200,
      headers: {},
      body: JSON.stringify({ value: [{ id: 1, revisedDate: '2026-06-08T10:00:00Z', revisedBy: { uniqueName: 'dev@example.com' }, fields: { 'System.State': { oldValue: 'Doing', newValue: 'Shipped' } } }] }),
    });
    const custom = replay([shippedWi, statesResp, shippedUpdates]);
    const customP = azureIssues(custom.run);
    assert.equal(customP.view(repo, 300).state, 'CLOSED');
    assert.deepEqual(customP.events(repo, 300, false), [{ event: 'moved', label: null, actor: 'dev@example.com', at: '2026-06-08T10:00:00Z', to: 'Shipped' }, { event: 'closed', label: null, actor: 'dev@example.com', at: '2026-06-08T10:00:00Z' }]);

    const solved = p.solved(repo, [294, 999]);
    assert.equal(solved.repo, repo);
    assert.deepEqual(solved.issues.get(294), {
      title: 'Auth updates',
      body: 'Details',
      labels: [],
      closedBy: [{
        title: 'fix: auth renewal',
        merged: true,
        mergedAt: '2026-06-07T10:00:00Z',
        baseRefOid: 'base22',
        mergeCommit: 'merge22',
        baseRepository: repo,
        changedFiles: 2,
        files: [
          { path: 'src/auth.ts', deleted: false },
          { path: 'src/old.ts', deleted: true },
        ],
      }],
    });
    assert.equal(solved.issues.has(999), false);

    // Cross-repository PR reports its own repository identity (and null when metadata is absent).
    const foreignPr = JSON.stringify({
      status: 200,
      headers: {},
      body: JSON.stringify({
        pullRequestId: 23,
        title: 'foreign fix',
        status: 'completed',
        closedDate: '2026-06-07T10:00:00Z',
        lastMergeTargetCommit: { commitId: 'base23' },
        lastMergeCommit: { commitId: 'merge23' },
        repository: { name: 'OtherRepo', project: { name: 'OtherProject' } },
      }),
    });
    const foreign = azureIssues(replay([onePrWorkItem, foreignPr, iters, changes]).run).solved(repo, [294]);
    assert.equal(foreign.issues.get(294)!.closedBy[0]!.baseRepository, 'fabrikam/OtherProject/OtherRepo');
  },
));

test('azure: after a 429 no request goes out before its time', () => withEnv({ AZURE_DEVOPS_ORG_URL: undefined, AZURE_DEVOPS_EXT_PAT: 'az-pat' }, () => {
  let asked = 0;
  const run = () => { asked += 1; return JSON.stringify({ status: 429, headers: { 'retry-after': '30' }, body: '' }); };
  for (let i = 0; i < 2; i++) assert.throws(() => azureIssues(run).id('acme/web/app', 1), /HTTP 429.*Retry-After: 30s/);
  assert.equal(asked, 1);
}));

test('azure outside edit: a revision that changed the title or description lists its account, an unnamed or unread one lists an unknown one, and a comment its one modifier', () => withEnv(
  { AZURE_DEVOPS_ORG_URL: undefined, AZURE_DEVOPS_EXT_PAT: 'az-pat' },
  () => {
    const repo = 'fabrikam/Fabrikam-Fiber-Git/Fabrikam-Fiber-Git';
    const jane = { uniqueName: 'jane@example.com' }, mallory = { uniqueName: 'mallory@example.com' };
    const states = typesOf({ Issue: { Active: 'InProgress' } });
    const editors = (revisions: string) => azureIssues(replay([itemAt(revisions.startsWith('{') ? JSON.parse(JSON.parse(revisions).body).count : 1), revisions, states]).run).read(repo, 294).editors;
    assert.deepEqual(editors(revisionsOf(['a', 'b', 'b'], [jane, mallory, jane])), [{ author: 'mallory@example.com', association: 'NONE' }]);
    assert.deepEqual(editors(revisionsOf(['a', 'b'], [jane])), [{ author: null, association: 'NONE' }]);
    assert.deepEqual(editors(revisionsOf(['a', 'a', 'a'], [jane, mallory, mallory])), []);
    assert.deepEqual(editors(revisionsOf(['a', 'a', 'a'], [jane, mallory, jane], ['T', 'U', 'U'])), [{ author: 'mallory@example.com', association: 'NONE' }]);
    assert.deepEqual(editors(revisionsOf(['a', 'a'], [jane], ['T', 'U'])), [{ author: null, association: 'NONE' }]);
    assert.throws(() => editors('not-found'), /HTTP 404/);
    const comment = (extra: object) => JSON.stringify({ status: 200, headers: {}, body: JSON.stringify({ comments: [{ id: 1, text: 'C', createdDate: '2026-06-01T10:00:00Z', createdBy: jane, ...extra }] }) });
    const read = (extra: object) => azureIssues(replay([comment(extra)]).run).comments(repo, 294, false)[0]!.editors;
    assert.deepEqual(read({ version: 2, modifiedDate: '2026-06-02T10:00:00Z', modifiedBy: mallory }), [{ author: 'mallory@example.com', association: 'NONE' }]);
    // The last of two editors hides the first.
    assert.deepEqual(read({ version: 3, modifiedDate: '2026-06-02T10:00:00Z', modifiedBy: jane }), [{ author: null, association: 'NONE' }]);
    assert.deepEqual(read({ version: 2, modifiedDate: '2026-06-02T10:00:00Z' }), [{ author: null, association: 'NONE' }]);
    assert.deepEqual(read({ modifiedDate: '2026-06-01T10:00:00Z', modifiedBy: jane }), []);
  },
));

test('azure outside edit: every page of 250 revisions is read for its editors, and a missing, failed or 21st page lists an unknown one', () => withEnv({ AZURE_DEVOPS_ORG_URL: undefined, AZURE_DEVOPS_EXT_PAT: 'az-pat' }, () => {
  // Mallory changed the title in revision 201, the first of page two, and Jane the description in revision 250.
  const read = (rev: number, listed = rev, failsAt = -1) => {
    let pages = 0;
    const run = (args: string[]) => {
      const url = new URL(args[1]!);
      if (url.pathname.endsWith('/workitemtypes')) return typesOf({ Issue: { Active: 'InProgress' } });
      if (!url.pathname.endsWith('/revisions')) return itemAt(rev);
      pages++;
      const skip = Number(url.searchParams.get('$skip'));
      if (skip === failsAt) return JSON.stringify({ status: 500, headers: {}, body: '' });
      const value = Array.from({ length: Math.max(0, Math.min(200, listed - skip)) }, (_, i) => skip + i + 1)
        .map((r) => ({ rev: r, fields: { 'System.Title': r > 200 ? 'U' : 'T', 'System.Description': r >= 250 ? 'b' : 'a', 'System.ChangedBy': { uniqueName: r === 201 ? 'mallory@example.com' : 'jane@example.com' } } }));
      return ok({ value });
    };
    return { editors: azureIssues(run).read('acme/web/app', 294).editors.map((e) => e.author), pages };
  };
  assert.deepEqual(read(250), { editors: ['mallory@example.com', 'jane@example.com'], pages: 2 });
  assert.deepEqual(read(250, 200).editors, [null]);
  assert.deepEqual(read(250, 250, 200).editors, [null]);
  assert.deepEqual(read(4000).editors, ['mallory@example.com', 'jane@example.com']);
  assert.deepEqual(read(4001), { editors: [null], pages: 20 });
}));

test('azure origins: one batch read, a deleted work item left out', () => withEnv({ AZURE_DEVOPS_ORG_URL: undefined, AZURE_DEVOPS_EXT_PAT: 'az-pat' }, () => {
  const value = [{ id: 294, fields: { 'System.Title': 'A', 'System.Description': 'B', 'System.CreatedBy': { uniqueName: 'jane@example.com' }, 'System.Tags': 'cl:p1; x' } }, null];
  const { run, calls } = replay([JSON.stringify({ status: 200, headers: {}, body: JSON.stringify({ value }) })]);
  assert.deepEqual([...azureIssues(run).origins('fabrikam/Fabrikam-Fiber-Git/Fabrikam-Fiber-Git', [294, 999])], [
    [294, { title: 'A', author: 'jane@example.com', association: null, bot: false, labels: ['cl:p1', 'x'], body: 'B' }],
  ]);
  assert.deepEqual([calls[0]!.body.ids, calls[0]!.body.errorPolicy], [[294, 999], 'Omit']);
}));

test('azure labelled: a label added beyond the first page of updates is found', () => withEnv({ AZURE_DEVOPS_ORG_URL: undefined, AZURE_DEVOPS_EXT_PAT: 'az-pat' }, () => {
  const update = (tags?: string) => ({ revisedDate: '2026-06-01T10:00:00Z', fields: tags === undefined ? {} : { 'System.Tags': { newValue: tags } } });
  const run = (args: string[]) => {
    const url = new URL(args[1]!);
    if (url.pathname.endsWith('/updates')) return ok({ value: url.searchParams.get('$skip') === '200' ? [update('cl:ready')] : Array.from({ length: 200 }, () => update()) });
    if (url.pathname.endsWith('/workitemtypes')) return ok({ value: [] });
    return ok({ id: 1, fields: { 'System.Tags': 'cl:ready' } });
  };
  const p = hosted({ repository: 'github', issues: 'azure' }, { issues: run }).issues;
  assert.deepEqual(p.labelled([{ repo: 'acme/web/app', number: 1 }])[0]!.added.map((a) => a.label), ['cl:ready']);
}));

test('azure labels: a removed label is gone and the others stay, on a host whose add only adds', () => withEnv({ AZURE_DEVOPS_ORG_URL: undefined, AZURE_DEVOPS_EXT_PAT: 'az-pat' }, () => {
  let tags = ['cl:ready', 'auth', 'ui'];
  const run = (args: string[], input?: string) => {
    for (const op of (sentBy(args, input).body ?? []) as { op: string; path: string; value: string }[]) {
      if (op.path !== '/fields/System.Tags') continue;
      const sent = op.value.split('; ').filter(Boolean);
      assert.ok(op.op === 'add' || tags.length, 'replace of a field without a value');
      tags = op.op === 'add' ? [...new Set([...tags, ...sent])] : sent;
    }
    return ok({ id: 1, rev: 1, fields: tags.length ? { 'System.Tags': tags.join('; ') } : {} });
  };
  const p = azureIssues(run);
  p.removeLabel('acme/web', 1, 'cl:ready');
  assert.deepEqual(tags, ['auth', 'ui']);
  p.edit('acme/web', 1, { addLabels: ['api'], removeLabels: ['auth'] });
  assert.deepEqual(tags, ['ui', 'api']);
  p.edit('acme/web', 1, { removeLabels: ['ui', 'api'] });
  assert.deepEqual(tags, []);
  p.edit('acme/web', 1, { addLabels: ['cl:ready'] });
  assert.deepEqual(tags, ['cl:ready']);
}));

test('azure process templates: create takes the requirement type, list and events the closed states of every type', () => withEnv({ AZURE_DEVOPS_ORG_URL: undefined, AZURE_DEVOPS_EXT_PAT: 'az-pat' }, () => {
  const agile = { New: 'Proposed', Active: 'InProgress', Resolved: 'Resolved', Closed: 'Completed', Removed: 'Removed' };
  const scrum = { New: 'Proposed', Approved: 'Proposed', Committed: 'InProgress', Done: 'Completed', Removed: 'Removed' };
  const basic = { 'To Do': 'Proposed', Doing: 'InProgress', Done: 'Completed' };
  const templates = [
    { type: 'Issue', path: '$Issue', types: { Epic: basic, Issue: basic, Task: basic }, open: 'Doing', closed: ['Done'] },
    { type: 'User Story', path: '$User%20Story', types: { Issue: { Active: 'InProgress', Closed: 'Completed' }, 'User Story': agile }, open: 'Active', closed: ['Closed', 'Resolved', 'Removed'] },
    { type: 'Product Backlog Item', path: '$Product%20Backlog%20Item', types: { Impediment: { Open: 'InProgress', Closed: 'Completed' }, 'Product Backlog Item': scrum }, open: 'Committed', closed: ['Closed', 'Done', 'Removed'] },
  ];
  // The type list with its states, and one without them, whose states are read type by type.
  for (const listed of [true, false]) for (const { type, path, types, open, closed } of templates) {
    const states = [open, ...closed];
    const asked: ReturnType<typeof sentBy>[] = [];
    const run = (args: string[], input?: string) => {
      asked.push(sentBy(args, input));
      const at = decodeURIComponent(new URL(args[1]!).pathname).replace('/acme/web/_apis/wit/', '');
      if (at === 'workitemtypes') return listed ? typesOf(types) : ok({ value: Object.keys(types).map((name) => ({ name })) });
      const one = /^workitemtypes\/(.+)\/states$/.exec(at)?.[1];
      if (one !== undefined) return ok({ value: Object.entries((types as Record<string, Record<string, string>>)[one]!).map(([name, category]) => ({ name, category })) });
      if (at === 'workitemtypecategories/Microsoft.RequirementCategory') return ok({ defaultWorkItemType: { name: type } });
      if (at === 'wiql') return ok({ workItems: states.map((_, i) => ({ id: i + 1 })) });
      if (at === 'workitemsbatch') return ok({ value: states.map((state, i) => ({ id: i + 1, fields: { 'System.State': state } })) });
      const n = /^workitems\/(\d+)\/updates$/.exec(at)?.[1];
      if (n !== undefined) return ok({ value: [{ id: 1, revisedDate: '2026-06-08T10:00:00Z', fields: { 'System.State': { oldValue: open, newValue: states[Number(n) - 1] } } }] });
      assert.equal(at, `workitems/$${type}`);
      return ok({ id: 9, fields: {} });
    };
    const p = azureIssues(run);
    assert.equal(p.create('acme/web', 'T', [], 'B'), 'https://dev.azure.com/acme/web/_workitems/edit/9');
    assert.equal(asked.at(-1)!.url, `https://dev.azure.com/acme/web/_apis/wit/workitems/${path}?api-version=7.2-preview.3`);
    assert.deepEqual(p.list('acme/web', { state: 'open', limit: 20 }).map((i) => i.state), ['OPEN', ...closed.map(() => 'CLOSED')], type);
    const names = /\[System\.State\] NOT IN \((.*?)\)/.exec(asked.find((c) => c.url.includes('/wiql'))!.body.query)![1]!;
    assert.deepEqual(names.split(', ').sort(), closed.map((name) => `'${name}'`).sort());
    closed.forEach((state, i) => assert.deepEqual(p.events('acme/web', i + 2, false).map((e) => e.event), ['moved', 'closed'], `${type}: ${state}`));
    assert.equal(asked.filter((c) => c.url.includes('/workitemtypes?')).length, 1);
  }
}));

test('azure: a state one type closes and another keeps open is read by the type of the item', () => withEnv({ AZURE_DEVOPS_ORG_URL: undefined, AZURE_DEVOPS_EXT_PAT: 'az-pat' }, () => {
  // CMMI has Resolved in progress for a Requirement and resolved for a Bug.
  const types = typesOf({ Requirement: { Active: 'InProgress', Resolved: 'InProgress', Closed: 'Completed' }, Bug: { Active: 'InProgress', Resolved: 'Resolved', Closed: 'Completed' } });
  const items = [['Requirement', 'Resolved'], ['Bug', 'Resolved'], ['Requirement', 'Closed']].map(([type, state], i) => ({ id: i + 1, fields: { 'System.WorkItemType': type, 'System.State': state, 'System.TeamProject': 'web', ...(i === 1 ? { 'System.Reason': 'Obsolete' } : {}) } as Record<string, unknown> }));
  const queries: string[] = [];
  const p = azureIssues((args, input) => {
    const { url, body } = sentBy(args, input);
    const at = new URL(url).pathname.replace('/acme/web/_apis/wit/', '');
    if (at === 'workitemtypes') return types;
    if (at === 'wiql') { queries.push(body.query); return ok({ workItems: items.map(({ id }) => ({ id })) }); }
    // As the host does, a batch answers with the fields asked for only, or with all of them and the relations.
    if (at === 'workitemsbatch') return ok({ value: items.map(({ id, fields }) => ({ id, ...(body.fields ? { fields: Object.fromEntries((body.fields as string[]).map((f) => [f, fields[f]])) } : { fields: { ...fields, 'System.CommentCount': 0 }, relations: id === 3 ? [{ rel: 'System.LinkTypes.Duplicate-Reverse', url: 'https://dev.azure.com/acme/_apis/wit/workItems/1' }] : [] }) })) });
    const [, n, updates] = /^workitems\/(\d+)(\/updates)?$/.exec(at)!;
    const { id, fields } = items[Number(n) - 1]!;
    if (!updates) return ok({ id, fields, relations: items.map((i) => ({ rel: 'System.LinkTypes.Dependency-Reverse', url: `https://dev.azure.com/acme/_apis/wit/workItems/${i.id}` })) });
    return ok({ value: [
      { id: 1, revisedDate: '2026-06-08T10:00:00Z', fields: { 'System.WorkItemType': { newValue: fields['System.WorkItemType'] }, 'System.State': { newValue: 'Active' } } },
      { id: 2, revisedDate: '2026-06-09T10:00:00Z', fields: { 'System.State': { oldValue: 'Active', newValue: fields['System.State'] } } },
    ] });
  });
  const states = ['OPEN', 'CLOSED', 'CLOSED'];
  assert.deepEqual(p.list('acme/web', { state: 'open', limit: 20 }).map((i) => i.state), states);
  assert.deepEqual(p.list('acme/web', { state: 'closed', limit: 20 }).map((i) => i.state), states);
  assert.deepEqual(p.inventory('acme/web', 'open').issues.map((i) => i['state']), states);
  assert.deepEqual([1, 2, 3].map((n) => p.view('acme/web', n).state), states);
  assert.deepEqual([1, 2, 3].map((n) => p.issue('acme/web', n)!.state), states);
  assert.deepEqual(p.blockers('acme/web', 1, false).map((b) => b.state), states);
  assert.deepEqual(p.blockers('acme/web', 1, false).map((b) => b.stateReason), [null, 'NOT_PLANNED', 'DUPLICATE']);
  assert.deepEqual([1, 2, 3].map((n) => p.events('acme/web', n, false).map((e) => e.event)), [['moved'], ['moved', 'closed'], ['moved', 'closed']]);
  assert.deepEqual(p.triggerEvents('acme/web', 'issue.matched', { query: ['[System.Id] > 0'] }, '2026-06-01T00:00:00Z').map((e) => e.key), ['issue:1']);
  const open = "[System.State] NOT IN ('Closed') AND ([System.State] NOT IN ('Resolved') OR [System.WorkItemType] NOT IN ('Bug'))";
  const closed = "([System.State] IN ('Closed') OR ([System.State] IN ('Resolved') AND [System.WorkItemType] IN ('Bug')))";
  assert.deepEqual(queries.map((q) => /\[System\.TeamProject\] = 'web' AND (.*?)(?: AND \(\[System\.Id\] > 0\))? ORDER BY/.exec(q)?.[1]), [open, closed, open, open]);
}));

test('azure texts: Markdown is sent in the format the host stores and comes back unchanged', () => {
  const text = '## Goal\n\n- [ ] a < b && c > d, &lt;kept&gt;\n  - nested  twice\n\n```ts\nif (x) {\n\treturn `<p>`;\n}\n```\n\n> quote\n\n<!-- cedarloom: agent -->';
  // A host that keeps the description, its format and one comment, as the operations of a write set them.
  const host = (org: string | undefined) => {
    const sent: ReturnType<typeof sentBy>[] = [];
    const item = { id: 1, rev: 1, fields: {} as Record<string, string>, multilineFieldsFormat: {} as Record<string, string> };
    let comment: object | undefined;
    const run = (args: string[], input?: string) => {
      const call = sentBy(args, input), url = new URL(call.url), path = url.pathname;
      if (call.method !== 'GET') sent.push(call);
      if (path.endsWith('/comments')) {
        if (call.method === 'POST') comment = { id: 5, text: call.body.text, format: url.searchParams.get('format'), createdDate: '2026-06-01T10:00:00Z' };
        return ok(call.method === 'POST' ? comment : { comments: [comment] });
      }
      if (path.endsWith('/workitemtypes')) return ok({ value: [] });
      if (path.includes('/workitemtypecategories/')) return ok({ defaultWorkItemType: { name: 'Issue' } });
      for (const op of (call.body ?? []) as { path: string; value: string }[]) {
        const [, part, field = ''] = op.path.split('/');
        (part === 'fields' ? item.fields : item.multilineFieldsFormat)[field] = op.value;
      }
      return ok(item);
    };
    return withEnv({ AZURE_DEVOPS_ORG_URL: org, AZURE_DEVOPS_EXT_PAT: 'az-pat' }, () => {
      const p = azureIssues(run);
      p.create('acme/web', 'T', [], text);
      const created = p.view('acme/web', 1).body;
      p.edit('acme/web', 1, { body: 'Short' });
      const edited = p.view('acme/web', 1).body;
      p.comment('acme/web', 1, text);
      return { sent, read: [created, edited, p.comments('acme/web', 1, false)[0]!.body, p.lastComment('acme/web', 1)] };
    });
  };
  const services = host(undefined), server = host('https://tfs.example.com/DefaultCollection');
  assert.deepEqual(services.read, [text, 'Short', text, text]);
  assert.deepEqual(server.read, [text, 'Short', text, text]);
  assert.deepEqual(services.sent[0]!.body.slice(1), [
    { op: 'add', path: '/fields/System.Description', value: '## Goal\n\n- [ ] a &lt; b && c &gt; d, &amp;lt;kept&amp;gt;\n  - nested  twice\n\n```ts\nif (x) {\n\treturn `&lt;p&gt;`;\n}\n```\n\n&gt; quote\n\n&lt;!-- cedarloom: agent --&gt;' },
    { op: 'add', path: '/multilineFieldsFormat/System.Description', value: 'markdown' },
  ]);
  assert.equal(services.sent[2]!.url, 'https://dev.azure.com/acme/web/_apis/wit/workitems/1/comments?format=markdown&api-version=7.1-preview.4');
  assert.equal(services.sent[2]!.body.text, text);
  assert.deepEqual(server.sent[1]!.body, [{ op: 'add', path: '/fields/System.Description', value: 'Short' }]);
  assert.match(server.sent[2]!.body.text, /^## Goal<br><br>- \[ \] a &lt; b &amp;&amp; c &gt; d, &amp;lt;kept&amp;gt;<br>&nbsp; - nested&nbsp; twice<br>/);
});

test('azure texts: what the site stores as HTML reads as Markdown', () => withEnv({ AZURE_DEVOPS_ORG_URL: undefined, AZURE_DEVOPS_EXT_PAT: 'az-pat' }, () => {
  const read = (text: string) => azureIssues(replay([ok({ comments: [{ id: 1, format: 'html', text, createdDate: '2026-06-01T10:00:00Z' }] })]).run).comments('acme/web', 1, false)[0]!.body;
  for (const [html, markdown] of [
    ['<div>First&nbsp;line</div><div><br></div><div>a &lt; b &amp;&amp; c<br>next</div>', 'First line\n\na < b && c\nnext'],
    ['<h2>Goal</h2>\n<p>Make it <b>work </b>and <i>fast</i>, see <a href="https://example.com/a?b=1&amp;c=2">the docs</a>.</p>\n<p>Second</p>', '## Goal\n\nMake it **work** and *fast*, see [the docs](https://example.com/a?b=1&c=2).\n\nSecond'],
    ['<div><a href="#" data-vss-mention="version:2.0,1f">@Jane</a> take <a href="https://dev.azure.com/acme/web/_workitems/edit/7" data-vss-mention="version:1.0">#7</a></div>', '@Jane take #7'],
    ['<b>Done when:</b><ul><li>one<ul><li>deep</li></ul></li><li><input type="checkbox" checked>two</li></ul><ol><li>x</li><li>y</li></ol>', '**Done when:**\n\n- one\n  - deep\n- [x] two\n\n1. x\n2. y'],
    ['<p>Run <code>a &lt;b&gt;</code>:</p><pre><code>if (x) {\n    y();\n\n\n}</code></pre><img src="https://example.com/p.png" alt="Shot">', 'Run `a <b>`:\n\n```\nif (x) {\n    y();\n\n\n}\n```\n\n![Shot](https://example.com/p.png)'],
    ['<table><tbody><tr><th>A</th><th>B</th></tr><tr><td>1</td><td><div>x|y</div><div>z</div></td></tr></tbody></table>', '| A | B |\n| --- | --- |\n| 1 | x\\|y z |'],
    // Plain text an earlier write sent without a format keeps its lines.
    ['One\n\n- [ ] two\n\n<!-- cedarloom: agent -->', 'One\n\n- [ ] two\n\n<!-- cedarloom: agent -->'],
    ['<div>said</div><!-- cedarloom: agent -->', 'said\n<!-- cedarloom: agent -->'],
  ] as const) assert.equal(read(html), markdown);
  // Deep nesting neither fails the read nor loses the text.
  assert.equal(read(`${'<div>'.repeat(50_000)}deep${'</div>'.repeat(50_000)}`), 'deep');
}));
