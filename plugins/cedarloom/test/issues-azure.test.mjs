import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { hosted, status } from '../core/registry.mts';
import { azureIssues } from '../providers/issues/azure.mts';

const FIXTURES = fileURLToPath(new URL('./fixtures/azure', import.meta.url));
const load = (name) => {
  const f = JSON.parse(readFileSync(join(FIXTURES, `${name}.json`), 'utf8'));
  return JSON.stringify({ status: f.status, headers: f.headers ?? {}, body: typeof f.body === 'string' ? f.body : JSON.stringify(f.body) });
};

const withEnv = (vars, fn) => {
  const prev = {};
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

const replay = (steps) => {
  const calls = [];
  let i = 0;
  const run = (args, input) => {
    const parsed = input ? JSON.parse(input) : {};
    calls.push({ method: args[0], url: args[1], headers: parsed.headers ?? {}, body: parsed.body ? JSON.parse(parsed.body) : undefined });
    const next = steps[i++];
    assert.ok(next, `unexpected call #${i}: ${args.join(' ')}`);
    return typeof next === 'string' && !next.startsWith('{') ? load(next) : next;
  };
  return { run, calls };
};

test('azure registry and Services reads', () => withEnv(
  { AZURE_DEVOPS_ORG_URL: undefined, AZURE_DEVOPS_EXT_PAT: 'az-pat' },
  () => {
    assert.equal(status('issues', 'azure').experimental, true);
    assert.equal(status('issues', 'azure').guarded, true);
    const { run, calls } = replay([
      'wiql', 'batch', 'wiql', 'batch', 'work-item', 'work-item',
      'work-item', 'pr-active', 'pr-abandoned', 'not-found',
      'work-item', 'pr-active', 'pr-abandoned', 'not-found',
      'work-item', 'updates', 'not-found', 'work-item', 'comments',
    ]);
    const p = hosted({ repository: 'github', issues: 'azure' }, { issues: run }).issues;
    const repo = 'fabrikam/Fabrikam-Fiber-Git/Fabrikam-Fiber-Git';
    const listed = p.list(repo, { state: 'open', label: 'cl:ready', search: 'auth', limit: 20 });
    assert.match(calls[0].url, /^https:\/\/dev\.azure\.com\/fabrikam\/Fabrikam-Fiber-Git\/_apis\/wit\/wiql\?api-version=7\.1&timePrecision=true&/);
    assert.equal(calls[0].headers.Authorization, `Basic ${Buffer.from(':az-pat').toString('base64')}`);
    assert.match(calls[0].body.query, /\[System\.Tags\] CONTAINS 'cl:ready'/);
    assert.deepEqual(listed[0], {
      number: 294,
      title: 'User authentication updates',
      state: 'OPEN',
      body: 'Update session renewal flow.',
      url: 'https://dev.azure.com/fabrikam/Fabrikam-Fiber-Git/_workitems/edit/294',
      labels: [{ name: 'cl:ready' }, { name: 'auth' }],
      createdAt: '2026-06-01T10:00:00Z',
      updatedAt: '2026-06-06T14:32:00Z',
      closedAt: null,
    });
    assert.deepEqual(p.updatedSince(repo, '2026-06-01T00:00:00Z', 10), [
      { title: 'User authentication updates', user: { login: 'fabrikamfiber4@hotmail.com' }, labels: ['cl:ready', 'auth'] },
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
      association: 'MEMBER',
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
    const { run, calls } = replay([
      'work-item', 'work-item', 'work-item',
      'comment-create', 'work-item', 'work-item',
      'work-item', 'work-item', 'work-item', 'work-item', 'work-item',
      'comments', JSON.stringify({ status: 304, headers: {}, body: '' }), 'comment-create', 'pr-thread-create',
      'updates', 'updates',
      'work-item', 'batch-blockers', 'work-item', 'work-item', 'work-item',
    ]);
    const p = azureIssues(run);
    const repo = 'Fabrikam-Fiber-Git/WebRepo';
    assert.equal(p.create(repo, 'New work item', ['cl:ready', 'auth'], 'Details'), 'https://dev.azure.com/fabrikam/Fabrikam-Fiber-Git/_workitems/edit/294');
    assert.equal(calls[0].url, 'https://tfs.internal.example/tfs/DefaultCollection/Fabrikam-Fiber-Git/_apis/wit/workitems/$Issue?api-version=7.1');
    assert.equal(calls[0].headers['Content-Type'], 'application/json-patch+json');
    p.edit(repo, 294, { title: 'Updated', addLabels: ['triage'], removeLabels: ['auth'], milestone: 'Fabrikam-Fiber-Git\\Release 2' });
    assert.deepEqual(calls[2].body.find((op) => op.path === '/fields/System.Tags'), { op: 'add', path: '/fields/System.Tags', value: 'cl:ready; triage' });
    assert.equal(p.canCloseAsDuplicate(), true);
    p.close(repo, 294, { duplicateOf: 100, comment: 'Duplicate of 100' });
    assert.deepEqual(calls[4].body, [
      { op: 'add', path: '/fields/System.State', value: 'Closed' },
      { op: 'add', path: '/relations/-', value: { rel: 'System.LinkTypes.Duplicate-Reverse', url: 'https://tfs.internal.example/tfs/DefaultCollection/Fabrikam-Fiber-Git/_apis/wit/workItems/100' } },
    ]);
    p.reopen(repo, 294);
    assert.deepEqual(calls[5].body, [{ op: 'add', path: '/fields/System.State', value: 'Active' }]);
    p.createLabel(repo, { name: 'noop', description: 'auto' });
    p.addLabel(repo, 294, 'new-tag');
    assert.deepEqual(calls[7].body, [{ op: 'add', path: '/fields/System.Tags', value: 'cl:ready; auth; new-tag' }]);
    p.removeLabel(repo, 294, 'auth');
    assert.deepEqual(calls[9].body, [{ op: 'add', path: '/fields/System.Tags', value: 'cl:ready' }]);
    assert.throws(() => p.removeLabel(repo, 294, 'missing'), /HTTP 404/);
    const c1 = p.comments(repo, 294, true);
    const c2 = p.comments(repo, 294, true);
    assert.deepEqual(c2, c1);
    assert.equal(calls[12].headers['If-None-Match'], '"az-cmt-1"');
    assert.equal(p.comment(repo, 294, 'Note'), 'https://dev.azure.com/fabrikam/Fabrikam-Fiber-Git/_apis/wit/workItems/294/comments/51');
    assert.equal(
      p.commentPullRequest(repo, 22, 'PR note'),
      'https://tfs.internal.example/tfs/DefaultCollection/Fabrikam-Fiber-Git/_git/WebRepo/pullrequest/22?_a=overview&discussionId=77',
    );
    const expectedEvents = [
      { event: 'labeled', label: 'cl:ready', actor: 'fabrikamfiber4@hotmail.com', at: '2019-01-16T03:03:28.97Z' },
      { event: 'labeled', label: 'auth', actor: 'fabrikamfiber4@hotmail.com', at: '2019-01-16T03:03:28.97Z' },
      { event: 'unlabeled', label: 'cl:ready', actor: 'fabrikamfiber4@hotmail.com', at: '2019-01-17T04:00:00Z' },
      { event: 'closed', label: null, actor: 'fabrikamfiber4@hotmail.com', at: '2019-01-17T04:00:00Z' },
    ];
    assert.deepEqual(p.events(repo, 294, false), expectedEvents);
    assert.deepEqual(p.timeline(repo, 294), expectedEvents);
    assert.deepEqual(p.blockers(repo, 294, false), [{ repo, number: 152, state: 'OPEN' }]);
    p.addBlocker(repo, 294, '152');
    assert.deepEqual(calls[19].body, [{ op: 'add', path: '/relations/-', value: { rel: 'System.LinkTypes.Dependency-Reverse', url: 'https://tfs.internal.example/tfs/DefaultCollection/Fabrikam-Fiber-Git/_apis/wit/workItems/152' } }]);
    p.removeBlocker(repo, 294, '152');
    assert.deepEqual(calls[21].body, [{ op: 'remove', path: '/relations/0' }]);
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
    const { run } = replay(['wiql', 'batch', 'comments', onePrWorkItem, prDone, iters, changes, 'not-found']);
    const p = azureIssues(run);
    const inv = p.inventory(repo, 'open');
    assert.equal(inv.complete, true);
    assert.deepEqual(inv.failures, []);
    assert.equal(inv.issues.length, 1);
    assert.equal(inv.issues[0].number, 294);
    assert.equal(inv.issues[0].comments.totalCount, 1);

    const solved = p.solved(repo, [294, 999]);
    assert.equal(solved.repo, repo);
    assert.deepEqual(solved.issues.get(294), {
      title: 'Auth updates',
      body: 'Details',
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
  },
));
