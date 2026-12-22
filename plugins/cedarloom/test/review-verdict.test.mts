import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { initRepo } from '../../../packages/shared/test/git-repo.mts';

test('review verdict raised: --raised records what the reviewers raised beside what was taken, never fewer in total', () => {
  const root = mkdtempSync(join(tmpdir(), 'review-verdict-'));
  const worktree = mkdtempSync(join(root, 'wt-'));
  const git = initRepo(worktree);
  git('checkout', '-qb', 'feature');
  writeFileSync(join(worktree, 'README.md'), '# P\nchanged\n');
  git('commit', '-qam', 'change');
  const review = fileURLToPath(new URL('../skills/workflow/scripts/review.mts', import.meta.url));
  const verdict = (...args: string[]) => spawnSync(process.execPath, [review, 'verdict', 'main', '--risk', 'elevated', '--reviewer', 'opus', ...args], { cwd: worktree, encoding: 'utf8', env: { ...process.env, XDG_CONFIG_HOME: root, HOME: root } });
  // A review.findings step raised a taken Minor finding to Important: the totals compare, not each severity.
  const taken = verdict('--findings', '0,2,0', '--raised', '1,0,3');
  assert.equal(taken.status, 0, taken.stderr);
  assert.deepEqual([JSON.parse(taken.stdout).findings, JSON.parse(taken.stdout).raised], [{ blocking: 0, important: 2, minor: 0 }, { blocking: 1, important: 0, minor: 3 }]);
  const fewer = verdict('--findings', '1,1,0', '--raised', '1,0,0');
  assert.equal(fewer.status, 2);
  assert.equal(verdict('--void', '--raised', '1,0,0').status, 2);
  assert.equal(verdict('--findings', '0,0,0', '--raised', 'bad').status, 2);
  const lines = readFileSync(join(worktree, '.cedarloom', 'verdicts.jsonl'), 'utf8').trim().split('\n');
  assert.equal(lines.length, 1);
});

const specRepo = (specsOnBase: boolean) => {
  const root = mkdtempSync(join(tmpdir(), 'review-specs-'));
  const git = initRepo(root);
  mkdirSync(join(root, 'specs'));
  writeFileSync(join(root, 'cedarloom.json'), '{"reviewSpecs":"specs"}');
  writeFileSync(join(root, 'specs', 'README.md.md'), 'covered behavior');
  writeFileSync(join(root, 'specs', 'other.md'), 'unrelated behavior');
  if (specsOnBase) { git('add', '-A'); git('commit', '-qm', 'specs'); }
  git('checkout', '-qb', 'feature');
  writeFileSync(join(root, 'README.md'), 'changed');
  git('add', '-A');
  git('commit', '-qm', 'change');
  const review = fileURLToPath(new URL('../skills/workflow/scripts/review.mts', import.meta.url));
  const run = (...args: string[]) => spawnSync(process.execPath, [review, ...args, '--risk', 'elevated'], { cwd: root, encoding: 'utf8', env: { ...process.env, XDG_CONFIG_HOME: root, HOME: root } });
  return { run };
};

test('review before loads only the specs a changed path links to, from the merge base', () => {
  const { run } = specRepo(true);
  const before = run('before', 'main', 'README.md');
  assert.equal(before.status, 0, before.stderr);
  const brief = readFileSync(before.stdout.trim().slice(7), 'utf8');
  assert.match(brief, /covered behavior/);
  assert.doesNotMatch(brief, /unrelated behavior/);
});

test('review verdict: surface without a spec on the base is needs-human, a taken Blocking finding stays fail, a bad reason is refused', () => {
  const { run } = specRepo(false);
  const verdictOf = (...args: string[]) => {
    const result = run('verdict', 'main', '--reviewer', 'a', ...args);
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout).verdict;
  };
  assert.equal(verdictOf('--findings', '0,0,0', '--surface', 'README.md'), 'needs-human');
  assert.equal(verdictOf('--findings', '1,0,0', '--surface', 'README.md'), 'fail');
  assert.equal(run('verdict', 'main', '--reviewer', 'd', '--needs-human', 'two\nlines').status, 2);
});

test('review verdict: surface with a spec on the base passes', () => {
  const { run } = specRepo(true);
  const result = run('verdict', 'main', '--reviewer', 'a', '--findings', '0,0,0', '--surface', 'README.md');
  assert.equal(JSON.parse(result.stdout).verdict, 'pass');
});

test('standing: a needs-human verdict holds the pull request whatever the passes, until a later verdict of its reviewer replaces it', async () => {
  const { holdsHuman, standing } = await import('@cedarloom/config/verdict');
  const at = (n: number) => `2026-01-01T00:00:0${n}Z`;
  const tree = { treeSha: 'a'.repeat(40), baseSha: 'b'.repeat(40) };
  const v = (reviewer: string, verdict: string, n: number) => ({ reviewer, verdict, ...tree, recordedAt: at(n), reason: verdict === 'needs-human' ? 'x' : undefined }) as Parameters<typeof standing>[0][number];
  const held = [v('a', 'pass', 1), v('b', 'needs-human', 2)];
  for (const need of [0, 1]) assert.equal(standing(held, tree, need, () => ({ result: 'carry' })).valid, false);
  assert.equal(holdsHuman(held), true);
  assert.equal(holdsHuman([...held, v('b', 'pass', 3)]), false);
});

test('ownerCleared: a needs-human verdict recorded before the label went on and removed since counts as a pass, any other stays', async () => {
  const { ownerCleared, holdsHuman } = await import('@cedarloom/config/verdict');
  const v = (verdict: string, recordedAt: string) => ({ reviewer: 'a', verdict, recordedAt, ...(verdict === 'needs-human' ? { reason: 'x' } : {}) });
  const held = [v('needs-human', '2026-01-01T00:00:01Z')];
  const cleared = ownerCleared(held, '2026-01-01T00:00:02Z', '2026-01-01T00:00:05Z');
  assert.deepEqual([cleared[0]!.verdict, 'reason' in cleared[0]!], ['pass', false]);
  assert.equal(holdsHuman(ownerCleared(held, '2026-01-01T00:00:02Z', null)), true);
  assert.equal(holdsHuman(ownerCleared(held, '2026-01-01T00:00:00Z', '2026-01-01T00:00:05Z')), true);
  assert.equal(holdsHuman(ownerCleared(held, '2026-01-01T00:00:00Z', '2026-01-01T00:00:01Z')), true);
  assert.equal(holdsHuman(ownerCleared(held, 'garbage', '2026-01-01T00:00:05Z')), true);
});

test('ownerAnswerOf: only an owner login removing the label counts, not the watcher, another login or an event without an actor', async () => {
  const { ownerAnswerOf, ownerCleared, holdsHuman } = await import('@cedarloom/config/verdict');
  const off = (by: string | null, at: string) => ({ event: 'unlabeled', label: 'cl:needs-human', at, by });
  const on = { event: 'labeled', label: 'cl:needs-human', at: '2026-01-01T00:00:02Z', by: 'watcher' };
  const held = [{ reviewer: 'a', verdict: 'needs-human', reason: 'x', recordedAt: '2026-01-01T00:00:01Z' }];
  const cleared = (events: Parameters<typeof ownerAnswerOf>[0], owners = ['acme'], self = 'bot-login') => {
    const { labelled, unlabelled } = ownerAnswerOf(events, owners, 'cl:needs-human', self);
    return !holdsHuman(ownerCleared(held, labelled, unlabelled));
  };
  assert.equal(cleared([on, off('Acme', '2026-01-01T00:00:05Z')]), true);
  assert.equal(cleared([on, off('maintainer', '2026-01-01T00:00:05Z')], ['acme', 'maintainer']), true);
  assert.equal(cleared([on, off('bot-login', '2026-01-01T00:00:05Z')]), false);
  assert.equal(cleared([on, off('someone', '2026-01-01T00:00:05Z')]), false);
  assert.equal(cleared([on, off(null, '2026-01-01T00:00:05Z')]), false);
  assert.equal(cleared([on, off('acme', '2026-01-01T00:00:05Z')], ['acme'], 'acme'), false);
  assert.equal(cleared([on, off('acme', '2026-01-01T00:00:05Z')], ['acme'], ''), false);
  assert.equal(cleared([on, off('acme', '2026-01-01T00:00:05Z'), off('bot-login', '2026-01-01T00:00:09Z')]), true);
  // A verdict recorded after the label went on is not the one the owner saw: the removal leaves it held.
  assert.equal(cleared([{ ...on, at: '2026-01-01T00:00:00Z' }, off('acme', '2026-01-01T00:00:05Z')]), false);
  // The owner's answer stays whatever re-adds the label after it.
  assert.equal(cleared([on, off('acme', '2026-01-01T00:00:05Z'), { ...on, at: '2026-01-01T00:00:06Z' }]), true);
});
