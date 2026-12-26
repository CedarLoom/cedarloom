import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { type BranchRules, noRules } from '@cedarloom/contracts/tracker';
import { gitProgram } from '@cedarloom/shared/git';
import { hosted } from '@cedarloom/providers/registry';
import { checkBranch, checkPull } from '../src/branch-check.mts';
import { WORKER } from '../src/common.mts';
import { workerRules } from '../src/ready.mts';

const HEAD = 'b'.repeat(40), FIRST = 'a'.repeat(40);
const pr = { number: 7, isCrossRepository: false, headRefName: 'feat/x', headRefOid: HEAD, baseRefName: 'main', reviewDecision: '' };
const none: Parameters<typeof checkPull>[4] = { off: [], add: {} };
const check = (name: string, conclusion: string | null, appId?: number) => ({ name, workflow: null, state: conclusion ? 'completed' : 'pending', conclusion, runId: null, startedAt: '2026-12-21T10:00:00Z', completedAt: '2026-12-21T10:01:00Z', url: '', by: null, ...(appId ? { appId } : {}) });
// A pull request of two commits that breaks every rule but where a test says else; a read the fake lacks throws.
const host = (over = {}) => ({
  pullRequestCommits: () => [FIRST, HEAD],
  commitVerifications: () => ['true', 'false'],
  commit: (_: string, sha: string) => ({ message: sha === FIRST ? 'feat: one\n' : 'two\n' }),
  commitParents: (_: string, sha: string) => (sha === FIRST ? ['1'] : ['1', '2']),
  compareStatus: () => 'diverged',
  commitChecks: () => [check('test', 'SUCCESS'), check('lint', 'FAILURE'), check('bound', 'SUCCESS', 2), check('slow', null)],
  reviews: () => [{ author: 'ann', state: 'APPROVED', at: '2026-12-21T10:00:00Z' }, { author: 'ben', state: 'APPROVED', at: '2026-12-21T10:00:00Z' }, { author: 'Ben', state: 'CHANGES_REQUESTED', at: '2026-12-21T11:00:00Z' }],
  permission: (_: string, login: string) => (login === 'eve' ? 'read' : 'write'),
  unresolvedThreads: () => [{ path: 'a.mts', bot: true }],
  pullRequestFiles: () => ['.github/workflows/ci.yml', 'dist/app.exe', 'src/a.mts'],
  ...over,
});
// The reads a check of a pull request makes, of a whole provider.
const found = (rules: Partial<BranchRules>, over = {}, own = none, pull = pr, github = true) => {
  const provider: Parameters<typeof checkPull>[0] = Object.assign(hosted({ repository: 'github', issues: 'github' }, () => { throw new Error('unexpected host call'); }).repository, host(over));
  const { violations, unchecked } = checkPull(provider, 'o/r', pull, { ...noRules(), ...rules }, own, github);
  return { violations: violations.map((v) => `${v.rule} ${v.at} ${v.by}`), unchecked };
};
const met = { violations: [], unchecked: [] };
const FEAT = { operator: 'regex' as const, pattern: '\\Afeat', negate: false };

test('branch check of a pull request: each rule in force names what breaks it and who meets it', () => {
  assert.deepEqual(found({ signedCommits: true }).violations, ['signedCommits bbbbbbb worker']);
  assert.deepEqual(found({ commitPattern: [{ operator: 'regex', pattern: '^(feat|fix): ', negate: false }] }).violations, ['commitPattern bbbbbbb worker']);
  assert.deepEqual(found({ commitPattern: [{ operator: 'contains', pattern: 'one', negate: true }] }).violations, ['commitPattern aaaaaaa worker']);
  assert.deepEqual(found({ upToDate: true }).violations, ['upToDate bbbbbbb worker']);
  assert.deepEqual(found({ resolvedThreads: true }).violations, ['resolvedThreads a.mts worker']);
  assert.deepEqual(found({ resolvedThreads: true }, { unresolvedThreads: () => [{ path: 'a.mts', bot: false }] }).violations, ['resolvedThreads a.mts owner']);
  assert.deepEqual(found({ requiredChecks: ['test', 'lint', 'slow', 'gone', 'bound'], bound: [{ check: 'bound', app: 1 }] }).violations, ['requiredChecks lint worker', 'requiredChecks slow check', 'requiredChecks gone check', 'requiredChecks bound check']);
  assert.deepEqual(found({ approvals: 1 }, {}, none, { ...pr, reviewDecision: 'REVIEW_REQUIRED' }).violations, ['approvals reviews owner']);
  assert.deepEqual(found({ codeOwners: true }, {}, none, { ...pr, reviewDecision: 'APPROVED' }), met);
  // A red commit status of a bound check's name blocks beside the app's green run.
  assert.deepEqual(found({ requiredChecks: ['ci'], bound: [{ check: 'ci', app: 7 }] }, { commitChecks: () => [check('ci', 'SUCCESS', 7), check('ci', 'FAILURE')] }).violations, ['requiredChecks ci worker']);
  // A queue brings the pull request onto the tip.
  assert.deepEqual(found({ upToDate: true, queue: { kind: 'queue', method: 'squash', groupSize: null, timeoutMinutes: null } }), met);
});

test('branch check of a pull request: a merge commit breaks linear history only where the commits land as they are', () => {
  assert.deepEqual(found({ linearHistory: true }), met);
  assert.deepEqual(found({ linearHistory: true, mergeMethods: ['rebase'] }).violations, ['linearHistory bbbbbbb worker', 'mergeMethods main owner']);
  assert.deepEqual(found({ linearHistory: true, queue: { kind: 'queue', method: 'rebase', groupSize: null, timeoutMinutes: null } }).violations, ['linearHistory bbbbbbb worker']);
});

test('branch check of a pull request: a rule that is off is not read, and one the setting adds is checked without a host rule', () => {
  const silent = Object.fromEntries(['commitVerifications', 'compareStatus', 'unresolvedThreads'].map((name) => [name, () => { throw new Error(`${name} was read`); }]));
  assert.deepEqual(found({ signedCommits: true, upToDate: true, resolvedThreads: true }, silent, { off: ['signedCommits', 'upToDate', 'resolvedThreads'], add: {} }), met);
  assert.throws(() => found({ upToDate: true }, silent), /compareStatus was read/);
  // Ben's later word takes the approval back.
  assert.deepEqual(found({ approvals: 1 }, {}, { off: [], add: { approvals: 2 } }, { ...pr, reviewDecision: 'APPROVED' }).violations, ['approvals reviews owner']);
  assert.deepEqual(found({ approvals: 1 }, {}, { off: [], add: { approvals: 1 } }, { ...pr, reviewDecision: 'APPROVED' }), met);
  assert.deepEqual(found({}, {}, { off: [], add: { branchPattern: [{ operator: 'starts_with', pattern: 'fix/', negate: false }], pathLimits: { paths: ['.github/**'], extensions: ['*.exe'], maxPathLength: null, maxFileSize: null } } }).violations,
    ['branchPattern feat/x owner', 'pathLimits .github/workflows/ci.yml worker', 'pathLimits dist/app.exe worker']);
});

test('branch check of a pull request: approvals are counted by who may write, whatever the host decided', () => {
  const by = (...logins: string[]) => ({ reviews: () => logins.map((author) => ({ author, state: 'APPROVED', at: '2026-12-21T10:00:00Z' })) });
  assert.deepEqual(found({ approvals: 1 }, by()).violations, ['approvals reviews owner']);
  const approved = { ...pr, reviewDecision: 'APPROVED' };
  assert.deepEqual(found({ approvals: 1 }, by('eve'), none, approved, false).violations, ['approvals reviews owner']);
  assert.deepEqual(found({ approvals: 2 }, by('ann'), none, approved, false).violations, ['approvals reviews owner']);
  // GitHub's own decision covers its rules, an app's approval too; elsewhere APPROVED may be one reviewer's word.
  assert.deepEqual(found({ approvals: 1, lastPushApproval: true }, by('renovate-approve[bot]'), none, approved), met);
  // Its decision leaves out a required team, and the setting's approvals are counted even where the kept host rules ask for as many.
  assert.match(found({ approvals: 1, requiredReviewers: [{ patterns: ['**'], team: 7 }] }, by('ann'), none, approved).unchecked.join(), /^requiredReviewers: /);
  assert.deepEqual(found({ approvals: 2 }, by('ann'), { off: [], add: { approvals: 2 } }, approved).violations, ['approvals reviews owner']);
  const elsewhere = found({ approvals: 1, lastPushApproval: true }, by('ann'), none, approved, false);
  assert.deepEqual([elsewhere.violations, elsewhere.unchecked.length], [[], 1]);
  assert.deepEqual(found({ approvals: 2 }, by('ann', 'ben')), met);
  // The host's decision covers a rule that is off here: it blocks nothing, and hides nothing of a rule that is on.
  const waits = { ...pr, reviewDecision: 'REVIEW_REQUIRED' };
  assert.deepEqual(found({ approvals: 1, codeOwners: true }, by('ann'), none, waits).violations, ['codeOwners reviews owner']);
  assert.deepEqual(found({ approvals: 1, codeOwners: true }, by('ann'), { off: ['codeOwners'], add: {} }, waits), met);
  assert.deepEqual([found({ approvals: 1, codeOwners: true }, {}, { off: ['approvals'], add: {} }, waits)].map((f) => [f.violations.length, f.unchecked.length]), [[0, 1]]);
  assert.deepEqual([found({ codeOwners: true })].map((f) => [f.violations.length, f.unchecked.length]), [[0, 1]]);
});

test('branch check of a pull request: commits listed after the judged head are another head\'s', () => {
  const pushed = { pullRequestCommits: () => [FIRST, HEAD, 'c'.repeat(40)] };
  assert.throws(() => found({ commitPattern: [{ operator: 'starts_with', pattern: 'feat', negate: false }] }, pushed), /the head moved from b{40}/);
  assert.throws(() => found({}, pushed, { off: [], add: { pathLimits: { paths: ['x'], extensions: [], maxPathLength: null, maxFileSize: null } } }), /the head moved from b{40}/);
});

test('branch check of a fork\'s pull request: its own runs count', () => {
  const run = { ...check('test', 'SUCCESS'), workflow: 'CI', runId: 5 };
  assert.deepEqual(found({ requiredChecks: ['test'] }, { commitChecks: () => [run] }, none, { ...pr, isCrossRepository: true }), met);
});

test('branch check: what cannot be judged is a gap, never a rule that is met', () => {
  assert.deepEqual(found({ unread: ['classic protection'], other: ['code_scanning'] }).unchecked, ['classic protection of main: not readable', 'the rule code_scanning of main: no check of it here']);
  assert.match(found({ signedCommits: true }, { pullRequestCommits: () => Array(100).fill(FIRST), commitVerifications: () => Array(100).fill('true') }, none, pr, false).unchecked.join(), /after the first 100/);
  assert.match(found({ commitPattern: [FEAT] }).unchecked.join(), /^commitPattern: the pattern \\Afeat /);
  // A pattern that backtracks without end on a message its author chose stops in time.
  const slow = found({ commitPattern: [{ operator: 'regex', pattern: '^(a+)+$', negate: false }] }, { commit: () => ({ message: `${'a'.repeat(60)}!` }) });
  assert.deepEqual([slow.violations, slow.unchecked.length], [[], 1]);
  assert.match(found({ signedCommits: true }, { pullRequestCommits: () => Array(250).fill(FIRST), commitVerifications: () => Array(250).fill('true') }).unchecked.join(), /after the first 250/);
  // A host may keep the line break git ends a message with.
  const strict = found({ commitPattern: [{ operator: 'regex', pattern: '^feat: .+$', negate: false }] }, { pullRequestCommits: () => [FIRST] }, none, { ...pr, headRefOid: FIRST });
  assert.deepEqual([strict.violations, strict.unchecked.length], [[], 1]);
  assert.deepEqual(found({ commitPattern: [{ operator: 'regex', pattern: '^feat: .+\\n?$', negate: false }] }, { pullRequestCommits: () => [FIRST] }, none, { ...pr, headRefOid: FIRST }), met);
  assert.match(found({}, {}, { off: [], add: { pathLimits: { paths: ['secrets/[ab].txt'], extensions: [], maxPathLength: null, maxFileSize: null } } }).unchecked.join(), /secrets\/\[ab\]\.txt/);
});

test('branch check in a brief: the call names the run\'s branch and its base, each one shell word, and a step that commits nothing gets none', () => {
  const rules = readFileSync(WORKER, 'utf8');
  const call = /`node "[^"]+branch-check\.mts" (--branch [^`]+)`/.exec(workerRules(rules, { branch: "feat/1-it's-$&", base: 'main' }))?.[1];
  assert.equal(call, "--branch 'feat/1-it'\\''s-$&' --base 'main'");
  const none = workerRules(rules, null);
  assert.doesNotMatch(none, /branch-check|\{\w/);
  assert.equal(none.split('\n').length, rules.trimEnd().split('\n').length - 1);
});

test('branch check before a push: the commits origin lacks are held to the rules of both branches', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'branch-check-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const raw = (args: string[], input?: string) => execFileSync(gitProgram()!, ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8', ...(input === undefined ? {} : { input }) }).trim();
  const commit = (path: string, text: string, subject: string) => {
    mkdirSync(join(dir, path, '..'), { recursive: true });
    writeFileSync(join(dir, path), text);
    raw(['add', path]);
    raw(['commit', '-q', '-m', subject]);
    return raw(['rev-parse', '--short=7', 'HEAD']);
  };
  raw(['init', '-q', '-b', 'main']);
  commit('old.exe', 'old', 'before the rules');
  raw(['update-ref', 'refs/remotes/origin/main', 'HEAD']);
  const one = commit('src/a b.mts', 'x'.repeat(20), 'feat: one');
  raw(['update-ref', 'refs/remotes/origin/feat/x', 'HEAD']);
  raw(['checkout', '-q', '-b', 'side', 'origin/main']);
  const two = commit('tool.exe', 'x', 'two');
  raw(['merge', '-q', '-m', 'feat: join', 'main']);
  const join3 = raw(['rev-parse', '--short=7', 'HEAD']);
  const checked = (base: Partial<BranchRules>, pushed: Partial<BranchRules> = {}, name = 'feat/x', own = none, gitlab = false) => {
    const { violations, unchecked } = checkBranch(dir, { name: 'main', rules: { ...noRules(), ...base } }, { name, rules: { ...noRules(), ...pushed } }, own, gitlab);
    return { violations: violations.map((v) => `${v.rule} ${v.at}`).sort(), unchecked };
  };
  assert.deepEqual(checked({}), met);
  assert.deepEqual(checked({ signedCommits: true }).violations, [one, two, join3].map((sha) => `signedCommits ${sha}`).sort());
  assert.deepEqual(checked({ commitPattern: [{ operator: 'starts_with', pattern: 'feat: ', negate: false }] }).violations, [`commitPattern ${two}`]);
  assert.deepEqual(checked({ linearHistory: true }), met);
  // Of the commits only the ones origin's branch lacks are the push's to mend.
  raw(['update-ref', 'refs/remotes/origin/half', two]);
  const texts = checkBranch(dir, { name: 'main', rules: { ...noRules(), signedCommits: true } }, { name: 'half', rules: noRules() }, none).violations.map((v) => `${v.at}${v.text.endsWith(' (already pushed)') ? ' pushed' : ''}`);
  assert.deepEqual(new Set(texts), new Set([one, `${two} pushed`, join3]));
  assert.deepEqual(checked({}, {}, 'feat/x', { off: [], add: { linearHistory: true } }), met);
  assert.deepEqual(checked({}, { linearHistory: true }).violations, [`linearHistory ${join3}`]);
  assert.deepEqual(checked({}, { branchPattern: [{ operator: 'starts_with', pattern: 'fix/', negate: false }] }).violations, ['branchPattern feat/x']);
  assert.deepEqual(checked({}, { pathLimits: { paths: [], extensions: ['exe'], maxPathLength: null, maxFileSize: 10 } }, 'feat/y').violations, ['pathLimits src/a b.mts', 'pathLimits tool.exe']);
  // What the host asks of a pull request it may ask of a push to the branch itself.
  assert.match(checked({}, { requiredChecks: ['test'], approvals: 1 }).unchecked.join(), /feat\/x without a pull request.*requiredChecks, approvals/);
  assert.match(checked({}, {}, 'main').unchecked.join(), /main without a pull request/);
  assert.match(checked({}, { resolvedThreads: true }).unchecked.join(), /feat\/x without a pull request.*resolvedThreads/);
  assert.deepEqual(checked({}, {}, 'main', { off: [], add: { linearHistory: true } }).violations, [`linearHistory ${join3}`]);
  // GitLab's are of its merge requests, not of a push.
  assert.deepEqual(checked({}, { approvals: 1, resolvedThreads: true, linearHistory: true }, 'feat/x', none, true), met);
  // A rule of the base's paths is not one of the pushed branch.
  assert.deepEqual(checked({ pathLimits: { paths: ['**'], extensions: [], maxPathLength: null, maxFileSize: null } }), met);
  assert.deepEqual(checked({}, { noForcePush: true }), met);
  raw(['checkout', '-q', '--detach', two]);
  assert.deepEqual(checked({}, { noForcePush: true }).violations, ['noForcePush feat/x']);
  assert.deepEqual(checked({ unread: ['push rule'] }, { unread: ['push rule'] }).unchecked, ['push rule of main: not readable', 'push rule of feat/x: not readable']);
  const limited = (paths: string[], extensions: string[] = []) => checked({}, { pathLimits: { paths, extensions, maxPathLength: null, maxFileSize: null } }).violations;
  raw(['checkout', '-q', '-b', 'gone', 'origin/main']);
  raw(['rm', '-q', 'old.exe']);
  raw(['commit', '-q', '-m', 'feat: remove']);
  assert.deepEqual(limited(['old.*']), ['pathLimits old.exe']);
  assert.deepEqual(limited([], ['exe']), []);
  // The setting's limits are of the change in all: a file added and taken out again is none of it.
  raw(['checkout', '-q', '-b', 'undone', 'origin/main']);
  commit('brief.key', 'x', 'feat: add');
  raw(['rm', '-q', 'brief.key']);
  raw(['commit', '-q', '-m', 'feat: take out']);
  const keys = { pathLimits: { paths: ['*.key'], extensions: [], maxPathLength: null, maxFileSize: null } };
  assert.deepEqual(checked({}, {}, 'feat/x', { off: [], add: keys }), met);
  assert.deepEqual(checked({}, keys).violations, ['pathLimits brief.key']);
  // A file the merge commit's own resolution adds.
  raw(['checkout', '-q', '-b', 'resolved', two]);
  raw(['merge', '-q', '--no-commit', 'main']);
  writeFileSync(join(dir, 'secret.key'), 'x');
  raw(['add', 'secret.key']);
  raw(['commit', '-q', '-m', 'feat: join']);
  assert.deepEqual(limited(['*.key']), ['pathLimits secret.key']);
  raw(['checkout', '-q', '--detach', two]);
  // A message is judged as git stores it.
  const [top] = raw(['cat-file', 'commit', 'HEAD']).split('\n\n');
  raw(['checkout', '-q', '--detach', raw(['hash-object', '-t', 'commit', '-w', '--stdin'], `${top}\n\nfeat: x  \n`)]);
  assert.equal(checked({ commitPattern: [{ operator: 'regex', pattern: ' \\n?$', negate: true }] }).violations.length, 1);
  raw(['checkout', '-q', '--detach', two]);
  // Its bytes are read in the encoding the commit names.
  const latin = execFileSync(gitProgram()!, ['-C', dir, 'hash-object', '-t', 'commit', '-w', '--stdin'], { input: Buffer.from(`${top}\nencoding ISO-8859-1\n\nfix: caf\u00e9\n`, 'latin1'), encoding: 'utf8' }).trim();
  raw(['checkout', '-q', '--detach', latin]);
  assert.equal(checked({ commitPattern: [{ operator: 'contains', pattern: '\u00e9', negate: true }] }).violations.length, 1);
  raw(['checkout', '-q', '--detach', two]);
  // A commit that carries a signature, which the host judges after the push.
  const [head, ...body] = raw(['cat-file', 'commit', 'HEAD']).split('\n\n');
  const signed = raw(['hash-object', '-t', 'commit', '-w', '--stdin'], `${head}\ngpgsig -----BEGIN SSH SIGNATURE-----\n AAAA\n -----END SSH SIGNATURE-----\n\n${body.join('\n\n')}\n`);
  raw(['checkout', '-q', '--detach', signed]);
  assert.deepEqual(checked({ signedCommits: true }), met);
});
