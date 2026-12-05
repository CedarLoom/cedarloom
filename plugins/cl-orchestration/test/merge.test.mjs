import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { merge } from '../skills/coordinate/merge.mjs';
import { sh } from '../skills/coordinate/policy.mjs';
import { githubOrigin, initRepo } from './git-repo.mjs';

const SCRIPT = fileURLToPath(new URL('../skills/coordinate/merge.mjs', import.meta.url));
const folder = (prefix) => mkdtempSync(join(tmpdir(), prefix));
const NOW = new Date('2026-11-20T12:00:00Z');
const minutesAgo = (m) => new Date(NOW.getTime() - m * 60_000).toISOString();
const REPO = 'owner/project';
const [BEFORE, MERGE_COMMIT, OTHER] = ['e', 'c', 'f'].map((c) => c.repeat(40));

// The origin: main holds the policy, feat/1-x a plain change and feat/2-owner a change of an owner-only file. The bot's project checkout and its scratch clone come from it.
const origin = folder('cl-origin-');
const git = initRepo(origin);
const head = (branch, files, from = 'main') => {
  git('checkout', '-q', '-b', branch, from);
  for (const [path, text] of Object.entries(files)) { mkdirSync(join(origin, path, '..'), { recursive: true }); writeFileSync(join(origin, path), text); }
  git('add', '-A');
  git('commit', '-qm', branch);
  return git('rev-parse', 'HEAD').toString().trim();
};
head('policy', { 'cedarloom.json': '{ "merge": { "allowed": true, "requiredChecks": ["ci"], "mode": "disjoint" }, "review": { "reviewer": "acme-bot" } }' });
git('checkout', '-q', 'main');
git('merge', '-q', '--ff-only', 'policy');
const HEAD = head('feat/1-x', { 'src/x.txt': 'x\n' });
const OWNER_HEAD = head('feat/2-owner', { 'AGENTS.md': '# Agents\n' });
// Behind main and touching none of its files: the verdict is trial.
const TRIAL_HEAD = head('feat/3-trial', { 'src/t.txt': 't\n' }, 'main~1');
git('checkout', '-q', 'main');
// The tip GitHub reports is the origin's main, which the scratch clone fetches.
const TIP = git('rev-parse', 'main').toString().trim();
const project =join(folder('cl-project-'), 'project'), scratch = join(folder('cl-scratch-'), 'scratch');
git('clone', '-q', origin, project);
githubOrigin(project, origin);
git('clone', '-q', '--no-checkout', origin, scratch);
githubOrigin(scratch, origin);

// owner/other, the project's second repository: its policy allows no merge, and its pull request 1 shares owner/project's number.
const OTHER_REPO = 'owner/other';
const otherOrigin = folder('cl-origin-other-');
const otherGit = initRepo(otherOrigin);
writeFileSync(join(otherOrigin, 'cedarloom.json'), '{ "merge": { "allowed": false } }');
otherGit('add', '-A');
otherGit('commit', '-qm', 'policy');
otherGit('checkout', '-q', '-b', 'feat/1-y');
writeFileSync(join(otherOrigin, 'y.txt'), 'y\n');
otherGit('add', '-A');
otherGit('commit', '-qm', 'feat/1-y');
const OTHER_HEAD = otherGit('rev-parse', 'HEAD').toString().trim();
otherGit('checkout', '-q', 'main');
const OTHER_TIP = otherGit('rev-parse', 'main').toString().trim();
const otherProject = join(folder('cl-project-'), 'other'), otherScratch = join(folder('cl-scratch-'), 'scratch');
otherGit('clone', '-q', otherOrigin, otherProject);
githubOrigin(otherProject, otherOrigin, OTHER_REPO);
otherGit('clone', '-q', '--no-checkout', otherOrigin, otherScratch);
githubOrigin(otherScratch, otherOrigin, OTHER_REPO);

// A stand-in for gh: it logs each argument list to calls.jsonl and answers from world.json in the folder FAKE_GH names. pr merge writes the marker file merged when world.merge is 'merged'.
const bin = folder('cl-bin-');
writeFileSync(join(bin, 'gh'), `#!${process.execPath}
const fs = require('node:fs'), path = require('node:path');
const dir = process.env.FAKE_GH, args = process.argv.slice(2), [a, b, c] = args;
fs.appendFileSync(path.join(dir, 'calls.jsonl'), JSON.stringify(args) + '\\n');
const w = JSON.parse(fs.readFileSync(path.join(dir, 'world.json'), 'utf8')), merged = fs.existsSync(path.join(dir, 'merged'));
const say = (v) => process.stdout.write(JSON.stringify(v));
// world.prs holds owner/other's pull requests as owner/other#<n>.
const prOf = (n) => (args[args.indexOf('-R') + 1] === '${'owner/other'}' ? w.prs['${'owner/other'}#' + n] : w.prs[n]);
if (a === 'repo' && b === 'view') say({ defaultBranchRef: { name: w.defaultBranch ?? 'main' } });
// The edit time of one review by its node id: world.edited names the edited one.
else if (a === 'api' && b === 'graphql' && args.some((x) => x.startsWith('id='))) say({ data: { node: { lastEditedAt: args.includes('id=' + w.edited) ? '2026-11-20T11:30:00Z' : null } } });
else if (a === 'api' && b === 'graphql') say([{ data: { repository: { pullRequest: { reviewThreads: { nodes: w.threads } } } } }]);
else if (a === 'api' && b.includes('/branches/')) say({ commit: { sha: b.startsWith('repos/${'owner/other'}/') ? w.otherTip : w.tip } });
else if (a === 'api' && b.includes('/compare/')) say({ commits: w.compare.map((sha) => ({ sha })) });
// The reviews as the --jq filter prints them, one JSON object per line; world.reviews 'unreadable' fails as GitHub can.
else if (a === 'api' && b.includes('/reviews')) {
  if (w.reviews === 'unreadable') { process.stderr.write('HTTP 502\\n'); process.exit(1); }
  process.stdout.write(w.reviews.map((r) => JSON.stringify(r) + '\\n').join(''));
}
// Push runs answer a list by event; the list of one commit holds its runs of every event.
else if (a === 'run' && b === 'list') say(args.includes('--event') ? w.runs : [...w.runs, ...w.otherRuns].filter((r) => r.headSha === args[args.indexOf('--commit') + 1]));
else if (a === 'pr' && b === 'view' && args[args.indexOf('--json') + 1].includes('autoMergeRequest')) {
  const pr = prOf(c);
  if (w.merge === 'unreadable' || w.reread === 'unreadable') { process.stderr.write('HTTP 502\\n'); process.exit(1); }
  // world.reread: fields that the read after the command shows in place of an open pull request's.
  say(merged ? { state: 'MERGED', mergeCommit: { oid: '${MERGE_COMMIT}' }, mergedAt: '2026-11-20T12:00:30Z', headRefOid: w.mergedHead ?? pr.headRefOid, autoMergeRequest: null }
    : { state: 'OPEN', mergeCommit: null, mergedAt: null, headRefOid: w.mergedHead ?? pr.headRefOid, autoMergeRequest: w.merge === 'auto' ? { enabledAt: '2026-11-20T12:00:01Z' } : null, ...w.reread });
} else if (a === 'pr' && b === 'view') {
  // world.hold: the owner holds the pull request while its checks are read.
  if (w.hold && args.includes('headRefOid,statusCheckRollup')) fs.writeFileSync(w.hold, JSON.stringify({ ...JSON.parse(fs.readFileSync(w.hold, 'utf8')), held: 'owner asked to wait' }));
  // world.pushedHead: a push lands after the first read, while the checks are read.
  say(w.pushedHead && args.includes('headRefOid,statusCheckRollup') ? { ...prOf(c), headRefOid: w.pushedHead } : prOf(c));
}
else if (a === 'pr' && b === 'merge' && !args.includes('--disable-auto')) {
  if (w.clobber) fs.writeFileSync(w.clobber, '{');
  if (w.merge === 'fail') { process.stderr.write((w.mergeError ?? 'GraphQL: Head branch was modified') + '\\n'); process.exit(1); }
  if (w.merge === 'merged') fs.writeFileSync(path.join(dir, 'merged'), '');
} else if (!(a === 'pr' && b === 'merge')) { process.stderr.write('unexpected: ' + args.join(' ') + '\\n'); process.exit(1); }
`, { mode: 0o755 });
process.env.PATH = `${bin}:${process.env.PATH}`;

// A run of the check ci, which the policy requires, or of another check by name; it started 30 minutes ago unless startedAt says otherwise.
const ci = (status, conclusion, startedAt = minutesAgo(30), name = 'ci') => ({ __typename: 'CheckRun', name, workflowName: 'CI', status, conclusion, startedAt });
const openPr = (n, oid, branch) => ({ state: 'OPEN', headRefOid: oid, baseRefName: 'main', isCrossRepository: false, title: 'feat: add x', body: `Closes #${n}.`, headRefName: branch, headRepositoryOwner: { login: 'acme' }, author: { login: 'acme' }, commits: [{ messageHeadline: 'feat: add x', messageBody: 'Adds x.' }], statusCheckRollup: [ci('COMPLETED', 'SUCCESS')] });
// A review of the pull request, by default the project bot's approval: the login the test policy names as review.reviewer.
const approved = (commit, login = 'acme-bot', state = 'APPROVED') => ({ login, state, commit });
// The project bot's comment review of a commit, by default its approval verdict as it posts one on its own pull request; id is the review's node id.
const commented = (commit, body = `CedarLoom review: approved at ${commit}`, id = `R-${commit}`) => ({ login: 'acme-bot', state: 'COMMENTED', commit, body, id });
const run = (sha, status, conclusion, workflow, createdAt) => ({ databaseId: Date.parse(createdAt) / 1000 + workflow, headSha: sha, status, conclusion, workflowDatabaseId: workflow, createdAt });
const GREEN = [run(TIP, 'completed', 'success', 10, '2026-11-20T11:49:00Z'), run(BEFORE, 'completed', 'success', 10, '2026-11-20T11:00:00Z')];

// A bot home that lists REPO in repositories.json and whose state folder holds pr-<key>.json with an accepted head and verdict, the commit's subject and body files and a tip first seen 11 minutes ago.
function bot({ n = 1, oid = HEAD, branch = 'feat/1-x', action = 'merge', world = {}, files = {}, fields = {}, subject = `feat: add x (#${n})\n`, body = 'Adds x.\n' } = {}) {
  const home = folder('cl-bot-'), state = join(home, 'state'), gh = join(home, 'gh');
  mkdirSync(state);
  mkdirSync(gh);
  writeFileSync(join(home, 'repositories.json'), JSON.stringify([REPO]));
  const file = join(state, `pr-owner+project+${n}.json`);
  writeFileSync(file, JSON.stringify({ repo: REPO, pr: n, branch, project, clones: [scratch], reviewedHead: oid, reviewUrl: `https://github.com/${REPO}/pull/${n}#pullrequestreview-1`, riskClass: 'routine', updatedAt: minutesAgo(60), handled: { head: oid, action }, ...fields }));
  writeFileSync(join(state, 'tip-owner+project.json'), JSON.stringify({ sha: TIP, firstSeen: minutesAgo(11), passed: null }));
  writeFileSync(join(state, `pr-owner+project+${n}-subject.txt`), subject);
  if (body !== null) writeFileSync(join(state, `pr-owner+project+${n}-body.md`), body);
  for (const [name, text] of Object.entries(files)) writeFileSync(join(home, name), text);
  writeFileSync(join(gh, 'world.json'), JSON.stringify({ tip: TIP, runs: GREEN, otherRuns: [], compare: [], threads: [], merge: 'merged', reviews: [approved(fields.reviewedHead ?? oid)], ...world, clobber: world.clobber ? file : null, hold: world.hold ? file : null, prs: { [n]: openPr(n, oid, branch), ...world.prs } }));
  let t = NOW.getTime();
  // run, when given, answers in place of the real commands.
  const call = (method = 'squash', run) => {
    process.env.FAKE_GH = gh;
    const result = merge(file, { method, runId: 'run-1' }, { run, now: () => new Date(t), sleep: (ms) => { t += ms; } });
    // Released on every path: no lock and no renamed one is left.
    assert.deepEqual(readdirSync(state).filter((name) => name.startsWith('lock')), []);
    return result;
  };
  const calls = () => (existsSync(join(gh, 'calls.jsonl')) ? readFileSync(join(gh, 'calls.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line)) : []);
  const read = (name) => JSON.parse(readFileSync(join(state, name), 'utf8'));
  return { home, state, file, call, calls, read };
}
const merges = (calls) => calls.filter(([a, b]) => a === 'pr' && b === 'merge');
// The repository's wake that a merge arms: a minute after the watch of the merge commit, merged at 12:00:30, ends.
const LANDED = { tip: MERGE_COMMIT, at: '2026-11-20T12:11:30+00:00' };

test('merge: a pull request whose checks pass merges with one gh pr merge pinned to the accepted head, then the log, the state and the tip record it', () => {
  const b = bot();
  assert.deepEqual(b.call(), { outcome: 'merged', reason: `merged ${HEAD} as ${MERGE_COMMIT}`, tipWake: LANDED });
  assert.deepEqual(merges(b.calls()), [['pr', 'merge', '1', '-R', REPO, '--squash', '--match-head-commit', HEAD, '--subject', 'feat: add x (#1)', '--body-file', join(b.state, 'pr-owner+project+1-body.md')]]);
  assert.equal(readFileSync(join(b.state, 'merge-log.md'), 'utf8'), `- 2026-11-20T12:00:30Z ${REPO} #1 reviewed ${HEAD} merged ${HEAD} commit ${MERGE_COMMIT} review https://github.com/${REPO}/pull/1#pullrequestreview-1 run run-1\n`);
  const s = b.read('pr-owner+project+1.json');
  assert.deepEqual([s.mergeCommandAt, s.mergedAt, s.held], ['2026-11-20T12:00:00.000Z', '2026-11-20T12:00:30Z', undefined]);
  // The second versioned write: the watch wrote the tip as passed first.
  assert.deepEqual(b.read('tip-owner+project.json'), { sha: MERGE_COMMIT, firstSeen: '2026-11-20T12:00:30Z', passed: TIP, wake: true, version: 2 });
});

test('merge: a rebase passes no subject or body', () => {
  const b = bot();
  assert.equal(b.call('rebase').outcome, 'merged');
  assert.deepEqual(merges(b.calls()), [['pr', 'merge', '1', '-R', REPO, '--rebase', '--match-head-commit', HEAD]]);
});

// A run in place of the real commands that calls at(what) before the verdict, the reviews read (the last read before the lock) and the merge command.
const watching = (at) => (cwd, cmd, args) => {
  if (args[0]?.endsWith('merge-checks.mjs')) at('verdict');
  else if (cmd === 'gh' && args[0] === 'api' && args[1].endsWith('/reviews?per_page=100')) at('reviews');
  else if (cmd === 'gh' && args[0] === 'pr' && args[1] === 'merge') at('merge');
  return sh(cwd, cmd, args);
};

test('merge: the merge lock is held for the merge command only, not while the verdict and the approval are read', () => {
  const b = bot();
  const held = [];

  assert.equal(b.call('squash', watching((what) => held.push([what, existsSync(join(b.state, 'lock'))]))).outcome, 'merged');

  assert.deepEqual(held, [['verdict', false], ['reviews', false], ['merge', true]]);
});

test('merge: a merge commit whose wake another run armed keeps that wake and arms none', () => {
  const b = bot();
  const armed = { sha: MERGE_COMMIT, firstSeen: '2026-11-20T12:00:40Z', passed: TIP, wake: true, version: 5 };
  const result = b.call('squash', watching((what) => { if (what === 'merge') writeFileSync(join(b.state, 'tip-owner+project.json'), JSON.stringify(armed)); }));
  assert.deepEqual([result, b.read('tip-owner+project.json')], [{ outcome: 'merged', reason: `merged ${HEAD} as ${MERGE_COMMIT}` }, armed]);
});

test('merge: a lock another run took while the checks were read answers wait with a wake a minute on, leaves the lock and merges nothing', () => {
  const b = bot();
  const holder = JSON.stringify({ pid: process.pid, start: null, pr: 2, head: OTHER, takenAt: NOW.toISOString() });
  const taken = (what) => { if (what === 'reviews') { mkdirSync(join(b.state, 'lock')); writeFileSync(join(b.state, 'lock', 'holder.json'), holder); } };
  process.env.FAKE_GH = join(b.home, 'gh');

  const result = merge(b.file, { method: 'squash', runId: 'run-1' }, { run: watching(taken), now: () => NOW });

  assert.deepEqual(result, { outcome: 'wait', reason: 'the merge lock is held', wakeAt: '2026-11-20T12:01:00+00:00' });
  assert.equal(readFileSync(join(b.state, 'lock', 'holder.json'), 'utf8'), holder);
  assert.deepEqual([merges(b.calls()), b.read('pr-owner+project+1.json').mergeCommandAt], [[], undefined]);
});

test('merge: of two pull requests green in the same minute, the one whose tip the other\'s merge moved waits for the new tip\'s watch, which that merge armed', () => {
  const b = bot();
  // The other pull request lands between this run's reads and its lock: GitHub's tip and the tip file then name its merge commit.
  const landed = (what) => {
    if (what !== 'reviews') return;
    const world = join(b.home, 'gh', 'world.json');
    writeFileSync(world, JSON.stringify({ ...JSON.parse(readFileSync(world, 'utf8')), tip: MERGE_COMMIT }));
    writeFileSync(join(b.state, 'tip-owner+project.json'), JSON.stringify({ sha: MERGE_COMMIT, firstSeen: '2026-11-20T11:59:30Z', passed: TIP, wake: true, version: 3 }));
  };

  const result = b.call('squash', watching(landed));

  assert.deepEqual(result, { outcome: 'wait', reason: `the default branch moved to ${MERGE_COMMIT} before the merge lock was taken` });
  assert.deepEqual(merges(b.calls()), []);
});

test('merge: a lock over 15 minutes old is removed and taken', () => {
  const b = bot();
  mkdirSync(join(b.state, 'lock'));
  writeFileSync(join(b.state, 'lock', 'holder.json'), JSON.stringify({ pid: process.pid, start: null, pr: 2, head: OTHER, takenAt: minutesAgo(16) }));
  assert.equal(b.call().outcome, 'merged');
});

test('merge: the watch waits for a young tip, a run on the tip, an expected workflow and an unconfirmed merge command', () => {
  const young = bot();
  writeFileSync(join(young.state, 'tip-owner+project.json'), JSON.stringify({ sha: TIP, firstSeen: minutesAgo(9), passed: null }));
  // The first wait for the tip arms the repository's wake a minute after its watch ends; the next finds it armed.
  assert.deepEqual(young.call(), { outcome: 'wait', reason: `the tip ${TIP} is younger than 10 minutes`, tipWake: { tip: TIP, at: '2026-11-20T12:02:00+00:00' } });
  assert.deepEqual(young.call(), { outcome: 'wait', reason: `the tip ${TIP} is younger than 10 minutes` });
  // Where the previous commit's push runs took longer than the watch, the wake comes a minute after that time.
  const slow = bot({ world: { runs: [GREEN[0], { ...GREEN[1], updatedAt: '2026-11-20T11:20:00Z' }] } });
  writeFileSync(join(slow.state, 'tip-owner+project.json'), JSON.stringify({ sha: TIP, firstSeen: minutesAgo(9), passed: null }));
  assert.deepEqual(slow.call(), { outcome: 'wait', reason: `the tip ${TIP} is younger than 10 minutes`, tipWake: { tip: TIP, at: '2026-11-20T12:12:00+00:00' } });

  const running = bot({ world: { runs: [run(TIP, 'in_progress', null, 10, '2026-11-20T11:49:00Z'), ...GREEN.slice(1)] } });
  assert.deepEqual(running.call(), { outcome: 'wait', reason: `a run on the tip ${TIP} has not completed` });

  const expected = bot({ world: { runs: [...GREEN, run(BEFORE, 'completed', 'success', 11, '2026-11-20T11:00:01Z')] } });
  assert.deepEqual(expected.call(), { outcome: 'wait', reason: `1 expected workflow(s) have no run on the tip ${TIP} yet` });
  // After 30 minutes the workflow counts as not run.
  writeFileSync(join(expected.state, 'tip-owner+project.json'), JSON.stringify({ sha: TIP, firstSeen: minutesAgo(31), passed: null }));
  assert.equal(expected.call().outcome, 'merged');

  // GitHub's tip passed its watch, but the fetch finds another one.
  const moved = bot({ world: { tip: OTHER, runs: [run(OTHER, 'completed', 'success', 10, '2026-11-20T11:49:00Z')] } });
  writeFileSync(join(moved.state, 'tip-owner+project.json'), JSON.stringify({ sha: OTHER, firstSeen: minutesAgo(11), passed: null }));
  assert.deepEqual(moved.call(), { outcome: 'wait', reason: `the default branch moved to ${TIP} after its watch was read` });

  const unconfirmed = bot();
  writeFileSync(join(unconfirmed.state, 'pr-owner+project+3.json'), JSON.stringify({ repo: REPO, pr: 3, mergeCommandAt: minutesAgo(20) }));
  assert.deepEqual(unconfirmed.call(), { outcome: 'wait', reason: 'the merge of owner/project#3 is not confirmed' });
  assert.deepEqual(merges(running.calls()).concat(merges(young.calls()), merges(unconfirmed.calls())), []);
});

test('merge: an unreadable state file, one whose name names no repository, or a held merge command that has its log line keeps the watch waiting', () => {
  const unreadable = bot();
  writeFileSync(join(unreadable.state, 'pr-owner+project+3.json'), '{');
  assert.deepEqual(unreadable.call(), { outcome: 'wait', reason: 'pr-owner+project+3.json is unreadable' });

  const unnamed = bot();
  writeFileSync(join(unnamed.state, 'pr-3.json'), JSON.stringify({ repo: REPO, pr: 3, mergeCommandAt: minutesAgo(20) }));
  assert.deepEqual(unnamed.call(), { outcome: 'wait', reason: 'pr-3.json is unreadable' });

  for (const root of ['{}', '[]']) {
    const empty = bot();
    writeFileSync(join(empty.state, 'pr-owner+project+3.json'), root);
    assert.deepEqual(empty.call(), { outcome: 'wait', reason: 'pr-owner+project+3.json is unreadable' }, root);
  }

  const held = bot();
  writeFileSync(join(held.state, 'pr-owner+project+3.json'), JSON.stringify({ repo: REPO, pr: 3, mergeCommandAt: minutesAgo(20), held: 'the merge is not confirmed' }));
  writeFileSync(join(held.state, 'merge-log.md'), `- 2026-11-20T11:40:00Z ${REPO} #3 reviewed ${OTHER} merged ${OTHER} commit ${BEFORE} review none run run-0\n`);
  assert.deepEqual(held.call(), { outcome: 'wait', reason: 'the merge of owner/project#3 is not confirmed' });
});

test('merge: a run of another event on the tip is red, and one that runs holds the merge for at most 30 minutes', () => {
  const scheduled = (status, conclusion) => run(TIP, status, conclusion, 12, '2026-11-20T11:55:00Z');
  const failed = bot({ world: { otherRuns: [scheduled('completed', 'failure')] } });
  assert.deepEqual(failed.call(), { outcome: 'redMain', reason: `the default branch is red at ${TIP}` });

  const running = bot({ world: { otherRuns: [scheduled('in_progress', null)] } });
  assert.deepEqual(running.call(), { outcome: 'wait', reason: `a run on the tip ${TIP} has not completed` });
  writeFileSync(join(running.state, 'tip-owner+project.json'), JSON.stringify({ sha: TIP, firstSeen: minutesAgo(31), passed: null }));
  assert.equal(running.call().outcome, 'merged');

  // A newer run of the same workflow from another event hides no failed push run; it replaces a cancelled one.
  const pushRun = (conclusion) => [run(TIP, 'completed', conclusion, 10, '2026-11-20T11:49:00Z'), ...GREEN.slice(1)];
  const runsLater = bot({ world: { runs: pushRun('failure'), otherRuns: [run(TIP, 'in_progress', null, 10, '2026-11-20T11:55:00Z')] } });
  writeFileSync(join(runsLater.state, 'tip-owner+project.json'), JSON.stringify({ sha: TIP, firstSeen: minutesAgo(31), passed: null }));
  assert.deepEqual(runsLater.call(), { outcome: 'redMain', reason: `the default branch is red at ${TIP}` });
  assert.equal(runsLater.read('tip-owner+project.json').passed, null);
  const passedLater = bot({ world: { runs: pushRun('failure'), otherRuns: [run(TIP, 'completed', 'success', 10, '2026-11-20T11:55:00Z')] } });
  assert.deepEqual(passedLater.call(), { outcome: 'redMain', reason: `the default branch is red at ${TIP}` });
  assert.deepEqual([failed, runsLater, passedLater].flatMap((b) => merges(b.calls())), []);
  const replaced = bot({ world: { runs: pushRun('cancelled'), otherRuns: [run(TIP, 'completed', 'success', 10, '2026-11-20T11:55:00Z')] } });
  assert.equal(replaced.call().outcome, 'merged');
});

test('merge: a run that has not completed holds the merge past 30 minutes in place of the cancelled push run it replaces, and only a newer run of the same workflow replaces one', () => {
  const cancelled = [run(TIP, 'completed', 'cancelled', 10, '2026-11-20T11:49:00Z'), ...GREEN.slice(1)];
  const running = bot({ world: { runs: cancelled, otherRuns: [run(TIP, 'in_progress', null, 10, '2026-11-20T11:55:00Z')] } });
  writeFileSync(join(running.state, 'tip-owner+project.json'), JSON.stringify({ sha: TIP, firstSeen: minutesAgo(31), passed: null }));
  assert.deepEqual(running.call(), { outcome: 'wait', reason: `a run on the tip ${TIP} has not completed` });
  assert.equal(running.read('tip-owner+project.json').passed, null);

  const otherWorkflow = bot({ world: { runs: cancelled, otherRuns: [run(TIP, 'completed', 'success', 12, '2026-11-20T11:55:00Z')] } });
  assert.deepEqual(otherWorkflow.call(), { outcome: 'redMain', reason: `the default branch is red at ${TIP}` });
  const older = bot({ world: { runs: cancelled, otherRuns: [run(TIP, 'completed', 'success', 10, '2026-11-20T11:45:00Z')] } });
  assert.deepEqual(older.call(), { outcome: 'redMain', reason: `the default branch is red at ${TIP}` });
  assert.deepEqual([running, otherWorkflow, older].flatMap((b) => merges(b.calls())), []);
});

test('merge: a last passed tip that is no commit stops with an error', () => {
  const b = bot();
  writeFileSync(join(b.state, 'tip-owner+project.json'), JSON.stringify({ sha: TIP, firstSeen: minutesAgo(11), passed: 'main?x=1' }));
  assert.deepEqual(b.call(), { outcome: 'stop', reason: 'tip-owner+project.json holds no commit as the last passed tip', error: true });
});

test('merge: on a red tip only the pull request the answered report names merges, and only while the tip is the red commit', () => {
  const red = { runs: [run(TIP, 'completed', 'failure', 10, '2026-11-20T11:49:00Z'), ...GREEN.slice(1)] };
  const none = bot({ world: red });
  assert.deepEqual(none.call(), { outcome: 'redMain', reason: `the default branch is red at ${TIP}` });

  const other = bot({ world: red });
  writeFileSync(join(other.state, 'red-main-owner+project.json'), JSON.stringify({ sha: TIP, report: 'https://github.com/owner/project/issues/9', pr: 2 }));
  assert.deepEqual(other.call(), { outcome: 'redMain', reason: `the default branch is red at ${TIP}; its report names #2` });

  const moved = bot({ world: red });
  writeFileSync(join(moved.state, 'red-main-owner+project.json'), JSON.stringify({ sha: OTHER, report: 'https://github.com/owner/project/issues/9', pr: 1 }));
  assert.deepEqual(moved.call(), { outcome: 'redMain', reason: `the default branch is red at ${TIP}` });

  const named = bot({ world: red });
  writeFileSync(join(named.state, 'red-main-owner+project.json'), JSON.stringify({ sha: TIP, report: 'https://github.com/owner/project/issues/9', pr: 1 }));
  assert.equal(named.call().outcome, 'merged');
  // The red tip is not recorded as passed.
  assert.equal(named.read('tip-owner+project.json').passed, null);

  // A workflow that failed on a commit since the last passed watch and ran no more keeps the branch red.
  const since = bot({ world: { compare: [BEFORE, TIP], runs: [GREEN[0], run(BEFORE, 'completed', 'failure', 11, '2026-11-20T11:00:00Z')] } });
  writeFileSync(join(since.state, 'tip-owner+project.json'), JSON.stringify({ sha: TIP, firstSeen: minutesAgo(11), passed: OTHER }));
  assert.deepEqual(since.call(), { outcome: 'redMain', reason: `the default branch is red at ${TIP}` });
  assert.deepEqual([none, other, moved, since].flatMap((b) => merges(b.calls())), []);

  // A red tip the report names, then a stop behind the watch: the red tip is still not recorded as passed.
  const restarted = bot({ world: { ...red, prs: { 1: openPr(1, OTHER, 'feat/1-x') } } });
  writeFileSync(join(restarted.state, 'red-main-owner+project.json'), JSON.stringify({ sha: TIP, report: 'https://github.com/owner/project/issues/9', pr: 1 }));
  assert.deepEqual(restarted.call(), { outcome: 'restart', reason: `the head is ${OTHER}, not the accepted ${HEAD}` });
  assert.equal(restarted.read('tip-owner+project.json').passed, null);
});

test('merge: another pull request updated less than 30 minutes ago whose checks run holds the merge', () => {
  const b = bot({ world: { prs: { 2: { state: 'OPEN', statusCheckRollup: [{ __typename: 'CheckRun', status: 'IN_PROGRESS', conclusion: '' }] } } } });
  writeFileSync(join(b.state, 'pr-owner+project+2.json'), JSON.stringify({ repo: REPO, pr: 2, updatedAt: minutesAgo(5) }));
  assert.deepEqual(b.call(), { outcome: 'wait', reason: 'owner/project#2 waits for its checks after an update' });
  writeFileSync(join(b.state, 'pr-owner+project+2.json'), JSON.stringify({ repo: REPO, pr: 2, updatedAt: minutesAgo(31) }));
  assert.equal(b.call().outcome, 'merged');
});

test('merge: a new head, also one pushed while the checks are read, another verdict or an open review thread restarts the judgment', () => {
  assert.deepEqual(bot({ world: { prs: { 1: openPr(1, OTHER, 'feat/1-x') } } }).call(), { outcome: 'restart', reason: `the head is ${OTHER}, not the accepted ${HEAD}` });
  const pushed = bot({ world: { pushedHead: OTHER } });
  assert.deepEqual(pushed.call(), { outcome: 'restart', reason: `the head is ${OTHER}, not the accepted ${HEAD}` });
  assert.deepEqual(merges(pushed.calls()), []);
  assert.equal(pushed.read('pr-owner+project+1.json').mergeCommandAt, undefined);
  assert.deepEqual(bot({ action: 'trial' }).call(), { outcome: 'restart', reason: 'the verdict is merge, not trial' });
  const threads = bot({ world: { threads: [{ id: 'T1', isResolved: false, path: 'src/x.txt', line: 1, comments: { totalCount: 0, nodes: [] } }, { id: 'T2', isResolved: true }] } });
  assert.deepEqual(threads.call(), { outcome: 'restart', reason: '1 review thread(s) are unresolved' });
  assert.deepEqual(merges(threads.calls()), []);
});

// A bot whose pull request's checks are rollup.
const checked = (rollup) => bot({ world: { prs: { 1: { ...openPr(1, HEAD, 'feat/1-x'), statusCheckRollup: rollup } } } });
const holds = (cases) => {
  for (const [rollup, answer] of cases) {
    const b = checked(rollup);
    assert.deepEqual(b.call(), answer);
    assert.deepEqual(merges(b.calls()), []);
    assert.equal(b.read('pr-owner+project+1.json').mergeCommandAt, undefined);
  }
};

test('merge: a required check whose newest run failed or that has no run on the head stops, and so does a hold written while the checks are read', () => {
  const failed = { outcome: 'stop', reason: 'required check(s) failed on the head: ci' };
  holds([
    [[ci('COMPLETED', 'SUCCESS', minutesAgo(50)), ci('COMPLETED', 'FAILURE')], failed],
    // A skipped run, which has an end but no start, then a run again that failed.
    [[{ ...ci('COMPLETED', 'SKIPPED', '0001-01-01T00:00:00Z'), completedAt: minutesAgo(50) }, ci('COMPLETED', 'FAILURE')], failed],
    // Two runs that started in the same second.
    [[ci('COMPLETED', 'SUCCESS'), ci('COMPLETED', 'FAILURE')], failed],
    [[ci('COMPLETED', 'SUCCESS', minutesAgo(30), 'lint')], { outcome: 'stop', reason: 'required check(s) have no run on the head: ci' }],
  ]);
  const hold = bot({ world: { hold: true } });
  assert.deepEqual(hold.call(), { outcome: 'stop', reason: 'held: owner asked to wait' });
  assert.deepEqual(merges(hold.calls()), []);
});

test('merge: a required check that runs or is queued again on the head waits, and one that ran again and passed merges', () => {
  const running = { outcome: 'wait', reason: 'required check(s) still run on the head: ci' };
  holds([
    [[ci('COMPLETED', 'FAILURE', minutesAgo(50)), ci('IN_PROGRESS', '')], running],
    // A queued run again, which gh lists with the zero time.
    [[ci('COMPLETED', 'SUCCESS'), ci('QUEUED', '', '0001-01-01T00:00:00Z')], running],
  ]);
  // Beside a failed check the policy does not require.
  assert.equal(checked([ci('COMPLETED', 'FAILURE', minutesAgo(50)), ci('COMPLETED', 'SUCCESS'), ci('COMPLETED', 'FAILURE', minutesAgo(30), 'lint')]).call().outcome, 'merged');
});

test('merge: a trial verdict merges only while the default branch is the trial base', () => {
  const trial = { n: 3, oid: TRIAL_HEAD, branch: 'feat/3-trial', action: 'trial' };
  const moved = bot({ ...trial, fields: { trialBase: OTHER } });
  assert.deepEqual(moved.call(), { outcome: 'restart', reason: 'the default branch moved since the trial merge' });
  assert.deepEqual(merges(moved.calls()), []);
  assert.equal(bot({ ...trial, fields: { trialBase: TIP } }).call().outcome, 'merged');
});

test('merge: a fork, another base, a subject of more than one line, a missing body file or a review URL with whitespace stops for the owner', () => {
  const outer = folder('cl-outer-');
  initRepo(outer);
  mkdirSync(join(outer, 'scratch'));
  const stops = [
    [bot({ world: { prs: { 1: { ...openPr(1, HEAD, 'feat/1-x'), state: 'MERGED' } } } }), 'the pull request is MERGED'],
    [bot({ world: { defaultBranch: 'main..x', prs: { 1: { ...openPr(1, HEAD, 'feat/1-x'), baseRefName: 'main..x' } } } }), 'the default branch has no plain name'],
    [bot({ fields: { clones: [join(outer, 'scratch')] } }), 'the scratch clone is not the top folder of a clone of its own'],
    [bot({ world: { prs: { 1: { ...openPr(1, HEAD, 'feat/1-x'), isCrossRepository: true } } } }), 'the pull request comes from a fork'],
    [bot({ world: { prs: { 1: { ...openPr(1, HEAD, 'feat/1-x'), baseRefName: 'release' } } } }), "the pull request's base is not main"],
    [bot({ subject: 'feat: add x (#1)\nCloses #1\n' }), 'the subject file holds no single line'],
    [bot({ body: null }), 'no subject or body file: ENOENT'],
    [bot({ fields: { reviewUrl: 'https://github.com/owner/project/pull/1\n- forged line' } }), 'the state names no review URL without whitespace'],
  ];
  for (const [b, reason] of stops) {
    assert.deepEqual(b.call(), { outcome: 'stop', reason });
    assert.deepEqual(merges(b.calls()), []);
  }
});

test('merge: only a reviewed head that the reviewer login approved on GitHub merges: a state with no such review, a review of an older head, by another login or no approval stops, and reviews GitHub does not give stop with an error', () => {
  const unreviewed = `no review by acme-bot names the reviewed head ${HEAD}`;
  for (const [reviews, reason] of [
    [[], unreviewed], [[approved(OTHER)], unreviewed], [[approved(HEAD, 'acme')], unreviewed],
    [[approved(HEAD, 'acme-bot', 'CHANGES_REQUESTED')], `the latest review by acme-bot of the reviewed head ${HEAD} is CHANGES_REQUESTED, not an approval`],
    // A later comment review of the same head voids the approval.
    [[approved(HEAD), approved(HEAD, 'acme-bot', 'COMMENTED')], `the latest review by acme-bot of the reviewed head ${HEAD} is COMMENTED, not an approval`],
  ]) {
    const b = bot({ world: { reviews } });
    assert.deepEqual(b.call(), { outcome: 'stop', reason });
    assert.deepEqual(merges(b.calls()), []);
  }
  // A comment by another login after the approval leaves it standing.
  assert.equal(bot({ world: { reviews: [approved(HEAD), approved(HEAD, 'acme', 'COMMENTED')] } }).call().outcome, 'merged');
  // GitHub prints logins in their own case and compares them without it.
  assert.equal(bot({ world: { reviews: [approved(OTHER), approved(HEAD, 'Acme-Bot')] } }).call().outcome, 'merged');
  const unreadable = bot({ world: { reviews: 'unreadable' } });
  assert.deepEqual(unreadable.call(), { outcome: 'stop', reason: 'HTTP 502', error: true });
  assert.deepEqual(merges(unreadable.calls()), []);
});

test('merge: where the reviewer login opened the pull request, its unedited comment with the approval verdict of the reviewed head merges; another author, an older head, another body or an edit stops', () => {
  const own = { 1: { ...openPr(1, HEAD, 'feat/1-x'), author: { login: 'Acme-Bot' } } };
  assert.equal(bot({ world: { reviews: [commented(HEAD)], prs: own } }).call().outcome, 'merged');
  const notApproval = `the latest review by acme-bot of the reviewed head ${HEAD} is COMMENTED, not an approval`;
  for (const [world, reason] of [
    [{ reviews: [commented(HEAD)] }, notApproval],
    [{ reviews: [commented(OTHER)], prs: own }, `no review by acme-bot names the reviewed head ${HEAD}`],
    [{ reviews: [commented(HEAD, `CedarLoom review: findings at ${HEAD}`)], prs: own }, notApproval],
    [{ reviews: [commented(HEAD)], prs: own, edited: `R-${HEAD}` }, `the approval comment by acme-bot of the reviewed head ${HEAD} was edited at 2026-11-20T11:30:00Z`],
  ]) {
    const b = bot({ world });
    assert.deepEqual(b.call(), { outcome: 'stop', reason }, reason);
    assert.deepEqual(merges(b.calls()), []);
  }
});

test('merge: an owner-only file, a ready verdict, a state file of another pull request or a held state stops for the owner', () => {
  const owner = bot({ n: 2, oid: OWNER_HEAD, branch: 'feat/2-owner' });
  assert.deepEqual(owner.call(), { outcome: 'stop', reason: 'the verdict is owner: the owner merges it on GitHub' });
  assert.deepEqual(merges(owner.calls()), []);
  // A policy without merge.allowed gives ready, which leaves the pull request for the owner.
  const ready = bot();
  assert.deepEqual(ready.call('squash', (cwd, cmd, args) => (args[0]?.endsWith('merge-checks.mjs') ? JSON.stringify({ next: 'ready' }) : sh(cwd, cmd, args))), { outcome: 'stop', reason: 'the verdict is ready' });
  assert.deepEqual(merges(ready.calls()), []);
  const copied = bot({ fields: { pr: 2 } });
  assert.deepEqual(copied.call(), { outcome: 'stop', reason: 'pr-owner+project+1.json is no readable pull request state' });
  assert.deepEqual(copied.calls(), []);
  const held = bot();
  writeFileSync(held.file, JSON.stringify({ ...held.read('pr-owner+project+1.json'), held: 'unreviewed head' }));
  assert.deepEqual(held.call(), { outcome: 'stop', reason: 'held: unreviewed head' });
});

test('merge: the pre-merge command reads the pull request text and the commit message, and anything but exit 0 refuses the merge', () => {
  const seen = join(folder('cl-seen-'), 'stdin.txt');
  const pass = bot({ files: { 'pre-merge.json': JSON.stringify({ command: [process.execPath, '-e', 'require("node:fs").writeFileSync(process.argv[1], require("node:fs").readFileSync(0))', seen] }) } });
  assert.equal(pass.call().outcome, 'merged');
  assert.equal(readFileSync(seen, 'utf8'), 'feat: add x\n\nCloses #1.\n\nfeat/1-x\n\nacme/feat/1-x\n\nfeat: add x\nAdds x.\n\nfeat: add x (#1)\n\nAdds x.\n');

  const refusals = [
    [JSON.stringify({ command: [process.execPath, '-e', 'process.exit(3)'] }), 'the pre-merge command refused the merge (exit 3)'],
    [JSON.stringify({ command: [join(bin, 'absent')] }), 'the pre-merge command did not run: ENOENT'],
    ['{ "command": ', 'pre-merge.json is no JSON'],
    [JSON.stringify({ command: [] }), 'pre-merge.json names no program by its absolute path'],
    [JSON.stringify({ command: ['node', '-e', '0'] }), 'pre-merge.json names no program by its absolute path'],
  ];
  for (const [config, reason] of refusals) {
    const b = bot({ files: { 'pre-merge.json': config } });
    assert.deepEqual(b.call(), { outcome: 'stop', reason });
    assert.deepEqual(merges(b.calls()), []);
  }

  // A hold written while the checks ran, here by the pre-merge command, wins over the state read at the start.
  const hold = bot();
  writeFileSync(join(hold.home, 'pre-merge.json'), JSON.stringify({ command: [process.execPath, '-e', 'const fs = require("node:fs"); fs.writeFileSync(process.argv[1], JSON.stringify({ ...JSON.parse(fs.readFileSync(process.argv[1], "utf8")), held: "owner asked to wait" }))', hold.file] }));
  assert.deepEqual(hold.call(), { outcome: 'stop', reason: 'held: owner asked to wait' });
  assert.deepEqual(merges(hold.calls()), []);
});

test('merge: the pre-merge command sees none of the bot variables, and an unreadable configuration, 100 commits or another accepted head written meanwhile refuses', () => {
  const seen = join(folder('cl-env-'), 'env.txt');
  const env = bot({ files: { 'pre-merge.json': JSON.stringify({ command: [process.execPath, '-e', 'require("node:fs").writeFileSync(process.argv[1], String(process.env.FAKE_GH))', seen] }) } });
  assert.equal(env.call().outcome, 'merged');
  assert.equal(readFileSync(seen, 'utf8'), 'undefined');

  const unreadable = bot();
  mkdirSync(join(unreadable.home, 'pre-merge.json'));
  assert.deepEqual(unreadable.call(), { outcome: 'stop', reason: 'pre-merge.json is unreadable' });

  const commit = { messageHeadline: 'feat: add x', messageBody: '' };
  const long = bot({ world: { prs: { 1: { ...openPr(1, HEAD, 'feat/1-x'), commits: Array(100).fill(commit) } } }, files: { 'pre-merge.json': JSON.stringify({ command: [process.execPath, '-e', '0'] }) } });
  assert.deepEqual(long.call(), { outcome: 'stop', reason: 'the pull request has more commits than the pre-merge command is shown' });

  const accepted = bot();
  writeFileSync(join(accepted.home, 'pre-merge.json'), JSON.stringify({ command: [process.execPath, '-e', 'const fs = require("node:fs"); const s = JSON.parse(fs.readFileSync(process.argv[1], "utf8")); fs.writeFileSync(process.argv[1], JSON.stringify({ ...s, handled: { ...s.handled, head: process.argv[2] } }))', accepted.file, OTHER] }));
  assert.deepEqual(accepted.call(), { outcome: 'restart', reason: 'the state changed during the checks' });
  assert.deepEqual([unreadable, long, accepted].flatMap((b) => merges(b.calls())), []);
});

test('merge: a merge GitHub does not confirm within two minutes, a failed command or auto-merge holds the pull request for the owner', () => {
  const open = bot({ world: { merge: 'open' } });
  assert.deepEqual(open.call(), { outcome: 'stop', reason: 'the merge is not confirmed' });
  assert.equal(open.read('pr-owner+project+1.json').held, 'the merge is not confirmed');
  assert.equal(existsSync(join(open.state, 'merge-log.md')), false);

  const failed = bot({ world: { merge: 'fail' } });
  assert.deepEqual(failed.call(), { outcome: 'stop', reason: 'GitHub refused the merge: GraphQL: Head branch was modified' });

  const unreadable = bot({ world: { merge: 'unreadable' } });
  assert.deepEqual(unreadable.call(), { outcome: 'stop', reason: 'the merge is not confirmed: HTTP 502' });
  assert.equal(unreadable.read('pr-owner+project+1.json').held, 'the merge is not confirmed: HTTP 502');

  const auto = bot({ world: { merge: 'auto' } });
  assert.deepEqual(auto.call(), { outcome: 'stop', reason: 'the merge command turned on auto-merge' });
  assert.deepEqual(merges(auto.calls()).at(-1), ['pr', 'merge', '1', '-R', REPO, '--disable-auto']);
});

test('merge: a refused command whose read shows the pull request open at the accepted head with nothing merged holds that pull request only, and the next merge in the state folder goes on', () => {
  const refused = bot({ world: { merge: 'fail' } });
  assert.deepEqual(refused.call(), { outcome: 'stop', reason: 'GitHub refused the merge: GraphQL: Head branch was modified' });
  const s = refused.read('pr-owner+project+1.json');
  assert.deepEqual([s.mergeCommandAt, s.held], [undefined, 'GitHub refused the merge: GraphQL: Head branch was modified']);
  assert.equal(existsSync(join(refused.state, 'merge-log.md')), false);
  // Held: its own next run stops before any command.
  assert.deepEqual(refused.call(), { outcome: 'stop', reason: 'held: GitHub refused the merge: GraphQL: Head branch was modified' });

  const next = bot();
  writeFileSync(join(next.state, 'pr-owner+project+3.json'), JSON.stringify({ ...s, pr: 3 }));
  assert.equal(next.call().outcome, 'merged');

  // gh's own check refuses before it sends the merge.
  const blocked = bot({ world: { merge: 'fail', mergeError: 'X Pull request owner/project#1 is not mergeable: the base branch policy prohibits the merge.' } });
  assert.deepEqual(blocked.call(), { outcome: 'stop', reason: 'GitHub refused the merge: X Pull request owner/project#1 is not mergeable: the base branch policy prohibits the merge.' });
  assert.equal(blocked.read('pr-owner+project+1.json').mergeCommandAt, undefined);
});

test('merge: a failed command that may have merged, or whose read fails or shows the pull request closed, merged, with a merge commit or with auto-merge, still pauses every merge', () => {
  const MODIFIED = 'GraphQL: Head branch was modified';
  const BUSY = 'GraphQL: Something went wrong while executing your query. This may be the result of a timeout, or it could be a GitHub bug.';
  const cases = [
    [{}, 'HTTP 502: Bad Gateway (https://api.github.com/graphql)', 'the merge is not confirmed: HTTP 502: Bad Gateway (https://api.github.com/graphql)'],
    [{}, BUSY, `the merge is not confirmed: ${BUSY}`],
    ['unreadable', MODIFIED, 'the merge is not confirmed: HTTP 502'],
    [{ state: 'CLOSED' }, MODIFIED, `the merge is not confirmed: ${MODIFIED}`],
    [{ mergedAt: '2026-11-20T12:00:30Z' }, MODIFIED, `the merge is not confirmed: ${MODIFIED}`],
    [{ mergeCommit: { oid: MERGE_COMMIT } }, MODIFIED, `the merge is not confirmed: ${MODIFIED}`],
    [{ autoMergeRequest: { enabledAt: '2026-11-20T12:00:01Z' } }, MODIFIED, 'the merge command turned on auto-merge'],
  ];
  for (const [reread, mergeError, reason] of cases) {
    const refused = bot({ world: { merge: 'fail', mergeError, reread } });
    assert.deepEqual(refused.call(), { outcome: 'stop', reason });
    const s = refused.read('pr-owner+project+1.json');
    assert.deepEqual([s.mergeCommandAt, s.held], ['2026-11-20T12:00:00.000Z', reason]);
    const next = bot();
    writeFileSync(join(next.state, 'pr-owner+project+3.json'), JSON.stringify({ ...s, pr: 3 }));
    assert.deepEqual(next.call(), { outcome: 'wait', reason: 'the merge of owner/project#3 is not confirmed' });
  }
});

test('merge: a state file unreadable after the command keeps its merge command time, a refused command whose read shows another head restarts while one that exited 0 holds, and a merged head nobody reviewed is logged and held', () => {
  const clobbered = bot({ world: { merge: 'fail', clobber: true } });
  assert.equal(clobbered.call().outcome, 'stop');
  assert.deepEqual([clobbered.read('pr-owner+project+1.json').mergeCommandAt, clobbered.read('pr-owner+project+1.json').held], ['2026-11-20T12:00:00.000Z', 'the merge is not confirmed: GraphQL: Head branch was modified']);

  const refused = bot({ world: { merge: 'fail', mergedHead: OTHER } });
  assert.deepEqual(refused.call(), { outcome: 'restart', reason: `the head moved to ${OTHER} and GitHub refused the merge: GraphQL: Head branch was modified` });
  const s = refused.read('pr-owner+project+1.json');
  assert.deepEqual([s.mergeCommandAt, s.held], [undefined, undefined]);
  // A command that exited 0 may still merge: another head in the read holds the pull request instead.
  const accepted = bot({ world: { merge: 'open', mergedHead: OTHER } });
  assert.deepEqual(accepted.call(), { outcome: 'stop', reason: 'the merge is not confirmed' });
  const t = accepted.read('pr-owner+project+1.json');
  assert.deepEqual([t.mergeCommandAt, t.held], ['2026-11-20T12:00:00.000Z', 'the merge is not confirmed']);

  const unreviewed = bot({ world: { mergedHead: OTHER } });
  assert.deepEqual(unreviewed.call(), { outcome: 'stop', reason: `a head nobody reviewed merged: ${OTHER}`, tipWake: LANDED });
  assert.equal(readFileSync(join(unreviewed.state, 'merge-log.md'), 'utf8'), `- 2026-11-20T12:00:30Z ${REPO} #1 reviewed ${HEAD} merged ${OTHER} commit ${MERGE_COMMIT} review https://github.com/${REPO}/pull/1#pullrequestreview-1 run run-1 unreviewed head\n`);
  assert.equal(unreviewed.read('pr-owner+project+1.json').held, 'unreviewed head');
});

test('merge: an error stops with exit 1 after releasing the lock, and a bad argument or no run id exits 2', () => {
  const b = bot({ world: { tip: 'not a commit' } });
  assert.deepEqual(b.call(), { outcome: 'stop', reason: 'GitHub gave no commit for the default branch', error: true });
  for (const args of [['--run', 'run-1', '--method', 'fast'], [], ['--run', 'run 1'], ['--method', 'squash']]) {
    const r = spawnSync(process.execPath, [SCRIPT, b.file, ...args], { encoding: 'utf8' });
    assert.deepEqual([r.status, JSON.parse(r.stdout).outcome], [2, 'stop']);
  }
});

test('merge: one state folder serves several repositories, each pull request merges by the policy of its own repository, and a repository the project does not list merges nothing', () => {
  const b = bot({ files: { 'repositories.json': JSON.stringify([REPO, OTHER_REPO]) }, world: { otherTip: OTHER_TIP, runs: [...GREEN, run(OTHER_TIP, 'completed', 'success', 10, '2026-11-20T11:48:00Z')], prs: { [`${OTHER_REPO}#1`]: openPr(1, OTHER_HEAD, 'feat/1-y') } } });
  const otherFile = join(b.state, 'pr-owner+other+1.json');
  writeFileSync(otherFile, JSON.stringify({ repo: OTHER_REPO, pr: 1, branch: 'feat/1-y', project: otherProject, clones: [otherScratch], reviewedHead: OTHER_HEAD, reviewUrl: `https://github.com/${OTHER_REPO}/pull/1#pullrequestreview-2`, riskClass: 'routine', updatedAt: minutesAgo(60), handled: { head: OTHER_HEAD, action: 'merge' } }));
  writeFileSync(join(b.state, 'tip-owner+other.json'), JSON.stringify({ sha: OTHER_TIP, firstSeen: minutesAgo(11), passed: null }));
  writeFileSync(join(b.state, 'pr-owner+other+1-subject.txt'), 'feat: add y (#1)\n');
  writeFileSync(join(b.state, 'pr-owner+other+1-body.md'), 'Adds y.\n');
  process.env.FAKE_GH = join(b.home, 'gh');
  // owner/other's policy allows no merge: its pull request 1 stops, whatever owner/project's policy allows.
  assert.deepEqual(merge(otherFile, { method: 'squash', runId: 'run-1' }, { now: () => NOW, sleep: () => {} }), { outcome: 'stop', reason: 'the verdict is ready' });
  assert.deepEqual(merges(b.calls()), []);
  // owner/project's pull request 1 merges by its own policy, beside the other repository's state of the same number.
  assert.equal(b.call().outcome, 'merged');
  assert.deepEqual(merges(b.calls()).map((args) => args.slice(0, 5)), [['pr', 'merge', '1', '-R', REPO]]);

  const unlisted = bot();
  const stray = join(unlisted.state, 'pr-owner+other+1.json');
  writeFileSync(stray, readFileSync(otherFile, 'utf8'));
  process.env.FAKE_GH = join(unlisted.home, 'gh');
  assert.deepEqual(merge(stray, { method: 'squash', runId: 'run-1' }, { now: () => NOW, sleep: () => {} }), { outcome: 'stop', reason: 'owner/other is no repository of the project' });
  assert.deepEqual(unlisted.calls(), []);
  // A state of owner/other under owner/project's file name merges nothing either.
  const renamed = bot();
  writeFileSync(renamed.file, readFileSync(otherFile, 'utf8'));
  assert.deepEqual(renamed.call(), { outcome: 'stop', reason: 'pr-owner+project+1.json is no readable pull request state' });
  assert.deepEqual(renamed.calls(), []);
  // A repository that is no string stops too, rather than throw.
  const listed = bot({ fields: { repo: [REPO] } });
  assert.deepEqual(listed.call(), { outcome: 'stop', reason: 'pr-owner+project+1.json is no readable pull request state' });
});

test('merge: a release-please pull request stops for the owner, whatever its verdict', () => {
  const b = bot({ branch: 'release-please--branches--main' });

  assert.deepEqual(b.call(), { outcome: 'stop', reason: 'a release-please pull request: the owner merges it on GitHub' });
  assert.deepEqual(merges(b.calls()), []);
});
