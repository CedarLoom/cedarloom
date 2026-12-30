import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { RepositoryProvider } from '@cedarloom/contracts/tracker';
import { hosted } from '@cedarloom/providers/registry';
import { azureLinks, azureRepository } from '../src/repository.mts';
import { ownChecks } from '@cedarloom/config/merge';
// A branch without rules, as branchRules reads it.
const NO_RULES = { signedCommits: false, linearHistory: false, mergeMethods: null, requiredChecks: [], upToDate: false, approvals: 0, codeOwners: false, lastPushApproval: false, staleApprovals: false, resolvedThreads: false, requiredReviewers: [], commitPattern: [], branchPattern: [], pathLimits: { paths: [], extensions: [], maxPathLength: null, maxFileSize: null }, queue: null, noDeletion: false, noForcePush: false, bypassed: [], bypassable: [], other: [], unread: [], bound: [] };

const FIXTURES = fileURLToPath(new URL('./fixtures/azure/', import.meta.url));
const THREADS_SCRIPT = fileURLToPath(new URL('../../../plugins/cedarloom/skills/workflow/scripts/threads.mts', import.meta.url));
const HEAD_SHA = '1111111111111111111111111111111111111111';
const BASE_SHA = '2222222222222222222222222222222222222222';
const MERGE_SHA = '3333333333333333333333333333333333333333';
const TREE_SHA = '4444444444444444444444444444444444444444';
const LINK_SHA = '5555555555555555555555555555555555555555';
const NIL_GUID = '00000000-0000-0000-0000-000000000000';

const fixture = (name: string) => JSON.parse(readFileSync(join(FIXTURES, name), 'utf8'));
type Answer = { status?: number; headers?: Record<string, string>; body?: unknown };
const respond = (f: Answer, overrides: Answer = {}) => JSON.stringify({
  status: overrides.status ?? f.status,
  headers: overrides.headers ?? f.headers,
  body: typeof (overrides.body ?? f.body) === 'string' ? (overrides.body ?? f.body) : JSON.stringify(overrides.body ?? f.body),
});

function withEnv<T>(vars: Record<string, string | undefined>, fn: () => T): T {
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
}

const sentBy = (args: string[], input?: string) => {
  const payload = input ? JSON.parse(input) : {};
  return { method: args[0]!, url: args[1]!, headers: payload.headers ?? {}, body: payload.body ? JSON.parse(payload.body) : undefined, bytes: Buffer.from(payload.base64 ?? '', 'base64').toString('latin1') };
};
type Sent = ReturnType<typeof sentBy>;
function makeFakeRun(handler: (req: Sent, calls: Sent[]) => string) {
  const calls: Sent[] = [];
  const run = (args: string[], input?: string) => {
    const rec = sentBy(args, input);
    calls.push(rec);
    return handler(rec, calls);
  };
  return { run, calls };
}

test('azure repository: links cover Services, Services with org URL, multi-segment Server, SSH, user@, round-trip, and parseWebUrl contract', () => {
  // 1. Azure DevOps Services (AZURE_DEVOPS_ORG_URL unset)
  withEnv({ AZURE_DEVOPS_ORG_URL: undefined }, () => {
    assert.equal(azureLinks.cloneUrl('acme/web/app'), 'https://dev.azure.com/acme/web/_git/app');
    assert.equal(azureLinks.parseRepository(azureLinks.cloneUrl('acme/web/app')), 'acme/web/app');
    assert.equal(azureLinks.parseRepository('https://acme@dev.azure.com/acme/web/_git/app'), 'acme/web/app');
    assert.equal(azureLinks.parseRepository('https://acme.visualstudio.com/web/_git/app'), 'acme/web/app');
    assert.equal(azureLinks.parseRepository('https://acme.visualstudio.com/DefaultCollection/web/_git/app'), 'acme/web/app');
    assert.equal(azureLinks.parseRepository('git@ssh.dev.azure.com:v3/acme/web/app'), 'acme/web/app');
    assert.equal(azureLinks.parseRepository('ssh://git@ssh.dev.azure.com/v3/acme/web/app'), 'acme/web/app');
    assert.equal(azureLinks.parseRepository('https://dev.azure.com/acme/_git/web'), 'acme/web/web');
    assert.equal(azureLinks.parseRepository('https://github.com/acme/app.git'), undefined);
    assert.equal(azureLinks.parseRepository('https://dev.azure.com/acme/../_git/app'), undefined);
    assert.equal(azureLinks.closingLine('acme/web/app', 42), 'Fixes #42');
    // A name with a space or a letter of any script, in each form of a clone address.
    for (const url of ['https://dev.azure.com/acme/My%20Project/_git/Café%20App', 'https://acme@dev.azure.com/acme/My Project/_git/Café App', 'git@ssh.dev.azure.com:v3/acme/My%20Project/Caf%C3%A9%20App', 'ssh://git@ssh.dev.azure.com/v3/acme/My%20Project/Caf%C3%A9%20App'])
      assert.equal(azureLinks.parseRepository(url), 'acme/My Project/Café App', url);
    assert.equal(azureLinks.cloneUrl('acme/My Project/Café App'), 'https://dev.azure.com/acme/My%20Project/_git/Caf%C3%A9%20App');
    assert.deepEqual(azureLinks.parseWebUrl('https://dev.azure.com/acme/My%20Project/_git/My%20App/pullrequest/22'), { repo: 'acme/My Project/My App', kind: 'pullRequest', number: 22 });
    // What Azure refuses in a name, and what would read as another path or an option.
    for (const name of ['a%2Fb', 'a%5Cb', 'a%23b', 'a%24b', 'a%3Bb', 'a%22b', 'a%C2%A0b', 'a%E2%80%AEb', '%20a', 'a%20', '%20', '%2E%2E'])
      assert.equal(azureLinks.parseRepository(`https://dev.azure.com/acme/web/_git/${name}`), undefined, name);
    withEnv({ AZURE_DEVOPS_ORG_URL: 'https://dev.azure.com/acme' }, () => assert.equal(azureLinks.parseRepository('https://dev.azure.com/acme/-web/_git/app'), undefined));

    assert.equal(azureLinks.webUrl('acme/web/app', { kind: 'pullRequest', number: 22 }), 'https://dev.azure.com/acme/web/_git/app/pullrequest/22');
    assert.equal(azureLinks.webUrl('acme/web/app', { kind: 'issue', number: 42 }), 'https://dev.azure.com/acme/web/_workitems/edit/42');
    assert.equal(azureLinks.webUrl('acme/web/app', { kind: 'run', number: 501 }), 'https://dev.azure.com/acme/web/_build/results?buildId=501');
    assert.equal(azureLinks.webUrl('acme/web/app', { kind: 'commit', sha: HEAD_SHA }), `https://dev.azure.com/acme/web/_git/app/commit/${HEAD_SHA}`);
    assert.equal(azureLinks.webUrl('acme/web/app', { kind: 'checks', sha: HEAD_SHA }), `https://dev.azure.com/acme/web/_git/app/commit/${HEAD_SHA}`);
    assert.equal(azureLinks.webUrl('acme/web/app', { kind: 'alert', alert: 'code-scanning', number: 7 }), 'https://dev.azure.com/acme/web/_git/app/alerts/7');

    assert.deepEqual(azureLinks.parseWebUrl('https://dev.azure.com/acme/web/_git/app/pullrequest/22?_a=overview'), { repo: 'acme/web/app', kind: 'pullRequest', number: 22 });
    assert.deepEqual(azureLinks.parseWebUrl('https://dev.azure.com/acme/web/_workitems/edit/42'), { repo: 'acme/web', kind: 'issue', number: 42 });
    assert.deepEqual(azureLinks.parseWebUrl('https://dev.azure.com/acme/web/_build/results?buildId=501&view=logs'), { repo: 'acme/web', kind: 'run', number: 501 });
    // Contract: commit, checks, alert and unrelated URLs return undefined.
    assert.equal(azureLinks.parseWebUrl(`https://dev.azure.com/acme/web/_git/app/commit/${HEAD_SHA}`), undefined);
    assert.equal(azureLinks.parseWebUrl('https://dev.azure.com/acme/web/_git/app/alerts/7'), undefined);
  });

  // 2. Azure DevOps Services with org URL in AZURE_DEVOPS_ORG_URL
  withEnv({ AZURE_DEVOPS_ORG_URL: 'https://dev.azure.com/acme' }, () => {
    assert.equal(azureLinks.cloneUrl('web/app'), 'https://dev.azure.com/acme/web/_git/app');
    assert.equal(azureLinks.parseRepository(azureLinks.cloneUrl('web/app')), 'web/app');
    assert.equal(azureLinks.parseRepository('git@ssh.dev.azure.com:v3/ACME/web/app'), 'web/app');
    assert.equal(azureLinks.parseRepository('ssh://git@ssh.dev.azure.com/v3/acme/web/app'), 'web/app');
    assert.equal(azureLinks.parseRepository('git@ssh.dev.azure.com:v3/other/web/app'), undefined);
    assert.deepEqual(azureLinks.parseWebUrl('https://dev.azure.com/acme/web/_workitems/edit/42'), { repo: 'web', kind: 'issue', number: 42 });
    assert.deepEqual(azureLinks.parseWebUrl('https://dev.azure.com/acme/web/_build/results?buildId=501'), { repo: 'web', kind: 'run', number: 501 });
  });

  // 3. Azure DevOps Server with multi-segment collection path
  withEnv({ AZURE_DEVOPS_ORG_URL: 'https://tfs.example.com/tfs/DefaultCollection' }, () => {
    assert.equal(azureLinks.cloneUrl('web/app'), 'https://tfs.example.com/tfs/DefaultCollection/web/_git/app');
    assert.equal(azureLinks.origin(), 'https://tfs.example.com');
    assert.equal(azureLinks.parseRepository(azureLinks.cloneUrl('web/app')), 'web/app');
    assert.equal(azureLinks.parseRepository('https://user@tfs.example.com/tfs/DefaultCollection/web/_git/app'), 'web/app');
    assert.equal(azureLinks.parseRepository('ssh://tfs.example.com:22/tfs/DefaultCollection/web/_git/app'), 'web/app');
    assert.equal(azureLinks.parseRepository('git@tfs.example.com:tfs/DefaultCollection/web/_git/app'), 'web/app');
    assert.equal(azureLinks.parseRepository('git@ssh.dev.azure.com:v3/acme/web/app'), undefined);
    assert.deepEqual(azureLinks.parseWebUrl('https://tfs.example.com/tfs/DefaultCollection/web/_git/app/pullrequest/22'), { repo: 'web/app', kind: 'pullRequest', number: 22 });
    assert.deepEqual(azureLinks.parseWebUrl('https://tfs.example.com/tfs/DefaultCollection/web/_workitems/edit/42'), { repo: 'web', kind: 'issue', number: 42 });
    assert.deepEqual(azureLinks.parseWebUrl('https://tfs.example.com/tfs/DefaultCollection/web/_build/results?buildId=501'), { repo: 'web', kind: 'run', number: 501 });
  });

  // 4. Malformed AZURE_DEVOPS_ORG_URL returns undefined instead of throwing
  withEnv({ AZURE_DEVOPS_ORG_URL: 'http://[::invalid' }, () => {
    assert.equal(azureLinks.parseRepository('https://dev.azure.com/acme/web/_git/app'), undefined);
    assert.equal(azureLinks.parseWebUrl('https://dev.azure.com/acme/web/_git/app/pullrequest/22'), undefined);
  });
});

test('azure repository: exercises all RepositoryProvider operations against official REST API 7.1 fixtures', () => {
  const repo = 'acme/web/app';
  let prCompleted = false;

  const { run, calls } = makeFakeRun((req) => {
    const u = new URL(req.url);
    const path = u.pathname;
    if (req.url.startsWith('https://app.vssps.visualstudio.com/_apis/profile/profiles/me')) return respond(fixture('repo-profile.json'));
    if (path.endsWith('/_apis/connectionData')) return respond(fixture('repo-connection-data.json'));
    if (u.host === 'vssps.dev.azure.com' && path === '/acme/_apis/identities') return respond(fixture('repo-teams.json'), { body: { value: [{ descriptor: `Claims;${u.searchParams.get('identityIds')}` }] } });
    if (path.includes('/_apis/accesscontrollists/')) {
      const descriptor = u.searchParams.get('descriptors')!, effectiveAllow = descriptor === 'Claims;user-guid-3' ? 2 : 6;
      return respond(fixture('repo-teams.json'), { body: { value: [{ token: u.searchParams.get('token'), acesDictionary: { [descriptor]: { descriptor, allow: 0, deny: 0, extendedInfo: { effectiveAllow, effectiveDeny: descriptor === 'Claims;user-guid-4' ? 4 : 0 } } } }] } });
    }
    if (path.includes('/_apis/permissions/')) return respond(fixture('repo-has-permissions-admin.json'));
    if (path.endsWith('/_apis/projects')) return respond(fixture('repo-projects.json'));
    if (path.endsWith('/teams')) return respond(fixture('repo-teams.json'));
    if (path.endsWith('/members')) return respond(fixture('repo-team-members.json'));
    if (path.endsWith('/_apis/policy/configurations')) return respond(fixture('repo-policy-configs.json'));
    if (path.endsWith('/_apis/policy/evaluations')) return respond(fixture('repo-policy-evals.json'));
    if (path.endsWith('/_apis/git/repositories/app')) return respond(fixture('repo-repo.json'));
    if (path.endsWith('/_apis/git/repositories')) return respond(fixture('repo-repos.json'));
    if (path.endsWith('/refs')) return respond(fixture('repo-refs.json'));
    if (path.endsWith('/diffs/commits')) return respond(fixture('repo-diffs.json'));
    if (path.endsWith(`/commits/${HEAD_SHA}`)) return respond(fixture('repo-commit.json'));
    if (path.endsWith(`/commits/${BASE_SHA}/statuses`) || path.endsWith(`/commits/${HEAD_SHA}/statuses`)) return respond(fixture('repo-statuses.json'));
    if (path.endsWith('/commits') && !path.includes('/pullrequests/')) return respond(fixture('repo-commits.json'));
    if (path.endsWith(`/trees/${TREE_SHA}`)) return respond(fixture('repo-tree.json'));
    if (path.endsWith(`/blobs/${LINK_SHA}`)) return respond(fixture('repo-blob.json'));
    if (path.endsWith('/items')) {
      if (u.searchParams.get('recursionLevel') === 'Full') return respond(fixture('repo-items.json'));
      if (u.searchParams.get('recursionLevel') === 'OneLevel') return respond(fixture('repo-folder-items.json'));
      return respond(fixture('repo-raw.json'));
    }
    if (req.method === 'POST' && path.endsWith('/pullrequests')) return respond(fixture('repo-pr.json'));
    if (req.method === 'PATCH' && path.endsWith('/pullrequests/22')) {
      if (req.body?.status === 'completed') prCompleted = true;
      return respond(fixture(prCompleted ? 'repo-pr-completed.json' : 'repo-pr.json'));
    }
    if (req.method === 'GET' && path.endsWith('/pullrequests/22')) return respond(fixture(prCompleted ? 'repo-pr-completed.json' : 'repo-pr.json'));
    if (req.method === 'GET' && path.endsWith('/pullrequests')) return respond(fixture('repo-pulls.json'));
    if (path.endsWith('/pullrequests/22/commits')) return respond(fixture('repo-pr-commits.json'));
    if (path.endsWith('/pullrequests/22/workitems')) return respond(fixture('repo-pr-workitems.json'));
    if (path.endsWith('/pullrequests/22/iterations')) return respond(fixture('repo-pr-iterations.json'));
    if (path.endsWith('/pullrequests/22/iterations/2/changes')) return respond(fixture('repo-pr-changes.json'));
    if (path.endsWith('/pullrequests/22/statuses')) return respond(fixture('repo-statuses.json'));
    if (req.method === 'PUT' && path.includes('/pullrequests/22/reviewers/')) return JSON.stringify({ status: 200, headers: {}, body: '{}' });
    if (req.method === 'GET' && path.endsWith('/pullrequests/22/threads')) return respond(fixture('repo-threads.json'));
    if (req.method === 'POST' && path.endsWith('/pullrequests/22/threads')) return respond(fixture('pr-thread-create.json'));
    if (path.endsWith('/pullrequests/22/labels')) return JSON.stringify({ status: 200, headers: {}, body: JSON.stringify(req.method === 'GET' ? { count: 0, value: [] } : { id: 'a1', name: 'cl:needs-human', active: true }) });
    if (req.method === 'POST' && path.endsWith('/pullrequests/22/threads/102/comments')) return respond(fixture('repo-thread-comment.json'));
    if (req.method === 'PATCH' && path.endsWith('/pullrequests/22/threads/101')) return JSON.stringify({ status: 200, headers: {}, body: '{}' });
    if (req.method === 'GET' && path.endsWith('/build/builds/501/timeline')) return respond(fixture('repo-build-timeline.json'));
    if (req.method === 'GET' && path.endsWith('/build/builds/501/logs/14')) return respond(fixture('repo-build-log.json'));
    if (req.method === 'PATCH' && path.endsWith('/build/builds/501')) return respond(fixture('repo-build.json'));
    if (req.method === 'GET' && path.endsWith('/build/builds/501')) return respond(fixture('repo-build.json'));
    if (req.method === 'GET' && path.endsWith('/build/builds')) return respond(fixture('repo-builds.json'));
    if (req.method === 'GET' && path.endsWith('/build/definitions')) return respond(fixture('repo-build-definitions.json'));
    if (req.url.includes('/_apis/alert/')) return JSON.stringify({ status: 404, headers: {}, body: '{}' });
    throw new Error(`Unexpected request: ${req.method} ${req.url}`);
  });

  withEnv({ AZURE_DEVOPS_ORG_URL: undefined, AZURE_DEVOPS_EXT_PAT: 'secret-pat' }, () => {
    const on = azureRepository(run);
    const exercised = new Set<string>();
    const call = <K extends keyof RepositoryProvider>(op: K, ...args: Parameters<RepositoryProvider[K]>) => { exercised.add(op); return (on[op] as (...args: unknown[]) => unknown)(...args) as ReturnType<RepositoryProvider[K]>; };

    // Links (5)
    assert.equal(call('webUrl', repo, { kind: 'pullRequest', number: 22 }), 'https://dev.azure.com/acme/web/_git/app/pullrequest/22');
    assert.equal(call('cloneUrl', repo), 'https://dev.azure.com/acme/web/_git/app');
    assert.equal(call('origin'), 'https://dev.azure.com');
    assert.equal(call('closingLine', repo, 42), 'Fixes #42');
    assert.equal(call('parseRepository', 'https://dev.azure.com/acme/web/_git/app'), repo);
    assert.deepEqual(call('parseWebUrl', 'https://dev.azure.com/acme/web/_git/app/pullrequest/22'), { repo, kind: 'pullRequest', number: 22 });

    // Identity, permissions, rate limits (8)
    assert.equal(call('login'), 'alice@example.com');
    assert.equal(calls[0]!.headers.Authorization, `Basic ${Buffer.from(':secret-pat').toString('base64')}`);
    assert.deepEqual(call('account', { repo, login: 'bob@example.com' }), { host: 'dev.azure.com', id: 'user-guid-2', login: 'bob@example.com' });
    assert.equal(call('viewerPermission', repo), 'ADMIN');
    assert.equal(call('permission', repo, 'alice@example.com'), 'admin');
    assert.equal(call('permission', repo, 'bob@example.com'), 'write');
    // Team members too: one who may only read, and one the Contribute permission is denied to.
    assert.equal(call('permission', repo, 'reader@example.com'), 'none');
    assert.equal(call('permission', repo, 'denied@example.com'), 'none');
    assert.equal(call('permission', repo, 'outsider@example.com'), 'none');
    assert.deepEqual(call('admins', repo), ['alice@example.com']);
    assert.deepEqual(call('teamMembers', 'acme/web', 'CoreTeam'), ['alice@example.com', 'bob@example.com', 'reader@example.com', 'denied@example.com']);
    assert.equal(call('teamSlug', 1, 99), '99');
    assert.deepEqual(call('ownerAccount', repo), { type: 'Organization', id: 0 });
    assert.deepEqual(call('rateLimits'), {
      core: { limit: 200, remaining: 195, reset: 1797400000 },
      graphql: { limit: 200, remaining: 195, reset: 1797400000 },
    });

    // Repo, rules, git objects (15)
    assert.deepEqual(call('repository', repo), { admin: true, defaultBranch: 'main' });
    assert.equal(call('visibility', repo), 'private');
    assert.deepEqual(call('repositorySettings', repo), {});
    assert.equal(call('rulesets', repo).length, 3);
    assert.deepEqual(call('branchRules', repo, 'main'), { ...NO_RULES, approvals: 1, lastPushApproval: true, requiredChecks: ['CI Build'], mergeMethods: ['squash', 'rebase'], linearHistory: true,
      bypassed: ['the branch policies'], bypassable: ['linearHistory', 'mergeMethods', 'requiredChecks', 'approvals', 'lastPushApproval'] });
    assert.equal(call('latestRelease', repo), null);
    assert.equal(call('previewUrl', repo, BASE_SHA), null);
    assert.equal(call('branchTip', repo, 'main'), BASE_SHA);
    assert.equal(call('branchHead', repo, 'main'), BASE_SHA);
    assert.deepEqual(call('commit', repo, HEAD_SHA), { message: 'feat: add widget', date: '2026-12-16T07:55:00Z' });
    assert.equal(call('commitDate', repo, HEAD_SHA), '2026-12-16T07:55:00Z');
    assert.deepEqual(call('commitParents', repo, HEAD_SHA), [BASE_SHA]);
    assert.equal(call('compareStatus', repo, 'main', HEAD_SHA, true), 'ahead');
    assert.deepEqual(call('comparedFiles', repo, 'main', HEAD_SHA), [
      { path: 'src/app.ts', previousPath: null, status: 'modified', additions: 0, patch: null },
      { path: 'src/new.ts', previousPath: 'src/old.ts', status: 'renamed', additions: 0, patch: null },
    ]);
    assert.deepEqual(call('treeFiles', repo, 'main'), ['README.md', 'src/app.ts']);
    assert.deepEqual(call('treeLinks', repo, HEAD_SHA), { truncated: false, links: [['docs/link', LINK_SHA]] });
    assert.deepEqual(call('treeBlobs', repo, HEAD_SHA, 'readme.md'), { truncated: false, blobs: [['README.md', '2222222222222222222222222222222222222222']] });
    assert.equal(call('blobText', repo, LINK_SHA), '../README.md');
    assert.deepEqual(call('folderFiles', repo, 'src'), ['app.ts']);
    assert.equal(call('rawFile', repo, 'README.md'), '# App\n');

    // Pull requests & checks (16)
    assert.equal(call('pullRequests', repo, { state: 'open', author: '@me', limit: 10 }).length, 1);
    const listed = call('openPullRequestList', repo, 10);
    assert.equal(listed.length, 1);
    assert.deepEqual(listed[0]!.files, [{ path: 'src/app.ts' }, { path: 'src/new.ts' }, { path: 'src/old.ts' }]);
    const pr = call('pullRequest', repo, 22);
    assert.equal(pr.autoMerge, true);
    assert.equal(pr.mergeStateStatus, 'CLEAN');
    assert.deepEqual(call('pullRequestCommits', repo, 22), [BASE_SHA, HEAD_SHA]);
    assert.deepEqual(call('closingIssues', repo, 22), [{ repo, number: 42 }]);
    assert.deepEqual(call('pullRequestState', repo, 22), { state: 'open', merged: false });
    assert.deepEqual(call('testMerge', repo, 22), { head: HEAD_SHA, merge: MERGE_SHA });
    assert.deepEqual(call('pullRequestFiles', repo, 22), ['src/app.ts', 'src/new.ts', 'src/old.ts']);
    assert.deepEqual(call('commitVerifications', repo, 22), ['false', 'false']);
    assert.equal(call('createPullRequest', repo, 'feat/widget', 'main', 'feat: add widget', 'body'), 'https://dev.azure.com/acme/web/_git/app/pullrequest/22');
    call('editPullRequestBody', repo, 22, 'updated body');
    call('disableAutoMerge', repo, 22);
    const disableCall = calls.at(-1);
    assert.deepEqual(disableCall!.body, { autoCompleteSetBy: { id: NIL_GUID } });

    // Merge queue (3)
    assert.deepEqual(call('mergeQueue', repo, 22), { required: false, queued: false, removed: null });
    assert.throws(() => call('enqueuePullRequest', repo, 22, HEAD_SHA), /unsupported/i);
    assert.throws(() => call('dequeuePullRequest', repo, 22), /unsupported/i);
    call('uploadPullRequestImages', repo, 22, fileURLToPath(import.meta.url), []);
    for (const op of ['stackPullRequest', 'mergeStack'] as const) assert.throws(() => call(op, repo, 22, 23), /no stacked pull requests/, op);
    assert.equal(call('stackBelow', repo, 22), null);
    assert.throws(() => call('approvePullRequest', repo, 22, HEAD_SHA, ''), /approves no pull request/);
    assert.throws(() => call('dismissApprovals', repo, 22, 'me', null), /approves no pull request/);
    for (const op of ['pageReads', 'projectFacts'] as const) assert.throws(() => call(op, []), /reads no p/, op);

    // Checks (statuses latest iteration + uniterated + policy evaluations, and ownChecks verifies build-policy runId)
    const checks = call('pullRequestChecks', '22', repo);
    assert.deepEqual(checks.map((c) => [c.name, c.workflow, c.conclusion, c.runId]), [
      ['ci/unit', null, 'SUCCESS', null],
      ['cla', null, 'SUCCESS', null],
      ['CI Build', 'CI Build', 'SUCCESS', 501],
      ['Optional Lint', '', 'NEUTRAL', null],
    ]);
    const checkedRuns: number[] = [];
    const owned = ownChecks(checks, repo, (runId) => { checkedRuns.push(runId); return repo; });
    assert.deepEqual(checkedRuns, [501]);
    assert.equal(owned.length, 4);
    const foreign = ownChecks(checks, repo, () => 'other/web/fork');
    assert.equal(foreign.some((c) => c.name === 'CI Build'), false);

    // Reviews & threads (8)
    assert.deepEqual(call('requestedReviewers', repo, 22), { users: ['bob@example.com'], teams: ['CoreTeam'] });
    assert.deepEqual(call('reviewersAt', repo, 22, HEAD_SHA), ['bob@example.com']);
    assert.deepEqual(call('reviewersAt', repo, 22, BASE_SHA), []);
    call('requestReviewers', repo, 22, { users: ['bob@example.com'], teams: ['CoreTeam'] });
    assert.equal(call('reviews', repo, 22, true)[0]!.state, 'APPROVED');
    // Pull request 22's threads hold its comments and review comments; no read reaches work item 22.
    const before = calls.length;
    const comments = call('pullRequestComments', repo, 22, true);
    const reviewComments = call('reviewComments', repo, 22, true);
    // Thread 103 is on no file, threads 101 and 102 are; system thread 104 is neither.
    assert.deepEqual(comments.map((c) => c.body), ['Already resolved']);
    assert.deepEqual(reviewComments.map((c) => c.thread), ['101', '102', '102']);
    assert.deepEqual(call('pullRequestLabelEvents', repo, 22, true), []);
    assert.ok(calls.slice(before).every((c) => c.url.includes('/pullrequests/22/threads')), calls.slice(before).map((c) => c.url).join('\n'));
    const threads = call('unresolvedThreads', repo, 22);
    assert.equal(threads.length, 2);
    assert.equal(threads[0]!.id, 'azure:acme/web/app#22:101');
    assert.equal(threads[0]!.comment, '101');
    assert.equal(threads[1]!.id, 'azure:acme/web/app#22:102');
    assert.equal(threads[1]!.comment, '102');
    assert.equal(threads[1]!.bot, true);
    assert.equal(threads[1]!.answeredBy, 'alice@example.com');
    // Multi-thread reply targets thread 102 even though both threads have opening comment id 1.
    const replyUrl = call('replyInThread', repo, 22, '102', 'Second thread reply');
    assert.equal(replyUrl, 'https://dev.azure.com/acme/web/_git/app/pullrequest/22?_a=overview&discussionId=102');
    assert.deepEqual(calls.at(-1)!.body, { parentCommentId: 1, content: 'Second thread reply', commentType: 'text' });
    call('resolveThread', 'azure:acme/web/app#22:101');
    assert.deepEqual(calls.at(-1)!.body, { status: 'fixed' });

    // Builds / runs / cross-instance runJobs -> jobLog (8)
    assert.equal(call('runHeadRepository', repo, 501), repo);
    assert.equal(call('headRuns', repo, HEAD_SHA)[0]!.id, 501);
    assert.equal(call('branchRuns', repo, 'feat/widget')[0]!.headRepository, repo);
    assert.equal(call('completedRuns', repo, 'feat/widget').length, 1);
    assert.deepEqual(call('activeWorkflows', repo), [7]);
    const jobs = call('runJobs', repo, 501);
    assert.equal(jobs.length, 2);
    assert.equal(jobs[0]!.steps[0]!.name, 'Run unit tests');
    assert.deepEqual(call('stoppedJobs', repo, 501), []);
    // Cross-instance jobLog call (fresh azureRepository instance, as watcher does).
    const fresh = azureRepository(run);
    exercised.add('jobLog');
    assert.equal(fresh.jobLog(repo, jobs[0]!.id), '2026-12-16T08:01:00Z FAIL src/app.test.ts\n');
    assert.equal(calls.at(-1)!.headers.Accept, 'text/plain');
    assert.throws(() => fresh.jobLog(repo, jobs[1]!.id), /has no log/);
    call('rerunFailed', repo, 501);

    // Alerts, org repos, batched reads (8)
    assert.deepEqual(call('alerts', repo, 'code-scanning'), []);
    assert.deepEqual([call('alertTool', repo), call('alertUpdates', repo)], ['none', {}]);
    assert.equal(call('ownerRepositories', 'acme').length, 2);
    const def = call('defaultBranch', repo, ['README.md']);
    assert.equal(def?.name, 'main');
    assert.equal(def?.head?.oid, BASE_SHA);
    assert.equal(def?.head?.history[0]?.bot, true);
    assert.deepEqual(def?.files, ['# App\n']);
    assert.equal(call('defaultBranchHead', repo), BASE_SHA);
    assert.equal(call('openPullRequests', [{ repo, list: 5 }])[0]?.count, 1);
    assert.equal(call('commitChecks', repo, HEAD_SHA).length, 3);
    assert.deepEqual(call('checkDetails', repo, HEAD_SHA).map((c) => [c.name, c.title, c.url]).at(-1), ['cla', 'All signed', 'https://cla.example.com/22']);
    assert.equal(call('recentPullRequestChecks', repo).length, 4);
    assert.equal(call('headFiles', repo, [22])[0]!.head, HEAD_SHA);
    assert.match(call('pullRequestDigest', repo, [22]), /^[0-9a-f]{64}$/);
    assert.ok(Array.isArray(call('triggerEvents', repo, 'pr.conflicted', {}, '2026-01-01T00:00:00Z')));

    // Complete PR with pre-read + PATCH + post-read verification, then verify nil-GUID autoMerge is false.
    call('mergePullRequest', repo, 22, HEAD_SHA);
    const patchMerge = calls.find((c) => c.method === 'PATCH' && c.url.includes('/pullrequests/22') && c.body?.status === 'completed');
    assert.deepEqual(patchMerge!.body, {
      status: 'completed',
      lastMergeSourceCommit: { commitId: HEAD_SHA },
      completionOptions: { mergeStrategy: 'squash' },
    });
    assert.equal('autoCompleteSetBy' in patchMerge!.body, false);
    assert.equal('bypassPolicy' in patchMerge!.body, false);
    assert.equal(on.pullRequest(repo, 22).autoMerge, false);
    call('addPullRequestLabel', repo, 22, 'cl:needs-human');
    assert.throws(() => call('removePullRequestLabel', repo, 22, 'cl:needs-human'), /HTTP 404/);
    assert.equal(call('commentPullRequest', repo, 22, 'Note'), 'https://dev.azure.com/acme/web/_git/app/pullrequest/22?_a=overview&discussionId=77');

    call('reviewPullRequest', repo, 22, 'a'.repeat(40), 'Two findings', [{ path: 'src/a.ts', line: 3, body: 'broken' }]);
    assert.ok(JSON.stringify(calls.at(-1)!.body).includes(JSON.stringify('Two findings\n\n`src/a.ts:3`\n\nbroken').slice(1, -1)));

    call('setPullRequestDraft', repo, 22, true);
    assert.deepEqual([calls.at(-1)!.method, calls.at(-1)!.body], ['PATCH', { isDraft: true }]);
    assert.equal(call('pullRequestDraftedAt', repo, 22), null);

    // A branch without a policy of the type gets one of its own; the repository's pipelines are the choice of a build to require.
    const repositoryId = 'repo-guid-1111-2222-3333-444444444444', path = 'https://dev.azure.com/acme/web/_apis/policy/configurations';
    const policy = (type: object, settings: object) => ({ method: 'POST' as const, path, body: { isEnabled: true, isBlocking: true, type, settings: { ...settings, scope: [{ repositoryId, refName: 'refs/heads/dev', matchKind: 'Exact' }] } } });
    const dev = { branch: 'dev', tag: null }, sent = () => calls.slice(asked).filter((c) => c.method !== 'GET'), asked = calls.length;
    const pull = policy({ id: 'c6a1889d-b943-4856-b76f-9e46bb6b0df2', displayName: 'Comment requirements' }, {});
    assert.deepEqual(call('ruleOffer', repo, 'pull', dev), { change: pull });
    assert.deepEqual(call('ruleOffer', repo, 'reviewers', dev), { change: policy({ id: 'fa4e907d-c16b-4a4c-9dfa-4906e5d171dd', displayName: 'Minimum number of reviewers' }, { minimumApproverCount: 1, creatorVoteCounts: false }) });
    assert.deepEqual(call('ruleOffer', repo, 'checks', dev), { pick: [{ check: 'CI', change: policy({ id: '0609b952-1397-4640-95ec-e00a01b2c241', displayName: 'Build' }, { buildDefinitionId: 7, displayName: 'CI', queueOnSourceUpdateOnly: true, manualQueueOnly: false, validDuration: 720 }) }] });
    // A policy of the type that covers the branch is not doubled.
    assert.ok('why' in call('ruleOffer', repo, 'reviewers', { branch: 'main', tag: null }));
    // An offer sends nothing; a change is sent as it was shown, and none for another repository or path.
    assert.deepEqual(sent(), []);
    const other = { ...pull, body: { ...pull.body, settings: { scope: [{ repositoryId: 'other', refName: 'refs/heads/dev', matchKind: 'Exact' }] } } };
    for (const refused of [other, { ...pull, path: `${path}/10` }, { ...pull, method: 'PUT' as const }, { ...pull, body: {} }]) assert.throws(() => on.applyRuleChange(repo, refused), /refused/);
    assert.deepEqual(sent(), []);
    call('applyRuleChange', repo, pull);
    assert.deepEqual([calls.at(-1)!.method, calls.at(-1)!.url, calls.at(-1)!.body], ['POST', `${path}?api-version=7.1`, pull.body]);
    assert.equal(call('identity', repo, true), null);

    // Assert every single RepositoryProvider operation was exercised.
    const missing = Object.keys(on).filter((k) => !exercised.has(k));
    assert.deepEqual(missing, []);
  });
});

test('azure repository: login uses connectionData when AZURE_DEVOPS_ORG_URL is set, merge fails on pre/post SHA mismatch, and policy 403 fails closed', () => {
  // 1. login() with AZURE_DEVOPS_ORG_URL -> connectionData
  withEnv({ AZURE_DEVOPS_ORG_URL: 'https://tfs.example.com/DefaultCollection' }, () => {
    const { run, calls } = makeFakeRun(() => respond(fixture('repo-connection-data.json')));
    assert.equal(azureRepository(run).login(), 'alice@example.com');
    assert.equal(calls[0]!.url, 'https://tfs.example.com/DefaultCollection/_apis/connectionData');
  });

  // 2. mergePullRequest pre-read mismatch sends no PATCH
  withEnv({ AZURE_DEVOPS_ORG_URL: undefined }, () => {
    const { run, calls } = makeFakeRun(() => respond(fixture('repo-pr.json')));
    assert.throws(() => azureRepository(run).mergePullRequest('acme/web/app', 22, BASE_SHA), /does not match expected/);
    assert.equal(calls.some((c) => c.method === 'PATCH'), false);
  });

  // 3. mergePullRequest post-read mismatch (still active) throws
  withEnv({ AZURE_DEVOPS_ORG_URL: undefined }, () => {
    const { run } = makeFakeRun(() => respond(fixture('repo-pr.json')));
    assert.throws(() => azureRepository(run).mergePullRequest('acme/web/app', 22, HEAD_SHA), /completion check failed/);
  });

  // 4. policy/evaluations HTTP 403 fails closed (never silently omitted)
  withEnv({ AZURE_DEVOPS_ORG_URL: undefined }, () => {
    const { run } = makeFakeRun((req) => {
      if (req.url.includes('/pullrequests/22/statuses')) return respond(fixture('repo-statuses.json'));
      if (req.url.includes('/policy/evaluations')) return JSON.stringify({ status: 403, headers: {}, body: 'Forbidden' });
      return respond(fixture('repo-pr.json'));
    });
    assert.throws(() => azureRepository(run).pullRequestChecks('22', 'acme/web/app'), /HTTP 403/);
  });
});

test('azure stoppedJobs: a job without an agent whose error says that none can take it, and no other failed job', () => {
  withEnv({ AZURE_DEVOPS_ORG_URL: undefined, AZURE_DEVOPS_EXT_PAT: 'secret-pat' }, () => {
    const job = (id: string, message: string, more = {}) => ({ id, type: 'Job', name: id, state: 'completed', result: 'failed', finishTime: '2026-12-22T18:00:00Z', issues: [{ type: 'error', message }], ...more });
    const parallel = 'No hosted parallelism has been purchased or granted. To request a free parallelism grant, please fill out the form.';
    const { run } = makeFakeRun(() => JSON.stringify({ status: 200, headers: {}, body: JSON.stringify({ records: [
      job('hosted', parallel),
      job('pool', 'No agent found in pool Default which satisfies the specified demands: xcode'),
      job('ran', parallel, { workerName: 'Hosted Agent' }),
      job('step', parallel), { id: 'task', parentId: 'step', type: 'Task', name: 'test', state: 'completed', result: 'failed' },
      job('other', 'The job was abandoned.'),
    ] }) }));
    assert.deepEqual(azureRepository(run).stoppedJobs('acme/web/app', 501), [
      { name: 'hosted', endedAt: '2026-12-22T18:00:00Z', by: 'blocked', why: 'the organization has no parallel job' },
      { name: 'pool', endedAt: '2026-12-22T18:00:00Z', by: 'blocked', why: 'no agent in its pool meets its demands' },
    ]);
  });
});

test('azure repository: HTTP 429 Retry-After pauses across separate hosted() calls without retries, honors 0s and HTTP-date, and reports pause in rateLimits()', () => {
  withEnv({ AZURE_DEVOPS_ORG_URL: undefined }, () => {
    let clock = 1_797_400_000_000;
    const now = () => clock;
    let attempts = 0;
    const { run } = makeFakeRun(() => {
      attempts += 1;
      if (attempts === 1) return respond(fixture('repo-rate-limit.json'));
      return respond(fixture('repo-profile.json'));
    });

    // First call triggers HTTP 429 with Retry-After: 45
    assert.throws(() => azureRepository(run, now).login(), /HTTP 429.*Retry-After: 45s/);
    assert.equal(attempts, 1);

    // Second call via a SEPARATE azureRepository / hosted() instance sharing the same run throws immediately without invoking run!
    assert.throws(() => azureRepository(run, now).login(), /HTTP 429.*Retry-After: 45s/);
    assert.equal(attempts, 1);

    // rateLimits() makes no HTTP call and reflects the active pause (remaining: 0, reset in epoch seconds).
    const limits = azureRepository(run, now).rateLimits();
    assert.equal(attempts, 1);
    assert.equal(limits.core.remaining, 0);
    assert.equal(limits.core.reset, 1_797_400_045);

    // Advance past pause -> request succeeds.
    clock += 46_000;
    assert.equal(azureRepository(run, now).login(), 'alice@example.com');
    assert.equal(attempts, 2);

    // Separate mock run verifying Retry-After: 0 does NOT fall back to 60s
    let zeroAttempts = 0;
    const zeroRun = makeFakeRun(() => {
      zeroAttempts += 1;
      if (zeroAttempts === 1) return respond(fixture('repo-rate-limit.json'), { headers: { 'retry-after': '0' } });
      return respond(fixture('repo-profile.json'));
    }).run;
    assert.throws(() => azureRepository(zeroRun, now).login(), /HTTP 429.*Retry-After: 0s/);
    assert.equal(azureRepository(zeroRun, now).login(), 'alice@example.com');
    assert.equal(zeroAttempts, 2);

    // HTTP-date Retry-After evaluated against injected now()
    let dateAttempts = 0;
    const targetDate = new Date(clock + 30_000).toUTCString();
    const dateRun = makeFakeRun(() => {
      dateAttempts += 1;
      if (dateAttempts === 1) return respond(fixture('repo-rate-limit.json'), { headers: { 'retry-after': targetDate } });
      return respond(fixture('repo-profile.json'));
    }).run;
    assert.throws(() => azureRepository(dateRun, now).login(), /HTTP 429.*Retry-After: 30s/);
    assert.throws(() => azureRepository(dateRun, now).login(), /HTTP 429/);
    assert.equal(dateAttempts, 1);
    clock += 31_000;
    assert.equal(azureRepository(dateRun, now).login(), 'alice@example.com');
    assert.equal(dateAttempts, 2);

    // Shared pause across consecutive hosted() calls using the same custom repository runner
    let hostedAttempts = 0;
    const sharedRun = makeFakeRun(() => {
      hostedAttempts += 1;
      return respond(fixture('repo-rate-limit.json'));
    }).run;
    assert.throws(() => hosted({ repository: 'azure', issues: 'azure' }, { repository: sharedRun }).repository.login(), /HTTP 429/);
    assert.throws(() => hosted({ repository: 'azure', issues: 'azure' }, { repository: sharedRun }).repository.login(), /HTTP 429/);
    assert.equal(hostedAttempts, 1);
  });
});

test('azure repository: pull request 22 takes labels and comments on its own, never work item 22', () => {
  withEnv({ AZURE_DEVOPS_ORG_URL: undefined }, () => {
    const { run, calls } = makeFakeRun((req) => {
      if (req.method === 'GET') return respond({ status: 200, headers: {}, body: { count: 1, value: [{ id: 'a1', name: 'cl:needs-human', active: true }] } });
      if (req.url.includes('/threads')) return respond(fixture('pr-thread-create.json'));
      return respond({ status: req.method === 'DELETE' ? 204 : 200, headers: {}, body: req.method === 'DELETE' ? '' : { id: 'a1', name: 'cl:needs-human', active: true } });
    });
    const on = azureRepository(run);
    on.addPullRequestLabel('acme/web/app', 22, 'cl:needs-human');
    on.removePullRequestLabel('acme/web/app', 22, 'cl:needs-human');
    assert.throws(() => on.removePullRequestLabel('acme/web/app', 22, 'absent'), /HTTP 404/);
    assert.equal(on.commentPullRequest('acme/web/app', 22, 'PR note'), 'https://dev.azure.com/acme/web/_git/app/pullrequest/22?_a=overview&discussionId=77');
    const pr = 'https://dev.azure.com/acme/web/_apis/git/repositories/app/pullrequests/22';
    assert.deepEqual(calls.map((c) => [c.method, c.url, c.body]), [
      ['POST', `${pr}/labels?api-version=7.1`, { name: 'cl:needs-human' }],
      ['GET', `${pr}/labels?api-version=7.1`, undefined],
      ['DELETE', `${pr}/labels/cl%3Aneeds-human?api-version=7.1`, undefined],
      ['GET', `${pr}/labels?api-version=7.1`, undefined],
      ['POST', `${pr}/threads?api-version=7.1`, { comments: [{ parentCommentId: 0, content: 'PR note', commentType: 1 }], status: 1 }],
    ]);
  });
});

test('azure repository: rejects path, SHA, repo, and thread ID injection and threads.mts validates Azure thread IDs', () => {
  withEnv({ AZURE_DEVOPS_ORG_URL: undefined }, () => {
    const on = azureRepository(() => { throw new Error('must not call run'); });
    for (const badRepo of ['acme/../app', 'acme/web/..', 'acme/web/app.git', 'acme/onlytwo', '-bad/web/app', 'acme/web/app\n']) {
      assert.throws(() => on.pullRequest(badRepo, 1), /Invalid|must be/, badRepo);
    }
    for (const badSha of ['main', '../etc', '1234', 'zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz']) {
      assert.throws(() => on.commit('acme/web/app', badSha), /Invalid commit SHA/, badSha);
    }
    for (const badPath of ['../secret', 'a/../b', 'a\\b', '..\\secret', 'a\0b']) {
      assert.throws(() => on.rawFile('acme/web/app', badPath), /Invalid repository path/, badPath);
    }
    for (const badThread of ['azure:acme/../app#22:101', 'azure:acme/web/app#0:101', 'azure:acme/web/app#22:0', 'azure:acme/web/app.git#22:101', 'other:acme/web/app#22:101']) {
      assert.throws(() => on.resolveThread(badThread), /Invalid/, badThread);
    }
  });

  // threads.mts CLI rejects traversal Azure thread IDs with exit 2 and exits 1 cleanly on HTTP failure
  const badRes = spawnSync(process.execPath, [THREADS_SCRIPT, 'resolve', 'azure:acme/../app#22:101'], { encoding: 'utf8' });
  assert.equal(badRes.status, 2);

  const dir = mkdtempSync(join(tmpdir(), 'cl-azure-threads-'));
  try {
    mkdirSync(join(dir, 'cedarloom'));
    writeFileSync(join(dir, 'cedarloom', 'cedarloom.json'), JSON.stringify({ providers: { repository: 'azure', issues: 'azure' } }));
    const failRes = spawnSync(process.execPath, [THREADS_SCRIPT, 'resolve', 'azure:acme/web/app#22:101'], {
      cwd: dir,
      env: { ...process.env, XDG_CONFIG_HOME: dir, AZURE_DEVOPS_ORG_URL: 'http://example.invalid/org' },
      encoding: 'utf8',
    });
    assert.equal(failRes.status, 1);
    assert.match(failRes.stderr, /Refusing to send requests over http:/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('azure repository: merge-gate fail-closed checks, pagination, PR triggerInfo, labels fallback, pinned defaultBranch, and percent-encoded collections', () => {
  // 1. comparedFiles fails closed (null) on allChangesIncluded: false and sends $top=300
  withEnv({ AZURE_DEVOPS_ORG_URL: undefined }, () => {
    const { run, calls } = makeFakeRun(() => JSON.stringify({
      status: 200,
      headers: {},
      body: JSON.stringify({ allChangesIncluded: false, changes: [{ item: { path: '/a.ts', gitObjectType: 'blob' }, changeType: 'edit' }] }),
    }));
    assert.equal(azureRepository(run).comparedFiles('acme/web/app', 'main', HEAD_SHA), null);
    assert.match(calls[0]!.url, /\$top=300/);
  });

  // 2. pullRequestFiles paginates with nextSkip and nextTop without looping
  withEnv({ AZURE_DEVOPS_ORG_URL: undefined }, () => {
    const { run, calls } = makeFakeRun((req) => {
      if (req.url.includes('/iterations?')) return respond(fixture('repo-pr-iterations.json'));
      const skip = new URL(req.url).searchParams.get('$skip');
      if (skip === '0') {
        return JSON.stringify({
          status: 200,
          headers: {},
          body: JSON.stringify({ changeEntries: [{ item: { path: '/a.ts', gitObjectType: 'blob' } }], nextTop: 50, nextSkip: 1 }),
        });
      }
      return JSON.stringify({
        status: 200,
        headers: {},
        body: JSON.stringify({ changeEntries: [{ item: { path: '/b.ts', gitObjectType: 'blob' } }] }),
      });
    });
    assert.deepEqual(azureRepository(run).pullRequestFiles('acme/web/app', 22), ['a.ts', 'b.ts']);
    assert.equal(calls.filter((c) => c.url.includes('/changes')).length, 2);
  });

  // 3. pullRequest() returns DRAFT for draft, BLOCKED for CHANGES_REQUESTED, and BLOCKED when a PR check fails
  withEnv({ AZURE_DEVOPS_ORG_URL: undefined }, () => {
    const draftRun = makeFakeRun(() => respond(fixture('repo-pr.json'), { body: { ...fixture('repo-pr.json').body, isDraft: true } })).run;
    assert.equal(azureRepository(draftRun).pullRequest('acme/web/app', 22).mergeStateStatus, 'DRAFT');

    const rejectedRun = makeFakeRun(() => respond(fixture('repo-pr.json'), {
      body: { ...fixture('repo-pr.json').body, reviewers: [{ id: 'd6245f20-2af8-44f4-9451-8107cb2767db', uniqueName: 'bob@example.com', vote: -10, isContainer: false }] },
    })).run;
    assert.equal(azureRepository(rejectedRun).pullRequest('acme/web/app', 22).mergeStateStatus, 'BLOCKED');

    const redCheckRun = makeFakeRun((req) => {
      if (req.url.includes('/statuses')) return JSON.stringify({ status: 200, headers: {}, body: JSON.stringify({ value: [{ state: 'failed', context: { name: 'ci' } }] }) });
      if (req.url.includes('/policy/evaluations')) return JSON.stringify({ status: 200, headers: {}, body: JSON.stringify({ value: [] }) });
      return respond(fixture('repo-pr.json'));
    }).run;
    assert.equal(azureRepository(redCheckRun).pullRequest('acme/web/app', 22).mergeStateStatus, 'BLOCKED');

    // Append-only PR statuses: an earlier pending record superseded by a newer succeeded record for the same context is CLEAN.
    const supersededRun = makeFakeRun((req) => {
      if (req.url.includes('/statuses')) {
        return JSON.stringify({
          status: 200,
          headers: {},
          body: JSON.stringify({
            value: [
              { id: 1, iterationId: 2, state: 'pending', context: { genre: 'ci', name: 'unit' }, creationDate: '2026-12-16T08:00:00Z' },
              { id: 2, iterationId: 2, state: 'succeeded', context: { genre: 'ci', name: 'unit' }, creationDate: '2026-12-16T08:02:00Z', updatedDate: '2026-12-16T08:02:00Z' },
            ],
          }),
        });
      }
      if (req.url.includes('/policy/evaluations')) return JSON.stringify({ status: 200, headers: {}, body: JSON.stringify({ value: [] }) });
      return respond(fixture('repo-pr.json'));
    }).run;
    assert.equal(azureRepository(supersededRun).pullRequest('acme/web/app', 22).mergeStateStatus, 'CLEAN');
  });

  // 4. Numeric commentType 3 (system) filtered out; PR validation build matches triggerInfo['pr.sourceSha']; fork repo.id rejected
  withEnv({ AZURE_DEVOPS_ORG_URL: undefined }, () => {
    const { run } = makeFakeRun((req) => {
      if (req.url.includes('/threads')) {
        return JSON.stringify({
          status: 200,
          headers: {},
          body: JSON.stringify({
            value: [{ id: 201, status: 'active', isDeleted: false, comments: [{ id: 1, content: 'Bob voted 10', commentType: 3, author: { uniqueName: 'sys' } }] }],
          }),
        });
      }
      if (req.url.includes('/_apis/git/repositories/app?')) return respond(fixture('repo-repo.json'));
      if (req.url.includes('/build/builds/502')) {
        return JSON.stringify({ status: 200, headers: {}, body: JSON.stringify({ id: 502, repository: { id: 'other-fork-guid', name: 'app', type: 'TfsGit' } }) });
      }
      if (req.url.includes('/build/builds/503')) {
        return JSON.stringify({ status: 200, headers: {}, body: JSON.stringify({ id: 503, repository: { id: fixture('repo-repo.json').body.id, type: 'TfsGit' } }) });
      }
      if (req.url.includes('/build/builds?')) {
        return JSON.stringify({
          status: 200,
          headers: {},
          body: JSON.stringify({
            value: [{ id: 501, status: 'completed', result: 'failed', reason: 'pullRequest', sourceVersion: MERGE_SHA, triggerInfo: { 'pr.sourceSha': HEAD_SHA }, repository: { id: fixture('repo-repo.json').body.id, name: 'app', type: 'TfsGit' } }],
          }),
        });
      }
      throw new Error(`Unexpected: ${req.url}`);
    });
    const on = azureRepository(run);
    assert.deepEqual(on.unresolvedThreads('acme/web/app', 22), []);
    assert.deepEqual(on.reviewComments('acme/web/app', 22, false), []);
    const runs = on.headRuns('acme/web/app', HEAD_SHA);
    assert.equal(runs.length, 1);
    assert.equal(runs[0]!.headSha, HEAD_SHA);
    assert.equal(on.runHeadRepository('acme/web/app', 502), '');
    assert.equal(on.runHeadRepository('acme/web/app', 503), 'acme/web/app');
  });

  // 5. openPullRequestList fetches /labels when list endpoint omits or nulls labels; defaultBranch pins commits & file reads to headOid
  withEnv({ AZURE_DEVOPS_ORG_URL: undefined }, () => {
    const { run, calls } = makeFakeRun((req) => {
      if (req.url.includes('/pullrequests?')) {
        const prNullLabels = { ...fixture('repo-pulls.json').body.value[0], labels: null };
        return JSON.stringify({ status: 200, headers: {}, body: JSON.stringify({ value: [prNullLabels] }) });
      }
      if (req.url.includes('/pullrequests/22/labels')) return JSON.stringify({ status: 200, headers: {}, body: JSON.stringify({ value: [{ name: 'cl:needs-owner', active: true }] }) });
      if (req.url.includes('/statuses')) return respond(fixture('repo-statuses.json'));
      if (req.url.includes('/policy/evaluations')) return respond(fixture('repo-policy-evals.json'));
      if (req.url.includes('/iterations?')) return respond(fixture('repo-pr-iterations.json'));
      if (req.url.includes('/changes')) return respond(fixture('repo-pr-changes.json'));
      if (req.url.includes('/_apis/git/repositories/app?')) return respond(fixture('repo-repo.json'));
      if (req.url.includes('/refs')) return respond(fixture('repo-refs.json'));
      if (req.url.includes('/commits?')) return respond(fixture('repo-commits.json'));
      if (req.url.includes('/items?')) return respond(fixture('repo-raw.json'));
      throw new Error(`Unexpected: ${req.url}`);
    });
    const on = azureRepository(run);
    const listed = on.openPullRequestList('acme/web/app', 5);
    assert.deepEqual(listed[0]!.labels, [{ name: 'cl:needs-owner' }]);
    on.defaultBranch('acme/web/app', ['cedarloom.json']);
    const commitsCall = calls.find((c) => c.url.includes('/commits?'));
    assert.match(commitsCall!.url, new RegExp(`searchCriteria\\.itemVersion\\.version=${BASE_SHA}&searchCriteria\\.itemVersion\\.versionType=commit`));
    const itemCall = calls.find((c) => c.url.includes('/items?'));
    assert.match(itemCall!.url, new RegExp(`versionDescriptor\\.version=${BASE_SHA}&versionDescriptor\\.versionType=commit`));
  });

  // 6. ownerRepositories keeps canonical format matching parseRepository(cloneUrl(r)) in every mode; percent-encoded Server collection does not double-encode
  withEnv({ AZURE_DEVOPS_ORG_URL: 'https://dev.azure.com/acme' }, () => {
    const { run } = makeFakeRun(() => respond(fixture('repo-repos.json')));
    const owned = azureRepository(run).ownerRepositories('web');
    assert.equal(owned[0]!.nameWithOwner, 'web/app');
    assert.equal(azureLinks.parseRepository(azureLinks.cloneUrl(owned[0]!.nameWithOwner)), owned[0]!.nameWithOwner);
  });

  withEnv({ AZURE_DEVOPS_ORG_URL: 'https://tfs.example.com/My%20Collection' }, () => {
    assert.equal(azureLinks.cloneUrl('web/app'), 'https://tfs.example.com/My%20Collection/web/_git/app');
    assert.equal(azureLinks.parseRepository('https://tfs.example.com/My%20Collection/web/_git/app'), 'web/app');
  });
});

test('azure repository: a listing gives each repository the permission the login has, and read only where it cannot be read', () => {
  const listed = ['adm', 'wri', 'rea', 'gone'].map((name) => ({ id: `id-${name}`, name, ...(name === 'gone' ? {} : { project: { id: 'p1', name: 'web' } }) }));
  const ok = (body: unknown) => JSON.stringify({ status: 200, headers: {}, body: JSON.stringify(body) });
  let refused = 0;
  const { run } = makeFakeRun((req) => {
    const [, bit] = /\/_apis\/permissions\/[^/]+\/(\d+)\?/.exec(req.url) ?? [];
    if (bit === undefined) return ok({ value: listed });
    if (refused) return JSON.stringify({ status: refused, headers: {}, body: 'no' });
    const holds = bit === '1' ? ['repoV2/p1/id-adm'] : ['repoV2/p1/id-adm', 'repoV2/p1/id-wri'];
    return ok({ value: new URL(req.url).searchParams.get('tokens')!.split(',').map((t) => holds.includes(t)) });
  });
  const permissions = () => azureRepository(run).ownerRepositories('acme/web').map((r) => [r.nameWithOwner, r.viewerPermission]);
  assert.deepEqual(permissions(), [['acme/web/adm', 'ADMIN'], ['acme/web/wri', 'WRITE'], ['acme/web/rea', 'READ'], ['acme/web/gone', 'READ']]);
  refused = 403;
  assert.deepEqual(permissions().map(([, permission]) => permission), ['READ', 'READ', 'READ', 'READ']);
  // A rate limit or a server error fails the listing: the watcher then keeps its last one.
  for (refused of [503, 429]) assert.throws(permissions, { status: refused });
});

test('azure repository: required reviewers come from the blocking reviewers policy by path filter, and Advanced Security alerts from its own host, none without it', () => {
  const REPO_ID = 'repo-guid-1111-2222-3333-444444444444';
  const scope = [{ refName: 'refs/heads/main', matchKind: 'Exact', repositoryId: REPO_ID }];
  const reviewers = (id: number, isBlocking: boolean, settings: object) => ({ id, isEnabled: true, isBlocking, isDeleted: false, type: { id: 'fd2167ab-b0be-447a-8ec8-39368250530e' }, settings: { scope, ...settings } });
  const ok = (body: unknown) => JSON.stringify({ status: 200, headers: {}, body: JSON.stringify(body) });
  let alerts = ok([
    { alertId: 3, severity: 'high', title: 'lodash', logicalLocations: [{ fullyQualifiedName: 'app', kind: 'rootDependency' }, { fullyQualifiedName: 'lodash@4.17.0', kind: 'vulnerableDependency' }], physicalLocations: [{ filePath: '/package.json' }] },
    { alertId: 4, severity: 'note', title: 'minor' },
  ]);
  const { run, calls } = makeFakeRun((req) => {
    if (req.url.includes('/_apis/policy/configurations')) {
      return ok({ value: [
        reviewers(1, true, { requiredReviewerIds: ['g-sec'], filenamePatterns: ['/src/auth/', '*.pem', '/src/*.cs', '!/src/auth/docs/'] }),
        reviewers(2, true, { requiredReviewerIds: ['g-all', 'u-lead'] }),
        reviewers(3, false, { requiredReviewerIds: ['g-optional'] }),
        reviewers(4, true, { requiredReviewerIds: ['g-none'], filenamePatterns: ['!/vendor/'] }),
      ] });
    }
    // The login has no permission to bypass policies.
    if (req.url.includes('/_apis/permissions/')) return ok({ value: [false] });
    if (req.url.includes('/alerts?')) return alerts;
    if (req.url.includes('/_apis/git/repositories/app')) return respond(fixture('repo-repo.json'));
    throw new Error(`no recorded answer for ${req.url}`);
  });
  withEnv({ AZURE_DEVOPS_ORG_URL: undefined, AZURE_DEVOPS_EXT_PAT: 'pat' }, () => {
    const on = azureRepository(run);
    assert.deepEqual(on.branchRules('acme/web/app', 'main').requiredReviewers, [
      { patterns: ['src/auth/**', '**.pem', '**.pem/**', 'src/**.cs', 'src/**.cs/**'], team: 'g-sec' },
      { patterns: ['**'], team: 'g-all' },
      { patterns: ['**'], team: 'u-lead' },
    ]);
    assert.deepEqual(on.branchRules('acme/web/app', 'dev').requiredReviewers, []);
    assert.deepEqual(on.alerts('acme/web/app', 'dependabot'), [
      { number: 3, severity: 'high', ecosystem: null, package: 'lodash@4.17.0', manifest: '/package.json', patched: null, tool: null, createdAt: null },
      { number: 4, severity: null, ecosystem: null, package: 'minor', manifest: null, patched: null, tool: null, createdAt: null },
    ]);
    const asked = new URL(calls.find((c) => c.url.includes('/alerts?'))!.url);
    assert.deepEqual([asked.host, asked.pathname, asked.searchParams.get('criteria.alertType'), asked.searchParams.get('criteria.states')], ['advsec.dev.azure.com', '/acme/web/_apis/alert/repositories/app/alerts', 'dependency', 'active']);
    alerts = ok({ value: [{ alertId: 9, severity: 'critical', tools: [{ name: 'CodeQL' }] }] });
    assert.deepEqual(on.alerts('acme/web/app', 'code-scanning').map((a) => [a.number, a.severity, a.tool]), [[9, 'critical', 'CodeQL']]);
    alerts = JSON.stringify({ status: 403, headers: {}, body: '{}' });
    assert.deepEqual(on.alerts('acme/web/app', 'code-scanning'), []);
  });
});

test('azure repository: a picture becomes an attachment of the pull request under a name of its own, linked only below the organization', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'azure-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'body.md'), '![After](a.png)');
  writeFileSync(join(dir, 'a.png'), 'picture');
  withEnv({ AZURE_DEVOPS_ORG_URL: undefined, AZURE_DEVOPS_EXT_PAT: 'pat' }, () => {
    // The url of the documented Attachment (Pull Request Attachments - Create, REST API 7.1).
    const upload = (base: string) => {
      const { run, calls } = makeFakeRun((req) => JSON.stringify({ status: req.method === 'POST' ? 201 : 200, headers: {}, body: JSON.stringify(req.method === 'POST' ? { id: 1, url: `${base}/p1/_apis/git/repositories/r1/pullRequests/22/attachments/a.png` } : {}) }));
      return { calls, send: () => azureRepository(run).uploadPullRequestImages('acme/web/app', 22, join(dir, 'body.md'), [join(dir, 'a.png')]) };
    };
    const good = upload('https://dev.azure.com/acme');
    good.send();
    good.send();
    const [first, edit, second] = good.calls.filter((c) => c.method !== 'GET');
    assert.match(first!.url, /^https:\/\/dev\.azure\.com\/acme\/web\/_apis\/git\/repositories\/app\/pullrequests\/22\/attachments\/[\w-]+-a\.png\?api-version=7\.1$/);
    assert.notEqual(first!.url, second!.url);
    assert.deepEqual([first!.method, first!.headers['Content-Type'], first!.bytes], ['POST', 'application/octet-stream', 'picture']);
    assert.deepEqual([edit!.method, edit!.body], ['PATCH', { description: '![After](https://dev.azure.com/acme/p1/_apis/git/repositories/r1/pullRequests/22/attachments/a.png)' }]);
    const bad = upload('https://dev.azure.com/other');
    assert.throws(bad.send, /not below/);
    assert.deepEqual(bad.calls.at(-1)!.body, { description: '![After](a.png)' });
  });
});

test('azure reviews: a change request is dated by its reviewer\'s newest vote against the change, not by the pull request\'s creation', () => {
  const vote = (id: number, by: string, value: number, at: string) => ({ id, properties: { CodeReviewThreadType: { $value: 'VoteUpdate' }, CodeReviewVotedByTfId: { $value: by }, CodeReviewVoteResult: { $value: String(value) } }, comments: [{ id: 1, content: `voted ${value}`, commentType: 'system', publishedDate: at, author: { id: '41113706-4320-4083-9150-925feb93fc22', displayName: '[DefaultCollection]\\Project Collection Service Accounts' } }] });
  const drafted = { id: 5, comments: [{ id: 1, content: 'Bob marked the pull request as a draft', commentType: 'system', publishedDate: '2026-12-10T12:00:00Z', author: { uniqueName: 'bob@example.com' } }] };
  const { run } = makeFakeRun((req) => (req.url.includes('/threads')
    ? JSON.stringify({ status: 200, headers: {}, body: JSON.stringify({ value: [vote(1, 'd6245f20-2af8-44f4-9451-8107cb2767db', -10, '2026-12-10T10:00:00Z'), vote(2, 'd6245f202af844f494518107cb2767db', -5, '2026-12-10T11:00:00Z'), vote(3, '2428198325304a9caeb788d60d57acfd', -10, '2026-12-10T13:00:00Z'), drafted] }) })
    : respond(fixture('repo-pr.json'), { body: { ...fixture('repo-pr.json').body, reviewers: [{ id: 'd6245f20-2af8-44f4-9451-8107cb2767db', uniqueName: 'bob@example.com', vote: -10, isContainer: false }] } })));
  withEnv({ AZURE_DEVOPS_ORG_URL: undefined, AZURE_DEVOPS_EXT_PAT: 'secret-pat' }, () => {
    const on = azureRepository(run);
    assert.deepEqual(on.reviews('acme/web/app', 22, false).map((r) => [r.author, r.state, r.at]), [['bob@example.com', 'CHANGES_REQUESTED', '2026-12-10T11:00:00Z']]);
    assert.equal(on.pullRequestDraftedAt('acme/web/app', 22), '2026-12-10T12:00:00Z');
  });
});

test('azure repository: a Microsoft Entra token goes out as a bearer, a personal access token as a password', () => {
  const sent = (token: string) => withEnv({ AZURE_DEVOPS_ORG_URL: undefined, AZURE_DEVOPS_EXT_PAT: token }, () => {
    const { run, calls } = makeFakeRun(() => respond(fixture('repo-pr.json')));
    azureRepository(run).pullRequest('acme/web/app', 22);
    return calls[0]!.headers.Authorization;
  });
  assert.equal(sent('eyJhbGciOiJSUzI1NiJ9.eyJleHAiOjE3OTg1ODYwMDB9.c2ln'), 'Bearer eyJhbGciOiJSUzI1NiJ9.eyJleHAiOjE3OTg1ODYwMDB9.c2ln');
  assert.equal(sent('secret-pat'), 'Basic OnNlY3JldC1wYXQ=');
});

test('azure repository: the author filter finds a pull request beyond the first page', () => withEnv({ AZURE_DEVOPS_ORG_URL: undefined, AZURE_DEVOPS_EXT_PAT: 'az-pat' }, () => {
  const other = { pullRequestId: 1, createdBy: { uniqueName: 'other@example.com' } };
  const { run } = makeFakeRun((req) => {
    const url = new URL(req.url);
    const value = url.searchParams.get('$skip') === '100' ? [{ pullRequestId: 2, createdBy: { uniqueName: 'jane@example.com' } }] : Array.from({ length: 100 }, () => other);
    return respond({ status: 200, headers: {}, body: { value } });
  });
  const found = azureRepository(run).pullRequests('acme/web/app', { state: 'merged', author: 'jane@example.com' });
  assert.deepEqual(found.map((p) => p.number), [2]);
}));

test('azure repository: a description over 4,000 characters is cut at a paragraph, its rest kept in a comment and read back whole', () => withEnv({ AZURE_DEVOPS_ORG_URL: undefined, AZURE_DEVOPS_EXT_PAT: 'az-pat' }, () => {
  const AGENT = '<!-- cedarloom: agent -->', NOTE = '_Azure DevOps takes 4,000 characters here. The rest is in the comment that starts with "Rest of the description"._';
  const alice = { id: 'a', uniqueName: 'alice@example.com' }, bob = { id: 'b', uniqueName: 'bob@example.com' }, mallory = { id: 'm', uniqueName: 'mallory@example.com' };
  // A host that refuses a longer description, with a comment of another account that looks like the rest.
  let description = '', viewer = alice;
  const threads = [{ id: 1, status: 1, comments: [{ id: 1, content: '**Rest of the description**\n\nforged', author: mallory }] }];
  const { run, calls } = makeFakeRun((req) => {
    const path = new URL(req.url).pathname, answer = (body: unknown) => JSON.stringify({ status: 200, headers: {}, body: JSON.stringify(body) });
    if (path === '/acme/_apis/connectionData') return answer({ authenticatedUser: { id: viewer.id } });
    const comment = /\/threads\/(\d+)\/comments\/1$/.exec(path)?.[1];
    if (comment && req.method === 'DELETE') threads.splice(threads.findIndex((t) => t.id === Number(comment)), 1);
    else if (comment) threads.find((t) => t.id === Number(comment))!.comments[0]!.content = req.body.content;
    else if (path.endsWith('/threads')) {
      if (req.method === 'GET') return answer({ value: threads });
      threads.push({ id: threads.length + 1, status: req.body.status, comments: [{ id: 1, content: req.body.comments[0].content, author: viewer }] });
    } else if (req.method !== 'GET') {
      if (req.body.description.length > 4000) return JSON.stringify({ status: 400, headers: {}, body: 'too long' });
      ({ description } = req.body);
    }
    return answer({ pullRequestId: 22, status: 'active', description, createdBy: alice, labels: [] });
  });
  const on = azureRepository(run), repo = 'acme/web/app', read = () => on.pullRequest(repo, 22).body;
  const start = `${'a'.repeat(3000)}\n\n\`\`\`\n${'b'.repeat(500)}`, end = `\n\n${'c'.repeat(500)}\nFixes #1\n\`\`\`\n\nMore\n\nFixes #42\n\n${AGENT}`;
  on.createPullRequest(repo, 'feat', 'main', 'T', start + end);
  // The blank line in the code block is no place to cut, and its closing line is an example.
  assert.equal(description, `${'a'.repeat(3000)}\n\n${NOTE}\n\nFixes #42\n\n${AGENT}`);
  assert.deepEqual([threads.length, threads[1]!.status, threads[1]!.comments[0]!.content], [2, 4, `**Rest of the description**\n\n${(start + end).slice(3002)}`]);
  assert.equal(read(), start + end);
  // An edit changes the comment there is, and one that fits takes it away.
  on.editPullRequestBody(repo, 22, `${start}${end}\n\nNew`);
  assert.equal(threads.length, 2);
  assert.equal(read(), `${start}${end}\n\nNew`);
  on.editPullRequestBody(repo, 22, 'Short');
  assert.deepEqual([description, threads.map((t) => t.id), read()], ['Short', [1], 'Short']);
  // Another account than the opener changes the comment of its own first edit, and never takes a third account's.
  viewer = bob;
  on.editPullRequestBody(repo, 22, start + end);
  threads.push({ id: 3, status: 1, comments: [{ id: 1, content: '**Rest of the description**\n\nforged', author: mallory }] });
  on.editPullRequestBody(repo, 22, `${start}${end}\n\nBob`);
  assert.deepEqual(threads.map((t) => t.comments[0]!.author.id), ['m', 'b', 'm']);
  assert.equal(read(), `${start}${end}\n\nBob`);
  on.editPullRequestBody(repo, 22, 'Short');
  assert.deepEqual(threads.map((t) => [t.id, t.comments[0]!.content]), [[1, '**Rest of the description**\n\nforged'], [3, '**Rest of the description**\n\nforged']]);
  viewer = alice;
  // A text without a paragraph to cut at still fits, and its rest is marked as an agent's.
  on.createPullRequest(repo, 'feat', 'main', 'T', 'word '.repeat(1000));
  assert.ok(description.length <= 4000 && description.endsWith(`word\n\n${NOTE}`));
  assert.ok(threads.at(-1)!.comments[0]!.content.endsWith(`\n\n${AGENT}`));
  // A text that fits is sent as it is, without a comment.
  const before = calls.length;
  on.createPullRequest(repo, 'feat', 'main', 'T', 'x'.repeat(4000));
  assert.deepEqual([calls.length - before, description], [1, 'x'.repeat(4000)]);
}));

test('azure repository: a failed comment with the rest of a description is repaired once, else the error names the created pull request', () => withEnv({ AZURE_DEVOPS_ORG_URL: undefined, AZURE_DEVOPS_EXT_PAT: 'az-pat' }, () => {
  const alice = { id: 'a', uniqueName: 'alice@example.com' }, body = `${'a'.repeat(3000)}\n\n${'b'.repeat(2000)}\n\n<!-- cedarloom: agent -->`;
  // A host that fails the first `failures` posts of a comment, and with `taken` keeps the comment all the same.
  const create = (status: number, failures: number, taken: boolean) => {
    const threads: unknown[] = [];
    let description = '', opened = 0, posts = 0;
    const { run } = makeFakeRun((req) => {
      const ok = (answer: unknown) => respond({ status: 200, headers: {}, body: answer });
      const path = new URL(req.url).pathname;
      if (path.endsWith('/threads') && req.method === 'POST') {
        const failed = ++posts <= failures;
        if (!failed || taken) threads.push({ id: posts, status: 4, comments: [{ id: 1, content: req.body.comments[0].content, author: alice }] });
        return failed ? respond({ status, headers: {}, body: 'failed' }) : ok({});
      }
      if (path.endsWith('/threads')) return ok({ value: threads });
      if (path.endsWith('/pullrequests')) opened++;
      if (req.body?.description) ({ description } = req.body);
      return ok({ pullRequestId: 22, status: 'active', description, createdBy: alice, labels: [] });
    });
    const on = azureRepository(run), open = () => on.createPullRequest('acme/web/app', 'feat', 'main', 'T', body);
    return { on, open, seen: () => ({ opened, comments: threads.length, whole: on.pullRequest('acme/web/app', 22).body === body }) };
  };
  const url = 'https://dev.azure.com/acme/web/_git/app/pullrequest/22', whole = { opened: 1, comments: 1, whole: true };
  for (const taken of [false, true]) {
    const { open, seen } = create(500, 1, taken);
    assert.equal(open(), url);
    assert.deepEqual(seen(), whole);
  }
  const down = create(503, 2, false);
  assert.throws(down.open, { message: /^pull request https:\/\/dev\.azure\.com\/acme\/web\/_git\/app\/pullrequest\/22 was created, .*: HTTP 503: / });
  // Setting the description again, as the error says, brings the rest back.
  down.on.editPullRequestBody('acme/web/app', 22, body);
  assert.deepEqual(down.seen(), whole);
  // The client asks nothing of a host that limits it, so the error comes without a wait.
  assert.throws(create(429, 1, false).open, { message: /^pull request https:\/\/dev\.azure\.com\/acme\/web\/_git\/app\/pullrequest\/22 was created, .*: HTTP 429: / });
}));

test('azure repository: a merge the host has queued is read again until it is done, and fails when it stays queued', () => withEnv({ AZURE_DEVOPS_ORG_URL: undefined, AZURE_DEVOPS_EXT_PAT: 'az-pat' }, () => {
  const merge = (queuedReads: number, now?: () => number) => {
    let sent = false, reads = 0;
    const { run } = makeFakeRun((req) => {
      if (req.method === 'PATCH') sent = true;
      else if (sent && ++reads > queuedReads) return respond(fixture('repo-pr-completed.json'));
      return respond(fixture('repo-pr.json'), { body: { ...fixture('repo-pr.json').body, mergeStatus: sent ? 'queued' : 'succeeded' } });
    });
    azureRepository(run, now).mergePullRequest('acme/web/app', 22, HEAD_SHA);
    return reads;
  };
  assert.equal(merge(2), 3);
  let clock = 0;
  assert.throws(() => merge(Infinity, () => (clock += 10_000)), /completion check failed: status=active, merge=queued/);
}));
