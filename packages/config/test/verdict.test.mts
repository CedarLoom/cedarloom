import assert from 'node:assert/strict';
import { mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { type Freshness, freshness, standing } from '../src/verdict.mts';
import { initRepo } from '../../shared/test/git-repo.mts';

const lines = (n: number, tag = '') => Array.from({ length: n }, (_, i) => `line ${i + 1}${tag}`).join('\n') + '\n';

// A repository whose pull request branch pr changes a.txt (40 lines, 20 of them changed) and b.txt (one line) off main, and the verdict
// fields of a review of its head: the reviewed tree and the merge base.
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'verdict-'));
  const git = initRepo(dir);
  const out = (...a: string[]) => git(...a).toString().trim();
  const write = (file: string, text: string) => writeFileSync(join(dir, file), text);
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
  const run = (...a: string[]) => git(...a).toString();
  const check = (sensitive: (files: string[]) => string[] = () => []) => freshness(run, reviewed, head(), { recheckShare: 0.25, sensitive });
  return { dir, git, write, check };
}

const reasonOf = (found: Freshness) => ('reason' in found ? found.reason : '');

// Commits on main what edit writes, then merges main into pr; a conflict is resolved by resolve's writes.
function mergeMain({ git }: Pick<ReturnType<typeof fixture>, 'git'>, edit: () => void, resolve: () => void = () => assert.fail('a conflict')) {
  git('checkout', '-q', 'main');
  edit();
  git('commit', '-qam', 'main');
  git('checkout', '-q', 'pr');
  try { git('merge', '-q', '--no-edit', 'main'); } catch {
    resolve();
    git('commit', '-qam', 'merge main');
  }
}

void test('verdict: freshness carry: a head that only merged the default branch without conflict keeps the verdict', () => {
  const f = fixture();
  assert.deepEqual(f.check(), { result: 'carry' });
  // An unrelated file and a line of b.txt far from the pull request's own change.
  mergeMain(f, () => { f.write('c.txt', 'new\n'); f.git('add', 'c.txt'); f.write('b.txt', lines(40).replace('line 2\n', 'line 2 main\n')); });
  assert.deepEqual(f.check(), { result: 'carry' });
});

void test('verdict: freshness recheck: a new commit or a conflict edit asks for a recheck of the moved files', () => {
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
  const out = (...x: string[]) => a.git(...x).toString().trim();
  const attributed = { treeSha: out('rev-parse', 'HEAD^{tree}'), baseSha: out('merge-base', 'HEAD', 'main') };
  mergeMain(a, () => a.write('b.txt', lines(40).replace('line 30\n', 'line 30 main\n')));
  assert.notEqual(freshness((...x: string[]) => a.git(...x).toString(), attributed, { headSha: out('rev-parse', 'HEAD'), baseSha: out('merge-base', 'HEAD', 'main') }, { recheckShare: 0.25, sensitive: () => [] }).result, 'carry');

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
  const run = (...a: string[]) => r.git(...a).toString();
  const moved = freshness(run, reviewed, { headSha: r.git('rev-parse', 'HEAD').toString().trim(), baseSha: reviewed.baseSha }, { recheckShare: 1, sensitive: () => [] });
  assert.notEqual(moved.result, 'carry');

  const g = fixture();
  // main changes the line pr changed; the merge resolves the conflict with an edit of its own.
  mergeMain(g, () => g.write('b.txt', lines(40).replace('line 30\n', 'line 30 main\n')), () => g.write('b.txt', lines(40).replace('line 30\n', 'line 30 merged\n')));
  assert.deepEqual(g.check(), { result: 'recheck', files: ['b.txt'] });
});

void test('verdict: freshness review: a delta over the share, on a sensitive path, or from an unreadable tree asks for a review', () => {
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
  assert.match(reasonOf(sensitive), /b\.txt/);

  // A link added by a new commit: no text diff to recheck.
  const l = fixture();
  symlinkSync('a.txt', join(l.dir, 'link'));
  l.git('add', 'link');
  l.git('commit', '-qm', 'link');
  const linked = l.check();
  assert.equal(linked.result, 'review');
  assert.match(reasonOf(linked), /a link/);

  // main deletes b.txt, which the pull request changed; the head keeps the pull request's b.txt, as the merge writes it.
  const d = fixture();
  mergeMain(d, () => d.git('rm', '-q', 'b.txt'), () => d.git('add', 'b.txt'));
  assert.match(reasonOf(d.check()), /conflicted files b\.txt/);

  const h = fixture();
  const run = (...a: string[]) => h.git(...a).toString();
  const gone = freshness(run, { treeSha: '0123456789abcdef0123456789abcdef01234567', baseSha: '0123456789abcdef0123456789abcdef01234567' }, { headSha: h.git('rev-parse', 'HEAD').toString().trim(), baseSha: h.git('rev-parse', 'main').toString().trim() }, { recheckShare: 0.25, sensitive: () => [] });
  assert.equal(gone.result, 'review');
});

void test('verdict: freshness: lockfile lines stay out of the share, so a new code change over it asks for a review', () => {
  const f = fixture();
  f.write('pnpm-lock.yaml', lines(400));
  f.git('add', 'pnpm-lock.yaml');
  f.git('commit', '-qm', 'lockfile');
  const out = (...a: string[]) => f.git(...a).toString().trim();
  const reviewed = { treeSha: out('rev-parse', 'HEAD^{tree}'), baseSha: out('merge-base', 'HEAD', 'main') };
  // 20 new lines: under 0.25 of the 462 changed lines (a.txt 40, b.txt 2), over 0.25 of the 62 outside the lockfile.
  f.write('c.txt', lines(20));
  f.git('add', 'c.txt');
  f.git('commit', '-qm', 'code');
  const result = freshness((...a: string[]) => f.git(...a).toString(), reviewed, { headSha: out('rev-parse', 'HEAD'), baseSha: reviewed.baseSha }, { recheckShare: 0.25, sensitive: () => [] });
  assert.equal(result.result, 'review');
  assert.match(reasonOf(result), /20 of the 62 changed lines/);
});

void test('verdict: standing: a pass holds on its tree, carried or rechecked; a carried fail keeps its findings', () => {
  const t1 = '1'.repeat(40), t2 = '2'.repeat(40), head = '3'.repeat(40);
  const v = (reviewer: string, verdict: 'pass' | 'fail' | 'void', treeSha: string, at: number, headSha = 'c'.repeat(40)) => ({ reviewer, verdict, treeSha, baseSha: 'b'.repeat(40), headSha, recordedAt: `2026-12-01T1${at}:00:00.000Z` });
  // t1 carries to the head, t2 asks for a recheck of x.ts.
  const fresh = ({ treeSha }: { treeSha: string }): Freshness => (treeSha === t1 ? { result: 'carry' } : { result: 'recheck', files: ['x.ts'] });
  const at = { treeSha: head, baseSha: 'b'.repeat(40) };
  assert.deepEqual(standing([v('a', 'pass', head, 1)], at, 1, fresh), { valid: true });
  assert.deepEqual(standing([v('a', 'pass', t1, 1)], at, 1, fresh), { valid: true });
  assert.deepEqual(standing([v('a', 'pass', t2, 1)], at, 1, fresh), { valid: false, failed: false, recheck: { since: 'c'.repeat(40), files: ['x.ts'] } });
  assert.deepEqual(standing([v('a', 'pass', t2, 1), v('verifier', 'pass', head, 2)], at, 1, fresh), { valid: true });
  // A void verdict is left out; the latest verdict of a reviewer counts.
  assert.deepEqual(standing([v('a', 'pass', head, 1), v('a', 'void', head, 2)], at, 1, fresh), { valid: true });
  assert.equal(standing([v('a', 'pass', head, 1), v('a', 'fail', head, 2)], at, 1, fresh).valid, false);
  // A carried fail outweighs another reviewer's pass.
  assert.deepEqual(standing([v('a', 'pass', head, 1), v('b', 'fail', t1, 2)], at, 1, fresh), { valid: false, failed: true, recheck: null });
  // A fail on a tree that asks for a recheck holds until its own reviewer passes: another's pass on the head does not clear it.
  assert.deepEqual(standing([v('a', 'fail', t2, 1), v('b', 'pass', head, 2)], at, 1, fresh), { valid: false, failed: false, recheck: { since: 'c'.repeat(40), files: ['x.ts'] } });
  assert.deepEqual(standing([v('a', 'fail', t2, 1), v('b', 'pass', head, 2), v('a', 'pass', head, 3)], at, 1, fresh), { valid: true });
  // A verdict without its commit cannot ask for a recheck; no verdicts at all ask for a full review.
  assert.deepEqual(standing([{ ...v('a', 'pass', t2, 1), headSha: undefined }], at, 1, fresh), { valid: false, failed: false, recheck: null });
  assert.deepEqual(standing([], at, 1, fresh), { valid: false, failed: false, recheck: null });
  assert.deepEqual(standing([], at, 0, fresh), { valid: true });
  // The head's own tree on a moved base is judged by its freshness.
  assert.equal(standing([v('a', 'pass', head, 1)], { treeSha: head, baseSha: 'd'.repeat(40) }, 1, fresh).valid, false);
});
