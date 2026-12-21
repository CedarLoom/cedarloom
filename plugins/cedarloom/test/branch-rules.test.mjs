import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { keptBranchRules } from '../watcher/branch-rules.mts';

test('branch rules kept: a read within a day takes the kept rules, an older one and one after a failed read ask the host again', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'branch-rules-')), 'branch-rules.json');
  const asked = [];
  let fail = false;
  const provider = {
    cloneUrl: (repo) => `https://git.example.com/${repo}.git`,
    login: () => 'worker-bot',
    branchRules: (repo, branch) => {
      asked.push(`${repo} ${branch}`);
      if (fail) throw new Error('HTTP 502');
      return { signedCommits: asked.length > 1, requiredChecks: ['ci'] };
    },
  };
  const at = Date.parse('2026-12-21T10:00:00Z');
  assert.equal(keptBranchRules(provider, 'o/r', 'main', at, file).signedCommits, false);
  assert.equal(keptBranchRules(provider, 'O/R', 'main', at + 23 * 3_600_000, file).signedCommits, false);
  assert.deepEqual(asked, ['o/r main']);
  assert.equal(keptBranchRules(provider, 'o/r', 'main', at + 25 * 3_600_000, file).signedCommits, true);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), {
    'https://git.example.com/o/r.git worker-bot main': { at: '2026-12-22T11:00:00.000Z', rules: { signedCommits: true, requiredChecks: ['ci'] } },
  });
  fail = true;
  assert.throws(() => keptBranchRules(provider, 'o/r', 'release', at, file), /HTTP 502/);
  fail = false;
  assert.equal(keptBranchRules(provider, 'o/r', 'release', at, file).signedCommits, true);
  assert.deepEqual(asked, ['o/r main', 'o/r main', 'o/r release', 'o/r release']);
});
