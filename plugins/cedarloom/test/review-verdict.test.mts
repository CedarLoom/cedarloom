import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { initRepo } from '../../../packages/shared/test/git-repo.mts';

const findingsIn = (folder: string, list: unknown[]) => {
  const file = join(folder, 'findings.json');
  writeFileSync(file, JSON.stringify(list));
  return file;
};
const finding = (over: Record<string, unknown> = {}) => ({ id: 'opus-1', severity: 'Minor', file: 'README.md', line: 2, text: 'a defect', taken: true, ...over });

test('review verdict: counts come from the findings file, which is cut at 50 findings and 200 characters without control characters', () => {
  const root = mkdtempSync(join(tmpdir(), 'review-verdict-'));
  const worktree = mkdtempSync(join(root, 'wt-'));
  const git = initRepo(worktree);
  git('checkout', '-qb', 'feature');
  writeFileSync(join(worktree, 'README.md'), '# P\nchanged\n');
  git('commit', '-qam', 'change');
  const review = fileURLToPath(new URL('../skills/workflow/scripts/review.mts', import.meta.url));
  const verdict = (...args: string[]) => spawnSync(process.execPath, [review, 'verdict', 'main', '--risk', 'high', '--reviewer', 'opus', ...args], { cwd: worktree, encoding: 'utf8', env: { ...process.env, XDG_CONFIG_HOME: root, HOME: root } });
  const many = [...Array.from({ length: 51 }, (_, i) => finding({ id: `opus-${i}`, taken: false })), finding({ id: 'last', severity: 'Important', text: `a\u001b[2J\nb${'x'.repeat(300)}` })];
  const taken = verdict('--findings', findingsIn(root, many));
  assert.equal(taken.status, 0, taken.stderr);
  const line = JSON.parse(taken.stdout);
  assert.deepEqual([line.verdict, line.findings, line.raised, line.items.length, line.cut], ['fail', { blocking: 0, important: 1, minor: 0 }, { blocking: 0, important: 1, minor: 51 }, 50, 2]);
  // The taken finding stays whatever else is cut.
  assert.deepEqual([line.items[0].id, line.items[0].text], ['last', `a [2J b${'x'.repeat(192)}…`]);
  assert.match(taken.stderr, /2 findings past 50 left out/);
  assert.match(taken.stderr, /text of last cut to 200 characters/);
  assert.equal(verdict('--findings', findingsIn(root, [finding({ severity: 'Major' })])).status, 2);
  assert.equal(verdict('--findings', findingsIn(root, [finding(), finding()])).status, 2);
  assert.equal(verdict('--findings', findingsIn(root, [finding({ file: '../x' })])).status, 2);
  assert.equal(readFileSync(join(worktree, '.cedarloom', 'verdicts.jsonl'), 'utf8').trim().split('\n').length, 1);
});

test('review verdict: a finding keeps its key when its line moves, and in a recheck with its id when the line was rewritten', () => {
  const root = mkdtempSync(join(tmpdir(), 'review-key-'));
  const worktree = mkdtempSync(join(root, 'wt-'));
  const git = initRepo(worktree);
  git('checkout', '-qb', 'feature');
  const commit = (text: string) => { writeFileSync(join(worktree, 'a.txt'), text); git('add', '-A'); git('commit', '-qm', 'change'); };
  const review = fileURLToPath(new URL('../skills/workflow/scripts/review.mts', import.meta.url));
  const keys = (round: number, ...list: Record<string, unknown>[]) => {
    const result = spawnSync(process.execPath, [review, 'verdict', 'main', '--risk', 'high', '--reviewer', 'opus', '--round', String(round), '--findings', findingsIn(root, list.map((f) => finding({ file: 'a.txt', ...f })))], { cwd: worktree, encoding: 'utf8', env: { ...process.env, XDG_CONFIG_HOME: root, HOME: root } });
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout).items.map((f: { key: string }) => f.key);
  };
  commit('first\nconst broken = 1;\n');
  const [before] = keys(0, { line: 2 });
  commit('added\nadded\nfirst\nconst broken = 1;\nother\n');
  // Moved, under another id and other words: the same finding. Another line is another one.
  const [moved, other] = keys(1, { id: 'opus-7', line: 4, text: 'still there' }, { id: 'opus-8', line: 5 });
  assert.equal(moved, before);
  assert.notEqual(other, before);
  const [one, two] = keys(1, { id: 'opus-1', line: 4 }, { id: 'opus-9', line: 4 });
  assert.notEqual(one, two);
  commit('added\nadded\nfirst\nconst broken = 2;\nother\n');
  assert.deepEqual(keys(2, { id: 'opus-7', line: 4 }), [before]);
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
  const run = (...args: string[]) => spawnSync(process.execPath, [review, ...args, '--risk', 'high'], { cwd: root, encoding: 'utf8', env: { ...process.env, XDG_CONFIG_HOME: root, HOME: root } });
  return { root, run };
};

test('review verdict: in a review loop a finding with an id that is neither a new one of the round nor an earlier one is refused, and nothing recorded', () => {
  const root = mkdtempSync(join(tmpdir(), 'review-loop-'));
  const worktree = mkdtempSync(join(root, 'wt-'));
  initRepo(worktree);
  const review = fileURLToPath(new URL('../skills/workflow/scripts/review.mts', import.meta.url));
  const status = (...ids: string[]) => spawnSync(process.execPath, [review, 'verdict', 'main', '--risk', 'high', '--reviewer', 'review-loop', '--loop', 'r2', '--earlier', 'r1-1,r1s-2', '--findings', findingsIn(root, ids.map((id) => finding({ id })))], { cwd: worktree, encoding: 'utf8', env: { ...process.env, XDG_CONFIG_HOME: root, HOME: root } }).status;
  assert.deepEqual([status('r1-3'), status('r2s-1'), status('r2-x')], [2, 2, 2]);
  assert.equal(existsSync(join(worktree, '.cedarloom', 'verdicts.jsonl')), false);
  assert.equal(status('r1-1', 'r1s-2', 'r2-1'), 0);
});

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
  const folder = mkdtempSync(join(tmpdir(), 'review-found-'));
  const none = findingsIn(folder, []);
  const blocking = findingsIn(mkdtempSync(join(folder, 'b-')), [finding({ severity: 'Blocking' })]);
  const verdictOf = (...args: string[]) => {
    const result = run('verdict', 'main', '--reviewer', 'a', ...args);
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout).verdict;
  };
  assert.equal(verdictOf('--findings', none, '--surface', 'README.md'), 'needs-human');
  assert.equal(verdictOf('--findings', blocking, '--surface', 'README.md'), 'fail');
  assert.equal(run('verdict', 'main', '--reviewer', 'd', '--needs-human', 'two\nlines').status, 2);
});

test('review verdict: surface with a spec on the base passes', () => {
  const { run } = specRepo(true);
  const result = run('verdict', 'main', '--reviewer', 'a', '--findings', findingsIn(mkdtempSync(join(tmpdir(), 'review-found-')), []), '--surface', 'README.md');
  assert.equal(JSON.parse(result.stdout).verdict, 'pass');
});

test('review verdict: with reviewSpecs a verdict without a statement on new public surface is refused and nothing recorded, without the setting it needs none', () => {
  const { root, run } = specRepo(true);
  const none = findingsIn(mkdtempSync(join(tmpdir(), 'review-found-')), []);
  const verdict = (...args: string[]) => run('verdict', 'main', '--reviewer', 'a', ...args);
  const silent = verdict('--findings', none);
  assert.equal(silent.status, 2);
  assert.match(silent.stderr, /--surface <path>.*--no-surface/);
  assert.equal(verdict('--findings', none, '--surface', 'README.md', '--no-surface').status, 2);
  assert.equal(verdict('--findings', none, '--surface', '../x').status, 2);
  assert.equal(existsSync(join(root, '.cedarloom', 'verdicts.jsonl')), false);
  const declared = (...args: string[]) => { const { verdict: v, surface } = JSON.parse(verdict(...args).stdout); return [v, surface]; };
  assert.deepEqual(declared('--findings', none, '--no-surface'), ['pass', []]);
  assert.deepEqual(declared('--findings', none, '--surface', 'README.md'), ['pass', ['README.md']]);
  assert.deepEqual(declared('--void'), ['void', undefined]);
  writeFileSync(join(root, 'cedarloom.json'), '{}');
  assert.deepEqual(declared('--findings', none), ['pass', undefined]);
  assert.deepEqual(declared('--findings', none, '--surface', 'gone.md'), ['pass', undefined]);
});

test('parseVerdict: a line whose counts are not those of its findings is refused', async () => {
  const { parseVerdict } = await import('@cedarloom/config/verdict');
  const item = { key: '0'.repeat(16), id: 'a-1', severity: 'Blocking', file: 'a', line: 1, text: 'x', taken: true };
  const none = { blocking: 0, important: 0, minor: 0 };
  const one = { ...none, blocking: 1 };
  const line = { at: '2026-01-01T00:00:00.000Z', reviewer: 'a', round: 0, verdict: 'pass', headSha: 'a'.repeat(40), treeSha: 'a'.repeat(40), baseSha: 'a'.repeat(40), ruleHash: 'a'.repeat(64) };
  const why = (over: Record<string, unknown>) => typeof parseVerdict(JSON.stringify({ ...line, ...over })) === 'string';
  assert.equal(why({ verdict: 'fail', findings: one, raised: one, items: [item] }), false);
  assert.equal(why({ findings: none, raised: none, items: [item] }), true);
  assert.equal(why({ verdict: 'fail', findings: one, raised: one, items: [] }), true);
  assert.equal(why({ findings: none }), true);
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
