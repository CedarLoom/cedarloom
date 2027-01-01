import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, chmodSync, existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, delimiter, dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { test, type TestContext } from 'node:test';
import { setTimeout } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import type { Status } from '@cedarloom/contracts/session';
import { SKILLS } from '../../shared/test/bundled.mts';
import { jobContainers, removeContainers, removeFolderImages } from '@cedarloom/providers/session/containers';
import { hookFreeGit } from '@cedarloom/shared/git';
import { cleanAgentWorktrees, cleanBranches, cleanUnlisted, cleanupDue, heldPaths, jobsAt, mergedLookup, projectGone, pruneDependencies, pruneUnlisted, retain, retire, salvageDue, staleContainers, sweepCompileCache, sweepConversations, sweepSessions, unlisted, walk } from '../src/cleanup.mts';
import { edited } from '../src/common.mts';
import { readLog, rotate } from '@cedarloom/shared/log';
import { takeActions } from '@cedarloom/guard/action-log';
import { runGuard } from '@cedarloom/guard/guard-core';
import { decide, salvage } from '@cedarloom/providers/session/salvage';
import { installSessionProvider } from '../../shared/test/ext-provider.mts';
import { clonedRepo, gitAt, initRepo, plainJob } from '../../shared/test/git-repo.mts';
import { stopAfter } from '../../shared/test/leftovers.mts';

const WATCHER = fileURLToPath(new URL('../src/cedarloom.mts', import.meta.url));

const sorted = (paths: string[]) => paths.toSorted();
type Git = ReturnType<typeof gitAt>;

test('watcher cleanup: deletes a branch only when its tip is in a merged head and no worktree holds it', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'watcher-cleanup-')));
  const dir = join(root, 'clone');
  mkdirSync(dir);
  const git = initRepo(dir);
  const commit = (name: string) => {
    writeFileSync(join(dir, name), `${name}\n`);
    git('add', name);
    git('commit', '-qm', name);
    return git('rev-parse', 'HEAD').toString().trim();
  };
  const branch = (name: string, from = 'main') => git('switch', '-qc', name, from);
  // Squash-merged, its remote branch gone: the merged pull request's head is its tip.
  branch('squashed');
  const squashed = commit('s.txt');
  // Behind its merged head: the head has one commit more.
  branch('behind');
  commit('b1.txt');
  branch('behind-head', 'behind');
  const behindHead = commit('b2.txt');
  // One commit past its merged head.
  branch('extra');
  const extraHead = commit('e1.txt');
  commit('e2.txt');
  // A long-lived branch merged once, then moved on; origin holds all of it.
  branch('develop');
  const developHead = commit('d1.txt');
  git('update-ref', 'refs/remotes/origin/develop', commit('d2.txt'));
  // Its merged head is not in this clone.
  branch('unknown');
  commit('u.txt');
  // In its merged head, but checked out in a worktree.
  branch('held');
  const held = commit('h.txt');
  // No merged pull request.
  branch('open');
  commit('o.txt');
  git('switch', '-q', 'main');
  git('worktree', 'add', '-q', join(root, 'wt'), 'held');

  const merged = (number: number, headRefOid: string) => [{ number, headRefOid }];
  const prs: Record<string, ReturnType<typeof merged>> = { squashed: merged(1, squashed), behind: merged(2, behindHead), extra: merged(3, extraHead), develop: merged(4, developHead), unknown: merged(5, 'f'.repeat(40)), held: merged(6, held), main: merged(7, squashed) };
  const result = cleanBranches(hookFreeGit(dir), 'main', (name) => prs[name] ?? []);
  assert.deepEqual(result.deleted.sort(), ['behind', 'squashed']);
  assert.deepEqual(result.kept.map((k) => k.branch).sort(), ['develop', 'extra', 'held', 'unknown']);
  assert.deepEqual(git('for-each-ref', '--format=%(refname:lstrip=2)', 'refs/heads').toString().trim().split('\n').sort(), ['behind-head', 'develop', 'extra', 'held', 'main', 'open', 'unknown']);
});

test('watcher cleanup: reads the merged pull requests once, keeps a branch the read does not cover and deletes nothing when it fails', () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'watcher-merged-')));
  const git = initRepo(dir);
  let reads = 0;
  // The only other branch is in a worktree, so it cannot go.
  git('worktree', 'add', '-q', '-b', 'held', join(dir, '..', `${basename(dir)}-held`));
  cleanBranches(hookFreeGit(dir), 'main', mergedLookup(() => { reads++; return []; }));
  assert.equal(reads, 0);
  for (const name of ['one', 'two', 'older']) git('branch', name);
  const head = git('rev-parse', 'HEAD').toString().trim();
  const branches = () => git('for-each-ref', '--format=%(refname:lstrip=2)', 'refs/heads').toString().trim().split('\n').sort();
  const failed = cleanBranches(hookFreeGit(dir), 'main', mergedLookup(() => { reads++; throw new Error('rate limited'); }));
  assert.equal(reads, 1);
  assert.deepEqual(failed.deleted, []);
  assert.deepEqual(failed.kept.map((k) => k.branch).sort(), ['held', 'older', 'one', 'two']);
  assert.deepEqual(branches(), ['held', 'main', 'older', 'one', 'two']);
  reads = 0;
  const result = cleanBranches(hookFreeGit(dir), 'main', mergedLookup(() => { reads++; return [{ number: 1, headRefName: 'one', headRefOid: head }, { number: 2, headRefName: 'two', headRefOid: head }]; }));
  assert.equal(reads, 1);
  assert.deepEqual(result.deleted.sort(), ['one', 'two']);
  assert.deepEqual(branches(), ['held', 'main', 'older']);
});

test('watcher cleanup: the compile cache goes after a plugin version change, stays without one, and no link is followed', () => {
  const root = mkdtempSync(join(tmpdir(), 'watcher-compile-cache-'));
  const folder = join(root, 'compile-cache'), outside = join(root, 'outside');
  for (const path of [join(folder, 'v26'), outside]) mkdirSync(path, { recursive: true });
  writeFileSync(join(outside, 'file'), 'x');
  writeFileSync(join(folder, 'v26', 'code'), 'x');
  symlinkSync(outside, join(folder, 'link'));
  sweepCompileCache(folder, '1.0.0');
  assert.deepEqual(readdirSync(folder), ['plugin-version']);
  assert.equal(existsSync(join(outside, 'file')), true);
  mkdirSync(join(folder, 'v26'));
  sweepCompileCache(folder, '1.0.0');
  assert.equal(existsSync(join(folder, 'v26')), true);
  sweepCompileCache(folder, '1.1.0');
  assert.equal(existsSync(join(folder, 'v26')), false);
  assert.equal(sweepCompileCache(folder, '1.1.0'), false);
  // The folder itself a link: nothing below its target goes.
  symlinkSync(outside, join(root, 'linked'));
  sweepCompileCache(join(root, 'linked'), '1.0.0');
  assert.equal(existsSync(join(outside, 'file')), true);
});

test('watcher cleanup: removes a clean or ignored-only dependency agent worktree whose HEAD a merged head holds, an ignored env file keeps one, then its branch goes', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'watcher-agents-')));
  const dir = join(root, 'clone');
  mkdirSync(dir);
  const git = initRepo(dir);
  const agents = join(dir, '.claude', 'worktrees');
  const add = (name: string, path = join(agents, name)) => {
    git('worktree', 'add', '-q', '-b', name, path);
    writeFileSync(join(path, `${name}.txt`), `${name}\n`);
    git('-C', path, 'add', `${name}.txt`);
    git('-C', path, 'commit', '-qm', name);
    return { path, head: git('-C', path, 'rev-parse', 'HEAD').toString().trim() };
  };
  const merged = add('agent-merged');
  const untracked = add('agent-untracked');
  writeFileSync(join(untracked.path, 'new.txt'), 'new\n');
  const unmerged = add('agent-unmerged');
  const busy = add('agent-busy');
  // A local file that a self-ignoring .gitignore hides from the untracked files.
  const ignored = add('agent-ignored');
  writeFileSync(join(ignored.path, '.gitignore'), '.gitignore\nlocal.env\n');
  writeFileSync(join(ignored.path, 'local.env'), 'KEY=1\n');
  // Ignored dependency folders only, one of them holding a git repository.
  const dependencies = add('agent-dependencies'), repository = add('agent-repository');
  for (const worktree of [dependencies, repository]) {
    const { path } = worktree;
    writeFileSync(join(path, '.gitignore'), 'node_modules/\n');
    git('-C', path, 'add', '.gitignore');
    git('-C', path, 'commit', '-qm', 'ignore');
    worktree.head = git('-C', path, 'rev-parse', 'HEAD').toString().trim();
    mkdirSync(join(path, 'packages', 'a', 'node_modules', 'b'), { recursive: true });
    writeFileSync(join(path, 'packages', 'a', 'node_modules', 'b', 'index.js'), '\n');
  }
  mkdirSync(join(repository.path, 'packages', 'a', 'node_modules', 'b', '.git'));
  const outside = add('orca-merged', join(root, 'orca'));
  // Outside, but its gitdir file names it through .claude/worktrees/ and `..`.
  const escape = add('escape-merged', join(root, 'escape'));
  writeFileSync(join(dir, '.git', 'worktrees', 'escape', 'gitdir'), `${agents}/../../../escape/.git\n`);
  // Detached: one at a commit an origin branch holds, one with a commit no origin branch holds.
  git('update-ref', 'refs/remotes/origin/main', 'main');
  const pushed = join(agents, 'agent-pushed'), local = join(agents, 'agent-local');
  git('worktree', 'add', '-q', '--detach', pushed, 'main');
  git('worktree', 'add', '-q', '--detach', local, 'main');
  git('-C', local, 'commit', '-q', '--allow-empty', '-m', 'local');
  // Edits that assume-unchanged and skip-worktree hide from git status.
  const assumed = add('agent-assumed'), skipped = add('agent-skipped');
  git('-C', assumed.path, 'update-index', '--assume-unchanged', 'agent-assumed.txt');
  git('-C', skipped.path, 'update-index', '--skip-worktree', 'agent-skipped.txt');
  for (const { path } of [assumed, skipped]) writeFileSync(join(path, `${path.split('/').pop()}.txt`), 'edited\n');
  // A rebase paused at its first step, the edit in its autostash: clean and detached at a commit origin holds.
  const rebasing = join(agents, 'agent-rebasing');
  git('worktree', 'add', '-q', '--detach', rebasing, 'main');
  writeFileSync(join(rebasing, 'README.md'), 'edited\n');
  git('-c', 'sequence.editor=echo break >', '-C', rebasing, 'rebase', '-q', '-i', '--autostash', 'main');
  // Detached at a commit origin holds, it gets a commit no origin branch holds while the processes are read.
  const racing = join(agents, 'agent-racing');
  git('worktree', 'add', '-q', '--detach', racing, 'main');
  let racingReads = 0, raced = false;
  const gitAt = (folder: string) => (...args: string[]) => { if (folder === racing && args[0] === 'status') racingReads++; return hookFreeGit(folder)(...args); };
  const cwds = () => {
    if (racingReads === 1 && !raced) { raced = true; git('-C', racing, 'commit', '-q', '--allow-empty', '-m', 'late'); }
    return [join(busy.path, 'src')];
  };
  const prs: Record<string, ReturnType<typeof add>> = { 'agent-merged': merged, 'agent-untracked': untracked, 'agent-busy': busy, 'agent-ignored': ignored, 'agent-dependencies': dependencies, 'agent-repository': repository, 'agent-assumed': assumed, 'agent-skipped': skipped, 'orca-merged': outside, 'escape-merged': escape };
  const mergedOf = (name: string) => { const at = prs[name]; return at ? [{ number: 1, headRefOid: at.head }] : []; };

  const result = cleanAgentWorktrees(gitAt, dir, mergedOf, cwds);
  assert.equal(raced, true);
  assert.deepEqual(sorted(result.removed), sorted([merged.path, dependencies.path, pushed]));
  const keptPaths = [busy.path, ignored.path, repository.path, local, untracked.path, unmerged.path, assumed.path, skipped.path, rebasing, racing];
  assert.deepEqual(sorted(result.kept.map((k) => k.worktree)), sorted(keptPaths));
  for (const path of [merged.path, dependencies.path, pushed]) assert.equal(existsSync(path), false, path);
  for (const path of [...keptPaths, outside.path, escape.path]) assert.equal(existsSync(path), true, path);
  assert.deepEqual(cleanBranches(hookFreeGit(dir), 'main', mergedOf).deleted.sort(), ['agent-dependencies', 'agent-merged']);
});

test('watcher cleanup: only an ended, handled worker goes, once its pull request closed or daysKept days after its start', () => {
  const now = Date.parse('2026-12-10T00:00:00Z');
  const job = (over: Partial<Parameters<typeof retire>[0]> = {}) => ({ started: '2026-12-01T00:00:00Z', handled: true, ...over });
  type Case = [Partial<Parameters<typeof retire>[0]>, string, string | null, number];
  const gone: Case[] = [
    [{}, 'done', 'MERGED', 30],
    [{}, 'failed', 'CLOSED', 30],
    [{}, 'done', 'OPEN', 9],
    [{}, 'stopped', null, 9],
  ];
  for (const [over, status, state, days] of gone) assert.notEqual(retire(job(over), status, state, now, days), null, JSON.stringify({ over, status, state, days }));
  const stays: Case[] = [
    [{}, 'done', 'OPEN', 10],
    [{}, 'running', 'MERGED', 0],
    [{}, 'needs-you', 'MERGED', 0],
    [{ handled: false }, 'done', 'MERGED', 0],
    [{ count: `CedarLoom follow-up 1 of 6 at ${'a'.repeat(40)}: x` }, 'done', 'MERGED', 0],
  ];
  for (const [over, status, state, days] of stays) assert.equal(retire(job(over), status, state, now, days), null, JSON.stringify({ over, status, state, days }));
});

const DAY = 86_400_000;
const fill = (dir: string, file = 'f') => { mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, file), 'x'.repeat(10_000)); };

test('watcher cleanup: ended job frees disk: a finished worker loses its ignored dependency folders at once, changed a moment ago too; a running one keeps them, and a dry run removes none', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'watcher-deps-')));
  const repo = join(root, 'clone');
  mkdirSync(repo);
  const git = initRepo(repo);
  writeFileSync(join(repo, '.gitignore'), 'node_modules/\n.venv/\ndist\nbuild/\n.turbo\n*.pyc\n');
  fill(join(repo, 'build'), 'tracked.txt');
  git('add', '-f', '.gitignore', 'build/tracked.txt');
  git('commit', '-qm', 'ignore');
  const wt = join(root, 'wt');
  git('worktree', 'add', '-q', '--detach', wt);
  fill(join(wt, 'node_modules', 'a'));
  fill(join(wt, 'packages', 'p', 'dist'));
  fill(join(wt, '.venv', 'lib'));
  fill(join(wt, 'build'), 'gen.o');
  fill(join(wt, 'dist-repo', 'dist', '.git'));
  writeFileSync(join(wt, 'dist-repo', '.gitignore'), '');
  const outside = join(root, 'outside');
  fill(outside);
  symlinkSync(outside, join(wt, '.turbo'));
  writeFileSync(join(wt, 'packages', 'dist'), 'a file');
  // Not ignored, though all it holds is.
  fill(join(wt, 'tools', '.venv'), 'x.pyc');
  writeFileSync(join(wt, 'tools', '.gitignore'), '!.venv/\n');
  const job = { handled: true };
  const present = () => ['node_modules', 'packages/p/dist', '.venv', 'build/tracked.txt', 'build/gen.o', 'dist-repo/dist/.git', '.turbo', 'outside/f', 'packages/dist', 'tools/.venv']
    .filter((p) => existsSync(p.startsWith('outside') ? join(root, p) : join(wt, p)));
  const all = present();
  const gone = [join(wt, '.venv'), join(wt, 'node_modules'), join(wt, 'packages', 'p', 'dist')];

  assert.deepEqual(pruneDependencies(job, 'running', wt, 'none', repo, hookFreeGit(wt), []).removed, []);
  assert.deepEqual(pruneDependencies(job, 'done', wt, 'none', repo, hookFreeGit(wt), [join(wt, 'node_modules', 'a', 'f')]).removed, []);
  assert.deepEqual(pruneDependencies(job, 'done', wt, 'none', repo, hookFreeGit(wt), [], false).removed.map((r) => r.path).sort(), gone);
  // The user's own clone, which a status of a sandboxed job may name too: as its repository, a subfolder of it, or with none.
  for (const [sandbox, from] of [['none', repo], ['srt', repo], ['srt', join(repo, 'build')], ['srt', undefined]]) assert.throws(() => pruneDependencies(job, 'done', repo, sandbox, from, hookFreeGit(repo), []), /linked worktree/, `${sandbox} ${from}`);
  // A sandboxed job's own clone, a repository of its own as prepareJob makes it, is pruned as a linked worktree is.
  const own = join(root, 'own');
  git('clone', '-q', '--no-local', repo, own);
  fill(join(own, 'node_modules', 'a'));
  assert.deepEqual(pruneDependencies(job, 'done', own, 'srt', join(repo, 'build'), hookFreeGit(own), [], false).removed.map((r) => r.path), [join(own, 'node_modules')]);
  assert.deepEqual(present(), all);

  const out = pruneDependencies(job, 'done', wt, 'none', repo, hookFreeGit(wt), []);
  assert.deepEqual(out.removed.map((r) => r.path).sort(), gone);
  assert.ok(out.removed.every((r) => r.bytes >= 10_000));
  assert.deepEqual(present(), ['build/tracked.txt', 'build/gen.o', 'dist-repo/dist/.git', '.turbo', 'outside/f', 'packages/dist', 'tools/.venv']);
});

test('watcher cleanup: ended job frees disk: the work of a closed pull request\'s worker is salvaged daysKept days after the close, never before, never without a closed pull request', () => {
  const now = Date.parse('2026-12-14T12:00:00.000Z');
  // Started 30 days ago: only the close counts.
  const job = { pr: 7, started: '2026-11-14T12:00:00.000Z' };
  assert.equal(salvageDue(job, 'MERGED', '2026-12-12T12:00:00.000Z', now, 7), false);
  assert.equal(salvageDue(job, 'MERGED', '2026-12-06T12:00:00.000Z', now, 7), true);
  assert.equal(salvageDue(job, 'CLOSED', '2026-12-06T12:00:00.000Z', now, 7), true);
  assert.equal(salvageDue(job, 'OPEN', null, now, 7), false);
  const noPr: Parameters<typeof salvageDue>[0] & { started: string } = { started: job.started };
  assert.equal(salvageDue(noPr, null, null, now, 7), false);
  assert.equal(salvageDue(job, 'MERGED', '2026-12-14T11:00:00.000Z', now, 0), true);
});

test('watcher cleanup: ended job frees disk: the plain provider salvages a worktree\'s merge commit, edit, binary and Latin-1 files into a folder that restores them byte for byte, then removes it', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'salvage-')));
  const state = join(root, 'state');
  const clone = clonedRepo(root);
  const { id, worktree } = plainJob(state, clone);
  const git = gitAt(worktree);
  git('switch', '-qc', 'work');
  writeFileSync(join(worktree, 'a.txt'), 'a\n');
  git('add', 'a.txt');
  git('commit', '-qm', 'a');
  git('switch', '-qc', 'side', 'origin/HEAD');
  writeFileSync(join(worktree, 'b.txt'), 'b\n');
  git('add', 'b.txt');
  git('commit', '-qm', 'b');
  git('switch', '-q', 'work');
  git('merge', '-q', '--no-ff', 'side', '-m', 'merge side');
  writeFileSync(join(worktree, 'README.md'), '# P, edited\n');
  writeFileSync(join(worktree, 'bin.dat'), Buffer.from([0, 255, 1, 2, 0, 10]));
  writeFileSync(join(worktree, 'latin.txt'), Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a]));
  const files = ['README.md', 'a.txt', 'b.txt', 'bin.dat', 'latin.txt'];
  const before = files.map((f) => readFileSync(join(worktree, f)));

  const folder = join(state, 'cedarloom', 'salvage', id);
  const run = (...args: string[]) => spawnSync(process.execPath, [join(import.meta.dirname, '../../providers/src/session/plain.mts'), 'cleanup', id, ...args], { env: { ...process.env, XDG_STATE_HOME: state }, encoding: 'utf8' });
  // The dry run writes no object to the repository: its salvage checks only read.
  const objects = () => gitAt(clone)('count-objects').toString();
  const stored = objects();
  const dry = run('--dry-run');
  assert.equal(dry.status, 1, dry.stderr);
  const answer = JSON.parse(dry.stdout);
  assert.deepEqual({ ...answer, reason: undefined }, { job: id, removed: false, dryRun: true, reason: undefined, salvage: true });
  assert.match(answer.reason, /\b3\b/);
  assert.equal(objects(), stored);
  const refused = run();
  assert.equal(refused.status, 1, refused.stderr);
  assert.match(JSON.parse(refused.stdout).reason, /\b3\b/);
  assert.equal(existsSync(folder), false);
  const out = run('--salvage', folder);
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout).salvaged, folder);
  assert.equal(existsSync(worktree), false);
  assert.deepEqual(readdirSync(folder).sort(), ['README.txt', 'changes.diff', 'commits.bundle', 'state.txt']);

  // The README's restore steps, in a new worktree of the clone at origin's default branch.
  const back = join(root, 'back');
  gitAt(clone)('worktree', 'add', '-q', '--detach', back, 'origin/HEAD');
  gitAt(back)('fetch', '-q', join(folder, 'commits.bundle'), 'HEAD');
  gitAt(back)('checkout', '-q', '--detach', 'FETCH_HEAD');
  gitAt(back)('apply', '--binary', '--whitespace=nowarn', join(folder, 'changes.diff'));
  assert.deepEqual(files.map((f) => readFileSync(join(back, f))), before);
  assert.equal(gitAt(back)('rev-list', '--merges', '--count', 'HEAD').toString().trim(), '1');
});

test('watcher cleanup: ended job frees disk: no salvage of an unfinished rebase, a nested repository or a hidden edit, and a salvage that exists stays', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'salvage-refused-')));
  const state = join(root, 'state');
  const clone = clonedRepo(root);
  const folder = join(root, 'salvage', 'x');
  const job = (change: (worktree: string, git: Git) => void) => {
    const { worktree, gitDir } = plainJob(state, clone);
    change(worktree, gitAt(worktree));
    return { worktree, gitDir };
  };
  const rebase = job((wt, git) => mkdirSync(resolve(wt, git('rev-parse', '--git-path', 'rebase-merge').toString().trim())));
  const from = { repo: clone, branch: 'feat/x' };
  const kept = decide('r', { ...from, ...rebase }, { salvage: folder });
  assert.ok('out' in kept);
  assert.deepEqual({ ...kept.out, reason: undefined }, { job: 'r', removed: false, reason: undefined });
  assert.match(kept.out.reason!, /rebase-merge/);
  const nested = job((wt) => { mkdirSync(join(wt, 'inner')); initRepo(join(wt, 'inner')); });
  assert.throws(() => salvage(nested, folder, 'n', from));
  const hidden = job((wt, git) => { git('update-index', '--assume-unchanged', 'README.md'); writeFileSync(join(wt, 'README.md'), 'hidden\n'); writeFileSync(join(wt, 'new.txt'), 'n\n'); });
  assert.throws(() => salvage(hidden, folder, 'h', from));
  assert.equal(existsSync(join(root, 'salvage')), false);
  // A salvage whose removal did not follow is taken again as it is; another state of the worktree goes to a folder of its own.
  const plain = job((wt) => writeFileSync(join(wt, 'new.txt'), 'n\n'));
  assert.equal(salvage(plain, folder, 'p', from).folder, folder);
  assert.equal(salvage(plain, folder, 'p', from).folder, folder);
  writeFileSync(join(plain.worktree, 'new.txt'), 'm\n');
  assert.equal(salvage(plain, folder, 'p', from).folder, `${folder}-2`);
  assert.equal(salvage(plain, folder, 'p', from).folder, `${folder}-2`);
  assert.equal(readFileSync(join(folder, 'changes.diff'), 'utf8').includes('+n'), true);
  for (const wt of [rebase, nested, hidden, plain]) assert.equal(existsSync(wt.worktree), true);
  assert.deepEqual(readdirSync(join(root, 'salvage')).sort(), ['x', 'x-2']);
});

test('watcher cleanup: a session scratch folder goes 3 days after its last change, unless a process holds it, its session is open, its transcript changed or it has none', () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'watcher-sessions-')));
  const root = join(base, 'claude-1');
  const config = join(base, 'config');
  const id = (n: number) => `0000000${n}-0000-4000-8000-000000000000`;
  const session = (n: number) => join(root, '-proj', id(n));
  for (const n of [1, 2, 3, 4, 5, 7]) fill(session(n));
  fill(join(root, '-proj', 'not-a-session'));
  fill(join(base, 'elsewhere', id(6)));
  symlinkSync(join(base, 'elsewhere', id(6)), join(root, '-proj', id(6)));
  const later = Date.now() + 4 * DAY;
  // 1: its transcript is as old as the folder; 2: a process holds a file; 3: its transcript changed an hour ago; 4: its session is open
  // (this process); 7: no transcript. A file among the project folders changes nothing.
  fill(join(config, 'projects', '-proj'), `${id(1)}.jsonl`);
  writeFileSync(join(config, 'projects', '.DS_Store'), '');
  fill(join(config, 'projects', '-other'), `${id(3)}.jsonl`);
  utimesSync(join(config, 'projects', '-other', `${id(3)}.jsonl`), new Date(later - 3_600_000), new Date(later - 3_600_000));
  mkdirSync(join(config, 'sessions'));
  writeFileSync(join(config, 'sessions', `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: id(4) }));
  // 5: a change an hour ago.
  utimesSync(join(session(5), 'f'), new Date(later - 3_600_000), new Date(later - 3_600_000));
  // As lsof prints a path in a locale that cannot print it.
  const held = heldPaths(`p1\nn${root}/-proj/${id(2)}/f\\xc3\\xbc\n`).filter((path) => path.endsWith('\u00fc'));
  fill(session(2), 'f\u00fc');

  assert.deepEqual(sweepSessions(root, [config], 'signed-in', held, Date.now(), () => []).removed, []);
  const out = sweepSessions(root, [config], 'signed-in', held, later, () => []);
  assert.deepEqual(out.removed.map((r) => r.path), [session(1)]);
  assert.ok(out.removed[0]!.bytes >= 10_000);
  assert.deepEqual([2, 3, 4, 5, 6, 7].filter((n) => existsSync(session(n))), [2, 3, 4, 5, 6, 7]);
  assert.ok(existsSync(join(root, '-proj', 'not-a-session', 'f')) && existsSync(join(base, 'elsewhere', id(6), 'f')));
});

test('watcher cleanup: a session open in a profile an accounts provider named keeps its scratch folder, and no scratch folder goes while the profiles cannot be read', (t) => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'watcher-profiles-')));
  const root = join(base, 'claude-1'), config = join(base, 'config'), profiles = join(base, 'pool', 'sessions'), state = join(base, 'state', 'cedarloom');
  const before = process.env['XDG_STATE_HOME'];
  process.env['XDG_STATE_HOME'] = join(base, 'state');
  t.after(() => { if (before === undefined) delete process.env['XDG_STATE_HOME']; else process.env['XDG_STATE_HOME'] = before; });
  // Its project folder is gone, so its dependency folder would go after 12 hours. Its projects folder is the shared one, by a link.
  const open = '00000001-0000-4000-8000-000000000000', ended = '00000002-0000-4000-8000-000000000000', past = '00000003-0000-4000-8000-000000000000';
  const project = projectName(join(base, 'gone'));
  const modules = (session: string) => join(root, project, session, 'node_modules');
  for (const session of [open, ended, past]) fill(join(modules(session), 'dep'));
  mkdirSync(join(config, 'projects'), { recursive: true });
  mkdirSync(join(profiles, '5-account', 'sessions'), { recursive: true });
  symlinkSync(join(config, 'projects'), join(profiles, '5-account', 'projects'));
  const record = join(profiles, '5-account', 'sessions', `${process.pid}.json`), openRecord = JSON.stringify({ pid: process.pid, sessionId: open });
  writeFileSync(join(profiles, 'sequence.json'), '{}');
  // A link that leads to itself and the damaged record of a process that is gone hold no open session.
  symlinkSync('loop', join(profiles, 'loop'));
  writeFileSync(join(profiles, '5-account', 'sessions', '999999999.json'), '');
  const older = join(base, 'older', 'sessions');
  mkdirSync(join(older, '1-account', 'sessions'), { recursive: true });
  writeFileSync(join(older, '1-account', 'sessions', `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: past }));
  mkdirSync(state, { recursive: true });
  const named = (text: string) => writeFileSync(join(state, 'account-profiles.json'), text);
  const sweep = (provider = 'pool/acc') => sweepSessions(root, [config], provider, [], Date.now() + 13 * 3_600_000, () => []);

  // No list, one of another provider alone, and an unreadable or damaged one.
  assert.throws(() => sweep(), /pool\/acc has not named its session profiles yet/);
  named('{"claude":{"provider":"other/acc","folders":[]}}');
  assert.throws(() => sweep(), /pool\/acc has not named its session profiles yet/);
  for (const damaged of ['{', 'null', '[]', '{"claude":{}}', '{"claude":{"provider":"pool/acc","folders":[],"past":"x"}}']) {
    named(damaged);
    assert.throws(() => sweep('signed-in'), /account-profiles\.json/, damaged);
  }
  rmSync(join(state, 'account-profiles.json'));
  mkdirSync(join(state, 'account-profiles.json'));
  assert.throws(() => sweep('signed-in'), /account-profiles\.json not read: EISDIR/);
  rmSync(join(state, 'account-profiles.json'), { recursive: true });
  // The damaged record of a running process, named without its profile, whose name can hold an address.
  named(JSON.stringify({ claude: { provider: 'pool/acc', folders: [join(base, 'missing'), profiles], past: [older] } }));
  writeFileSync(record, '');
  assert.throws(() => sweep(), (e: unknown) => e instanceof Error && e.message === `the sessions of a config folder in ${profiles} not read: ${process.pid}.json is no JSON`);
  for (const session of [open, ended, past]) assert.ok(existsSync(join(modules(session), 'dep', 'f')), session);

  // The extension of pool/acc is not installed and a past folder is no longer named: their sessions are open all the same.
  writeFileSync(record, openRecord);
  assert.deepEqual(sweep().removed.map((r) => r.path), [modules(ended)]);
  for (const session of [open, past]) assert.ok(existsSync(join(modules(session), 'dep', 'f')), session);
});

test('watcher cleanup: a conversation\'s scratch folder is emptied 3 days after its last change, or 30 without another file, and the conversation, an open one and links stay', (t) => {
  const brain = join(realpathSync(mkdtempSync(join(tmpdir(), 'watcher-brain-'))), 'brain');
  const id = (n: number) => `0000000${n}-0000-4000-8000-000000000000`;
  const outside = join(brain, '..', 'outside');
  fill(outside);
  for (const n of [1, 2, 3, 4]) fill(join(brain, id(n), 'scratch', 'deep'));
  for (const n of [1, 2]) fill(join(brain, id(n), '.system_generated', 'logs'), 'transcript.jsonl');
  fill(join(brain, id(1)), 'plan.md');
  symlinkSync(outside, join(brain, id(1), 'scratch', 'link'));
  // One whose transcript just changed, one whose scratch folder is a link, and a folder of another name.
  fill(join(brain, id(5), 'scratch'));
  fill(join(brain, id(5)), 'transcript.jsonl');
  mkdirSync(join(brain, id(6)));
  symlinkSync(outside, join(brain, id(6), 'scratch'));
  fill(join(brain, 'other', 'scratch'));
  // A conversation moved elsewhere behind a link, and one that cannot be read, which stops no other.
  fill(join(outside, 'moved', 'scratch'));
  fill(join(outside, 'moved'), 'transcript.jsonl');
  symlinkSync(join(outside, 'moved'), join(brain, id(7)));
  // Root can read it.
  const locked = join(brain, id(0), 'locked');
  if (process.getuid?.() !== 0) { fill(join(brain, id(0), 'scratch')); fill(locked); chmodSync(locked, 0); t.after(() => chmodSync(locked, 0o700)); }
  // Antigravity holds the database of an open conversation, beside brain.
  const held = [join(brain, '..', 'conversations', `${id(2)}.db`), join(brain, id(3), 'scratch', 'deep', 'f')];
  const sweep = (days: number) => {
    const now = Date.now() + days * 86_400_000;
    utimesSync(join(brain, id(5), 'transcript.jsonl'), new Date(now), new Date(now));
    return sweepConversations(brain, 'scratch', held, now, () => []).removed.map((r) => r.path);
  };
  assert.deepEqual(sweep(2), []);
  assert.deepEqual(sweep(4), [join(brain, id(1), 'scratch')]);
  assert.deepEqual(readdirSync(join(brain, id(1))).sort(), ['.system_generated', 'plan.md', 'scratch']);
  assert.deepEqual(readdirSync(join(brain, id(1), 'scratch')), []);
  assert.deepEqual(sweep(31), [join(brain, id(4), 'scratch')]);
  for (const path of [join(outside, 'f'), join(outside, 'moved', 'scratch', 'f'), ...(existsSync(locked) ? [join(brain, id(0), 'scratch', 'f')] : []), join(brain, id(2), 'scratch', 'deep', 'f'), join(brain, id(3), 'scratch', 'deep', 'f'), join(brain, id(5), 'scratch', 'f'), join(brain, 'other', 'scratch', 'f')]) assert.ok(existsSync(path), path);
});

test('watcher cleanup: a hard link made or removed is no change of a clone\'s object, and one of any other file is', () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'watcher-links-')));
  const objects = join(base, '.git', 'objects', 'ab'), old = new Date('2026-01-01');
  fill(objects);
  fill(join(base, 'src'));
  for (const file of [join(objects, 'f'), join(base, 'src', 'f')]) { utimesSync(file, old, old); linkSync(file, join(base, `link-${basename(join(file, '..'))}`)); }
  assert.equal(walk(join(base, '.git')).newestFile, old.getTime());
  assert.ok(walk(join(base, 'src')).newestFile > old.getTime());
});

// The folder name Claude Code gives a project in its scratch root.
const projectName = (path: string) => path.replace(/[^a-zA-Z0-9]/g, '-');

test('watcher cleanup: a project is gone only when no path on this machine gives its scratch folder name', () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'watcher-project-')));
  mkdirSync(join(base, 'my-app', 'sub.dir'), { recursive: true });
  for (const there of ['my-app', 'my-app/sub.dir', 'MY-app']) assert.equal(projectGone(projectName(join(base, there))), false, there);
  for (const gone of ['my', 'my-app/other', 'my-app-2']) assert.equal(projectGone(projectName(join(base, gone))), true, gone);
  // A volume that may not be mounted, a name that may be cut, the root folder and no path's name.
  for (const name of ['-Volumes-Disk-app', `-${'x'.repeat(199)}`, '-', 'app']) assert.equal(projectGone(name), false, name);
});

test('watcher cleanup: a scratch folder loses its pushed, unchanged clones of a local folder after a day and, once its project folder is gone, every such clone and after 12 hours its dependency folders, and nothing else', (t) => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'watcher-orphan-')));
  const root = join(base, 'claude-1'), config = join(base, 'config');
  const HOUR = 3_600_000;
  const id = (n: number) => `0000000${n}-0000-4000-8000-000000000000`;
  const gone = projectName(join(base, 'gone')), living = projectName(join(base, 'living'));
  mkdirSync(join(base, 'living'));
  const pad = (project: string, n: number) => join(root, project, id(n), 'scratchpad');
  // Another machine, whose ssh runs the command here: the user's git config names it.
  const saved = process.env['HOME'];
  t.after(() => { process.env['HOME'] = saved; });
  process.env['HOME'] = join(base, 'home');
  mkdirSync(process.env['HOME']);
  const ssh = join(base, 'ssh');
  writeFileSync(ssh, '#!/bin/sh\neval "$2"\n', { mode: 0o755 });
  writeFileSync(join(process.env['HOME'], '.gitconfig'), `[user]\n\tname = t\n\temail = t@example.com\n[core]\n\tsshCommand = ${ssh}\n[ssh]\n\tvariant = simple\n[url "${base}/"]\n\tinsteadOf = https://example.com/\n`);
  let count = 0;
  // A clone at path whose origin is on another machine, with an ignored node_modules; change edits it, source holds its origin.git.
  const clone = (path: string, change: (git: Git, path: string, source: string) => void = () => {}) => {
    const source = join(base, `source-${count++}`);
    const made = clonedRepo(source);
    mkdirSync(join(path, '..'), { recursive: true });
    renameSync(made, path);
    const git = gitAt(path);
    git('remote', 'set-url', 'origin', `ssh://example.com${source}/origin.git`);
    writeFileSync(join(path, '.git', 'info', 'exclude'), 'node_modules/\nbuild/\n.env\n');
    fill(join(path, 'node_modules', 'dep'));
    change(git, path, source);
    return path;
  };
  const commit = (git: Git) => git('commit', '-q', '--allow-empty', '-m', 'more');
  const write = (file: string) => (_git: Git, path: string) => writeFileSync(join(path, file), 'only here\n');
  const here = pad(gone, 1);
  const outside = join(base, 'outside');
  fill(join(outside, 'lib'));
  // Goes: a dependency folder with a link out of it, a .venv and a pushed, unchanged clone.
  fill(join(here, 'try', 'node_modules', 'dep'));
  symlinkSync(join(outside, 'lib'), join(here, 'try', 'node_modules', 'out'));
  fill(join(here, 'try', '.venv'));
  const pushed = clone(join(here, 'pushed'));
  // Its remote moved on since.
  const moved = clone(join(here, 'moved'), (_git, _path, source) => { const seed = gitAt(join(source, 'seed')); commit(seed); seed('push', '-q', join(source, 'origin.git'), 'main'); });
  // Its branch was merged and deleted: the remote serves its commit as a pull request's head alone.
  const merged = clone(join(here, 'merged'), (git, _path, source) => { git('switch', '-qc', 'topic'); commit(git); git('push', '-q', join(source, 'origin.git'), 'topic:refs/pull/1/head'); });
  // It holds the newest commit alone, and its remote moved on since.
  const shallow = join(here, 'shallow');
  const deep = join(base, 'source-deep');
  clonedRepo(deep);
  const seed = gitAt(join(deep, 'seed'));
  const publish = () => { commit(seed); seed('push', '-q', join(deep, 'origin.git'), 'main'); };
  publish();
  seed('clone', '-q', '--depth', '1', `file://${join(deep, 'origin.git')}`, shallow);
  gitAt(shallow)('remote', 'set-url', 'origin', `ssh://example.com${deep}/origin.git`);
  publish();
  // A second remote is a folder in which no git may run.
  const barred = clone(join(base, 'barred'), (git) => git('config', 'filter.x.clean', 'touch ran'));
  const second = clone(join(here, 'second'), (git) => git('remote', 'add', 'mine', barred));
  const goes = [pushed, moved, merged, shallow, second];
  // Stays: work, a result folder, a link to a dependency folder or a clone elsewhere and a dependency folder that holds a repository.
  fill(here, 'report.md');
  fill(join(here, 'try', 'dist'));
  symlinkSync(join(outside, 'lib'), join(here, 'node_modules'));
  const linked = clone(join(outside, 'clone'));
  symlinkSync(linked, join(here, 'linked'));
  fill(join(here, 'repo', 'node_modules', '.git'));
  const kept = {
    unpushed: clone(join(here, 'unpushed'), commit),
    branch: clone(join(here, 'branch'), (git) => { git('switch', '-qc', 'side'); commit(git); git('switch', '-q', 'main'); }),
    stash: clone(join(here, 'stash'), (git, path) => { writeFileSync(join(path, 'README.md'), 'stashed\n'); git('stash'); }),
    reset: clone(join(here, 'reset'), (git) => { commit(git); git('reset', '-q', '--hard', 'HEAD~1'); }),
    edited: clone(join(here, 'edited'), write('README.md')),
    untracked: clone(join(here, 'untracked'), write('notes.txt')),
    env: clone(join(here, 'env'), write('.env')),
    hidden: clone(join(here, 'hidden'), (git, path) => { git('update-index', '--assume-unchanged', 'README.md'); writeFileSync(join(path, 'README.md'), 'hidden\n'); }),
    // Its remote-tracking branch came from a folder of this machine, before its remote's URL named another one.
    tracking: clone(join(here, 'tracking'), (git) => { git('switch', '-qc', 'topic'); commit(git); git('update-ref', 'refs/remotes/origin/topic', 'topic'); }),
    tag: clone(join(here, 'tag'), (git) => git('tag', '-a', 'v9', '-m', 'notes')),
    result: clone(join(here, 'result'), (_git, path) => fill(join(path, 'build'), '.env')),
    hook: clone(join(here, 'hook'), (_git, path) => fill(join(path, '.git', 'hooks'), 'pre-commit')),
    // Only ORIG_HEAD still names its commit.
    original: clone(join(here, 'original'), (git) => { commit(git); git('reset', '-q', '--hard', 'HEAD~1'); git('reflog', 'expire', '--expire=now', '--all'); }),
    // A file no push of git's sends, as Git LFS keeps it.
    foreign: clone(join(here, 'foreign'), (_git, path) => fill(join(path, '.git', 'lfs', 'objects'))),
    loopback: clone(join(here, 'loopback'), (git, _path, source) => git('remote', 'set-url', 'origin', `ssh://localhost.${source}/origin.git`)),
    // No answer from its remote.
    offline: clone(join(here, 'offline'), (_git, _path, source) => renameSync(join(source, 'origin.git'), join(source, 'moved.git'))),
    // The user's git config turns its remote's URL into a folder of this machine.
    rewritten: clone(join(here, 'rewritten'), (git, _path, source) => git('remote', 'set-url', 'origin', `https://example.com/${basename(source)}/origin.git`)),
    // A folder of this machine serves it, and its URL is also the name of a remote on another machine, which holds nothing.
    alias: clone(join(here, 'alias'), (git, _path, source) => {
      const url = `file://${source}/origin.git`;
      git('init', '-q', '--bare', join(source, 'empty.git'));
      git('remote', 'set-url', 'origin', url);
      git('config', `remote.${url}.url`, `ssh://example.com${source}/empty.git`);
    }),
    // Its only remote is a folder of this machine.
    local: clone(join(here, 'local'), (git) => git('remote', 'set-url', 'origin', join(base, 'source-0', 'origin.git'))),
    nested: clone(join(here, 'nested'), (_git, path) => { mkdirSync(join(path, 'node_modules', 'inner')); initRepo(join(path, 'node_modules', 'inner')); }),
    worktrees: clone(join(here, 'worktrees'), (git) => git('worktree', 'add', '-q', '--detach', join(base, 'linked-worktree'))),
    used: clone(join(here, 'used')),
    // Its git config can run a command, so no git runs in it.
    filter: clone(join(here, 'filter'), (git) => git('config', 'filter.x.clean', 'touch ran')),
  };
  // A dependency folder that git tracks.
  const tracked = clone(join(here, 'tracked'), (git) => { git('add', '-f', 'node_modules'); git('commit', '-qm', 'vendored'); });
  // A pathspec would read this folder's name as a pattern.
  const pattern = join(tracked, ':!x');
  fill(join(pattern, 'node_modules'));
  gitAt(tracked)('--literal-pathspecs', 'add', '-f', ':!x/node_modules');
  gitAt(tracked)('commit', '-qm', 'pattern');
  // The session folder itself is a repository that tracks its dependency folder.
  const own = join(root, gone, id(6));
  fill(join(own, 'node_modules'));
  initRepo(own);
  // Clones of a checkout on this machine, whose own origin is on another one; the project folder is there.
  const checkout = clone(join(base, 'checkout'));
  gitAt(checkout)('branch', 'side');
  const local = pad(living, 7);
  const copy = (name: string, change: (git: Git, path: string) => void = () => {}, dir = local) => {
    const path = join(dir, name);
    mkdirSync(dir, { recursive: true });
    gitAt(base)('clone', '-q', name === 'url' ? `file://${checkout}` : checkout, path);
    change(gitAt(path), path);
    return path;
  };
  goes.push(copy('path'), copy('url'));
  const copies = {
    edited: copy('edited', write('README.md')),
    env: copy('env', (_git, path) => { writeFileSync(join(path, '.git', 'info', 'exclude'), '.env\n'); writeFileSync(join(path, '.env'), 'only here\n'); }),
    unpushed: copy('unpushed', commit),
    // FETCH_HEAD alone names a commit of a folder that is gone.
    fetched: copy('fetched', (git) => { const other = join(base, 'other'); gitAt(base)('clone', '-q', checkout, other); commit(gitAt(other)); git('fetch', '-q', other); rmSync(other, { recursive: true }); }),
    // The same for a tag.
    fetchedTag: copy('fetchedTag', (git) => { const other = join(base, 'other'); gitAt(base)('clone', '-q', checkout, other); gitAt(other)('tag', '-a', 'v9', '-m', 'notes'); git('fetch', '-q', '--no-tags', other, 'refs/tags/v9'); rmSync(other, { recursive: true }); }),
    // git would take the line as an option, and empty that file.
    option: copy('option', (_git, path) => writeFileSync(join(path, '.git', 'FETCH_HEAD'), `--output=${join(outside, 'lib', 'f')}\n`)),
    // git would name the first line of the file behind the link in its error, which the log prints.
    shallowLink: copy('shallowLink', (_git, path) => symlinkSync(join(outside, 'lib', 'f'), join(path, '.git', 'shallow'))),
    lender: copy('lender'),
    linkedTo: copy('linkedTo'),
    // Its remote is a folder in the checkout, not a repository.
    below: copy('below', (git) => { fill(join(checkout, 'node_modules', 'sub')); git('remote', 'set-url', 'origin', join(checkout, 'node_modules', 'sub')); }),
    // Its folder is gone, so no remote is known.
    lost: copy('lost', (git) => git('remote', 'set-url', 'origin', join(base, 'no-checkout'))),
  };
  // Its objects folder is a link to those of the clone linkedTo, which stays as it goes.
  goes.push(copy('linking', (_git, path) => { rmSync(join(path, '.git', 'objects'), { recursive: true }); symlinkSync(join(copies.linkedTo, '.git', 'objects'), join(path, '.git', 'objects')); }));
  // A commit that the checkout alone holds.
  commit(gitAt(checkout));
  fill(join(local, 'node_modules'));
  // It borrows the objects of the clone lender and holds a commit of its own.
  const borrower = join(local, 'deep', 'borrower');
  gitAt(base)('clone', '-q', '--shared', copies.lender, borrower);
  commit(gitAt(borrower));
  const copied = { ...copies, checkout: copy('checkout'), borrower };
  // Not checked: one with a remote on another machine too, one of a session without a transcript and one whose transcript changed 13 hours ago.
  const unchecked = [
    copy('mixed', (git) => git('remote', 'add', 'fork', 'ssh://example.com/fork.git')),
    copy('path', undefined, pad(living, 8)),
    copy('path', undefined, pad(living, 9)),
  ];
  // Untouched: a project folder that is there, a scratch folder in use, an open session and one whose transcript just changed.
  const others = [pad(living, 2), pad(gone, 3), pad(gone, 4), pad(gone, 5)];
  for (const other of others) { fill(join(other, 'node_modules')); clone(join(other, 'pushed')); }
  mkdirSync(join(config, 'sessions'), { recursive: true });
  writeFileSync(join(config, 'sessions', 'open.json'), JSON.stringify({ pid: process.pid, sessionId: id(4) }));
  const transcript = join(config, 'projects', '-any', `${id(5)}.jsonl`);
  fill(join(config, 'projects', '-any'), `${id(5)}.jsonl`);
  fill(join(config, 'projects', '-any'), `${id(7)}.jsonl`);
  const recent = join(config, 'projects', '-any', `${id(9)}.jsonl`);
  fill(join(config, 'projects', '-any'), `${id(9)}.jsonl`);
  const sweep = (hours: number) => {
    const now = Date.now() + hours * HOUR;
    utimesSync(recent, new Date(now - 13 * HOUR), new Date(now - 13 * HOUR));
    utimesSync(transcript, new Date(now - HOUR), new Date(now - HOUR));
    return sweepSessions(root, [config], 'signed-in', [join(pad(gone, 3), 'log')], now, () => [join(kept.used, 'src')]);
  };

  assert.deepEqual(sweep(11), { removed: [], failed: [], kept: [] });
  // After 12 hours the dependency folders alone go, the ignored one of each readable clone too.
  const first = sweep(13);
  const at = (paths: string[]) => paths.map((path) => path.slice(here.length + 1)).sort();
  assert.deepEqual(at(first.removed.map((r) => r.path)), ['try/.venv', 'try/node_modules', ...[...goes.filter((path) => dirname(path) === here).map((path) => basename(path)), ...Object.keys(kept)].filter((name) => !['shallow', 'nested', 'filter', 'used'].includes(name)).map((name) => `${name}/node_modules`)].sort());
  assert.deepEqual(at(first.failed.map((f) => f.path)), ['filter/node_modules']);
  assert.ok(existsSync(join(outside, 'lib', 'f')) && existsSync(join(pushed, 'README.md')));
  // The removal above is no change of the clone, so its day counts from its last change of a file.
  // A folder named objects that is no repository's.
  fill(join(others[0]!, 'objects'), 'info');
  const later = sweep(25);
  assert.deepEqual(sorted(later.removed.map((r) => r.path)), sorted(goes));
  assert.deepEqual(sorted(later.kept.map((k) => k.path)), sorted([...Object.values(kept), tracked, ...Object.values(copied)]));
  // Each other one is kept for what it holds, not for a check that failed.
  assert.deepEqual(sorted(later.kept.filter((k) => k.why.startsWith('not checked')).map((k) => basename(k.path))), ['filter', 'offline', 'option', 'shallowLink']);
  for (const path of [...Object.values(kept), tracked, linked, checkout, ...Object.values(copied), ...unchecked]) assert.ok(existsSync(join(path, 'README.md')), path);
  assert.equal(readFileSync(join(kept.env, '.env'), 'utf8'), 'only here\n');
  assert.equal(readFileSync(join(copied.env, '.env'), 'utf8'), 'only here\n');
  assert.ok(existsSync(join(local, 'node_modules', 'f')));
  assert.match(gitAt(borrower)('log', '--format=%s').toString(), /^more\n/);
  for (const file of ['report.md/', 'try/dist/f', 'node_modules/f', 'repo/node_modules/.git/f', 'tracked/node_modules/dep/f', 'tracked/:!x/node_modules/f']) assert.ok(existsSync(join(here, file.replace(/\/$/, ''))), file);
  assert.ok(existsSync(join(own, 'node_modules', 'f')));
  for (const other of others) assert.ok(existsSync(join(other, 'node_modules', 'f')) && existsSync(join(other, 'pushed', 'node_modules', 'dep', 'f')), other);
  assert.equal(readFileSync(join(outside, 'lib', 'f'), 'utf8'), readFileSync(join(own, 'node_modules', 'f'), 'utf8'));
  // A list of borrowed objects that cannot be read, here a FIFO in another session's folder, keeps every clone and holds nothing up.
  const last = copy('last');
  rmSync(join(others[0]!, 'objects', 'info'));
  mkdirSync(join(others[0]!, 'objects', 'info'), { recursive: true });
  execFileSync('mkfifo', [join(others[0]!, 'objects', 'info', 'alternates')]);
  assert.match(sweep(25).kept.find((k) => k.path === last)?.why ?? '', /^not checked: .*is no regular file/);
});

test('watcher cleanup: a disk at or below the floor gets a cleanup at the next poll, at most once an hour, beside the daily one', () => {
  const at = (hours: number, minutes = 0) => new Date(2026, 0, 5, hours, minutes).getTime();
  const due = (last: number | undefined, now: number, free: number | null) => cleanupDue(last, '04:00', now, free, 20);
  assert.equal(due(undefined, at(12), 100), 'daily');
  assert.equal(due(at(12), at(12, 59), 5), null);
  assert.equal(due(at(12), at(13), 5), 'low disk');
  assert.equal(due(at(12), at(13), 20), 'low disk');
  assert.equal(due(at(12), at(13), 21), null);
  assert.equal(due(at(12), at(13), null), null);
  // A low disk's cleanup takes nothing from the daily one.
  assert.equal(due(at(3, 30), at(4), 5), 'daily');
});

test('watcher cleanup: an unlisted job folder goes through the provider once daysKept days old, its work salvaged once no file in it changed for as long; one with a fresh edit, a young and a listed one stay', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'watcher-unlisted-')));
  const repo = join(root, 'clone');
  mkdirSync(repo);
  const git = initRepo(repo);
  // HEAD is on an origin branch, as after a push.
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  const jobs = join(root, 'state', 'cedarloom', 'session', 'plain');
  const now = Date.now();
  const folder = (job: string, days: number, dirty = false) => {
    const worktree = join(jobs, job, 'worktree');
    git('worktree', 'add', '-q', '--detach', worktree, 'main');
    if (dirty) writeFileSync(join(worktree, 'notes.txt'), 'only here\n');
    // A started time no process has: the worker ended.
    writeFileSync(join(jobs, job, 'job.json'), JSON.stringify({ job, pid: process.pid, started: 'ended', repo, worktree, gitDir: execFileSync('git', ['-C', worktree, 'rev-parse', '--absolute-git-dir'], { encoding: 'utf8' }).trim(), branch: 'main' }));
    const at = (now - days * 86_400_000) / 1000;
    for (const path of [worktree, join(jobs, job, 'job.json'), join(jobs, job)]) utimesSync(path, at, at);
    return job;
  };
  const clean = folder('00000000-0000-4000-8000-000000000001', 8);
  const dirty = folder('00000000-0000-4000-8000-000000000002', 8, true);
  const young = folder('00000000-0000-4000-8000-000000000003', 6);
  const listed = folder('00000000-0000-4000-8000-000000000004', 8);
  const salvage = join(root, 'salvage');
  const remove = (id: string, salvaged: boolean) => JSON.parse(spawnSync(process.execPath, [join(import.meta.dirname, '../../providers/src/session/plain.mts'), 'cleanup', id, ...(salvaged ? ['--salvage', join(salvage, id)] : [])], { env: { ...process.env, XDG_STATE_HOME: join(root, 'state') }, encoding: 'utf8' }).stdout);
  git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
  const result = cleanUnlisted(jobs, new Set([listed]), now, 7, () => [], remove);
  assert.deepEqual(result.removed, [clean]);
  assert.deepEqual(result.kept.map((k) => k.job), [dirty]);
  assert.deepEqual([clean, dirty, young, listed].map((job) => existsSync(join(jobs, job))), [false, true, true, true]);
  assert.equal(readFileSync(join(jobs, dirty, 'worktree', 'notes.txt'), 'utf8'), 'only here\n');
  // Eight days on: a file's change time cannot be set back, so the clock moves instead.
  const later = (held: string[] | undefined) => cleanUnlisted(jobs, new Set([listed, young]), now + 8 * 86_400_000, 7, () => held, remove);
  for (const held of [undefined, [join(jobs, dirty, 'worktree')]]) assert.deepEqual(later(held).removed, []);
  // A commit of today changes no file in the worktree.
  const gitDir = join(repo, '.git', 'worktrees', 'worktree1');
  const at = (days: number) => utimesSync(join(gitDir, 'index'), (now + days * 86_400_000) / 1000, (now + days * 86_400_000) / 1000);
  assert.ok(existsSync(join(gitDir, 'index')));
  at(7);
  assert.deepEqual(later([]).removed, []);
  at(0);
  // Its last checkout or commit counts as its entry says, and not when a gc of the clone rewrote the file.
  const log = join(gitDir, 'logs', 'HEAD'), entries = readFileSync(log, 'utf8');
  writeFileSync(log, entries.replace(/> \d+ (?=[^\n]*\n$)/, `> ${Math.floor(now / 1000) + 7 * 86_400} `));
  assert.deepEqual(later([]).removed, []);
  writeFileSync(log, entries);
  utimesSync(log, now / 1000 + 7 * 86_400, now / 1000 + 7 * 86_400);
  assert.deepEqual(later([]), { removed: [dirty], kept: [] });
  assert.match(readFileSync(join(salvage, dirty, 'changes.diff'), 'utf8'), /\+only here/);
  assert.equal(existsSync(join(jobs, dirty)), false);
});

test('watcher cleanup: an unlisted job whose worker ended loses its dependency folders, unless a process holds one, a listed or a running job uses the worktree, or it runs itself', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'watcher-unlisted-deps-')));
  const clone = clonedRepo(root);
  const worktree = join(`${clone}.worktrees`, 'slot'), elsewhere = join(root, 'checkout');
  for (const at of [worktree, elsewhere]) gitAt(clone)('worktree', 'add', '-q', '--detach', at, 'origin/main');
  writeFileSync(join(clone, '.git', 'info', 'exclude'), 'node_modules/\n.env\n');
  const modules = join(worktree, 'node_modules');
  fill(join(modules, 'dep'));
  writeFileSync(join(worktree, '.env'), 'only here\n');
  const starting = join(root, 'starting');
  mkdirSync(starting);
  type Holder = { root: string; id: string };
  type State = Status['status'];
  const prune = ({ holders = [], listed = [], held = [], status = {}, unread = [], at = worktree }: { holders?: Holder[]; listed?: string[]; held?: string[]; status?: Record<string, State>; unread?: string[]; at?: string } = {}) => pruneUnlisted('a', { worktree: at, repo: clone }, 'plain', () => ({ jobsOf: () => [{ root: 'plain', id: 'a' }, ...holders], unread }), new Set(listed), (id) => ({ job: id, status: status[id] ?? 'done', result: null, worktree }), () => held).removed.map((r) => r.path);
  const other = [{ root: 'plain', id: 'b' }];
  assert.deepEqual(prune({ held: [join(modules, 'dep', 'f')] }), []);
  assert.deepEqual(prune({ holders: other, listed: ['b'] }), []);
  assert.deepEqual(prune({ holders: other, status: { b: 'running' } }), []);
  assert.deepEqual(prune({ holders: [{ root: 'orca', id: 'b' }] }), []);
  assert.deepEqual(prune({ status: { a: 'running' } }), []);
  assert.deepEqual(prune({ unread: [starting] }), []);
  // A linked worktree where no start makes one is the user's own.
  fill(join(elsewhere, 'node_modules'));
  assert.deepEqual(prune({ at: elsewhere }), []);
  assert.ok(existsSync(join(modules, 'dep', 'f')) && existsSync(join(elsewhere, 'node_modules', 'f')));
  assert.deepEqual(prune({ holders: other }), [modules]);
  assert.deepEqual([existsSync(modules), readFileSync(join(worktree, '.env'), 'utf8')], [false, 'only here\n']);
  // A worktree its caller made is none of the job's.
  const jobs = join(root, 'jobs'), id = '00000000-0000-4000-8000-000000000001';
  mkdirSync(join(jobs, id), { recursive: true });
  const made = (given: object) => { writeFileSync(join(jobs, id, 'job.json'), JSON.stringify({ worktree, ...given })); return unlisted(jobs, new Set())[0]!.made(); };
  assert.deepEqual([made({ given: '2026-12-01T00:00:00Z' }), made({})], [null, { worktree }]);
});

// A Podman in root/bin first on PATH that lists and inspects from the engine.json it returns, and logs each rm, rmi and volume rm
// to engine.json.<command>; a docker whose service is off. An image's layers are its layers entry, else its name alone.
const fakeEngine = (t: TestContext, root: string) => {
  const bin = join(root, 'bin');
  mkdirSync(bin);
  const state = join(root, 'engine.json');
  writeFileSync(join(bin, 'podman'), `#!${process.execPath}
const { appendFileSync, readFileSync } = require('node:fs');
const [cmd, ...rest] = process.argv.slice(2);
const { containers, images, volumes, layers = {}, created = {} } = JSON.parse(readFileSync(${JSON.stringify(state)}, 'utf8'));
const label = rest.find((a) => a.startsWith('label='))?.slice('label='.length);
const volume = rest.find((a) => a.startsWith('volume='))?.slice('volume='.length);
const listed = containers.filter((c) => rest.includes(c.Id));
if (cmd === 'ps') console.log(containers.filter((c) => (volume ? c.Volumes?.includes(volume) : label ? label in c.Config.Labels : true)).map((c) => c.Id).join('\\n'));
else if (cmd === 'volume' && rest[0] === 'ls') console.log(volumes.join('\\n'));
else if (cmd === 'image' && rest.includes('{{json .Created}}')) console.log(JSON.stringify(created[rest.at(-1)]));
else if (cmd === 'image' && rest[0] === 'inspect') console.log(rest.slice(3).map((ref) => ref + ' ' + JSON.stringify(ref in layers ? layers[ref] : [ref])).join('\\n'));
else if (cmd === 'inspect') console.log(rest.includes('--format') ? listed.map((c) => c.Image).join('\\n') : JSON.stringify(listed));
else if (cmd === 'images') console.log(images.join('\\n'));
else appendFileSync(${JSON.stringify(state)} + '.' + cmd, rest.at(-1) + '\\n');
`, { mode: 0o755 });
  writeFileSync(join(bin, 'docker'), '#!/bin/sh\necho "Cannot connect to the Docker daemon" >&2\nexit 1\n', { mode: 0o755 });
  const path = process.env['PATH'];
  process.env['PATH'] = `${bin}${delimiter}${path}`;
  t.after(() => { process.env['PATH'] = path; });
  return state;
};

test('watcher cleanup: an unheld container of a plain slot (no job holds it, or its job\'s worker ended) goes, a running one stopped first, with the images built for it (Compose ones only of a job it names), and one of a live or unread plain job stays, as does a slot without a job while a job.json is unread; in another job folder a stopped worker container goes a day after it stopped, with the images built for it; a running, a young one, one of unknown age, one of another provider\'s job and one outside the job folders stay, and so do an image of a project without the job id, of a folder outside them and of a name with a slash; a shared dev container image goes once a newer one replaced it and no container uses it; a package cache volume goes once no shared image of its repository is left and no container uses it, and no volume of another name goes', (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'watcher-containers-')));
  const state = fakeEngine(t, root);

  const jobs = '/cedarloom-test/state/cedarloom/session/terminal';
  // Plain jobs, each in a slot its job.json names: e ended, g live, h unread; slot 2 was f's, whose job folder is gone.
  const plain = join(root, 'session', 'plain');
  const full = (prefix: string) => `${prefix}-0000-4000-8000-000000000000`;
  const [e, g, h] = [full('0000000e'), full('00000001'), full('00000002')];
  const slot = (n: number) => join(plain, 'slots', 'repo-0123456789ab', String(n));
  for (const [n, id] of [[1, e], [3, g], [4, h]] as const) {
    mkdirSync(slot(n), { recursive: true });
    mkdirSync(join(plain, id));
    writeFileSync(join(plain, id, 'job.json'), JSON.stringify({ job: id, worktree: slot(n) }));
  }
  mkdirSync(slot(2));
  // A leftover job.json of an ended job names g's slot too, listed before g's: g's container stays.
  mkdirSync(join(plain, '00000000-0000-4000-8000-00000000000d'));
  writeFileSync(join(plain, '00000000-0000-4000-8000-00000000000d', 'job.json'), JSON.stringify({ worktree: slot(3) }));
  const runs = (id: string) => { if (id === h) throw new Error('job.json not read'); return id === g; };
  const composed = (n: number, project: string) => ({ 'com.docker.compose.project.working_dir': join(slot(n), '.devcontainer'), 'com.docker.compose.project': project, 'com.docker.compose.service': 'app' });
  // A job whose folder still exists: its own cleanup removes its containers.
  const live = join(root, 'session', 'terminal');
  mkdirSync(join(live, '00000000-0000-4000-8000-00000000000c', 'worktree'), { recursive: true });
  writeFileSync(join(live, '00000000-0000-4000-8000-00000000000c', 'job.json'), JSON.stringify({ worktree: join(live, '00000000-0000-4000-8000-00000000000c', 'worktree') }));
  const worktree = `${jobs}/00000000-0000-4000-8000-00000000000a/worktree`;
  const now = Date.parse('2026-12-09T12:00:00Z');
  const container = (Id: string, Running: boolean, Created: string | undefined, FinishedAt: string | undefined, Labels: Record<string, string>) => ({ Id, Name: Id, Created, State: { Running, FinishedAt }, Config: { Labels } });
  writeFileSync(state, JSON.stringify({
    containers: [
      container('vsc', false, '2026-12-06T12:00:00Z', '2026-12-07T12:00:00Z', { 'devcontainer.local_folder': worktree }),
      container('composed', false, '2026-12-07T12:00:00Z', '0001-01-01T00:00:00Z', { 'com.docker.compose.project.working_dir': `${worktree}/.devcontainer`, 'com.docker.compose.project': 'cl-00000000', 'com.docker.compose.service': 'app' }),
      container('running', true, '2026-12-01T12:00:00Z', '0001-01-01T00:00:00Z', { 'devcontainer.local_folder': worktree }),
      container('young', false, '2026-12-01T12:00:00Z', '2026-12-09T11:00:00Z', { 'com.docker.compose.project.working_dir': worktree, 'com.docker.compose.project': 'young', 'com.docker.compose.service': 'app' }),
      container('fresh', false, '2026-12-09T11:00:00Z', '0001-01-01T00:00:00Z', { 'devcontainer.local_folder': worktree }),
      container('unknown', false, undefined, undefined, { 'devcontainer.local_folder': worktree }),
      container('myapp', false, '2026-12-01T12:00:00Z', '2026-12-02T12:00:00Z', { 'com.docker.compose.project.working_dir': worktree, 'com.docker.compose.project': 'myapp', 'com.docker.compose.service': 'app' }),
      container('live', false, '2026-12-01T12:00:00Z', '2026-12-02T12:00:00Z', { 'devcontainer.local_folder': join(live, '00000000-0000-4000-8000-00000000000c', 'worktree') }),
      container('nested', false, '2026-12-01T12:00:00Z', '2026-12-02T12:00:00Z', { 'com.docker.compose.project.working_dir': join(live, '00000000-0000-4000-8000-00000000000c', 'worktree', '.devcontainer') }),
      container('mixed', false, '2026-12-01T12:00:00Z', '2026-12-02T12:00:00Z', { 'com.docker.compose.project.working_dir': worktree, 'devcontainer.local_folder': '/elsewhere/project' }),
      container('outside', false, '2026-12-01T12:00:00Z', '2026-12-02T12:00:00Z', { 'com.docker.compose.project.working_dir': '/elsewhere/project', 'com.docker.compose.project': 'elsewhere', 'com.docker.compose.service': 'app' }),
      container('unheld', true, '2026-12-09T11:00:00Z', '0001-01-01T00:00:00Z', composed(1, 'cl-0000000e')),
      container('orphan', true, '2026-12-09T11:00:00Z', '0001-01-01T00:00:00Z', composed(2, 'cl-0000000f')),
      { ...container('held', true, '2026-12-01T12:00:00Z', '0001-01-01T00:00:00Z', composed(3, 'cl-00000001')), Image: 'localhost/cedarloom-app:used', Volumes: ['cedarloom-held-0000abcd-packages'] },
      container('unread', false, '2026-12-01T12:00:00Z', '2026-12-02T12:00:00Z', composed(4, 'cl-00000002')),
      container('sibling', false, '2026-12-01T12:00:00Z', '2026-12-02T12:00:00Z', { 'devcontainer.local_folder': '/cedarloom-test/state/cedarloom/session/plain-old/00000000-0000-4000-8000-00000000000b/worktree' }),
    ],
    images: [
      'localhost/vsc-worktree-b67e6b21baf1a9861f87c9cd77c0304cdde04fce910ef12f4cb8b5e0363eec94:latest',
      'localhost/vsc-worktree-b67e6b21baf1a9861f87c9cd77c0304cdde04fce910ef12f4cb8b5e0363eec94-uid:latest',
      'localhost/vsc-other/worktree-b67e6b21baf1a9861f87c9cd77c0304cdde04fce910ef12f4cb8b5e0363eec94:latest',
      'localhost/vsc-project-8ce9a6181bfa46c13a48f2518cc10ebdf8db240b8946f052487cdf00ef014d56:latest',
      'localhost/cl-00000000_app:latest',
      'cl-00000000-app:latest',
      'localhost/myapp_app:latest',
      'localhost/young_app:latest',
      'localhost/elsewhere_app:latest',
      'localhost/cl-0000000e_app:latest',
      'localhost/cl-0000000f_app:latest',
      'localhost/cl-00000001_app:latest',
      'localhost/cl-00000002_app:latest',
      'docker.io/library/node:22',
      '<none>:<none>',
      // Shared dev container images, newest first.
      'localhost/cedarloom-app:new',
      'localhost/cedarloom-app:used',
      'localhost/cedarloom-app:old',
      'localhost/cedarloom-other:only',
      'localhost/cedarloom-kept-0000abcd:only',
    ],
    volumes: [
      // Of a repository with no shared image left: unused, and used by a running container.
      'cedarloom-gone-0000abcd-packages',
      'cedarloom-held-0000abcd-packages',
      // Of a repository whose shared image stays.
      'cedarloom-kept-0000abcd-packages',
      // Not CedarLoom's.
      'myapp-packages',
      'cedarloom-data',
    ],
  }));
  const logged = (cmd: string) => (existsSync(`${state}.${cmd}`) ? readFileSync(`${state}.${cmd}`, 'utf8').trim().split('\n') : []);

  // The cleanup names the plain root through a link; the labels hold its real path.
  symlinkSync(plain, join(root, 'plain-link'));
  const at = jobsAt([join(root, 'plain-link'), live]);
  const found = jobContainers([jobs, live, plain], undefined, (folder) => at.jobsOf(folder)[0]?.id);
  // A slot no job holds stays while a job.json was not read: that job may hold it.
  assert.ok(staleContainers(found, now, join(root, 'plain-link'), { ...at, unread: [join(plain, 'x')] }, runs).kept.some((line) => line.startsWith('podman orphan ')));
  const out = removeContainers(staleContainers(found, now, join(root, 'plain-link'), at, runs));
  assert.deepEqual(logged('stop'), ['unheld', 'orphan']);
  assert.deepEqual(out.stopped, ['podman unheld', 'podman orphan']);
  assert.deepEqual(logged('rm'), ['vsc', 'composed', 'myapp', 'mixed', 'unheld', 'orphan']);
  assert.deepEqual(logged('rmi'), [
    'localhost/vsc-worktree-b67e6b21baf1a9861f87c9cd77c0304cdde04fce910ef12f4cb8b5e0363eec94-uid:latest',
    'localhost/vsc-worktree-b67e6b21baf1a9861f87c9cd77c0304cdde04fce910ef12f4cb8b5e0363eec94:latest',
    // Only the Compose project of a job whose worktree holds the container: no job holds the others.
    'localhost/cl-0000000e_app:latest',
    // Replaced by a newer one of its repository and used by no container.
    'localhost/cedarloom-app:old',
  ]);
  assert.deepEqual(logged('volume'), ['cedarloom-gone-0000abcd-packages']);
  assert.deepEqual(out.volumes, ['podman cedarloom-gone-0000abcd-packages']);
  assert.deepEqual(out.removed, ['podman vsc', 'podman composed', 'podman myapp', 'podman mixed', 'podman unheld', 'podman orphan']);
  for (const kept of ['running', 'young', 'fresh', 'unknown', 'live', 'nested', 'held', 'unread']) assert.ok(out.kept.some((line) => line.startsWith(`podman ${kept} `)), kept);
});

test('watcher cleanup: on the configured engine, a repository no longer watched loses its shared images and package cache volume unless a container uses them, also through an image built on them, a watched one keeps its newest image and its volume, a layerless image no container runs goes, and no volume of another name goes', (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'watcher-volumes-')));
  const state = fakeEngine(t, root);
  writeFileSync(state, JSON.stringify({
    // child runs the dev container CLI's -uid image, which BuildKit built on cedarloom-base: no parent link, only its layers say so;
    // cedarloom-gone shares its first layer alone; cedarloom-empty has no layers (FROM scratch, metadata only).
    containers: [
      { Id: 'user', Image: 'localhost/cedarloom-used-0000abcd:k', Volumes: ['cedarloom-used-0000abcd-packages'], Config: { Labels: {} } },
      { Id: 'child', Image: 'sha256:c1', Config: { Labels: {} } },
    ],
    images: ['localhost/cedarloom-watched-0000abcd:new', 'localhost/cedarloom-watched-0000abcd:old', 'localhost/cedarloom-gone-0000abcd:k', 'localhost/cedarloom-used-0000abcd:k', 'localhost/cedarloom-base-0000abcd:k', 'localhost/cedarloom-empty-0000abcd:k', 'docker.io/library/node:22'],
    layers: { 'localhost/cedarloom-base-0000abcd:k': ['l1', 'l2'], 'localhost/cedarloom-gone-0000abcd:k': ['l1', 'g2'], 'localhost/cedarloom-empty-0000abcd:k': null, 'sha256:c1': ['l1', 'l2', 'l3'] },
    volumes: ['cedarloom-watched-0000abcd-packages', 'cedarloom-gone-0000abcd-packages', 'cedarloom-used-0000abcd-packages', 'myapp-packages'],
  }));
  const logged = (cmd: string) => (existsSync(`${state}.${cmd}`) ? readFileSync(`${state}.${cmd}`, 'utf8').trim().split('\n') : []);
  const out = removeContainers({ containers: [], kept: [] }, { watched: new Set(['cedarloom-watched-0000abcd']), engines: ['podman'] });
  assert.deepEqual(logged('rmi'), ['localhost/cedarloom-watched-0000abcd:old', 'localhost/cedarloom-gone-0000abcd:k', 'localhost/cedarloom-empty-0000abcd:k']);
  assert.deepEqual(logged('volume'), ['cedarloom-gone-0000abcd-packages']);
  assert.deepEqual(out.volumes, ['podman cedarloom-gone-0000abcd-packages']);
});

test('watcher cleanup: an image built for a workspace folder that is gone goes 2 days after it was made, unless a container uses it or an image built on it; one of a folder that exists, that no known folder explains or that has another name stays', (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'watcher-images-')));
  const state = fakeEngine(t, root);
  const spaces = join(root, 'orca', 'workspaces', 'app');
  mkdirSync(join(spaces, 'here'), { recursive: true });
  // A link to a folder that is gone still names a workspace.
  symlinkSync(join(root, 'nowhere'), join(spaces, 'link'));
  const image = (folder: string, suffix = '') => `localhost/vsc-${basename(folder)}-${createHash('sha256').update(folder).digest('hex')}${suffix}:latest`;
  const now = Date.now(), days = (n: number) => new Date(now - n * DAY).toISOString();
  const old = image(join(spaces, 'old')), child = image(join(spaces, 'old'), '-features-uid');
  const young = image(join(spaces, 'young')), used = image(join(spaces, 'used')), base = image(join(spaces, 'base'));
  const stays = [young, used, base, image(join(spaces, 'here')), image(join(spaces, 'link')), image(join(root, 'unknown', 'gone')), image(join(root, 'unmounted', 'gone')), 'localhost/vsc-mine:latest', 'docker.io/library/node:22'];
  const images = [old, child, ...stays];
  writeFileSync(state, JSON.stringify({
    containers: [{ Id: 'stopped', Image: used, Config: { Labels: {} } }, { Id: 'child', Image: 'sha256:c1', Config: { Labels: {} } }],
    images, volumes: [], layers: { [base]: ['l1'], 'sha256:c1': ['l1', 'l2'] },
    created: Object.fromEntries(images.map((ref) => [ref, days(ref === young ? 1 : 3)])),
  }));
  const out = removeFolderImages([spaces, join(root, 'unmounted')], ['podman', 'docker'], now);
  assert.deepEqual(out.images, [`podman ${child}`, `podman ${old}`]);
  assert.deepEqual(readFileSync(`${state}.rmi`, 'utf8').trim().split('\n'), [child, old]);
  assert.deepEqual(out.kept, ['docker images not read: Cannot connect to the Docker daemon']);
});

test('watcher cleanup: a watched repository whose path is a linked worktree keeps the shared image and package cache volume its workers start from, while one no longer watched loses its own and a workspace folder that is gone its image, both only to the watcher of the installed service', async (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'watcher-linked-')));
  const git = (process.env['PATH'] ?? '').split(delimiter).map((d) => join(d, 'git')).find((p) => existsSync(p));
  const state = fakeEngine(t, root);
  // The clone app, a linked worktree of it that the config names, and a worker's worktree, which devcontainer.mts names its image from.
  const clone = join(root, 'app');
  mkdirSync(clone);
  const run = initRepo(clone);
  run('worktree', 'add', '-q', '-b', 'linked', join(root, 'linked'));
  run('worktree', 'add', '-q', '-b', 'worker', join(root, 'worker'));
  const repository = `cedarloom-app-${createHash('sha256').update(clone).digest('hex').slice(0, 8)}`;
  // And a repository no longer watched, whose image and volume go: the cleanup pass ran.
  const spaces = join(root, 'orca', 'workspaces', 'app');
  mkdirSync(spaces, { recursive: true });
  const workspace = `localhost/vsc-old-${createHash('sha256').update(join(spaces, 'old')).digest('hex')}:latest`;
  writeFileSync(state, JSON.stringify({ containers: [], images: [`localhost/${repository}:k`, 'localhost/cedarloom-gone-0000abcd:k', workspace], volumes: [`${repository}-packages`, 'cedarloom-gone-0000abcd-packages'], created: { [workspace]: '2026-01-01T00:00:00.000Z' } }));
  // No gh: the cleanup reads nothing of GitHub. git, from the PATH before, for the clone.
  symlinkSync(git!, join(root, 'bin', 'git'));
  writeFileSync(join(root, 'bin', 'gh'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  const keys = ['XDG_STATE_HOME', 'XDG_CONFIG_HOME', 'PATH', 'HOME', 'CLAUDE_CODE_TMPDIR'];
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  t.after(() => { for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v; });
  Object.assign(process.env, { XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: join(root, 'config'), PATH: join(root, 'bin'), HOME: root, CLAUDE_CODE_TMPDIR: join(root, 'scratch') });
  mkdirSync(join(root, 'state', 'cedarloom', 'watcher'), { recursive: true });
  const { cleanup } = await import('../src/poll/daily-cleanup.mts');
  const { DIR } = await import('../src/common.mts');
  mkdirSync(DIR, { recursive: true });
  const clean = () => cleanup([['o/app', join(root, 'linked')]], 7, false, 'podman', 'daily');
  await clean();
  assert.deepEqual([existsSync(`${state}.rmi`), existsSync(`${state}.volume`)], [false, false]);
  writeFileSync(join(DIR, 'cedarloom-watcher.service'), `[Service]\nWorkingDirectory=${DIR}\n`);
  await clean();
  assert.deepEqual([readFileSync(`${state}.rmi`, 'utf8'), readFileSync(`${state}.volume`, 'utf8')], [`localhost/cedarloom-gone-0000abcd:k\n${workspace}\n`, 'cedarloom-gone-0000abcd-packages\n']);
});

test('watcher cleanup: a Compose repository keeps the images of its newest key, one per service, and its volume; an older key and a repository no longer watched lose theirs unless a container uses them', (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'watcher-compose-')));
  const state = fakeEngine(t, root);
  writeFileSync(state, JSON.stringify({
    containers: [{ Id: 'user', Image: 'localhost/cedarloom-used-0000abcd/app:k', Volumes: ['cedarloom-used-0000abcd-packages'], Config: { Labels: {} } }],
    images: [
      'localhost/cedarloom-app-0000abcd/worker:new',
      'localhost/cedarloom-app-0000abcd/app:new',
      'localhost/cedarloom-app-0000abcd/worker:old',
      'localhost/cedarloom-app-0000abcd/app:old',
      // Of the repository's single-container config before it moved to Compose.
      'localhost/cedarloom-app-0000abcd:older',
      'localhost/cedarloom-gone-0000abcd/app:k',
      'localhost/cedarloom-used-0000abcd/app:k',
    ],
    volumes: ['cedarloom-app-0000abcd-packages', 'cedarloom-gone-0000abcd-packages', 'cedarloom-used-0000abcd-packages'],
  }));
  const logged = (cmd: string) => (existsSync(`${state}.${cmd}`) ? readFileSync(`${state}.${cmd}`, 'utf8').trim().split('\n') : []);
  removeContainers({ containers: [], kept: [] }, { watched: new Set(['cedarloom-app-0000abcd']), engines: ['podman'] });
  assert.deepEqual(logged('rmi'), ['localhost/cedarloom-app-0000abcd/worker:old', 'localhost/cedarloom-app-0000abcd/app:old', 'localhost/cedarloom-app-0000abcd:older', 'localhost/cedarloom-gone-0000abcd/app:k']);
  assert.deepEqual(logged('volume'), ['cedarloom-gone-0000abcd-packages']);
});

test('watcher cleanup: the first round starts its work before the cleanup, which holds up all else', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'watcher-first-round-'));
  stopAfter(t, root);
  const bin = join(root, 'bin'), dir = join(root, 'state', 'cedarloom', 'watcher');
  for (const folder of [bin, dir]) mkdirSync(folder, { recursive: true });
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  // A home that does not exist: the host check cannot read the machine and allows 2.
  const env = { HOME: join(root, 'home'), XDG_CONFIG_HOME: join(root, 'config'), XDG_STATE_HOME: join(root, 'state'), XDG_DATA_HOME: join(root, 'data'), PATH: `${bin}:/usr/bin:/bin` };
  const sessionProvider = installSessionProvider(`const [cmd, id] = process.argv.slice(2);
console.log(JSON.stringify(cmd === 'capabilities' ? { permissionMode: true, plugins: true, worktreesBesideClone: true, terminalCommand: false, needsYou: false, limit: true, link: true, account: false } : cmd === 'continue' ? { job: 'next', worktree: '/none', branch: 'feat/7-x' } : { job: id, status: 'running', result: null }));
`, { id: 'first-ext', provider: 'p', env });
  // A follow-up whose usage limit has reset: the round starts its next worker. The stage build needs no read of GitHub.
  writeFileSync(join(dir, 'jobs.json'), JSON.stringify([{ job: 'old', sessionProvider, repo: 'o/r', pr: 7, followUp: true, branch: 'feat/7-x', agent: 'claude', role: { build: { candidates: [{ agent: 'claude', model: 'opus' }] } }, limited: true, outcome: true, stage: 'build', started: new Date().toISOString() }]));
  const watcher = spawn(process.execPath, [WATCHER, 'run', 'info'], { env, stdio: ['ignore', 'pipe', 'ignore'] });
  t.after(() => watcher.kill('SIGKILL'));
  for await (const line of createInterface({ input: watcher.stdout })) if (line.includes('cleanup started')) break;
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'jobs.json'), 'utf8')).map((j: { job: string }) => j.job), ['next']);
});

test('watcher cleanup: the daily detect records the mishaps of the watcher\'s files while monitor.scripts is on, and nothing while it is off', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'watcher-detect-'));
  const watcher = join(root, 'state', 'cedarloom', 'watcher');
  mkdirSync(watcher, { recursive: true });
  const mishaps = join(root, 'config', 'mishaps');
  mkdirSync(join(root, 'config', 'cedarloom'), { recursive: true });
  writeFileSync(join(root, 'config', 'cedarloom', 'cedarloom.json'), JSON.stringify({ monitor: { folder: mishaps } }));
  // Three failed ends in a row of one agent and model.
  writeFileSync(join(watcher, 'tasks.jsonl'), [1, 2, 3].map((n) => JSON.stringify({ event: 'ended', at: `2026-11-0${n}T00:00:00.000Z`, repo: 'o/r', issue: n, pr: null, agent: 'gemini', model: 'g-pro', outcome: 'failed' })).join('\n') + '\n');
  // The watcher reads XDG_STATE_HOME on import. An empty PATH finds no lsof or container engine, so the cleanup touches nothing of this machine.
  const keys = ['XDG_STATE_HOME', 'XDG_CONFIG_HOME', 'PATH', 'HOME', 'CLAUDE_CODE_TMPDIR', 'CEDARLOOM_SKILLS_DIR'];
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  t.after(() => { for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v; });
  Object.assign(process.env, { XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: join(root, 'config'), PATH: join(root, 'bin'), HOME: root, CLAUDE_CODE_TMPDIR: join(root, 'scratch'), CEDARLOOM_SKILLS_DIR: SKILLS });
  const { cleanup } = await import('../src/poll/daily-cleanup.mts');
  await cleanup([], 7, false, null, 'daily');
  // The run of a low disk leaves the detectors to the daily one, and its log says what it freed.
  const { DIR } = await import('../src/common.mts');
  mkdirSync(DIR, { recursive: true });
  const lines: string[] = [];
  const printed = t.mock.method(console, 'log', (line: string) => { lines.push(line); });
  await cleanup([], 7, true, null, 'low disk');
  printed.mock.restore();
  assert.equal(existsSync(mishaps), false);
  assert.match(lines[0]!, /cleanup started: low disk$/);
  assert.match(lines.at(-1)!, /cleanup done: freed \d+\.\d GiB, \d+\.\d GiB free; left on disk: job folders /);
  await cleanup([], 7, true, null, 'daily');
  assert.equal(existsSync(join(mishaps, 'worker-ends-failed.md')), true);
});

test('watcher cleanup: a sandboxed worker\'s action log is in the host\'s once its job ended, by the watcher\'s names, each line once, and nothing its worker forged there', async () => {
  const { DIR } = await import('../src/common.mts');
  const { ended, provider } = await import('../src/starts.mts');
  mkdirSync(DIR, { recursive: true });
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'watcher-actions-')));
  const { id } = plainJob(resolve(DIR, '..', '..'), clonedRepo(root));
  const folder = resolve(DIR, '..', 'session', 'plain', id), home = join(folder, 'home'), inside = join(home, '.local', 'state', 'cedarloom', 'watcher');
  mkdirSync(home);
  const job = { job: id, sessionProvider: 'plain', sandbox: 'srt', repo: 'o/r', issue: 7, branch: 'feat/7-x', agent: 'claude' as const, started: new Date().toISOString(), flow: { run: 'flow-1', step: 'build', occurrence: 1, kind: 'build' as const } };
  writeFileSync(join(DIR, 'jobs.json'), JSON.stringify([job]));
  // The guard as a sandbox runs it: its home is the job's private one, and no variable names a state folder.
  const env = { PATH: process.env['PATH'], HOME: home, CEDARLOOM_WORKER: '1' };
  const refused = async (n: number) => {
    const input = { session_id: 's-1', cwd: root, tool_name: 'Bash', tool_input: { command: `gh pr merge ${n}` } };
    assert.match((await runGuard(JSON.stringify(input), { env, argv: ['--agent', 'claude'] })).stdout, /"deny"/);
  };
  const own = () => readdirSync(DIR).filter((n) => /^actions-\d/.test(n)).flatMap((n) => readFileSync(join(DIR, n), 'utf8').trim().split('\n').map((l) => JSON.parse(l))).filter((l) => l.job === id);
  await refused(1);
  const [file] = readdirSync(inside) as [string];
  const said = JSON.parse(readFileSync(join(inside, file), 'utf8'));
  const forged = [{ ...said, command: 'gh pr merge 2', at: '1999-01-01T00:00:00.000Z', repo: 'x/y', job: 'x', run: 'x', step: 'x', task: 'x/y#1' }, { ...said, rule: undefined }, { ...said, action: 'constructor' }, { ...said, command: 5 }, null];
  writeFileSync(join(inside, file), `${forged.map((l) => JSON.stringify(l)).join('\n')}\n{"at":"20\n`, { flag: 'a' });
  ended(job, null, null, false, () => {});
  const names = { agent: 'claude', session: 's-1', repo: 'o/r', job: id, run: 'flow-1', step: 'build', task: 'o/r#7' };
  const line = (n: number) => ({ action: 'merge', kind: 'gh pr merge', refused: true, rule: 'github-merge', answer: 'refuse', layer: 'default', ...names, command: `gh pr merge ${n}` });
  assert.deepEqual(own().map(({ at: _at, ...l }) => l), [line(1), line(2)]);
  assert.ok(own().every(({ at }) => at >= said.at));
  // A line after the job's end, as of a process its worker left, comes with the removal of the folder.
  await refused(3);
  assert.equal(provider('plain', 'cleanup', id).removed, true);
  assert.equal(existsSync(folder), false);
  assert.deepEqual(own().map((l) => l.command), ['gh pr merge 1', 'gh pr merge 2', 'gh pr merge 3']);
  // A worker's link to the host's state folder brings the host's own lines in no second time.
  mkdirSync(join(home, '.local'), { recursive: true });
  symlinkSync(resolve(DIR, '..', '..'), join(home, '.local', 'state'));
  assert.throws(() => takeActions(folder, { job: id }), /a link leads out of its home/);
  assert.equal(own().length, 3);
});

test('log retention: a log over 10 MB rotates, and parts, session lines, tasks and salvage folders past logDays go', () => {
  const state = realpathSync(mkdtempSync(join(tmpdir(), 'log-retention-')));
  const dir = join(state, 'watcher');
  mkdirSync(dir);
  const big = `2026-07-01T00:00:00.000Z info ${'x'.repeat(10 * 2 ** 20)}\n`;
  writeFileSync(join(dir, 'watcher.log'), big);
  rotate(dir, undefined, new Date('2026-07-02T00:00:00.000Z'));
  assert.equal(readFileSync(join(dir, 'watcher.log'), 'utf8'), '');
  writeFileSync(join(dir, 'watcher.log'), '2026-07-03T00:00:00.000Z info new\n');
  // 10 MB or less stays.
  rotate(dir, undefined, new Date('2026-07-04T00:00:00.000Z'));
  writeFileSync(join(dir, 'watcher.log.2026-01-01T00-00-00-000Z'), '2025-12-31T00:00:00.000Z info old\n');
  assert.equal(readLog(dir), `2025-12-31T00:00:00.000Z info old\n${big}2026-07-03T00:00:00.000Z info new\n`);
  const lines = (file: string, values: object[]) => writeFileSync(file, values.map((v) => `${JSON.stringify(v)}\n`).join(''));
  const event = (issue: number, at: string) => ({ event: 'claimed', at, repo: 'o/r', issue, pr: null });
  // Issue 1's newest event is within the days, issue 2's is not.
  lines(join(dir, 'tasks.jsonl'), [event(1, '2026-01-01T00:00:00.000Z'), event(2, '2026-01-02T00:00:00.000Z'), event(1, '2026-07-01T00:00:00.000Z')]);
  lines(join(state, 'sessions.jsonl'), [{ session: 'a', repo: 'o/r', at: '2026-01-01T00:00:00.000Z' }, { session: 'b', repo: 'o/r' }, { session: 'c', repo: 'o/r', at: '2026-07-01T00:00:00.000Z' }]);
  // A salvage folder of January goes, one of July stays.
  for (const [name, at] of [['old', '2026-01-01T00:00:00.000Z'], ['new', '2026-07-01T00:00:00.000Z']] as const) {
    mkdirSync(join(state, 'salvage', name), { recursive: true });
    writeFileSync(join(state, 'salvage', name, 'changes.diff'), 'x');
    utimesSync(join(state, 'salvage', name), new Date(at), new Date(at));
  }

  // An inventory of January goes, but not the one a bench run names.
  mkdirSync(join(state, 'inventories'));
  const [unused, benched, recent] = ['a', 'b', 'c'].map((c) => c.repeat(12));
  lines(join(state, 'bench.jsonl'), [{ inventory: benched }]);
  // Nor a file that is no inventory.
  for (const [name, at] of [[unused, '2026-01-01T00:00:00.000Z'], [benched, '2026-01-01T00:00:00.000Z'], [recent, '2026-07-01T00:00:00.000Z'], ['mine', '2026-01-01T00:00:00.000Z']] as const) {
    writeFileSync(join(state, 'inventories', `${name}.json`), '{}');
    utimesSync(join(state, 'inventories', `${name}.json`), new Date(at), new Date(at));
  }

  lines(join(state, 'kaizen-auto.jsonl'), [{ at: '2026-01-01T00:00:00.000Z', what: 'old', tokens: 1 }, { at: '2026-07-01T00:00:00.000Z', what: 'new', tokens: 1 }]);

  assert.deepEqual(retain(dir, state, '2026-06-01T00:00:00.000Z'), ['1 log parts', '1 task events', '1 session lines', '1 Kaizen cost lines', '1 inventories', '1 salvaged jobs']);
  assert.deepEqual(readdirSync(join(state, 'inventories')).sort(), [`${benched}.json`, `${recent}.json`, 'mine.json']);
  assert.deepEqual(readdirSync(join(state, 'salvage')), ['new']);
  assert.deepEqual(readdirSync(dir).filter((n) => n.startsWith('watcher.log')).sort(), ['watcher.log', 'watcher.log.2026-07-02T00-00-00-000Z']);
  assert.deepEqual(readFileSync(join(dir, 'tasks.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)), [event(1, '2026-01-01T00:00:00.000Z'), event(1, '2026-07-01T00:00:00.000Z')]);
  assert.deepEqual(readFileSync(join(state, 'sessions.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l).session), ['b', 'c']);
  assert.deepEqual(readFileSync(join(state, 'kaizen-auto.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l).what), ['new']);
  // Nothing more past the days: no file is written again.
  assert.deepEqual(retain(dir, state, '2026-06-01T00:00:00.000Z'), []);
});

test('log retention: a line that another process writes while old ones go stays, in each record', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'retention-race-')));
  const state = join(root, 'cedarloom'), dir = join(state, 'watcher');
  mkdirSync(dir, { recursive: true });
  const files = { tasks: join(dir, 'tasks.jsonl'), actions: join(dir, 'actions.jsonl'), choices: join(dir, 'choices.jsonl'), sessions: join(state, 'sessions.jsonl') };
  const old = '2026-01-01T00:00:00.000Z', recent = '2026-07-01T00:00:00.000Z';
  // Many lines, so that most writes fall between the cleanup's read and its rename.
  const many = (n: number) => Array.from({ length: n }, (_, i) => `${JSON.stringify({ event: 'claimed', at: recent, repo: 'o/r', issue: i + 1, pr: null })}\n`).join('');
  for (const file of Object.values(files)) writeFileSync(file, many(file === files.sessions || file === files.choices ? 60_000 : 10_000));
  const src = (path: string) => JSON.stringify(new URL(path, import.meta.url).href);
  // Each with a pause between its lines, so they spread over the cleanups.
  const writer = (setup: string, write: string) => ['--input-type=module', '-e', `${setup}\nfor (let i = 0; i < 25; i++) { ${write}; await new Promise((r) => setTimeout(r, 20)); }`];
  const appending = writer(`const { append } = await import(${src('../src/common.mts')});`, `for (const file of ${JSON.stringify([files.tasks, files.actions, files.choices])}) append(file, { event: 'claimed', at: '${recent}', repo: 'new/' + i, issue: 1, pr: null })`);
  const readying = writer(`const { logReady } = await import(${src('../../config/src/ready-label.mts')});`, "logReady({ repo: 'ready/' + i, issue: null, command: '', answer: 'notify', level: 'full', risk: 'low' })");
  const env = { ...process.env, XDG_STATE_HOME: root, XDG_CONFIG_HOME: join(root, 'config') };
  const run = (args: string[], input = '') => new Promise<void>((done, fail) => {
    const child = spawn(process.execPath, args, { cwd: root, env, stdio: ['pipe', 'ignore', 'inherit'] });
    child.on('error', fail).on('exit', (code) => (code === 0 ? done() : fail(new Error(`exit ${code}`))));
    child.stdin.end(input);
  });
  const hook = fileURLToPath(new URL('../../../plugins/cedarloom/hooks/monitor.mts', import.meta.url));
  let writing = true;
  const writers = Promise.all([
    run(appending),
    run(readying),
    ...Array.from({ length: 6 }, (_, i) => run([hook], JSON.stringify({ hook_event_name: 'SessionStart', session_id: `s${i}`, cwd: root }))),
  ]).finally(() => { writing = false; });
  while (writing) {
    for (const file of Object.values(files)) edited(file, () => appendFileSync(file, `\n${JSON.stringify({ event: 'claimed', at: old, repo: 'o/old', issue: 1, pr: null })}\n`));
    assert.deepEqual(retain(dir, state, '2026-06-01T00:00:00.000Z'), ['1 task events', '1 session lines', '1 recorded actions', '1 choices']);
    await setTimeout(5);
  }
  await writers;
  const count = (file: string, has: string) => readFileSync(file, 'utf8').split(has).length - 1;
  assert.deepEqual([count(files.tasks, '"new/'), count(files.actions, '"new/'), count(files.choices, '"new/'), count(files.choices, '"ready/'), count(files.sessions, '"session":"s')], [25, 25, 25, 25, 6]);
});
