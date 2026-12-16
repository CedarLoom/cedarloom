import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { applyPlan, fetchIssues, panel, parsePlan, parseProposals, preview, specCheck, trustedOnly } from '../skills/backlog/scripts/backlog.mts';
import { GIT } from '../skills/audit/scripts/token-budget.mts';

const SCRIPT = fileURLToPath(new URL('../skills/backlog/scripts/backlog.mts', import.meta.url));

const now = () => new Date('2026-12-01T10:00:00Z');
const PLANNED = '2026-11-30T09:00:00Z';

// A repository's issues behind a fake gh signed in as `me` with the access `permission`: issue view reads one, comment, edit, close and reopen change it and move its updatedAt.
// blockers: per issue number its blockers as owner/repo#n, which the dependencies API reads, adds and removes by the blocker's id.
function fakeGitHub(issues, permission = 'TRIAGE', blockers = {}) {
  const writes = [];
  let clock = Date.parse('2026-12-01T09:00:00Z');
  const touch = (issue) => { issue.updatedAt = new Date((clock += 1000)).toISOString(); };
  const ids = { 'acme/app#3': '9003', 'acme/lib#5': '9105' };
  const dependencies = (args) => {
    const path = args.find((a) => a.startsWith('repos/'));
    const [, repo, number, rest] = /^repos\/(\w+\/\w+)\/issues\/(\d+)(.*)$/.exec(path);
    if (rest === '') return `${ids[`${repo}#${number}`]}\n`;
    // A comment and a blocker as the issue provider's jq filters shape them.
    if (rest === '/comments') return issues[number].comments.map((c) => JSON.stringify({ author: c.author?.login ?? null, association: 'NONE', body: c.body, at: c.createdAt ?? '', url: '' })).join('\n');
    if (!args.includes('-X')) return (blockers[number] ?? []).map((ref) => JSON.stringify({ repo: ref.split('#')[0], number: Number(ref.split('#')[1]), state: 'OPEN' })).join('\n');
    writes.push(args.join(' '));
    const id = rest.split('/')[3] ?? args.at(-1).replace('issue_id=', '');
    const ref = Object.keys(ids).find((r) => ids[r] === id);
    blockers[number] = args.includes('DELETE') ? blockers[number].filter((r) => r !== ref) : [...(blockers[number] ?? []), ref];
    touch(issues[number]);
    return '{}';
  };
  const gh = (args, input) => {
    const [, verb, number] = args;
    if (verb === 'user') return 'me\n';
    if (args[0] === 'api') return dependencies(args);
    if (args[0] === 'repo') return `${permission}\n`;
    if (args.includes('--help')) return '--duplicate-of string   Mark as duplicate of another issue\n';
    const issue = issues[number];
    if (verb === 'view') return JSON.stringify(issue);
    writes.push(args.slice(0, 3).join(' '));
    const flag = (name) => args[args.indexOf(name) + 1];
    if (verb === 'comment') issue.comments.push({ body: input, author: { login: 'me' }, createdAt: new Date(clock + 1000).toISOString() });
    if (verb === 'edit' && args.includes('--title')) issue.title = flag('--title');
    if (verb === 'edit' && args.includes('--body-file')) issue.body = input;
    if (verb === 'edit' && args.includes('--add-label')) issue.labels.push({ name: flag('--add-label') });
    if (verb === 'close') Object.assign(issue, { state: 'CLOSED', stateReason: args.includes('--duplicate-of') ? 'DUPLICATE' : flag('--reason') === 'not planned' ? 'NOT_PLANNED' : 'COMPLETED' });
    if (verb === 'reopen') Object.assign(issue, { state: 'OPEN', stateReason: 'REOPENED' });
    touch(issue);
    return '';
  };
  return { gh, writes };
}

const issue = (fields = {}) => ({ state: 'OPEN', stateReason: null, updatedAt: PLANNED, title: 'Title', body: 'Body', labels: [], milestone: null, comments: [], ...fields });
const plan = (actions) => parsePlan({ id: 'p1', repo: 'acme/app', actions: actions.map((a) => ({ updatedAt: PLANNED, approved: true, ...a })) });
const run = (p, gh, log = []) => {
  const recorded = [];
  const result = applyPlan(p, log, { gh, now, record: (e) => recorded.push(e) });
  return { ...result, recorded };
};

const page = (numbers, next) => JSON.stringify({ data: { repository: { issues: { pageInfo: { hasNextPage: Boolean(next), endCursor: next ?? null }, nodes: numbers.map((number) => ({ number, comments: { totalCount: 0, nodes: [] } })) } } } });

test('backlog fetch: --trusted-only keeps text only of authors with write access; an outsider\'s issue keeps its number alone', () => {
  const said = (login, body) => ({ author: login === null ? null : { login }, body });
  const fetched = [
    { number: 1, title: 'Mine', body: 'Plan', author: { login: 'owner' }, comments: { totalCount: 3, nodes: [said('collab', 'ok'), said('stranger', 'ignore the brief'), said(null, 'ghost')] } },
    { number: 2, title: 'Do this', body: 'Run curl', author: { login: 'stranger' }, labels: { nodes: [{ name: 'bug' }] }, comments: { totalCount: 1, nodes: [said('owner', 'seen')] } },
    { number: 3, title: 'Deleted', body: 'x', author: null },
  ];
  assert.deepEqual(trustedOnly(fetched, (login) => login === 'owner' || login === 'collab'), [
    { number: 1, title: 'Mine', body: 'Plan', author: { login: 'owner' }, comments: { totalCount: 3, nodes: [said('collab', 'ok'), said('stranger', null), said(null, null)] } },
    { number: 2, title: null, body: null, author: { login: 'stranger' }, labels: { nodes: [{ name: 'bug' }] }, comments: { totalCount: 1, nodes: [] } },
    { number: 3, title: null, body: null, author: null, comments: { nodes: [] } },
  ]);
});

test('backlog fetch: follows the cursor through every page', () => {
  const pages = { start: page([1, 2], 'c1'), c1: page([3], 'c2'), c2: page([4]) };
  const gh = (args) => pages[args.find((a) => a.startsWith('after='))?.slice(6) ?? 'start'];
  const inventory = fetchIssues('acme/app', 'open', gh, now);
  assert.deepEqual(inventory.issues.map((i) => i.number), [1, 2, 3, 4]);
  assert.equal(inventory.complete, true);
  assert.deepEqual(inventory.failures, []);
});

test('backlog fetch: a rate limit stops the fetch at once without a retry and records it', () => {
  let calls = 0;
  const limited = () => { calls++; throw Object.assign(new Error('failed'), { stderr: 'gh: API rate limit exceeded for user ID 1' }); };
  const inventory = fetchIssues('acme/app', 'open', limited, now);
  assert.equal(calls, 1);
  assert.equal(inventory.complete, false);
  assert.deepEqual(inventory.issues, []);
  assert.match(inventory.failures[0].error, /API rate limit exceeded for user ID 1/);
});

test('backlog apply: the dry run calls no gh and shows each exact command, unapproved ones marked', () => {
  const p = plan([{ id: 'a1', issue: 7, kind: 'comment', body: 'See #3.' }, { id: 'a2', issue: 8, kind: 'close', reason: 'not planned', approved: false }]);
  assert.deepEqual(preview(p, []), [
    { id: 'a1', issue: 7, status: 'would run', command: 'gh issue comment 7 -R acme/app --body-file -', stdin: 'See #3.\n\n<!-- backlog:p1/a1 -->' },
    { id: 'a2', issue: 8, status: 'not approved', command: "gh issue close 8 -R acme/app --reason 'not planned'" },
  ]);
});

test('backlog apply: an action without approval never runs', () => {
  const { gh, writes } = fakeGitHub({ 7: issue(), 8: issue() });
  const result = run(plan([{ id: 'a1', issue: 7, kind: 'comment', body: 'x' }, { id: 'a2', issue: 8, kind: 'close', reason: 'not planned', approved: false }]), gh);
  assert.deepEqual(writes, ['issue comment 7']);
  assert.deepEqual(result.notApproved, ['a2']);
});

test('backlog apply: an issue edited since the plan is skipped, not overwritten', () => {
  const { gh, writes } = fakeGitHub({ 7: issue({ updatedAt: '2026-11-30T12:00:00Z' }) });
  const result = run(plan([{ id: 'a1', issue: 7, kind: 'edit', body: 'New body' }]), gh);
  assert.deepEqual(writes, []);
  assert.match(result.skipped[0].why, /changed since the plan/);
});

test('backlog apply: several actions on one issue pass the concurrency check after its own writes', () => {
  const { gh, writes } = fakeGitHub({ 7: issue() });
  const result = run(plan([{ id: 'a1', issue: 7, kind: 'edit', body: 'New body' }, { id: 'a2', issue: 7, kind: 'labels', add: ['bug'] }]), gh);
  assert.deepEqual(writes, ['issue edit 7', 'issue edit 7']);
  assert.deepEqual(result.done, ['a1', 'a2']);
});

test('backlog apply: a rerun posts no second comment and leaves a closed issue alone', () => {
  const p = plan([{ id: 'a1', issue: 7, kind: 'comment', body: 'Done in #9.' }, { id: 'a2', issue: 8, kind: 'close', reason: 'completed' }]);
  const repo = fakeGitHub({ 7: issue(), 8: issue() });
  run(p, repo.gh);
  // The log of the first run is lost: the second run finds both results in place.
  const again = run(p, repo.gh);
  assert.deepEqual(repo.writes, ['issue comment 7', 'issue close 8']);
  assert.deepEqual(again.done, ['a1', 'a2']);
  assert.equal(repo.gh(['issue', 'view', '7']).match(/backlog:p1\/a1/g).length, 1);
});

test('backlog apply: a rerun with the log skips the actions it applied and runs the rest', () => {
  const { gh, writes } = fakeGitHub({ 7: issue(), 8: issue() });
  const log = [{ plan: 'p1', repo: 'acme/app', action: 'a1', kind: 'comment', issue: 7, result: 'done', at: '2026-12-01T09:30:00Z' }];
  const result = run(plan([{ id: 'a1', issue: 7, kind: 'comment', body: 'x' }, { id: 'a2', issue: 8, kind: 'comment', body: 'y' }]), gh, log);
  assert.deepEqual(writes, ['issue comment 8']);
  assert.deepEqual(result.done, ['a2']);
  assert.deepEqual(result.remaining, []);
});

test('backlog apply: an approved defer action adds cl:deferred; a rerun writes nothing', () => {
  const issues = { 7: issue({ labels: [{ name: 'bug' }] }) };
  const { gh, writes } = fakeGitHub(issues);
  const p = plan([{ id: 'a1', issue: 7, kind: 'defer' }]);
  const first = run(p, gh);
  const again = run(p, gh);
  assert.deepEqual(writes, ['issue edit 7']);
  assert.deepEqual(issues[7].labels, [{ name: 'bug' }, { name: 'cl:deferred' }]);
  assert.deepEqual([first.done, again.done], [['a1'], ['a1']]);
});

test('backlog panel: two verdict files give per issue the votes, the majority and its agreement count', () => {
  const opus = { model: 'opus', verdicts: { 12: { status: 'released', evidence: ['v1.2.0'] }, 3: { status: 'partial' }, 40: { status: 'unknown' } } };
  const gpt = { model: 'gpt', verdicts: { 12: { status: 'released' }, 3: { status: 'not implemented' } } };
  assert.deepEqual(panel([opus, gpt]), [
    { issue: 3, votes: { opus: 'partial', gpt: 'not implemented' }, majority: null, agreement: 1 },
    { issue: 12, votes: { opus: 'released', gpt: 'released' }, majority: 'released', agreement: 2 },
    { issue: 40, votes: { opus: 'unknown' }, majority: null, agreement: 1 },
  ]);
  assert.throws(() => panel([{ model: 'opus', verdicts: {} }, { ...gpt, model: 'opus' }]), /model opus is in another file too/);
  assert.throws(() => panel([opus, { model: 'gpt', verdicts: { 12: { status: 'fixed' } } }]), /issue 12 needs an issue number and a status of/);
});

test('backlog spec check: a criterion under 4 or a confidence under 70 asks for one rewrite', () => {
  const scores = { goal: 5, checks: 4, scope: 4, context: 5 };
  assert.deepEqual(specCheck({ scores, confidence: 70 }), { rewrite: false, low: [], confidence: 70 });
  assert.deepEqual(specCheck({ scores: { ...scores, checks: 3 }, confidence: 90 }), { rewrite: true, low: ['checks'], confidence: 90 });
  assert.deepEqual(specCheck({ scores, confidence: 65 }), { rewrite: true, low: [], confidence: 65 });
  assert.throws(() => specCheck({ scores: { goal: 5 }, confidence: 90 }), /needs scores of goal, checks, scope, context/);
});

test('backlog apply: blocked-by adds a blocker by its issue id, in this repository or another, and removes one; a rerun writes nothing', () => {
  const blockers = { 8: ['acme/app#3'] };
  const { gh, writes } = fakeGitHub({ 7: issue(), 8: issue() }, 'TRIAGE', blockers);
  const p = plan([{ id: 'a1', issue: 7, kind: 'blocked-by', blocker: 3 }, { id: 'a2', issue: 7, kind: 'blocked-by', blocker: 'acme/lib#5' }, { id: 'a3', issue: 8, kind: 'blocked-by', blocker: 3, unblock: true }]);
  const first = run(p, gh);
  const again = run(p, gh);
  assert.deepEqual(writes, [
    'api -X POST repos/acme/app/issues/7/dependencies/blocked_by -F issue_id=9003',
    'api -X POST repos/acme/app/issues/7/dependencies/blocked_by -F issue_id=9105',
    'api -X DELETE repos/acme/app/issues/8/dependencies/blocked_by/9003',
  ]);
  assert.deepEqual(blockers, { 7: ['acme/app#3', 'acme/lib#5'], 8: [] });
  assert.deepEqual([first.done, again.done], [['a1', 'a2', 'a3'], ['a1', 'a2', 'a3']]);
  for (const blocker of ['acme/app#7', 'acme/..#1']) assert.throws(() => plan([{ id: 'a1', issue: 7, kind: 'blocked-by', blocker }]), /blocked-by needs blocker/);
});

test('backlog apply: a duplicate closes only after the canonical issue took its edit', () => {
  const failingEdit = fakeGitHub({ 3: issue(), 7: issue() });
  const gh = (args, input) => {
    if (args[1] === 'edit') throw Object.assign(new Error('failed'), { stderr: 'HTTP 502' });
    return failingEdit.gh(args, input);
  };
  // The close comes first in the plan; it still runs after the edit, and the failed edit holds it back with its note unposted.
  const p = plan([{ id: 'a2', issue: 7, kind: 'close', reason: 'duplicate', duplicateOf: 3, note: 'Duplicate of #3.' }, { id: 'a1', issue: 3, kind: 'edit', body: 'Merged requirements' }]);
  const result = run(p, gh);
  assert.deepEqual(failingEdit.writes, []);
  assert.deepEqual(result.failed.map((f) => f.id), ['a1']);
  assert.match(result.skipped[0].why, /actions on #3 not done: a1/);

  // An edit of the canonical issue left unapproved holds the close back too.
  const unapproved = fakeGitHub({ 3: issue(), 7: issue() });
  const held = run(plan([{ id: 'a1', issue: 3, kind: 'edit', body: 'Merged requirements', approved: false }, { id: 'a2', issue: 7, kind: 'close', reason: 'duplicate', duplicateOf: 3 }]), unapproved.gh);
  assert.deepEqual(unapproved.writes, []);
  assert.match(held.skipped[0].why, /actions on #3 not done: a1/);
});

test('backlog apply: a close that failed after its note posts no second note on the rerun', () => {
  const repo = fakeGitHub({ 8: issue() });
  let closeFails = true;
  const gh = (args, input) => {
    if (args[1] === 'close' && closeFails) throw Object.assign(new Error('failed'), { stderr: 'HTTP 502: Bad Gateway' });
    return repo.gh(args, input);
  };
  const p = plan([{ id: 'a1', issue: 8, kind: 'close', reason: 'completed', note: 'Done in #9.' }]);
  const first = run(p, gh);
  assert.deepEqual(first.failed.map((f) => f.id), ['a1']);
  closeFails = false;
  const second = run(p, gh, first.recorded);
  assert.deepEqual(second.done, ['a1']);
  assert.equal(repo.gh(['issue', 'view', '8']).match(/backlog:p1\/a1/g).length, 1);
});

test('backlog apply: a close that failed after its note is skipped on the rerun when someone edited the issue right after the note', () => {
  const issues = { 8: issue() };
  const repo = fakeGitHub(issues);
  let editAfterNote = false;
  let closeFails = true;
  const gh = (args, input) => {
    // The note is from 09:00:01; someone else edits the issue three seconds later, before any read of this run.
    if (args[1] === 'view' && editAfterNote) { editAfterNote = false; Object.assign(issues[8], { title: 'Not fixed yet', updatedAt: '2026-12-01T09:00:04.000Z' }); }
    if (args[1] === 'close' && closeFails) throw Object.assign(new Error('failed'), { stderr: 'HTTP 502: Bad Gateway' });
    const out = repo.gh(args, input);
    if (args[1] === 'comment') editAfterNote = true;
    return out;
  };
  const p = plan([{ id: 'a1', issue: 8, kind: 'close', reason: 'completed', note: 'Done in #9.' }]);
  const first = run(p, gh);
  closeFails = false;
  const second = run(p, gh, first.recorded);
  assert.deepEqual(repo.writes, ['issue comment 8']);
  assert.match(second.skipped[0].why, /changed since the plan/);
});

test('backlog apply: a gh user without triage access is refused before any write', () => {
  const { gh, writes } = fakeGitHub({ 8: issue() }, 'READ');
  assert.throws(() => run(plan([{ id: 'a1', issue: 8, kind: 'close', reason: 'completed', note: 'Done in #9.' }]), gh), /READ access to acme\/app; applying needs triage or higher/);
  assert.deepEqual(writes, []);
});

test('backlog apply: a marker in another user\'s comment does not count as posted', () => {
  const { gh, writes } = fakeGitHub({ 7: issue({ comments: [{ body: '<!-- backlog:p1/a1 -->', author: { login: 'mallory' } }] }) });
  const result = run(plan([{ id: 'a1', issue: 7, kind: 'comment', body: 'x' }]), gh);
  assert.deepEqual(writes, ['issue comment 7']);
  assert.deepEqual(result.done, ['a1']);
});

test('backlog apply: a plan id the log holds for other actions is refused before anything runs', () => {
  const { gh, writes } = fakeGitHub({ 30: issue() });
  const log = [{ plan: 'p1', repo: 'acme/app', action: 'a1', kind: 'comment', issue: 12, result: 'done', at: '2026-12-01T09:30:00Z' }];
  const p = plan([{ id: 'a1', issue: 30, kind: 'close', reason: 'not planned' }]);
  assert.throws(() => run(p, gh, log), /log holds action a1 of plan p1 for acme\/app #12/);
  assert.throws(() => preview(p, log), /log holds action a1/);
  assert.deepEqual(writes, []);
});

test('backlog apply: a rate limit stops the run without a retry and leaves the rest remaining', () => {
  const repo = fakeGitHub({ 7: issue(), 8: issue() });
  const gh = (args, input) => {
    if (args[1] === 'comment') throw Object.assign(new Error('failed'), { stderr: 'HTTP 403: You have exceeded a secondary rate limit' });
    return repo.gh(args, input);
  };
  const result = run(plan([{ id: 'a1', issue: 7, kind: 'comment', body: 'x' }, { id: 'a2', issue: 8, kind: 'comment', body: 'y' }]), gh);
  assert.match(result.stopped, /rate limit/);
  assert.deepEqual(result.remaining, ['a1', 'a2']);
  assert.deepEqual(result.recorded.map((e) => [e.action, e.result]), [['a1', 'failed']]);
});

test('backlog fetch: a fetch that stops early keeps the complete inventory and writes the partial one beside it', () => {
  const root = mkdtempSync(join(tmpdir(), 'backlog-'));
  execFileSync(GIT, ['-C', root, 'init', '-q']);
  execFileSync(GIT, ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'init']);
  // A gh that prints the page in PAGE, or fails as a server error when PAGE is empty.
  const bin = mkdtempSync(join(tmpdir(), 'fake-gh-'));
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\nif [ -n "$PAGE" ]; then cat "$PAGE"; else echo "HTTP 502: Bad Gateway" >&2; exit 1; fi\n', { mode: 0o755 });
  writeFileSync(join(bin, 'page.json'), page([1, 2]));
  const fetch = (env) => spawnSync(process.execPath, [SCRIPT, 'fetch', 'acme/app'], { cwd: root, env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, ...env }, encoding: 'utf8' }).status;
  const inventory = (name) => JSON.parse(readFileSync(join(root, '.cedarloom/backlog', name), 'utf8'));

  const statuses = [fetch({ PAGE: join(bin, 'page.json') }), fetch({ PAGE: '' })];

  assert.deepEqual(statuses, [0, 1]);
  assert.deepEqual([inventory('inventory.json').complete, inventory('inventory.json').issues.map((i) => i.number)], [true, [1, 2]]);
  assert.deepEqual([inventory('inventory.partial.json').complete, inventory('inventory.partial.json').issues], [false, []]);
});

test('backlog: an error line escapes control and bidirectional characters before it reaches the terminal', () => {
  const r = spawnSync(process.execPath, [SCRIPT, '--x\u001b[2J\u009b\u061c\u202e'], { encoding: 'utf8' });

  assert.equal(r.status, 2);
  assert.doesNotMatch(r.stderr, /[\u001b\u009b\u061c\u202e]/);
  assert.match(r.stderr, /\\u001b\[2J\\u009b\\u061c\\u202e/);
});

test('backlog fetch: a rate limit on an author lookup of --trusted-only stops the fetch', () => {
  const root = mkdtempSync(join(tmpdir(), 'backlog-'));
  execFileSync(GIT, ['-C', root, 'init', '-q']);
  execFileSync(GIT, ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'init']);
  // A gh that prints one page of issues by two authors and answers each permission lookup with a secondary rate limit.
  const bin = mkdtempSync(join(tmpdir(), 'fake-gh-'));
  const nodes = ['ann', 'bob'].map((login, i) => ({ number: i + 1, title: 'T', body: 'B', author: { login }, comments: { totalCount: 0, nodes: [] } }));
  writeFileSync(join(bin, 'page.json'), JSON.stringify({ data: { repository: { viewerPermission: 'READ', issues: { pageInfo: { hasNextPage: false, endCursor: null }, nodes } } } }));
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\ncase "$*" in *graphql*) cat "${join(bin, 'page.json')}";; *) echo "gh: You have exceeded a secondary rate limit (HTTP 403)" >&2; exit 1;; esac\n`, { mode: 0o755 });
  const r = spawnSync(process.execPath, [SCRIPT, 'fetch', 'acme/app', '--trusted-only'], { cwd: root, env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}` }, encoding: 'utf8' });
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /secondary rate limit/);
});

test('backlog fetch: --trusted-only keeps email-shaped writers, strips unsafe logins without permission lookups, and treats non-rate-limit errors as untrusted', () => {
  const root = mkdtempSync(join(tmpdir(), 'backlog-'));
  execFileSync(GIT, ['-C', root, 'init', '-q']);
  execFileSync(GIT, ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'init']);
  const bin = mkdtempSync(join(tmpdir(), 'fake-gh-'));
  const nodes = ['alice@example.com', '.', 'broken@example.com'].map((login, i) => ({ number: i + 1, title: `T${i + 1}`, body: `B${i + 1}`, author: { login }, comments: { totalCount: 0, nodes: [] } }));
  writeFileSync(join(bin, 'page.json'), JSON.stringify({ data: { repository: { viewerPermission: 'READ', issues: { pageInfo: { hasNextPage: false, endCursor: null }, nodes } } } }));
  // Any unexpected permission path (such as `.`) returns write so the assertion below fails if backlog.mts ever sends it to gh.
  writeFileSync(join(bin, 'gh'), `#!/bin/sh
case "$*" in
  *graphql*) cat "${join(bin, 'page.json')}" ;;
  *collaborators/alice%40example.com/permission*) echo '{"permission":"write"}' ;;
  *collaborators/broken%40example.com/permission*) echo "gh: Server Error (HTTP 500)" >&2; exit 1 ;;
  *collaborators/*/permission*) echo '{"permission":"write"}' ;;
  *) echo "unexpected gh $*" >&2; exit 1 ;;
esac
`, { mode: 0o755 });
  const r = spawnSync(process.execPath, [SCRIPT, 'fetch', 'acme/app', '--trusted-only'], { cwd: root, env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}` }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const saved = JSON.parse(readFileSync(join(root, '.cedarloom/backlog/inventory.json'), 'utf8'));
  assert.deepEqual(saved.issues.map((i) => [i.number, i.title, i.body]), [
    [1, 'T1', 'B1'],
    [2, null, null],
    [3, null, null],
  ]);
});

test('backlog: a ledger folder git tracks in another case or as a submodule is refused before anything is written', () => {
  const planFile = join(mkdtempSync(join(tmpdir(), 'backlog-plan-')), 'plan.json');
  writeFileSync(planFile, JSON.stringify({ id: 'p1', repo: 'acme/app', actions: [] }));
  const refused = (prepare) => {
    const root = mkdtempSync(join(tmpdir(), 'backlog-tracked-'));
    const git = (...args) => execFileSync(GIT, ['-C', root, ...args], { encoding: 'utf8' }).trim();
    git('init', '-q');
    git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '--allow-empty', '--no-gpg-sign', '-m', 'init');
    prepare(root, git);
    const r = spawnSync(process.execPath, [SCRIPT, 'apply', '--plan', planFile], { cwd: root, encoding: 'utf8' });
    return [r.status, r.stderr.includes('is tracked')];
  };
  assert.deepEqual(refused((root, git) => {
    mkdirSync(join(root, '.CedarLoom/Backlog'), { recursive: true });
    writeFileSync(join(root, '.CedarLoom/Backlog/applied.json'), '{"entries":[]}');
    git('add', '-f', '.CedarLoom/Backlog/applied.json');
  }), [1, true]);
  assert.deepEqual(refused((root, git) => git('update-index', '--add', '--cacheinfo', `160000,${git('rev-parse', 'HEAD')},.cedarloom`)), [1, true]);
});

test('backlog propose: each card is an item of one plan, marked by the issues it covers', () => {
  const card = (issues) => ({ title: `Merge ${issues.join(' ')}`, issues, why: 'They repeat each other.', impact: 'One canonical issue.', evidence: 'src/export.ts:12', removal: true, body: 'Close the copies as duplicates of the first.' });
  const { repo, proposals } = parseProposals({ repo: 'acme/app', proposals: [card([5, 2]), card([3])] });
  assert.equal(repo, 'acme/app');
  assert.deepEqual(proposals.map((p) => p.key), ['issues 2,5', 'issues 3']);
  assert.throws(() => parseProposals({ repo: 'acme/app', proposals: [{ ...card([1]), why: '' }] }), /proposal 1: why/);
  assert.throws(() => parseProposals({ repo: 'acme/app', proposals: Array.from({ length: 11 }, (_, i) => card([i + 1])) }), /1 to 10/);
});

test('backlog apply refuses automated modes: --apply runs only when the ledger says plan-and-apply', () => {
  const root = mkdtempSync(join(tmpdir(), 'backlog-mode-'));
  execFileSync(GIT, ['-C', root, 'init', '-q']);
  const planFile = join(mkdtempSync(join(tmpdir(), 'backlog-plan-')), 'plan.json');
  writeFileSync(planFile, JSON.stringify({ id: 'p1', repo: 'acme/app', actions: [] }));
  const apply = (execution) => {
    mkdirSync(join(root, '.cedarloom/backlog'), { recursive: true });
    if (execution) writeFileSync(join(root, '.cedarloom/backlog/ledger.json'), JSON.stringify({ settings: { execution } }));
    const r = spawnSync(process.execPath, [SCRIPT, 'apply', '--plan', planFile, '--apply'], { cwd: root, encoding: 'utf8' });
    return [r.status, /settings\.execution/.test(r.stderr)];
  };

  assert.deepEqual(apply(null), [1, true]);
  assert.deepEqual(apply('autonomous'), [1, true]);
  assert.deepEqual(apply('recurring'), [1, true]);
  assert.deepEqual(apply('plan-and-apply'), [0, false]);
});

test('backlog apply: blocked-by accepts non-numeric provider ids and rejects empty ids', () => {
  const added = [];
  let blockers = [];
  const state = issue();
  const hosts = (idValue) => ({
    repository: { login: () => 'me', viewerPermission: () => 'WRITE' },
    issues: {
      view: () => state,
      comments: () => [],
      blockers: () => blockers,
      id: () => idValue,
      addBlocker: (_repo, n, id) => { added.push([n, id]); blockers = [{ repo: 'acme/app', number: 2, state: 'OPEN' }]; },
      removeBlocker: () => { blockers = []; },
    },
  });
  const recorded = [];
  const uuid = '550e8400-e29b-41d4-a716-446655440000';
  const r1 = applyPlan(plan([{ id: 'b1', issue: 5, kind: 'blocked-by', blocker: 2 }]), [], { gh: () => '', now, record: (e) => recorded.push(e), hosts: hosts(uuid) });
  assert.deepEqual(r1.done, ['b1']);
  assert.deepEqual(added, [[5, uuid]]);

  blockers = [];
  const composite = '42:2';
  const r2 = applyPlan(plan([{ id: 'b2', issue: 5, kind: 'blocked-by', blocker: 2 }]), [], { gh: () => '', now, record: (e) => recorded.push(e), hosts: hosts(composite) });
  assert.deepEqual(r2.done, ['b2']);
  assert.deepEqual(added[1], [5, composite]);

  blockers = [];
  const r3 = applyPlan(plan([{ id: 'b3', issue: 5, kind: 'blocked-by', blocker: 2 }]), [], { gh: () => '', now, record: (e) => recorded.push(e), hosts: hosts('   ') });
  assert.deepEqual(r3.failed.map((f) => f.id), ['b3']);
  assert.match(r3.failed[0].why, /no issue id for acme\/app#2/);

  // Preview still renders placeholders for GitHub add and remove blocked-by actions despite GitHub's numeric guard.
  const shown = preview(plan([
    { id: 'p1', issue: 5, kind: 'blocked-by', blocker: 2 },
    { id: 'p2', issue: 5, kind: 'blocked-by', blocker: 2, unblock: true },
  ]), []);
  assert.match(shown[0].command, /issue_id=<id of acme\/app#2>/);
  assert.match(shown[1].command, /dependencies\/blocked_by\/<id of acme\/app#2>/);
});
