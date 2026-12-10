import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

// The watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'watcher-merge-'));
Object.assign(process.env, { XDG_STATE_HOME: join(root, 'state'), HOME: root });

// gh: pull request #7 of o/r is green and clean at the head in head.txt, and merged once a merge ran. Each call's arguments are
// logged on one line (only shell builtins: PATH holds bin alone).
const bin = join(root, 'bin');
mkdirSync(bin);
const calls = join(root, 'gh.log');
const headFile = join(root, 'head.txt');
writeFileSync(join(bin, 'gh'), `#!/bin/sh
echo "$*" >> '${calls}'
read -r head < '${headFile}'
case "$*" in
  "pr view 7 -R o/r --json number,"*) echo '{"number":7,"headRefName":"feat/7-x","headRefOid":"'"$head"'","baseRefName":"main","isDraft":false,"isCrossRepository":false,"labels":[],"statusCheckRollup":[{"name":"checks","workflowName":"ci","status":"COMPLETED","conclusion":"SUCCESS"}],"mergeStateStatus":"CLEAN"}' ;;
  "pr view 7 -R o/r --json state,autoMergeRequest") echo '{"state":"MERGED","autoMergeRequest":null}' ;;
  *) ;;
esac
`, { mode: 0o755 });
process.env.PATH = bin;

const { merge } = await import('../watcher/cedarloom.mts');
// The result of merging #7 at head abc while GitHub reads the head as current, and the gh calls it made.
const run = (current) => {
  writeFileSync(calls, '');
  writeFileSync(headFile, `${current}\n`);
  const result = merge('o/r', 7, 'abc', 'main');
  return { result, gh: readFileSync(calls, 'utf8').split('\n').filter(Boolean) };
};

test('watcher merge: a squash merge pinned to the judged head, never with --admin or --auto', () => {
  const { result, gh } = run('abc');
  assert.equal(result, 'merged abc');
  assert.deepEqual(gh.filter((c) => c.startsWith('pr merge')), ['pr merge 7 -R o/r --squash --match-head-commit abc']);
  assert.deepEqual(gh.filter((c) => /--admin|--auto/.test(c)), []);
});

test('watcher merge: a head that moved since the gate judged it is not merged', () => {
  const { result, gh } = run('def');
  assert.equal(result, 'not merged: the head moved to def');
  assert.deepEqual(gh.filter((c) => c.startsWith('pr merge')), []);
});
