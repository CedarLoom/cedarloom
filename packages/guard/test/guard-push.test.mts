// A git push the guard cannot tell from a tag's. The commands are judged, never run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decideHook } from './guard-helper.mts';

function repository() {
  const folder = mkdtempSync(join(tmpdir(), 'guard-tags-'));
  execFileSync('git', ['init', '--quiet', folder]);
  return folder;
}
const config = mkdtempSync(join(tmpdir(), 'guard-push-config-'));
const decide = (cwd: string, command: string, env: NodeJS.ProcessEnv = { XDG_CONFIG_HOME: config, XDG_STATE_HOME: config }, tool = 'Bash') => decideHook(JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: tool, cwd, tool_input: { command } }), { env });
const RELEASE = /refused a release: /;
const UNSURE = /refused a push it cannot read: .*cannot tell whether this is a branch or a tag; push it as one command of its own/s;

const session = repository();
// Another repository, with folders the session's has not.
const work = repository();
mkdirSync(join(work, 'web', 'detect'), { recursive: true });

test('guard push: a push the guard cannot tell is not called a release, and the message says what to do', async () => {
  const unsure = [
    'cd "$NOWHERE" && git push origin main',
    `cd ${work}; (cd web && typos); git push -q -u origin "$BRANCH" 2>&1 | tail -2; cd nowhere`,
    `cd ${work}; cd web/detect; git push`,
    `cd ${work} && git fetch --tags && git push origin main`,
    'git config remote.origin.push x; git push origin main',
    'git push /nonexistent/remote.git --delete topic',
  ];
  for (const command of unsure) assert.match(await decide(session, command) ?? '', UNSURE, command);
  // A tag it can name is one all the same.
  assert.match(await decide(session, 'cd "$NOWHERE" && git push origin refs/tags/v1.0.0') ?? '', RELEASE);
  // autonomy.actions.release passes it as a release, but not while a list says which tags.
  const passing = (release: unknown) => {
    const home = mkdtempSync(join(tmpdir(), 'guard-push-config-'));
    mkdirSync(join(home, 'cedarloom'));
    writeFileSync(join(home, 'cedarloom', 'cedarloom.json'), JSON.stringify({ autonomy: { level: 'full', actions: { release } } }));
    return { XDG_CONFIG_HOME: home, XDG_STATE_HOME: home };
  };
  const [allowed, listed] = [passing('allow'), passing({ answer: 'allow', allow: [{ tag: 'v*' }] })];
  for (const command of unsure) {
    assert.equal(await decide(session, command, allowed), null, command);
    assert.match(await decide(session, command, listed) ?? '', UNSURE, command);
  }
});

test('guard push: a folder whose name holds a quote, and cd calls up and down, are read where the shell goes', async () => {
  const start = repository();
  for (const name of ["it's", 'its', 'sub']) mkdirSync(join(start, name));
  const git = (...args: string[]) => execFileSync('git', ['-C', join(start, "it's"), '-c', 'user.name=a', '-c', 'user.email=a@example.com', ...args]);
  git('init', '--quiet');
  git('commit', '--quiet', '--allow-empty', '-m', 'a');
  git('tag', '-a', '-m', 'a', 'v1.0.0');
  for (const command of ['cd "it\'s" && git push origin v1.0.0', 'git -C "it\'s" push origin v1.0.0']) assert.match(await decide(start, command) ?? '', RELEASE, command);
  assert.equal(await decide(start, 'cd sub; cd ..; cd sub; cd ..; cd sub; cd ..; ls'), null);
});

test('guard push: where the host\'s shell keeps its folder, a bare name that is no branch of the session\'s repository may be a tag', async () => {
  const git = (...args: string[]) => execFileSync('git', ['-C', session, '-c', 'user.name=a', '-c', 'user.email=a@example.com', ...args]);
  git('commit', '--quiet', '--allow-empty', '-m', 'a');
  git('branch', 'topic');
  const kept = { XDG_CONFIG_HOME: config, XDG_STATE_HOME: config, CEDARLOOM_SHELL_FOLDER: 'kept' };
  for (const command of ['git push origin v1.0.0', 'cd ~ && cd - && git push origin v1.0.0', 'git push origin v1.0.0:topic', 'git push -f origin HEAD:v1.0.0', 'git push origin +HEAD:v1.0.0', 'git push origin v1.0.0; git branch v1.0.0', 'git branch v1.0.0 nowhere; git push origin v1.0.0', 'git branch --list v1.0.0 && git push origin v1.0.0', 'true || git branch v1.0.0 && git push origin v1.0.0', '! git branch v1.0.0 nowhere && git push origin v1.0.0', 'if false; then git branch v1.0.0; fi && git push origin v1.0.0', 'git branch v1.0.0 nowhere; A=1 && git push origin v1.0.0', 'git branch v1.0.0 nowhere; # a &&\ngit push origin v1.0.0', 'git branch v1.0.0 nowhere && git push; git push origin v1.0.0', 'git branch v1.0.0 nowhere && git push; env git push origin v1.0.0', 'git branch v1.0.0 && git push origin --delete v1.0.0', 'git branch v1.0.0 nowhere && git push; bash <<\'EOT\'\ngit push origin v1.0.0\nEOT', 'git branch v1.0.0 nowhere && git push; Git push origin v1.0.0', 'git branch v1.0.0 nowhere && git push; cat <<\'EOT\' 2>&1 | sh\ngit push origin v1.0.0\nEOT', 'git branch v1.0.0 && cd .. && git push origin v1.0.0', 'git branch v1.0.0 && git -C .. push origin v1.0.0', 'git branch v1.0.0 && git branch -D v1.0.0 && git push origin v1.0.0', 'git switch --help -c v1.0.0 && git push origin v1.0.0', 'git branch v1.0.0 nowhere && git push || git push origin v1.0.0', `cd ${session}\npushd >/dev/null\ngit push origin v1.0.0`]) assert.match(await decide(session, command, kept) ?? '', UNSURE, command);
  for (const command of ['git push', 'git push -u origin topic', 'git push origin HEAD', 'git push origin HEAD:refs/heads/new', 'git push origin HEAD:new', 'git switch -c feat/a && git push -u origin feat/a', 'git checkout -q -b new && git commit --allow-empty -m "a; b" && git push -u origin new 2>&1 | tail -1', 'git checkout -b new && git add -A && git commit -m "$(cat <<\'EOF\'\nfeat: a push\n\nb; c\nEOF\n)" && git push -u origin new && gh pr create --body "$(date)"', ...[' || echo "push failed"', '; echo "push done"', '; printf "exit %s, push" "$?"', '; echo "exit $?"', '; rm -f "$TMPDIR/a"', '; ls "$X" | grep "git push"', '; git stash push', ' && cd .. && npm test', ' && git -C .. log -1'].map((after) => `git checkout -b new && git push -u origin new${after}`), ...['cd "$(git rev-parse --show-toplevel)" && ', '[ -n "$X" ] && ', 'node --test test/push.test.mjs && ', 'sed -i "" "s/a/b/" src/git-push.mts && ', 'cat > a.md <<\'EOF\'\nRun git push.\nEOF\n'].map((before) => `${before}git checkout -b new && git push -u origin new`), 'git branch -M trunk && git push -u origin trunk', 'git push origin topic~1:topic', `git push origin ${'a'.repeat(40)}:topic`, `cd ${session} && git push origin v1.0.0`, `git -C ${session} push origin v1.0.0`]) assert.equal(await decide(session, command, kept), null, command);
  assert.equal(await decide(session, 'git push origin v1.0.0'), null);
});

test('guard push: each command reads the settings of its repository anew', async () => {
  const changed = repository();
  assert.equal(await decide(changed, 'git push origin main'), null);
  execFileSync('git', ['-C', changed, 'config', 'push.followTags', 'true']);
  assert.match(await decide(changed, 'git push origin main') ?? '', RELEASE);
});

test('guard push: in a plain line each push is judged as a command of its own in the folders it may run in', async () => {
  // A repository with the tag v1.0.0 and a folder sub, and one without the tag, where the lines start.
  const tagged = repository(), start = repository();
  const git = (folder: string, ...args: string[]) => execFileSync('git', ['-C', folder, '-c', 'user.name=a', '-c', 'user.email=a@example.com', ...args]);
  for (const folder of [tagged, start]) git(folder, 'commit', '--quiet', '--allow-empty', '-m', 'a');
  git(tagged, 'tag', '-a', '-m', 'a', 'v1.0.0');
  for (const folder of [tagged, start]) mkdirSync(join(folder, 'sub'));
  const push = 'git push origin v1.0.0';
  assert.equal(await decide(start, push), null);
  assert.match(await decide(tagged, push) ?? '', RELEASE);

  // Each push of these runs in start alone, or in a folder where it passes too.
  for (const line of [
    `cd ${work}; (cd web && typos); git push -q -u origin feature/hover-save 2>&1 | tail -2`,
    `cd ${work}; git push 2>&1 | tail -1; git fetch -q; cd web/detect; npm test`,
    `${push}; cd ${tagged}; npm test`,
    `${push} && cd ${tagged} && npm test`,
    `(cd ${tagged} && npm test) && ${push}`,
    `(cd ${tagged}; (cd sub && ls) | tail -1) >/dev/null; ${push}`,
    `cd ${tagged} && cd ${start} && ${push}`,
    `cd sub && ${push} || echo "failed: see above"; cd '${tagged}'`,
  ]) assert.equal(await decide(start, line), null, line);
  // One push of each of these may run in tagged.
  for (const line of [
    `cd ${tagged}; ${push}`,
    `cd ${tagged} && ${push}`,
    `cd ${tagged}; cd ${start}; ${push}`,
    `cd ${tagged} && cd ${start}; ${push}`,
    `cd ${tagged} && cd ${start} || ${push}`,
    `true || cd ${tagged} && ${push}`,
    `cd ${tagged} && true || cd ${start} && ${push}`,
    `${push}; cd ${tagged}; ${push}`,
    `(cd ${start}); cd ${tagged} && (cd sub); ${push}`,
    `git push origin main; git -C ${tagged} push origin v1.0.0`,
    `cd sub && git -C ${tagged} push origin v1.0.0; cd ${start}`,
    // A program before the push may change what a folder holds.
    `cd ${tagged} && cd ${start} && npm test && ${push}`,
    `cd ${tagged} && cd ${start} && (npm test) && ${push}`,
    `cd ${tagged} && cd ${start} && ${push} | tail -1`,
    `cd ${tagged} && cd ${start} && git push origin main && ${push}`,
  ]) assert.match(await decide(start, line) ?? '', RELEASE, line);
  // A release is one in every line, wherever it runs.
  for (const release of ['--tags', '--follow-tags', '--mirror', 'refs/tags/v2.0.0', 'tag v2.0.0', 'HEAD:refs/tags/v2.0.0']) for (const line of [`git push origin ${release}; cd ${tagged}`, `(cd sub && ls); git push origin ${release} 2>&1 | tail -1`]) assert.match(await decide(start, line) ?? '', RELEASE, line);
  // A command that may make the tag first leaves the push unsure.
  assert.match(await decide(start, `git fetch --tags; ${push}; cd ${tagged}`) ?? '', UNSURE);
});

test('guard push: the words a function or set hands to a push are read in their place', async () => {
  const start = repository();
  for (const line of ['p() { git push origin "$1"; }; p refs/tags/v1.0.0', 'p() { git push origin "$@"; }; p --tags', 'p() { local t=$2; git push origin "$t"; }; q() { p a "$1"; }; q refs/tags/v1.0.0', 'set -- refs/tags/v1.0.0; git push origin "$1"']) assert.match(await decide(start, line) ?? '', RELEASE, line);
  for (const line of ['p() { git push origin "$1"; }; p topic', 'p() { git push origin "$1"; }; q() { echo "$1"; }; q refs/tags/v1.0.0; p topic', 'p() { git commit -m "$1"; shift; git push origin "$@"; }; p "docs: --tags" topic']) assert.equal(await decide(start, line), null, line);
});

test('guard push: a line that is not plain counts every folder it names', async () => {
  const tagged = repository(), start = repository();
  execFileSync('git', ['-C', tagged, '-c', 'user.name=a', '-c', 'user.email=a@example.com', 'commit', '--quiet', '--allow-empty', '-m', 'a']);
  execFileSync('git', ['-C', tagged, '-c', 'user.name=a', '-c', 'user.email=a@example.com', 'tag', '-a', '-m', 'a', 'v1.0.0']);
  const push = 'git push origin v1.0.0', cd = `cd ${tagged}`;
  assert.equal(await decide(start, `${push}; ${cd}`), null);
  for (const line of [
    `for i in 1 2; do ${push}; ${cd}; done`,
    `while true; do ${push}; ${cd}; done`,
    `if true; then ${push}; fi; ${cd}`,
    `{ ${push}; }; ${cd}`,
    `(${push}); ${cd}`,
    `f() { ${push}; }; ${cd}; f`,
    `alias x=ls; ${push}; ${cd}`,
    `eval '${push}'; ${cd}`,
    `source ./env.sh; ${push}; ${cd}`,
    `trap ls EXIT; ${push}; ${cd}`,
    `sh -c '${push}'; ${cd}`,
    `env ${push}; ${cd}`,
    `A=1 ${push}; ${cd}`,
    `A=1; ${push}; ${cd}`,
    `export A=1; ${push}; ${cd}`,
    `${push}; echo "$(date)"; ${cd}`,
    `${push} & ${cd}`,
    `${push} > out.txt; ${cd}`,
    `${push}\n${cd}`,
    `${push}; ${cd} | cat`,
    `${push}; pushd ${tagged}`,
    `${push}; env -C ${tagged} ls`,
    `${push}; ./run.sh; ${cd}`,
    `${push}; Make all; ${cd}`,
    `${push}; echo "${push}"; ${cd}`,
    `${push}; bash run.sh; ${cd}`,
    `${push}; nice ls; ${cd}`,
    `${push}; echo 'a "b"'; ${cd}`,
    `${push}; ls | xargs ls; ${cd}`,
    `${push}; ls 3>/dev/null; ${cd}`,
    `${push}; ls &>/dev/null; ${cd}`,
    `echo a | ${cd}; ${push}`,
  ]) assert.match(await decide(start, line) ?? '', /refused a (?:release|push it cannot read): /, line);
  // The session's folder counts where a .. leads out of it.
  assert.match(await decide(tagged, `cd .. && ${push}`) ?? '', RELEASE);
  // PowerShell's brackets start no subshell.
  assert.equal(await decide(start, `(${cd}); ${push}`), null);
  assert.match(await decide(start, `(${cd}); ${push}`, undefined, 'PowerShell') ?? '', RELEASE);
  assert.match(await decide(start, `(${cd}); ${push}`, { XDG_CONFIG_HOME: config, XDG_STATE_HOME: config, SHELL: '/usr/local/bin/pwsh' }) ?? '', RELEASE);
});

test('guard push: a push the guard cannot tell passes to a literal local path outside every watched checkout', async () => {
  const home = mkdtempSync(join(tmpdir(), 'guard-push-config-')), start = repository(), top = mkdtempSync(join(tmpdir(), 'guard-local-'));
  mkdirSync(join(home, 'cedarloom'));
  writeFileSync(join(home, 'cedarloom', 'cedarloom.json'), JSON.stringify({ repos: { 'o/r': { workMode: 'maintain' } } }));
  const env = { XDG_CONFIG_HOME: home, XDG_STATE_HOME: home }, bare = join(top, 'bare.git'), fresh = join(top, 'fresh.git');
  execFileSync('git', ['init', '--quiet', '--bare', bare]);
  const checkout = (repo: string) => { const folder = repository(); execFileSync('git', ['-C', folder, 'remote', 'add', 'origin', `https://github.com/${repo}.git`]); return folder; };
  const [watched, other] = [checkout('o/r'), checkout('p/q')];
  execFileSync('git', ['init', '--quiet', '--bare', join(watched, 'inner.git')]);
  symlinkSync(watched, join(top, 'link'));
  for (const command of [
    `git fetch --tags && git push ${bare} main`, `cd "$NOWHERE" && git push -q ${bare} HEAD:main`, `git fetch --tags && git push ${other} main`,
    `git init -q --bare ${fresh} && git init -q ${top}/w && cd ${top}/w && git push ${fresh} main`, `cd ${top} && git init -q --bare fresh.git && git -C ${top}/w push ${fresh} main`,
  ]) assert.equal(await decide(start, command, env), null, command);
  for (const command of [
    'git push origin main', 'git push "$REMOTE" main', 'git push "$T/bare.git" main', 'git push ../bare.git main', `git push ${watched} main`, `git push ${watched}/inner.git main`, `git push ${top}/link main`, `git push ${fresh} main`,
    `git worktree add ${fresh}; git push ${fresh} main`, `git config url.https://github.com/.insteadOf ${top}/; git push ${bare} main`,
  ]) assert.match(await decide(start, `git fetch --tags; ${command}`, env) ?? '', UNSURE, command);
  // A tag it can name stays a release, a config it cannot read watches every repository, and a setting may lead the path elsewhere.
  assert.match(await decide(start, `git push ${bare} refs/tags/v1.0.0`, env) ?? '', RELEASE);
  const broken = mkdtempSync(join(tmpdir(), 'guard-push-config-'));
  mkdirSync(join(broken, 'cedarloom'));
  writeFileSync(join(broken, 'cedarloom', 'cedarloom.json'), '{');
  assert.match(await decide(start, `git fetch --tags && git push ${other} main`, { XDG_CONFIG_HOME: broken, XDG_STATE_HOME: broken }) ?? '', UNSURE);
  execFileSync('git', ['-C', start, 'config', 'url.https://github.com/.pushInsteadOf', `${top}/`]);
  assert.match(await decide(start, `git fetch --tags && git push ${bare} main`, env) ?? '', UNSURE);
});

test('guard push: a push goes to origin, its owner, a watched repository, the only remote or a path of this machine, and is refused elsewhere', async () => {
  const home = mkdtempSync(join(tmpdir(), 'guard-push-config-')), start = repository();
  mkdirSync(join(home, 'cedarloom'));
  writeFileSync(join(home, 'cedarloom', 'cedarloom.json'), JSON.stringify({ repos: { 'w/r': { workMode: 'maintain' } } }));
  const env = { XDG_CONFIG_HOME: home, XDG_STATE_HOME: home };
  const git = (folder: string, ...args: string[]) => execFileSync('git', ['-C', folder, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { stdio: 'ignore' });
  git(start, 'checkout', '-q', '-b', 'main');
  git(start, 'commit', '-q', '--allow-empty', '-m', 'init');
  for (const [name, url] of [['origin', 'git@github.com:o/r.git'], ['advisory', 'https://github.com/O/r-private.git'], ['fork', 'https://github.com/p/r.git']] as const) git(start, 'remote', 'add', name, url);
  for (const command of ['git push', 'git push -u origin HEAD', 'git push advisory HEAD', 'git push https://github.com/w/r.git HEAD', 'git push ../copy.git HEAD', 'git push /srv/copy.git HEAD']) assert.equal(await decide(start, command, env), null, command);
  const elsewhere = ['git push fork HEAD', 'git push --repo=fork', 'git push https://github.com/p/r.git HEAD', 'git push https://gitlab.com/o/r.git HEAD', 'git push https://example.com/o/r.git HEAD', 'git push "$REMOTE" HEAD', 'git remote add new https://github.com/p/q.git && git push new HEAD'];
  for (const command of elsewhere) assert.match(await decide(start, command, env) ?? '', /\[git-push-elsewhere\]$/, command);
  git(start, 'config', 'branch.main.pushRemote', 'fork');
  assert.match(await decide(start, 'git push', env) ?? '', /\[git-push-elsewhere\]$/);
  const single = repository();
  git(single, 'remote', 'add', 'upstream', 'https://github.com/p/q.git');
  assert.equal(await decide(single, 'git push upstream HEAD', env), null);
});
