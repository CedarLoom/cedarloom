import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { noRules, type RepositoryProvider } from '@cedarloom/contracts/tracker';
import { hosted } from '@cedarloom/providers/registry';
import { keptBranchRules, learnBranchRules, learnedBranchRules, learnedPushRules, learnPushRules, refreshedBranchRules } from '../src/branch-rules.mts';
import { withPushes } from '../src/branch-check.mts';
import { refusedPush } from '../src/push-refusal.mts';
import { refusedRules } from '../src/merge/rule-check.mts';

const H = 3_600_000;
const at = Date.parse('2026-12-21T10:00:00Z');
// A whole provider whose two reads of a branch's rules are the fake's; any other call of the host throws.
const fake = (reads: Pick<RepositoryProvider, 'cloneUrl' | 'branchRules'>): RepositoryProvider => Object.assign(hosted({ repository: 'github', issues: 'github' }, () => { throw new Error('unexpected host call'); }).repository, reads);
const provider = (asked: string[], fail = () => false) => fake({
  cloneUrl: (repo: string) => `https://git.example.com/${repo}.git`,
  branchRules: (repo: string, branch: string) => {
    asked.push(`${repo} ${branch}`);
    if (fail()) throw new Error('HTTP 502');
    return { ...noRules(), signedCommits: asked.length > 1 };
  },
});

test('branch rules kept: a read within a day takes the kept rules of its login; an older one, a future one and one after a failed read ask the host again', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'branch-rules-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'branch-rules.json');
  const asked: string[] = [];
  let fail = false;
  const host = provider(asked, () => fail);
  assert.equal(keptBranchRules(host, 'worker-bot', 'o/r', 'main', at, file).signedCommits, false);
  assert.equal(keptBranchRules(host, 'worker-bot', 'O/R', 'main', at + 23 * H, file).signedCommits, false);
  assert.deepEqual(asked, ['o/r main']);
  // Another login reads its own rules; an expired read is asked again and leaves the other's entry.
  assert.equal(keptBranchRules(host, 'owner', 'o/r', 'main', at + 1 * H, file).signedCommits, true);
  assert.equal(keptBranchRules(host, 'worker-bot', 'o/r', 'main', at + 25 * H, file).signedCommits, true);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), {
    '["https://git.example.com/o/r.git","owner","main"]': { at: '2026-12-21T11:00:00.000Z', rules: { ...noRules(), signedCommits: true } },
    '["https://git.example.com/o/r.git","worker-bot","main"]': { at: '2026-12-22T11:00:00.000Z', rules: { ...noRules(), signedCommits: true } },
  });
  // A read kept in this clock's future is asked again, and the newer read stays.
  assert.equal(keptBranchRules(host, 'worker-bot', 'o/r', 'main', at + 2 * H, file).signedCommits, true);
  assert.equal(JSON.parse(readFileSync(file, 'utf8'))['["https://git.example.com/o/r.git","worker-bot","main"]'].at, '2026-12-22T11:00:00.000Z');
  fail = true;
  assert.throws(() => keptBranchRules(host, 'worker-bot', 'o/r', 'release', at, file), /HTTP 502/);
  fail = false;
  assert.equal(keptBranchRules(host, 'worker-bot', 'o/r', 'release', at, file).signedCommits, true);
  assert.deepEqual(asked, ['o/r main', 'o/r main', 'o/r main', 'o/r main', 'o/r release', 'o/r release']);
});

test('branch rules kept: a read another process keeps while this one asks the host wins when newer', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'branch-rules-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'branch-rules.json');
  const key = '["https://git.example.com/o/r.git","worker-bot","main"]';
  const racing = fake({
    cloneUrl: (repo: string) => `https://git.example.com/${repo}.git`,
    branchRules: () => {
      writeFileSync(file, JSON.stringify({ [key]: { at: '2026-12-21T10:05:00.000Z', rules: { ...noRules(), signedCommits: true } } }));
      return { ...noRules(), signedCommits: false };
    },
  });
  assert.deepEqual(keptBranchRules(racing, 'worker-bot', 'o/r', 'main', at, file), { ...noRules(), signedCommits: false });
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { [key]: { at: '2026-12-21T10:05:00.000Z', rules: { ...noRules(), signedCommits: true } } });
});

test('branch rules kept: an entry kept without a rule the watcher reads is read again', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'branch-rules-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'branch-rules.json');
  const key = '["https://git.example.com/o/r.git","worker-bot","main"]';
  // The rules as 0.59.0 kept them, an hour old: no bound and no queue.
  const old = {
    signedCommits: false, linearHistory: false, mergeMethods: null, requiredChecks: ['test'], approvals: 0, codeOwners: false, lastPushApproval: false, staleApprovals: false, resolvedThreads: false, requiredReviewers: [],
    commitPattern: [], branchPattern: [], pathLimits: { paths: [], extensions: [], maxPathLength: null, maxFileSize: null }, noDeletion: false, noForcePush: false, bypassed: [], bypassable: [], other: [], unread: [],
  };
  writeFileSync(file, JSON.stringify({ [key]: { at: '2026-12-21T09:00:00.000Z', rules: old } }));
  const now = { ...old, upToDate: false, queue: null, bound: [{ check: 'test', app: 15368 }] };
  const host = fake({ cloneUrl: (repo) => `https://git.example.com/${repo}.git`, branchRules: () => now });
  assert.deepEqual(keptBranchRules(host, 'worker-bot', 'o/r', 'main', at, file), now);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { [key]: { at: '2026-12-21T10:00:00.000Z', rules: now } });
});

test('branch rules kept: an entry without rules is read again', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'branch-rules-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'branch-rules.json');
  writeFileSync(file, JSON.stringify({ '["https://git.example.com/o/r.git","worker-bot","main"]': { at: '2026-12-21T09:00:00.000Z' }, '["https://git.example.com/o/r.git","worker-bot","dev"]': { at: '2026-12-21T09:00:00.000Z', rules: [] } }));
  const asked: string[] = [];
  assert.deepEqual(keptBranchRules(provider(asked), 'worker-bot', 'o/r', 'main', at, file), { ...noRules(), signedCommits: false });
  assert.deepEqual(keptBranchRules(provider(asked), 'worker-bot', 'o/r', 'dev', at, file), { ...noRules(), signedCommits: true });
  assert.deepEqual(asked, ['o/r main', 'o/r dev']);
});

test('branch rules kept: those of a branch the host does not have yet are read again', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'branch-rules-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'state', 'branch-rules.json');
  let there = false;
  const host = fake({ cloneUrl: () => 'https://git.example.com/o/r.git', branchRules: () => ({ ...noRules(), signedCommits: there, unread: there ? [] : ['classic branch protection of a branch the host does not have yet'] }) });
  assert.equal(keptBranchRules(host, 'worker-bot', 'o/r', 'feat', at, file).signedCommits, false);
  there = true;
  assert.equal(keptBranchRules(host, 'worker-bot', 'o/r', 'feat', at, file).signedCommits, true);
  // Kept in a folder that was not there.
  assert.equal(existsSync(file), true);
});

test('branch rules refreshed: the host is read again within the day, and what changed since the last read is named', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'branch-rules-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'branch-rules.json');
  const asked: string[] = [];
  const host = provider(asked);
  assert.deepEqual(refreshedBranchRules(host, 'worker-bot', 'o/r', 'main', at, file), { rules: noRules(), changed: null });
  assert.deepEqual(refreshedBranchRules(host, 'worker-bot', 'o/r', 'main', at + H, file).changed, ['signedCommits']);
  assert.deepEqual(refreshedBranchRules(host, 'worker-bot', 'o/r', 'main', at + 2 * H, file).changed, []);
  assert.equal(keptBranchRules(host, 'worker-bot', 'o/r', 'main', at + 3 * H, file).signedCommits, true);
  assert.equal(asked.length, 3);
});

test('branch rules refreshed: a repository read again after more than a day names what changed, though another was read in between, and its entry goes after 30 days', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'branch-rules-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'branch-rules.json');
  const host = provider([]);
  assert.equal(refreshedBranchRules(host, 'worker-bot', 'o/r', 'main', at, file).changed, null);
  refreshedBranchRules(host, 'worker-bot', 'o/other', 'main', at + 48 * H, file);
  assert.deepEqual(refreshedBranchRules(host, 'worker-bot', 'o/r', 'main', at + 49 * H, file).changed, ['signedCommits']);
  refreshedBranchRules(host, 'worker-bot', 'o/other', 'main', at + 49 * H + 31 * 24 * H, file);
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(file, 'utf8'))), ['["https://git.example.com/o/other.git","worker-bot","main"]']);
});

test('branch rules learned: a rule a refusal names is new once, and stays until a read with nothing unread', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'branch-rules-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'branch-rules.json');
  let unread = ['classic branch protection'];
  const host = fake({ cloneUrl: () => 'https://git.example.com/o/r.git', branchRules: () => ({ ...noRules(), unread }) });
  const learn = (refused: Parameters<typeof learnBranchRules>[4]) => learnBranchRules(host, 'me', 'o/r', 'main', refused, at, file);
  // Without an entry there is nothing to keep it in.
  assert.deepEqual(learn({ signedCommits: true }), []);
  keptBranchRules(host, 'me', 'o/r', 'main', at, file);
  assert.deepEqual([learn({ signedCommits: true }), learn({ signedCommits: true }), learn({})], [['signedCommits'], [], []]);
  assert.deepEqual([learn({ requiredChecks: ['test'] }), learn({ requiredChecks: ['lint'] })], [['requiredChecks'], ['requiredChecks']]);
  const learned = () => learnedBranchRules(host, 'me', 'o/r', 'main', file);
  // Another branch's read keeps the entry, though it is older than a day.
  keptBranchRules(host, 'me', 'o/r', 'release', at + 30 * H, file);
  assert.deepEqual(learned(), { signedCommits: true, requiredChecks: ['test', 'lint'] });
  keptBranchRules(host, 'me', 'o/r', 'main', at + 31 * H, file);
  assert.equal(learned().signedCommits, true);
  unread = [];
  keptBranchRules(host, 'me', 'o/r', 'main', at + 60 * H, file);
  assert.deepEqual(learned(), {});
  // A refusal that comes while the host is read is news to that read, though nothing of it is unread.
  const during = fake({ cloneUrl: host.cloneUrl, branchRules: () => { learnBranchRules(host, 'me', 'o/r', 'main', { signedCommits: true }, at + 91 * H, file); return noRules(); } });
  keptBranchRules(during, 'me', 'o/r', 'main', at + 90 * H, file);
  assert.deepEqual(learned(), { signedCommits: true });
  keptBranchRules(host, 'me', 'o/r', 'main', at + 120 * H, file);
  assert.deepEqual(learned(), {});
});

test('branch rules learned: each rule a host names in its refusal is read from the whole text, and any other reason names none', () => {
  // GitHub names a ruleset's rules on the lines after the first.
  assert.deepEqual(refusedRules('GraphQL: Repository rule violations found\n\nCommits must have verified signatures.\n\nRequired status check "build / test" is expected.\n\n(mergePullRequest)'), { signedCommits: true, requiredChecks: ['build / test'] });
  assert.deepEqual(refusedRules('Required status check "test" is expected. Required status check "lint" is failing.'), { requiredChecks: ['test', 'lint'] });
  assert.deepEqual(refusedRules('GraphQL: At least 2 approving reviews are required by reviewers with write access. (mergePullRequest)'), { approvals: 2 });
  assert.deepEqual(refusedRules('gh: Repository rule violations found  Waiting on code owner review from acme/core. (HTTP 405)'), { codeOwners: true });
  assert.deepEqual(refusedRules('GraphQL: A conversation must be resolved before this pull request can be merged. (mergePullRequest)'), { resolvedThreads: true });
  for (const other of ['GraphQL: Base branch was modified. Review and try the merge again. (mergePullRequest)', 'GraphQL: 4 of 4 required status checks are expected. (mergePullRequest)', 'gh: Bad Gateway (HTTP 502)']) assert.deepEqual(refusedRules(other), {}, other);
});

test('branch rules of a refused push: they join, outlast reads of the base for a week, and never count as a refused merge', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'branch-rules-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'branch-rules.json'), host = fake({ cloneUrl: () => 'https://git.example.com/o/r.git', branchRules: () => noRules() });
  const learn = (refused: Parameters<typeof learnPushRules>[4], now = at) => learnPushRules(host, 'me', 'o/r', 'main', refused, now, file);
  const learned = (now: number) => learnedPushRules(host, 'me', 'o/r', 'main', now, file);
  assert.equal(learn({ signedCommits: true }), false);
  keptBranchRules(host, 'me', 'o/r', 'main', at, file);
  assert.deepEqual([learn({ signedCommits: true }), learn({ noForcePush: true }, at + H)], [true, true]);
  keptBranchRules(host, 'me', 'o/r', 'main', at + 48 * H, file);
  keptBranchRules(host, 'me', 'o/r', 'release', at + 96 * H, file);
  assert.deepEqual(learned(at + 160 * H), { signedCommits: true, noForcePush: true });
  assert.deepEqual(learnedBranchRules(host, 'me', 'o/r', 'main', file), {});
  assert.deepEqual(learned(at + 170 * H), {});
  const rules = withPushes({ ...noRules(), noDeletion: true }, { signedCommits: true, noForcePush: true });
  assert.deepEqual([rules.signedCommits, rules.noForcePush, rules.noDeletion, rules.linearHistory], [true, true, true, false]);
});

test('branch rules of a refused push: each host\'s words name the rule, and a push the host took names none', () => {
  const push = (lines: string[], end = ' ! [remote rejected] feat/x -> feat/x (push declined due to repository rule violations)') => refusedPush([...lines.map((l) => `remote: ${l}        `), 'To https://git.example.com/o/r.git', end, "error: failed to push some refs to 'https://git.example.com/o/r.git'", ''].join('\n'));
  const limits = { paths: [], extensions: [], maxPathLength: null, maxFileSize: null }, regex = (pattern: string, negate = false) => [{ operator: 'regex', pattern, negate }];
  const github = ['error: GH013: Repository rule violations found for refs/heads/feat/x.', '', '- Commits must have verified signatures.', '  Found 1 violation:', '- This branch must not contain merge commits.'];
  assert.deepEqual(push(github), { signedCommits: true, linearHistory: true });
  assert.deepEqual(push(['- Cannot force-push to this branch']), { noForcePush: true });
  assert.deepEqual(push(['error: File big.bin is 123.00 MB; this exceeds GitHub\'s file size limit of 100.00 MB']), { pathLimits: { ...limits, maxFileSize: 104857600 } });
  assert.deepEqual(push(['GitLab: Commit message does not follow the pattern \'^(feat|it\'s): \'']), { commitPattern: regex("^(feat|it's): ") });
  assert.deepEqual(push(['GitLab: Commit message contains the forbidden pattern \'WIP\'']), { commitPattern: regex('WIP', true) });
  assert.deepEqual(push(['GitLab: Branch name \'feat/x\' does not follow the pattern \'^fix/\'']), { branchPattern: regex('^fix/') });
  assert.deepEqual(push(['GitLab: Commit must be signed']), { signedCommits: true });
  assert.deepEqual(push(['Forgejo: branch feat/x is protected from changing file ci/run.yml']), { pathLimits: { ...limits, paths: ['ci/run.yml'] } });
  assert.deepEqual(push(['Gitea: branch feat/x is protected from unverified commit 1234']), { signedCommits: true });
  assert.deepEqual(push(['- Changes must be made through a pull request.']), {});
  // The host took this push, and names what the login bypassed.
  assert.deepEqual(push(['Bypassed rule violations for refs/heads/feat/x:', '- Commits must have verified signatures.'], '   1111111..2222222  feat/x -> feat/x'), {});
  // Words of the pushing side are not the host's.
  assert.deepEqual(refusedPush('- Commits must have verified signatures.\n ! [remote rejected] a -> a (hook declined)'), {});
});

test('branch rules kept: the next read gets the answers the last one kept', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'branch-rules-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'branch-rules.json'), sent: (string | undefined)[] = [];
  const host = fake({ cloneUrl: () => 'https://git.example.com/o/r.git', branchRules: (_repo, _branch, etags) => { sent.push(etags!.get('rules')?.etag); etags!.set('rules', { etag: 'W/"1"', out: '[]' }); return noRules(); } });
  keptBranchRules(host, 'me', 'o/r', 'main', at, file);
  keptBranchRules(host, 'me', 'o/r', 'main', at + 25 * H, file);
  assert.deepEqual(sent, [undefined, 'W/"1"']);
});
