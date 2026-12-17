import assert from 'node:assert/strict';
import { mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { freshness } from '../core/verdict.mts';
import { initRepo } from './git-repo.mjs';

const lines = (n, tag = '') => Array.from({ length: n }, (_, i) => `line ${i + 1}${tag}`).join('\n') + '\n';

// A repository whose pull request branch pr changes a.txt (40 lines, 20 of them changed) and b.txt (one line) off main, and the verdict
// fields of a review of its head: the reviewed tree and the merge base.
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'verdict-'));
  const git = initRepo(dir);
  const out = (...a) => git(...a).toString().trim();
  const write = (file, text) => writeFileSync(join(dir, file), text);
  write('a.txt', lines(40));
  write('b.txt', lines(40));
  git('add', '-A');
  git('commit', '-qm', 'base');
  git('checkout', '-qb', 'pr');
  write('a.txt', lines(20, ' pr') + lines(40).split('\n').slice(20).join('\n'));
  write('b.txt', lines(40).replace('line 30\n', 'line 30 pr\n'));
  git('commit', '-qam', 'pr');
  const reviewed = { treeSha: out('rev-parse', 'HEAD^{tree}'), baseSha: out('merge-base', 'HEAD', 'main') };
  const head = () => ({ headSha: out('rev-parse', 'HEAD'), baseSha: out('merge-base', 'HEAD', 'main') });
  const run = (...a) => git(...a).toString();
  const check = (sensitive = () => []) => freshness(run, reviewed, head(), { recheckShare: 0.25, sensitive });
  return { dir, git, write, check };
}

// Commits on main what edit writes, then merges main into pr; a conflict is resolved by resolve's writes.
function mergeMain({ git, write }, edit, resolve) {
  git('checkout', '-q', 'main');
  edit();
  git('commit', '-qam', 'main');
  git('checkout', '-q', 'pr');
  try { git('merge', '-q', '--no-edit', 'main'); } catch {
    resolve();
    git('commit', '-qam', 'merge main');
  }
}

test('verdict: freshness carry: a head that only merged the default branch without conflict keeps the verdict', () => {
  const f = fixture();
  assert.deepEqual(f.check(), { result: 'carry' });
  // An unrelated file and a line of b.txt far from the pull request's own change.
  mergeMain(f, () => { f.write('c.txt', 'new\n'); f.git('add', 'c.txt'); f.write('b.txt', lines(40).replace('line 2\n', 'line 2 main\n')); });
  assert.deepEqual(f.check(), { result: 'carry' });
});

test('verdict: freshness recheck: a new commit or a conflict edit asks for a recheck of the moved files', () => {
  const f = fixture();
  f.write('b.txt', lines(40).replace('line 30\n', 'line 30 pr again\n'));
  f.git('commit', '-qam', 'more');
  assert.deepEqual(f.check(), { result: 'recheck', files: ['b.txt'] });

  // Whitespace alone moves the change too: it can change what code does.
  const w = fixture();
  w.write('b.txt', lines(40).replace('line 30\n', '  line 30 pr\n'));
  w.git('commit', '-qam', 'indent');
  assert.deepEqual(w.check(), { result: 'recheck', files: ['b.txt'] });

  // A merge driver the pull request names joins both sides of a line both changed, with no conflict: no carry.
  const a = fixture();
  a.write('.gitattributes', 'b.txt merge=union\n');
  a.git('add', '.gitattributes');
  a.git('commit', '-qm', 'attributes');
  const out = (...x) => a.git(...x).toString().trim();
  const attributed = { treeSha: out('rev-parse', 'HEAD^{tree}'), baseSha: out('merge-base', 'HEAD', 'main') };
  mergeMain(a, () => a.write('b.txt', lines(40).replace('line 30\n', 'line 30 main\n')));
  assert.notEqual(freshness((...x) => a.git(...x).toString(), attributed, { headSha: out('rev-parse', 'HEAD'), baseSha: out('merge-base', 'HEAD', 'main') }, { recheckShare: 0.25, sensitive: () => [] }).result, 'carry');

  // The same added line, moved to another place with the same context lines: no carry.
  const r = fixture();
  const block = 'def h(u):\n    a\n    b\n    c\n\n\n\n';
  r.write('c.py', block + block);
  r.git('add', 'c.py');
  r.git('commit', '-qm', 'blocks');
  const checked = 'def h(u):\n    a\n    require_admin(u)\n    b\n    c\n\n\n\n';
  r.write('c.py', checked + block);
  r.git('commit', '-qam', 'guard first');
  const reviewed = { treeSha: r.git('rev-parse', 'HEAD^{tree}').toString().trim(), baseSha: r.git('rev-parse', 'HEAD~1').toString().trim() };
  r.write('c.py', block + checked);
  r.git('commit', '-qam', 'guard second');
  const run = (...a) => r.git(...a).toString();
  const moved = freshness(run, reviewed, { headSha: r.git('rev-parse', 'HEAD').toString().trim(), baseSha: reviewed.baseSha }, { recheckShare: 1, sensitive: () => [] });
  assert.notEqual(moved.result, 'carry');

  const g = fixture();
  // main changes the line pr changed; the merge resolves the conflict with an edit of its own.
  mergeMain(g, () => g.write('b.txt', lines(40).replace('line 30\n', 'line 30 main\n')), () => g.write('b.txt', lines(40).replace('line 30\n', 'line 30 merged\n')));
  assert.deepEqual(g.check(), { result: 'recheck', files: ['b.txt'] });
});

test('verdict: freshness review: a delta over the share, on a sensitive path, or from an unreadable tree asks for a review', () => {
  const f = fixture();
  // 30 of a.txt's lines change again: more than a quarter of the pull request's changed lines.
  f.write('a.txt', lines(30, ' again') + lines(40).split('\n').slice(30).join('\n'));
  f.git('commit', '-qam', 'rewrite');
  assert.equal(f.check().result, 'review');

  const g = fixture();
  g.write('b.txt', lines(40).replace('line 30\n', 'line 30 pr again\n'));
  g.git('commit', '-qam', 'more');
  const sensitive = g.check((files) => files.filter((file) => file === 'b.txt'));
  assert.equal(sensitive.result, 'review');
  assert.match(sensitive.reason, /b\.txt/);

  // A link added by a new commit: no text diff to recheck.
  const l = fixture();
  symlinkSync('a.txt', join(l.dir, 'link'));
  l.git('add', 'link');
  l.git('commit', '-qm', 'link');
  const linked = l.check();
  assert.equal(linked.result, 'review');
  assert.match(linked.reason, /a link/);

  // main deletes b.txt, which the pull request changed; the head keeps the pull request's b.txt, as the merge writes it.
  const d = fixture();
  mergeMain(d, () => d.git('rm', '-q', 'b.txt'), () => d.git('add', 'b.txt'));
  assert.match(d.check().reason, /conflicted files b\.txt/);

  const h = fixture();
  const run = (...a) => h.git(...a).toString();
  const gone = freshness(run, { treeSha: '0123456789abcdef0123456789abcdef01234567', baseSha: '0123456789abcdef0123456789abcdef01234567' }, { headSha: h.git('rev-parse', 'HEAD').toString().trim(), baseSha: h.git('rev-parse', 'main').toString().trim() }, { recheckShare: 0.25, sensitive: () => [] });
  assert.equal(gone.result, 'review');
});
