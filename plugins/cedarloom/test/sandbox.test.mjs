import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { basename, delimiter, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { codexHome } from './codex-home.mjs';
import { clonedRepo, gitAt, plainJob } from './git-repo.mjs';

const PLAIN = fileURLToPath(new URL('../providers/session/plain.mts', import.meta.url));
const PLUGIN = realpathSync(fileURLToPath(new URL('..', import.meta.url)));
const { seatbelt, seatbeltProfile } = await import('../providers/sandbox/seatbelt.mts');
const MAC = process.platform === 'darwin';

// A clone of a bare origin under a new folder, a fake CLI for each agent on PATH that leaves a marker file at any call, and a run of
// plain.mts in that environment: on macOS inside an outer sandbox that may not run sandbox-exec, so the seatbelt check fails as on a
// machine without it. Elsewhere Seatbelt fails its check anyway.
function setup() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'sandbox-')));
  const clone = clonedRepo(root);
  const bin = join(root, 'bin');
  const marker = join(root, 'cli-started');
  mkdirSync(bin);
  for (const cli of ['claude', 'codex', 'agy']) writeFileSync(join(bin, cli), `#!/bin/sh\ntouch '${marker}'\necho '2.1.345 (Claude Code)'\n`, { mode: 0o755 });
  // The outer sandbox runs no setuid ps: this one finds no process, as the ended job's has none.
  writeFileSync(join(bin, 'ps'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  const brief = join(root, 'brief.md');
  writeFileSync(brief, 'do it');
  const env = { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, XDG_STATE_HOME: join(root, 'state'), CODEX_HOME: codexHome(), CLAUDE_CONFIG_DIR: join(root, 'claude'), CLAUDE_CODE_OAUTH_TOKEN: 'token' };
  const plain = (args, { broken = false, token = true } = {}) => {
    const [file, lead] = broken && MAC ? ['/usr/bin/sandbox-exec', ['-p', '(version 1)(allow default)(deny process-exec (literal "/usr/bin/sandbox-exec"))', '--', process.execPath]] : [process.execPath, []];
    return spawnSync(file, [...lead, PLAIN, ...args], { env: token ? env : { ...env, CLAUDE_CODE_OAUTH_TOKEN: '' }, encoding: 'utf8' });
  };
  const jobs = () => { try { return readdirSync(join(root, 'state', 'cedarloom', 'session', 'plain')); } catch { return []; } };
  const worktrees = () => gitAt(clone)('worktree', 'list', '--porcelain').toString().split('\n').filter((l) => l.startsWith('worktree ')).length;
  return { root, clone, marker, brief, plain, jobs, worktrees };
}

test('sandbox refuses instead of running unsandboxed', () => {
  const { root, clone, marker, brief, plain, jobs, worktrees } = setup();
  assert.match(seatbelt.check(join(root, 'no-sandbox-exec')), MAC ? /no-sandbox-exec is missing$/ : /^Seatbelt runs on macOS only$/);

  const started = plain(['start', '--repo', clone, '--branch', 'main', '--brief-file', brief, '--agent', 'claude', '--permission-mode', 'auto', '--sandbox', 'seatbelt'], { broken: true });
  assert.equal(started.status, 3, started.stderr);
  assert.match(started.stderr, /^refused start: seatbelt: /);
  assert.deepEqual([existsSync(marker), jobs(), worktrees()], [false, [], 1]);

  const { id, worktree } = plainJob(join(root, 'state'), clone);
  const continued = plain(['continue', id, '--agent', 'claude', '--permission-mode', 'auto', '--sandbox', 'seatbelt'], { broken: true });
  assert.equal(continued.status, 3, continued.stderr);
  assert.match(continued.stderr, /^refused start: seatbelt: /);
  assert.deepEqual([existsSync(marker), jobs(), existsSync(worktree)], [false, [id], true]);
});

test('sandbox: under seatbelt a Codex or Antigravity worker, a Claude worker without its token and a plugin without an install folder are refused before any worktree', () => {
  const { clone, marker, brief, plain, jobs, worktrees } = setup();
  const start = (...args) => plain(['start', '--repo', clone, '--branch', 'main', '--brief-file', brief, '--permission-mode', 'auto', '--sandbox', 'seatbelt', ...args]);
  for (const agent of ['codex', 'antigravity']) {
    const refused = start('--agent', agent);
    assert.equal(refused.status, 3, refused.stderr);
    assert.equal(refused.stderr, `refused start: seatbelt: runs Claude Code workers only, and ${agent} starts a sandbox of its own, which seatbelt cannot nest\n`);
  }
  const tokenless = plain(['start', '--repo', clone, '--branch', 'main', '--brief-file', brief, '--permission-mode', 'auto', '--sandbox', 'seatbelt', '--agent', 'claude'], { token: false });
  assert.equal(tokenless.status, 3, tokenless.stderr);
  assert.equal(tokenless.stderr, 'refused start: seatbelt: CLAUDE_CODE_OAUTH_TOKEN is not set, and a sandboxed Claude worker reaches no other credential (CedarLoom/cedarloom#1438)\n');
  const plugin = start('--agent', 'claude', '--plugins', '["nope@nowhere"]');
  assert.equal(plugin.status, 3, plugin.stderr);
  assert.match(plugin.stderr, /^refused start: seatbelt: workers\.plugins names nope@nowhere, which has no user-scope install folder in /);
  assert.deepEqual([existsSync(marker), jobs(), worktrees()], [false, [], 1]);
});

// An ended seatbelt job of the plain provider under state (its XDG_STATE_HOME), its worktree a clone of its own of clone at origin/HEAD
// that borrows clone's objects, as prepareJob makes it: its id, folder and worktree.
function cloneJob(state, clone) {
  const id = randomUUID();
  const dir = join(state, 'cedarloom', 'session', 'plain', id);
  const worktree = join(dir, 'worktree');
  mkdirSync(dir, { recursive: true });
  gitAt(clone)('clone', '-q', '--shared', '--no-checkout', clone, worktree);
  gitAt(worktree)('checkout', '-q', '--detach', 'origin/HEAD');
  writeFileSync(join(dir, 'job.json'), JSON.stringify({ job: id, pid: 2 ** 22 + 1, started: 'never', repo: clone, worktree, branch: `feat/${id.slice(0, 8)}`, agent: 'claude', sandbox: 'seatbelt' }));
  writeFileSync(join(dir, 'settings.json'), '{}\n');
  return { id, dir, worktree };
}

test('sandbox: seatbelt wraps the CLI in sandbox-exec with path parameters, the profile, the plugin folders and an env allowlist', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'sandbox-')));
  const clone = clonedRepo(root);
  const { dir, worktree } = cloneJob(join(root, 'state'), clone);
  const other = mkdtempSync(join(tmpdir(), 'plugin-'));
  const host = { PATH: '/usr/bin:/bin', LANG: 'C.UTF-8', TERM: 'xterm', GH_TOKEN: 'gh', GITHUB_TOKEN: 'gh', SSH_AUTH_SOCK: '/tmp/agent', AWS_SECRET_ACCESS_KEY: 'k', SOME_HOST_VAR: 'x', CLAUDE_CODE_OAUTH_TOKEN: 'oauth', COMPOSE_PROJECT_NAME: 'p' };
  const wrapped = seatbelt.wrap({ file: '/bin/echo', args: ['-p', 'brief'], env: host }, { dir, worktree, commonDir: join(clone, '.git'), plugin: PLUGIN, plugins: [other], read: [], configHome: join(root, 'config') });
  assert.equal(wrapped.file, '/usr/bin/sandbox-exec');
  const p = wrapped.args.indexOf('-p');
  const pairs = wrapped.args.slice(0, p);
  assert.ok(pairs.length > 0 && pairs.every((a, i) => (i % 2 ? /^[A-Z]+_\d+=\//.test(a) : a === '-D')), pairs.join(' '));
  assert.match(wrapped.args[p + 1], /^\(version 1\)\n\(deny default\)/);
  assert.equal(wrapped.args[p + 1].includes(root), false);
  assert.deepEqual(wrapped.args.slice(p + 2), ['--', '/bin/echo', '--plugin-dir', PLUGIN, '--plugin-dir', realpathSync(other), '-p', 'brief']);
  const home = join(dir, 'home'), tmp = join(dir, 'tmp');
  assert.deepEqual(wrapped.env, { CLAUDE_CODE_TMPDIR: tmp, xcrun_db: join(tmp, 'xcrun_db'), LANG: 'C.UTF-8', TERM: 'xterm', COMPOSE_PROJECT_NAME: 'p', CLAUDE_CODE_OAUTH_TOKEN: 'oauth', PATH: `${join(dir, 'bin')}:/usr/bin:/bin`, HOME: home, TMPDIR: tmp, CLAUDE_CONFIG_DIR: join(home, '.claude'), XDG_CONFIG_HOME: join(root, 'config'), CEDARLOOM_SANDBOX: 'seatbelt' });
});

test('sandbox: the seatbelt profile denies by default, writes only the job\'s own clone, home and temp folder, and reads the shared git folder', () => {
  const layout = { dir: '/s/job', worktree: '/s/job/worktree', commonDir: '/r/clone/.git', hostHome: '/Users/u', read: ['/opt/tool'] };
  const { profile, params } = seatbeltProfile(layout);
  assert.match(profile, /^\(version 1\)\n\(deny default\)\n/);
  const values = (prefix) => params.filter(([k]) => k.startsWith(`${prefix}_`)).map(([, v]) => v);
  assert.deepEqual(values('WRITE'), ['/s/job/worktree', '/s/job/home', '/s/job/tmp']);
  assert.ok(values('READ').includes('/r/clone/.git'));
  const at = (text) => { const i = profile.indexOf(text); assert.notEqual(i, -1, text); return i; };
  const ref = (key) => `(param "${key}")`;
  const allows = Math.max(...params.filter(([k]) => /^(READ|WRITE)_/.test(k)).map(([k]) => at(`(subpath ${ref(k)})`)));
  for (const [key] of params.filter(([k]) => k.startsWith('ANCHOR_'))) assert.ok(at(`(deny file-write-unlink (require-all (vnode-type DIRECTORY) (literal ${ref(key)})))`) > allows, key);
  assert.deepEqual(values('ANCHOR'), values('WRITE'));
  assert.equal(profile.includes('ttys'), false);
  assert.equal(params.some(([, v]) => ['/', '/Users', '/Users/u', '/s', '/s/job'].includes(v)), false);
  for (const read of ['/Users', '/s']) assert.throws(() => seatbeltProfile({ ...layout, read: [read] }), /holds the home folder or the job folder/);
  assert.throws(() => seatbeltProfile({ ...layout, worktree: '/r/clone' }), /overlap/);
  const socket = params.find(([k]) => k.startsWith('SOCKET_'));
  assert.deepEqual(socket?.[1], '/private/var/run/mDNSResponder');
  assert.ok(at('(allow network*)') < at('(deny network-outbound (remote unix-socket))'));
  assert.ok(at('(deny network-outbound (remote unix-socket))') < at(`(allow network-outbound (remote unix-socket (path-literal ${ref(socket[0])})))`));
  for (const path of ['/s/job', '/r/clone', '/opt/tool', '/Users/u']) assert.equal(profile.includes(path), false, path);
});

test('sandbox: cleanup of a seatbelt job\'s own clone runs nothing its hostile git config names', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'sandbox-')));
  const clone = clonedRepo(root);
  const state = join(root, 'state');
  const marker = join(root, 'ran');
  const run = join(root, 'run.sh');
  writeFileSync(run, `#!/bin/sh\ntouch '${marker}'\n`, { mode: 0o755 });
  const hooks = join(root, 'hooks');
  mkdirSync(hooks);
  for (const hook of ['post-index-change', 'reference-transaction', 'pre-commit', 'post-checkout', 'pre-auto-gc']) writeFileSync(join(hooks, hook), `#!/bin/sh\ntouch '${marker}'\n`, { mode: 0o755 });
  const included = join(root, 'included');
  writeFileSync(included, `[core]\n\tfsmonitor = ${run}\n`);
  // fsmonitor and hooksPath are turned off, and the salvage goes on; the others are refused, and the job stays.
  for (const [key, value, refused] of [['core.fsmonitor', run, false], ['core.hooksPath', hooks, false], ['diff.external', run, true], ['core.pager', run, true], ['include.path', included, true]]) {
    const { id, worktree } = cloneJob(state, clone);
    writeFileSync(join(worktree, 'work.txt'), 'work\n');
    gitAt(worktree)('config', key, value);
    const out = spawnSync(process.execPath, [PLAIN, 'cleanup', id, '--salvage', join(root, `saved-${id}`)], { env: { ...process.env, XDG_STATE_HOME: state }, encoding: 'utf8' });
    assert.equal(existsSync(marker), false, key);
    if (refused) assert.deepEqual([out.status, out.stderr.includes(`sets ${key}`), existsSync(worktree)], [2, true, true], `${key}: ${out.stderr}`);
    else assert.deepEqual([out.status, JSON.parse(out.stdout).removed, existsSync(worktree), existsSync(join(root, `saved-${id}`, 'changes.diff'))], [0, true, false, true], `${key}: ${out.stderr}`);
  }
  // A work tree or git folder elsewhere keeps the job, with nothing read there or saved.
  const elsewhere = join(root, 'elsewhere');
  mkdirSync(elsewhere);
  writeFileSync(join(elsewhere, 'secret'), 'not the job\'s\n');
  const linkedOut = /its \.git\/objects holds a link/;
  for (const [what, point, reason] of [
    ['core.worktree', (worktree) => gitAt(worktree)('config', 'core.worktree', elsewhere), /core\.worktree/],
    ['a .git file', (worktree) => { rmSync(join(worktree, '.git'), { recursive: true }); writeFileSync(join(worktree, '.git'), `gitdir: ${join(clone, '.git')}\n`); }, /its \.git is no folder/],
    ['a .git link', (worktree) => { rmSync(join(worktree, '.git'), { recursive: true }); symlinkSync(join(clone, '.git'), join(worktree, '.git')); }, /its \.git is no folder/],
    ['an objects link', (worktree) => { renameSync(join(worktree, '.git', 'objects'), join(elsewhere, `objects-${basename(worktree)}`)); symlinkSync(join(elsewhere, `objects-${basename(worktree)}`), join(worktree, '.git', 'objects')); }, linkedOut],
    ['a loose object folder link', (worktree) => symlinkSync(elsewhere, join(worktree, '.git', 'objects', 'ab')), linkedOut],
  ]) {
    const { id, worktree } = cloneJob(state, clone);
    writeFileSync(join(worktree, 'work.txt'), 'work\n');
    point(worktree);
    const out = spawnSync(process.execPath, [PLAIN, 'cleanup', id, '--salvage', join(root, `saved-${id}`)], { env: { ...process.env, XDG_STATE_HOME: state }, encoding: 'utf8' });
    assert.deepEqual([out.status, JSON.parse(out.stdout).removed, existsSync(worktree), existsSync(join(root, `saved-${id}`))], [1, false, true, false], `${what}: ${out.stdout}${out.stderr}`);
    assert.match(JSON.parse(out.stdout).reason, reason, what);
  }
});

test('sandbox: seatbelt contains a worker on macOS in a clone of its own: no keys, shared git folder, job files or sockets, and a commit, fetch and push work', { skip: !MAC && 'Seatbelt runs on macOS only' }, async (t) => {
  // Short: a unix socket path has room for 104 bytes on macOS.
  const root = realpathSync(mkdtempSync('/private/tmp/cl-sb-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const clone = clonedRepo(root);
  const git = join(clone, '.git');
  gitAt(clone)('repack', '-adq');
  // A seatbelt start with a CLI that writes its result: the provider makes the job's clone and runs the CLI inside.
  const bin = join(root, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'claude'), `#!/bin/sh
case "$1" in --version) echo '2.1.345 (Claude Code)'; exit 0 ;; plugin) echo '[]'; exit 0 ;; esac
mkdir -p .cedarloom && printf '{"pr":null,"summary":"ran inside","followUps":[]}\\n' > .cedarloom/result.json
`, { mode: 0o755 });
  writeFileSync(join(root, 'brief.md'), 'do it');
  // The test's own environment and config folder, no variable of the caller's: system programs only, and the fake CLI first.
  const config = join(root, 'config');
  mkdirSync(config);
  const SYSTEM = '/usr/bin:/bin:/usr/sbin:/sbin';
  const env = { PATH: `${bin}${delimiter}${SYSTEM}`, XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: config, CLAUDE_CODE_OAUTH_TOKEN: 'token' };
  const plain = (...args) => spawnSync(process.execPath, [PLAIN, ...args], { env, encoding: 'utf8' });
  // --repo names a subfolder of the clone, as a watch entry's path may.
  mkdirSync(join(clone, 'sub'));
  const started = plain('start', '--sandbox', 'seatbelt', '--agent', 'claude', '--repo', join(clone, 'sub'), '--branch', 'main', '--brief-file', join(root, 'brief.md'), '--permission-mode', 'auto');
  assert.equal(started.status, 0, started.stderr);
  const { job: id, worktree } = JSON.parse(started.stdout);
  let status;
  for (let i = 0; i < 300 && (status = JSON.parse(plain('status', id).stdout)).status === 'running'; i++) await new Promise((done) => setTimeout(done, 100));
  assert.deepEqual([status.status, status.sandbox, status.result?.summary], ['done', 'seatbelt', 'ran inside']);
  assert.ok(statSync(join(worktree, '.git')).isDirectory());
  assert.equal(readFileSync(join(worktree, '.git', 'objects', 'info', 'alternates'), 'utf8').trim(), join(git, 'objects'));
  assert.equal(gitAt(clone)('worktree', 'list', '--porcelain').toString().split('\n').filter((l) => l.startsWith('worktree ')).length, 1);
  const job = { dir: join(root, 'state', 'cedarloom', 'session', 'plain', id), worktree, commonDir: git, plugin: PLUGIN, plugins: [], read: [], configHome: config };

  // Each probe is an argv: run drops the --plugin-dir options wrap gives the CLI and runs the rest; put writes x to the file $1, after
  // making its folder; open opens the file $1 for reading; forge plants a forged object under origin's next tip in the job's own git.
  const sh = join(root, 'sh');
  mkdirSync(sh);
  const script = (name, text) => { writeFileSync(join(sh, name), `#!/bin/sh\n${text}\n`, { mode: 0o755 }); return join(sh, name); };
  const run = script('run', 'while [ "$1" = --plugin-dir ]; do shift 2; done\nexec "$@"');
  const put = script('put', 'mkdir -p "$(dirname "$1")" && printf x >> "$1"');
  const open = script('open', 'exec 3< "$1"');
  const forge = script('forge', `T=$(/usr/bin/git ls-remote origin refs/heads/main | cut -f1); D=$(echo $T | cut -c1-2); F=$(echo $T | cut -c3-)
mkdir -p .git/objects/$D && printf 'blob 5\\0evil\\n' | /usr/bin/perl -MCompress::Zlib -0777 -ne 'print compress($_)' > .git/objects/$D/$F && echo planted $T`);
  const sandboxed = { ...job, read: [join(root, 'origin.git'), sh] };
  const ran = (c, cwd = worktree) => new Promise((resolve) => {
    const child = spawn(c.file, c.args, { cwd, env: c.env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (b) => { out += b; });
    child.stderr.on('data', (b) => { out += b; });
    child.on('close', (code) => resolve({ code, out }));
  });
  const inBox = (argv, cwd) => ran(seatbelt.wrap({ file: run, args: argv, env: { PATH: SYSTEM } }, sandboxed), cwd);
  const denied = async (...argv) => {
    const r = await inBox(argv);
    assert.notEqual(r.code, 0, argv.join(' '));
    assert.match(r.out, /Operation not permitted/, argv.join(' '));
  };
  const ssh = join(userInfo().homedir, '.ssh');
  if (existsSync(ssh)) await denied('/bin/ls', ssh);
  assert.equal(readFileSync(join(root, 'seed', 'README.md'), 'utf8'), '# P\n');
  await denied('/bin/cat', join(root, 'seed', 'README.md'));
  await denied(put, join(job.dir, 'job.json'));
  const tty = readdirSync('/dev').find((name) => /^ttys\d+$/.test(name));
  if (tty) await denied(open, join('/dev', tty));

  // The shared git folder is read-only: its objects, refs, config and hooks.
  const before = readFileSync(join(git, 'config'), 'utf8');
  await denied(put, join(git, 'config'));
  await denied('/bin/mv', join(git, 'config'), join(git, 'config2'));
  assert.equal(readFileSync(join(git, 'config'), 'utf8'), before);
  await denied(put, join(git, 'hooks', 'pre-commit'));
  await denied(put, join(git, 'refs', 'heads', 'evil'));
  await denied(put, join(git, 'refs', 'remotes', 'origin', 'evil'));
  await denied(put, join(git, 'packed-refs'));
  await denied(put, join(git, 'objects', 'ab', 'cd'));
  const pack = readdirSync(join(git, 'objects', 'pack')).find((name) => name.endsWith('.pack'));
  await denied('/bin/rm', join(git, 'objects', 'pack', pack));
  await denied(put, join(git, 'objects', 'info', 'alternates'));
  assert.equal(existsSync(join(git, 'hooks', 'pre-commit')), false);

  // A socket in the private home, by a path relative to it: its full path is past the 104 bytes a unix socket path has room for.
  const home = join(job.dir, 'home');
  const server = spawn(process.execPath, ['-e', "require('net').createServer((s) => { require('fs').appendFileSync('accepted', 'x'); s.end(); }).listen('s.sock')"], { cwd: home });
  t.after(() => server.kill());
  for (let i = 0; i < 100 && !existsSync(join(home, 's.sock')); i++) await new Promise((done) => setTimeout(done, 50));
  const accepted = () => { try { return readFileSync(join(home, 'accepted'), 'utf8').length; } catch { return 0; } };
  const nc = ['/usr/bin/nc', '-U', 's.sock'];
  assert.equal((await ran({ file: nc[0], args: nc.slice(1), env: { PATH: SYSTEM } }, home)).code, 0);
  for (let i = 0; i < 100 && accepted() < 1; i++) await new Promise((done) => setTimeout(done, 50));
  assert.equal(accepted(), 1);
  assert.notEqual((await inBox(nc, home)).code, 0);
  assert.equal(accepted(), 1);

  // A commit, a fetch of 120 new files and a push run in the job's own git folder.
  for (let i = 0; i < 120; i++) writeFileSync(join(root, 'seed', `f${i}`), `${i}\n`);
  gitAt(join(root, 'seed'))('add', '-A');
  gitAt(join(root, 'seed'))('commit', '-qm', 'many');
  gitAt(join(root, 'seed'))('push', '-q', join(root, 'origin.git'), 'main');
  const g = (...args) => ['/usr/bin/git', '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args];
  for (const argv of [[put, join(worktree, 'x.txt')], g('add', 'x.txt'), g('commit', '-qm', 'x'), g('fetch', '-q', 'origin'), g('cat-file', '-e', 'origin/main:f119'), g('push', '-q', '--dry-run', 'origin', 'HEAD:refs/heads/feat')]) {
    const r = await inBox(argv);
    assert.equal(r.code, 0, `${argv.join(' ')}: ${r.out}`);
  }
  assert.match(gitAt(worktree)('log', '-1', '--format=%s').toString(), /^x\n$/);

  // A forged object under the id of origin's next tip stays in the job's own git folder: the shared clone fetches and checks out the real one.
  writeFileSync(join(root, 'seed', 'f119'), 'next\n');
  gitAt(join(root, 'seed'))('commit', '-qam', 'next');
  gitAt(join(root, 'seed'))('push', '-q', join(root, 'origin.git'), 'main');
  const planted = await inBox([forge]);
  assert.match(planted.out, /^planted [0-9a-f]{40}$/m, planted.out);
  const tip = /^planted ([0-9a-f]{40})$/m.exec(planted.out)[1];
  await denied('/bin/mkdir', join(git, 'objects', tip.slice(0, 2)));
  await denied('/bin/cp', join(worktree, '.git', 'objects', tip.slice(0, 2), tip.slice(2)), join(git, 'objects', 'pack', tip));
  assert.throws(() => gitAt(clone)('cat-file', '-e', tip));
  gitAt(clone)('fetch', '-q', 'origin');
  assert.equal(gitAt(clone)('show', 'origin/main:f119').toString(), 'next\n');
  gitAt(clone)('worktree', 'add', '-q', '--detach', join(root, 'check'), 'origin/main');
  assert.equal(readFileSync(join(root, 'check', 'f119'), 'utf8'), 'next\n');

  // The real Claude Code where its installers put it, which the start's fake is not.
  const claude = [join(userInfo().homedir, '.local', 'bin', 'claude'), '/opt/homebrew/bin/claude', '/usr/local/bin/claude'].find((file) => existsSync(file));
  await t.test('Claude Code loads the cedarloom plugin inside', { skip: !claude && 'claude is not on PATH' }, () => {
    // No token: the run stops before any model call.
    const c = seatbelt.wrap({ file: claude, args: ['-p', '--output-format', 'stream-json', '--verbose', '--max-turns', '1', 'Reply OK.'], env: { PATH: `${SYSTEM}:/opt/homebrew/bin:/usr/local/bin` } }, job);
    const r = spawnSync(c.file, c.args, { cwd: worktree, env: c.env, encoding: 'utf8', timeout: 120_000 });
    const init = r.stdout.split('\n').filter(Boolean).map((l) => JSON.parse(l)).find((e) => e.type === 'system' && e.subtype === 'init');
    assert.ok(init?.plugins?.some((p) => p.name === 'cedarloom' && p.path === PLUGIN), r.stdout.slice(0, 2000) + r.stderr);
  });
});
