import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../skills/workflow/scripts/stale.mts', import.meta.url));
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' });
const commit = (cwd: string, file: string, text: string) => { writeFileSync(join(cwd, file), text); git(cwd, 'add', file); git(cwd, 'commit', '-qm', `change ${file}`); };

// Runs stale.mts o/r#7 in a clone on the branch feat, with a fake gh on PATH that answers the closing query with issue, or with what
// issue returns for the clone. main runs in origin before the clone branches off; ahead runs in origin after it, and changes runs on feat.
type Issue = { state: string; labels: { nodes: unknown[] }; closedByPullRequestsReferences: { nodes: unknown[] } };
type Step = (cwd: string) => void;
function stale(issue: Issue | ((clone: string) => Issue), { main = () => {}, ahead = () => {}, changes = () => {}, ref = 'o/r#7', branch }: { main?: Step; ahead?: Step; changes?: Step; ref?: string; branch?: string } = {}) {
  const bin = mkdtempSync(join(tmpdir(), 'stale-bin-'));
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\ncat "${bin}/answer.json"\n`, { mode: 0o755 });
  const origin = mkdtempSync(join(tmpdir(), 'stale-origin-'));
  git(origin, 'init', '-q', '-b', 'main');
  commit(origin, 'a.txt', 'a\n');
  main(origin);
  const clone = join(mkdtempSync(join(tmpdir(), 'stale-clone-')), 'r');
  git(origin, 'clone', '-q', origin, clone);
  git(clone, 'switch', '-q', '-c', 'feat');
  changes(clone);
  ahead(origin);
  writeFileSync(join(bin, 'answer.json'), JSON.stringify({ data: { repository: { issue: typeof issue === 'function' ? issue(clone) : issue } } }));
  return spawnSync(process.execPath, [script, ref, ...(branch === undefined ? [] : [branch])], { cwd: clone, encoding: 'utf8', env: { ...process.env, PATH: `${bin}${delimiter}${process.env['PATH']}` } });
}

const pr = (number: number, state: string, headRefName: string, isCrossRepository = false, headRefOid = '0'.repeat(40)) => ({ number, state, headRefName, headRefOid, isCrossRepository });
const open = (closedBy: ReturnType<typeof pr>[]) => ({ state: 'OPEN', labels: { nodes: [] }, closedByPullRequestsReferences: { nodes: closedBy } });

test('stale work closed issue: a closed issue exits 1 and says so', () => {
  const { status, stdout, stderr } = stale({ ...open([]), state: 'CLOSED' });
  assert.equal(status, 1, stderr);
  assert.equal(stdout, 'o/r#7 is closed\n');
});

test('stale work outside tracker: an issue of a key providers.issueMap names reads through its provider', () => {
  const dir = join(process.env['XDG_CONFIG_HOME']!, 'cedarloom');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'cedarloom.json'), JSON.stringify({ providers: { issueMap: { PROJ: { issues: 'github', repo: 'o/r' } } } }));
  try {
    const { status, stdout, stderr } = stale({ ...open([]), state: 'CLOSED' }, { ref: 'PROJ-7' });
    assert.equal(status, 1, stderr);
    assert.equal(stdout, 'PROJ-7 is closed\n');
  } finally { rmSync(join(dir, 'cedarloom.json')); }
});

test('stale work other pull request: an open pull request of another branch exits 1 and names it; its own branch, a closed or merged one, a fork and one named with neither branch nor head do not count', () => {
  const { status, stdout, stderr } = stale(open([pr(8, 'OPEN', 'feat'), pr(5, 'CLOSED', 'old'), pr(4, 'MERGED', 'merged'), pr(6, 'OPEN', 'fork', true), pr(10, 'OPEN', '', false, ''), pr(9, 'OPEN', 'other')]));
  assert.equal(status, 1, stderr);
  assert.equal(stdout, 'o/r#7 is closed by the open pull request #9 of the branch other\n');
});

test('stale work detached own pull request: in a detached checkout, a pull request whose head is HEAD or before it is its own', () => {
  const { status, stderr } = stale((clone) => open([pr(8, 'OPEN', 'feat', false, git(clone, 'rev-parse', 'HEAD~1').trim())]), {
    changes: (clone) => { commit(clone, 'a.txt', 'a2\n'); commit(clone, 'a.txt', 'a3\n'); git(clone, 'switch', '-q', '--detach'); },
  });
  assert.equal(status, 0, stderr);
});

test('stale work named branch: in a detached checkout, a pull request of the branch given is its own, also after its commits were rewritten', () => {
  const changes = (clone: string) => { commit(clone, 'a.txt', 'a2\n'); git(clone, 'switch', '-q', '--detach'); };
  assert.equal(stale(open([pr(8, 'OPEN', 'feat')]), { changes, branch: 'feat' }).status, 0);
  assert.equal(stale(open([pr(8, 'OPEN', 'feat')]), { changes, branch: 'other' }).status, 1);
});

test('stale work default branch commits: an open issue lists the default branch commits since the merge base that touch the changed files', () => {
  const { status, stdout, stderr } = stale(open([pr(8, 'OPEN', 'feat')]), {
    main: (origin) => commit(origin, 'b.txt', 'b\n'),
    changes: (clone) => { commit(clone, 'a.txt', 'a2\n'); writeFileSync(join(clone, 'new.txt'), 'n\n'); },
    ahead: (origin) => { commit(origin, 'a.txt', 'a3\n'); commit(origin, 'b.txt', 'b2\n'); commit(origin, 'new.txt', 'n\n'); },
  });
  assert.equal(status, 0, stderr);
  assert.deepEqual(stdout.trim().split('\n').map((l) => l.replace(/^\w+ /, '')), ['change new.txt', 'change a.txt']);
});
