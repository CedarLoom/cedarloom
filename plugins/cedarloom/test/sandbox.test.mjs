import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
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

// A job folder with its worktree, a linked worktree of a clone of a bare origin, as the plain provider makes one, and the sandbox job.
function boxJob(root) {
  const clone = clonedRepo(root);
  const dir = join(root, 'job');
  mkdirSync(dir);
  gitAt(clone)('worktree', 'add', '-q', '--detach', join(dir, 'worktree'), 'origin/main');
  for (const file of ['job.json', 'settings.json']) writeFileSync(join(dir, file), '{}\n');
  return { clone, job: { dir, worktree: join(dir, 'worktree'), commonDir: join(clone, '.git'), plugin: PLUGIN, plugins: [], read: [], configHome: process.env.XDG_CONFIG_HOME } };
}

test('sandbox: seatbelt wraps the CLI in sandbox-exec with path parameters, the profile, the plugin folders and an env allowlist', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'sandbox-')));
  const { job } = boxJob(root);
  const other = mkdtempSync(join(tmpdir(), 'plugin-'));
  const host = { PATH: '/usr/bin:/bin', LANG: 'C.UTF-8', TERM: 'xterm', GH_TOKEN: 'gh', GITHUB_TOKEN: 'gh', SSH_AUTH_SOCK: '/tmp/agent', AWS_SECRET_ACCESS_KEY: 'k', SOME_HOST_VAR: 'x', CLAUDE_CODE_OAUTH_TOKEN: 'oauth', COMPOSE_PROJECT_NAME: 'p' };
  const wrapped = seatbelt.wrap({ file: '/bin/echo', args: ['-p', 'brief'], env: host }, { ...job, plugins: [other] });
  assert.equal(wrapped.file, '/usr/bin/sandbox-exec');
  const p = wrapped.args.indexOf('-p');
  const pairs = wrapped.args.slice(0, p);
  assert.ok(pairs.length > 0 && pairs.every((a, i) => (i % 2 ? /^[A-Z]+_\d+=\^?\//.test(a) : a === '-D')), pairs.join(' '));
  assert.match(wrapped.args[p + 1], /^\(version 1\)\n\(deny default\)/);
  assert.equal(wrapped.args[p + 1].includes(root), false);
  assert.deepEqual(wrapped.args.slice(p + 2), ['--', '/bin/echo', '--plugin-dir', PLUGIN, '--plugin-dir', realpathSync(other), '-p', 'brief']);
  const home = join(root, 'job', 'home'), tmp = join(root, 'job', 'tmp');
  const git = { GIT_CONFIG_COUNT: '4', GIT_CONFIG_KEY_0: 'fetch.unpackLimit', GIT_CONFIG_VALUE_0: '2147483647', GIT_CONFIG_KEY_1: 'transfer.unpackLimit', GIT_CONFIG_VALUE_1: '2147483647', GIT_CONFIG_KEY_2: 'gc.auto', GIT_CONFIG_VALUE_2: '0', GIT_CONFIG_KEY_3: 'maintenance.auto', GIT_CONFIG_VALUE_3: 'false' };
  assert.deepEqual(wrapped.env, { CLAUDE_CODE_TMPDIR: tmp, xcrun_db: join(tmp, 'xcrun_db'), ...git, LANG: 'C.UTF-8', TERM: 'xterm', COMPOSE_PROJECT_NAME: 'p', CLAUDE_CODE_OAUTH_TOKEN: 'oauth', PATH: `${join(root, 'job', 'bin')}:/usr/bin:/bin`, HOME: home, TMPDIR: tmp, CLAUDE_CONFIG_DIR: join(home, '.claude'), XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME, CEDARLOOM_SANDBOX: 'seatbelt' });
});

test('sandbox: the seatbelt profile denies by default and opens exactly the job\'s paths, its denies after the allows they narrow', () => {
  const layout = { dir: '/s/job', worktree: '/s/job/worktree', commonDir: '/r/clone/.git', admin: '/r/clone/.git/worktrees/w1', admins: ['/r/clone/.git/worktrees/w1', '/r/clone/.git/worktrees/w2'], hostHome: '/Users/u', read: ['/opt/tool'] };
  const { profile, params } = seatbeltProfile(layout);
  assert.match(profile, /^\(version 1\)\n\(deny default\)\n/);
  const values = (prefix) => params.filter(([k]) => k.startsWith(`${prefix}_`)).map(([, v]) => v);
  assert.deepEqual(values('WRITE'), ['/s/job/worktree', '/r/clone/.git/worktrees/w1', '/r/clone/.git/refs/remotes', '/r/clone/.git/logs/refs/remotes', '/s/job/home', '/s/job/tmp']);
  assert.deepEqual(values('PROTECTED'), ['/s/job/worktree/.git', ...['config', 'config.worktree', 'hooks', 'info', 'commondir', 'modules', 'index', 'HEAD', 'refs/heads'].map((n) => `/r/clone/.git/${n}`), ...['w1', 'w2'].flatMap((w) => ['gitdir', 'commondir', 'config.worktree'].map((n) => `/r/clone/.git/worktrees/${w}/${n}`))]);
  const at = (text) => { const i = profile.indexOf(text); assert.notEqual(i, -1, text); return i; };
  const ref = (key) => `(param "${key}")`;
  const allows = Math.max(...params.filter(([k]) => /^(READ|WRITE)_/.test(k)).map(([k]) => at(`(subpath ${ref(k)})`)));
  for (const [key] of params.filter(([k]) => k.startsWith('PROTECTED_'))) assert.ok(at(`(deny file-write* (subpath ${ref(key)}))`) > allows, key);
  for (const [key] of params.filter(([k]) => k.startsWith('ANCHOR_'))) assert.ok(at(`(deny file-write-unlink (require-all (vnode-type DIRECTORY) (literal ${ref(key)})))`) > allows, key);
  assert.deepEqual(values('ANCHOR'), values('WRITE'));
  // objects/: a new loose object through a temp file, and no write to an existing one, after the allows.
  const [objects] = params.find(([k]) => k.startsWith('OBJECTS_'));
  assert.deepEqual(values('OBJECTS'), ['^/r/clone/\\.git/objects']);
  const final = `/[0-9a-f][0-9a-f]/${'[0-9a-f]'.repeat(38)}(${'[0-9a-f]'.repeat(24)})?$`;
  const rule = (text) => at(text.replace('OBJ', `(regex (string-append ${ref(objects)} "`).replace('END', '"))'));
  assert.ok(rule('(allow file-write-create (require-all (vnode-type DIRECTORY) OBJ/[0-9a-f][0-9a-f]$END))') > allows);
  assert.ok(rule('(allow file-write* file-link OBJ/[0-9a-f][0-9a-f]/tmp_obj_[^/]+$END)') > allows);
  assert.ok(rule(`(allow file-write-create OBJ${final}END)`) > allows);
  assert.ok(rule(`(deny file-write-data file-write-unlink file-write-mode file-write-flags file-write-owner file-write-setugid file-write-xattr file-link OBJ${final}END)`) > rule(`(allow file-write-create OBJ${final}END)`));
  assert.equal(profile.includes('ttys'), false);
  assert.equal(params.some(([, v]) => ['/', '/Users', '/Users/u', '/s', '/s/job'].includes(v)), false);
  for (const read of ['/Users', '/s']) assert.throws(() => seatbeltProfile({ ...layout, read: [read] }), /holds the home folder or the job folder/);
  const socket = params.find(([k]) => k.startsWith('SOCKET_'));
  assert.deepEqual(socket?.[1], '/private/var/run/mDNSResponder');
  assert.ok(at('(allow network*)') < at('(deny network-outbound (remote unix-socket))'));
  assert.ok(at('(deny network-outbound (remote unix-socket))') < at(`(allow network-outbound (remote unix-socket (path-literal ${ref(socket[0])})))`));
  for (const path of ['/s/job', '/r/clone', '/opt/tool', '/Users/u']) assert.equal(profile.includes(path), false, path);
});

test('sandbox: seatbelt contains a worker on macOS: no keys, git control files, job files or sockets, and a commit, fetch and push work', { skip: !MAC && 'Seatbelt runs on macOS only' }, async (t) => {
  // Short: a unix socket path has room for 104 bytes on macOS.
  const root = realpathSync(mkdtempSync('/private/tmp/cl-sb-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { clone, job } = boxJob(root);
  const git = join(clone, '.git');
  // A clone whose objects are packed, a loose object of the worktree's, and 120 new files on origin for a fetch past git's unpack limit.
  gitAt(clone)('repack', '-adq');
  writeFileSync(join(job.worktree, 'b'), 'b\n');
  gitAt(job.worktree)('add', 'b');
  gitAt(job.worktree)('commit', '-qm', 'b');
  const blob = gitAt(job.worktree)('rev-parse', 'HEAD:b').toString().trim();
  const loose = join(git, 'objects', blob.slice(0, 2), blob.slice(2));
  const temp = (name) => join(git, 'objects', blob.slice(0, 2), `tmp_obj_${name}`);
  for (let i = 0; i < 120; i++) writeFileSync(join(root, 'seed', `f${i}`), `${i}\n`);
  gitAt(join(root, 'seed'))('add', '-A');
  gitAt(join(root, 'seed'))('commit', '-qm', 'many');
  gitAt(join(root, 'seed'))('push', '-q', join(root, 'origin.git'), 'main');
  // The command it runs drops the --plugin-dir options wrap gives the CLI.
  mkdirSync(join(root, 'sh'));
  writeFileSync(join(root, 'sh', 'run'), '#!/bin/sh\nwhile [ "$1" = --plugin-dir ]; do shift 2; done\nexec /bin/sh -c "$1"\n', { mode: 0o755 });
  const sandboxed = { ...job, read: [join(root, 'origin.git')] };
  const ran = (c) => new Promise((resolve) => {
    const child = spawn(c.file, c.args, { cwd: job.worktree, env: c.env });
    let out = '';
    child.stdout.on('data', (b) => { out += b; });
    child.stderr.on('data', (b) => { out += b; });
    child.on('close', (code) => resolve({ code, out }));
  });
  const inBox = (command) => ran(seatbelt.wrap({ file: join(root, 'sh', 'run'), args: [command], env: process.env }, sandboxed));
  const denied = async (command) => {
    const r = await inBox(command);
    assert.notEqual(r.code, 0, command);
    assert.match(r.out, /Operation not permitted/, command);
  };
  const ssh = join(homedir(), '.ssh');
  if (existsSync(ssh)) await denied(`ls '${ssh}'`);
  assert.equal(readFileSync(join(root, 'seed', 'README.md'), 'utf8'), '# P\n');
  await denied(`cat '${join(root, 'seed', 'README.md')}'`);
  const config = readFileSync(join(git, 'config'), 'utf8');
  await denied(`echo x >> '${join(git, 'config')}'`);
  await denied(`mv '${join(git, 'config')}' '${join(git, 'config2')}'`);
  assert.equal(readFileSync(join(git, 'config'), 'utf8'), config);
  await denied(`echo 'gitdir: /tmp' > '${join(job.worktree, '.git')}'`);
  await denied(`echo x > '${join(job.dir, 'job.json')}'`);
  await denied(`echo x > '${join(git, 'hooks', 'pre-commit')}'`);
  assert.equal(existsSync(join(git, 'hooks', 'pre-commit')), false);
  const tty = readdirSync('/dev').find((name) => /^ttys\d+$/.test(name));
  if (tty) await denied(`: < /dev/${tty}`);

  // No forged object: no pack removed, no alternates, and no loose object replaced by any means.
  const pack = readdirSync(join(git, 'objects', 'pack')).find((name) => name.endsWith('.pack'));
  await denied(`rm '${join(git, 'objects', 'pack', pack)}'`);
  await denied(`echo /tmp > '${join(git, 'objects', 'info', 'alternates')}'`);
  await denied(`rm '${loose}' && cp /dev/null '${loose}'`);
  await denied(`echo x > '${temp('aaaaaa')}' && mv -f '${temp('aaaaaa')}' '${loose}'`);
  await denied(`echo x > '${temp('bbbbbb')}' && ln -f '${temp('bbbbbb')}' '${loose}'`);
  await denied(`chmod u+w '${loose}' && echo x > '${loose}'`);
  assert.equal(gitAt(clone)('cat-file', '-p', blob).toString(), 'b\n');
  assert.equal(statSync(loose).mode & 0o777, 0o444);

  const sock = join(job.dir, 'home', 's.sock');
  let accepted = 0;
  const server = createServer((s) => { accepted++; s.end(); });
  await new Promise((resolve) => server.listen(sock, resolve));
  t.after(() => server.close());
  const nc = `/usr/bin/nc -U '${sock}' < /dev/null`;
  assert.equal((await ran({ file: '/bin/sh', args: ['-c', nc], env: process.env })).code, 0);
  assert.equal(accepted, 1);
  assert.notEqual((await inBox(nc)).code, 0);
  assert.equal(accepted, 1);

  const id = '-c user.name=t -c user.email=t@example.com -c commit.gpgsign=false';
  for (const command of ['echo x > x.txt && git add x.txt', `git ${id} commit -qm x`, 'git fetch -q origin && git cat-file -e origin/main:f119', 'git push -q --dry-run origin HEAD:refs/heads/feat']) {
    const r = await inBox(command);
    assert.equal(r.code, 0, `${command}: ${r.out}`);
  }
  assert.match(gitAt(job.worktree)('log', '-1', '--format=%s').toString(), /^x\n$/);

  const claude = spawnSync('/bin/sh', ['-c', 'command -v claude'], { encoding: 'utf8' }).stdout.trim();
  await t.test('Claude Code loads the cedarloom plugin inside', { skip: !claude && 'claude is not on PATH' }, () => {
    // No token: the run stops before any model call.
    const c = seatbelt.wrap({ file: claude, args: ['-p', '--output-format', 'stream-json', '--verbose', '--max-turns', '1', 'Reply OK.'], env: { ...process.env, CLAUDE_CODE_OAUTH_TOKEN: '' } }, job);
    const r = spawnSync(c.file, c.args, { cwd: job.worktree, env: c.env, encoding: 'utf8', timeout: 120_000 });
    const init = r.stdout.split('\n').filter(Boolean).map((l) => JSON.parse(l)).find((e) => e.type === 'system' && e.subtype === 'init');
    assert.ok(init?.plugins?.some((p) => p.name === 'cedarloom' && p.path === PLUGIN), r.stdout.slice(0, 2000) + r.stderr);
  });
});
