import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { setup } from './fixtures.mts';
import { installSessionProvider } from '../../packages/shared/test/ext-provider.mts';

// A taken task o/r#5 whose job, of the plain provider with its job folder gone, works in worktree wt on branch feat/5-x. wt's origin
// git@github.com:o/r.git reaches by ssh (core.sshCommand in GIT_CONFIG_GLOBAL) the bare repository o/r.git in home, whose feat/5-x is
// wt's first commit (first). released() reads the claim.released events of the take. linked: wt is instead a worktree, detached and with
// a relative gitdir, of the clone in whose subfolder the user config's watch entry is.
function handedBack(linked = false) {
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
    writeFileSync(file, JSON.stringify({ watch: { repos: { 'o/r': { path: join(repo, 'sub') } } } }));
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

test('cli: handback linked worktree: --discard resets a worktree of the clone watched by a subfolder', () => {
  const s = handedBack(true);
  writeFileSync(join(s.wt, 'a.txt'), '2\n');
  const out = s.cli('handback', 'o/r#5', '--discard');
  assert.equal(out.status, 0, out.stderr);
  assert.equal(readFileSync(join(s.wt, 'a.txt'), 'utf8'), '1\n');
});

test('cli: handback stage: one no session provider can continue at is refused and releases nothing; a known one is recorded with the release', () => {
  const s = handedBack();
  // A job no session provider can continue: build is refused.
  assert.equal(s.cli('handback', 'o/r#5', '--stage', 'build').status, 1);
  assert.equal(s.released().length, 0);
  const out = s.cli('handback', 'o/r#5', '--stage', 'review');
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(s.released().map((e) => e.stage), ['review']);
});

test('cli: handback discard: --discard resets the worktree to the head origin holds, ends an unfinished rebase, and refuses together with --push', () => {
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
  // A rebase left at a conflict.
  s.git(s.wt, 'reset', '-q', '--hard');
  s.git(s.wt, 'checkout', '-q', '-b', 'other', s.first);
  writeFileSync(join(s.wt, 'a.txt'), '4\n');
  s.git(s.wt, 'commit', '-qam', 'c');
  assert.notEqual(spawnSync('git', ['-C', s.wt, '-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', 'rebase', 'feat/5-x']).status, 0);
  const rebase = join(s.wt, '.git', 'rebase-merge');
  assert.ok(existsSync(rebase));
  // A link in place of a state folder loses only itself.
  symlinkSync(victim, join(s.wt, '.git', 'rebase-apply'));
  const out = s.cli('handback', 'o/r#5', '--discard');
  assert.equal(out.status, 0, out.stderr);
  assert.equal(s.git(s.wt, 'rev-parse', 'HEAD'), s.first);
  assert.equal(readFileSync(join(s.wt, 'a.txt'), 'utf8'), '1\n');
  assert.deepEqual([existsSync(join(s.wt, 'new.txt')), existsSync(rebase)], [false, false]);
  assert.deepEqual(readdirSync(victim), ['precious.txt']);
  assert.equal(s.released().length, 1);
});

// A follow-up worker on pull request o/r#7 of issue o/r#5, of an extension's session provider with the capabilities given: calls() are the provider's calls but its
// capabilities, each with the text of its --note-file; poll() is one poll of the watcher, which reads no repository.
function told(can: { limit: boolean; note?: boolean }) {
  const { home, file, env, cli } = setup('{}');
  const log = join(home, 'calls.jsonl');
  writeFileSync(log, '');
  const session = installSessionProvider(`import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
const args = process.argv.slice(2), at = args.indexOf('--note-file'), stopped = ${JSON.stringify(home)} + '/stopped-' + args[1];
if (args[0] === 'capabilities') { console.log(JSON.stringify(${JSON.stringify({ permissionMode: true, plugins: false, worktreesBesideClone: false, terminalCommand: false, needsYou: false, link: false, account: false, ...can })})); process.exit(0); }
appendFileSync(${JSON.stringify(log)}, JSON.stringify([args[0], args[1], at < 0 ? null : readFileSync(args[at + 1], 'utf8')]) + '\\n');
if (args[0] === 'stop') writeFileSync(stopped, '');
console.log(JSON.stringify(args[0] === 'continue' ? { job: args[1] + '-next', worktree: '/w' } : args[0] === 'stop' ? { job: args[1], stopped: true } : { job: args[1], status: existsSync(stopped) ? 'stopped' : 'running', result: null }));
`, { env });
  writeFileSync(file, JSON.stringify({ maxWorkers: 2, session, workerPermissionMode: 'auto', models: { build: [{ agent: 'claude', model: 'opus', effort: 'high' }] }, watch: { repos: {} } }));
  const dir = join(home, 'state', 'cedarloom', 'watcher');
  mkdirSync(dir, { recursive: true });
  // A busy test machine holds no continue.
  writeFileSync(join(dir, 'host.json'), JSON.stringify({ memory: { reservePct: 0, minFreeMiB: 0, hardMinFreeMiB: 0 }, cpu: { holdPct: 100, hardPct: 100 }, load: { holdPerCore: 20, hardPerCore: 20 } }));
  writeFileSync(join(dir, 'jobs.json'), JSON.stringify([{ job: 'w', sessionProvider: session, repo: 'o/r', branch: 'feat/5-x', issue: 5, pr: 7, followUp: true, started: new Date().toISOString(), agent: 'claude', worktree: '/w' }]));
  const bin = join(home, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\ncase "$*" in "label list"*) echo '[]' ;; *defaultBranchRef*) echo '{"data":{"repository":{"defaultBranchRef":{"name":"main","target":{"oid":"${'d'.repeat(40)}","statusCheckRollup":{"state":"SUCCESS"}}},"f0":null,"f1":null,"f2":null,"f3":null}}}' ;; *) echo '[{"number":7,"headRefName":"feat/5-x","isCrossRepository":false}]' ;; esac\n`, { mode: 0o755 });
  const at = (path: string) => JSON.stringify(new URL(`../../packages/watcher/${path}`, import.meta.url).href);
  const poll = () => {
    const out = spawnSync(process.execPath, ['--input-type=module', '-e', `const { cycle } = await import(${at('src/poll/cycle.mts')}), { memory } = await import(${at('test/poll-memory.mts')}), { logAt } = await import(${at('src/common.mts')}); logAt('info'); await cycle(memory());`], { encoding: 'utf8', env: { ...env, PATH: `${bin}:${env['PATH']}` } });
    assert.equal(out.status, 0, out.stderr);
    return out.stdout;
  };
  const calls = (): [string, string, string | null][] => readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  return { cli, poll, calls, jobs: () => JSON.parse(readFileSync(join(dir, 'jobs.json'), 'utf8')) };
}
const quoted = (note: string) => new RegExp(`^## Note from the user\\n\\n[^>]+\\n\\n${note}$`);

test('cli: handback summary: the worker that goes on gets the summary of the handback in its brief, once', () => {
  const s = told({ limit: true, note: true });
  assert.equal(s.cli('take', 'o/r#5').status, 0);
  const out = s.cli('handback', 'o/r#5', '--stage', 'build', '--summary', 'kept the parser\nfixed a.txt');
  assert.equal(out.status, 0, out.stderr);
  const log = s.poll();
  const [first, ...more] = s.calls().filter(([name]) => name === 'continue');
  assert.deepEqual([first?.[1], more], ['w', []], log);
  assert.match(first?.[2] ?? '', quoted('> kept the parser\\n> fixed a.txt'));
  // A later handback without a summary gives the next worker no old one.
  assert.equal(s.cli('take', 'o/r#5').status, 0);
  assert.equal(s.cli('handback', 'o/r#5', '--stage', 'build').status, 0);
  s.poll();
  assert.deepEqual(s.calls().findLast(([name]) => name === 'continue'), ['continue', 'w-next', null]);
});

test('cli: tell: a worker stops and continues in its worktree with the note, two notes before a poll both reach it, and the history holds them', () => {
  const s = told({ limit: true, note: true });
  const out = s.cli('tell', 'o/r#5', 'use the old parser');
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /^o\/r#5: job w stopped; the watcher continues it in its worktree with your note\n/);
  assert.equal(s.cli('tell', 'o/r#5', '--job', 'w', '--', '--keep the flag').status, 0);
  // Another job of the task, a note without text and one with a control character stop nothing.
  assert.notEqual(s.cli('tell', 'o/r#5', 'x', '--job', 'other').status, 0);
  assert.equal(s.cli('tell', 'o/r#5', ' ').status, 2);
  assert.notEqual(s.cli('tell', 'o/r#5', 'x\u001b[2J').status, 0);
  const log = s.poll();
  const went = s.calls().filter(([name]) => name === 'continue');
  assert.deepEqual(went.map(([, job]) => job), ['w'], log);
  assert.match(went[0]?.[2] ?? '', quoted('> use the old parser\\n\\n> --keep the flag'));
  assert.ok(s.calls().findIndex(([name]) => name === 'stop') < s.calls().findIndex(([name]) => name === 'continue'));
  assert.deepEqual(s.jobs().map((j: { job: string; worktree: string }) => [j.job, j.worktree]), [['w-next', '/w']]);
  const history = JSON.parse(s.cli('history', '--json').stdout) as { command: string; target: string; outcome: string; note?: string }[];
  assert.deepEqual(history.filter((e) => e.command === 'tell' && e.outcome === 'ok').map((e) => [e.target, e.note]), [['o/r#5', '--keep the flag'], ['o/r#5', 'use the old parser']]);
});

test('cli: tell: a session provider that cannot continue a worker, or give it a note, refuses the note, says why and stops nothing', () => {
  for (const [can, why] of [[{ limit: false }, /cannot continue a worker: nothing stopped, no note sent/], [{ limit: true }, /cannot give a continued worker a note: nothing stopped, no note sent/]] as const) {
    const s = told(can);
    const out = s.cli('tell', 'o/r#5', 'use the old parser');
    assert.equal(out.status, 1, out.stdout);
    assert.match(out.stderr, why);
    assert.deepEqual(s.calls(), []);
  }
});
