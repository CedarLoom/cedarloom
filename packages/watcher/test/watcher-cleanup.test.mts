import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, delimiter, join, resolve } from 'node:path';
import { test } from 'node:test';
import { jobContainers, removeContainers } from '@cedarloom/providers/session/containers';
import { hookFreeGit } from '@cedarloom/shared/git';
import { cleanAgentWorktrees, cleanBranches, cleanUnlisted, heldPaths, jobsAt, mergedLookup, pruneDependencies, retain, retire, salvageDue, staleContainers, sweepCompileCache, sweepSessions } from '../src/cleanup.mts';
import { readLog, rotate } from '@cedarloom/shared/log';
import { decide, salvage } from '@cedarloom/providers/session/salvage';
import { clonedRepo, gitAt, initRepo, plainJob } from '../../shared/test/git-repo.mts';

test('watcher cleanup: deletes a branch only when its tip is in a merged head and no worktree holds it', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'watcher-cleanup-')));
  const dir = join(root, 'clone');
  mkdirSync(dir);
  const git = initRepo(dir);
  const commit = (name) => {
    writeFileSync(join(dir, name), `${name}\n`);
    git('add', name);
    git('commit', '-qm', name);
    return git('rev-parse', 'HEAD').toString().trim();
  };
  const branch = (name, from = 'main') => git('switch', '-qc', name, from);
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

  const merged = (number, headRefOid) => [{ number, headRefOid }];
  const prs = { squashed: merged(1, squashed), behind: merged(2, behindHead), extra: merged(3, extraHead), develop: merged(4, developHead), unknown: merged(5, 'f'.repeat(40)), held: merged(6, held), main: merged(7, squashed) };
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
  const add = (name, path = join(agents, name)) => {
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
  const gitAt = (folder) => (...args) => { if (folder === racing && args[0] === 'status') racingReads++; return hookFreeGit(folder)(...args); };
  const cwds = () => {
    if (racingReads === 1 && !raced) { raced = true; git('-C', racing, 'commit', '-q', '--allow-empty', '-m', 'late'); }
    return [join(busy.path, 'src')];
  };
  const prs = { 'agent-merged': merged, 'agent-untracked': untracked, 'agent-busy': busy, 'agent-ignored': ignored, 'agent-dependencies': dependencies, 'agent-repository': repository, 'agent-assumed': assumed, 'agent-skipped': skipped, 'orca-merged': outside, 'escape-merged': escape };
  const mergedOf = (name) => (prs[name] ? [{ number: 1, headRefOid: prs[name].head }] : []);

  const result = cleanAgentWorktrees(gitAt, dir, mergedOf, cwds);
  assert.equal(raced, true);
  assert.deepEqual(result.removed.sort(), [merged.path, dependencies.path, pushed].sort());
  const keptPaths = [busy.path, ignored.path, repository.path, local, untracked.path, unmerged.path, assumed.path, skipped.path, rebasing, racing];
  assert.deepEqual(result.kept.map((k) => k.worktree).sort(), keptPaths.sort());
  for (const path of [merged.path, dependencies.path, pushed]) assert.equal(existsSync(path), false, path);
  for (const path of [...keptPaths, outside.path, escape.path]) assert.equal(existsSync(path), true, path);
  assert.deepEqual(cleanBranches(hookFreeGit(dir), 'main', mergedOf).deleted.sort(), ['agent-dependencies', 'agent-merged']);
});

test('watcher cleanup: only an ended, handled worker goes, once its pull request closed or daysKept days after its start', () => {
  const now = Date.parse('2026-12-10T00:00:00Z');
  const job = (over = {}) => ({ started: '2026-12-01T00:00:00Z', handled: true, ...over });
  for (const [over, status, state, days] of [
    [{}, 'done', 'MERGED', 30],
    [{}, 'failed', 'CLOSED', 30],
    [{}, 'done', 'OPEN', 9],
    [{}, 'stopped', null, 9],
  ]) assert.notEqual(retire(job(over), status, state, now, days), null, JSON.stringify({ over, status, state, days }));
  for (const [over, status, state, days] of [
    [{}, 'done', 'OPEN', 10],
    [{}, 'running', 'MERGED', 0],
    [{}, 'needs-you', 'MERGED', 0],
    [{ handled: false }, 'done', 'MERGED', 0],
    [{ count: `CedarLoom follow-up 1 of 6 at ${'a'.repeat(40)}: x` }, 'done', 'MERGED', 0],
  ]) assert.equal(retire(job(over), status, state, now, days), null, JSON.stringify({ over, status, state, days }));
});

const DAY = 86_400_000;
const fill = (dir, file = 'f') => { mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, file), 'x'.repeat(10_000)); };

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
  assert.equal(salvageDue({ started: job.started }, null, null, now, 7), false);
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
  const run = (...args) => spawnSync(process.execPath, [join(import.meta.dirname, '../../providers/src/session/plain.mts'), 'cleanup', id, ...args], { env: { ...process.env, XDG_STATE_HOME: state }, encoding: 'utf8' });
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
  const job = (change) => {
    const { worktree, gitDir } = plainJob(state, clone);
    change(worktree, gitAt(worktree));
    return { worktree, gitDir };
  };
  const rebase = job((wt, git) => mkdirSync(resolve(wt, git('rev-parse', '--git-path', 'rebase-merge').toString().trim())));
  const from = { repo: clone, branch: 'feat/x' };
  const kept = decide('r', { ...from, ...rebase }, { salvage: folder });
  assert.deepEqual({ ...kept.out, reason: undefined }, { job: 'r', removed: false, reason: undefined });
  assert.match(kept.out.reason, /rebase-merge/);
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
  const id = (n) => `0000000${n}-0000-4000-8000-000000000000`;
  const session = (n) => join(root, '-proj', id(n));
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

  assert.deepEqual(sweepSessions(root, [config], held, Date.now()).removed, []);
  const out = sweepSessions(root, [config], held, later);
  assert.deepEqual(out.removed.map((r) => r.path), [session(1)]);
  assert.ok(out.removed[0].bytes >= 10_000);
  assert.deepEqual([2, 3, 4, 5, 6, 7].filter((n) => existsSync(session(n))), [2, 3, 4, 5, 6, 7]);
  assert.ok(existsSync(join(root, '-proj', 'not-a-session', 'f')) && existsSync(join(base, 'elsewhere', id(6), 'f')));
});

test('watcher cleanup: an unlisted job folder goes through the provider once daysKept days old; a dirty, a young and a listed one stay', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'watcher-unlisted-')));
  const repo = join(root, 'clone');
  mkdirSync(repo);
  const git = initRepo(repo);
  // HEAD is on an origin branch, as after a push.
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  const jobs = join(root, 'state', 'cedarloom', 'session', 'plain');
  const now = Date.now();
  const folder = (job, days, dirty = false) => {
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
  const remove = (id) => JSON.parse(spawnSync(process.execPath, [join(import.meta.dirname, '../../providers/src/session/plain.mts'), 'cleanup', id], { env: { ...process.env, XDG_STATE_HOME: join(root, 'state') }, encoding: 'utf8' }).stdout);
  const result = cleanUnlisted(jobs, new Set([listed]), now, 7, remove);
  assert.deepEqual(result.removed, [clean]);
  assert.deepEqual(result.kept.map((k) => k.job), [dirty]);
  assert.deepEqual([clean, dirty, young, listed].map((job) => existsSync(join(jobs, job))), [false, true, true, true]);
});

// A Podman in root/bin first on PATH that lists and inspects from the engine.json it returns, and logs each rm, rmi and volume rm
// to engine.json.<command>; a docker whose service is off. An image's layers are its layers entry, else its name alone.
const fakeEngine = (t, root) => {
  const bin = join(root, 'bin');
  mkdirSync(bin);
  const state = join(root, 'engine.json');
  writeFileSync(join(bin, 'podman'), `#!${process.execPath}
const { appendFileSync, readFileSync } = require('node:fs');
const [cmd, ...rest] = process.argv.slice(2);
const { containers, images, volumes, layers = {} } = JSON.parse(readFileSync(${JSON.stringify(state)}, 'utf8'));
const label = rest.find((a) => a.startsWith('label='))?.slice('label='.length);
const volume = rest.find((a) => a.startsWith('volume='))?.slice('volume='.length);
const listed = containers.filter((c) => rest.includes(c.Id));
if (cmd === 'ps') console.log(containers.filter((c) => (volume ? c.Volumes?.includes(volume) : label ? label in c.Config.Labels : true)).map((c) => c.Id).join('\\n'));
else if (cmd === 'volume' && rest[0] === 'ls') console.log(volumes.join('\\n'));
else if (cmd === 'image' && rest[0] === 'inspect') console.log(rest.slice(3).map((ref) => ref + ' ' + JSON.stringify(ref in layers ? layers[ref] : [ref])).join('\\n'));
else if (cmd === 'inspect') console.log(rest.includes('--format') ? listed.map((c) => c.Image).join('\\n') : JSON.stringify(listed));
else if (cmd === 'images') console.log(images.join('\\n'));
else appendFileSync(${JSON.stringify(state)} + '.' + cmd, rest.at(-1) + '\\n');
`, { mode: 0o755 });
  writeFileSync(join(bin, 'docker'), '#!/bin/sh\necho "Cannot connect to the Docker daemon" >&2\nexit 1\n', { mode: 0o755 });
  const path = process.env.PATH;
  process.env.PATH = `${bin}${delimiter}${path}`;
  t.after(() => { process.env.PATH = path; });
  return state;
};

test('watcher cleanup: an unheld container of a plain slot (no job holds it, or its job\'s worker ended) goes, a running one stopped first, with the images built for it (Compose ones only of a job it names), and one of a live or unread plain job stays, as does a slot without a job while a job.json is unread; in another job folder a stopped worker container goes a day after it stopped, with the images built for it; a running, a young one, one of unknown age, one of another provider\'s job and one outside the job folders stay, and so do an image of a project without the job id, of a folder outside them and of a name with a slash; a shared dev container image goes once a newer one replaced it and no container uses it; a package cache volume goes once no shared image of its repository is left and no container uses it, and no volume of another name goes', (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'watcher-containers-')));
  const state = fakeEngine(t, root);

  const jobs = '/cedarloom-test/state/cedarloom/session/terminal';
  // Plain jobs, each in a slot its job.json names: e ended, g live, h unread; slot 2 was f's, whose job folder is gone.
  const plain = join(root, 'session', 'plain');
  const [e, g, h] = ['0000000e', '00000001', '00000002'].map((prefix) => `${prefix}-0000-4000-8000-000000000000`);
  const slot = (n) => join(plain, 'slots', 'repo-0123456789ab', String(n));
  for (const [n, id] of [[1, e], [3, g], [4, h]]) {
    mkdirSync(slot(n), { recursive: true });
    mkdirSync(join(plain, id));
    writeFileSync(join(plain, id, 'job.json'), JSON.stringify({ job: id, worktree: slot(n) }));
  }
  mkdirSync(slot(2));
  // A leftover job.json of an ended job names g's slot too, listed before g's: g's container stays.
  mkdirSync(join(plain, '00000000-0000-4000-8000-00000000000d'));
  writeFileSync(join(plain, '00000000-0000-4000-8000-00000000000d', 'job.json'), JSON.stringify({ worktree: slot(3) }));
  const runs = (id) => { if (id === h) throw new Error('job.json not read'); return id === g; };
  const composed = (n, project) => ({ 'com.docker.compose.project.working_dir': join(slot(n), '.devcontainer'), 'com.docker.compose.project': project, 'com.docker.compose.service': 'app' });
  // A job whose folder still exists: its own cleanup removes its containers.
  const live = join(root, 'session', 'terminal');
  mkdirSync(join(live, '00000000-0000-4000-8000-00000000000c', 'worktree'), { recursive: true });
  writeFileSync(join(live, '00000000-0000-4000-8000-00000000000c', 'job.json'), JSON.stringify({ worktree: join(live, '00000000-0000-4000-8000-00000000000c', 'worktree') }));
  const worktree = `${jobs}/00000000-0000-4000-8000-00000000000a/worktree`;
  const now = Date.parse('2026-12-09T12:00:00Z');
  const container = (Id, Running, Created, FinishedAt, Labels) => ({ Id, Name: Id, Created, State: { Running, FinishedAt }, Config: { Labels } });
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
  const logged = (cmd) => (existsSync(`${state}.${cmd}`) ? readFileSync(`${state}.${cmd}`, 'utf8').trim().split('\n') : []);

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
  const logged = (cmd) => (existsSync(`${state}.${cmd}`) ? readFileSync(`${state}.${cmd}`, 'utf8').trim().split('\n') : []);
  const out = removeContainers({ containers: [], kept: [] }, { watched: new Set(['cedarloom-watched-0000abcd']), engines: ['podman'] });
  assert.deepEqual(logged('rmi'), ['localhost/cedarloom-watched-0000abcd:old', 'localhost/cedarloom-gone-0000abcd:k', 'localhost/cedarloom-empty-0000abcd:k']);
  assert.deepEqual(logged('volume'), ['cedarloom-gone-0000abcd-packages']);
  assert.deepEqual(out.volumes, ['podman cedarloom-gone-0000abcd-packages']);
});

test('watcher cleanup: a watched repository whose path is a linked worktree keeps the shared image and package cache volume its workers start from, while one no longer watched loses its own', async (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'watcher-linked-')));
  const git = (process.env.PATH ?? '').split(delimiter).map((d) => join(d, 'git')).find((p) => existsSync(p));
  const state = fakeEngine(t, root);
  // The clone app, a linked worktree of it that the config names, and a worker's worktree, which devcontainer.mts names its image from.
  const clone = join(root, 'app');
  mkdirSync(clone);
  const run = initRepo(clone);
  run('worktree', 'add', '-q', '-b', 'linked', join(root, 'linked'));
  run('worktree', 'add', '-q', '-b', 'worker', join(root, 'worker'));
  const repository = `cedarloom-app-${createHash('sha256').update(clone).digest('hex').slice(0, 8)}`;
  // And a repository no longer watched, whose image and volume go: the cleanup pass ran.
  writeFileSync(state, JSON.stringify({ containers: [], images: [`localhost/${repository}:k`, 'localhost/cedarloom-gone-0000abcd:k'], volumes: [`${repository}-packages`, 'cedarloom-gone-0000abcd-packages'] }));
  // No gh: the cleanup reads nothing of GitHub. git, from the PATH before, for the clone.
  symlinkSync(git, join(root, 'bin', 'git'));
  writeFileSync(join(root, 'bin', 'gh'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  const keys = ['XDG_STATE_HOME', 'XDG_CONFIG_HOME', 'PATH', 'HOME', 'CLAUDE_CODE_TMPDIR'];
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  t.after(() => { for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v; });
  Object.assign(process.env, { XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: join(root, 'config'), PATH: join(root, 'bin'), HOME: root, CLAUDE_CODE_TMPDIR: join(root, 'scratch') });
  mkdirSync(join(root, 'state', 'cedarloom', 'watcher'), { recursive: true });
  const { cleanup } = await import('../src/poll/daily-cleanup.mts');
  cleanup([['o/app', join(root, 'linked')]], 7, false, 'podman');
  assert.deepEqual([readFileSync(`${state}.rmi`, 'utf8'), readFileSync(`${state}.volume`, 'utf8')], ['localhost/cedarloom-gone-0000abcd:k\n', 'cedarloom-gone-0000abcd-packages\n']);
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
  const logged = (cmd) => (existsSync(`${state}.${cmd}`) ? readFileSync(`${state}.${cmd}`, 'utf8').trim().split('\n') : []);
  removeContainers({ containers: [], kept: [] }, { watched: new Set(['cedarloom-app-0000abcd']), engines: ['podman'] });
  assert.deepEqual(logged('rmi'), ['localhost/cedarloom-app-0000abcd/worker:old', 'localhost/cedarloom-app-0000abcd/app:old', 'localhost/cedarloom-app-0000abcd:older', 'localhost/cedarloom-gone-0000abcd/app:k']);
  assert.deepEqual(logged('volume'), ['cedarloom-gone-0000abcd-packages']);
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
  const keys = ['XDG_STATE_HOME', 'XDG_CONFIG_HOME', 'PATH', 'HOME', 'CLAUDE_CODE_TMPDIR'];
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  t.after(() => { for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v; });
  Object.assign(process.env, { XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: join(root, 'config'), PATH: join(root, 'bin'), HOME: root, CLAUDE_CODE_TMPDIR: join(root, 'scratch') });
  const { cleanup } = await import('../src/poll/daily-cleanup.mts');
  cleanup([], 7, false, null);
  assert.equal(existsSync(mishaps), false);
  cleanup([], 7, true, null);
  assert.equal(existsSync(join(mishaps, 'worker-ends-failed.md')), true);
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
  const lines = (file, values) => writeFileSync(file, values.map((v) => `${JSON.stringify(v)}\n`).join(''));
  const event = (issue, at) => ({ event: 'claimed', at, repo: 'o/r', issue, pr: null });
  // Issue 1's newest event is within the days, issue 2's is not.
  lines(join(dir, 'tasks.jsonl'), [event(1, '2026-01-01T00:00:00.000Z'), event(2, '2026-01-02T00:00:00.000Z'), event(1, '2026-07-01T00:00:00.000Z')]);
  lines(join(state, 'sessions.jsonl'), [{ session: 'a', repo: 'o/r', at: '2026-01-01T00:00:00.000Z' }, { session: 'b', repo: 'o/r' }, { session: 'c', repo: 'o/r', at: '2026-07-01T00:00:00.000Z' }]);
  // A salvage folder of January goes, one of July stays.
  for (const [name, at] of [['old', '2026-01-01T00:00:00.000Z'], ['new', '2026-07-01T00:00:00.000Z']]) {
    mkdirSync(join(state, 'salvage', name), { recursive: true });
    writeFileSync(join(state, 'salvage', name, 'changes.diff'), 'x');
    utimesSync(join(state, 'salvage', name), new Date(at), new Date(at));
  }

  assert.deepEqual(retain(dir, state, '2026-06-01T00:00:00.000Z'), ['1 log parts', '1 task events', '1 session lines', '1 salvaged jobs']);
  assert.deepEqual(readdirSync(join(state, 'salvage')), ['new']);
  assert.deepEqual(readdirSync(dir).filter((n) => n.startsWith('watcher.log')).sort(), ['watcher.log', 'watcher.log.2026-07-02T00-00-00-000Z']);
  assert.deepEqual(readFileSync(join(dir, 'tasks.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)), [event(1, '2026-01-01T00:00:00.000Z'), event(1, '2026-07-01T00:00:00.000Z')]);
  assert.deepEqual(readFileSync(join(state, 'sessions.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l).session), ['b', 'c']);
  // Nothing more past the days: no file is written again.
  assert.deepEqual(retain(dir, state, '2026-06-01T00:00:00.000Z'), []);
});
