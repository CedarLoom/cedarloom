import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { chmodSync, closeSync, constants, existsSync, fstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { basename, delimiter, dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { codexHome } from './codex-home.mjs';
import { clonedRepo, gitAt, plainJob } from './git-repo.mjs';

// The staged key's content match, regular-file type and mode, read through one descriptor opened without following a link.
const stagedKey = (path, key) => {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const st = fstatSync(fd);
    return [readFileSync(fd, 'utf8') === key, st.isFile(), st.mode & 0o777];
  } finally { closeSync(fd); }
};

const PLAIN = fileURLToPath(new URL('../providers/session/plain.mts', import.meta.url));
const PLUGIN = realpathSync(fileURLToPath(new URL('..', import.meta.url)));
const { seatbelt, seatbeltProfile } = await import('../providers/sandbox/seatbelt.mts');
const MAC = process.platform === 'darwin';
// The test tokens, which no file, argv or error of the provider may hold.
const TOKENS = { claude: 'test-claude-token-XYZ', github: 'test-gh-token-XYZ' };
// The tokens as plain.mts hands them to wrap, by provider name.
const WRAP_TOKENS = { claude: TOKENS.claude, providers: { github: TOKENS.github } };
// The real gh where its installers put it, which a live seatbelt worker pushes with.
const GH = ['/opt/homebrew/bin/gh', '/usr/local/bin/gh'].find((file) => existsSync(file));

// A throwaway ed25519 key made in folder, with the passphrase given: its private key file.
function signingKey(folder, passphrase = '') {
  const key = join(folder, passphrase ? 'locked' : 'key');
  execFileSync('/usr/bin/ssh-keygen', ['-q', '-t', 'ed25519', '-N', passphrase, '-C', 'cedarloom-test', '-f', key]);
  return key;
}

// The test tokens and a key where the guide keeps them, in ~/.local/share/cedarloom-secrets with root/home as the home folder, each a
// file only this user reads, and the user config's workers sources naming them.
function credentials(root) {
  const dir = join(root, 'home', '.local', 'share', 'cedarloom-secrets');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(join(dir, 'claude'), `${TOKENS.claude}\n`, { mode: 0o600 });
  writeFileSync(join(dir, 'gh'), `  ${TOKENS.github}\n`, { mode: 0o600 });
  return { dir, sources: { claudeToken: { file: join(dir, 'claude') }, tokens: { github: { file: join(dir, 'gh') } }, signingKey: { file: signingKey(dir) } } };
}
const writeUser = (configHome, workers) => {
  mkdirSync(join(configHome, 'cedarloom'), { recursive: true });
  writeFileSync(join(configHome, 'cedarloom', 'cedarloom.json'), JSON.stringify({ workers }));
};

// A clone of a bare origin under a new folder, a fake CLI for each agent and a fake gh on PATH, each CLI leaving a marker file at any
// call, a user config whose credentials resolve, and a run of plain.mts in that environment: on macOS inside an outer sandbox that may
// not run sandbox-exec, so the seatbelt check fails as on a machine without it. Elsewhere Seatbelt fails its check anyway.
function setup() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'sandbox-')));
  const clone = clonedRepo(root);
  const bin = join(root, 'bin');
  const marker = join(root, 'cli-started');
  mkdirSync(bin);
  for (const cli of ['claude', 'codex', 'agy']) writeFileSync(join(bin, cli), `#!/bin/sh\ntouch '${marker}'\necho '2.1.345 (Claude Code)'\n`, { mode: 0o755 });
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  // The outer sandbox runs no setuid ps: this one finds no process, as the ended job's has none.
  writeFileSync(join(bin, 'ps'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  const brief = join(root, 'brief.md');
  writeFileSync(brief, 'do it');
  const { dir: secrets, sources } = credentials(root);
  const configHome = join(root, 'config');
  writeUser(configHome, sources);
  const env = { ...process.env, HOME: join(root, 'home'), PATH: `${bin}${delimiter}${process.env.PATH}`, XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: configHome, CODEX_HOME: codexHome(), CLAUDE_CONFIG_DIR: join(root, 'claude') };
  const plain = (args, { broken = false } = {}) => {
    const [file, lead] = broken && MAC ? ['/usr/bin/sandbox-exec', ['-p', '(version 1)(allow default)(deny process-exec (literal "/usr/bin/sandbox-exec"))', '--', process.execPath]] : [process.execPath, []];
    return spawnSync(file, [...lead, PLAIN, ...args], { env, encoding: 'utf8' });
  };
  const jobs = () => { try { return readdirSync(join(root, 'state', 'cedarloom', 'session', 'plain')); } catch { return []; } };
  const worktrees = () => gitAt(clone)('worktree', 'list', '--porcelain').toString().split('\n').filter((l) => l.startsWith('worktree ')).length;
  return { root, clone, marker, brief, plain, jobs, worktrees, secrets, sources, configHome };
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

test('sandbox: under seatbelt a Codex or Antigravity worker and a plugin without an install folder are refused before any worktree', () => {
  const { clone, marker, brief, plain, jobs, worktrees } = setup();
  const start = (...args) => plain(['start', '--repo', clone, '--branch', 'main', '--brief-file', brief, '--permission-mode', 'auto', '--sandbox', 'seatbelt', ...args]);
  for (const agent of ['codex', 'antigravity']) {
    const refused = start('--agent', agent);
    assert.equal(refused.status, 3, refused.stderr);
    assert.equal(refused.stderr, `refused start: seatbelt: runs Claude Code workers only, and ${agent} starts a sandbox of its own, which seatbelt cannot nest\n`);
  }
  const plugin = start('--agent', 'claude', '--plugins', '["nope@nowhere"]');
  assert.equal(plugin.status, 3, plugin.stderr);
  assert.match(plugin.stderr, /^refused start: seatbelt: workers\.plugins names nope@nowhere, which has no user-scope install folder in /);
  assert.deepEqual([existsSync(marker), jobs(), worktrees()], [false, [], 1]);
});

test('sandbox credentials: the guide\'s setup resolves; a missing source, one a worker reaches, an unreadable, group- or world-readable file, a FIFO, a link, a failing, slow or silent command and a key with a passphrase refuse the start with exit 3 before any worktree, naming the key and no value', () => {
  const { root, clone, marker, brief, plain, jobs, worktrees, secrets, sources, configHome } = setup();
  const start = ['start', '--repo', clone, '--branch', 'main', '--brief-file', brief, '--agent', 'claude', '--permission-mode', 'auto', '--sandbox', 'seatbelt'];
  // The guide's setup passes the credentials and stops at the sandbox's own check, which fails here.
  const resolved = plain(start, { broken: true });
  assert.equal(resolved.status, 3, resolved.stderr);
  assert.match(resolved.stderr, MAC ? /cannot start the sandbox/ : /Seatbelt runs on macOS only/);
  const reached = join(configHome, 'cedarloom', 'gh-token');
  writeFileSync(reached, `${TOKENS.github}\n`, { mode: 0o600 });
  // A program in the state folder, which workers write.
  const swapped = join(root, 'state', 'cedarloom', 'print-token');
  mkdirSync(dirname(swapped), { recursive: true });
  writeFileSync(swapped, '#!/bin/sh\necho test-gh-token-XYZ\n', { mode: 0o700 });
  const file = (name, mode) => {
    const path = join(secrets, name);
    writeFileSync(path, `${TOKENS.github}\n`, { mode: 0o600 });
    chmodSync(path, mode);
    return { file: path };
  };
  const fifo = join(secrets, 'fifo');
  execFileSync('/usr/bin/mkfifo', ['-m', '600', fifo]);
  const link = join(secrets, 'link');
  symlinkSync(sources.tokens.github.file, link);
  // Each script a constant: the token comes in as $0.
  const sh = (script, arg = 'x') => ({ command: ['/bin/sh', '-c', script, arg] });
  const cases = [
    { tokens: {} },
    { claudeToken: undefined },
    { signingKey: undefined },
    { tokens: { github: { file: join(secrets, 'none') } } },
    { tokens: { github: { file: reached } } },
    { tokens: { github: { command: [swapped] } } },
    // Root reads any file: the case holds for every other user.
    ...(process.getuid() === 0 ? [] : [{ tokens: { github: file('unreadable', 0o000) } }]),
    { tokens: { github: file('group', 0o640) } },
    { claudeToken: file('world', 0o604) },
    { tokens: { github: { file: fifo } } },
    { tokens: { github: { file: link } } },
    { tokens: { github: sh('echo "$0"; echo leaked-stderr-XYZ >&2; exit 4', TOKENS.github) } },
    { claudeToken: sh('echo "$0"; exec sleep 30', TOKENS.claude) },
    { tokens: { github: sh('echo leaked-stderr-XYZ >&2') } },
    { signingKey: { file: signingKey(secrets, 'test-passphrase') } },
  ];
  const key = readFileSync(sources.signingKey.file, 'utf8');
  for (const change of cases) {
    writeUser(configHome, { ...sources, ...change });
    const refused = plain(start);
    const at = JSON.stringify(change);
    assert.equal(refused.status, 3, `${at}: ${refused.stderr}`);
    const named = 'tokens' in change ? 'tokens.github' : Object.keys(change)[0];
    assert.ok(refused.stderr.includes(`workers.${named}`), `${at}: ${refused.stderr}`);
    for (const secret of [TOKENS.claude, TOKENS.github, 'leaked-stderr-XYZ', 'test-passphrase', key.split('\n')[2]]) assert.equal(refused.stderr.includes(secret), false, at);
    assert.deepEqual([existsSync(marker), jobs(), worktrees()], [false, [], 1], at);
  }
  assert.equal(existsSync(join(root, 'state', 'cedarloom', 'session', 'plain')), false);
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
  writeFileSync(join(dir, 'job.json'), JSON.stringify({ job: id, pid: 2 ** 22 + 1, started: 'never', repo: clone, worktree, gitDir: join(worktree, '.git'), branch: `feat/${id.slice(0, 8)}`, agent: 'claude', sandbox: 'seatbelt' }));
  writeFileSync(join(dir, 'settings.json'), '{}\n');
  return { id, dir, worktree };
}

test('sandbox: seatbelt wraps the CLI in sandbox-exec with path parameters, the profile, the plugin folders and an env allowlist', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'sandbox-')));
  const clone = clonedRepo(root);
  const { dir, worktree } = cloneJob(join(root, 'state'), clone);
  mkdirSync(join(dir, 'signing'));
  writeFileSync(join(dir, 'signing', 'key'), 'key\n', { mode: 0o400 });
  mkdirSync(join(root, 'tools'));
  const gh = join(root, 'tools', 'gh');
  writeFileSync(gh, '#!/bin/sh\n', { mode: 0o755 });
  const other = mkdtempSync(join(tmpdir(), 'plugin-'));
  const host = { PATH: '/usr/bin:/bin', LANG: 'C.UTF-8', TERM: 'xterm', GH_TOKEN: 'gh', GITHUB_TOKEN: 'gh', SSH_AUTH_SOCK: '/tmp/agent', AWS_SECRET_ACCESS_KEY: 'k', SOME_HOST_VAR: 'x', CLAUDE_CODE_OAUTH_TOKEN: 'oauth', COMPOSE_PROJECT_NAME: 'p' };
  // A user config whose organization rules file lies beside it, in the config folder.
  const configHome = join(root, 'config');
  const rules = join(configHome, 'cedarloom', 'organization.md');
  mkdirSync(join(configHome, 'cedarloom'), { recursive: true });
  writeFileSync(rules, '# Rules\n');
  writeFileSync(join(configHome, 'cedarloom', 'cedarloom.json'), JSON.stringify({ rules: { extra: rules } }));
  const job = { dir, worktree, commonDir: join(clone, '.git'), plugin: PLUGIN, plugins: [other], read: [], configHome, git: { gh, name: 'Owner Name', email: 'owner@example.com' } };
  assert.throws(() => seatbelt.wrap({ file: '/bin/echo', args: [], env: host }, job));
  const wrapped = seatbelt.wrap({ file: '/bin/echo', args: ['-p', 'brief'], env: host }, job, WRAP_TOKENS);
  for (const token of Object.values(TOKENS)) assert.equal(wrapped.args.some((a) => a.includes(token)), false);
  const reads = wrapped.args.filter((a) => /^READ_\d+=/.test(a)).map((a) => a.slice(a.indexOf('=') + 1));
  assert.deepEqual([join(configHome, 'cedarloom', 'cedarloom.json'), rules].map((file) => reads.includes(file)), [true, true]);
  assert.equal(wrapped.file, '/usr/bin/sandbox-exec');
  const p = wrapped.args.indexOf('-p');
  const pairs = wrapped.args.slice(0, p);
  assert.ok(pairs.length > 0 && pairs.every((a, i) => (i % 2 ? /^[A-Z]+_\d+=\//.test(a) : a === '-D')), pairs.join(' '));
  assert.match(wrapped.args[p + 1], /^\(version 1\)\n\(deny default\)/);
  assert.equal(wrapped.args[p + 1].includes(root), false);
  assert.deepEqual(wrapped.args.slice(p + 2), ['--', '/bin/echo', '--plugin-dir', PLUGIN, '--plugin-dir', realpathSync(other), '-p', 'brief']);
  const home = join(dir, 'home'), tmp = join(dir, 'tmp');
  const config = [['credential.helper', ''], ['credential.https://github.com.helper', `!${gh} auth git-credential`], ['url.https://github.com/.insteadOf', 'git@github.com:'], ['url.https://github.com/.insteadOf', 'ssh://git@github.com/'], ['gpg.format', 'ssh'], ['gpg.ssh.program', '/usr/bin/ssh-keygen'], ['user.signingkey', join(dir, 'signing', 'key')], ['commit.gpgsign', 'true'], ['tag.gpgsign', 'true']];
  assert.deepEqual(wrapped.env, {
    CLAUDE_CODE_TMPDIR: tmp, xcrun_db: join(tmp, 'xcrun_db'), LANG: 'C.UTF-8', TERM: 'xterm', COMPOSE_PROJECT_NAME: 'p', PATH: `${join(dir, 'bin')}:/usr/bin:/bin`, HOME: home, TMPDIR: tmp, CLAUDE_CONFIG_DIR: join(home, '.claude'), XDG_CONFIG_HOME: configHome,
    CLAUDE_CODE_OAUTH_TOKEN: TOKENS.claude, GH_TOKEN: TOKENS.github, GH_CONFIG_DIR: join(home, '.config', 'gh'), GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_AUTHOR_NAME: 'Owner Name', GIT_AUTHOR_EMAIL: 'owner@example.com', GIT_COMMITTER_NAME: 'Owner Name', GIT_COMMITTER_EMAIL: 'owner@example.com',
    GIT_CONFIG_COUNT: '9', ...Object.fromEntries(config.flatMap(([k, v], i) => [[`GIT_CONFIG_KEY_${i}`, k], [`GIT_CONFIG_VALUE_${i}`, v]])),
    CEDARLOOM_SANDBOX: 'seatbelt',
  });
  // A GitHub Enterprise Server host keeps GH_HOST and takes the GitHub token as GH_ENTERPRISE_TOKEN, which gh reads there; a ghe.com
  // host takes it as GH_TOKEN.
  const enterprise = seatbelt.wrap({ file: '/bin/echo', args: [], env: { ...host, GH_HOST: 'git.example.com' } }, job, WRAP_TOKENS).env;
  assert.deepEqual([enterprise.GH_HOST, enterprise.GH_ENTERPRISE_TOKEN, enterprise.GH_TOKEN, enterprise.GIT_CONFIG_KEY_1], ['git.example.com', TOKENS.github, undefined, 'credential.https://git.example.com.helper']);
  const cloud = seatbelt.wrap({ file: '/bin/echo', args: [], env: { ...host, GH_HOST: 'acme.ghe.com' } }, job, WRAP_TOKENS).env;
  assert.deepEqual([cloud.GH_TOKEN, cloud.GH_ENTERPRISE_TOKEN], [TOKENS.github, undefined]);
  // A token of a provider the registry does not list, as a stray variable name, starts nothing.
  assert.throws(() => seatbelt.wrap({ file: '/bin/echo', args: [], env: host }, job, { claude: TOKENS.claude, providers: { LD_PRELOAD: '/tmp/x.dylib' } }), /LD_PRELOAD is no repository or issue provider/);
});

test('sandbox: the seatbelt profile denies by default, writes only the job\'s own clone, home and temp folder, and reads the shared git folder', () => {
  const layout = { dir: '/s/job', worktree: '/s/job/worktree', commonDir: '/r/clone/.git', hostHome: '/Users/u', read: ['/opt/tool'] };
  const { profile, params } = seatbeltProfile(layout);
  assert.match(profile, /^\(version 1\)\n\(deny default\)\n/);
  const values = (prefix) => params.filter(([k]) => k.startsWith(`${prefix}_`)).map(([, v]) => v);
  assert.deepEqual(values('WRITE'), ['/s/job/worktree', '/s/job/home', '/s/job/tmp']);
  assert.ok(values('READ').includes('/r/clone/.git/objects') && !values('READ').includes('/r/clone/.git'));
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

test('sandbox: the seatbelt profile reads the signing key file alone and writes nothing in its folder', () => {
  const layout = { dir: '/s/job', worktree: '/s/job/worktree', commonDir: '/r/clone/.git', hostHome: '/Users/u', read: ['/opt/tool'], key: '/s/job/signing/key' };
  const { profile, params } = seatbeltProfile(layout);
  const keyOf = (value) => params.filter(([, v]) => v === value).map(([k]) => k);
  const [key] = keyOf('/s/job/signing/key');
  assert.deepEqual(params.filter(([, v]) => v.startsWith('/s/job/signing')).map(([k, v]) => [k.replace(/_\d+$/, ''), v]), [['KEY', '/s/job/signing/key'], ['SIGNING', '/s/job/signing']]);
  assert.ok(profile.includes(`(allow file-read* (literal (param "${key}")))`));
  const [signing] = keyOf('/s/job/signing');
  const deny = profile.indexOf(`(deny file-write* (subpath (param "${signing}")))`);
  assert.ok(deny > profile.lastIndexOf('(allow '), 'the signing folder\'s deny comes after every allow');
  assert.throws(() => seatbeltProfile({ ...layout, read: ['/s/job/signing'] }));
  assert.throws(() => seatbeltProfile({ ...layout, key: '/s/job/home/key' }));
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
    ['a commondir file', (worktree) => writeFileSync(join(worktree, '.git', 'commondir'), `${join(clone, '.git')}\n`), /commondir/],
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
  // The clone has a local branch checked out that origin lacks: git clone would name it origin/wip in the job's clone, and origin/HEAD with it.
  gitAt(clone)('checkout', '-q', '-b', 'wip');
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
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\n', { mode: 0o755 });
  writeUser(config, credentials(root).sources);
  const env = { PATH: `${bin}${delimiter}${SYSTEM}`, XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: config };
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
  // The job's clone has the clone's remote-tracking refs and origin/HEAD, not its local branches.
  assert.deepEqual([gitAt(worktree)('for-each-ref', '--format=%(refname)', 'refs/remotes/').toString().trim().split('\n'), gitAt(worktree)('symbolic-ref', 'refs/remotes/origin/HEAD').toString().trim()], [['refs/remotes/origin/HEAD', 'refs/remotes/origin/main'], 'refs/remotes/origin/main']);
  assert.equal(gitAt(clone)('worktree', 'list', '--porcelain').toString().split('\n').filter((l) => l.startsWith('worktree ')).length, 1);
  const job = { dir: join(root, 'state', 'cedarloom', 'session', 'plain', id), worktree, commonDir: git, plugin: PLUGIN, plugins: [], read: [], configHome: config, git: { gh: join(bin, 'gh'), name: 't', email: 't@example.com' } };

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
  const inBox = (argv, cwd) => ran(seatbelt.wrap({ file: run, args: argv, env: { PATH: SYSTEM } }, sandboxed, WRAP_TOKENS), cwd);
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
    // The test token: its model call fails, after the init event.
    const c = seatbelt.wrap({ file: claude, args: ['-p', '--output-format', 'stream-json', '--verbose', '--max-turns', '1', 'Reply OK.'], env: { PATH: `${SYSTEM}:/opt/homebrew/bin:/usr/local/bin` } }, job, WRAP_TOKENS);
    const r = spawnSync(c.file, c.args, { cwd: worktree, env: c.env, encoding: 'utf8', timeout: 120_000 });
    const init = r.stdout.split('\n').filter(Boolean).map((l) => JSON.parse(l)).find((e) => e.type === 'system' && e.subtype === 'init');
    assert.ok(init?.plugins?.some((p) => p.name === 'cedarloom' && p.path === PLUGIN), r.stdout.slice(0, 2000) + r.stderr);
  });
});

test('sandbox: on macOS a seatbelt worker gets its configured tokens from the guide\'s setup, signs with the staged key as the owner despite a git config it may not read, is resumed on its session, and no token reaches argv, the runner, job files or errors', { skip: (!MAC && 'Seatbelt runs on macOS only') || (!GH && 'gh is not installed') }, async (t) => {
  const root = realpathSync(mkdtempSync('/private/tmp/cl-sc-'));
  // The fixture worker stops before its files go: a failed assertion leaves its CLI waiting for go.
  let id;
  t.after(() => {
    if (id) spawnSync(process.execPath, [PLAIN, 'stop', id], { env, encoding: 'utf8', timeout: 30_000 });
    rmSync(root, { recursive: true, force: true });
  });
  const clone = clonedRepo(root);
  gitAt(clone)('config', 'user.name', 'Owner Name');
  gitAt(clone)('config', 'user.email', 'owner@example.com');
  const { sources } = credentials(root);
  const config = join(root, 'config');
  writeUser(config, sources);
  // A global git config in the config folder, which the sandbox may not read.
  mkdirSync(join(config, 'git'));
  writeFileSync(join(config, 'git', 'config'), '[core]\n\tautocrlf = false\n');
  // A CLI that records its argv and env in the private home, prints its GitHub token to stderr, waits for go there and ends its turn
  // without a result on a session; resumed on it, it records its argv and writes the result.
  const SESSION = '596beaa6-1d50-456c-aa11-aa29e85e6bcc';
  const bin = join(root, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'claude'), `#!/bin/sh
case "$1" in --version) echo '2.1.345 (Claude Code)'; exit 0 ;; plugin) echo '[]'; exit 0 ;; esac
case "$*" in *"--resume ${SESSION} "*)
  printf '%s\\n' "$@" > "$HOME/resumed.txt"
  mkdir -p .cedarloom && printf '{"pr":null,"summary":"ran","followUps":[]}\\n' > .cedarloom/result.json
  exit 0 ;;
esac
printf '%s\\n' "$@" > "$HOME/args.txt"
env > "$HOME/env.tmp" && mv "$HOME/env.tmp" "$HOME/env.txt"
echo "token $GH_TOKEN" >&2
i=0
while [ ! -e "$HOME/go" ] && [ $i -lt 600 ]; do sleep 0.1; i=$((i + 1)); done
echo '{"type":"result","session_id":"${SESSION}"}'
`, { mode: 0o755 });
  writeFileSync(join(root, 'brief.md'), 'do it');
  // Node.js options that would dump the runner's env to its home folder, if they reached it.
  writeFileSync(join(root, 'dump.mjs'), "import { writeFileSync } from 'node:fs';\nif (process.argv.includes('run')) writeFileSync(`${process.env.HOME}/run-env.json`, JSON.stringify(process.env));\n");
  // The test's own environment: the guide's home, system programs, the fake CLI first and the real gh, with host tokens that must not pass.
  const SYSTEM = '/usr/bin:/bin:/usr/sbin:/sbin';
  const env = { HOME: join(root, 'home'), PATH: [bin, dirname(GH), SYSTEM].join(delimiter), XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: config, CLAUDE_CODE_OAUTH_TOKEN: 'host-claude-token-XYZ', GH_TOKEN: 'host-gh-token-XYZ', NODE_OPTIONS: `--import=${join(root, 'dump.mjs')}` };
  const plain = (...args) => spawnSync(process.execPath, [PLAIN, ...args], { env, encoding: 'utf8' });
  const started = plain('start', '--sandbox', 'seatbelt', '--agent', 'claude', '--repo', clone, '--branch', 'main', '--brief-file', join(root, 'brief.md'), '--permission-mode', 'auto');
  assert.equal(started.status, 0, started.stderr);
  const out = JSON.parse(started.stdout);
  id = out.job;
  const { worktree } = out;
  const dir = join(root, 'state', 'cedarloom', 'session', 'plain', id), home = join(dir, 'home');
  for (let i = 0; i < 300 && !existsSync(join(home, 'env.txt')); i++) await new Promise((done) => setTimeout(done, 100));

  // No token in the argv of run, while it runs, nor in the CLI's argv. run starts with no Node.js option of the caller's, so no preload
  // sees its env.
  const { pid } = JSON.parse(readFileSync(join(dir, 'job.json'), 'utf8'));
  const listed = execFileSync('/bin/ps', ['-ww', '-o', 'command=', '-p', String(pid)], { encoding: 'utf8' });
  assert.match(listed, /plain\.mts run /);
  assert.equal(existsSync(join(root, 'home', 'run-env.json')), false);
  const args = readFileSync(join(home, 'args.txt'), 'utf8');
  for (const token of Object.values(TOKENS)) assert.deepEqual([listed.includes(token), args.includes(token)], [false, false], token);

  // The configured tokens, not the host's, with gh's credential helper after an empty one, the SSH rewrites, the signing settings, gh's
  // config folder and the owner's identity.
  const vars = Object.fromEntries(readFileSync(join(home, 'env.txt'), 'utf8').split('\n').filter(Boolean).map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]));
  const settings = [['credential.helper', ''], ['credential.https://github.com.helper', `!${realpathSync(GH)} auth git-credential`], ['url.https://github.com/.insteadOf', 'git@github.com:'], ['url.https://github.com/.insteadOf', 'ssh://git@github.com/'], ['gpg.format', 'ssh'], ['gpg.ssh.program', '/usr/bin/ssh-keygen'], ['user.signingkey', join(dir, 'signing', 'key')], ['commit.gpgsign', 'true'], ['tag.gpgsign', 'true']];
  const expected = {
    CLAUDE_CODE_OAUTH_TOKEN: TOKENS.claude, GH_TOKEN: TOKENS.github, GH_CONFIG_DIR: join(home, '.config', 'gh'), GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_AUTHOR_NAME: 'Owner Name', GIT_AUTHOR_EMAIL: 'owner@example.com', GIT_COMMITTER_NAME: 'Owner Name', GIT_COMMITTER_EMAIL: 'owner@example.com',
    GIT_CONFIG_COUNT: '9', ...Object.fromEntries(settings.flatMap(([k, v], i) => [[`GIT_CONFIG_KEY_${i}`, k], [`GIT_CONFIG_VALUE_${i}`, v]])),
  };
  assert.deepEqual(Object.fromEntries(Object.keys(expected).map((k) => [k, vars[k]])), expected);

  writeFileSync(join(home, 'go'), '');
  let status;
  for (let i = 0; i < 300 && (status = JSON.parse(plain('status', id).stdout)).status === 'running'; i++) await new Promise((done) => setTimeout(done, 100));
  assert.deepEqual([status.status, status.result?.summary], ['done', 'ran']);
  // The resume on the session, with no token in its argv either.
  const resumed = readFileSync(join(home, 'resumed.txt'), 'utf8');
  assert.match(resumed, new RegExp(`\n--resume\n${SESSION}\n`));
  for (const token of Object.values(TOKENS)) assert.equal(resumed.includes(token), false, token);
  assert.match(readFileSync(join(dir, 'worker.log'), 'utf8'), /^token \[token\]$/m);

  // No token or key in the job folder outside signing/, once the CLI's own records of its env go, nor in what the start printed. The
  // staged key is the configured one, read-only.
  for (const record of ['args.txt', 'env.txt', 'resumed.txt', 'go']) rmSync(join(home, record));
  const key = readFileSync(sources.signingKey.file, 'utf8');
  const secrets = [...Object.values(TOKENS), ...key.split('\n').slice(2, -2)];
  const files = (folder) => readdirSync(folder, { withFileTypes: true }).flatMap((e) => (folder === dir && e.name === 'signing' ? [] : e.isDirectory() ? files(join(folder, e.name)) : e.isFile() ? [join(folder, e.name)] : []));
  const read = files(dir);
  assert.ok(read.includes(join(dir, 'job.json')) && read.includes(join(dir, 'worker.log')));
  for (const [where, text] of [...read.map((file) => [file, readFileSync(file, 'latin1')]), ['the start\'s output', started.stdout + started.stderr]]) {
    for (const secret of secrets) assert.equal(text.includes(secret), false, `${where} holds a secret`);
  }
  const staged = join(dir, 'signing', 'key');
  assert.deepEqual(stagedKey(staged, key), [true, true, 0o400]);

  // Inside, each probe an argv: a commit is signed with the staged key as the owner; the key and its folder cannot change; the real gh,
  // readable inside, gives git the test token. run drops the --plugin-dir options and runs the rest; put appends x to the file $1;
  // fill asks git for github.com's credential.
  const sh = join(root, 'sh');
  mkdirSync(sh);
  const script = (name, text) => { writeFileSync(join(sh, name), `#!/bin/sh\n${text}\n`, { mode: 0o755 }); return join(sh, name); };
  const run = script('run', 'while [ "$1" = --plugin-dir ]; do shift 2; done\nexec "$@"');
  const put = script('put', 'printf x >> "$1"');
  const fill = script('fill', "printf 'protocol=https\\nhost=github.com\\n\\n' | GIT_TERMINAL_PROMPT=0 /usr/bin/git credential fill");
  const job = { dir, worktree, commonDir: join(clone, '.git'), plugin: PLUGIN, plugins: [], read: [sh], configHome: config, git: { gh: GH, name: 'Owner Name', email: 'owner@example.com' } };
  const inBox = (argv) => new Promise((resolve) => {
    const c = seatbelt.wrap({ file: run, args: argv, env: { PATH: SYSTEM } }, job, WRAP_TOKENS);
    const child = spawn(c.file, c.args, { cwd: worktree, env: c.env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (b) => { out += b; });
    child.stderr.on('data', (b) => { out += b; });
    child.on('close', (code) => resolve({ code, out }));
  });
  const committed = await inBox(['/usr/bin/git', 'commit', '--allow-empty', '-qm', 'signed']);
  assert.equal(committed.code, 0, committed.out);
  writeFileSync(join(root, 'allowed'), `owner@example.com namespaces="git" ${readFileSync(`${sources.signingKey.file}.pub`, 'utf8')}`);
  const verified = spawnSync('/usr/bin/git', ['-C', worktree, '-c', `gpg.ssh.allowedSignersFile=${join(root, 'allowed')}`, 'verify-commit', 'HEAD'], { encoding: 'utf8' });
  assert.equal(verified.status, 0, verified.stderr);
  assert.match(verified.stderr, /^Good "git" signature for owner@example\.com with ED25519 key /m);
  assert.equal(gitAt(worktree)('log', '-1', '--format=%s|%an <%ae>|%cn <%ce>').toString(), 'signed|Owner Name <owner@example.com>|Owner Name <owner@example.com>\n');
  const signing = join(dir, 'signing');
  for (const argv of [[put, staged], ['/bin/rm', '-f', staged], ['/bin/mv', staged, join(home, 'key')], ['/bin/ln', '-sf', '/etc/hosts', staged], ['/bin/chmod', '600', staged], ['/bin/ln', '-s', '/etc/hosts', join(signing, 'other')], ['/bin/mv', signing, join(dir, 'moved')], ['/bin/rm', '-rf', signing], ['/bin/cat', sources.tokens.github.file]]) {
    const r = await inBox(argv);
    assert.notEqual(r.code, 0, argv.join(' '));
    assert.match(r.out, /Operation not permitted/, argv.join(' '));
  }
  assert.deepEqual([...stagedKey(staged, key), readdirSync(signing)], [true, true, 0o400, ['key']]);
  // Its output may hold a token: no assertion message shows it.
  const filled = await inBox([fill]);
  assert.equal(filled.code, 0, 'git credential fill failed inside the sandbox');
  assert.ok(filled.out.split('\n').includes(`password=${TOKENS.github}`), 'git credential fill gave no test token');
});
