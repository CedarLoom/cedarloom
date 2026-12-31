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

test('a fix counts for the merge that wrote at least half of the code lines it replaced, tests and texts aside, and an earlier mark without a share is counted again', () => {
  const root = testFolder('after-merge-');
  const clone = clonedRepo(root);
  const git = gitAt(clone);
  const file = (name: string) => ({ name, lines: Array.from({ length: 20 }, (_, i) => `${name} ${i + 1}`) });
  const code = file('src/shared "é".ts'), test = file('test/shared.ts'), doc = file('docs/shared.md'), texts = file('src/locales/de.json');
  // Main's merge and its fix also move a submodule, which blame cannot read.
  mkdirSync(join(clone, 'vendor/lib'), { recursive: true });
  const submodule = (at: string) => git('update-index', '--add', '--cacheinfo', `160000,${at.repeat(40)},vendor/lib`);
  const commit = (message: string, edit?: () => void) => {
    edit?.();
    for (const { name, lines } of [code, test, doc, texts]) {
      mkdirSync(dirname(join(clone, name)), { recursive: true });
      writeFileSync(join(clone, name), `${lines.join('\n')}\n`);
    }
    git('add', '-A');
    git('commit', '-qm', message);
    return git('rev-parse', 'HEAD').toString().trim();
  };
  commit('the files');
  const main = commit('merge 1', () => { code.lines[4] = 'by merge 1'; submodule('1'); });
  const small = commit('merge 2', () => { code.lines[14] = 'by merge 2'; });
  const tested = commit('merge 3', () => { for (const { lines } of [test, doc, texts]) lines[4] = 'by merge 3'; code.lines[18] = 'by merge 3'; });
  // One of the three code lines it replaces is merge 2's; the line it adds right after replaces none.
  commit('fix: a small share', () => { code.lines[14] = 'fixed'; code.lines[9] = 'elsewhere'; code.lines[10] = 'elsewhere'; code.lines.splice(15, 0, 'added below merge 2'); });
  // All of merge 3's lines but its code line.
  commit('fix: a test and texts', () => { for (const { lines } of [test, doc, texts]) lines[4] = 'fixed'; });
  // The merge's one code line and another one; the changed test lines do not count.
  const fix = commit('fix: the main cause', () => { submodule('2'); code.lines[4] = 'fixed'; code.lines[0] = 'elsewhere'; for (let i = 9; i < 19; i++) test.lines[i] = 'fixed'; });
  git('push', '-q', 'origin', 'main');
  const at = new Date().toISOString();
  const closed = (mergeCommit: string, i: number) => ({ event: 'closed', at, repo: 'acme/after', issue: null, pr: i + 1, state: 'merged', mergeCommit, pushed: at, opened: at, ci: [], reviews: [], questions: 0, owner: [] });
  const unshared = { event: 'fixed-after', at, repo: 'acme/after', issue: null, pr: 2, merge: small, commit: fix, title: 'fix: a small share' };
  const elsewhere = { ...unshared, repo: 'acme/elsewhere' };
  mkdirSync(dirname(TASKS), { recursive: true });
  writeFileSync(TASKS, [...[main, small, tested].map(closed), unshared, elsewhere].map((e) => `\n${JSON.stringify(e)}`).join(''));
  const marks = () => read(TASKS).flatMap((e) => (e.event === 'fixed-after' ? [[e.repo, e.pr, e.merge, e.commit, e.share]] : []));
  pollAfterMerge('acme/after', () => clone, 'main');
  // Another repository's mark waits for its own read.
  assert.deepEqual(marks(), [['acme/elsewhere', 2, small, fix, undefined], ['acme/after', 1, main, fix, 0.5]]);
});
