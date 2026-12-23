import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { noRules } from '@cedarloom/contracts/tracker';
import { keptBranchRules, refreshedBranchRules } from '../src/branch-rules.mts';

const H = 3_600_000;
const at = Date.parse('2026-12-21T10:00:00Z');
const provider = (asked, fail = () => false) => ({
  cloneUrl: (repo) => `https://git.example.com/${repo}.git`,
  branchRules: (repo, branch) => {
    asked.push(`${repo} ${branch}`);
    if (fail()) throw new Error('HTTP 502');
    return { ...noRules(), signedCommits: asked.length > 1 };
  },
});

test('branch rules kept: a read within a day takes the kept rules of its login; an older one, a future one and one after a failed read ask the host again', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'branch-rules-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'branch-rules.json');
  const asked = [];
  let fail = false;
  const host = provider(asked, () => fail);
  assert.equal(keptBranchRules(host, 'worker-bot', 'o/r', 'main', at, file).signedCommits, false);
  assert.equal(keptBranchRules(host, 'worker-bot', 'O/R', 'main', at + 23 * H, file).signedCommits, false);
  assert.deepEqual(asked, ['o/r main']);
  // Another login reads its own rules; an expired read is asked again and drops the other expired entry.
  assert.equal(keptBranchRules(host, 'owner', 'o/r', 'main', at + 1 * H, file).signedCommits, true);
  assert.equal(keptBranchRules(host, 'worker-bot', 'o/r', 'main', at + 25 * H, file).signedCommits, true);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), {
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
  const racing = {
    cloneUrl: (repo) => `https://git.example.com/${repo}.git`,
    branchRules: () => {
      writeFileSync(file, JSON.stringify({ [key]: { at: '2026-12-21T10:05:00.000Z', rules: { ...noRules(), signedCommits: true } } }));
      return { ...noRules(), signedCommits: false };
    },
  };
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
    signedCommits: false, linearHistory: false, mergeMethods: null, requiredChecks: ['test'], approvals: 0, codeOwners: false, lastPushApproval: false, resolvedThreads: false, requiredReviewers: [],
    commitPattern: [], branchPattern: [], pathLimits: { paths: [], extensions: [], maxPathLength: null, maxFileSize: null }, noDeletion: false, noForcePush: false, bypassed: [], other: [], unread: [],
  };
  writeFileSync(file, JSON.stringify({ [key]: { at: '2026-12-21T09:00:00.000Z', rules: old } }));
  const now = { ...old, queue: null, bound: [{ check: 'test', app: 15368 }] };
  const host = { cloneUrl: (repo) => `https://git.example.com/${repo}.git`, branchRules: () => now };
  assert.deepEqual(keptBranchRules(host, 'worker-bot', 'o/r', 'main', at, file), now);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { [key]: { at: '2026-12-21T10:00:00.000Z', rules: now } });
});

test('branch rules kept: an entry without rules is read again', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'branch-rules-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'branch-rules.json');
  writeFileSync(file, JSON.stringify({ '["https://git.example.com/o/r.git","worker-bot","main"]': { at: '2026-12-21T09:00:00.000Z' }, '["https://git.example.com/o/r.git","worker-bot","dev"]': { at: '2026-12-21T09:00:00.000Z', rules: [] } }));
  const asked = [];
  assert.deepEqual(keptBranchRules(provider(asked), 'worker-bot', 'o/r', 'main', at, file), { ...noRules(), signedCommits: false });
  assert.deepEqual(keptBranchRules(provider(asked), 'worker-bot', 'o/r', 'dev', at, file), { ...noRules(), signedCommits: true });
  assert.deepEqual(asked, ['o/r main', 'o/r dev']);
});

test('branch rules kept: those of a branch the host does not have yet are read again', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'branch-rules-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'state', 'branch-rules.json');
  let there = false;
  const host = { cloneUrl: () => 'https://git.example.com/o/r.git', branchRules: () => ({ ...noRules(), signedCommits: there, unread: there ? [] : ['classic branch protection of a branch the host does not have yet'] }) };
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
  const asked = [];
  const host = provider(asked);
  assert.deepEqual(refreshedBranchRules(host, 'worker-bot', 'o/r', 'main', at, file), { rules: noRules(), changed: null });
  assert.deepEqual(refreshedBranchRules(host, 'worker-bot', 'o/r', 'main', at + H, file).changed, ['signedCommits']);
  assert.deepEqual(refreshedBranchRules(host, 'worker-bot', 'o/r', 'main', at + 2 * H, file).changed, []);
  assert.equal(keptBranchRules(host, 'worker-bot', 'o/r', 'main', at + 3 * H, file).signedCommits, true);
  assert.equal(asked.length, 3);
});
