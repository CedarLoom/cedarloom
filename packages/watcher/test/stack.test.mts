import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { hookFreeGit } from '@cedarloom/shared/git';
import type { Check } from '@cedarloom/contracts/tracker';
import { below, lowerOf, restack, restackOnto, restackTo, stackOn, stacksOn } from '../src/stack.mts';

const green: Check = { name: 'check', workflow: 'ci', state: 'completed', conclusion: 'SUCCESS', runId: 1, startedAt: '2026-12-21T10:00:00Z', completedAt: '2026-12-21T10:05:00Z', url: '', by: null };
const pr = (number: number, head: string, base: string, extra: Record<string, unknown> = {}) => ({ number, headRefName: head, headRefOid: `sha-${number}`, baseRefName: base, isDraft: false, isCrossRepository: false, labels: [], checks: [green], ...extra });
const NEEDS = 'cl:needs-human';
const OPTS = { def: 'main', needsHuman: NEEDS, owned: () => true, occupied: new Set<number>(), bots: [] as string[] };

void test('a pull request stacks on the green open one of its single blocker, up to three parts', () => {
  const p1 = pr(1, 'feat/1-a', 'main'), p2 = pr(2, 'feat/2-b', 'feat/1-a'), p3 = pr(3, 'feat/3-c', 'feat/2-b');
  assert.deepEqual(stackOn([p1], 1, { ...OPTS }), { base: 'feat/1-a', parent: 1 });
  assert.deepEqual(stackOn([p1, p2], 2, { ...OPTS }), { base: 'feat/2-b', parent: 2 });
  // The fourth part waits: its stack would hold 4. Once the bottom merged, the others are two parts and it fits.
  assert.equal(stackOn([p1, p2, p3], 3, { ...OPTS }), null);
  assert.deepEqual(stackOn([{ ...p2, baseRefName: 'main' }, { ...p3, baseRefName: 'feat/2-b' }], 3, { ...OPTS }), { base: 'feat/3-c', parent: 3 });
});

void test('a pull request that is red, pending, a draft, a fork, held for the owner or without checks takes no stack', () => {
  const on = (over: Record<string, unknown>) => stackOn([pr(1, 'feat/1-a', 'main', over)], 1, { ...OPTS });
  assert.equal(on({ checks: [{ ...green, conclusion: 'FAILURE' }] }), null);
  assert.equal(on({ checks: [{ ...green, state: 'pending', conclusion: null }] }), null);
  assert.equal(on({ checks: [] }), null);
  assert.equal(on({ isDraft: true }), null);
  assert.equal(on({ isCrossRepository: true }), null);
  assert.equal(on({ labels: [{ name: 'CL:Needs-Human' }] }), null);
  assert.equal(stackOn([], 1, { ...OPTS }), null);
  // One the watcher did not open, one an open run stacks on already, and one whose only red check is a review bot's.
  assert.equal(stackOn([pr(1, 'feat/1-a', 'main')], 1, { ...OPTS, owned: () => false }), null);
  assert.equal(stackOn([pr(1, 'feat/1-a', 'main')], 1, { ...OPTS, occupied: new Set([1]) }), null);
  const botCheck = { ...green, name: 'review', workflow: '', conclusion: 'FAILURE', by: 'bot[bot]' };
  assert.deepEqual(stackOn([pr(1, 'feat/1-a', 'main', { checks: [green, botCheck] })], 1, { ...OPTS, bots: ['bot[bot]'] }), { base: 'feat/1-a', parent: 1 });
  // One that has a pull request on it already: a stack has no branches.
  assert.equal(stackOn([pr(1, 'feat/1-a', 'main'), pr(2, 'feat/2-b', 'feat/1-a')], 1, { ...OPTS }), null);
});

void test('a repository stacks where its setting is on and its provider has stacks of its own', () => {
  for (const repository of ['github', 'gitlab']) assert.equal(stacksOn({ stacks: true, providers: { repository } }), true, repository);
  assert.equal(stacksOn({ stacks: false, providers: { repository: 'github' } }), false);
  for (const repository of ['gitea', 'forgejo', 'azure']) assert.equal(stacksOn({ stacks: true, providers: { repository } }), false, repository);
});

void test('below follows each base to the pull request whose head it is, and gives null for a cut or looping chain', () => {
  const p1 = pr(1, 'a', 'main'), p2 = pr(2, 'b', 'a'), p3 = pr(3, 'c', 'b');
  assert.deepEqual(below([p3, p2, p1], p3, 'main')?.map((p) => p.number), [1, 2]);
  assert.deepEqual(below([p1], p1, 'main'), []);
  assert.equal(below([p3, p1], p3, 'main'), null);
  assert.equal(below([pr(1, 'a', 'b'), pr(2, 'b', 'a')], pr(2, 'b', 'a'), 'main'), null);
});

void test('the three cases name a lower pull request; two blockers, a dropped one, a time or another repository name none', () => {
  const open = (ref: string) => ({ ref, dropped: null });
  const none = { times: [], pulls: [], tickets: [], bad: [] };
  const closing = (n: number) => (n === 10 ? 1 : null);
  // A single blocker with an open pull request, also the chain a split writes.
  assert.equal(lowerOf({ repo: 'o/r', blockers: [open('o/r#10')], after: none }, closing), 1);
  assert.equal(lowerOf({ repo: 'o/r', blockers: [{ ref: 'o/r#10', dropped: 'closed as not planned' }], after: none }, closing), null);
  assert.equal(lowerOf({ repo: 'O/R', blockers: [open('o/r#10')], after: none }, closing), 1);
  assert.equal(lowerOf({ repo: 'o/r', blockers: [open('o/r#11')], after: none }, closing), null);
  assert.equal(lowerOf({ repo: 'o/r', blockers: [open('o/r#10'), open('o/r#12')], after: none }, closing), null);
  assert.equal(lowerOf({ repo: 'o/r', blockers: [open('other/r#10')], after: none }, closing), null);
  assert.equal(lowerOf({ repo: 'o/r', blockers: [open('o/r#10')], after: { ...none, times: [1] } }, closing), null);
  assert.equal(lowerOf({ repo: 'o/r', blockers: [], after: { ...none, pulls: ['o/r#7'], tickets: [{ ref: 'o/r#9', until: 'closed' }] } }, closing), null);
  // An ordered series: a Starts after line that names one pull request alone.
  assert.equal(lowerOf({ repo: 'o/r', blockers: [], after: { ...none, pulls: ['o/r#7'] } }, closing), 7);
  assert.equal(lowerOf({ repo: 'o/r', blockers: [], after: { ...none, pulls: ['o/r#7', 'o/r#8'] } }, closing), null);
  assert.equal(lowerOf({ repo: 'o/r', blockers: [], after: { ...none, pulls: ['x/y#7'] } }, closing), null);
  assert.equal(lowerOf({ repo: 'o/r', blockers: [], after: none }, closing), null);
});

// A repository with a bare origin, whose commits sign nothing (the test has no key): git(dir, ...) runs git there.
function fixture(t: { after: (f: () => void) => void }) {
  const root = mkdtempSync(join(tmpdir(), 'cedarloom-stack-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 'a', GIT_AUTHOR_EMAIL: 'a@example.invalid', GIT_COMMITTER_NAME: 'a', GIT_COMMITTER_EMAIL: 'a@example.invalid' };
  const git = (dir: string, ...args: string[]) => execFileSync('git', ['-C', dir, ...args], { env, encoding: 'utf8' }).trim();
  const origin = join(root, 'origin.git'), clone = join(root, 'clone');
  mkdirSync(origin);
  git(origin, 'init', '--quiet', '--bare', '--initial-branch=main');
  execFileSync('git', ['clone', '--quiet', origin, clone], { env });
  git(clone, 'checkout', '--quiet', '-b', 'main');
  // The rebase of restack commits as whoever the clone's config names.
  git(clone, 'config', 'user.name', 'a');
  git(clone, 'config', 'user.email', 'a@example.invalid');
  git(clone, 'config', 'commit.gpgsign', 'false');
  // Writes file with text in the clone, commits it as message and returns the commit.
  const commit = (file: string, text: string, message: string) => { writeFileSync(join(clone, file), text); git(clone, 'add', file); git(clone, 'commit', '--quiet', '-m', message); return git(clone, 'rev-parse', 'HEAD'); };
  commit('base.txt', 'base\n', 'base');
  git(clone, 'push', '--quiet', 'origin', 'main');
  return { git, clone, origin, commit };
}

void test('a part is rebased onto the lower part that moved, keeping only its own commits, and pushed with a lease', (t) => {
  const { git, clone, origin, commit } = fixture(t);
  git(clone, 'checkout', '--quiet', '-b', 'lower');
  commit('lower.txt', '1\n', 'lower 1');
  git(clone, 'checkout', '--quiet', '-b', 'upper');
  const own = commit('upper.txt', 'u\n', 'upper 1');
  git(clone, 'push', '--quiet', 'origin', 'lower', 'upper');
  // The lower part gets a fix: the upper one no longer holds its tip.
  git(clone, 'checkout', '--quiet', 'lower');
  const fixed = commit('lower.txt', '1\n2\n', 'lower fix');
  git(clone, 'push', '--quiet', 'origin', 'lower');
  const git2 = hookFreeGit(clone);
  const target = restackOnto(git2, own, { number: 1, state: 'OPEN', head: fixed }, 'unused', []);
  assert.deepEqual(target, { onto: fixed });
  const pushed = restack(clone, { branch: 'upper', head: own, onto: fixed, sign: false }, () => {});
  assert.equal(typeof pushed, 'string');
  assert.equal(git(origin, 'rev-parse', 'upper'), pushed);
  assert.equal(git(origin, 'rev-parse', `${String(pushed)}^`), fixed);
  assert.equal(git(origin, 'log', '--format=%s', `${fixed}..upper`), 'upper 1');
  // Rebased, it holds the lower tip: nothing more to do.
  assert.equal(restackOnto(git2, String(pushed), { number: 1, state: 'OPEN', head: fixed }, 'unused', []), null);
});

void test('after the lower part squash-merged, the part leaves its original commits and goes onto the default branch', (t) => {
  const { git, clone, origin, commit } = fixture(t);
  git(clone, 'checkout', '--quiet', '-b', 'lower');
  commit('lower.txt', '1\n', 'lower 1');
  const lowerHead = commit('lower.txt', '1\n2\n', 'lower 2');
  git(clone, 'checkout', '--quiet', '-b', 'upper');
  const own = commit('upper.txt', 'u\n', 'upper 1');
  git(clone, 'push', '--quiet', 'origin', 'lower', 'upper');
  // The squash merge: one new commit on main with the lower part's change, none of its commits.
  git(clone, 'checkout', '--quiet', 'main');
  writeFileSync(join(clone, 'lower.txt'), '1\n2\n');
  git(clone, 'add', 'lower.txt');
  git(clone, 'commit', '--quiet', '-m', 'lower (#1)');
  git(clone, 'push', '--quiet', 'origin', 'main');
  const tip = git(clone, 'rev-parse', 'main');
  const target = restackOnto(hookFreeGit(clone), own, { number: 1, state: 'MERGED', head: lowerHead }, tip, []);
  assert.deepEqual(target, { onto: tip, from: lowerHead });
  const pushed = restack(clone, { branch: 'upper', head: own, ...target, sign: false }, () => {});
  assert.equal(git(origin, 'log', '--format=%s', 'upper'), ['upper 1', 'lower (#1)', 'base'].join('\n'));
  assert.equal(git(origin, 'rev-parse', 'upper'), pushed);
});

void test('a lower part closed without merging breaks the stack', () => {
  assert.throws(() => restackOnto(() => '', 'a'.repeat(40), { number: 4, state: 'CLOSED', head: 'b'.repeat(40) }, 'c'.repeat(40), []), /#4, closed without merging/);
});

void test('a rebase that conflicts pushes nothing, leaves the branch as it was and names the files', (t) => {
  const { git, clone, origin, commit } = fixture(t);
  git(clone, 'checkout', '--quiet', '-b', 'lower');
  commit('shared.txt', 'one\n', 'lower');
  git(clone, 'checkout', '--quiet', '-b', 'upper');
  const own = commit('shared.txt', 'one\nupper\n', 'upper');
  git(clone, 'push', '--quiet', 'origin', 'lower', 'upper');
  git(clone, 'checkout', '--quiet', 'lower');
  const moved = commit('shared.txt', 'other\n', 'lower rewrites the line');
  git(clone, 'push', '--quiet', 'origin', 'lower');
  const result = restack(clone, { branch: 'upper', head: own, onto: moved, sign: false }, () => assert.fail('no push on a conflict'));
  assert.deepEqual(result, ['shared.txt']);
  assert.equal(git(origin, 'rev-parse', 'upper'), own);
  assert.equal(readFileSync(join(clone, '.git', 'HEAD'), 'utf8').trim(), 'ref: refs/heads/lower');
  assert.equal(git(clone, 'worktree', 'list').split('\n').length, 1);
});

void test('a part whose conflict follow-up merged its base in is rebased no more, which would drop how the conflict was resolved', (t) => {
  const { git, clone, commit } = fixture(t);
  git(clone, 'checkout', '--quiet', '-b', 'lower');
  const built = commit('shared.txt', 'one\n', 'lower');
  git(clone, 'checkout', '--quiet', '-b', 'upper');
  commit('upper.txt', 'u\n', 'upper');
  git(clone, 'checkout', '--quiet', 'lower');
  const lower = commit('shared.txt', 'two\n', 'lower moves');
  git(clone, 'checkout', '--quiet', 'upper');
  git(clone, 'merge', '--quiet', '--no-edit', 'lower');
  const head = git(clone, 'rev-parse', 'HEAD');
  git(clone, 'checkout', '--quiet', 'lower');
  const moved = commit('shared.txt', 'three\n', 'lower moves again');
  git(clone, 'checkout', '--quiet', 'main');
  const tip = commit('shared.txt', 'three\n', 'lower (#1)');
  assert.equal(restackOnto(hookFreeGit(clone), head, { number: 1, state: 'OPEN', head: moved }, tip, [lower, built]), null);
  assert.equal(restackOnto(hookFreeGit(clone), head, { number: 1, state: 'MERGED', head: lower }, tip, [built]), null);
});

void test('a part whose lower part squash-merged is restacked onto the default branch, one whose lower part merged by a commit or is open and unmoved is left', (t) => {
  const { git, clone, origin, commit } = fixture(t);
  git(clone, 'checkout', '--quiet', '-b', 'lower');
  const lowerHead = commit('lower.txt', '1\n', 'lower 1');
  git(clone, 'checkout', '--quiet', '-b', 'upper');
  const own = commit('upper.txt', 'u\n', 'upper 1');
  git(clone, 'push', '--quiet', 'origin', 'lower', 'upper');
  // The merged part's last head stays on the remote though its branch goes, under the ref the host names (here GitLab's).
  git(origin, 'update-ref', 'refs/merge-requests/1/head', lowerHead);
  const args = (state: string) => ({ branch: 'upper', head: own, def: 'main', lower: { number: 1, state, head: lowerHead }, seen: [] as string[], sign: () => false });
  assert.equal(restackTo(clone, args('OPEN'), () => {}), null);
  // Merged by a merge commit: the lower commits are on main and in the part already.
  git(clone, 'checkout', '--quiet', 'main');
  git(clone, 'merge', '--quiet', '--no-ff', '-m', 'merge lower', 'lower');
  git(clone, 'push', '--quiet', 'origin', 'main');
  assert.equal(restackTo(clone, args('MERGED'), () => {}), null);
  // Merged by a squash: one new commit on main, none of the part's lower commits.
  git(clone, 'reset', '--quiet', '--hard', 'HEAD^');
  writeFileSync(join(clone, 'lower.txt'), '1\n');
  git(clone, 'add', 'lower.txt');
  git(clone, 'commit', '--quiet', '-m', 'lower (#1)');
  git(clone, 'push', '--quiet', '--force', 'origin', 'main');
  const pushed = restackTo(clone, args('MERGED'), () => {});
  assert.equal(git(origin, 'rev-parse', 'upper'), pushed);
  assert.equal(git(origin, 'log', '--format=%s', 'upper'), ['upper 1', 'lower (#1)', 'base'].join('\n'));
  // Restacked, the part holds the lower head no more: nothing more to do.
  assert.equal(restackTo(clone, { ...args('MERGED'), head: String(pushed) }, () => {}), null);
});

void test('a branch name or commit that is no plain one reaches no git command', (t) => {
  const { clone } = fixture(t);
  const sha = 'a'.repeat(40);
  assert.throws(() => restack(clone, { branch: 'main:other', head: sha, onto: sha, sign: false }, () => {}), /no plain name/);
  assert.throws(() => restack(clone, { branch: 'upper', head: '--upload-pack=x', onto: sha, sign: false }, () => {}), /no full id/);
  assert.throws(() => restackTo(clone, { branch: 'upper', head: sha, def: 'main', lower: { number: 1, state: 'OPEN', head: '-x' }, seen: [], sign: () => false }, () => {}), /no full id/);
});

void test('in a stack of three, the top part leaves the commits the middle part had before it was rebased onto the default branch', (t) => {
  const { git, clone, origin, commit } = fixture(t);
  git(clone, 'checkout', '--quiet', '-b', 'a');
  commit('a.txt', '1\n', 'a1');
  const aHead = commit('a.txt', '1\n2\n', 'a2');
  git(clone, 'checkout', '--quiet', '-b', 'b');
  const bOld = commit('b.txt', 'b\n', 'b');
  git(clone, 'checkout', '--quiet', '-b', 'c');
  const cOld = commit('c.txt', 'c\n', 'c');
  git(clone, 'push', '--quiet', 'origin', 'a', 'b', 'c');
  git(origin, 'update-ref', 'refs/pull/1/head', aHead);
  // The bottom part squash-merges, which gives main one commit with its net change.
  git(clone, 'checkout', '--quiet', 'main');
  writeFileSync(join(clone, 'a.txt'), '1\n2\n');
  git(clone, 'add', 'a.txt');
  git(clone, 'commit', '--quiet', '-m', 'a (#1)');
  git(clone, 'push', '--quiet', 'origin', 'main');
  const bNew = String(restackTo(clone, { branch: 'b', head: bOld, def: 'main', lower: { number: 1, state: 'MERGED', head: aHead }, seen: [], sign: () => false }, () => {}));
  git(origin, 'update-ref', 'refs/pull/2/head', bNew);
  const open = { number: 2, state: 'OPEN', head: bNew };
  // Without the head the middle part had, the top part replays the bottom part's commits and conflicts; with it, it keeps its own commit.
  assert.deepEqual(restackTo(clone, { branch: 'c', head: cOld, def: 'main', lower: open, seen: [], sign: () => false }, () => {}), ['a.txt']);
  const cNew = restackTo(clone, { branch: 'c', head: cOld, def: 'main', lower: open, seen: [bOld], sign: () => false }, () => {});
  assert.equal(git(origin, 'rev-parse', 'c'), cNew);
  assert.equal(git(origin, 'log', '--format=%s', 'c'), ['c', 'b', 'a (#1)', 'base'].join('\n'));
});
