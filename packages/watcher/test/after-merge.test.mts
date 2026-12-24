// The fixes after a merge (records/closed.mts), read from the default branch of a real clone.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { clonedRepo, gitAt } from '../../shared/test/git-repo.mts';
import { testFolder } from '../../shared/test/temp.mts';
import { TASKS } from '../src/common.mts';
import { pollAfterMerge } from '../src/records/closed.mts';
import { read } from '../src/tasks.mts';

test('a later change counts as a fix only where it changes a line the merge wrote, not another line of the same file', () => {
  const root = testFolder('after-merge-');
  const clone = clonedRepo(root);
  const git = gitAt(clone);
  const lines = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`);
  const commit = (message: string, edit?: () => void) => {
    edit?.();
    writeFileSync(join(clone, 'shared é.txt'), `${lines.join('\n')}\n`);
    git('add', '-A');
    git('commit', '-qm', message);
    return git('rev-parse', 'HEAD').toString().trim();
  };
  commit('the file');
  const changed = commit('merge 1', () => { lines[4] = 'by merge 1'; });
  const untouched = commit('merge 2', () => { lines[14] = 'by merge 2'; });
  // Another line, and a line added right after merge 2's: neither is a fix.
  commit('beside', () => { lines[9] = 'elsewhere'; lines.splice(15, 0, 'added below merge 2'); });
  const fix = commit('fix', () => { lines[4] = 'fixed'; });
  git('push', '-q', 'origin', 'main');
  const at = new Date().toISOString();
  mkdirSync(dirname(TASKS), { recursive: true });
  writeFileSync(TASKS, [changed, untouched].map((mergeCommit, i) => `\n${JSON.stringify({ event: 'closed', at, repo: 'acme/after', issue: null, pr: i + 1, state: 'merged', mergeCommit, pushed: at, opened: at, ci: [], reviews: [], questions: 0, owner: [] })}`).join(''));
  pollAfterMerge('acme/after', () => clone, 'main');
  assert.deepEqual(read(TASKS).flatMap((e) => (e.event === 'fixed-after' ? [[e.pr, e.merge, e.commit]] : [])), [[1, changed, fix]]);
});
