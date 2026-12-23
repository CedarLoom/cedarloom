// The release check in git's own push step: each push runs for real in a shell with the environment a Claude Code session gives it, against
// bare repositories of a temporary folder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pushHookLines } from '@cedarloom/config/push-hook';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'guard-step-')));
const at = (...names: string[]) => join(root, ...names);
for (const dir of ['home', 'tmp', 'config/cedarloom', 'state', "else 'where' $x"]) mkdirSync(at(dir), { recursive: true });
const elsewhere = at("else 'where' $x");
// The home folder lies in the machine's temporary folder, so of the two only TMPDIR counts as one here.
const env: Record<string, string> = {
  PATH: process.env['PATH']!, HOME: at('home'), TMPDIR: at('tmp'), XDG_CONFIG_HOME: at('config'), XDG_STATE_HOME: at('state'),
  GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid', GITLAB_HOST: 'git.example.invalid',
};
const [, major, minor] = /(\d+)\.(\d+)/.exec(execFileSync('git', ['--version'], { encoding: 'utf8' })) ?? [];
const skip = process.platform === 'win32' || Number(major) < 3 && Number(minor) < 54 && 'git here runs no hook from its config';
const lines = pushHookLines(elsewhere, env);
const envFile = at('start.sh');
writeFileSync(envFile, `export CEDARLOOM_ACTIVE=1\n${lines}`);
const git = (dir: string, ...args: string[]) => execFileSync('git', ['-C', dir, ...args], { env, encoding: 'utf8' }).trim();
// A repository with a branch and the tag v9, whose origin is a bare repository in the folder of remotes.
let made = 0;
function repository(remotes = at('remotes')) {
  const name = `r${++made}`, remote = join(remotes, `${name}.git`), work = at('work', name);
  for (const dir of [remote, join(work, 'web', 'detect')]) mkdirSync(dir, { recursive: true });
  git(remote, 'init', '--quiet', '--bare');
  git(work, 'init', '--quiet', '-b', 'topic');
  git(work, 'commit', '--quiet', '--allow-empty', '-m', 'x');
  git(work, 'tag', '-a', 'v9', '-m', 'v9');
  git(work, 'remote', 'add', 'origin', remote);
  return { work, remote, refs: () => git(remote, 'for-each-ref', '--format=%(refname)') };
}
const run = (command: string) => spawnSync('/bin/bash', ['-c', `. ${envFile}\n${command}`], { cwd: elsewhere, env, encoding: 'utf8' });
const pushed = (command: string) => run(command).stderr;
const REFUSED = /CedarLoom guard refused a release/;

void test('push step: a branch push arrives, and every push of a tag is refused, also from a script', { skip }, () => {
  const { work, refs } = repository();
  const script = join(work, 'send.sh');
  const forms: [string, [string, string]?][] = [
    ['git push origin --tags'], ['git push origin topic --follow-tags'], ['git push --mirror origin'], ['git push origin v9'], ['git push origin refs/tags/v9'], ['git push origin tag v9'],
    ['git push origin topic:refs/tags/v8'], ["git push origin 'HEAD@{1 second ago}:refs/tags/v8'"], ['git push origin topic', ['push.followTags', 'true']], ['git push origin', ['remote.origin.push', 'refs/tags/*:refs/tags/*']],
  ];
  for (const [form, setting] of forms) {
    if (setting) git(work, 'config', ...setting);
    writeFileSync(script, `cd ${work}\n${form}\n`);
    for (const command of [`cd ${work}; (cd web && true); ${form}; cd web`, `sh ${script}`]) assert.match(pushed(command), REFUSED, command);
    if (setting) git(work, 'config', '--unset', setting[0]);
  }
  assert.equal(refs(), '');
  // Pushed without the check, a tag the remote has is not deleted, also where no tag of its name is here.
  git(work, 'push', '--quiet', 'origin', 'v9');
  git(work, 'tag', '-d', 'v9');
  assert.match(pushed(`cd ${work}; git push origin :v9`), REFUSED);
  assert.equal(run(`cd ${work}; git push origin topic`).status, 0);
  assert.equal(refs(), 'refs/heads/topic\nrefs/tags/v9');
});

void test('push step: where the check cannot run, no tag passes and a branch does', { skip }, () => {
  const { work, refs } = repository();
  const broken = at('broken.sh');
  writeFileSync(broken, lines.replace('guard/pre-push.mts', 'guard/gone.mts'));
  const push = (ref: string) => spawnSync('/bin/bash', ['-c', `. ${broken}\ncd ${work} && git push origin ${ref}`], { env, encoding: 'utf8' });
  assert.match(push('v9').stderr, /could not run, so nothing is pushed/);
  assert.equal(push('topic').status, 0);
  assert.equal(refs(), 'refs/heads/topic');
});

void test("push step: the repository's own hooks still run, and either refuses", { skip }, () => {
  for (const folder of ['.git/hooks', '.husky']) {
    const { work, remote, refs } = repository();
    mkdirSync(join(work, folder), { recursive: true });
    if (folder === '.husky') git(work, 'config', 'core.hooksPath', folder);
    const hook = (name: string, body: string) => { writeFileSync(join(work, folder, name), `#!/bin/sh\n${body}\n`); chmodSync(join(work, folder, name), 0o755); };
    hook('pre-commit', 'echo ran > committed');
    hook('pre-push', 'echo "$1 $2" > pushed; cat >> pushed');
    assert.equal(run(`cd ${work} && git commit --quiet --allow-empty -m y && git push --quiet origin topic`).status, 0);
    assert.ok(existsSync(join(work, 'committed')));
    assert.match(readFileSync(join(work, 'pushed'), 'utf8'), new RegExp(`^origin ${remote}\nrefs/heads/topic \\w+ refs/heads/topic 0+\n$`));
    hook('pre-push', 'exit 1');
    assert.notEqual(run(`cd ${work} && git push --quiet origin topic:other`).status, 0);
    assert.equal(refs(), 'refs/heads/topic');
    // The repository's config does not switch the check off.
    hook('pre-push', 'exit 0');
    for (const setting of ['hook.cedarloom.enabled', 'hook.pre-push.enabled']) git(work, 'config', setting, 'false');
    assert.match(pushed(`cd ${work} && git push origin v9`), REFUSED);
  }
});

void test('push step: a tag for a repository in the temporary folder passes, one for a repository elsewhere does not', { skip }, () => {
  const { work, remote, refs } = repository(at('tmp'));
  assert.equal(run(`cd ${work}; git push origin v9; git push file://${remote} v9:refs/tags/v8`).status, 0);
  assert.equal(refs(), 'refs/tags/v8\nrefs/tags/v9');
  // A link and a worktree there lead to a repository elsewhere, and TMPDIR of the command moves no folder.
  const outside = repository();
  symlinkSync(outside.remote, at('tmp/link.git'));
  git(outside.work, 'worktree', 'add', '--quiet', '--detach', at('tmp/tree'));
  for (const to of [at('tmp/link.git'), at('tmp/tree'), outside.remote]) assert.match(pushed(`export TMPDIR=${root}; git -C ${work} push ${to} v9:refs/tags/v7`), REFUSED, to);
  // Nor does one whose address leads out through a link before a .., though a repository of its name lies where the text leads.
  symlinkSync(join(outside.work, 'web'), at('tmp/web'));
  git(outside.work, 'init', '--quiet', '--bare', 'x.git');
  git(at('tmp'), 'init', '--quiet', '--bare', 'x.git');
  for (const to of [`${at('tmp')}/web/../x.git`, '../x.git']) assert.match(pushed(`cd ${at('tmp/web')}; git --git-dir=${work}/.git --work-tree=. push ${to} v9`), REFUSED, to);
  assert.equal(outside.refs(), '');
});

void test('push step: actions.release of the session and of the pushed repository decide by the tag, and the action log holds a refused push', { skip }, () => {
  const config = at('config/cedarloom/cedarloom.json');
  writeFileSync(config, JSON.stringify({ needsHuman: 'never', actions: { release: { routine: 'allow', elevated: 'allow', critical: 'allow', allow: [{ tag: 'v9' }] } } }));
  const state = at('state/cedarloom/watcher');
  mkdirSync(state, { recursive: true });
  const logged = () => readdirSync(state).filter((n) => n.startsWith('actions-')).flatMap((n) => readFileSync(join(state, n), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { action: string; refused: boolean; command: string }));
  const { work, refs } = repository();
  git(work, 'tag', 'w1');
  const before = logged().length;
  assert.equal(run(`cd ${work}; git push origin v9`).status, 0);
  assert.match(pushed(`cd ${work}; git push origin w1`), REFUSED);
  assert.equal(refs(), 'refs/tags/v9');
  assert.deepEqual(logged().map((l) => [l.action, l.refused, l.command]).slice(before), [['release', true, 'git push refs/tags/w1']]);
  // Either folder's config may be stricter.
  const session = join(elsewhere, 'cedarloom.json');
  writeFileSync(session, JSON.stringify({ actions: { release: { critical: 'ask' } } }));
  const other = repository();
  assert.match(pushed(`cd ${other.work} && git push origin v9`), REFUSED);
  rmSync(session);
  const strict = repository();
  writeFileSync(join(strict.work, 'cedarloom.json'), JSON.stringify({ actions: { release: { critical: 'ask' } } }));
  assert.match(pushed(`cd ${strict.work} && git push origin v9`), REFUSED);
  // The config of a repository on a host of the user's own, which the environment names, though the command sets another.
  const hosted = repository();
  git(hosted.work, 'remote', 'set-url', 'origin', 'https://git.example.invalid/group/app.git');
  git(hosted.work, 'remote', 'set-url', '--push', 'origin', hosted.remote);
  writeFileSync(config, JSON.stringify({ features: { guard: false }, repos: { 'group/app': { features: { guard: true } } } }));
  assert.match(pushed(`export GITLAB_HOST=; cd ${hosted.work} && git push origin v9`), REFUSED);
  // A config that cannot be read passes no tag.
  appendFileSync(config, 'x');
  assert.match(pushed(`cd ${work} && git push origin v9:refs/tags/v7`), REFUSED);
});
