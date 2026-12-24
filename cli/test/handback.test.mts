import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parses, setup } from './fixtures.mts';

test('handback: its arguments, and the wrong ones refused', async () => {
  await parses([
    [['handback', 'o/r#5'], { name: 'handback', task: 'o/r#5', push: false, discard: false, json: false }],
    [['handback', 'o/r#5', '--summary', 'kept the parser', '--push', '--json'], { name: 'handback', task: 'o/r#5', push: true, discard: false, json: true, summary: 'kept the parser' }],
    [['handback', 'o/r#5', '--discard'], { name: 'handback', task: 'o/r#5', push: false, discard: true, json: false }],
    [['handback', 'o/r#5', '--stage', 'review'], { name: 'handback', task: 'o/r#5', push: false, discard: false, json: false, stage: 'review' }],
  ], [
    ['handback', 'o/r#5', '--summary'], ['handback', 'o/r#5', '--push', '--push'],
    ['handback', 'o/r#5', '--summary', 'a', '--summary', 'b'], ['handback', 'o/r#5', '--force']
  ]);
});

// A taken task o/r#5 whose job, of the plain provider with its job folder gone, works in worktree wt on branch feat/5-x. wt's origin
// git@github.com:o/r.git reaches by ssh (core.sshCommand in GIT_CONFIG_GLOBAL) the bare repository o/r.git in home, whose feat/5-x is
// wt's first commit (first). released() reads the claim.released events of the take. linked: wt is instead a worktree, detached and with
// a relative gitdir, of the clone the user config's watch entry names.
// A taken job of o/r#5 in worktree wt: the clone itself, or with linked a linked worktree of the clone the watcher watches, by the
// clone's folder or with sub by a subfolder of it.
function handedBack(linked = false, sub = false) {
  const { home, file, cli: plain } = setup('{}\n');
  const git = (dir: string, ...args: string[]) => {
    const out = spawnSync('git', ['-C', dir, '-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' });
    assert.equal(out.status, 0, out.stderr);
    return out.stdout.trim();
  };
  const bare = (name: string) => { const path = join(home, name); mkdirSync(path, { recursive: true }); git(path, 'init', '-q', '--bare'); return path; };
  const origin = bare('o/r.git');
  const repo = join(home, linked ? 'clone' : 'wt');
  mkdirSync(repo);
  git(repo, 'init', '-q', '-b', 'feat/5-x');
  writeFileSync(join(repo, 'a.txt'), '1\n');
  mkdirSync(join(repo, 'sub'));
  writeFileSync(join(repo, 'sub', 'b.txt'), '1\n');
  git(repo, 'add', 'a.txt', 'sub');
  git(repo, 'commit', '-qm', 'a');
  git(repo, 'push', '-q', origin, 'feat/5-x');
  git(repo, 'remote', 'add', 'origin', 'git@github.com:o/r.git');
  const wt = join(home, 'wt');
  if (linked) {
    git(repo, '-c', 'worktree.useRelativePaths=true', 'worktree', 'add', '-q', '--detach', wt, 'feat/5-x');
    writeFileSync(file, JSON.stringify({ watch: { repos: { 'o/r': { path: sub ? join(repo, 'sub') : repo } } } }));
  }
  const ssh = join(home, 'ssh');
  writeFileSync(ssh, `#!/bin/sh\nfor last; do :; done\ncd '${home}' && eval "exec git \${last#git-}"\n`, { mode: 0o755 });
  const gitConfig = join(home, 'gitconfig');
  writeFileSync(gitConfig, `[core]\n\tsshCommand = ${ssh}\n[ssh]\n\tvariant = simple\n`);
  const dir = join(home, 'state', 'cedarloom', 'watcher');
  mkdirSync(dir, { recursive: true });
  const id = '00000000-0000-4000-8000-000000000007';
  writeFileSync(join(dir, 'jobs.json'), JSON.stringify([{ job: id, sessionProvider: 'plain', repo: 'o/r', branch: 'feat/5-x', issue: 5, started: '2026-12-01T00:00:00Z', worktree: wt }]));
  const cli = plain.env({ GIT_CONFIG_GLOBAL: gitConfig });
  const took = cli('take', 'o/r#5');
  assert.equal(took.status, 0, took.stderr);
  const released = () => readFileSync(join(dir, 'runs', `${id}.take`, 'journal.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((e) => e.event === 'claim.released');
  return { home, cli, git, wt, origin, bare, released, first: git(wt, 'rev-parse', 'HEAD') };
}

test('cli: handback retaken: a handback whose take is released and taken again while it pushes releases nothing', () => {
  const s = handedBack();
  const run = '00000000-0000-4000-8000-000000000007.take';
  const watcher = fileURLToPath(new URL('../../packages/watcher/src/cedarloom.mts', import.meta.url));
  // The push's ssh first releases the take, as a cancel does, and takes the task again, once.
  const retake = join(s.home, 'retake.mjs');
  writeFileSync(retake, `import { readJournal, reduceRun, releaseClaim } from ${JSON.stringify(new URL('../../packages/flow/src/journal.mts', import.meta.url).href)};
const { claim } = reduceRun('${run}', readJournal('${run}').events);
releaseClaim('${run}', { holder: 'owner', generation: claim.generation, reason: 'cancelled' });
`);
  const done = join(s.home, 'retaken');
  writeFileSync(join(s.home, 'ssh'), `#!/bin/sh\nif [ ! -e '${done}' ]; then : > '${done}'; '${process.execPath}' '${retake}' && '${process.execPath}' '${watcher}' take o/r#5 > /dev/null || exit 9; fi\nfor last; do :; done\ncd '${s.home}' && eval "exec git \${last#git-}"\n`, { mode: 0o755 });
  const out = s.cli('handback', 'o/r#5', '--push');
  assert.equal(out.status, 1, out.stdout);
  assert.match(out.stderr, /taken again while it was handed back: not released/);
  assert.deepEqual(s.released().map((e) => e.reason), ['cancelled']);
});

test('cli: handback released: a push during which the watcher ends the take says so, and that the branch was pushed', () => {
  const s = handedBack();
  const run = '00000000-0000-4000-8000-000000000007.take', release = join(s.home, 'release.mjs'), done = join(s.home, 'released');
  writeFileSync(release, `import { releaseClaim } from ${JSON.stringify(new URL('../../packages/flow/src/journal.mts', import.meta.url).href)};
releaseClaim('${run}', { holder: 'watcher', reason: 'closed' });
`);
  writeFileSync(join(s.home, 'ssh'), `#!/bin/sh\nif [ ! -e '${done}' ]; then : > '${done}'; '${process.execPath}' '${release}' || exit 9; fi\nfor last; do :; done\ncd '${s.home}' && eval "exec git \${last#git-}"\n`, { mode: 0o755 });
  const out = s.cli('handback', 'o/r#5', '--push');
  assert.equal(out.status, 1, out.stdout);
  assert.match(out.stderr, new RegExp(`its pull request merged or closed meanwhile, so the watcher ended the take: nothing left to hand back, and feat/5-x was already pushed as ${s.first}`));
  assert.doesNotMatch(out.stderr, /the claim stays/);
});

test('cli: handback push: handback records its summary and pushes nothing; --push pushes the worktree head to the job branch, only to the job repository', () => {
  const s = handedBack();
  writeFileSync(join(s.wt, 'a.txt'), '2\n');
  s.git(s.wt, 'commit', '-qam', 'b');
  const local = s.git(s.wt, 'rev-parse', 'HEAD');
  const plain = s.cli('handback', 'o/r#5', '--summary', 'kept the parser');
  assert.equal(plain.status, 0, plain.stderr);
  assert.equal(s.git(s.origin, 'rev-parse', 'feat/5-x'), s.first);
  assert.deepEqual(s.released().map((e) => e.summary), ['kept the parser']);
  assert.equal(s.cli('take', 'o/r#5').status, 0);
  // A push URL the worker set to another repository is refused, and the claim stays.
  const other = s.bare('x/r.git');
  s.git(s.wt, 'remote', 'set-url', '--push', 'origin', 'git@github.com:x/r.git');
  assert.notEqual(s.cli('handback', 'o/r#5', '--push').status, 0);
  assert.equal(spawnSync('git', ['-C', other, 'rev-parse', '--verify', '--quiet', 'feat/5-x']).status, 1);
  assert.equal(s.released().length, 1);
  s.git(s.wt, 'config', '--unset', 'remote.origin.pushurl');
  // So is a second push URL beside the job repository's.
  s.git(s.wt, 'remote', 'set-url', '--add', '--push', 'origin', 'git@github.com:o/r.git');
  s.git(s.wt, 'remote', 'set-url', '--add', '--push', 'origin', 'git@github.com:x/r.git');
  assert.notEqual(s.cli('handback', 'o/r#5', '--push').status, 0);
  assert.equal(spawnSync('git', ['-C', other, 'rev-parse', '--verify', '--quiet', 'feat/5-x']).status, 1);
  s.git(s.wt, 'config', '--unset-all', 'remote.origin.pushurl');
  // A summary with a control character is refused before anything is pushed.
  assert.notEqual(s.cli('handback', 'o/r#5', '--push', '--summary', 'done\u001b[2J').status, 0);
  assert.equal(s.git(s.origin, 'rev-parse', 'feat/5-x'), s.first);
  const pushed = s.cli('handback', 'o/r#5', '--push');
  assert.equal(pushed.status, 0, pushed.stderr);
  assert.equal(s.git(s.origin, 'rev-parse', 'feat/5-x'), local);
  assert.equal(s.released().length, 2);
});

test('cli: handback linked worktree: --discard resets a worktree of the watched clone, also one watched by a subfolder', () => {
  for (const sub of [false, true]) {
    const s = handedBack(true, sub);
    writeFileSync(join(s.wt, 'a.txt'), '2\n');
    const out = s.cli('handback', 'o/r#5', '--discard');
    assert.equal(out.status, 0, out.stderr);
    assert.equal(readFileSync(join(s.wt, 'a.txt'), 'utf8'), '1\n');
  }
});

test('cli: handback stage refused: an unknown --stage exits 2 and releases nothing; a known one is recorded with the release', () => {
  const s = handedBack();
  assert.equal(s.cli('handback', 'o/r#5', '--stage', 'ship').status, 2);
  assert.equal(s.cli('handback', 'o/r#5', '--stage').status, 2);
  // A job no session provider can continue: build is refused.
  assert.equal(s.cli('handback', 'o/r#5', '--stage', 'build').status, 1);
  assert.equal(s.released().length, 0);
  const out = s.cli('handback', 'o/r#5', '--stage', 'review');
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(s.released().map((e) => e.stage), ['review']);
});

test('cli: handback discard: --discard resets the worktree to the head origin holds, and refuses together with --push', () => {
  const s = handedBack();
  writeFileSync(join(s.wt, 'a.txt'), '2\n');
  s.git(s.wt, 'commit', '-qam', 'b');
  writeFileSync(join(s.wt, 'a.txt'), '3\n');
  writeFileSync(join(s.wt, 'new.txt'), 'x\n');
  assert.equal(s.cli('handback', 'o/r#5', '--discard', '--push').status, 2);
  assert.equal(readFileSync(join(s.wt, 'a.txt'), 'utf8'), '3\n');
  assert.equal(s.released().length, 0);
  // A core.worktree the worker set to another folder is refused: nothing there is reset or removed.
  const victim = join(s.home, 'victim');
  mkdirSync(victim);
  writeFileSync(join(victim, 'precious.txt'), 'mine\n');
  s.git(s.wt, 'config', 'core.worktree', victim);
  assert.notEqual(s.cli('handback', 'o/r#5', '--discard').status, 0);
  assert.deepEqual(readdirSync(victim), ['precious.txt']);
  s.git(s.wt, 'config', '--unset', 'core.worktree');
  const out = s.cli('handback', 'o/r#5', '--discard');
  assert.equal(out.status, 0, out.stderr);
  assert.equal(s.git(s.wt, 'rev-parse', 'HEAD'), s.first);
  assert.equal(readFileSync(join(s.wt, 'a.txt'), 'utf8'), '1\n');
  assert.equal(existsSync(join(s.wt, 'new.txt')), false);
  assert.equal(s.released().length, 1);
});
