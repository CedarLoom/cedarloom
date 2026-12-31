import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { githubIssues } from '../src/tracker/github/issues.mts';
import { pageReads, projectFacts } from '../src/tracker/github/page-reads.mts';
import { github, githubLinks } from '../src/tracker/github/repository.mts';
import { AGENT_LINE } from '@cedarloom/shared/thread';

// Runs fn with GH_HOST set to host, or unset without one.
const onHost = (host, fn) => {
  const before = process.env.GH_HOST;
  if (host === undefined) delete process.env.GH_HOST;
  else process.env.GH_HOST = host;
  try { return fn(); } finally {
    if (before === undefined) delete process.env.GH_HOST;
    else process.env.GH_HOST = before;
  }
};

test('github links: the owner/repo of a remote URL on gh\'s host as gh reads it', () => {
  for (const [url, repo, host] of [
    ['https://github.com/owner/repo.git', 'owner/repo'],
    ['https://user:token@www.github.com:443/owner/repo/', 'owner/repo'],
    ['ssh://git@github.com/owner/repo', 'owner/repo'],
    ['git+https://github.com/owner/repo', 'owner/repo'],
    ['git@github.com:owner/repo.git', 'owner/repo'],
    ['github.com-work:owner/re.po', 'owner/re.po'],
    ['git@github.com:/owner/repo', 'owner/repo'],
    ['https://ghe.example.com/owner/repo', 'owner/repo', 'ghe.example.com'],
    ['https://www.ghe.example.com/owner/repo.git', 'owner/repo', 'www.ghe.example.com'],
    ['https://github.com/owner/repo', 'owner/repo', 'www.github.com'],
    ['https://ghe.example.com/owner/repo', undefined],
    ['git@gitlab.com:owner/repo.git', undefined],
    ['https://evil.example#@github.com/owner/repo', undefined],
    ['https://github.com/group/sub/repo.git', undefined],
    ['/srv/git/owner/repo.git', undefined],
    ['file:///srv/owner/repo', undefined],
    ['C:\\git\\owner\\repo', undefined],
    ['https://github.com/owner', undefined],
  ]) assert.equal(onHost(host, () => githubLinks.parseRepository(url)), repo, url);
});

test('github links: an issue, pull request or run link names its repository and number only on gh\'s host', () => {
  for (const [url, found, host] of [
    ['https://github.com/owner/repo/issues/12', { repo: 'owner/repo', kind: 'issue', number: 12 }],
    ['https://github.com/owner/repo/pull/7', { repo: 'owner/repo', kind: 'pullRequest', number: 7 }],
    ['https://ghe.example.com/owner/repo/pull/7', { repo: 'owner/repo', kind: 'pullRequest', number: 7 }, 'ghe.example.com'],
    ['https://ghe.example.com/owner/repo/pull/7', undefined],
    ['https://github.com/owner/repo/issues/12', { repo: 'owner/repo', kind: 'issue', number: 12 }, 'www.github.com'],
    ['https://github.com/owner/repo/actions/runs/8/job/81', { repo: 'owner/repo', kind: 'run', number: 8 }],
    ['https://github.com/owner/repo/pull/7/files', undefined],
    ['https://github.com/owner/repo/pull/0', undefined],
    ['https://github.com/group/sub/repo/issues/3', undefined],
    ['http://github.com/owner/repo/issues/3', undefined],
    ['https://evil.example\\.github.com/owner/repo/pull/1', undefined],
    ['https://user@www.github.com/owner/repo/pull/1', undefined],
  ]) assert.deepEqual(onHost(host, () => githubLinks.parseWebUrl(url)), found, url);
});

test('github rulesets: a ruleset deleted between the list and its read is left out, and any other failed read throws', () => {
  const RULESET = { target: 'tag', active: true, bypassed: false, include: ['~ALL'], exclude: [], rules: ['deletion'] };
  const failing = (stderr) => (args) => {
    if (args.join(' ').startsWith('api --paginate repos/o/r/rulesets')) return '1\n2\n';
    if (args[1] === 'repos/o/r/rulesets/1') return JSON.stringify(RULESET);
    throw Object.assign(new Error('gh failed'), { stderr });
  };
  assert.deepEqual(github(failing('gh: Not Found (HTTP 404)')).rulesets('o/r'), [RULESET]);
  assert.throws(() => github(failing('gh: Server Error (HTTP 500)')).rulesets('o/r'), /gh failed/);
});

test('github pullRequests, reviewThreads and issues: app/<slug> uses --app, users keep --author, and GraphQL Bot actors get [bot]', () => {
  const seen = [];
  const thread = (id, newest) => ({
    id, isResolved: false, isOutdated: false, path: 'a.mts', line: 1, originalLine: 1,
    comments: { nodes: [{ fullDatabaseId: '10', author: { __typename: 'Bot', login: 'rabbit' }, url: 'u', body: 'nit' }] },
    newest: { totalCount: 2, nodes: [newest] },
  });
  const sample = {
    data: {
      repository: {
        pullRequest: {
          reviewThreads: {
            nodes: [
              thread('T1', { author: { __typename: 'Bot', login: 'cedar-app' }, body: `Fixed.\n${AGENT_LINE}` }),
              thread('T2', { author: null, body: `Fixed.\n${AGENT_LINE}` }),
              thread('T3', { author: { __typename: 'User', login: 'me' }, body: `Fixed.\n${AGENT_LINE}` }),
              thread('T4', { author: { __typename: 'Bot', login: 'cedar-app' }, body: 'Plain reply without marker' }),
            ],
          },
        },
      },
    },
  };
  let jqRan = false;
  const repo = github((args) => {
    seen.push(args);
    if (args[0] === 'pr') return '[]';
    const query = args[args.indexOf('-f') + 1];
    const jq = args[args.indexOf('--jq') + 1];
    assert.match(query, /newest: comments\(last: 1\) \{ totalCount nodes \{ author \{ __typename login \} body \} \}/);
    const jqRun = spawnSync('jq', ['-c', jq], { input: JSON.stringify(sample), encoding: 'utf8', timeout: 10_000, killSignal: 'SIGKILL', windowsHide: true });
    if (jqRun.error?.code === 'ENOENT') {
      assert.match(jq, /\$r\.nodes\[0\]\.author\.__typename == "Bot"/);
      assert.match(jq, /\$r\.nodes\[0\]\.author\.login \/\/ null/);
      return '';
    }
    assert.equal(jqRun.status, 0, jqRun.stderr);
    jqRan = true;
    return jqRun.stdout;
  });
  repo.pullRequests('o/r', { state: 'open', author: '@me', limit: 1000 });
  repo.pullRequests('o/r', { state: 'open', author: 'app/cedar-app', limit: 1000 });
  assert.deepEqual(seen[0].slice(0, 8), ['pr', 'list', '-R', 'o/r', '--state', 'open', '--author', '@me']);
  assert.deepEqual(seen[1].slice(0, 8), ['pr', 'list', '-R', 'o/r', '--state', 'open', '--app', 'cedar-app']);
  const threads = repo.unresolvedThreads('o/r', 7);
  if (jqRan) {
    assert.deepEqual(threads.map((t) => [t.id, t.answeredBy]), [
      ['T1', 'cedar-app[bot]'],
      ['T2', null],
      ['T3', 'me'],
      ['T4', null],
    ]);
  }

  // GitHub issues GraphQL labelled() distinguishes Bot actors from User logins of the same name.
  let labelledQuery = '';
  const issues = githubIssues((args) => {
    labelledQuery = args[args.indexOf('-f') + 1] ?? '';
    return JSON.stringify({
      data: {
        t0: {
          issueOrPullRequest: {
            labels: { nodes: [{ name: 'cl:uncapped' }] },
            timelineItems: {
              nodes: [
                { createdAt: '2026-12-01T10:00:00Z', label: { name: 'cl:uncapped', updatedAt: '2026-12-01T10:00:00Z' }, actor: { __typename: 'Bot', login: 'alice' } },
                { createdAt: '2026-12-01T10:01:00Z', label: { name: 'cl:uncapped', updatedAt: '2026-12-01T10:01:00Z' }, actor: { __typename: 'User', login: 'alice' } },
                { createdAt: '2026-12-01T10:02:00Z', label: { name: 'cl:uncapped', updatedAt: '2026-12-01T10:02:00Z' }, actor: null },
              ],
            },
          },
        },
      },
    });
  });
  const [labeled] = issues.labelled([{ repo: 'o/r', number: 1 }]);
  assert.match(labelledQuery, /actor \{ __typename login \}/);
  assert.deepEqual(labeled.added.map((e) => e.actor), ['alice[bot]', 'alice', null]);
});

// A conditional read's answer as gh api -i prints it, without an ETag: its status line, then the page length and one JSON line per item.
const answer = (items, length = items.length) => `HTTP/2.0 200 OK\n\n${length}\n${items.map((i) => JSON.stringify(i)).join('\n')}`;
const refused = (text) => Object.assign(new Error(text), { stderr: `gh: ${text}` });
// A github provider whose gh answers each REST path from paths: a value is the jq output (a list of items, or one object), an Error is thrown.
const rulesHost = (paths) => github((args) => {
  const url = args.find((a) => a.startsWith('repos/')).replace(/[?&]per_page=100$/, '');
  const at = paths[url];
  if (at === undefined) throw new Error(`unexpected ${url}`);
  if (at instanceof Error) throw at;
  return Array.isArray(at) ? answer(at) : answer([at], Object.keys(at).length);
});

test('github mergeQueue: the queue the base requires, whether the pull request is in it, and the queue\'s last removal of it with its reason, time and merge group', () => {
  // GitHub's GraphQL shapes (https://docs.github.com/en/graphql/reference/objects#pullrequest, #removedfrommergequeueevent).
  const read = (pullRequest) => github((args) => {
    const jq = spawnSync('jq', ['-r', args[args.indexOf('--jq') + 1]], { input: JSON.stringify({ data: { repository: { pullRequest } } }), encoding: 'utf8', timeout: 10_000, killSignal: 'SIGKILL', windowsHide: true });
    assert.equal(jq.status, 0, jq.stderr);
    return jq.stdout.trim();
  }).mergeQueue('o/r', 7);
  const removal = { reason: 'failed_checks', createdAt: '2026-12-22T17:28:03Z', beforeCommit: { oid: 'd'.repeat(40) } };
  assert.deepEqual(read({ isMergeQueueEnabled: true, isInMergeQueue: false, timelineItems: { nodes: [removal] } }), { required: true, queued: false, removed: { reason: 'failed_checks', at: '2026-12-22T17:28:03Z', commit: 'd'.repeat(40) } });
  assert.deepEqual(read({ isMergeQueueEnabled: true, isInMergeQueue: true, timelineItems: { nodes: [removal] } }), { required: true, queued: true, removed: null });
  assert.deepEqual(read({ isMergeQueueEnabled: false, isInMergeQueue: false, timelineItems: { nodes: [] } }), { required: false, queued: false, removed: null });
  // A reply with no third line gives no removal.
  assert.deepEqual(github(() => 'true\nfalse\n').mergeQueue('o/r', 7), { required: true, queued: false, removed: null });
});

test('github branchRules: maps each ruleset rule, counts the rules of a ruleset the identity may bypass and names it, leaves out one it is exempt from, and counts one it may not read', () => {
  // GitHub's documented rule shapes (https://docs.github.com/en/rest/repos/rules#get-rules-for-a-branch).
  const rules = [
    { type: 'pull_request', ruleset_id: 1, parameters: { required_approving_review_count: 1, required_review_thread_resolution: false, allowed_merge_methods: ['squash', 'merge'], required_reviewers: [{ file_patterns: ['docs/**'], reviewer: { id: 9, type: 'Team' } }] } },
    { type: 'pull_request', ruleset_id: 1, parameters: { required_approving_review_count: 2, required_review_thread_resolution: true, require_code_owner_review: true, require_last_push_approval: true, allowed_merge_methods: ['squash'] } },
    { type: 'required_status_checks', ruleset_id: 1, parameters: { strict_required_status_checks_policy: true, required_status_checks: [{ context: 'ci', integration_id: -1 }, { context: 'lint', integration_id: 15368 }] } },
    { type: 'deletion', ruleset_id: 1 },
    { type: 'non_fast_forward', ruleset_id: 1 },
    { type: 'required_linear_history', ruleset_id: 1 },
    { type: 'commit_message_pattern', ruleset_id: 1, parameters: { name: 'cc', operator: 'regex', pattern: '^(feat|fix)', negate: false } },
    { type: 'branch_name_pattern', ruleset_id: 1, parameters: { operator: 'starts_with', pattern: 'tmp/', negate: true } },
    { type: 'file_extension_restriction', ruleset_id: 1, parameters: { restricted_file_extensions: ['.exe'] } },
    { type: 'max_file_size', ruleset_id: 1, parameters: { max_file_size: 2 } },
    { type: 'code_scanning', ruleset_id: 1, parameters: {} },
    { type: 'merge_queue', ruleset_id: 1, parameters: { merge_method: 'SQUASH', grouping_strategy: 'ALLGREEN', max_entries_to_merge: 5, check_response_timeout_minutes: 60 } },
    { type: 'required_signatures', ruleset_id: 7 },
    { type: 'required_status_checks', ruleset_id: 7, parameters: { required_status_checks: [{ context: 'sign' }] } },
    { type: 'pull_request', ruleset_id: 7, parameters: { required_approving_review_count: 5, dismiss_stale_reviews_on_push: true, required_reviewers: [{ file_patterns: ['*.key'], reviewer: { id: 3, type: 'Team' } }] } },
    { type: 'file_path_restriction', ruleset_id: 8, parameters: { restricted_file_paths: ['secrets/**'] } },
    { type: 'max_file_path_length', ruleset_id: 9, parameters: { max_file_path_length: 40 } },
  ];
  const rulesOf = rulesHost({
    'repos/o/r/rules/branches/release%2F1': rules,
    'repos/o/r/rulesets/1': { name: 'main', bypass: 'never' },
    'repos/o/r/rulesets/7': { name: 'signing', bypass: 'always' },
    'repos/o/r/rulesets/9': { name: 'paths', bypass: 'exempt' },
    'repos/o/r/rulesets/8': refused('Resource not accessible by integration (HTTP 403)'),
    'repos/o/r/branches/release%2F1': { protected: false, checks: {} },
  }).branchRules('o/r', 'release/1');
  assert.deepEqual(rulesOf, {
    signedCommits: true, linearHistory: true, mergeMethods: ['squash'], requiredChecks: ['ci', 'lint', 'sign'], upToDate: true, approvals: 5, codeOwners: true, lastPushApproval: true, staleApprovals: true,
    resolvedThreads: true, requiredReviewers: [{ patterns: ['docs/**'], team: 9 }, { patterns: ['*.key'], team: 3 }], commitPattern: [{ operator: 'regex', pattern: '^(feat|fix)', negate: false }],
    branchPattern: [{ operator: 'starts_with', pattern: 'tmp/', negate: true }], pathLimits: { paths: ['secrets/**'], extensions: ['.exe'], maxPathLength: null, maxFileSize: 2097152 }, queue: { kind: 'queue', method: 'squash', groupSize: 5, timeoutMinutes: 60 },
    noDeletion: true, noForcePush: true, bypassed: ['signing'], bypassable: ['signedCommits', 'requiredChecks', 'approvals', 'staleApprovals', 'requiredReviewers'], other: ['code_scanning'], unread: [], bound: [{ check: 'lint', app: 15368 }],
  });
});

test('github branchRules classic protection: its rules join the rulesets, its checks count unless enforcement is off, and a protection the identity may not read is named unread', () => {
  const ruleset = [{ type: 'required_status_checks', ruleset_id: 1, parameters: { required_status_checks: [{ context: 'ci' }, { context: 'lint' }] } }];
  // GitHub's branch protection (https://docs.github.com/en/rest/branches/branch-protection#get-branch-protection).
  const protection = { required_signatures: { enabled: true }, allow_force_pushes: { enabled: false }, allow_deletions: { enabled: true }, required_pull_request_reviews: { required_approving_review_count: 1 }, required_conversation_resolution: { enabled: true }, required_status_checks: { strict: true } };
  const read = (checks, classic) => rulesHost({
    'repos/o/r/rules/branches/main': ruleset,
    'repos/o/r/rulesets/1': { name: 'main', bypass: 'never' },
    'repos/o/r/branches/main': { protected: true, checks },
    'repos/o/r/branches/main/protection': classic,
  }).branchRules('o/r', 'main');
  const both = read({ enforcement_level: 'non_admins', contexts: ['lint', 'build (ubuntu-latest)'] }, protection);
  assert.deepEqual([both.requiredChecks, both.signedCommits, both.noForcePush, both.noDeletion, both.approvals, both.resolvedThreads, both.upToDate, both.unread], [['ci', 'lint', 'build (ubuntu-latest)'], true, true, false, 1, true, true, []]);
  assert.deepEqual(read({ enforcement_level: 'off', contexts: ['build (ubuntu-latest)'] }, protection).requiredChecks, ['ci', 'lint']);
  // A classic check binds to its app_id; -1 and null take any source, and enforcement off binds none.
  const checks = [{ context: 'build', app_id: 15368 }, { context: 'lint', app_id: -1 }, { context: 'docs', app_id: null }];
  assert.deepEqual(read({ enforcement_level: 'everyone', contexts: ['build', 'lint', 'docs'], checks }, protection).bound, [{ check: 'build', app: 15368 }]);
  assert.deepEqual(read({ enforcement_level: 'off', contexts: ['build'], checks }, protection).bound, []);
  const hidden = read({ contexts: ['build'] }, refused('Resource not accessible by integration (HTTP 403)'));
  assert.deepEqual([hidden.requiredChecks, hidden.signedCommits, hidden.unread], [['ci', 'lint', 'build'], false, ['classic branch protection']]);
  assert.deepEqual(read({}, refused('Branch not protected (HTTP 404)')).unread, []);
  assert.throws(() => read({}, refused('Server Error (HTTP 500)')), /HTTP 500/);
});

test('github branchRules: a read with the answers of an earlier one asks by their ETags, and an unchanged answer counts again', () => {
  const sent = [];
  const answer = (args) => {
    const path = args.find((a) => a.startsWith('repos/')), etag = args.find((a) => a.startsWith('If-None-Match: '));
    sent.push(etag);
    if (etag) throw Object.assign(new Error('gh'), { stdout: 'HTTP/2.0 304 Not Modified\r\n\r\n', stderr: '' });
    const items = path.includes('/rules/branches/') ? [{ type: 'required_signatures' }] : [{ protected: false, checks: {} }];
    return `HTTP/2.0 200 OK\r\nEtag: W/"${path.includes('/rules/') ? 'rules' : 'branch'}"\r\n\r\n1\n${items.map((i) => JSON.stringify(i)).join('\n')}\n`;
  };
  const etags = new Map();
  assert.equal(github(answer).branchRules('o/etag', 'main', etags).signedCommits, true);
  // Another process starts with what the first one kept.
  assert.equal(github(answer).branchRules('o/etag', 'main', new Map(etags)).signedCommits, true);
  assert.deepEqual(sent, [undefined, undefined, 'If-None-Match: W/"rules"', 'If-None-Match: W/"branch"']);
});

test('github branchRules: a push rule with files it lets through is named as one without a field, so no check blocks those files', () => {
  const rule = (ignored) => rulesHost({ 'repos/o/r/rules/branches/main': [{ type: 'file_path_restriction', parameters: { restricted_file_paths: ['**/*.jar'], ignored_file_paths: ignored } }], 'repos/o/r/branches/main': { protected: false, checks: {} } }).branchRules('o/r', 'main');
  const some = rule(['**/gradle/wrapper/*.jar']), none = rule([]);
  assert.deepEqual([some.pathLimits.paths, some.other], [[], ['file_path_restriction with ignored_file_paths']]);
  assert.deepEqual([none.pathLimits.paths, none.other], [['**/*.jar'], []]);
});

test('github branchRules of a branch GitHub does not have yet: its rulesets hold, and classic branch protection is named unread', () => {
  const fresh = (answer) => rulesHost({ 'repos/o/r/rules/branches/feat': [{ type: 'required_signatures', ruleset_id: 1 }], 'repos/o/r/rulesets/1': { name: 'all', bypass: 'never' }, 'repos/o/r/branches/feat': answer }).branchRules('o/r', 'feat');
  const rules = fresh(refused('gh: Branch not found (HTTP 404)'));
  assert.deepEqual([rules.signedCommits, rules.unread], [true, ['classic branch protection of a branch the host does not have yet']]);
  assert.throws(() => fresh(refused('gh: Not Found (HTTP 404)')), /HTTP 404/);
});

test('github permission: URL-encodes valid logins, maps missing-user 404 to none, rethrows other errors, and rejects unsafe logins without calling gh', () => {
  const seen = [];
  const encoded = github((args) => {
    seen.push(args[1]);
    return JSON.stringify({ permission: 'write' });
  });
  assert.equal(encoded.permission('o/r', 'alice@example.com'), 'write');
  assert.equal(encoded.permission('o/r', 'alice+dev@example.com'), 'write');
  assert.equal(encoded.permission('o/r', 'marcel.amirault'), 'write');
  assert.deepEqual(seen, [
    'repos/o/r/collaborators/alice%40example.com/permission',
    'repos/o/r/collaborators/alice%2Bdev%40example.com/permission',
    'repos/o/r/collaborators/marcel.amirault/permission',
  ]);

  const failing = (stderr) => github(() => { throw Object.assign(new Error('gh failed'), { stderr }); });
  assert.equal(failing('gh: alice@example.com is not a user (HTTP 404)').permission('o/r', 'alice@example.com'), 'none');
  assert.throws(() => failing('gh: Not Found (HTTP 404)').permission('o/r', 'alice'), /gh failed/);
  assert.throws(() => failing('gh: Server Error (HTTP 500)').permission('o/r', 'alice'), /gh failed/);

  const refusing = github((args) => { throw new Error(`unexpected gh call: ${args.join(' ')}`); });
  for (const bad of ['', '.', '..', '../admin', 'alice?x=1', 'alice#y', 'alice%2f', 'alice\n', '-flag']) {
    assert.equal(refusing.permission('o/r', bad), 'none', JSON.stringify(bad));
  }
});

test('github stacks: a pull request joins the stack of the one below it, or makes one with it', () => {
  for (const [listed, path, body] of [
    [[], 'repos/o/r/stacks', { pull_requests: [4, 5] }],
    [[{ number: 7, open: false, pull_requests: [] }, { number: 8, open: true, pull_requests: [{ number: 4 }] }], 'repos/o/r/stacks/8/add', { pull_requests: [5] }],
  ]) {
    const calls = [];
    github((args, input) => { calls.push({ args, input }); return calls.length === 1 ? JSON.stringify(listed) : '{}'; }).stackPullRequest('o/r', 4, 5);
    assert.deepEqual(calls[0].args.slice(0, 2), ['api', 'repos/o/r/stacks?pull_request=4']);
    assert.deepEqual(calls[1].args.slice(0, 4), ['api', '-X', 'POST', path]);
    assert.deepEqual(JSON.parse(calls[1].input), body);
  }
  // Already in the stack: nothing to send.
  const again = [];
  github((args) => { again.push(args); return JSON.stringify([{ number: 8, open: true, pull_requests: [{ number: 4 }, { number: 5 }] }]); }).stackPullRequest('o/r', 4, 5);
  assert.equal(again.length, 1);
});

test('github stacks: the asynchronous merge pins the head, reads a pending result and tells merged, queued, pending or failed', () => {
  let queue = false;
  const merge = (...answers) => {
    const calls = [];
    const repo = github((args) => {
      if (args.join(' ').includes('isMergeQueueEnabled')) return `${queue}\nfalse\nnull\n`;
      calls.push(args);
      const answer = answers.shift();
      if (answer instanceof Error) throw answer;
      return JSON.stringify(answer);
    });
    return { calls, result: () => repo.mergeStack('o/r', 5, 'a'.repeat(40)) };
  };
  const direct = merge({ status: 'merged', details: { message: 'x', sha: 'b' } });
  assert.equal(direct.result(), 'merged');
  assert.deepEqual(direct.calls[0].slice(0, 4), ['api', 'repos/o/r/pulls/5/merge-async', '-H', 'X-GitHub-Api-Version: 2026-03-10']);
  assert.ok(direct.calls[0].join(' ').includes(`-f sha=${'a'.repeat(40)} -f merge_method=squash -f merge_action=default`));
  // A base with a merge queue takes the pinned head, but no merge method.
  queue = true;
  const enqueued = merge({ status: 'enqueued', details: { message: 'queued' } });
  assert.equal(enqueued.result(), 'queued');
  assert.deepEqual(enqueued.calls[0].slice(4), ['-X', 'PUT', '-f', `sha=${'a'.repeat(40)}`, '-f', 'merge_action=merge_queue']);
  assert.throws(merge(Object.assign(new Error('gh failed'), { stderr: 'gh: the head moved (HTTP 422)' })).result, /gh failed/);
  queue = false;
  const slow = merge({ status: 'pending', details: { uuid: 'u1' } }, { status: 'merged', details: { sha: 'b' } });
  assert.equal(slow.result(), 'merged');
  assert.equal(slow.calls[1][1], 'repos/o/r/pulls/5/merge-async/u1');
  assert.equal(merge(Object.assign(new Error('gh failed'), { stderr: 'gh: Conflict (HTTP 409)' })).result(), 'pending');
  assert.throws(merge({ status: 'pending', details: { uuid: 'u1' } }, { status: 'failed', details: { message: 'not linear' } }).result, /merge of #5 failed: not linear/);
  assert.throws(merge(Object.assign(new Error('gh failed'), { stderr: 'gh: Forbidden (HTTP 403)' })).result, /gh failed/);
});

test('github stoppedJobs: the annotations tell a job no runner took, one a person has to change something for and one a person cancelled, and a job that ran a step is no lost one', () => {
  const said = (jobs) => github((args) => {
    const id = /check-runs\/(\d+)\/annotations/.exec(args.join(' '))?.[1];
    return id ? JSON.stringify(jobs[Number(id)].says) : jobs.map((job, i) => JSON.stringify({ id: i, name: `job-${i}`, labels: ['macos-latest'], endedAt: '2026-12-22T18:00:00Z', ran: false, ...job })).join('\n');
  }).stoppedJobs('o/r', 41);
  const LOST = 'The job was not acquired by Runner of type hosted even after multiple attempts';
  const at = '2026-12-22T18:00:00Z';
  assert.deepEqual(said([
    { says: LOST },
    { says: 'The job was not started because recent account payments have failed or your spending limit needs to be increased.' },
    { says: LOST, ran: true },
    { says: 'Process completed with exit code 1.' },
  ]), [
    { name: 'job-0', endedAt: at, by: 'runner', why: 'no macos-latest runner was free' },
    { name: 'job-1', endedAt: at, by: 'blocked', why: 'GitHub refused to start it, for billing or a policy: its page gives the reason' },
  ]);
  assert.deepEqual(said([{ says: 'The run was canceled by @octocat.', ran: true }, { says: 'The run was canceled by @octocat.' }]), [
    { name: 'job-0', endedAt: at, by: 'person', why: 'its run was cancelled on request' },
    { name: 'job-1', endedAt: at, by: 'person', why: 'its run was cancelled on request' },
  ]);
  assert.deepEqual(said([{ says: LOST }, { says: "Canceling since a higher priority waiting request for 'ci' exists" }]), []);
  assert.deepEqual(said([{ says: LOST }, { says: 'The strategy configuration was canceled because "job-0" failed', ran: true }]).map((j) => j.by), ['runner', 'matrix']);
  assert.deepEqual(said([{ says: LOST, labels: ['x`@octocat`\n<b>'] }])[0].why, 'no xoctocatb runner was free');
});

test('github origins: issues and pull requests in one request; one that is gone or whose labels were not read is left out, a deleted account is null, and no answer throws', () => {
  const raw = (author: object | null) => ({ title: 'A', body: 'B', authorAssociation: 'NONE', author, labels: { nodes: [{ name: 'cl:p1' }] } });
  const calls: string[][] = [];
  // gh exits 1 for the alias that failed and prints the others.
  const read = githubIssues((args) => {
    calls.push(args);
    throw Object.assign(new Error('gh'), { status: 1, stderr: 'gh: Could not resolve', stdout: JSON.stringify({ data: { repository: { i1: raw({ __typename: 'User', login: 'ada' }), i2: raw({ __typename: 'Bot', login: 'renovate' }), i3: raw(null), i4: null, i5: { ...raw(null), labels: null } } } }) });
  }).origins('o/r', [1, 2, 3, 4, 5]);
  const shown = (author: string | null, bot: boolean) => ({ title: 'A', author, association: 'NONE', bot, labels: ['cl:p1'], body: 'B' });
  assert.deepEqual([...read], [[1, shown('ada', false)], [2, shown('renovate[bot]', true)], [3, shown(null, false)]]);
  assert.equal(calls.length, 1);
  assert.throws(() => githubIssues(() => { throw Object.assign(new Error('gh'), { status: 1, stderr: 'gh: HTTP 502', stdout: '' }); }).origins('o/r', [1]), /HTTP 502/);
});

test('github alert fixes: Dependabot is on, or off where it is paused, disabled or a 404 answers an admin, and any other failed read throws; what it did for each open alert', () => {
  const failed = (text) => { throw Object.assign(new Error('gh failed'), { stderr: text }); };
  const on = (answer, permission = 'ADMIN') => github((args) => (args[0] === 'repo' ? `${permission}\n` : args[1] === 'repos/o/r/automated-security-fixes' ? answer() : failed('HTTP 500')));
  for (const [answer, tool] of [['{"enabled":true,"paused":false}', 'on'], ['{"enabled":true,"paused":true}', 'off'], ['{"enabled":false,"paused":false}', 'off']]) assert.equal(on(() => answer).alertTool('o/r'), tool, answer);
  assert.equal(on(() => failed('gh: Not Found (HTTP 404)')).alertTool('o/r'), 'off');
  // One who is no admin gets the same 404 where the tool is on.
  assert.throws(() => on(() => failed('gh: Not Found (HTTP 404)'), 'WRITE').alertTool('o/r'), /gh failed/);
  assert.throws(() => on(() => failed('gh: Forbidden (HTTP 403)')).alertTool('o/r'), /gh failed/);
  const nodes = [
    { number: 1, dependabotUpdate: null },
    { number: 2, dependabotUpdate: { error: { errorType: 'security_update_not_possible' }, pullRequest: null } },
    { number: 3, dependabotUpdate: { error: null, pullRequest: { number: 9, state: 'CLOSED', closedAt: '2026-12-20T00:00:00Z' } } },
  ];
  assert.deepEqual(github(() => nodes.map((n) => JSON.stringify(n)).join('\n')).alertUpdates('o/r'), {
    1: { error: null, pr: null },
    2: { error: 'security_update_not_possible', pr: null },
    3: { error: null, pr: { number: 9, state: 'closed', closedAt: '2026-12-20T00:00:00Z' } },
  });
});

test('github repositorySettings: a 404 is a switch that is off for an admin alone, and what the login may not read is null', () => {
  const failed = (stderr) => { throw Object.assign(new Error('gh failed'), { stderr }); };
  const settings = (repository, rest) => github((args) => {
    if (args[1] === 'repos/o/r') return JSON.stringify(repository);
    const answer = Object.entries(rest).find(([path]) => args[1] === path)?.[1] ?? 'gh: Not Found (HTTP 404)';
    return answer.startsWith('gh: ') ? failed(answer) : answer;
  }).repositorySettings('o/r');
  const admin = { admin: true, org: 'o', autoMerge: false, deletes: true, security: { secret_scanning: { status: 'enabled' }, secret_scanning_push_protection: { status: 'disabled' } } };
  // The second page of environments holds one without limits. The plan's answer lacks dependabot_security_updates; an answer without a body is a switch that is on.
  assert.deepEqual(settings(admin, { 'repos/o/r/vulnerability-alerts': '', 'repos/o/r/actions/permissions': '[true]\n', 'repos/o/r/environments?per_page=100': '[true]\n[false]\n', 'orgs/o': '[null]\n' }), {
    immutableReleases: false, autoMerge: false, deleteMergedBranches: true, dependencyAlerts: true, dependencyUpdates: 'plan', secretScanning: true, pushProtection: false, pinnedActions: true, limitedEnvironments: false, keptIssues: null,
  });
  assert.deepEqual(settings({ admin: false, org: null, autoMerge: null, deletes: null, security: null }, { 'repos/o/r/actions/permissions': 'gh: Forbidden (HTTP 403)', 'repos/o/r/environments?per_page=100': '[]\n' }), {
    immutableReleases: null, autoMerge: null, deleteMergedBranches: null, dependencyAlerts: null, dependencyUpdates: null, secretScanning: null, pushProtection: null, pinnedActions: null,
  });
  assert.throws(() => settings(admin, { 'orgs/o': 'gh: Server Error (HTTP 500)' }), /gh failed/);
  assert.throws(() => github(() => '\n').repositorySettings('o/r'), /^Error: GitHub gave an empty answer for the repository o\/r$/);
});

test('github openPullRequests: each listed pull request has the paths of its first files and their count', () => {
  const pull = { number: 1, author: null, labels: { nodes: [] }, reviewDecision: null, commits: { nodes: [] }, changedFiles: 101, files: { nodes: [{ path: 'src/a.ts' }] } };
  const [open] = github(() => JSON.stringify({ data: { r0: { pullRequests: { totalCount: 1, nodes: [pull] }, defaultBranchRef: null } } })).openPullRequests([{ repo: 'o/r', list: 5 }]);
  assert.deepEqual([open.prs[0].files, open.prs[0].changedFiles], [[{ path: 'src/a.ts' }], 101]);
});

test('github project facts: a release, a default branch or a comparison GitHub failed to read is left out of the page reads and refused on its own, and an answer without errors keeps them', () => {
  const data = { r0: { nameWithOwner: 'o/r', latestRelease: null, defaultBranchRef: { name: 'main', target: null }, refs: { nodes: [] }, file: null } };
  const answer = (path) => () => { if (!path.length) return JSON.stringify({ data }); throw Object.assign(new Error('gh: exit 1'), { stdout: JSON.stringify({ data, errors: [{ path: ['r0', ...path] }] }) }); };
  const facts = (...path) => pageReads(answer(path), [{ repo: 'o/r', labels: [], items: [], pulls: [], comments: [], facts: true }])[0].facts;
  assert.deepEqual(facts(), { release: null, unreleased: null, defaultBranch: 'main', checks: null });
  for (const path of [['latestRelease'], ['defaultBranchRef', 'target', 'statusCheckRollup'], ['refs', 'nodes', 0, 'compare']]) {
    assert.equal(facts(...path), undefined, path.join('.'));
    assert.throws(() => projectFacts(answer(path), ['o/r']), /o\/r: GitHub gave an error/, path.join('.'));
  }
  assert.deepEqual(projectFacts(answer([]), ['o/r']), [facts()]);
  assert.notEqual(facts('file'), undefined);
});

test('github refs in a path: a branch name with # or % is encoded and its slashes stay, for a branch head and a compare', () => {
  const paths: string[] = [];
  const repo = github((args) => { paths.push(args[1]); return args[1].includes('matching-refs') ? JSON.stringify([{ ref: 'refs/heads/fix/#12-50%', object: { sha: 'abc' } }]) : 'null'; });
  assert.equal(repo.branchHead('o/r', 'fix/#12-50%'), 'abc');
  repo.compareStatus('o/r', 'fix/#12-50%', 'ada:fix/a#b', true);
  repo.comparedFiles('o/r', 'a'.repeat(40), 'fix/#12-50%');
  assert.deepEqual(paths, [
    'repos/o/r/git/matching-refs/heads/fix/%2312-50%25',
    'repos/o/r/compare/fix/%2312-50%25...ada%3Afix/a%23b?per_page=1',
    `repos/o/r/compare/${'a'.repeat(40)}...fix/%2312-50%25`,
  ]);
});

test('github rule offers: a branch or tag rule is a ruleset of its own, and a moving tag such as v1 stays free', () => {
  const on = github(() => { throw new Error('no call'); }), at = { branch: 'main', tag: 'v1.20.3' };
  assert.deepEqual(on.ruleOffer('o/r', 'force', at), { change: { method: 'POST', path: 'repos/o/r/rulesets', body: { name: 'CedarLoom: no force push', target: 'branch', enforcement: 'active', bypass_actors: [], conditions: { ref_name: { include: ['~DEFAULT_BRANCH'], exclude: [] } }, rules: [{ type: 'non_fast_forward' }] } } });
  const body = (rule, target) => (on.ruleOffer('o/r', rule, target) as { change: { body: Record<string, unknown> } }).change.body;
  assert.deepEqual([body('tagUpdate', at)['conditions'], body('tagUpdate', at)['rules']], [{ ref_name: { include: ['refs/tags/v*.*.*'], exclude: [] } }, [{ type: 'update' }]]);
  assert.deepEqual(body('checks', { ...at, check: { name: 'test', app: 9 } })['rules'], [{ type: 'required_status_checks', parameters: { strict_required_status_checks_policy: false, required_status_checks: [{ context: 'test', integration_id: 9 }] } }]);
  assert.deepEqual(body('pushProtection', at), { security_and_analysis: { secret_scanning_push_protection: { status: 'enabled' } } });
  assert.ok('why' in on.ruleOffer('o/r', 'tagUpdate', { branch: 'main', tag: null }));
});

test('github rule offers: the rule on creating release tags is offered only where one app that a bypass list takes made the release', () => {
  const offer = (author: string, pushers: string[], id = '77') => github((args) => (args[1].includes('/releases/tags/') ? author : args[1].includes('/actions/runs') ? pushers.join('\n') : id)).ruleOffer('o/r', 'tagCreation', { branch: 'main', tag: 'v2.0.0' });
  const offered = offer('releaser[bot]', ['releaser[bot]']) as { change: { body: Record<string, unknown> } };
  assert.deepEqual([offered.change.body['bypass_actors'], offered.change.body['rules']], [[{ actor_id: 77, actor_type: 'Integration', bypass_mode: 'always' }], [{ type: 'creation' }]]);
  for (const [author, pushers, why] of [['me', [], /made by me, no app/], ['releaser[bot]', ['me'], /made by me, no app/], ['github-actions[bot]', [], /token of GitHub Actions/], ['releaser[bot]', ['other[bot]'], /more than one app/]] as const) {
    assert.match((offer(author, [...pushers]) as { why: string }).why, why);
  }
});

test('github rule changes: the pinning switch keeps the policy on allowed actions, and a change is sent as it is, to its own repository alone', () => {
  const sent: [string[], string | undefined][] = [];
  const on = github((args, input) => { sent.push([args, input]); return '{"enabled":true,"allowed_actions":"selected"}'; });
  const { change } = on.ruleOffer('o/r', 'pinnedActions', { branch: 'main', tag: null }) as { change: { method: 'PUT'; path: string; body: Record<string, unknown> } };
  assert.deepEqual(change.body, { enabled: true, allowed_actions: 'selected', sha_pinning_required: true });
  sent.length = 0;
  on.applyRuleChange('o/r', change);
  assert.deepEqual(sent, [[['api', '--method', 'PUT', 'repos/o/r/actions/permissions', '--input', '-'], JSON.stringify(change.body)]]);
  for (const path of ['repos/o/other', 'repos/o/r2/rulesets', 'repos/o/r/../other', 'orgs/o', 'repos/o/r?x']) assert.throws(() => on.applyRuleChange('o/r', { ...change, path }), /refused/, path);
  assert.equal(sent.length, 1);
});

test('github identity: a classic token\'s scopes tell whether it pushes, a fine-grained one\'s right is not told, and an app has no login', () => {
  const who = (head: string, push = true, keys = false) => github((args) => {
    if (args.includes('user')) { if (!head) throw Object.assign(new Error('gh failed'), { stderr: 'gh: Resource not accessible by integration (HTTP 403)' }); return `HTTP/2.0 200 OK\r\n${head}\r\n\r\nme\n`; }
    if (args.some((a) => a.endsWith('ssh_signing_keys'))) return 'ssh-ed25519 AAAA\n';
    if (args.some((a) => a.endsWith('gpg_keys'))) return 'ABCD\n';
    return JSON.stringify({ push, open: false });
  }).identity('o/r', keys);
  assert.deepEqual(who('X-Oauth-Scopes: repo, workflow', true, true), { login: 'me', push: true, keys: { ssh: ['ssh-ed25519 AAAA'], gpg: ['ABCD'] } });
  assert.equal(who('X-Oauth-Scopes: read:org, public_repo')?.push, false);
  assert.equal(who('X-Other: 1')?.push, null);
  assert.equal(who('X-Other: 1', false)?.push, false);
  assert.deepEqual(who('', true, true), { login: null, push: null, keys: null });
});

test('github checkDetails: a check run without an Actions run gives its title, summary, text and annotations and a commit status its description, each with its link', () => {
  const run = (over) => ({ name: 'build', status: 'COMPLETED', conclusion: 'FAILURE', startedAt: '2026-12-08T00:00:00Z', completedAt: '2026-12-08T00:01:00Z', detailsUrl: 'https://ci.example.com/7', checkSuite: { app: { slug: 'ci-app', databaseId: 9 }, workflowRun: null }, title: null, summary: null, text: null, annotations: { nodes: [] }, ...over });
  const note = (title, message) => ({ path: 'src/a.ts', location: { start: { line: 3 } }, title, message });
  let asked = '';
  const said = onHost(undefined, () => github((args) => {
    asked = args.join(' ');
    return [
      run({ title: '2 failed', summary: 'See below', text: 'log end', annotations: { nodes: [note('TS2322', 'not a number'), note(null, 'unused')] } }),
      run({ name: 'bare' }),
      run({ name: 'unit', title: 'x', checkSuite: { workflowRun: { databaseId: 5, workflow: { name: 'ci' } } } }),
      { context: 'ci/jenkins', state: 'ERROR', createdAt: '2026-12-08T00:00:00Z', targetUrl: 'https://jenkins.example.com/3', description: 'Build timed out', creator: null },
    ].map((c) => JSON.stringify(c)).join('\n');
  }).checkDetails('o/r', 'a'.repeat(40)));
  assert.match(asked, /annotations\(first: 20\).*on StatusContext \{ description \}/);
  assert.deepEqual(said.map(({ name, conclusion, url, title, summary, text, annotations }) => ({ name, conclusion, url, title, summary, text, annotations })), [
    { name: 'build', conclusion: 'FAILURE', url: 'https://ci.example.com/7', title: '2 failed', summary: 'See below', text: 'log end', annotations: ['src/a.ts:3: TS2322: not a number', 'src/a.ts:3: unused'] },
    { name: 'bare', conclusion: 'FAILURE', url: 'https://ci.example.com/7', title: '', summary: '', text: '', annotations: [] },
    { name: 'ci/jenkins', conclusion: 'ERROR', url: 'https://jenkins.example.com/3', title: 'Build timed out', summary: '', text: '', annotations: [] },
  ]);
});

test('github previewUrl: the newest deployment of the commit that succeeded with an https address, and null for a commit without one', () => {
  const read = (...statuses) => github(() => JSON.stringify({ data: { repository: { object: { deployments: { nodes: statuses.map((latestStatus) => ({ latestStatus })) } } } } })).previewUrl('o/r', 'abc');
  const status = (state, environmentUrl) => ({ state, environmentUrl });
  assert.equal(read(null, status('FAILURE', 'https://failed.example.com'), status('INACTIVE', 'https://replaced.example.com'), status('SUCCESS', ''), status('SUCCESS', 'http://plain.example.com'), status('SUCCESS', 'https://new.example.com/app'), status('SUCCESS', 'https://old.example.com')), 'https://new.example.com/app');
  assert.equal(read(status('SUCCESS', 'javascript:alert(1)'), status('PENDING', 'https://pending.example.com')), null);
  assert.equal(github(() => '{"data":{"repository":{"object":null}}}').previewUrl('o/r', 'abc'), null);
});

test('github labelNames: the empty answer of a repository without labels is no label, and an unreadable one names the command and repository', () => {
  assert.deepEqual(githubIssues(() => '').labelNames('o/r'), []);
  assert.throws(() => githubIssues(() => '[').labelNames('o/r'), /^Error: gh label list -R o\/r: /);
});
