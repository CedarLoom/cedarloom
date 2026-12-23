import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { noRules } from '@cedarloom/contracts/tracker';
import { gitProgram, hookFreeGit } from '@cedarloom/shared/git';
import { checkBranch, checkPull } from '../src/branch-check.mts';

const HEAD = 'b'.repeat(40), FIRST = 'a'.repeat(40);
const pr = { number: 7, headRefName: 'feat/x', headRefOid: HEAD, baseRefName: 'main', reviewDecision: '' };
const none = { off: [], add: {} };
const check = (name, conclusion, appId?) => ({ name, workflow: null, state: conclusion ? 'completed' : 'pending', conclusion, runId: null, startedAt: '2026-12-21T10:00:00Z', completedAt: '2026-12-21T10:01:00Z', url: '', by: null, ...(appId ? { appId } : {}) });
// A pull request of two commits that breaks every rule but where a test says else; a read the fake lacks throws.
const host = (over = {}) => ({
  pullRequestCommits: () => [FIRST, HEAD],
  commitVerifications: () => ['true', 'false'],
  commit: (_, sha) => ({ message: sha === FIRST ? 'feat: one\n' : 'two\n' }),
  commitParents: (_, sha) => (sha === FIRST ? ['1'] : ['1', '2']),
  compareStatus: () => 'diverged',
  commitChecks: () => [check('test', 'SUCCESS'), check('lint', 'FAILURE'), check('bound', 'SUCCESS', 2), check('slow', null)],
  reviews: () => [{ author: 'ann', state: 'APPROVED', at: '2026-12-21T10:00:00Z' }, { author: 'ben', state: 'APPROVED', at: '2026-12-21T10:00:00Z' }, { author: 'Ben', state: 'CHANGES_REQUESTED', at: '2026-12-21T11:00:00Z' }],
  unresolvedThreads: () => [{ path: 'a.mts', bot: true }],
  pullRequestFiles: () => ['.github/workflows/ci.yml', 'dist/app.exe', 'src/a.mts'],
  ...over,
});
const found = (rules: object, over = {}, own = none, pull = pr) => {
  const { violations, unchecked } = checkPull(host(over), 'o/r', pull, { ...noRules(), ...rules }, own);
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
    ['branchPattern feat/x worker', 'pathLimits .github/workflows/ci.yml worker', 'pathLimits dist/app.exe worker']);
});

test('branch check: what cannot be judged is a gap, never a rule that is met', () => {
  assert.deepEqual(found({ unread: ['classic protection'], other: ['code_scanning'] }).unchecked, ['classic protection of main: not readable', 'the rule code_scanning of main: no check of it here']);
  assert.match(found({ commitPattern: [FEAT] }).unchecked.join(), /^commitPattern: the pattern \\Afeat /);
  // A pattern that backtracks without end on a message its author chose stops in time.
  const slow = found({ commitPattern: [{ operator: 'regex', pattern: '^(a+)+$', negate: false }] }, { commit: () => ({ message: `${'a'.repeat(60)}!` }) });
  assert.deepEqual([slow.violations, slow.unchecked.length], [[], 1]);
  assert.match(found({ signedCommits: true }, { commitVerifications: () => Array(250).fill('true') }).unchecked.join(), /after the first 250/);
});

test('branch check before a push: the commits origin lacks are held to the rules of both branches', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'branch-check-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const raw = (args: string[], input?: string) => execFileSync(gitProgram(), ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8', ...(input === undefined ? {} : { input }) }).trim();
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
  const git = hookFreeGit(dir);
  const checked = (base: object, pushed: object = {}, name = 'feat/x', own = none) => {
    const { violations, unchecked } = checkBranch(git, { name: 'main', rules: { ...noRules(), ...base } }, { name, rules: { ...noRules(), ...pushed } }, own);
    return { violations: violations.map((v) => `${v.rule} ${v.at}`).sort(), unchecked };
  };
  assert.deepEqual(checked({}), met);
  assert.deepEqual(checked({ signedCommits: true }).violations, [one, two, join3].map((sha) => `signedCommits ${sha}`).sort());
  assert.deepEqual(checked({ commitPattern: [{ operator: 'starts_with', pattern: 'feat: ', negate: false }] }).violations, [`commitPattern ${two}`]);
  assert.deepEqual(checked({ linearHistory: true }), met);
  assert.deepEqual(checked({}, { linearHistory: true }).violations, [`linearHistory ${join3}`]);
  assert.deepEqual(checked({}, { branchPattern: [{ operator: 'starts_with', pattern: 'fix/', negate: false }] }).violations, ['branchPattern feat/x']);
  assert.deepEqual(checked({}, { pathLimits: { paths: [], extensions: ['exe'], maxPathLength: null, maxFileSize: 10 } }).violations, ['pathLimits src/a b.mts', 'pathLimits tool.exe']);
  // A rule of the base's paths is not one of the pushed branch.
  assert.deepEqual(checked({ pathLimits: { paths: ['**'], extensions: [], maxPathLength: null, maxFileSize: null } }), met);
  assert.deepEqual(checked({}, { noForcePush: true }), met);
  raw(['checkout', '-q', '--detach', two]);
  assert.deepEqual(checked({}, { noForcePush: true }).violations, ['noForcePush feat/x']);
  assert.deepEqual(checked({ unread: ['push rule'] }, { unread: ['push rule'] }).unchecked, ['push rule of main: not readable', 'push rule of feat/x: not readable']);
  // A commit that carries a signature, which the host judges after the push.
  const [head, ...body] = raw(['cat-file', 'commit', 'HEAD']).split('\n\n');
  const signed = raw(['hash-object', '-t', 'commit', '-w', '--stdin'], `${head}\ngpgsig -----BEGIN SSH SIGNATURE-----\n AAAA\n -----END SSH SIGNATURE-----\n\n${body.join('\n\n')}\n`);
  raw(['checkout', '-q', '--detach', signed]);
  assert.deepEqual(checked({ signedCommits: true }), met);
});
