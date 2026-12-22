import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { gitSigns, hookFreeGit } from '@cedarloom/shared/git';
import { mergeBase } from '../src/poll.mts';

const HEAD_OID = 'a'.repeat(40);
const BASE_OID = 'b'.repeat(40);
const TREE_OID = 'c'.repeat(40);
const COMMIT_OID = 'd'.repeat(40);

function fakePr() {
  return {
    headRefName: 'feat/test',
    baseRefName: 'main',
    headRefOid: HEAD_OID,
  };
}

function fakeGit(gpgsign: 'true' | 'false' | 'unset') {
  const calls: string[][] = [];
  const git = (...args: string[]): string => {
    calls.push(args);
    if (args[0] === 'fetch' || args[0] === 'push') return '';
    if (args[0] === 'rev-parse') return args[2]?.includes('/main') ? `${BASE_OID}\n` : `${HEAD_OID}\n`;
    if (args[0] === 'merge-tree') return `${TREE_OID}\n`;
    if (args[0] === 'config' && args.includes('commit.gpgsign')) {
      if (gpgsign === 'unset') {
        const err = new Error('unset') as Error & { status: number };
        err.status = 1;
        throw err;
      }
      return `${gpgsign}\n`;
    }
    if (args[0] === 'commit-tree') return `${COMMIT_OID}\n`;
    throw new Error(`unexpected git call: ${args.join(' ')}`);
  };
  return { git, calls };
}

void test('watcher mergeBase signs commit-tree with -S whenever commit.gpgsign is true, with or without required-signatures', () => {
  // 1. commit.gpgsign=true without required-signatures rule (signed=false) -> must pass -S.
  const withGpgsign = fakeGit('true');
  const c1 = mergeBase('/tmp/unused', fakePr(), false, () => {}, withGpgsign.git);
  assert.equal(c1, COMMIT_OID);
  const ct1 = withGpgsign.calls.find((c) => c[0] === 'commit-tree');
  assert.ok(ct1, 'commit-tree must run');
  assert.equal(ct1.includes('-S'), true, `expected -S in ${JSON.stringify(ct1)}`);

  // 2. commit.gpgsign=false with required-signatures rule (signed=true) -> must pass -S.
  const withRule = fakeGit('false');
  assert.equal(mergeBase('/tmp/unused', fakePr(), true, () => {}, withRule.git), COMMIT_OID);
  const ct2 = withRule.calls.find((c) => c[0] === 'commit-tree');
  assert.ok(ct2 && ct2.includes('-S'));

  // 3. commit.gpgsign unset and signed=false -> must not pass -S.
  const unsigned = fakeGit('unset');
  assert.equal(mergeBase('/tmp/unused', fakePr(), false, () => {}, unsigned.git), COMMIT_OID);
  const ct3 = unsigned.calls.find((c) => c[0] === 'commit-tree');
  assert.ok(ct3 && !ct3.includes('-S'));
});

void test('gitSigns reads commit.gpgsign from git config', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'cedarloom-gpgsign-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
  execFileSync('git', ['init', '-q', dir], { env });
  const git = hookFreeGit(dir, undefined, undefined, { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' });
  assert.equal(gitSigns(git), false);

  execFileSync('git', ['-C', dir, 'config', 'commit.gpgsign', 'true'], { env });
  assert.equal(gitSigns(git), true);

  execFileSync('git', ['-C', dir, 'config', 'commit.gpgsign', 'false'], { env });
  assert.equal(gitSigns(git), false);
});
