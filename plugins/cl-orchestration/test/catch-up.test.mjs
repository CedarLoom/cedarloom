import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs, { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { catchUp, eventLine } from '../skills/coordinate/catch-up.mjs';
import { sh } from '../skills/coordinate/policy.mjs';
import { fakeGh } from './fake-gh.mjs';
import { roomy } from './fixtures/host-limit.mjs';

const gh = fakeGh(mkdtempSync(join(tmpdir(), 'cl-catch-up-gh-')));
// The fake answers as github.com: a caller's GH_HOST would refuse the origin.
delete process.env.GH_HOST;
process.env.PATH = `${gh.bin}${delimiter}${process.env.PATH}`;

const NOW = new Date('2026-11-20T12:00:00Z');
const ago = (m) => new Date(NOW.getTime() - m * 60_000).toISOString();
const TIP = 'a'.repeat(40), HEAD = 'b'.repeat(40);
const GREEN = [{ status: 'COMPLETED', conclusion: 'SUCCESS' }];
const run = (conclusion, status = 'completed') => ({ databaseId: 1, headSha: TIP, status, conclusion, workflowDatabaseId: 7, createdAt: ago(30) });
// Pull request 9 on feat/5-x, issue 5 by the repository owner: a bot pull request.
const pr = (extra = {}) => ({ number: 9, state: 'OPEN', headRefName: 'feat/5-x', headRefOid: HEAD, baseRefName: 'main', isCrossRepository: false, mergeable: 'MERGEABLE', statusCheckRollup: GREEN, ...extra });
const OWNER_ANSWER = { number: 3, labels: [], body: '', url: 'u', author: { login: 'owner' }, comments: [{ author: { login: 'owner' }, authorAssociation: 'OWNER', body: 'Owner answer (2026-11-20): Yes.', createdAt: ago(5) }] };

// The GitHub of acme/app: the tip's runs, the open needs-human issues and the open pull requests; skip leaves one read unanswered.
// recent: the open issues updated in the last 7 days, where an answer through the question queue took cl:needs-human off. lib: the same of acme/lib, the project's second repository. threads: the review threads of every pull request.
// workers: the worker rows of the one Orca run, each one's terminal listed.
let reviewThreads = [], orcaWorkers = [];
function github({ lib, threads = [], workers = [], ...app } = {}) {
  reviewThreads = threads;
  orcaWorkers = workers;
  const answers = [...answersOf('acme/app', app), ...(lib ? answersOf('acme/lib', lib) : [])];
  gh.answer(answers.filter(([args]) => args[0] !== app.skip).map(([args, out]) => [args, JSON.stringify(out)]));
}
// issues: false turns the repository's issues off, so gh lists none of them.
function answersOf(repo, { runs = [run('success')], asked = [], recent = [], prs = [], issues = true }) {
  return [
    [['repo', 'view', 'acme/app', '--json', 'defaultBranchRef,hasIssuesEnabled'], { defaultBranchRef: { name: 'main' }, hasIssuesEnabled: issues }],
    [['api', 'repos/acme/app/branches/main'], { commit: { sha: TIP } }],
    [['run', 'list', '-R', 'acme/app', '--branch', 'main', '--commit', TIP, '--limit', '100', '--json', 'databaseId,headSha,status,conclusion,workflowDatabaseId,createdAt'], runs],
    ...(issues ? [
      [['issue', 'list', '-R', 'acme/app', '--label', 'cl:needs-human', '--state', 'open', '--limit', '1000', '--json', 'number,labels,comments,author,body,url'], asked],
      // The window of NOW, and of a run on the next day.
      ...['2026-11-13', '2026-11-14'].map((day) => [['issue', 'list', '-R', 'acme/app', '--search', `updated:>=${day}`, '--state', 'open', '--limit', '1000', '--json', 'number,labels,comments,author,body,url'], recent]),
    ] : []),
    [['pr', 'list', '-R', 'acme/app', '--state', 'open', '--limit', '1000', '--json', 'number,author,baseRefName,headRefName,headRefOid,isCrossRepository,mergeable,statusCheckRollup'], prs],
    [['pr', 'list', '-R', 'acme/app', '--state', 'open', '--limit', '1000', '--json', 'number,headRefName,headRefOid,isCrossRepository,mergeable,statusCheckRollup'], prs],
    [['pr', 'view', '9', '-R', 'acme/app', '--json', 'number,headRefOid,statusCheckRollup,state'], prs.find((p) => p.number === 9) ?? {}],
    [['api', 'repos/acme/app/issues/5'], { number: 5, author_association: 'OWNER', user: { login: 'owner' } }],
    [['api', 'repos/acme/app/issues/6'], { number: 6, author_association: 'OWNER', user: { login: 'owner' }, pull_request: { url: 'https://api.github.com/repos/acme/app/pulls/6' } }],
    [['api', 'repos/acme/app/issues/8'], { number: 8, author_association: 'NONE', user: { login: 'stranger' } }],
    ...['owner', 'stranger'].map((login) => [['api', `repos/acme/app/collaborators/${login}/permission`], { permission: login === 'owner' ? 'admin' : 'read' }]),
  ].map(([args, out]) => [args.map((a) => a.replace('acme/app', repo)), out]);
}

// ORCA is never run: the runners answer for it, here with one run whose worker rows github() set. Every id is made up.
const ORCA = '/opt/orca/bin/orca';
const orcaAnswer = (args) => {
  const ok = (result) => JSON.stringify({ id: 'call-0a1', ok: true, result });
  const answers = {
    'orchestration run-list --json --limit 100': { runs: [{ id: 'run-0b2' }], nextCursor: null },
    'orchestration worker-list --run run-0b2 --json --limit 100': { workers: orcaWorkers, nextCursor: null },
    'terminal list --json --limit 1000': { terminals: orcaWorkers.map((w) => ({ handle: w.terminal })), truncated: false },
  };
  if (!answers[args.join(' ')]) throw new Error(`not faked: orca ${args.join(' ')}`);
  return ok(answers[args.join(' ')]);
};

// git answers as a clone of acme/app, or of acme/lib in LIB, whose default branch holds the policy file text, or none (the defaults: stallMinutes 20); gh runs the fake, and issue 77 does not exist.
const gitWith = (policy) => (cwd, cmd, args, timeout) => {
  if (cmd === ORCA) return orcaAnswer(args);
  if (args[1] === 'repos/acme/app/issues/77') throw Object.assign(new Error('Command failed: gh'), { stderr: 'gh: Not Found (HTTP 404)\n' });
  if (cmd === 'gh' && args[1] === 'graphql') return JSON.stringify([{ data: { repository: { pullRequest: { reviewThreads: { nodes: reviewThreads } } } } }]);
  if (cmd !== 'git') return sh(cwd, cmd, args, timeout);
  const plain = args.filter((a, i) => a !== '-c' && args[i - 1] !== '-c');
  if (plain[0] === 'ls-remote') return `${'c'.repeat(40)}\tHEAD\n`;
  if (plain[0] === 'remote') return `https://github.com/acme/${cwd === LIB ? 'lib' : 'app'}.git\n`;
  if (plain[0] === 'ls-tree' && policy) return 'cedarloom.json\n';
  if (plain[0] === 'show' && policy) return policy;
  return '';
};
const git = gitWith(null);

// A state folder with files { name: value } and today's counts; a catch-up run started today unless counts say otherwise.
function stateWith(files = {}, counts = { runs: 1, workerStarts: 0, catchUp: 1, prs: {} }) {
  const state = mkdtempSync(join(tmpdir(), 'cl-catch-up-'));
  if (counts) writeFileSync(join(state, 'counts-2026-11-20.json'), JSON.stringify(counts));
  for (const [name, value] of Object.entries(files)) writeFileSync(join(state, name), JSON.stringify(value));
  return state;
}
const CLONE = mkdtempSync(join(tmpdir(), 'cl-catch-up-clone-')), LIB = mkdtempSync(join(tmpdir(), 'cl-catch-up-lib-'));
// The host limit of a machine with room to spare (host-limit.mjs), its host lock folder holding host.json when max is given, and no unfinished run.
const host = (max) => {
  const folder = mkdtempSync(join(tmpdir(), 'cl-catch-up-host-'));
  if (max !== undefined) writeFileSync(join(folder, 'host.json'), JSON.stringify({ maxWorkers: max }));
  return { folder, project: 'app', prompts: [mkdtempSync(join(tmpdir(), 'cl-catch-up-prompts-'))] };
};
const check = (state, { now = NOW, queue = () => [], run = git, max } = {}) => catchUp({ clones: [CLONE], state, orca: ORCA, host: host(max), readings: roomy, now, run, queue });
// A row of `orca orchestration worker-list --full --json` in the worktree path; every id is made up.
const row = (path, outcome, verdict = 'live') => ({ dispatchId: 'ctx-0a1', projection: { outcome, liveness: { verdict }, workspace: { id: `repo-0b2::${path}` } } });
const workers = (rows, source = 'all') => (cwd, cmd, args, timeout) => (cmd === ORCA && args.join(' ') === 'orchestration worker-list --full --json --limit 100'
  ? JSON.stringify({ ok: true, result: { workers: rows, scope: { source } } })
  : git(cwd, cmd, args, timeout));
const holds = (condition, probe = false) => (r) => r.start === true && r.condition === condition && r.probe === probe;
const NOTHING = { start: false, condition: null, reason: 'nothing pending', probe: false };
const SPENT = { ...NOTHING, reason: 'nothing pending; at the daily limit of 12 runs: acme/app#9' };

test('catch-up: nothing pending starts no run', () => {
  github({ prs: [pr()] });
  assert.deepEqual(check(stateWith({ 'pr-acme+app+9.json': { repo: 'acme/app', pr: 9, reviewedHead: HEAD, handled: { head: HEAD, action: 'update' } } })), NOTHING);
});

test('catch-up 1: a stale merge lock, or a merge command time without a merge log line, starts a run', () => {
  github();
  const locked = stateWith();
  mkdirSync(join(locked, 'lock'));
  writeFileSync(join(locked, 'lock', 'holder.json'), JSON.stringify({ pid: process.pid, start: null, pr: 9, head: HEAD, takenAt: ago(20) }));
  assert.deepEqual(check(locked), { start: true, condition: 1, reason: 'the merge lock is stale', probe: false });
  const merged = stateWith({ 'pr-acme+app+9.json': { repo: 'acme/app', pr: 9, mergeCommandAt: ago(3) } });
  assert.deepEqual(check(merged), { start: true, condition: 1, reason: 'the merge of acme/app#9 is not confirmed', probe: false });
  writeFileSync(join(merged, 'merge-log.md'), `- ${ago(2)} acme/app #9 merged\n`);
  assert.deepEqual(check(merged), NOTHING);
  // The merge that holds a live lock confirms its own command; a held merge is the owner's to clear.
  const merging = stateWith({ 'pr-acme+app+9.json': { repo: 'acme/app', pr: 9, mergeCommandAt: ago(0.2) } });
  mkdirSync(join(merging, 'lock'));
  writeFileSync(join(merging, 'lock', 'holder.json'), JSON.stringify({ pid: process.pid, start: null, pr: 9, head: HEAD, takenAt: ago(0.5) }));
  assert.deepEqual(check(merging), NOTHING);
  assert.deepEqual(check(stateWith({ 'pr-acme+app+9.json': { repo: 'acme/app', pr: 9, mergeCommandAt: ago(600), held: 'the merge is not confirmed' } })), NOTHING);
});

test('catch-up 2: a red tip without a report for that tip starts a run', () => {
  github({ runs: [run('failure')] });
  assert.ok(holds(2)(check(stateWith())));
  assert.ok(holds(2)(check(stateWith({ 'red-main-acme+app.json': { sha: 'd'.repeat(40), report: 'https://github.com/acme/app/issues/4' } }))));
  assert.deepEqual(check(stateWith({ 'red-main-acme+app.json': { sha: TIP, report: 'https://github.com/acme/app/issues/4' } })), NOTHING);
});

test('catch-up 3: each owner answer not acted on starts a run, whether or not its label is off; a local one too', () => {
  const ANSWERED = { start: true, condition: 3, reason: 'acme/app#3 has an answer', probe: false };
  // A plain comment keeps cl:needs-human; the question queue takes it off at once.
  github({ asked: [OWNER_ANSWER] });
  assert.deepEqual(check(stateWith()), ANSWERED);
  github({ recent: [OWNER_ANSWER] });
  assert.deepEqual(check(stateWith()), ANSWERED);
  // Without the label, a stranger's issue is no question, and a label alone answers none.
  github({ recent: [{ ...OWNER_ANSWER, author: { login: 'stranger' } }] });
  assert.deepEqual(check(stateWith()), NOTHING);
  github({ recent: [{ ...OWNER_ANSWER, body: '| Option | Impact |\n|---|---|\n| (a) Go | x |\n| (b) Hold | y |\n', comments: [{ ...OWNER_ANSWER.comments[0], body: 'a' }] }] });
  assert.deepEqual(check(stateWith()), NOTHING);
  // A run that took cl:needs-human off and ended before its answered.json entry listed the issue in pending.json: its plain answer still starts one.
  assert.deepEqual(check(stateWith({ 'pending.json': ['acme/app#3'] })), ANSWERED);
  // A malformed answer stops the scan only on a question: on any other issue it is an ordinary comment.
  const malformed = { ...OWNER_ANSWER, number: 8, author: { login: 'stranger' }, comments: [{ ...OWNER_ANSWER.comments[0], body: 'Owner answer (see the plan) is the format we use.' }] };
  github({ recent: [malformed] });
  assert.deepEqual(check(stateWith()), NOTHING);
  // On a question it is skipped and named, never an answer, and the sweep goes on: another issue's answer still starts a run, and an earlier valid answer of the same issue is not acted on.
  const addition = { ...OWNER_ANSWER, number: 1114, comments: [{ ...OWNER_ANSWER.comments[0], body: 'Owner answer (2026-11-22), addition: use the second option.', createdAt: ago(2) }] };
  github({ asked: [addition] });
  assert.deepEqual(check(stateWith()), { ...NOTHING, skipped: [`acme/app#1114 ${ago(2)}`] });
  github({ asked: [addition, OWNER_ANSWER] });
  assert.deepEqual(check(stateWith()), { ...ANSWERED, skipped: [`acme/app#1114 ${ago(2)}`] });
  github({ asked: [{ ...addition, comments: [OWNER_ANSWER.comments[0], ...addition.comments] }] });
  assert.deepEqual(check(stateWith()), { ...NOTHING, skipped: [`acme/app#1114 ${ago(2)}`] });
  // A repeated pass over an answer acted on starts none, in either form; a newer answer on that issue starts one.
  const acted = stateWith({ 'answered.json': [`acme/app#3 ${ago(5)}`] });
  github({ asked: [OWNER_ANSWER], recent: [OWNER_ANSWER] });
  assert.deepEqual(check(acted), NOTHING);
  github({ recent: [{ ...OWNER_ANSWER, comments: [...OWNER_ANSWER.comments, { ...OWNER_ANSWER.comments[0], body: 'Owner answer (2026-11-20): No.', createdAt: ago(1) }] }] });
  assert.deepEqual(check(acted), ANSWERED);
  // An answer without a time has no key: it is reported, never acted on at every pass.
  github({ asked: [{ ...OWNER_ANSWER, comments: [{ ...OWNER_ANSWER.comments[0], body: 'Owner answer (soon): Yes.', createdAt: undefined }] }] });
  assert.deepEqual(check(stateWith()), { start: true, condition: 'failed', reason: 'the answer on acme/app#3 has no time', probe: false });
  // A question still open starts none: no comment yet, or only one without write access.
  github({ asked: [{ ...OWNER_ANSWER, comments: [] }] });
  assert.deepEqual(check(stateWith()), NOTHING);
  github({ asked: [{ ...OWNER_ANSWER, comments: [{ ...OWNER_ANSWER.comments[0], authorAssociation: 'NONE' }] }] });
  assert.deepEqual(check(stateWith()), NOTHING);
  const queue = () => [{ file: 'q1.md', status: 'answered', option: 'Yes', text: '', at: '2026-11-20' }, { file: 'q2.md', status: 'open' }];
  assert.ok(holds(3)(check(stateWith(), { queue })));
  assert.deepEqual(check(stateWith({ 'answered.json': ['q1.md 2026-11-20'] }), { queue }), NOTHING);
});

test('catch-up 4: a merge-ready pull request starts a run once the lock is free and the tip\'s watch ended', () => {
  const ready = { repo: 'acme/app', pr: 9, reviewedHead: HEAD, handled: { head: HEAD, action: 'merge' } };
  github({ prs: [pr()] });
  assert.ok(holds(4)(check(stateWith({ 'pr-acme+app+9.json': ready, 'tip-acme+app.json': { sha: TIP, firstSeen: ago(11) } }))));
  assert.ok(holds(4)(check(stateWith({ 'pr-acme+app+9.json': { ...ready, handled: { head: HEAD, action: 'trial' } } }))));
  // The verdict must name the head, which needs a review; a merged pull request waits for nothing.
  assert.deepEqual(check(stateWith({ 'pr-acme+app+9.json': { ...ready, handled: { head: 'e'.repeat(40), action: 'merge' } } })), NOTHING);
  assert.deepEqual(check(stateWith({ 'pr-acme+app+9.json': { ...ready, reviewedHead: undefined } })), NOTHING);
  assert.deepEqual(check(stateWith({ 'pr-acme+app+9.json': { ...ready, mergedAt: ago(1) } })), NOTHING);
  // A merge held for the owner pauses every merge, as merge.mjs does, also once it is logged.
  const paused = stateWith({ 'pr-acme+app+9.json': ready, 'pr-acme+app+8.json': { repo: 'acme/app', pr: 8, mergeCommandAt: ago(60), held: 'the merged head was not reviewed' } });
  writeFileSync(join(paused, 'merge-log.md'), `- ${ago(59)} acme/app #8 merged\n`);
  assert.deepEqual(check(paused), NOTHING);
  // The watch runs 10 minutes from the tip's first sight.
  assert.deepEqual(check(stateWith({ 'pr-acme+app+9.json': ready, 'tip-acme+app.json': { sha: TIP, firstSeen: ago(5) } })), NOTHING);
  const locked = stateWith({ 'pr-acme+app+9.json': ready });
  mkdirSync(join(locked, 'lock'));
  writeFileSync(join(locked, 'lock', 'holder.json'), JSON.stringify({ pid: process.pid, start: null, pr: 8, head: TIP, takenAt: ago(1) }));
  assert.deepEqual(check(locked), NOTHING);
  // A merge run's claim of the head holds it for 30 minutes.
  const claimed = stateWith({ 'pr-acme+app+9.json': ready }), claim = join(claimed, `merge-claim-acme+app+9-${HEAD}`);
  mkdirSync(claim);
  utimesSync(claim, new Date(ago(29)), new Date(ago(29)));
  assert.deepEqual(check(claimed), NOTHING);
  utimesSync(claim, new Date(ago(31)), new Date(ago(31)));
  assert.ok(holds(4)(check(claimed)));
  github({ prs: [pr()], runs: [run(null, 'in_progress')] });
  assert.deepEqual(check(stateWith({ 'pr-acme+app+9.json': ready })), NOTHING);
  // A red tip merges only the pull request the answered report names.
  github({ prs: [pr()], runs: [run('failure')] });
  assert.ok(holds(4)(check(stateWith({ 'pr-acme+app+9.json': ready, 'red-main-acme+app.json': { sha: TIP, report: 'r', pr: 9 } }))));
  assert.deepEqual(check(stateWith({ 'pr-acme+app+9.json': ready, 'red-main-acme+app.json': { sha: TIP, report: 'r', pr: 8 } })), NOTHING);
  // A report for the tip holds it red also where the tip's own runs are green: the watch found red on an earlier commit.
  github({ prs: [pr()] });
  assert.deepEqual(check(stateWith({ 'pr-acme+app+9.json': ready, 'red-main-acme+app.json': { sha: TIP, report: 'r' } })), NOTHING);
});

// An unresolved review thread whose first comment is by login, a GraphQL Bot or User.
const thread = (id, login, kind = 'User') => ({ id, isResolved: false, comments: { nodes: [{ author: { __typename: kind, login } }] } });

test('catch-up 4: a review thread that settled does not hold keeps a merge-ready head from merging and starts one threads run for that head', () => {
  const ready = { repo: 'acme/app', pr: 9, reviewedHead: HEAD, handled: { head: HEAD, action: 'merge' } };
  github({ prs: [pr()], threads: [thread('PRRT_1', 'stranger')] });
  assert.deepEqual(check(stateWith({ 'pr-acme+app+9.json': ready })), { start: true, condition: 'threads', reason: `acme/app#9 has 1 unsettled review thread(s) at ${HEAD}`, probe: false });
  // Once a run took the threads of the head, they wait for their author or the owner, and no merge starts.
  assert.deepEqual(check(stateWith({ 'pr-acme+app+9.json': { ...ready, threadsTaken: { head: HEAD, ids: ['PRRT_1'] } } })), NOTHING);
  // A trusted review bot's thread that came after that run starts one more, at the same head.
  const trusting = gitWith('{ "trustedAuthors": ["coderabbitai[bot]"] }');
  github({ prs: [pr()], threads: [thread('PRRT_1', 'stranger'), thread('PRRT_2', 'coderabbitai', 'Bot')] });
  assert.deepEqual(check(stateWith({ 'pr-acme+app+9.json': { ...ready, threadsTaken: { head: HEAD, ids: ['PRRT_1'] } } }), { run: trusting }), { start: true, condition: 'threads', reason: `acme/app#9 has 2 unsettled review thread(s) at ${HEAD}`, probe: false });
  assert.deepEqual(check(stateWith({ 'pr-acme+app+9.json': { ...ready, threadsTaken: { head: HEAD, ids: ['PRRT_1', 'PRRT_2'] } } }), { run: trusting }), NOTHING);
  // So does a trusted person's thread that came after it, which that run reports to the owner; a stranger's thread starts none.
  const owners = { id: 'PRRT_3', isResolved: false, comments: { nodes: [{ author: { __typename: 'User', login: 'acme' }, authorAssociation: 'OWNER' }] } };
  github({ prs: [pr()], threads: [thread('PRRT_1', 'stranger'), thread('PRRT_4', 'stranger')] });
  assert.deepEqual(check(stateWith({ 'pr-acme+app+9.json': { ...ready, threadsTaken: { head: HEAD, ids: ['PRRT_1'] } } })), NOTHING);
  github({ prs: [pr()], threads: [thread('PRRT_1', 'stranger'), owners] });
  assert.deepEqual(check(stateWith({ 'pr-acme+app+9.json': { ...ready, threadsTaken: { head: HEAD, ids: ['PRRT_1'] } } })), { start: true, condition: 'threads', reason: `acme/app#9 has 2 unsettled review thread(s) at ${HEAD}`, probe: false });
  github({ prs: [pr()], threads: [thread('PRRT_1', 'stranger')] });
  // A run that a review event started holds the head while its claim is younger than stallMinutes.
  const claimed = stateWith({ 'pr-acme+app+9.json': ready }), claim = join(claimed, `review-claim-acme+app+9-${HEAD}`);
  mkdirSync(claim);
  utimesSync(claim, new Date(ago(19)), new Date(ago(19)));
  assert.deepEqual(check(claimed), NOTHING);
  // Settled and resolved threads leave the head merge-ready.
  github({ prs: [pr()], threads: [thread('PRRT_1', 'coderabbitai', 'Bot'), { ...thread('PRRT_2', 'stranger'), isResolved: true }] });
  assert.ok(holds(4)(check(stateWith({ 'pr-acme+app+9.json': { ...ready, settled: ['PRRT_1'] } }))));
});

test('catch-up 5: a bot pull request whose head is red or in conflict and not handled starts a run', () => {
  github({ prs: [pr({ statusCheckRollup: [{ status: 'COMPLETED', conclusion: 'FAILURE' }] })] });
  assert.deepEqual(check(stateWith()), { start: true, condition: 5, reason: `acme/app#9 is red or in conflict at ${HEAD}`, probe: false });
  assert.deepEqual(check(stateWith({ 'pr-acme+app+9.json': { repo: 'acme/app', pr: 9, handled: { head: HEAD, action: 'update' } } })), NOTHING);
  github({ prs: [pr({ mergeable: 'CONFLICTING', statusCheckRollup: [{ state: 'PENDING' }] })] });
  assert.ok(holds(5)(check(stateWith())));
  // A fork's pull request is no bot pull request.
  github({ prs: [pr({ mergeable: 'CONFLICTING', isCrossRepository: true })] });
  assert.deepEqual(check(stateWith()), NOTHING);
  // Nor is one stacked on another branch.
  github({ prs: [pr({ mergeable: 'CONFLICTING', baseRefName: 'feat/4-base' })] });
  assert.deepEqual(check(stateWith()), NOTHING);
  // Nor is one whose branch names an issue that does not exist, a pull request, or an issue of an untrusted author.
  for (const headRefName of ['fix/77-typo', 'fix/6-x', 'fix/8-x']) {
    github({ prs: [pr({ mergeable: 'CONFLICTING', headRefName })] });
    assert.deepEqual(check(stateWith()), NOTHING);
  }
  // As gh pr checks reads them, only the newest run of a check counts: a failed run that ran again and passed is green.
  const ci = (conclusion, startedAt) => ({ __typename: 'CheckRun', name: 'test', workflowName: 'CI', status: 'COMPLETED', conclusion, startedAt });
  github({ prs: [pr({ statusCheckRollup: [ci('FAILURE', ago(20)), ci('SUCCESS', ago(10))] })] });
  assert.ok(holds(6)(check(stateWith())));
  github({ prs: [pr({ statusCheckRollup: [ci('SUCCESS', ago(20)), ci('FAILURE', ago(10))] })] });
  assert.ok(holds(5)(check(stateWith())));
  // Commit statuses count per context: a newer green status of one context hides no red one of another.
  const status = (context, state, startedAt) => ({ __typename: 'StatusContext', context, state, startedAt });
  github({ prs: [pr({ statusCheckRollup: [status('lint', 'ERROR', ago(20)), status('deploy', 'SUCCESS', ago(10))] })] });
  assert.ok(holds(5)(check(stateWith())));
  // A cancelled check is red, as its rerun may pass; an action-required one is no red one: a run would find nothing to fix or rerun.
  github({ prs: [pr({ statusCheckRollup: [ci('SUCCESS', ago(20)), ci('CANCELLED', ago(10))] })] });
  assert.ok(holds(5)(check(stateWith())));
  github({ prs: [pr({ statusCheckRollup: [ci('SUCCESS', ago(20)), ci('ACTION_REQUIRED', ago(10))] })] });
  assert.deepEqual(check(stateWith()), NOTHING);
  // Of runs that started in the same second, a failed one counts before a cancelled one, in either order.
  for (const rollup of [[ci('CANCELLED', ago(10)), ci('FAILURE', ago(10))], [ci('FAILURE', ago(10)), ci('CANCELLED', ago(10))]]) {
    github({ prs: [pr({ statusCheckRollup: rollup })] });
    assert.ok(holds(5)(check(stateWith())));
  }
});

test('catch-up 5 and 6: a start the full host has no room for is skipped with the host line, and a red head still starts', () => {
  // host.json allows 1 worker, and Orca runs one worker job in a listed terminal.
  const busy = [{ dispatchId: 'dispatch-0c3', outcome: 'in_progress', terminal: 'term-0d4' }];
  github({ prs: [pr()], workers: busy });
  const { skipped, ...rest } = check(stateWith(), { max: 1 });
  assert.deepEqual(rest, NOTHING);
  assert.equal(skipped.length, 1);
  assert.match(skipped[0], /^6 acme\/app#9: host: limit 1, full; /);
  github({ prs: [pr({ mergeable: 'CONFLICTING' })], workers: busy });
  assert.match(check(stateWith(), { max: 1 }).skipped[0], /^5 acme\/app#9: host: limit 1, full; /);
  github({ prs: [pr({ statusCheckRollup: [{ status: 'COMPLETED', conclusion: 'FAILURE' }] })], workers: busy });
  assert.deepEqual(check(stateWith(), { max: 1 }), { start: true, condition: 5, reason: `acme/app#9 is red or in conflict at ${HEAD}`, probe: false });
  // A worker row whose terminal is gone takes no slot.
  github({ prs: [pr()], workers: [{ ...busy[0], terminal: 'term-0e5' }] });
  const closed = (cwd, cmd, args, timeout) => (cmd === ORCA && args[0] === 'terminal' ? JSON.stringify({ ok: true, result: { terminals: [], truncated: false } }) : git(cwd, cmd, args, timeout));
  assert.ok(holds(6)(check(stateWith(), { max: 1, run: closed })));
  // A count that fails skips the conflict it was for, and a later red head still starts.
  github({ prs: [pr({ mergeable: 'CONFLICTING' }), pr({ number: 10, headRefName: 'feat/5-y', headRefOid: 'f'.repeat(40), statusCheckRollup: [{ status: 'COMPLETED', conclusion: 'FAILURE' }] })] });
  const uncounted = (cwd, cmd, args, timeout) => { if (cmd === ORCA) throw new Error('orca is gone'); return git(cwd, cmd, args, timeout); };
  const { skipped: failed, ...found } = check(stateWith(), { max: 1, run: uncounted });
  assert.deepEqual(found, { start: true, condition: 5, reason: `acme/app#10 is red or in conflict at ${'f'.repeat(40)}`, probe: false });
  assert.match(failed[0], /^5 acme\/app#9: host: .*orca is gone/);
});

test('catch-up 6: a green bot pull request without a review, verdict or recent claim for its head starts a run', () => {
  github({ prs: [pr()] });
  assert.deepEqual(check(stateWith()), { start: true, condition: 6, reason: `acme/app#9 has no review for ${HEAD}`, probe: false });
  // A pull request stacked on another branch is no bot pull request.
  github({ prs: [pr({ baseRefName: 'feat/4-base' })] });
  assert.deepEqual(check(stateWith()), NOTHING);
  github({ prs: [pr()] });
  assert.deepEqual(check(stateWith({ 'pr-acme+app+9.json': { repo: 'acme/app', pr: 9, reviewedHead: HEAD } })), NOTHING);
  assert.deepEqual(check(stateWith({ 'pr-acme+app+9.json': { repo: 'acme/app', pr: 9, handled: { head: HEAD, action: 'update' } } })), NOTHING);
  const claimed = stateWith(), claim = join(claimed, `claim-acme+app+9-${HEAD}`);
  mkdirSync(claim);
  utimesSync(claim, new Date(ago(5)), new Date(ago(5)));
  assert.deepEqual(check(claimed), NOTHING);
  utimesSync(claim, new Date(ago(25)), new Date(ago(25)));
  assert.ok(holds(6)(check(claimed)));
  // A head without checks passes while merge.requiredChecks is empty, also where the tip has runs.
  github({ prs: [pr({ statusCheckRollup: [] })] });
  assert.ok(holds(6)(check(stateWith())));
  assert.deepEqual(check(stateWith(), { run: gitWith('{ "merge": { "requiredChecks": ["test"] } }') }), NOTHING);
  github({ prs: [pr({ statusCheckRollup: [{ status: 'IN_PROGRESS', conclusion: '' }] })] });
  assert.deepEqual(check(stateWith()), NOTHING);
  // A head handled as fix that turned green, a check run again, starts a run once no run for that head is open.
  github({ prs: [pr()] });
  const fix = { repo: 'acme/app', pr: 9, handled: { head: HEAD, action: 'fix' } };
  assert.ok(holds(6)(check(stateWith({ 'pr-acme+app+9.json': { ...fix, runs: [{ startedAt: ago(30), head: HEAD, role: 'builder', result: 'done' }] } }))));
  assert.deepEqual(check(stateWith({ 'pr-acme+app+9.json': { ...fix, runs: [{ startedAt: ago(5), head: HEAD, role: 'builder', result: null }] } })), NOTHING);
  // So does a head handled as report, the red run's infrastructure report.
  assert.ok(holds(6)(check(stateWith({ 'pr-acme+app+9.json': { ...fix, handled: { head: HEAD, action: 'report' } } }))));
  // A conflict stays the fix's.
  github({ prs: [pr({ mergeable: 'CONFLICTING' })] });
  assert.deepEqual(check(stateWith({ 'pr-acme+app+9.json': fix })), NOTHING);
});

test('catch-up 5 and 6: the owner\'s pull request counts on any plain branch, with no issue', () => {
  const owned = gitWith('{ "review": { "reviewer": "owner" } }');
  github({ prs: [pr({ author: { login: 'owner' }, headRefName: 'docs-edit' })] });
  assert.deepEqual(check(stateWith(), { run: owned }), { start: true, condition: 6, reason: `acme/app#9 has no review for ${HEAD}`, probe: false });
  // A login matches in any case.
  assert.ok(holds(6)(check(stateWith(), { run: gitWith('{ "review": { "reviewer": "Owner" } }') })));
  // Without the policy's reviewer nobody is the owner.
  assert.deepEqual(check(stateWith()), NOTHING);
  // A fork's, or another author's, stays no bot pull request.
  github({ prs: [pr({ author: { login: 'owner' }, headRefName: 'docs-edit', isCrossRepository: true })] });
  assert.deepEqual(check(stateWith(), { run: owned }), NOTHING);
  github({ prs: [pr({ author: { login: 'stranger' }, headRefName: 'docs-edit' })] });
  assert.deepEqual(check(stateWith(), { run: owned }), NOTHING);
  // A branch that names a missing issue needs none; a stacked one waits for the default branch.
  github({ prs: [pr({ author: { login: 'owner' }, headRefName: 'feat/77-x' })] });
  assert.ok(holds(6)(check(stateWith(), { run: owned })));
  github({ prs: [pr({ author: { login: 'owner' }, headRefName: 'docs-edit', baseRefName: 'feat/5-x' })] });
  assert.deepEqual(check(stateWith(), { run: owned }), NOTHING);
  // A branch that is no plain name is named for the owner, also when an earlier condition returns.
  github({ prs: [pr({ author: { login: 'owner' }, headRefName: 'docs..edit', mergeable: 'CONFLICTING' })] });
  assert.deepEqual(check(stateWith(), { run: owned }), { ...NOTHING, unplain: ['acme/app#9'] });
  github({ runs: [run('failure')], prs: [pr({ author: { login: 'owner' }, headRefName: 'docs..edit' })] });
  assert.deepEqual(check(stateWith(), { run: owned }), { start: true, condition: 2, reason: `the default branch of acme/app is red at ${TIP} and has no report`, probe: false, unplain: ['acme/app#9'] });
});

test('catch-up 7: a dispatch past the stall limit, or a headless job whose result nobody read, starts a run', () => {
  // Pull request 4 is open and no bot pull request, so conditions 5 and 6 pass it.
  github({ prs: [pr({ number: 4, headRefName: 'docs-edit' })] });
  const job = (entry) => stateWith({ 'pr-acme+app+4.json': { repo: 'acme/app', pr: 4, dispatches: [entry] } });
  const STALLED = { start: true, condition: 7, reason: 'a dispatch or run of acme/app#4 has no result', probe: false };
  assert.deepEqual(check(job({ startedAt: ago(21) }), { run: workers([]) }), STALLED);
  // Within the limit no worker list is read: the default runner cannot answer one.
  assert.deepEqual(check(job({ startedAt: ago(10) })), NOTHING);
  assert.deepEqual(check(job({ startedAt: ago(30), result: 'merged' })), NOTHING);
  const result = join(mkdtempSync(join(tmpdir(), 'cl-catch-up-job-')), 'result.json');
  writeFileSync(result, '{}');
  assert.ok(holds(7)(check(stateWith({ 'pr-acme+app+4.json': { repo: 'acme/app', pr: 4, runs: [{ startedAt: ago(1), resultFile: result }] } }))));
  // A closed pull request's dispatch starts nothing.
  github();
  assert.deepEqual(check(job({ startedAt: ago(21) })), NOTHING);
});

test('catch-up 7: a result file older than the start is an earlier dispatch\'s', () => {
  github({ prs: [pr({ number: 4, headRefName: 'docs-edit' })] });
  const resultFile = join(mkdtempSync(join(tmpdir(), 'cl-catch-up-worktree-')), '.cedarloom-result.md');
  writeFileSync(resultFile, 'DONE');
  const state = stateWith({ 'pr-acme+app+4.json': { repo: 'acme/app', pr: 4, dispatches: [{ startedAt: ago(10), resultFile }] } });
  utimesSync(resultFile, new Date(ago(60)), new Date(ago(60)));
  assert.deepEqual(check(state), NOTHING);
  utimesSync(resultFile, new Date(ago(1)), new Date(ago(1)));
  assert.ok(holds(7)(check(state)));
});

test('catch-up 7: an entry without a start time started when its state file was last written', () => {
  github({ prs: [pr({ number: 4, headRefName: 'docs-edit' })] });
  const state = stateWith({ 'pr-acme+app+4.json': { repo: 'acme/app', pr: 4, dispatches: [{ startedAt: null, role: 'worker' }] } });
  const file = join(state, 'pr-acme+app+4.json');
  utimesSync(file, new Date(ago(5)), new Date(ago(5)));
  assert.deepEqual(check(state, { run: workers([]) }), NOTHING);
  utimesSync(file, new Date(ago(25)), new Date(ago(25)));
  assert.ok(holds(7)(check(state, { run: workers([]) })));
  // Its result file counts even when a later state write made it look older than that start.
  const resultFile = join(mkdtempSync(join(tmpdir(), 'cl-catch-up-worktree-')), '.cedarloom-result.md');
  writeFileSync(resultFile, 'DONE');
  utimesSync(resultFile, new Date(ago(10)), new Date(ago(10)));
  const reported = stateWith({ 'pr-acme+app+4.json': { repo: 'acme/app', pr: 4, dispatches: [{ startedAt: null, role: 'worker', resultFile }] } });
  utimesSync(join(reported, 'pr-acme+app+4.json'), new Date(ago(5)), new Date(ago(5)));
  assert.ok(holds(7)(check(reported)));
});

test('catch-up 7: a worker past the limit that Orca shows working in its worktree is no stall', () => {
  github({ prs: [pr({ number: 4, headRefName: 'docs-edit' })] });
  const worktree = mkdtempSync(join(tmpdir(), 'cl-catch-up-worktree-'));
  const state = stateWith({ 'pr-acme+app+4.json': { repo: 'acme/app', pr: 4, dispatches: [{ startedAt: ago(30), resultFile: join(worktree, '.cedarloom-result.md') }] } });
  const sweep = (rows, source) => check(state, { run: workers(rows, source) });
  assert.deepEqual(
    [sweep([row(worktree, 'in_progress')]), sweep([row('/elsewhere', 'in_progress')]), sweep([row(worktree, 'succeeded')]), sweep([row(worktree, 'in_progress', 'exited')])].map((r) => r.condition),
    [null, 7, 7, 7],
  );
  // A list bound to one Orca run could miss the worker: the sweep fails rather than release it.
  assert.deepEqual(sweep([row(worktree, 'in_progress')], 'bound'), { start: true, condition: 'failed', reason: "Orca's worker list covers bound, not every run", probe: false });
});

test('catch-up 7: a worker Orca lists on a later page of its worker list is no stall', () => {
  github({ prs: [pr({ number: 4, headRefName: 'docs-edit' })] });
  const worktree = mkdtempSync(join(tmpdir(), 'cl-catch-up-worktree-'));
  const state = stateWith({ 'pr-acme+app+4.json': { repo: 'acme/app', pr: 4, dispatches: [{ startedAt: ago(30), resultFile: join(worktree, '.cedarloom-result.md') }] } });
  // The worker is the only row of page 2; page 1 holds another worktree's.
  const paged = (source) => (cwd, cmd, args, timeout) => {
    const pages = {
      'orchestration worker-list --full --json --limit 100': { workers: [row('/elsewhere', 'in_progress')], scope: { source: 'all' }, page: { nextCursor: 'cursor-2' } },
      'orchestration worker-list --full --json --limit 100 --cursor cursor-2': { workers: [row(worktree, 'in_progress')], scope: { source }, page: { nextCursor: null } },
    };
    return cmd === ORCA && pages[args.join(' ')] ? JSON.stringify({ ok: true, result: pages[args.join(' ')] }) : git(cwd, cmd, args, timeout);
  };
  assert.deepEqual(check(state, { run: paged('all') }), NOTHING);
  assert.deepEqual(check(state, { run: paged('bound') }), { start: true, condition: 'failed', reason: "Orca's worker list covers bound, not every run", probe: false });
});

test('catch-up: the first condition that holds names the run', () => {
  github({ runs: [run('failure')], asked: [OWNER_ANSWER], prs: [pr({ mergeable: 'CONFLICTING' })] });
  assert.ok(holds(2)(check(stateWith({ 'pr-acme+app+4.json': { repo: 'acme/app', pr: 4, runs: [{ startedAt: ago(30) }] } }))));
  github({ asked: [OWNER_ANSWER], prs: [pr({ mergeable: 'CONFLICTING' })] });
  assert.ok(holds(3)(check(stateWith())));
  github({ prs: [pr({ mergeable: 'CONFLICTING' })] });
  assert.ok(holds(1)(check(stateWith({ 'pr-acme+app+4.json': { repo: 'acme/app', pr: 4, mergeCommandAt: ago(1), runs: [{ startedAt: ago(30) }] } }))));
});

test('catch-up: a failed read starts a run that reports it', () => {
  github({ skip: 'pr' });
  assert.deepEqual(check(stateWith()), { start: true, condition: 'failed', reason: 'not faked: pr list -R acme/app --state open --limit 1000 --json number,author,baseRefName,headRefName,headRefOid,isCrossRepository,mergeable,statusCheckRollup', probe: false });
  github();
  assert.deepEqual(check(stateWith({ 'pr-acme+app+9.json': 'cut' })), { start: true, condition: 'failed', reason: 'pr-acme+app+9.json is unreadable', probe: false });
  // A state whose name names no repository could hold a merge command nobody confirmed.
  assert.deepEqual(check(stateWith({ 'pr-12.json': { repo: 'acme/app', pr: 12, mergeCommandAt: ago(20) } })), { start: true, condition: 'failed', reason: 'pr-12.json is unreadable', probe: false });
  const broken = stateWith({}, null);
  writeFileSync(join(broken, 'counts-2026-11-20.json'), '{ "runs": ');
  assert.deepEqual(check(broken), { start: true, condition: 'failed', reason: 'counts-2026-11-20.json is unreadable', probe: false });
  // A cut optional file is no missing one: the run reports it, also on a day that still needs the probe.
  const cut = stateWith({}, { runs: 1, workerStarts: 0, catchUp: 0, prs: {} });
  writeFileSync(join(cut, 'red-main-acme+app.json'), '{ "sha": ');
  assert.deepEqual(check(cut), { start: true, condition: 'failed', reason: 'red-main-acme+app.json is unreadable', probe: true });
  // A null root is no missing file either.
  writeFileSync(join(cut, 'red-main-acme+app.json'), 'null');
  assert.deepEqual(check(cut), { start: true, condition: 'failed', reason: 'red-main-acme+app.json is unreadable', probe: true });
});

test('catch-up: a precheck near its 90-second limit starts the run, which reports it', () => {
  github();
  let at = 0;
  const timeouts = [];
  // The first gh read takes 90 seconds: the next command would start past the limit.
  const slow = (cwd, cmd, args, timeout) => { timeouts.push(timeout); if (cmd === 'gh') at += 90_000; return git(cwd, cmd, args, timeout); };
  assert.deepEqual(catchUp({ clones: [CLONE], state: stateWith(), now: NOW, run: slow, queue: () => [], clock: () => at }), { start: true, condition: 'failed', reason: 'the 90-second limit nears', probe: false });
  // A command may take only what is left of the limit, less the 5-second margin.
  assert.equal(timeouts[0], 85_000);
});

test('catch-up: a daily limit reached starts no run and says which', () => {
  github({ runs: [run('failure')] });
  assert.deepEqual(check(stateWith({}, { runs: 320, workerStarts: 0, catchUp: 1, prs: {} })), { start: false, condition: null, reason: 'the daily limit of 320 runs is reached', probe: false });
  assert.deepEqual(check(stateWith({}, { runs: 200, workerStarts: 120, catchUp: 1, prs: {} })), { start: false, condition: null, reason: 'the daily limit of 120 worker starts is reached', probe: false });
  assert.ok(holds(2)(check(stateWith({}, { runs: 319, workerStarts: 119, catchUp: 1, prs: {} }))));
});

test('catch-up: a pull request that had 12 runs today, or is held, starts none', () => {
  github({ prs: [pr()] });
  assert.deepEqual(check(stateWith({}, { runs: 12, workerStarts: 0, catchUp: 1, prs: { 'acme/app#9': 12 } })), SPENT);
  assert.ok(holds(6)(check(stateWith({}, { runs: 11, workerStarts: 0, catchUp: 1, prs: { 'acme/app#9': 11 } }))));
  assert.deepEqual(check(stateWith({ 'pr-acme+app+9.json': { repo: 'acme/app', pr: 9, held: 'a question to the owner' } })), NOTHING);
  github();
  assert.deepEqual(check(stateWith({ 'pr-acme+app+9.json': { repo: 'acme/app', pr: 9, mergeCommandAt: ago(1) } }, { runs: 12, workerStarts: 0, catchUp: 1, prs: { 'acme/app#9': 12 } })), SPENT);
});

test('catch-up: the counts start again at the UTC day\'s start, with the probe', () => {
  github();
  const state = stateWith({}, { runs: 320, workerStarts: 120, catchUp: 1, prs: { 'acme/app#9': 12 } });
  assert.equal(check(state, { now: new Date('2026-11-20T23:59:59Z') }).start, false);
  assert.deepEqual(check(state, { now: new Date('2026-11-21T00:00:01Z') }), { start: true, condition: 'probe', reason: 'no catch-up run started today', probe: true });
});

test('catch-up: while no catch-up run started today, the run starts and takes the probe', () => {
  github();
  assert.deepEqual(check(stateWith({}, null)), { start: true, condition: 'probe', reason: 'no catch-up run started today', probe: true });
  github({ runs: [run('failure')] });
  assert.ok(holds(2, true)(check(stateWith({}, { runs: 4, workerStarts: 1, catchUp: 0, prs: {} }))));
});

test('catch-up: the command line exits 0 to start a run and 1 to start none, with the JSON line', () => {
  const precheck = fileURLToPath(new URL('../skills/coordinate/precheck.mjs', import.meta.url));
  const state = mkdtempSync(join(tmpdir(), 'cl-catch-up-cli-'));
  // Today and tomorrow: the child may read its clock after UTC midnight.
  for (const at of [Date.now(), Date.now() + 86_400_000]) writeFileSync(join(state, `counts-${new Date(at).toISOString().slice(0, 10)}.json`), JSON.stringify({ runs: 320, workerStarts: 0, catchUp: 1, prs: {} }));
  const limit = ['--host-limit', '/h', '--project', 'app', '--prompts', '/p/prompts'];
  const at = spawnSync(process.execPath, [precheck, '--catch-up', '/p', '--orca', '/opt/orca/bin/orca', ...limit, '--state', state], { encoding: 'utf8' });
  assert.equal(at.status, 1);
  assert.deepEqual(JSON.parse(at.stdout), { start: false, condition: null, reason: 'the daily limit of 320 runs is reached', probe: false });
  // --catch-up is read wherever it stands.
  const later = spawnSync(process.execPath, [precheck, '--state', state, '--orca', '/opt/orca/bin/orca', ...limit, '--catch-up', '/p'], { encoding: 'utf8' });
  assert.equal(later.status, 1);
  assert.deepEqual(JSON.parse(later.stdout), { start: false, condition: null, reason: 'the daily limit of 320 runs is reached', probe: false });
  // No clone, or an Orca executable that is no absolute path: the run starts and reports it.
  for (const args of [['--orca', '/opt/orca/bin/orca'], ['/p'], ['/p', '--orca', 'orca']]) {
    const bad = spawnSync(process.execPath, [precheck, '--catch-up', ...args, ...limit], { encoding: 'utf8' });
    assert.equal(bad.status, 0);
    assert.deepEqual(JSON.parse(bad.stdout), { start: true, condition: 'failed', reason: 'usage: node precheck.mjs --catch-up <clones...> --orca <absolute path of the Orca executable> --host-limit <absolute host lock folder> --project <project> --prompts <folder>... [--state <folder>]', probe: false });
  }
});

test('catch-up: a repository with issues off is named and skips its issue reads, and the other repositories are still read', () => {
  const both = (state) => catchUp({ clones: [CLONE, LIB], state, now: NOW, run: git, queue: () => [] });
  github({ issues: false, lib: { asked: [OWNER_ANSWER] } });
  assert.deepEqual(both(stateWith()), { start: true, condition: 3, reason: 'acme/lib#3 has an answer', probe: false, issuesOff: ['acme/app'] });
  // The day's probe passes while the other repository is fine.
  github({ issues: false, lib: {} });
  assert.deepEqual(both(stateWith({}, null)), { start: true, condition: 'probe', reason: 'no catch-up run started today', probe: true, issuesOff: ['acme/app'] });
  // Its pull requests are still read.
  github({ issues: false, prs: [pr()], lib: {} });
  const ready = { repo: 'acme/app', pr: 9, reviewedHead: HEAD, handled: { head: HEAD, action: 'merge' } };
  assert.deepEqual(both(stateWith({ 'pr-acme+app+9.json': ready })), { start: true, condition: 4, reason: 'acme/app#9 is merge-ready', probe: false, issuesOff: ['acme/app'] });
  // A red tip in the same repository still names it.
  github({ issues: false, runs: [run('failure')], lib: {} });
  assert.deepEqual(both(stateWith()), { start: true, condition: 2, reason: `the default branch of acme/app is red at ${TIP} and has no report`, probe: false, issuesOff: ['acme/app'] });
});

test('catch-up: one state folder holds the pull requests of every clone, and equal numbers in two repositories keep their own state', () => {
  github({ prs: [pr()], lib: { prs: [pr()] } });
  const both = (state) => catchUp({ clones: [CLONE, LIB], state, orca: ORCA, host: host(), readings: roomy, now: NOW, run: git, queue: () => [] });
  const handled = { pr: 9, reviewedHead: HEAD, handled: { head: HEAD, action: 'update' } };
  // acme/app#9's state answers its head; acme/lib#9 has none of its own, so it still waits for a review.
  assert.deepEqual(both(stateWith({ 'pr-acme+app+9.json': { repo: 'acme/app', ...handled } })), { start: true, condition: 6, reason: `acme/lib#9 has no review for ${HEAD}`, probe: false });
  assert.deepEqual(both(stateWith({ 'pr-acme+app+9.json': { repo: 'acme/app', ...handled }, 'pr-acme+lib+9.json': { repo: 'acme/lib', ...handled } })), NOTHING);
  // A merge-ready pull request of the second repository is named with its repository.
  const ready = { repo: 'acme/lib', pr: 9, reviewedHead: HEAD, handled: { head: HEAD, action: 'merge' } };
  assert.deepEqual(both(stateWith({ 'pr-acme+app+9.json': { repo: 'acme/app', ...handled }, 'pr-acme+lib+9.json': ready, 'tip-acme+lib.json': { sha: TIP, firstSeen: ago(11) } })), { start: true, condition: 4, reason: 'acme/lib#9 is merge-ready', probe: false });
  // A state under the file name of another repository's pull request fails the precheck.
  assert.deepEqual(both(stateWith({ 'pr-acme+lib+9.json': { repo: 'acme/app', ...handled } })), { start: true, condition: 'failed', reason: 'pr-acme+lib+9.json is unreadable', probe: false });
});

// The Orca item of a Land ask, as `orca bot item show 7 --json` prints it; every id and text is made up.
const BOT = { kind: 'bot', botId: 'bot-0a1', chatId: 'chat-0b2' }, OWNER = { kind: 'owner', device: 'device-0c3' };
const ASK = { id: 'e10', kind: 'commented', actor: BOT, data: { text: 'Land it?', ask: { context: 'Facts.', questions: [{ prompt: 'Land it?', options: [{ label: 'Land it' }, { label: 'Hold' }], recommended: 0 }] } }, at: ago(30) };
const YES = { id: 'e11', kind: 'commented', actor: OWNER, data: { text: 'Land it', requestId: 'request-0d4', answers: 'e10' }, at: ago(20) };
const RESUMED = { id: 'e12', kind: 'status', actor: OWNER, data: { from: 'needs_you', to: 'in_progress', cause: 'answer' }, at: ago(20) };
const HELD = { id: 'e13', kind: 'commented', actor: BOT, data: { text: 'owner answer: Hold' }, at: ago(10) };
const WORD = { id: 'e14', kind: 'commented', actor: OWNER, data: { text: 'Ask me again.' }, at: ago(5) };
const item = (events) => (cwd, cmd, args, timeout) => (cmd === ORCA && args.join(' ') === 'bot item show 7 --json'
  ? JSON.stringify({ id: 'call-0e5', ok: true, result: { item: { id: 'item-0f6', lastEventId: events.at(-1).id }, events }, _meta: { runtimeId: 'runtime-0a7' } })
  : git(cwd, cmd, args, timeout));

test('catch-up 4: an owner answer to the newest ask on the Land item of the accepted head starts a run; after an owner-answer hold any owner word does, at any head', () => {
  github({ prs: [pr()] });
  const asked = { repo: 'acme/app', pr: 9, reviewedHead: HEAD, handled: { head: HEAD, action: 'owner' }, ownerAsk: { item: 7, head: HEAD } };
  const sweep = (s, events) => catchUp({ clones: [CLONE], state: stateWith({ 'pr-acme+app+9.json': s, 'tip-acme+app.json': { sha: TIP, firstSeen: ago(11) } }), orca: ORCA, now: NOW, run: item(events), queue: () => [] });
  const WORDED = { start: true, condition: 4, reason: 'acme/app#9 has an owner word on its Land item', probe: false };

  const results = [
    sweep(asked, [ASK, YES, RESUMED]),
    sweep({ ...asked, held: 'owner answer: Hold' }, [ASK, YES, RESUMED, HELD, WORD]),
    sweep(asked, [ASK]),
    sweep({ ...asked, held: 'owner answer: Hold' }, [ASK, YES, RESUMED, HELD]),
    sweep({ ...asked, ownerAsk: { item: 7, head: 'e'.repeat(40) } }, [ASK, YES, RESUMED]),
    sweep({ ...asked, held: 'required check(s) failed on the head: ci' }, [ASK, YES, RESUMED]),
    // A comment that answers no ask leaves merge.mjs waiting, so it would start a run on every sweep.
    sweep(asked, [ASK, WORD]),
  ];
  // A push after the hold moves the head; the owner's word still ends the hold.
  github({ prs: [pr({ headRefOid: 'f'.repeat(40) })] });
  results.push(sweep({ ...asked, held: 'owner answer: Hold' }, [ASK, YES, RESUMED, HELD, WORD]));
  // A review bot's thread on the moved head leaves the held one to its owner word, not to a threads run.
  github({ prs: [pr({ headRefOid: 'f'.repeat(40) })], threads: [thread('PRRT_1', 'coderabbitai', 'Bot')] });
  results.push(sweep({ ...asked, held: 'owner answer: Hold' }, [ASK, YES, RESUMED, HELD, WORD]));

  assert.deepEqual(results, [WORDED, WORDED, NOTHING, NOTHING, NOTHING, NOTHING, NOTHING, WORDED, WORDED]);
});

test('catch-up 4: a Land item that cannot be read leaves the other conditions their run, and fails the sweep only when none holds', () => {
  const asked = { repo: 'acme/app', pr: 9, reviewedHead: HEAD, handled: { head: HEAD, action: 'owner' }, ownerAsk: { item: 7, head: HEAD } };
  const unreadable = (cwd, cmd, args, timeout) => {
    if (cmd === ORCA) throw new Error('item 7 not found');
    return git(cwd, cmd, args, timeout);
  };
  const sweep = () => catchUp({ clones: [CLONE], state: stateWith({ 'pr-acme+app+9.json': asked, 'tip-acme+app.json': { sha: TIP, firstSeen: ago(11) } }), orca: ORCA, now: NOW, run: unreadable, queue: () => [] });

  github({ prs: [pr(), pr({ number: 10, headRefName: 'feat/5-y', headRefOid: 'f'.repeat(40), statusCheckRollup: [{ status: 'COMPLETED', conclusion: 'FAILURE' }] })] });
  const other = sweep();
  github({ prs: [pr()] });
  const alone = sweep();

  assert.deepEqual(other, { start: true, condition: 5, reason: `acme/app#10 is red or in conflict at ${'f'.repeat(40)}`, probe: false });
  assert.deepEqual(alone, { start: true, condition: 'failed', reason: 'item 7 not found', probe: false });
});

// The event precheck's JSON line and exit code for kind, about acme/app#9 unless kind is pr_merged.
function event(kind, state, run = git) {
  const { line, code } = eventLine([...(kind === 'pr_merged' ? [] : ['--event', 'acme/app#9']), '--event-kind', kind, '--state', state, '--orca', ORCA, CLONE], { run, now: NOW });
  return { ...JSON.parse(line), code };
}
const READY = { repo: 'acme/app', pr: 9, reviewedHead: HEAD, handled: { head: HEAD, action: 'merge' } };

test('event precheck: ci_passed, ci_failed and pr_conflicted start a run only where step 3 of Every run would not end it', () => {
  github({ prs: [pr()] });
  // A held state ends every run of the pull request.
  assert.deepEqual(event('ci_passed', stateWith({ 'pr-acme+app+9.json': { ...READY, held: 'two verdicts for the head' } })), { start: false, pr: 'acme/app#9', kind: 'ci_passed', reason: 'acme/app#9 is held', code: 1 });
  // A review before CI, and a merge that waited for the checks, land on the green event.
  assert.equal(event('ci_passed', stateWith({ 'pr-acme+app+9.json': { repo: 'acme/app', pr: 9, reviewedHead: HEAD } })).code, 0);
  assert.equal(event('ci_passed', stateWith({ 'pr-acme+app+9.json': READY })).code, 0);
  assert.equal(event('ci_passed', stateWith({ 'pr-acme+app+9.json': { ...READY, handled: { head: HEAD, action: 'update' } } })).code, 1);
  assert.equal(event('ci_passed', stateWith({ 'pr-acme+app+9.json': READY, 'pr-acme+app+8.json': { repo: 'acme/app', pr: 8, mergeCommandAt: ago(60) } })).code, 1);
  // A failed event without a failed check, or with its fix started, starts nothing.
  assert.equal(event('ci_failed', stateWith()).code, 1);
  github({ prs: [pr({ statusCheckRollup: [{ status: 'COMPLETED', conclusion: 'FAILURE' }] })] });
  assert.equal(event('ci_failed', stateWith()).code, 0);
  assert.equal(event('ci_failed', stateWith({ 'pr-acme+app+9.json': { ...READY, handled: { head: HEAD, action: 'fix' } } })).code, 1);
  assert.equal(event('pr_conflicted', stateWith({ 'pr-acme+app+9.json': { ...READY, handled: { head: HEAD, action: 'fix' } } })).code, 1);
  assert.equal(event('pr_conflicted', stateWith({ 'pr-acme+app+9.json': READY })).code, 0);
  // A read that fails starts the run.
  gh.answer([]);
  assert.deepEqual(event('ci_passed', stateWith()), { start: true, pr: 'acme/app#9', kind: 'ci_passed', reason: 'precheck error: not faked: pr view 9 -R acme/app --json number,headRefOid,statusCheckRollup,state', code: 0 });
});

test('event precheck: a wake or a merged pull request starts a run only for a merge-ready pull request whose tip watch ended', () => {
  github({ prs: [pr({ number: 8, headRefOid: 'e'.repeat(40) }), pr()] });
  const files = { 'pr-acme+app+8.json': { repo: 'acme/app', pr: 8, reviewedHead: 'e'.repeat(40) }, 'pr-acme+app+9.json': READY, 'tip-acme+app.json': { sha: TIP, firstSeen: ago(11) } };
  assert.deepEqual(event('pr_merged', stateWith(files)), { start: true, pr: 'acme/app#9', kind: 'pr_merged', reason: 'acme/app#9 is merge-ready', code: 0 });
  assert.equal(event('wake', stateWith(files)).code, 0);
  // A tip the tip file does not name yet is young.
  assert.deepEqual(event('pr_merged', stateWith({ ...files, 'tip-acme+app.json': { sha: 'e'.repeat(40), firstSeen: ago(30) } })), { start: false, pr: null, kind: 'pr_merged', reason: `the watch of the tip ${TIP} of acme/app has not ended`, code: 1 });
  assert.equal(event('wake', stateWith({ ...files, 'tip-acme+app.json': { sha: TIP, firstSeen: ago(5) } })).code, 1);
  // A merge run's claim of the head holds it.
  const claimed = stateWith(files);
  mkdirSync(join(claimed, `merge-claim-acme+app+9-${HEAD}`));
  assert.deepEqual(event('pr_merged', claimed), { start: false, pr: null, kind: 'pr_merged', reason: 'no pull request of acme/app is merge-ready', code: 1 });
  // An unsettled review thread keeps the head from merge-ready.
  github({ prs: [pr()], threads: [thread('PRRT_1', 'stranger')] });
  assert.equal(event('wake', stateWith(files)).code, 1);
});

test('event precheck: a review or review comment starts one run for the unsettled threads of a trusted review bot at the reviewed head', () => {
  const trusting = gitWith('{ "trustedAuthors": ["coderabbitai[bot]"] }');
  github({ prs: [pr()], threads: [thread('PRRT_1', 'coderabbitai', 'Bot')] });
  const state = stateWith({ 'pr-acme+app+9.json': READY });
  assert.deepEqual(event('review', state, trusting), { start: true, pr: 'acme/app#9', kind: 'review', reason: `1 unsettled review thread(s) of a trusted review bot at ${HEAD}`, code: 0 });
  // Its claim holds the head, so the comments of one review start one run.
  assert.deepEqual(event('review_comment', state, trusting), { start: false, pr: 'acme/app#9', kind: 'review_comment', reason: `a run took the review threads at ${HEAD}`, code: 1 });
  // A claim older than stallMinutes is replaced.
  utimesSync(join(state, `review-claim-acme+app+9-${HEAD}`), new Date(ago(21)), new Date(ago(21)));
  assert.equal(event('review', state, trusting).code, 0);
  // Threads a run took at the head, a head not reviewed, a settled thread and a thread of anyone else start none; a bot thread after that run does.
  assert.equal(event('review', stateWith({ 'pr-acme+app+9.json': { ...READY, threadsTaken: { head: HEAD, ids: ['PRRT_1'] } } }), trusting).code, 1);
  assert.equal(event('review', stateWith({ 'pr-acme+app+9.json': { ...READY, threadsTaken: { head: HEAD, ids: ['PRRT_0'] } } }), trusting).code, 0);
  assert.equal(event('review', stateWith({ 'pr-acme+app+9.json': { ...READY, reviewedHead: 'e'.repeat(40) } }), trusting).code, 1);
  assert.equal(event('review', stateWith({ 'pr-acme+app+9.json': { ...READY, settled: ['PRRT_1'] } }), trusting).code, 1);
  assert.equal(event('review', stateWith({ 'pr-acme+app+9.json': READY })).code, 1);
});

test('event precheck: of two prechecks that find one stale review claim, only the one whose rename moves it aside starts a run', () => {
  const trusting = gitWith('{ "trustedAuthors": ["coderabbitai[bot]"] }');
  github({ prs: [pr()], threads: [thread('PRRT_1', 'coderabbitai', 'Bot')] });
  const state = stateWith({ 'pr-acme+app+9.json': READY }), claim = join(state, `review-claim-acme+app+9-${HEAD}`);
  mkdirSync(claim);
  utimesSync(claim, new Date(ago(21)), new Date(ago(21)));
  // The other precheck renames the stale claim away just before this one does.
  const rename = fs.renameSync;
  fs.renameSync = (from, to) => { if (from === claim) rename(claim, `${claim}.other`); return rename(from, to); };
  syncBuiltinESMExports();
  try {
    assert.deepEqual(event('review', state, trusting), { start: false, pr: 'acme/app#9', kind: 'review', reason: `a run took the review threads at ${HEAD}`, code: 1 });
  } finally {
    fs.renameSync = rename;
    syncBuiltinESMExports();
  }
});
