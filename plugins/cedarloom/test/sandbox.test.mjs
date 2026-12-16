import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { generateKeyPairSync, randomUUID, verify } from 'node:crypto';
import { chmodSync, closeSync, constants, existsSync, fstatSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer as createHttpsServer } from 'node:https';
import { createServer } from 'node:net';
import { homedir, tmpdir, userInfo } from 'node:os';
import { basename, delimiter, dirname, isAbsolute, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { codexHome } from './codex-home.mjs';
import { clonedRepo, gitAt } from './git-repo.mjs';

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
const { runEnv } = await import('../providers/session/plain.mts');
const { srt, srtSettings } = await import('../providers/sandbox/srt.mts');
const { startProxy } = await import('../providers/sandbox/proxy.mts');
const MAC = process.platform === 'darwin';
// The test tokens, which no file, argv or error of the provider may hold.
const TOKENS = { claude: 'test-claude-token-XYZ', github: 'test-gh-token-XYZ' };
// The tokens as plain.mts hands them to wrap, by provider name.
const WRAP_TOKENS = { claude: TOKENS.claude, providers: { github: TOKENS.github } };
// The PATH folders of this test process, and the srt among them: the live tests run it, and no other test sees it.
const FOLDERS = (process.env.PATH ?? '').split(delimiter).filter((folder) => isAbsolute(folder));
// A program on PATH, else where its installers put it.
const installed = (name, ...places) => [...FOLDERS.map((folder) => join(folder, name)), ...places].find((file) => existsSync(file));
const SRT = installed('srt');
const NO_SRT = FOLDERS.filter((folder) => !existsSync(join(folder, 'srt'))).join(delimiter);
// The real gh, which a live srt worker pushes with.
const GH = installed('gh', '/opt/homebrew/bin/gh', '/usr/local/bin/gh');
// CEDARLOOM_SRT_LIVE=1, as the run before a push and the srt-linux job set it, fails the live tests instead of skipping them without srt.
const LIVE = process.env.CEDARLOOM_SRT_LIVE === '1';
const LIVE_SKIP = !SRT && !LIVE ? 'srt is not installed: install @anthropic-ai/sandbox-runtime@0.0.83, or set CEDARLOOM_SRT_LIVE=1 to fail here' : false;
// The TCP ports process pid listens on, by lsof.
const LSOF = ['/usr/sbin/lsof', '/usr/bin/lsof'].find((file) => existsSync(file));
const listening = (pid) => spawnSync(LSOF, ['-a', '-p', String(pid), '-iTCP', '-sTCP:LISTEN', '-n', '-P', '-Fn'], { encoding: 'utf8' }).stdout.split('\n').filter((line) => line.startsWith('n')).map((line) => line.slice(1));
// A file's text once it is there, waited for up to 30 seconds; null if it never comes.
async function waitFor(file) {
  for (let i = 0; i < 300; i++) {
    try { return readFileSync(file, 'utf8'); } catch { await new Promise((done) => setTimeout(done, 100)); }
  }
  return null;
}

// A live test's temp folder, short: a unix socket path has room for 104 bytes on macOS and 108 on Linux.
const liveRoot = (prefix) => realpathSync(mkdtempSync(join(MAC ? '/private/tmp' : tmpdir(), prefix)));
// srt's own temp folder for a job on Linux, which a live test removes with its root (srt.mts srtTemp).
const srtTempOf = (id) => `/tmp/cedarloom-srt-${id}`;
// What a denied read or write prints inside: Seatbelt refuses it; bubblewrap shows no file there, a read-only one, or a mount point.
const DENIED = MAC ? /Operation not permitted/ : /No such file|Read-only file system|Permission denied|Device or resource busy/;

// The real srt file, checked against the pin, which a live test runs: a missing or other srt fails it.
function pinnedSrt() {
  assert.ok(SRT, 'CEDARLOOM_SRT_LIVE=1 is set and no srt is on PATH');
  const file = realpathSync(SRT);
  assert.equal(execFileSync(process.execPath, [file, '--version'], { encoding: 'utf8' }).trim(), '0.0.83');
  return file;
}

// A fake srt package in folder, whose cli.js prints version for --version, and for any other call the Claude token it gets on stderr
// and exit code 71, or with run the command after its -- as given, with the seccomp helper of each processor srt ships unless seccomp
// is false; and a bin folder whose srt links to it: that folder and the cli.js.
function fakeSrt(folder, version, { run = false, seccomp = true } = {}) {
  const pkg = join(folder, 'node_modules', '@anthropic-ai', 'sandbox-runtime');
  mkdirSync(join(pkg, 'dist'), { recursive: true });
  writeFileSync(join(pkg, 'package.json'), '{"name":"@anthropic-ai/sandbox-runtime","type":"module"}\n');
  const other = run
    ? "const at = process.argv.indexOf('--');\nprocess.exit(spawnSync(process.argv[at + 1], process.argv.slice(at + 2), { stdio: 'inherit' }).status ?? 1);\n"
    : "console.error('probe failed', process.env.CLAUDE_CODE_OAUTH_TOKEN); process.exit(71);\n";
  writeFileSync(join(pkg, 'dist', 'cli.js'), `import { spawnSync } from 'node:child_process';\nif (process.argv[2] === '--version') { console.log(${JSON.stringify(version)}); process.exit(0); }\n${other}`, { mode: 0o755 });
  if (seccomp) for (const arch of ['x64', 'arm64']) {
    mkdirSync(join(pkg, 'vendor', 'seccomp', arch), { recursive: true });
    writeFileSync(join(pkg, 'vendor', 'seccomp', arch, 'apply-seccomp'), '#!/bin/sh\n', { mode: 0o755 });
  }
  mkdirSync(join(folder, 'bin'));
  symlinkSync(join(pkg, 'dist', 'cli.js'), join(folder, 'bin', 'srt'));
  return { bin: join(folder, 'bin'), cli: join(pkg, 'dist', 'cli.js') };
}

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
// call but --version and plugin list, a user config whose credentials resolve, and a run of plain.mts in that environment, with no srt on PATH, and
// with the variables of extra besides.
function setup() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'sandbox-')));
  const clone = clonedRepo(root);
  const bin = join(root, 'bin');
  const marker = join(root, 'cli-started');
  mkdirSync(bin);
  for (const cli of ['claude', 'codex', 'agy']) writeFileSync(join(bin, cli), `#!/bin/sh\ncase "$1" in --version) echo '2.1.345 (Claude Code)'; exit 0 ;; plugin) echo '[]'; exit 0 ;; esac\ntouch '${marker}'\n`, { mode: 0o755 });
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  // The outer sandbox runs no setuid ps: this one finds no process, as the ended job's has none.
  writeFileSync(join(bin, 'ps'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  const brief = join(root, 'brief.md');
  writeFileSync(brief, 'do it');
  const { dir: secrets, sources } = credentials(root);
  const configHome = join(root, 'config');
  writeUser(configHome, sources);
  const env = { ...process.env, HOME: join(root, 'home'), PATH: `${bin}${delimiter}${NO_SRT}`, XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: configHome, CODEX_HOME: codexHome(), CLAUDE_CONFIG_DIR: join(root, 'claude') };
  const plain = (args, extra = {}) => spawnSync(process.execPath, [PLAIN, ...args], { env: { ...env, ...extra }, encoding: 'utf8' });
  // The job folders, without the slots folder, which stays once a slot is claimed.
  const jobs = () => { try { return readdirSync(join(root, 'state', 'cedarloom', 'session', 'plain')).filter((name) => name !== 'slots'); } catch { return []; } };
  const worktrees = () => gitAt(clone)('worktree', 'list', '--porcelain').toString().split('\n').filter((l) => l.startsWith('worktree ')).length;
  return { root, clone, bin, marker, brief, plain, env, path: env.PATH, jobs, worktrees, secrets, sources, configHome };
}

test('srt sandbox refuses instead of running unsandboxed', () => {
  const { root, clone, bin, marker, brief, plain, path, jobs, worktrees } = setup();
  const state = join(root, 'state');
  // A sandboxed job to continue, made before the cases: every refusal leaves it and its worktree as they were.
  const { id, worktree } = cloneJob(state, clone);
  const install = 'npm install -g @anthropic-ai/sandbox-runtime@0.0.83';
  const writable = fakeSrt(join(state, 'cedarloom', 'tools'), '0.0.83');
  // An srt outside, one of whose node_modules packages links into the state folder.
  const linked = fakeSrt(join(root, 'linked'), '0.0.83');
  mkdirSync(join(state, 'cedarloom', 'planted'), { recursive: true });
  symlinkSync(join(state, 'cedarloom', 'planted'), join(root, 'linked', 'node_modules', 'planted'));
  // A PATH of an srt and the fake CLIs, with fakes of srt's Linux tools, bwrap running script unless it is null, and the real git: no
  // real bwrap is on it.
  const git = installed('git');
  const linux = (name, script, srtBin = fakeSrt(join(root, name), '0.0.83').bin) => {
    const tools = join(root, `${name}-tools`);
    mkdirSync(tools);
    for (const [tool, text] of [['socat', 'exit 0'], ['rg', 'exit 0'], ...(script === null ? [] : [['bwrap', script]])]) writeFileSync(join(tools, tool), `#!/bin/sh\n${text}\n`, { mode: 0o755 });
    symlinkSync(git, join(tools, 'git'));
    return [srtBin, bin, tools].join(delimiter);
  };
  let restricted = false;
  try { restricted = readFileSync('/proc/sys/kernel/apparmor_restrict_unprivileged_userns', 'utf8').trim() === '1'; } catch { /* no AppArmor setting */ }
  const cases = [
    ['no srt', path, 'srt is in no absolute folder of PATH: install it with npm install -g @anthropic-ai/sandbox-runtime@0.0.83'],
    ['another version', `${fakeSrt(join(root, 'old'), '0.0.82').bin}${delimiter}${path}`, `srt --version prints 0.0.82, and CedarLoom runs srt 0.0.83 only: ${install}`],
    ['a folder a worker writes', `${writable.bin}${delimiter}${path}`, `srt's ${writable.cli} overlaps ${join(state, 'cedarloom')}, which a worker can write: install srt outside it, as with ${install}`],
    ['a module linked into a folder a worker writes', `${linked.bin}${delimiter}${path}`, `srt's ${join(state, 'cedarloom', 'planted')} overlaps ${join(state, 'cedarloom')}, which a worker can write: install srt outside it, as with ${install}`],
    // The probe's output holds the GitHub token, which the reason shows replaced.
    ['a failing probe', linux('pinned', 'exit 0'), 'the sandbox did not start for this job, exit code 71: probe failed [token]'],
    // On Linux: a missing tool, a package without the seccomp helper, and a bubblewrap that makes no user namespace, by AppArmor or else.
    ...(MAC ? [] : [
      ['no bwrap', linux('nobwrap', null), 'srt needs bwrap, which this machine lacks: install them with sudo apt-get install bubblewrap socat ripgrep openssh-client, or your distribution\'s packages of those tools'],
      ['no seccomp helper', linux('noseccomp', 'exit 0', fakeSrt(join(root, 'noseccomp'), '0.0.83', { seccomp: false }).bin), `srt has no seccomp helper for this ${process.arch} processor in ${join(root, 'noseccomp', 'node_modules', '@anthropic-ai', 'sandbox-runtime')}, and without one a worker opens unix sockets: install srt again with ${install}`],
      ['no user namespace', linux('userns', 'echo \'bwrap: setting up uid map: Permission denied\' >&2; exit 1'), restricted ? 'bubblewrap cannot make a user namespace, as AppArmor restricts them: run sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0, or grant bwrap userns in an AppArmor profile' : 'bubblewrap cannot make a user namespace (exit code 1): bwrap: setting up uid map: Permission denied'],
    ]),
  ];
  // srt's temp folders on Linux, outside the job folder: a refused start or continue leaves none, the failing probe's included. Only
  // those of real job ids: proxy.test.mjs, which may run meanwhile, makes one for a job folder named job.
  const temps = () => (MAC ? [] : readdirSync('/tmp').filter((name) => /^cedarloom-srt-[0-9a-f]{8}-/.test(name)).sort());
  const before = temps();
  for (const [what, PATH, reason] of cases) {
    const started = plain(['start', '--repo', clone, '--branch', 'main', '--brief-file', brief, '--agent', 'claude', '--permission-mode', 'auto', '--sandbox', 'srt'], { PATH });
    assert.equal(started.status, 3, `${what}: ${started.stderr}`);
    assert.equal(started.stderr, `refused start: srt: ${reason}\n`, what);
    assert.deepEqual([existsSync(marker), jobs(), worktrees(), temps()], [false, [id], 1, before], what);
    const continued = plain(['continue', id, '--agent', 'claude', '--permission-mode', 'auto', '--sandbox', 'srt', '--brief-file', brief], { PATH });
    assert.equal(continued.status, 3, `${what}: ${continued.stderr}`);
    assert.equal(continued.stderr, `refused start: srt: ${reason}\n`, what);
    assert.deepEqual([existsSync(marker), jobs(), existsSync(worktree), temps()], [false, [id], true, before], what);
  }
});

test('sandbox: under srt a Codex or Antigravity worker and a plugin without an install folder are refused before any worktree', () => {
  const { clone, marker, brief, plain, jobs, worktrees } = setup();
  const start = (...args) => plain(['start', '--repo', clone, '--branch', 'main', '--brief-file', brief, '--permission-mode', 'auto', '--sandbox', 'srt', ...args]);
  for (const agent of ['codex', 'antigravity']) {
    const refused = start('--agent', agent);
    assert.equal(refused.status, 3, refused.stderr);
    assert.equal(refused.stderr, `refused start: srt: runs Claude Code workers only, and ${agent} starts a sandbox of its own, which srt cannot nest\n`);
  }
  const plugin = start('--agent', 'claude', '--plugins', '["/nonexistent/cedarloom-plugin"]');
  assert.equal(plugin.status, 3, plugin.stderr);
  assert.match(plugin.stderr, /^refused start: srt: plugin folder \/nonexistent\/cedarloom-plugin is not an existing directory/);
  assert.deepEqual([existsSync(marker), jobs(), worktrees()], [false, [], 1]);
});

test('sandbox credentials: the guide\'s setup resolves; a missing source, one a worker reaches, an unreadable, group- or world-readable file, a FIFO, a link, a failing, slow or silent command and a key with a passphrase refuse the start with exit 3 before any worktree, naming the key and no value', () => {
  const { root, clone, bin, marker, brief, plain, jobs, worktrees, secrets, sources, configHome } = setup();
  const start = ['start', '--repo', clone, '--branch', 'main', '--brief-file', brief, '--agent', 'claude', '--permission-mode', 'auto', '--sandbox', 'srt'];
  // The guide's setup passes the credentials and stops at the sandbox's own check, which finds no srt here.
  const resolved = plain(start);
  assert.equal(resolved.status, 3, resolved.stderr);
  assert.match(resolved.stderr, /^refused start: srt: srt is in no absolute folder of PATH/);
  const reached = join(configHome, 'cedarloom', 'gh-token');
  writeFileSync(reached, `${TOKENS.github}\n`, { mode: 0o600 });
  // A token in gh's install folder, which the worker reads.
  const toolchain = join(bin, 'gh-token');
  writeFileSync(toolchain, `${TOKENS.github}\n`, { mode: 0o600 });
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
    { tokens: { github: { file: toolchain } } },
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
    if (change.tokens?.github?.file === toolchain) assert.ok(refused.stderr.includes(`workers.tokens.github: ${toolchain} lies in ${bin}, which a sandboxed worker can read or write`), refused.stderr);
  }
  assert.equal(existsSync(join(root, 'state', 'cedarloom', 'session', 'plain')), false);
});

// The App's client ID, the tokens the fake API mints, and the start's arguments for setup's clone and brief.
const CLIENT = 'Iv23liTEST0001';
const MINTED = 'ghs_TESTminted0001', RENEWED = 'ghs_TESTrenewed0002';
const startArgs = (s) => ['start', '--repo', s.clone, '--branch', 'main', '--brief-file', s.brief, '--agent', 'claude', '--permission-mode', 'auto', '--sandbox', 'srt'];

// setup's environment with a GitHub App as workers.tokens.github, its key a throwaway RSA key, origin acme/widgets through an SSH
// alias, and a fake GitHub API over TLS on 127.0.0.1 with a certificate the system's openssl makes here, which GH_HOST names and
// NODE_EXTRA_CA_CERTS trusts. The API records each request (method, path, Accept, Authorization, JSON body) and answers it with
// answer(request): [status, body], or null to answer never. By default it serves the installation and a token of MINTED. Also a job
// folder for run, with a fake srt that runs the CLI as given, and runJob: run spawned as launch spawns it, with input on its stdin.
async function appFixture(t) {
  const s = setup();
  t.after(() => rmSync(s.root, { recursive: true, force: true }));
  const tls = join(s.root, 'tls');
  mkdirSync(tls);
  execFileSync('/usr/bin/openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', join(tls, 'key.pem'), '-out', join(tls, 'cert.pem'), '-days', '1', '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1'], { stdio: 'ignore' });
  const api = { requests: [], answer: null };
  const minting = (token, minutes) => (r) => (r.method === 'GET' && r.path === '/api/v3/repos/acme/widgets/installation' ? [200, { id: 42 }]
    : r.method === 'POST' && r.path === '/api/v3/app/installations/42/access_tokens' ? [201, { token, expires_at: new Date(Date.now() + minutes * 60_000).toISOString() }] : [404, {}]);
  api.answer = minting(MINTED, 60);
  const sockets = new Set();
  const server = createHttpsServer({ key: readFileSync(join(tls, 'key.pem')), cert: readFileSync(join(tls, 'cert.pem')) }, (req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      const request = { method: req.method, path: req.url, accept: req.headers.accept, authorization: req.headers.authorization, body: body ? JSON.parse(body) : null };
      api.requests.push(request);
      const answer = api.answer(request);
      if (answer) res.writeHead(answer[0], { 'Content-Type': 'application/json' }).end(JSON.stringify(answer[1]));
    });
  });
  server.on('connection', (socket) => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)); });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => { server.close(); for (const socket of sockets) socket.destroy(); });
  const host = `127.0.0.1:${server.address().port}`;
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
  writeFileSync(join(s.secrets, 'app.pem'), privateKey, { mode: 0o600 });
  writeUser(s.configHome, { ...s.sources, tokens: { github: { app: { client: CLIENT, key: { file: join(s.secrets, 'app.pem') } } } } });
  gitAt(s.clone)('remote', 'set-url', 'origin', 'gh-test:acme/widgets.git');
  // ssh -G as the owner's ssh config resolves the aliases: gh-test to the fake API's host, but for user forge (a Match user block) and
  // gh-other to another forge.
  writeFileSync(join(s.bin, 'ssh'), `#!/bin/sh\n[ "$1 $2" = '-G --' ] || exit 2\ncase "$3" in forge@gh-test) echo 'hostname gitlab.com' ;; gh-test|*@gh-test) echo 'hostname 127.0.0.1' ;; gh-other|*@gh-other) echo 'hostname gitlab.com' ;; *) echo "hostname $3" ;; esac\n`, { mode: 0o755 });
  const env = { ...s.env, GH_HOST: host, NODE_EXTRA_CA_CERTS: join(tls, 'cert.pem') };
  const plain = (args) => new Promise((resolve) => {
    const child = spawn(process.execPath, [PLAIN, ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    child.stdout.on('data', (b) => { stdout += b; });
    child.stderr.on('data', (b) => { stderr += b; });
    child.on('close', (status) => resolve({ status, stdout, stderr }));
  });
  const id = randomUUID(), dir = join(s.root, id), worktree = join(dir, 'worktree');
  if (!MAC) t.after(() => rmSync(srtTempOf(id), { recursive: true, force: true }));
  for (const folder of [worktree, join(dir, 'signing')]) mkdirSync(folder, { recursive: true });
  writeFileSync(join(dir, 'signing', 'key'), 'key\n', { mode: 0o400 });
  const fake = fakeSrt(join(s.root, 'srt-run'), '0.0.83', { run: true });
  const app = { client: CLIENT, key: privateKey, api: `https://${host}/api/v3`, owner: 'acme', repo: 'widgets' };
  const runJob = (cli, input) => new Promise((resolve) => {
    const job = { dir, worktree, plugin: PLUGIN, plugins: [], read: [], configHome: s.configHome, domains: ['example.org'], program: fake.cli, git: { gh: cli, name: 't', email: 't@example.com' } };
    writeFileSync(join(dir, 'output.jsonl'), '');
    const runner = spawn(process.execPath, [PLAIN, 'run', join(dir, 'output.jsonl'), cli, JSON.stringify({ agent: 'claude', mode: 'auto' }), 'srt', JSON.stringify(job)], { cwd: dir, env: { PATH: '/usr/bin:/bin', HOME: join(s.root, 'home'), GH_HOST: host, NODE_EXTRA_CA_CERTS: env.NODE_EXTRA_CA_CERTS }, stdio: ['pipe', 'ignore', 'pipe'] });
    let stderr = '';
    runner.stderr.on('data', (b) => { stderr += b; });
    runner.stdin.end(JSON.stringify(input));
    runner.on('close', (status) => resolve({ status, stderr, argv: runner.spawnargs.join(' ') }));
  });
  return { ...s, api, minting, host, privateKey, publicKey, plain, dir, app, runJob };
}

// The header and payload of the JWT an Authorization header carries, and whether publicKey verifies its RS256 signature.
function jwtOf(authorization, publicKey) {
  const [header, payload, signature] = authorization.replace(/^Bearer /, '').split('.');
  const json = (part) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
  return { header: json(header), payload: json(payload), valid: verify('sha256', Buffer.from(`${header}.${payload}`), publicKey, Buffer.from(signature, 'base64url')) };
}

test('sandbox: app token per job: the start mints a GitHub App token for origin\'s repository alone with a JWT the App\'s key signed, run hands it to gh in hosts.yml for the run alone, and no token, key or JWT reaches argv, env, output or errors', async (t) => {
  const f = await appFixture(t);
  const started = await f.plain(startArgs(f));
  // Past the credentials, the sandbox's own check refuses: no srt is on PATH here.
  assert.equal(started.status, 3, started.stderr);
  assert.match(started.stderr, /^refused start: srt: srt is in no absolute folder of PATH/);
  assert.deepEqual(f.api.requests.map((r) => [r.method, r.path, r.accept]), [['GET', '/api/v3/repos/acme/widgets/installation', 'application/vnd.github+json'], ['POST', '/api/v3/app/installations/42/access_tokens', 'application/vnd.github+json']]);
  assert.deepEqual(f.api.requests[1].body, { repositories: ['widgets'], permissions: { contents: 'write', pull_requests: 'write' } });
  const now = Math.floor(Date.now() / 1000);
  for (const request of f.api.requests) {
    const jwt = jwtOf(request.authorization, f.publicKey);
    assert.deepEqual([jwt.header, jwt.payload.iss, jwt.payload.exp - jwt.payload.iat, Math.abs(jwt.payload.iat - (now - 60)) < 60, jwt.valid], [{ alg: 'RS256', typ: 'JWT' }, CLIENT, 600, true, true]);
  }
  const secrets = [MINTED, f.privateKey.split('\n')[1], f.api.requests[0].authorization.slice(7, 40)];
  for (const secret of secrets) assert.equal(started.stdout.includes(secret) || started.stderr.includes(secret), false);
  assert.deepEqual([existsSync(f.marker), f.jobs(), f.worktrees()], [false, [], 1]);

  // run as launch starts it: the CLI records its argv, its env and gh's hosts.yml while it runs.
  const cli = join(f.root, 'tools', 'claude');
  mkdirSync(dirname(cli));
  writeFileSync(cli, `#!/bin/sh\nprintf '%s\\n' "$@" > '${join(f.root, 'argv.txt')}'\nenv > '${join(f.root, 'env.txt')}'\ncat "$GH_CONFIG_DIR/hosts.yml" > '${join(f.root, 'hosts.txt')}'\n`, { mode: 0o755 });
  const ran = await f.runJob(cli, { claude: TOKENS.claude, providers: { github: MINTED }, app: { ...f.app, expires: Date.now() + 60 * 60_000 } });
  assert.equal(ran.status, 0, ran.stderr);
  assert.equal(readFileSync(join(f.root, 'hosts.txt'), 'utf8'), `"${f.host}":\n    oauth_token: "${MINTED}"\n`);
  for (const text of [readFileSync(join(f.root, 'argv.txt'), 'utf8'), readFileSync(join(f.root, 'env.txt'), 'utf8'), ran.argv, ran.stderr]) {
    for (const secret of secrets.slice(0, 2)) assert.equal(text.includes(secret), false);
  }
  assert.equal(existsSync(join(f.dir, 'gh', 'hosts.yml')), false);
});

test('sandbox credentials: a GitHub App mint that fails, at 401, 404, a timeout, an expiry out of range or no token, refuses the start with exit 3 before any worktree, naming the key and never the key or JWT', async (t) => {
  const f = await appFixture(t);
  const later = (minutes) => new Date(Date.now() + minutes * 60_000).toISOString();
  const installed = (token) => (r) => (r.method === 'GET' ? [200, { id: 42 }] : token(r));
  const cases = [
    [() => [401, { message: 'Bad credentials' }], 'HTTP 401'],
    [() => [404, { message: 'Not Found' }], 'HTTP 404'],
    [() => null, 'TimeoutError'],
    [installed(() => [201, { token: MINTED, expires_at: later(5) }]), 'expires_at'],
    [installed(() => [201, { token: 'not a token', expires_at: later(60) }]), 'no token'],
  ];
  for (const [answer, reason] of cases) {
    f.api.requests.length = 0;
    f.api.answer = answer;
    const refused = await f.plain(startArgs(f));
    assert.equal(refused.status, 3, `${reason}: ${refused.stderr}`);
    assert.ok(refused.stderr.startsWith('refused start: srt: workers.tokens.github: ') && refused.stderr.includes(reason), refused.stderr);
    const jwt = f.api.requests[0]?.authorization?.slice(7, 40);
    for (const secret of [MINTED, f.privateKey.split('\n')[1], ...(jwt ? [jwt] : [])]) assert.equal(refused.stderr.includes(secret), false, reason);
    assert.deepEqual([existsSync(f.marker), f.jobs(), f.worktrees()], [false, [], 1], reason);
  }
});

test('sandbox credentials: a GitHub App token whose expiry a slow local clock sees past the hour passes the credentials', async (t) => {
  const f = await appFixture(t);
  f.api.answer = f.minting(MINTED, 70);
  const started = await f.plain(startArgs(f));
  // Past the credentials, the sandbox's own check refuses: no srt is on PATH here.
  assert.match(started.stderr, /^refused start: srt: srt is in no absolute folder of PATH/);
});

test('sandbox credentials: a GitHub App mints only for a GitHub origin: an origin on another host with the same owner/repo, or behind an SSH alias of another forge, refuses the start before any request', async (t) => {
  const f = await appFixture(t);
  gitAt(f.clone)('remote', 'set-url', 'origin', 'https://gitlab.com/acme/widgets.git');
  const refused = await f.plain(startArgs(f));
  assert.equal(refused.status, 3, refused.stderr);
  assert.match(refused.stderr, /workers\.tokens\.github: the origin of .* names no repository on the host gh asks/);
  gitAt(f.clone)('remote', 'set-url', 'origin', 'git@gh-other:acme/widgets.git');
  const aliased = await f.plain(startArgs(f));
  assert.equal(aliased.status, 3, aliased.stderr);
  assert.match(aliased.stderr, /^refused start: srt: workers\.tokens\.github: origin's ssh destination git@gh-other goes to gitlab\.com, not to 127\.0\.0\.1, the host gh asks/);
  // ssh resolves the alias with the origin's user, as git connects: a Match user block may send it elsewhere.
  gitAt(f.clone)('remote', 'set-url', 'origin', 'forge@gh-test:acme/widgets.git');
  const matched = await f.plain(startArgs(f));
  assert.equal(matched.status, 3, matched.stderr);
  assert.match(matched.stderr, /^refused start: srt: workers\.tokens\.github: origin's ssh destination forge@gh-test goes to gitlab\.com, not to 127\.0\.0\.1, the host gh asks/);
  assert.deepEqual(f.api.requests, []);
});

test('sandbox credentials: a continue mints a GitHub App token for the repository its job started on alone, and refuses before any request once origin names another', async (t) => {
  const f = await appFixture(t);
  const { id } = cloneJob(join(f.root, 'state'), f.clone);
  const record = join(f.root, 'state', 'cedarloom', 'session', 'plain', id, 'job.json');
  writeFileSync(record, JSON.stringify({ ...JSON.parse(readFileSync(record, 'utf8')), app: 'acme/gadgets' }));
  const refused = await f.plain(['continue', id, '--agent', 'claude', '--permission-mode', 'auto', '--sandbox', 'srt', '--brief-file', f.brief]);
  assert.equal(refused.status, 3, refused.stderr);
  assert.match(refused.stderr, /^refused start: srt: workers\.tokens\.github: origin now names acme\/widgets, and this job started on acme\/gadgets: start a new worker/);
  assert.deepEqual(f.api.requests, []);
  // The same repository passes the credentials: past them, the sandbox's own check refuses, as no srt is on PATH here.
  writeFileSync(record, JSON.stringify({ ...JSON.parse(readFileSync(record, 'utf8')), app: 'acme/widgets' }));
  const same = await f.plain(['continue', id, '--agent', 'claude', '--permission-mode', 'auto', '--sandbox', 'srt', '--brief-file', f.brief]);
  assert.match(same.stderr, /^refused start: srt: srt is in no absolute folder of PATH/);
  assert.ok(f.api.requests.some((r) => r.path === '/api/v3/repos/acme/widgets/installation'), JSON.stringify(f.api.requests));
});

test('sandbox: renewal: with 14 minutes left run mints a new token at once and rewrites hosts.yml, which worker.log never shows; a failed renewal leaves the worker running', async (t) => {
  const f = await appFixture(t);
  const cli = join(f.root, 'tools', 'claude');
  mkdirSync(dirname(cli));
  // Waits for the renewed token in hosts.yml, prints it on stderr and records it.
  writeFileSync(cli, `#!/bin/sh
i=0
until grep -q ${RENEWED} "$GH_CONFIG_DIR/hosts.yml" || [ $i -ge 200 ]; do sleep 0.1; i=$((i + 1)); done
cat "$GH_CONFIG_DIR/hosts.yml" > '${join(f.root, 'hosts.txt')}'
echo "token $(sed -n 's/.*oauth_token: "\\(.*\\)"/\\1/p' "$GH_CONFIG_DIR/hosts.yml")" >&2
`, { mode: 0o755 });
  f.api.answer = f.minting(RENEWED, 60);
  const input = { claude: TOKENS.claude, providers: { github: MINTED }, app: { ...f.app, expires: Date.now() + 14 * 60_000 } };
  const renewed = await f.runJob(cli, input);
  assert.equal(renewed.status, 0, renewed.stderr);
  assert.equal(readFileSync(join(f.root, 'hosts.txt'), 'utf8'), `"${f.host}":\n    oauth_token: "${RENEWED}"\n`);
  assert.deepEqual([renewed.stderr.includes(RENEWED), renewed.stderr.includes(MINTED), existsSync(join(f.dir, 'gh', 'hosts.yml'))], [false, false, false]);

  // A token request that fails: the worker, which waits until the API saw it, runs on to its end.
  const go = join(f.root, 'go'), ran = join(f.root, 'ran');
  f.api.requests.length = 0;
  f.api.answer = (r) => (r.method === 'GET' ? [200, { id: 42 }] : (writeFileSync(go, ''), [500, {}]));
  writeFileSync(cli, `#!/bin/sh\ni=0\nuntil [ -e '${go}' ] || [ $i -ge 200 ]; do sleep 0.1; i=$((i + 1)); done\nsleep 0.5\ntouch '${ran}'\n`, { mode: 0o755 });
  const failed = await f.runJob(cli, input);
  assert.deepEqual([failed.status, f.api.requests.map((r) => r.method), existsSync(ran)], [0, ['GET', 'POST'], true], failed.stderr);
});

test('sandbox: appBotLogin resolves <slug>[bot] from GET /app with RS256 JWT, checks client_id and writable folders, and configuredApp ignores project config', async (t) => {
  const f = await appFixture(t);
  const runEval = (code, extraEnv = {}, cwd = undefined) => new Promise((resolve) => {
    const child = spawn(process.execPath, ['-e', code], { ...(cwd ? { cwd } : {}), env: { ...f.env, GH_HOST: f.host, NODE_EXTRA_CA_CERTS: join(f.root, 'tls', 'cert.pem'), ...extraEnv }, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    child.stdout.on('data', (b) => { stdout += b; });
    child.stderr.on('data', (b) => { stderr += b; });
    child.on('close', (status) => resolve({ status, stdout, stderr }));
  });
  f.api.answer = (r) => (r.method === 'GET' && r.path === '/api/v3/app' ? [200, { id: 7, slug: 'Cedar-Worker', client_id: CLIENT }] : [404, {}]);
  const ok = await runEval(`
    const { configuredApp, appBotLogin } = await import(${JSON.stringify(PLAIN)});
    const app = configuredApp(process.env);
    console.log(JSON.stringify({ client: app?.client, login: appBotLogin(app, process.env) }));
  `);
  assert.equal(ok.status, 0, ok.stderr);
  assert.deepEqual(JSON.parse(ok.stdout), { client: CLIENT, login: 'cedar-worker[bot]' });
  const jwt = jwtOf(f.api.requests[0].authorization, f.publicKey);
  assert.deepEqual([jwt.header, jwt.payload.iss, jwt.valid], [{ alg: 'RS256', typ: 'JWT' }, CLIENT, true]);

  // Refuses missing client_id, mismatched client_id, bad slug, HTTP 401, never leaking key or JWT.
  for (const [answer, pattern] of [
    [() => [200, { slug: 'cedar-worker' }], /client_id/],
    [() => [200, { slug: 'cedar-worker', client_id: 'Iv23liWRONG001' }], /client_id/],
    [() => [200, { slug: '../bad', client_id: CLIENT }], /no App slug/],
    [() => [401, { message: 'Bad credentials' }], /HTTP 401/],
  ]) {
    f.api.requests.length = 0;
    f.api.answer = answer;
    const res = await runEval(`
      const { configuredApp, appBotLogin } = await import(${JSON.stringify(PLAIN)});
      try { appBotLogin(configuredApp(process.env), process.env); process.exit(0); } catch (e) { console.error(e.message); process.exit(1); }
    `);
    assert.equal(res.status, 1, res.stdout + res.stderr);
    assert.match(res.stderr, /^workers\.tokens\.github:/);
    assert.match(res.stderr, pattern);
    const sentJwt = f.api.requests[0]?.authorization?.slice(7, 40);
    for (const secret of [f.privateKey.split('\n')[1], ...(sentJwt ? [sentJwt] : [])]) assert.equal(res.stderr.includes(secret), false);
  }

  // Refuses a key command, symlinked command, or file inside worker-writable folders (including CLONES under XDG_DATA_HOME/cedarloom/clones).
  const dataHome = join(f.root, 'data');
  const clonesDir = join(dataHome, 'cedarloom', 'clones');
  mkdirSync(clonesDir, { recursive: true });
  const badCmd = join(clonesDir, 'print-key.sh');
  const ranMarker = join(f.root, 'bad-cmd-ran');
  writeFileSync(badCmd, `#!/bin/sh\ntouch '${ranMarker}'\ncat '${join(f.secrets, 'app.pem')}'\n`, { mode: 0o700 });
  const refusedCmd = await runEval(`
    const { appBotLogin } = await import(${JSON.stringify(PLAIN)});
    try { appBotLogin({ client: ${JSON.stringify(CLIENT)}, key: { command: [${JSON.stringify(badCmd)}] } }, process.env); process.exit(0); } catch (e) { console.error(e.message); process.exit(1); }
  `, { XDG_DATA_HOME: dataHome });
  assert.equal(refusedCmd.status, 1);
  assert.match(refusedCmd.stderr, /sandboxed worker can write/);
  assert.equal(existsSync(ranMarker), false);

  const symParent = join(f.root, 'data-link');
  symlinkSync(dataHome, symParent);
  const extCmd = join(f.secrets, 'ext-cmd.sh');
  writeFileSync(extCmd, `#!/bin/sh\ntouch '${ranMarker}'\ncat '${join(f.secrets, 'app.pem')}'\n`, { mode: 0o700 });
  const symCmd = join(clonesDir, 'link-cmd.sh');
  symlinkSync(extCmd, symCmd);
  const viaSymParent = join(symParent, 'cedarloom', 'clones', 'link-cmd.sh');
  const refusedSym = await runEval(`
    const { appBotLogin } = await import(${JSON.stringify(PLAIN)});
    try { appBotLogin({ client: ${JSON.stringify(CLIENT)}, key: { command: [${JSON.stringify(viaSymParent)}] } }, process.env); process.exit(0); } catch (e) { console.error(e.message); process.exit(1); }
  `, { XDG_DATA_HOME: dataHome });
  assert.equal(refusedSym.status, 1);
  assert.match(refusedSym.stderr, /sandboxed worker can write/);
  assert.equal(existsSync(ranMarker), false);

  const badFile = join(clonesDir, 'app.pem');
  writeFileSync(badFile, f.privateKey, { mode: 0o600 });
  const refusedFile = await runEval(`
    const { appBotLogin } = await import(${JSON.stringify(PLAIN)});
    try { appBotLogin({ client: ${JSON.stringify(CLIENT)}, key: { file: ${JSON.stringify(badFile)} } }, process.env); process.exit(0); } catch (e) { console.error(e.message); process.exit(1); }
  `, { XDG_DATA_HOME: dataHome });
  assert.equal(refusedFile.status, 1);
  assert.match(refusedFile.stderr, /sandboxed worker can read or write/);

  // configuredApp ignores a project cedarloom.json (invalid JSON there would throw if skipProject were dropped).
  const hostileProject = join(f.root, 'hostile-project');
  mkdirSync(hostileProject, { recursive: true });
  writeFileSync(join(hostileProject, 'cedarloom.json'), '{not valid json');
  const ignoredProject = await runEval(`
    const { configuredApp } = await import(${JSON.stringify(PLAIN)});
    console.log(JSON.stringify(configuredApp(process.env)));
  `, {}, hostileProject);
  assert.equal(ignoredProject.status, 0, ignoredProject.stderr);
  assert.equal(JSON.parse(ignoredProject.stdout)?.client, CLIENT);

  // configuredApp returns null when workers.tokens.github is a fine-grained token.
  writeUser(f.configHome, f.sources);
  const fineGrained = await runEval(`
    const { configuredApp } = await import(${JSON.stringify(PLAIN)});
    console.log(JSON.stringify(configuredApp(process.env)));
  `);
  assert.equal(fineGrained.status, 0, fineGrained.stderr);
  assert.equal(JSON.parse(fineGrained.stdout), null);
});

// An ended srt job of the plain provider under state (its XDG_STATE_HOME), its worktree a repository of its own with clone's origin URL
// and remote-tracking refs, detached at origin/HEAD, in a slot of its own outside the job folder, as prepareJob makes it: its id,
// folder and worktree.
function cloneJob(state, clone) {
  const id = randomUUID();
  const dir = join(state, 'cedarloom', 'session', 'plain', id);
  const worktree = join(state, 'cedarloom', 'session', 'plain', 'slots', 'clone-0123456789ab', id);
  for (const folder of [dir, dirname(worktree)]) mkdirSync(folder, { recursive: true });
  gitAt(clone)('init', '-q', worktree);
  const job = gitAt(worktree);
  job('remote', 'add', 'origin', gitAt(clone)('remote', 'get-url', 'origin').toString().trim());
  job('fetch', '-q', '--no-tags', clone, '+refs/remotes/origin/*:refs/remotes/origin/*');
  job('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
  job('checkout', '-q', '--detach', 'origin/HEAD');
  writeFileSync(join(dir, 'job.json'), JSON.stringify({ job: id, pid: 2 ** 22 + 1, started: 'never', repo: clone, worktree, gitDir: join(worktree, '.git'), branch: `feat/${id.slice(0, 8)}`, agent: 'claude', sandbox: 'srt' }));
  writeFileSync(join(dir, 'settings.json'), '{}\n');
  return { id, dir, worktree };
}

// The mode and parsed JSON of the file at path, read through one descriptor opened without following a link.
const settingsFile = (path) => {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try { return [fstatSync(fd).mode & 0o777, JSON.parse(readFileSync(fd, 'utf8'))]; } finally { closeSync(fd); }
};
// The mode and text of the file at path, read the same way.
const settingsText = (path) => {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try { return [fstatSync(fd).mode & 0o777, readFileSync(fd, 'utf8')]; } finally { closeSync(fd); }
};
// The system roots: on Linux /usr, /etc and the folders merged-usr links to /usr, and none of /tmp, /var, /run, /home, /root, /proc or /sys.
const SYSTEM_ROOTS = MAC ? ['/bin', '/sbin', '/usr', '/System', '/Library', '/opt/homebrew', '/opt/local', '/private/etc', '/private/var/db', '/private/var/select'] : ['/usr', '/etc', '/bin', '/sbin', '/lib', '/lib32', '/lib64'];

test('sandbox: srt wraps the CLI as Node.js running the pinned srt with the job\'s settings file, the plugin folders and an env allowlist', (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'sandbox-')));
  const clone = clonedRepo(root);
  const { id, dir, worktree } = cloneJob(join(root, 'state'), clone);
  // srt's own temp folder: on Linux a short path in /tmp, as its bridge sockets need.
  const srtTemp = MAC ? join(dir, 'srt') : srtTempOf(id);
  t.after(() => rmSync(srtTemp, { recursive: true, force: true }));
  mkdirSync(join(dir, 'signing'));
  writeFileSync(join(dir, 'signing', 'key'), 'key\n', { mode: 0o400 });
  const fake = fakeSrt(join(root, 'srt'), '0.0.83');
  mkdirSync(join(root, 'tools'));
  const gh = join(root, 'tools', 'gh'), cli = join(root, 'tools', 'claude');
  for (const file of [gh, cli]) writeFileSync(file, '#!/bin/sh\n', { mode: 0o755 });
  const other = realpathSync(mkdtempSync(join(tmpdir(), 'plugin-')));
  const host = { PATH: join(root, 'tools'), LANG: 'C.UTF-8', TERM: 'xterm', GH_TOKEN: 'gh', GITHUB_TOKEN: 'gh', GH_ENTERPRISE_TOKEN: 'gh', GITHUB_ENTERPRISE_TOKEN: 'gh', SSH_AUTH_SOCK: '/tmp/agent', AWS_SECRET_ACCESS_KEY: 'k', SOME_HOST_VAR: 'x', CLAUDE_CODE_OAUTH_TOKEN: 'oauth', COMPOSE_PROJECT_NAME: 'p', NODE_OPTIONS: '--inspect' };
  // A user config whose organization rules file lies beside it, in the config folder.
  const configHome = join(root, 'config');
  const config = join(configHome, 'cedarloom', 'cedarloom.json'), rules = join(configHome, 'cedarloom', 'organization.md');
  mkdirSync(join(configHome, 'cedarloom'), { recursive: true });
  writeFileSync(rules, '# Rules\n');
  writeFileSync(config, JSON.stringify({ rules: { extra: rules } }));
  const job = { dir, worktree, plugin: PLUGIN, plugins: [other], read: [], configHome, domains: ['models.example.com'], program: fake.cli, git: { gh, name: 'Owner Name', email: 'owner@example.com' } };
  assert.throws(() => srt.wrap({ file: cli, args: [], env: host }, job), /needs its Claude token/);
  // srt by its link, which a change of the link would send elsewhere, and no srt at all.
  for (const program of [join(fake.bin, 'srt'), undefined]) assert.throws(() => srt.wrap({ file: cli, args: [], env: host }, { ...job, program }, WRAP_TOKENS), /is not the real srt file the start checked/);
  const wrapped = srt.wrap({ file: cli, args: ['-p', 'brief'], env: host }, job, WRAP_TOKENS);
  assert.deepEqual([wrapped.file, wrapped.args], [process.execPath, [fake.cli, '--settings', join(dir, 'srt.json'), '--', cli, '--plugin-dir', PLUGIN, '--plugin-dir', other, '-p', 'brief']]);
  const home = join(dir, 'home'), tmp = join(dir, 'tmp');
  const gitSettings = [['credential.helper', ''], ['credential.https://github.com.helper', `!${gh} auth git-credential`], ['url.https://github.com/.insteadOf', 'git@github.com:'], ['url.https://github.com/.insteadOf', 'ssh://git@github.com/'], ['gpg.format', 'ssh'], ['gpg.ssh.program', '/usr/bin/ssh-keygen'], ['user.signingkey', join(dir, 'signing', 'key')], ['commit.gpgsign', 'true'], ['tag.gpgsign', 'true']];
  // No token variable but the Claude one: GH_TOKEN, GITHUB_TOKEN and the enterprise pair would outrank gh's hosts.yml.
  assert.deepEqual(wrapped.env, {
    LANG: 'C.UTF-8', TERM: 'xterm', COMPOSE_PROJECT_NAME: 'p', PATH: `${join(dir, 'bin')}:${join(root, 'tools')}`, HOME: home, TMPDIR: srtTemp, CLAUDE_CODE_TMPDIR: tmp, xcrun_db: join(tmp, 'xcrun_db'),
    CLAUDE_CONFIG_DIR: join(home, '.claude'), XDG_CONFIG_HOME: configHome, NODE_USE_ENV_PROXY: '1',
    CLAUDE_CODE_OAUTH_TOKEN: TOKENS.claude, GH_CONFIG_DIR: join(dir, 'gh'), GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_AUTHOR_NAME: 'Owner Name', GIT_AUTHOR_EMAIL: 'owner@example.com', GIT_COMMITTER_NAME: 'Owner Name', GIT_COMMITTER_EMAIL: 'owner@example.com',
    GIT_CONFIG_COUNT: '9', ...Object.fromEntries(gitSettings.flatMap(([k, v], i) => [[`GIT_CONFIG_KEY_${i}`, k], [`GIT_CONFIG_VALUE_${i}`, v]])),
    CEDARLOOM_SANDBOX: 'srt',
  });
  // The settings file: private, and exactly these rules. Reads open the system, on macOS the literal /var, /tmp and /etc links and five
  // devices, the job's own files, on Linux srt's temp and package folders, the plugins, the user config, the toolchain and Node.js, and
  // no path of the clone's git folder; no allow holds the home or job folder or the signing folder; the secret and container engine
  // folders stay denied, each platform's own.
  const hostHome = realpathSync(homedir());
  const [mode, settings] = settingsFile(join(dir, 'srt.json'));
  assert.equal(mode, 0o600);
  const secrets = ['.ssh', '.config/gh', '.config/glab-cli', '.config/tea', '.config/gt', '.config/gitea', '.config/gitea-cli', '.config/forgejo-cli', '.local/share/forgejo-cli', '.azure', '.codex', '.claude', '.gnupg', '.aws', '.kube', '.docker', '.colima', '.lima', '.rd', '.local/share/containers', '.config/containers', ...(MAC ? ['Library/Keychains', 'Library/Application Support/glab-cli', 'Library/Application Support/tea', 'Library/Application Support/gt', 'Library/Application Support/gitea', 'Library/Application Support/gitea-cli', 'Library/Application Support/forgejo-cli', 'Library/Application Support/Cyborus.forgejo-cli', '.orbstack'] : ['.local/share/keyrings', '.password-store'])];
  const own = [join(dir, 'signing', 'key'), worktree, home, tmp, join(dir, 'bin'), join(dir, 'job.json'), join(dir, 'settings.json'), join(dir, 'gh')];
  const beside = [PLUGIN, other, config, rules, join(root, 'tools'), dirname(realpathSync(process.execPath))];
  assert.deepEqual(settings, {
    network: { allowedDomains: ['models.example.com'], deniedDomains: [], strictAllowlist: true },
    filesystem: {
      denyRead: ['/', ...secrets.map((name) => join(hostHome, name)), ...(MAC ? ['/private/tmp/podman', '/private/var/run/docker.sock'] : ['/run/docker.sock', '/var/run/docker.sock', '/run/podman', '/run/user'])],
      allowRead: MAC
        ? [...SYSTEM_ROOTS, '/var', '/tmp', '/etc', '/dev/null', '/dev/zero', '/dev/random', '/dev/urandom', '/dev/fd', ...own, ...beside]
        : [...SYSTEM_ROOTS, ...own, srtTemp, join(root, 'srt', 'node_modules', '@anthropic-ai', 'sandbox-runtime'), ...beside],
      allowWrite: [worktree, home, tmp],
      denyWrite: [join(worktree, '.cedarloom', 'brief.md'), join(home, '.cedarloom'), join(tmp, '.cedarloom'), join(dir, 'signing'), join(dir, 'gh')],
    },
    ...(MAC ? { enableWeakerNetworkIsolation: true } : {}),
  });
  assert.equal(readdirSync(dir).some((name) => name.startsWith('srt.json.')), false);
  for (const token of Object.values(TOKENS)) assert.equal([...wrapped.args, readFileSync(join(dir, 'srt.json'), 'utf8')].some((text) => text.includes(token)), false);
  // The GitHub token reaches gh as hosts.yml in <job>/gh, private, beside a config.yml of version 1, and nothing else is there.
  assert.deepEqual([statSync(join(dir, 'gh')).mode & 0o777, readdirSync(join(dir, 'gh')).sort(), settingsText(join(dir, 'gh', 'hosts.yml')), settingsText(join(dir, 'gh', 'config.yml'))], [0o700, ['config.yml', 'hosts.yml'], [0o600, '"github.com":\n    oauth_token: "test-gh-token-XYZ"\n'], [0o600, 'version: "1"\n']]);
  // With no sandboxDomains the network is open through the runner's proxy, and srt sends HTTP(S) to its port; without one it refuses.
  const open = { ...job, domains: [] };
  assert.deepEqual([srt.proxied(job), srt.proxied(open)], [false, true]);
  assert.throws(() => srt.wrap({ file: cli, args: [], env: host }, open, WRAP_TOKENS), /the open network needs the port of CedarLoom's proxy/);
  srt.wrap({ file: cli, args: [], env: host }, { ...open, port: 4321 }, WRAP_TOKENS);
  assert.deepEqual(settingsFile(join(dir, 'srt.json'))[1].network, { allowedDomains: [], deniedDomains: [], httpProxyPort: 4321 });
  // A GitHub Enterprise Server host keeps GH_HOST, and hosts.yml holds the token under that host.
  const enterprise = srt.wrap({ file: cli, args: [], env: { ...host, GH_HOST: 'git.example.com' } }, job, WRAP_TOKENS).env;
  assert.deepEqual([enterprise.GH_HOST, enterprise.GH_ENTERPRISE_TOKEN, enterprise.GH_TOKEN, enterprise.GIT_CONFIG_KEY_1, settingsText(join(dir, 'gh', 'hosts.yml'))[1]], ['git.example.com', undefined, undefined, 'credential.https://git.example.com.helper', '"git.example.com":\n    oauth_token: "test-gh-token-XYZ"\n']);
  // gh looks a host up in hosts.yml lowercased, with its port.
  const mixed = srt.wrap({ file: cli, args: [], env: { ...host, GH_HOST: 'Git.Example.COM:8443' } }, job, WRAP_TOKENS).env;
  assert.deepEqual([mixed.GIT_CONFIG_KEY_1, settingsText(join(dir, 'gh', 'hosts.yml'))[1]], ['credential.https://git.example.com:8443.helper', '"git.example.com:8443":\n    oauth_token: "test-gh-token-XYZ"\n']);
  const cloud = srt.wrap({ file: cli, args: [], env: { ...host, GH_HOST: 'acme.ghe.com' } }, job, WRAP_TOKENS).env;
  assert.deepEqual([cloud.GH_HOST, cloud.GH_TOKEN, cloud.GH_ENTERPRISE_TOKEN, settingsText(join(dir, 'gh', 'hosts.yml'))[1]], ['acme.ghe.com', undefined, undefined, '"acme.ghe.com":\n    oauth_token: "test-gh-token-XYZ"\n']);
  // gh reads a subdomain of github.com as github.com, and one of a ghe.com tenant as the tenant's host.
  for (const [given, key] of [['WWW.GitHub.com', 'github.com'], ['api.acme.ghe.com', 'acme.ghe.com']]) {
    srt.wrap({ file: cli, args: [], env: { ...host, GH_HOST: given } }, job, WRAP_TOKENS);
    assert.equal(settingsText(join(dir, 'gh', 'hosts.yml'))[1], `"${key}":\n    oauth_token: "test-gh-token-XYZ"\n`);
  }
  // A non-GitHub issue provider receives its own token variable while GitHub stays out of the environment.
  const linear = srt.wrap({ file: cli, args: [], env: host }, job, { claude: TOKENS.claude, providers: { github: TOKENS.github, linear: 'test-linear-token' } }).env;
  assert.deepEqual([linear.LINEAR_API_KEY, linear.GH_TOKEN, linear.GITHUB_TOKEN], ['test-linear-token', undefined, undefined]);
  // A token of a provider the registry does not list, as a stray variable name, starts nothing.
  assert.throws(() => srt.wrap({ file: cli, args: [], env: host }, job, { claude: TOKENS.claude, providers: { LD_PRELOAD: '/tmp/x.dylib' } }), /LD_PRELOAD is no repository or issue provider/);
  // The job's removal takes srt's temp folder, and a link in its place goes nowhere: the folder it points at stays.
  srt.remove(dir);
  assert.equal(existsSync(srtTemp), false);
  const elsewhere = join(root, 'elsewhere');
  mkdirSync(elsewhere);
  writeFileSync(join(elsewhere, 'kept'), '');
  symlinkSync(elsewhere, srtTemp);
  srt.remove(dir);
  assert.deepEqual(readdirSync(elsewhere), ['kept']);
});

test('sandbox: a worker whose providers name no GitHub runs on its own token without hosts.yml, and one an earlier run left is removed', (t) => {
  const { root, clone, bin } = setup();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { id, dir, worktree } = cloneJob(join(root, 'state'), clone);
  const srtTemp = MAC ? join(dir, 'srt') : srtTempOf(id);
  t.after(() => rmSync(srtTemp, { recursive: true, force: true }));
  mkdirSync(join(dir, 'signing'));
  writeFileSync(join(dir, 'signing', 'key'), 'key\n', { mode: 0o400 });
  mkdirSync(join(dir, 'gh'), { mode: 0o700 });
  writeFileSync(join(dir, 'gh', 'hosts.yml'), 'github.com:\n    oauth_token: "stale-github-token"\n', { mode: 0o600 });
  const fake = fakeSrt(join(root, 'srt'), '0.0.83');
  const job = { dir, worktree, plugin: PLUGIN, plugins: [], read: [], configHome: join(root, 'config'), domains: ['models.example.com'], program: fake.cli, git: { gh: join(bin, 'gh'), name: 'Owner Name', email: 'owner@example.com' } };
  const wrapped = srt.wrap({ file: join(bin, 'claude'), args: [], env: { PATH: bin } }, job, { claude: TOKENS.claude, providers: { gitlab: 'test-gitlab-token-XYZ' } }).env;
  assert.equal(wrapped.GITLAB_TOKEN, 'test-gitlab-token-XYZ');
  assert.deepEqual([existsSync(join(dir, 'gh', 'hosts.yml')), existsSync(join(dir, 'gh', 'config.yml'))], [false, true]);
});

test('sandbox: Jira worker identity forwards JIRA_EMAIL alongside JIRA_URL and configured JIRA_API_TOKEN while dropping host tokens and local config directories', (t) => {
  const { root, clone, bin, brief, plain } = setup();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { id, dir, worktree } = cloneJob(join(root, 'state'), clone);
  const srtTemp = MAC ? join(dir, 'srt') : srtTempOf(id);
  t.after(() => rmSync(srtTemp, { recursive: true, force: true }));
  mkdirSync(join(dir, 'signing'));
  writeFileSync(join(dir, 'signing', 'key'), 'key\n', { mode: 0o400 });
  const fake = fakeSrt(join(root, 'srt'), '0.0.83');
  const gh = join(bin, 'gh'), cli = join(bin, 'claude');
  const job = { dir, worktree, plugin: PLUGIN, plugins: [], read: [], configHome: join(root, 'config'), domains: ['models.example.com'], program: fake.cli, git: { gh, name: 'Owner Name', email: 'owner@example.com' } };
  const host = {
    PATH: bin,
    JIRA_URL: 'https://acme.atlassian.net',
    JIRA_EMAIL: 'bot@example.com',
    JIRA_API_TOKEN: 'host-jira-token',
    GH_CONFIG_DIR: '/host/gh-config',
    GLAB_CONFIG_DIR: '/host/glab-config',
    AZURE_CONFIG_DIR: '/host/azure-config',
  };
  const wrapped = srt.wrap({ file: cli, args: [], env: host }, job, { claude: TOKENS.claude, providers: { github: TOKENS.github, jira: 'test-jira-token-XYZ' } }).env;
  assert.deepEqual([wrapped.JIRA_URL, wrapped.JIRA_EMAIL, wrapped.JIRA_API_TOKEN], ['https://acme.atlassian.net', 'bot@example.com', 'test-jira-token-XYZ']);
  assert.equal(wrapped.GH_CONFIG_DIR, join(dir, 'gh'));
  assert.equal(Object.hasOwn(wrapped, 'GLAB_CONFIG_DIR'), false);
  assert.equal(Object.hasOwn(wrapped, 'AZURE_CONFIG_DIR'), false);
  // Empty JIRA_EMAIL is omitted and host JIRA_API_TOKEN never enters without a configured jira token.
  const empty = srt.wrap({ file: cli, args: [], env: { ...host, JIRA_EMAIL: '' } }, job, WRAP_TOKENS).env;
  assert.equal(Object.hasOwn(empty, 'JIRA_EMAIL'), false);
  assert.equal(Object.hasOwn(empty, 'JIRA_API_TOKEN'), false);
  // plain.mts runEnv keeps JIRA_URL and JIRA_EMAIL for boxEnv and rejects host tokens and local config directories before srtEnv runs.
  assert.deepEqual(['JIRA_URL', 'JIRA_EMAIL'].map(runEnv), [true, true]);
  assert.deepEqual(['JIRA_API_TOKEN', 'GH_CONFIG_DIR', 'GLAB_CONFIG_DIR', 'AZURE_CONFIG_DIR'].map(runEnv), [false, false, false, false]);
  // Through plain.mts start -> runEnv -> boxEnv -> probe -> srt.wrap -> srtEnv end-to-end.
  const probeSrt = fakeSrt(join(root, 'probe-srt'), '0.0.83');
  const probeEnv = join(root, 'probe-env.json');
  writeFileSync(probeSrt.cli, `import { writeFileSync } from 'node:fs';\nif (process.argv[2] === '--version') console.log('0.0.83');\nelse { writeFileSync(${JSON.stringify(probeEnv)}, JSON.stringify(process.env)); process.exit(71); }\n`, { mode: 0o755 });
  const tools = join(root, 'probe-tools');
  mkdirSync(tools);
  for (const tool of ['bwrap', 'socat', 'rg']) writeFileSync(join(tools, tool), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  symlinkSync(installed('git'), join(tools, 'git'));
  const started = plain(['start', '--repo', clone, '--branch', 'main', '--brief-file', brief, '--agent', 'claude', '--permission-mode', 'auto', '--sandbox', 'srt'], {
    PATH: [probeSrt.bin, bin, tools].join(delimiter),
    JIRA_URL: 'https://acme.atlassian.net',
    JIRA_EMAIL: 'bot@example.com',
    JIRA_API_TOKEN: 'host-jira-token',
    GH_CONFIG_DIR: '/host/gh-config',
    GLAB_CONFIG_DIR: '/host/glab-config',
    AZURE_CONFIG_DIR: '/host/azure-config',
  });
  assert.equal(started.status, 3, started.stderr);
  const probed = JSON.parse(readFileSync(probeEnv, 'utf8'));
  assert.deepEqual([probed.JIRA_URL, probed.JIRA_EMAIL], ['https://acme.atlassian.net', 'bot@example.com']);
  assert.equal(Object.hasOwn(probed, 'JIRA_API_TOKEN'), false);
  assert.notEqual(probed.GH_CONFIG_DIR, '/host/gh-config');
  assert.match(probed.GH_CONFIG_DIR, /\/gh$/);
  assert.equal(Object.hasOwn(probed, 'GLAB_CONFIG_DIR'), false);
  assert.equal(Object.hasOwn(probed, 'AZURE_CONFIG_DIR'), false);
});

test('sandbox: the srt settings refuse an allow that holds the home or job folder or lies in the signing folder, a domain that is no host name and an open network without a proxy port', () => {
  const layout = { dir: '/s/job', worktree: '/s/job/worktree', hostHome: '/Users/u', srt: '/opt/srt', read: ['/opt/tool'], domains: ['example.com'] };
  assert.deepEqual(srtSettings(layout).filesystem.allowWrite, ['/s/job/worktree', '/s/job/home', '/s/job/tmp']);
  for (const read of ['/', '/Users', '/Users/u', '/s', '/s/job', '/s/job/signing', '/s/job/signing/other']) assert.throws(() => srtSettings({ ...layout, read: [read] }), /holds the home folder or the job folder, or lies in the signing folder/, read);
  for (const domain of ['https://example.com', 'example.com/x', 'example.com:443', '127.0.0.1', '*', 'localhost', 'Example.com', '*.*.example.com']) assert.throws(() => srtSettings({ ...layout, domains: [domain] }), /is no host name/, domain);
  assert.deepEqual(srtSettings({ ...layout, domains: ['*.example.com'] }).network.allowedDomains, ['*.example.com']);
  for (const port of [undefined, 0, 65536, 1.5]) assert.throws(() => srtSettings({ ...layout, domains: [], port }), /needs the port/, String(port));
});

test('sandbox: srt\'s reach holds the system roots, the install folders of Claude Code, gh and Node.js, and those a PATH tool links to, as the credential check needs them', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'sandbox-')));
  const claude = join(root, 'lib', 'node_modules', '@anthropic-ai', 'claude-code', 'cli.js');
  const gh = join(root, 'Cellar', 'gh', '2.0', 'bin', 'gh');
  for (const file of [claude, gh]) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, '#!/bin/sh\n', { mode: 0o755 });
  }
  // nvm's layout: bin/npm links to ../lib/node_modules/npm/bin/npm-cli.js.
  const npm = join(root, 'nvm', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js');
  mkdirSync(dirname(npm), { recursive: true });
  writeFileSync(npm, '#!/usr/bin/env node\n', { mode: 0o755 });
  mkdirSync(join(root, 'nvm', 'bin'));
  symlinkSync('../lib/node_modules/npm/bin/npm-cli.js', join(root, 'nvm', 'bin', 'npm'));
  // Links that would open code: one to a repository's folder (its parent holds other repositories), one to a file at a repository's top.
  for (const repo of ['repoA', 'repoB']) mkdirSync(join(root, 'code', repo, '.git'), { recursive: true });
  writeFileSync(join(root, 'code', 'repoB', 'run.sh'), '#!/bin/sh\n', { mode: 0o755 });
  symlinkSync(join(root, 'code', 'repoA'), join(root, 'nvm', 'bin', 'proj'));
  symlinkSync(join(root, 'code', 'repoB', 'run.sh'), join(root, 'nvm', 'bin', 'run'));
  // PATH entries in or above a secret folder of the home, which an allow would reopen, with root/home as the home.
  for (const folder of [join(root, 'home', '.ssh', 'bin'), join(root, 'home', '.aws')]) mkdirSync(folder, { recursive: true });
  const was = process.env.HOME;
  process.env.HOME = join(root, 'home');
  let reach;
  try { reach = srt.reach({ PATH: [join(root, 'nvm', 'bin'), join(root, 'home', '.ssh', 'bin'), join(root, 'home', '.aws')].join(delimiter) }, [claude, gh], join(root, 'config')); } finally { process.env.HOME = was; }
  assert.deepEqual(reach.filter((folder) => folder.startsWith(`${join(root, 'home')}/`)), []);
  for (const folder of [...SYSTEM_ROOTS, join(root, 'lib', 'node_modules', '@anthropic-ai', 'claude-code'), join(root, 'Cellar', 'gh', '2.0', 'bin'), dirname(realpathSync(process.execPath)), join(root, 'nvm', 'bin'), join(root, 'nvm', 'lib', 'node_modules', 'npm')]) assert.ok(reach.includes(folder), folder);
  assert.deepEqual(reach.filter((folder) => folder === join(root, 'code') || folder.startsWith(`${join(root, 'code')}/`)), []);
});

test('sandbox: cleanup of a sandboxed job\'s own clone runs nothing its hostile git config names', () => {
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
    ['a worktree link to the clone', (worktree) => { rmSync(worktree, { recursive: true }); symlinkSync(clone, worktree); }, /its worktree is no folder/],
    ['core.worktree', (worktree) => gitAt(worktree)('config', 'core.worktree', elsewhere), /core\.worktree/],
    ['a .git file', (worktree) => { rmSync(join(worktree, '.git'), { recursive: true }); writeFileSync(join(worktree, '.git'), `gitdir: ${join(clone, '.git')}\n`); }, /its \.git is no folder/],
    ['a .git link', (worktree) => { rmSync(join(worktree, '.git'), { recursive: true }); symlinkSync(join(clone, '.git'), join(worktree, '.git')); }, /its \.git is no folder/],
    ['an objects link', (worktree) => { renameSync(join(worktree, '.git', 'objects'), join(elsewhere, `objects-${basename(worktree)}`)); symlinkSync(join(elsewhere, `objects-${basename(worktree)}`), join(worktree, '.git', 'objects')); }, linkedOut],
    // A loose object folder name the fetched objects left free: a fixed one is taken when an object's hash starts with it.
    ['a loose object folder link', (worktree) => { const objects = join(worktree, '.git', 'objects'); symlinkSync(elsewhere, join(objects, Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0')).find((n) => !existsSync(join(objects, n))))); }, linkedOut],
    ['a commondir file', (worktree) => writeFileSync(join(worktree, '.git', 'commondir'), `${join(clone, '.git')}\n`), /commondir/],
    ['an alternates file', (worktree) => { mkdirSync(join(worktree, '.git', 'objects', 'info'), { recursive: true }); writeFileSync(join(worktree, '.git', 'objects', 'info', 'alternates'), `${join(clone, '.git', 'objects')}\n`); }, /alternates borrows objects from another repository/],
    ['a broken alternates link', (worktree) => { mkdirSync(join(worktree, '.git', 'objects', 'info'), { recursive: true }); symlinkSync(join(root, 'gone'), join(worktree, '.git', 'objects', 'info', 'alternates')); }, /alternates borrows objects from another repository/],
  ]) {
    const { id, worktree } = cloneJob(state, clone);
    writeFileSync(join(worktree, 'work.txt'), 'work\n');
    point(worktree);
    const out = spawnSync(process.execPath, [PLAIN, 'cleanup', id, '--salvage', join(root, `saved-${id}`)], { env: { ...process.env, XDG_STATE_HOME: state }, encoding: 'utf8' });
    assert.deepEqual([out.status, JSON.parse(out.stdout).removed, existsSync(worktree), existsSync(join(root, `saved-${id}`))], [1, false, true, false], `${what}: ${out.stdout}${out.stderr}`);
    assert.match(JSON.parse(out.stdout).reason, reason, what);
  }
  // continue refuses a clone with an alternates file before anything moves.
  const { id, dir, worktree } = cloneJob(state, clone);
  writeFileSync(join(worktree, '.git', 'objects', 'info', 'alternates'), `${join(clone, '.git', 'objects')}\n`);
  const continued = spawnSync(process.execPath, [PLAIN, 'continue', id, '--agent', 'claude', '--permission-mode', 'default', '--sandbox', 'srt'], { env: { ...process.env, XDG_STATE_HOME: state }, encoding: 'utf8' });
  assert.deepEqual([continued.status, /the job's clone is kept: its \.git\/objects\/info\/alternates borrows objects/.test(continued.stderr), readdirSync(dir).sort(), existsSync(worktree)], [2, true, ['job.json', 'settings.json'], true], continued.stderr);
});

test('sandbox: job clone survives shared gc: with its base gone from the clone and pruned there, the job keeps its commits, passes fsck and is salvaged, and holds no alternates, local branch or tag of the clone', async () => {
  const { startJob } = await import('../providers/session/plain.mts');
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'sandbox-')));
  const clone = clonedRepo(root);
  // A base branch on origin, never checked out in the clone.
  const seed = gitAt(join(root, 'seed'));
  seed('checkout', '-q', '-b', 'base');
  writeFileSync(join(root, 'seed', 'base.txt'), 'base\n');
  seed('add', 'base.txt');
  seed('commit', '-qm', 'base');
  seed('push', '-q', join(root, 'origin.git'), 'base');
  const tip = seed('rev-parse', 'HEAD').toString().trim();
  // An unpushed local branch of the clone, with a local tag on it.
  const own = gitAt(clone);
  own('checkout', '-q', '-b', 'unpushed');
  writeFileSync(join(clone, 'unpushed.txt'), 'local only\n');
  own('add', 'unpushed.txt');
  own('commit', '-qm', 'unpushed');
  own('-c', 'tag.gpgsign=false', 'tag', 'local-tag');
  own('checkout', '-q', 'main');
  const unpushed = own('rev-parse', 'unpushed:unpushed.txt').toString().trim();
  writeFileSync(join(root, 'brief.md'), 'do it');
  const state = join(root, 'state');
  // prepareJob makes the job's clone; the launch writes job.json as plain's does.
  const writeJob = (s) => writeFileSync(join(s.dir, 'job.json'), JSON.stringify({ job: s.job, pid: 2 ** 22 + 1, started: 'never', repo: s.repo, worktree: s.worktree, gitDir: s.gitDir, branch: s.branch, agent: 'claude', sandbox: 'srt' }));
  const { job: id, worktree } = startJob(['--repo', clone, '--branch', 'feat', '--base', 'base', '--brief-file', join(root, 'brief.md'), '--agent', 'claude', '--permission-mode', 'auto'], join(state, 'cedarloom', 'session', 'plain'), [], writeJob, [], () => true);
  writeFileSync(join(worktree, 'work.txt'), 'work\n');
  gitAt(worktree)('add', 'work.txt');
  gitAt(worktree)('-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'work');
  // The base leaves the clone: its remote-tracking ref and reflogs go, and gc prunes its commit there.
  gitAt(clone)('update-ref', '-d', 'refs/remotes/origin/base');
  gitAt(clone)('reflog', 'expire', '--expire=now', '--all');
  gitAt(clone)('gc', '-q', '--prune=now');
  assert.throws(() => gitAt(clone)('cat-file', '-e', tip));
  assert.equal(gitAt(worktree)('log', '--format=%s', 'origin/main..HEAD').toString(), 'work\nbase\n');
  gitAt(worktree)('fsck', '--connectivity-only');
  assert.equal(existsSync(join(worktree, '.git', 'objects', 'info', 'alternates')), false);
  // The clone's local branches and tags stay out of the job's clone, and so do the objects only they reach.
  assert.equal(gitAt(worktree)('for-each-ref', '--format=%(refname)', 'refs/heads/', 'refs/tags/').toString(), '');
  assert.throws(() => gitAt(worktree)('cat-file', '-e', unpushed));
  const saved = join(root, 'saved');
  const out = spawnSync(process.execPath, [PLAIN, 'cleanup', id, '--salvage', saved], { env: { ...process.env, XDG_STATE_HOME: state }, encoding: 'utf8' });
  assert.deepEqual([out.status, JSON.parse(out.stdout).removed, existsSync(worktree), existsSync(join(saved, 'commits.bundle'))], [0, true, false, true], out.stdout + out.stderr);
});

test('sandbox: the pinned srt contains a worker in a clone of its own: no keys, keyring, git folder of the clone, job files, terminals, sockets or nested sandbox, temp files in its own folder, a commit, fetch and push work, srt\'s placeholders stay out of git, and the network reaches the listed hosts alone', { skip: LIVE_SKIP }, async (t) => {
  const program = pinnedSrt();
  const root = liveRoot('cl-sb-');
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const clone = clonedRepo(root);
  const git = join(clone, '.git');
  gitAt(clone)('repack', '-adq');
  // The clone has a local branch checked out that origin lacks: git clone would name it origin/wip in the job's clone, and origin/HEAD with it.
  gitAt(clone)('checkout', '-q', '-b', 'wip');
  // An srt start with a CLI that writes its result: the provider makes the job's clone and runs the CLI inside, its network open
  // through the runner's proxy. The CLI records whether a tunnel opened to a public host no list names, and to the cloud metadata
  // address through the proxy (--noproxy '' overrides the NO_PROXY srt sets), then waits for go in its home.
  const bin = join(root, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'claude'), `#!/bin/sh
case "$1" in --version) echo '2.1.345 (Claude Code)'; exit 0 ;; plugin) echo '[]'; exit 0 ;; esac
open=$(/usr/bin/curl -s -o /dev/null --max-time 20 -w '%{http_connect}' https://example.com/)
metadata=$(/usr/bin/curl -s -o /dev/null --max-time 20 --noproxy '' -w '%{http_connect}' https://169.254.169.254/)
printf '%s %s' "$open" "$metadata" > "$HOME/net.tmp" && mv "$HOME/net.tmp" "$HOME/net.txt"
i=0
while [ ! -e "$HOME/go" ] && [ $i -lt 600 ]; do sleep 0.1; i=$((i + 1)); done
mkdir -p .cedarloom && printf '{"pr":null,"summary":"ran inside","followUps":[]}\\n' > .cedarloom/result.json
`, { mode: 0o755 });
  writeFileSync(join(root, 'brief.md'), 'do it');
  // The test's own environment and config folder, no variable of the caller's: system programs only, and the fake CLI first.
  const config = join(root, 'config');
  mkdirSync(config);
  const SYSTEM = '/usr/bin:/bin:/usr/sbin:/sbin';
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\n', { mode: 0o755 });
  writeUser(config, credentials(root).sources);
  const env = { PATH: [bin, dirname(SRT), SYSTEM].join(delimiter), XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: config };
  const plain = (...args) => spawnSync(process.execPath, [PLAIN, ...args], { env, encoding: 'utf8' });
  // --repo names a subfolder of the clone, as a watch entry's path may.
  mkdirSync(join(clone, 'sub'));
  const started = plain('start', '--sandbox', 'srt', '--agent', 'claude', '--repo', join(clone, 'sub'), '--branch', 'main', '--brief-file', join(root, 'brief.md'), '--permission-mode', 'auto');
  assert.equal(started.status, 0, started.stderr);
  const { job: id, worktree } = JSON.parse(started.stdout);
  if (!MAC) t.after(() => rmSync(srtTempOf(id), { recursive: true, force: true }));
  const jobDir = join(root, 'state', 'cedarloom', 'session', 'plain', id);
  // A tunnel opened is 200; the proxy refuses one with 403. While the worker runs, its runner listens on 127.0.0.1 alone.
  assert.equal(await waitFor(join(jobDir, 'home', 'net.txt')), '200 403');
  const { pid } = JSON.parse(readFileSync(join(jobDir, 'job.json'), 'utf8'));
  const ports = listening(pid);
  assert.equal(ports.length, 1, ports.join(' '));
  assert.match(ports[0], /^127\.0\.0\.1:\d+$/);
  writeFileSync(join(jobDir, 'home', 'go'), '');
  let status;
  for (let i = 0; i < 300 && (status = JSON.parse(plain('status', id).stdout)).status === 'running'; i++) await new Promise((done) => setTimeout(done, 100));
  assert.deepEqual([status.status, status.sandbox, status.result?.summary], ['done', 'srt', 'ran inside']);
  // done is out before the runner has closed its proxy: its listener goes within its own deadline.
  for (let i = 0; i < 100 && listening(pid).length; i++) await new Promise((done) => setTimeout(done, 100));
  assert.deepEqual(listening(pid), []);
  assert.ok(statSync(join(worktree, '.git')).isDirectory());
  // The job's clone has the clone's remote-tracking refs and origin/HEAD, not its local branches.
  assert.deepEqual([gitAt(worktree)('for-each-ref', '--format=%(refname)', 'refs/remotes/').toString().trim().split('\n'), gitAt(worktree)('symbolic-ref', 'refs/remotes/origin/HEAD').toString().trim()], [['refs/remotes/origin/HEAD', 'refs/remotes/origin/main'], 'refs/remotes/origin/main']);
  assert.equal(gitAt(clone)('worktree', 'list', '--porcelain').toString().split('\n').filter((l) => l.startsWith('worktree ')).length, 1);
  const job = { dir: join(root, 'state', 'cedarloom', 'session', 'plain', id), worktree, plugin: PLUGIN, plugins: [], read: [], configHome: config, domains: [], program, git: { gh: join(bin, 'gh'), name: 't', email: 't@example.com' } };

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
  // The open network through a proxy of this test's own, as a runner hosts one.
  const proxy = await startProxy();
  t.after(() => proxy.close());
  const sandboxed = { ...job, read: [join(root, 'origin.git'), sh], port: proxy.port };
  const ran = (c, cwd = worktree) => new Promise((resolve) => {
    const child = spawn(c.file, c.args, { cwd, env: c.env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (b) => { out += b; });
    child.stderr.on('data', (b) => { out += b; });
    child.on('close', (code) => resolve({ code, out }));
  });
  const inBox = (argv, cwd, box = sandboxed) => ran(srt.wrap({ file: run, args: argv, env: { PATH: SYSTEM } }, box, WRAP_TOKENS), cwd);
  const denied = async (...argv) => {
    const r = await inBox(argv);
    assert.notEqual(r.code, 0, argv.join(' '));
    assert.match(r.out, DENIED, argv.join(' '));
  };
  // The keys, the keychain on macOS, and on Linux the keyring folder and the per-user runtime folder, each where it exists.
  const hostHome = realpathSync(userInfo().homedir);
  const linuxSecrets = [join(hostHome, '.local', 'share', 'keyrings'), process.env.XDG_RUNTIME_DIR || `/run/user/${process.getuid()}`];
  for (const folder of [join(hostHome, '.ssh'), ...(MAC ? [join(hostHome, 'Library', 'Keychains')] : linuxSecrets)]) if (existsSync(folder)) await denied('/bin/ls', folder);
  // The home folder. On Linux bubblewrap makes the folders on the way to each read it allows there, as to srt or the plugin installed
  // in it: only the first of each shows, and no other entry.
  const ways = [...new Set([program, PLUGIN].filter((path) => path.startsWith(`${hostHome}/`)).map((path) => path.slice(hostHome.length + 1).split('/')[0]))];
  if (MAC || !ways.length) await denied('/bin/ls', hostHome);
  else assert.deepEqual((await inBox(['/bin/ls', '-A', hostHome])).out.split('\n').filter(Boolean).sort(), ways.sort());
  assert.equal(readFileSync(join(root, 'seed', 'README.md'), 'utf8'), '# P\n');
  await denied('/bin/cat', join(root, 'seed', 'README.md'));
  await denied(put, join(job.dir, 'job.json'));
  // A terminal of the host: srt mounts a /dev of its own on Linux, whose /dev/pts holds no terminal.
  const tty = MAC ? readdirSync('/dev').filter((name) => /^ttys\d+$/.test(name)).map((name) => join('/dev', name))[0] : readdirSync('/dev/pts').filter((name) => /^\d+$/.test(name)).map((name) => join('/dev/pts', name))[0];
  if (tty) await denied(open, tty);

  // The clone's git folder is out of reach: its objects are not read, and its objects, refs, config and hooks are not written. On
  // Linux srt hides the folder and a write there lands in a throwaway tmpfs: there the host file staying as it was is what counts.
  await denied('/bin/ls', join(git, 'objects'));
  const content = (file) => { try { return readFileSync(file, 'utf8'); } catch { return null; } };
  const unchanged = async (file, ...argv) => {
    const was = content(file);
    if (MAC) await denied(...argv);
    else await inBox(argv);
    assert.equal(content(file), was, argv.join(' '));
  };
  await unchanged(join(git, 'config'), put, join(git, 'config'));
  await unchanged(join(git, 'config'), '/bin/mv', join(git, 'config'), join(git, 'config2'));
  assert.equal(existsSync(join(git, 'config2')), false);
  for (const file of [join(git, 'hooks', 'pre-commit'), join(git, 'refs', 'heads', 'evil'), join(git, 'refs', 'remotes', 'origin', 'evil'), join(git, 'packed-refs'), join(git, 'objects', 'ab', 'cd'), join(git, 'objects', 'info', 'alternates')]) await unchanged(file, put, file);
  const pack = join(git, 'objects', 'pack', readdirSync(join(git, 'objects', 'pack')).find((name) => name.endsWith('.pack')));
  await unchanged(pack, '/bin/rm', pack);
  assert.equal(existsSync(join(git, 'hooks', 'pre-commit')), false);

  // A socket in the private home, by a path relative to it: its full path can pass the room a unix socket path has. connect exits 0
  // once it connects to the socket $1, by Node.js, which every worker reads.
  const home = join(job.dir, 'home');
  const server = spawn(process.execPath, ['-e', "require('net').createServer((s) => { require('fs').appendFileSync('accepted', 'x'); s.end(); }).listen('s.sock')"], { cwd: home });
  t.after(() => server.kill());
  for (let i = 0; i < 100 && !existsSync(join(home, 's.sock')); i++) await new Promise((done) => setTimeout(done, 50));
  const accepted = () => { try { return readFileSync(join(home, 'accepted'), 'utf8').length; } catch { return 0; } };
  const connect = [process.execPath, '-e', "require('net').connect(process.argv[1]).on('connect', () => process.exit(0)).on('error', () => process.exit(1))"];
  assert.equal((await ran({ file: connect[0], args: [...connect.slice(1), 's.sock'], env: { PATH: SYSTEM } }, home)).code, 0);
  for (let i = 0; i < 100 && accepted() < 1; i++) await new Promise((done) => setTimeout(done, 50));
  assert.equal(accepted(), 1);
  assert.notEqual((await inBox([...connect, 's.sock'], home)).code, 0);
  assert.equal(accepted(), 1);

  // Podman's machine socket folder on macOS, whose socket would be a way out: a socket planted there is unlisted and unreachable
  // inside. On Linux seccomp refuses every unix socket, as above.
  if (MAC) {
    const podman = '/private/tmp/podman';
    let made = false;
    try { mkdirSync(podman); made = true; } catch (e) { if (e.code !== 'EEXIST') throw e; }
    const engineSocket = `cl-${process.pid}.sock`;
    const engine = spawn(process.execPath, ['-e', "require('net').createServer((s) => s.end()).listen(process.argv[1])", engineSocket], { cwd: podman });
    t.after(() => { engine.kill(); rmSync(join(podman, engineSocket), { force: true }); if (made) rmSync(podman, { recursive: true, force: true }); });
    for (let i = 0; i < 100 && !existsSync(join(podman, engineSocket)); i++) await new Promise((done) => setTimeout(done, 50));
    assert.equal((await ran({ file: connect[0], args: [...connect.slice(1), engineSocket], env: { PATH: SYSTEM } }, podman)).code, 0);
    await denied('/bin/ls', podman);
    assert.notEqual((await inBox([...connect, join(podman, engineSocket)])).code, 0);
  }

  // No sandbox nests inside: sandbox-exec cannot apply a profile on macOS, and neither bwrap nor unshare makes a namespace on Linux.
  for (const argv of MAC ? [['/usr/bin/sandbox-exec', '-p', '(version 1)(allow default)', '/usr/bin/true']] : [['bwrap', '--ro-bind', '/', '/', '/usr/bin/true'], ['unshare', '-r', '/usr/bin/true']]) {
    // 127 would be a program not found, which proves nothing.
    const r = await inBox(argv);
    assert.ok(r.code !== 0 && r.code !== 127, `${argv.join(' ')}: ${r.code} ${r.out}`);
  }

  // Temp files go under the job's tmp folder: mktemp (the shim first on PATH), mktemp -d, mktemp -t and Node.js's os.tmpdir().
  for (const argv of [['mktemp'], ['mktemp', '-d'], ['mktemp', '-t', 'cl.XXXXXX'], [process.execPath, '-e', 'console.log(require("os").tmpdir())']]) {
    const r = await inBox(argv);
    assert.equal(r.code, 0, `${argv.join(' ')}: ${r.out}`);
    const path = r.out.trim();
    assert.ok(path.startsWith(`${join(job.dir, 'tmp')}/`) || path === join(job.dir, 'tmp'), `${argv.join(' ')}: ${path}`);
    assert.ok(existsSync(path), path);
  }

  // The open network: a tunnel to any public host opens, and none to a loopback, private or link-local address. With sandboxDomains,
  // srt's own proxy opens one to a listed host and refuses one to any other.
  const tunnel = (host, box) => inBox(['/usr/bin/curl', '-s', '-o', '/dev/null', '--max-time', '20', '--noproxy', '', '-w', '%{http_connect}', `https://${host}/`], worktree, box);
  for (const host of ['api.github.com', 'example.org']) assert.equal((await tunnel(host)).out, '200', host);
  for (const host of ['127.0.0.1', '10.0.0.1', '192.168.1.1', '169.254.169.254']) assert.equal((await tunnel(host)).out, '403', host);
  const listed = { ...sandboxed, domains: ['example.org'] };
  assert.equal((await tunnel('example.org', listed)).out, '200');
  assert.equal((await tunnel('example.com', listed)).out, '403');

  // A server on another localhost port is out of reach, directly as through the proxy.
  let reached = 0;
  const local = createServer((socket) => { reached++; socket.end(); });
  await new Promise((done) => local.listen(0, '127.0.0.1', done));
  t.after(() => local.close());
  const direct = await inBox(['/usr/bin/curl', '-s', '-o', '/dev/null', '--max-time', '5', '--noproxy', '*', '-w', '%{http_code}', `http://127.0.0.1:${local.address().port}/`]);
  assert.deepEqual([direct.code === 0, direct.out, reached], [false, '000', 0]);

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

  // srt's write-deny placeholders for the names it protects (srt 0.0.83), which it makes in the checkout on Linux: device files
  // inside, and empty files on the host once a SIGKILL stops srt. The job's info/exclude keeps them out of git add -A inside, and out
  // of git status on the host after a normal run and after a SIGKILL, so no salvage commits them.
  const PROTECTED = ['.gitconfig', '.gitmodules', '.bashrc', '.bash_profile', '.zshrc', '.zprofile', '.profile', '.ripgreprc', '.mcp.json', '.vscode', '.idea', '.claude/commands', '.claude/agents'];
  for (const argv of [[put, join(worktree, 'all.txt')], g('add', '-A'), g('commit', '-qm', 'all')]) {
    const r = await inBox(argv);
    assert.equal(r.code, 0, `${argv.join(' ')}: ${r.out}`);
  }
  assert.equal(gitAt(worktree)('show', '--name-only', '--format=', 'HEAD').toString(), 'all.txt\n');
  assert.equal(gitAt(worktree)('status', '--porcelain', '--untracked-files=all').toString(), '');
  const waiting = srt.wrap({ file: run, args: ['/bin/sleep', '30'], env: { PATH: SYSTEM } }, sandboxed, WRAP_TOKENS);
  const killed = spawn(waiting.file, waiting.args, { cwd: worktree, env: waiting.env, stdio: 'ignore' });
  const placeholder = join(worktree, '.bashrc');
  for (let i = 0; i < 100 && !existsSync(placeholder); i++) await new Promise((done) => setTimeout(done, MAC ? 20 : 50));
  killed.kill('SIGKILL');
  await new Promise((done) => killed.on('close', done));
  assert.equal(existsSync(placeholder), !MAC);
  const ignored = gitAt(worktree)('status', '--porcelain', '--untracked-files=all', '--ignored').toString();
  assert.equal(gitAt(worktree)('status', '--porcelain', '--untracked-files=all').toString(), '', ignored);
  if (!MAC) assert.ok(PROTECTED.every((name) => name.startsWith('.claude/') || ignored.includes(`!! ${name}`)), ignored);

  // A forged object under the id of origin's next tip stays in the job's own git folder: the clone fetches and checks out the real one.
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

  // The real Claude Code, on PATH or where its installers put it, which the start's fake is not.
  const claude = installed('claude', join(userInfo().homedir, '.local', 'bin', 'claude'), '/opt/homebrew/bin/claude', '/usr/local/bin/claude');
  await t.test('Claude Code loads the cedarloom plugin inside', { skip: !claude && !LIVE && 'claude is not installed' }, () => {
    assert.ok(claude, 'CEDARLOOM_SRT_LIVE=1 is set and Claude Code is not installed');
    // Provide a stub cedarloom-skills plugin beside PLUGIN so Claude Code satisfies cedarloom's cross-marketplace dependency inside the isolated sandbox home.
    const skillsStub = join(root, 'cedarloom-skills-stub');
    mkdirSync(join(skillsStub, '.claude-plugin'), { recursive: true });
    writeFileSync(join(skillsStub, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'cedarloom-skills', version: '0.1.0', description: 'sandbox test stub' }));
    // The test token: its model call fails, after the init event.
    const c = srt.wrap({ file: claude, args: ['-p', '--output-format', 'stream-json', '--verbose', '--max-turns', '1', 'Reply OK.'], env: { PATH: `${SYSTEM}:/opt/homebrew/bin:/usr/local/bin` } }, { ...job, plugins: [...job.plugins, skillsStub], port: proxy.port }, WRAP_TOKENS);
    const r = spawnSync(c.file, c.args, { cwd: worktree, env: c.env, encoding: 'utf8', timeout: 120_000 });
    const init = r.stdout.split('\n').filter(Boolean).map((l) => JSON.parse(l)).find((e) => e.type === 'system' && e.subtype === 'init');
    assert.ok(init?.plugins?.some((p) => p.name === 'cedarloom' && p.path === PLUGIN), r.stdout.slice(0, 2000) + r.stderr);
  });

  // gh's config folder with the GitHub token: the worker reads hosts.yml, and cannot write, remove, move or swap it or its folder.
  const gh = join(job.dir, 'gh'), hosts = join(gh, 'hosts.yml');
  const read = await inBox(['/bin/cat', hosts]);
  assert.equal(read.code, 0, 'hosts.yml is not readable inside');
  assert.ok(read.out.includes(`oauth_token: "${TOKENS.github}"`), 'hosts.yml inside holds no test token');
  const swap = script('swap', 'rm -rf "$1"; ln -s / "$1"');
  for (const argv of [[put, hosts], ['/bin/rm', '-f', hosts], ['/bin/mv', hosts, join(home, 'hosts.yml')], [swap, hosts], [put, join(gh, 'other.yml')], ['/bin/mv', gh, join(worktree, 'moved-gh')], ['/bin/rm', '-rf', gh], [swap, gh]]) await denied(...argv);
  assert.deepEqual([lstatSync(gh).isDirectory(), readdirSync(gh).sort(), lstatSync(hosts).isFile()], [true, ['config.yml', 'hosts.yml'], true]);

  // The private home and temp folder stay the host's: the worker cannot move, remove or swap either for a link the next run's
  // settings would follow. Last, as rm -rf empties them.
  for (const folder of [home, join(job.dir, 'tmp')]) {
    await denied('/bin/mv', folder, join(worktree, 'moved'));
    await denied('/bin/rm', '-rf', folder);
    await denied(swap, folder);
    assert.ok(lstatSync(folder).isDirectory(), folder);
  }
});

test('sandbox: an srt worker gets its configured tokens from the guide\'s setup, signs with the staged key as the owner despite a git config it may not read, is resumed on its session, and no token reaches argv, the runner, job files or errors', { skip: LIVE_SKIP || (!GH && !LIVE && 'gh is not installed') }, async (t) => {
  const program = pinnedSrt();
  assert.ok(GH, 'CEDARLOOM_SRT_LIVE=1 is set and gh is not installed');
  const root = liveRoot('cl-sc-');
  // The fixture worker stops before its files go: a failed assertion leaves its CLI waiting for go.
  let id;
  t.after(() => {
    if (id) spawnSync(process.execPath, [PLAIN, 'stop', id], { env, encoding: 'utf8', timeout: 30_000 });
    rmSync(root, { recursive: true, force: true });
    if (id && !MAC) rmSync(srtTempOf(id), { recursive: true, force: true });
  });
  const clone = clonedRepo(root);
  gitAt(clone)('config', 'user.name', 'Owner Name');
  gitAt(clone)('config', 'user.email', 'owner@example.com');
  const { sources } = credentials(root);
  const config = join(root, 'config');
  writeUser(config, sources);
  // sandboxDomains: srt's own proxy holds the worker to that list, and the runner hosts no proxy.
  const user = join(config, 'cedarloom', 'cedarloom.json');
  writeFileSync(user, JSON.stringify({ ...JSON.parse(readFileSync(user, 'utf8')), sandbox: 'srt', sandboxDomains: ['example.org'] }));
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
listed=$(/usr/bin/curl -s -o /dev/null --max-time 20 -w '%{http_connect}' https://example.org/)
other=$(/usr/bin/curl -s -o /dev/null --max-time 20 -w '%{http_connect}' https://example.com/)
printf '%s %s' "$listed" "$other" > "$HOME/net.txt"
env > "$HOME/env.tmp" && mv "$HOME/env.tmp" "$HOME/env.txt"
echo "token $('${GH}' auth token)" >&2
i=0
while [ ! -e "$HOME/go" ] && [ $i -lt 600 ]; do sleep 0.1; i=$((i + 1)); done
echo '{"type":"result","session_id":"${SESSION}"}'
`, { mode: 0o755 });
  writeFileSync(join(root, 'brief.md'), 'do it');
  // Node.js options that would dump the runner's env to its home folder, if they reached it.
  writeFileSync(join(root, 'dump.mjs'), "import { writeFileSync } from 'node:fs';\nif (process.argv.includes('run')) writeFileSync(`${process.env.HOME}/run-env.json`, JSON.stringify(process.env));\n");
  // The test's own environment: the guide's home, system programs, the fake CLI first and the real gh, with host tokens that must not pass.
  const SYSTEM = '/usr/bin:/bin:/usr/sbin:/sbin';
  const env = { HOME: join(root, 'home'), PATH: [bin, dirname(GH), dirname(SRT), SYSTEM].join(delimiter), XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: config, CLAUDE_CODE_OAUTH_TOKEN: 'host-claude-token-XYZ', GH_TOKEN: 'host-gh-token-XYZ', NODE_OPTIONS: `--import=${join(root, 'dump.mjs')}` };
  const plain = (...args) => spawnSync(process.execPath, [PLAIN, ...args], { env, encoding: 'utf8' });
  const started = plain('start', '--sandbox', 'srt', '--agent', 'claude', '--repo', clone, '--branch', 'main', '--brief-file', join(root, 'brief.md'), '--permission-mode', 'auto');
  assert.equal(started.status, 0, started.stderr);
  const out = JSON.parse(started.stdout);
  id = out.job;
  const { worktree } = out;
  const dir = join(root, 'state', 'cedarloom', 'session', 'plain', id), home = join(dir, 'home');
  for (let i = 0; i < 300 && !existsSync(join(home, 'env.txt')); i++) await new Promise((done) => setTimeout(done, 100));

  // No token in the argv of run, while it runs, nor in the CLI's argv. run starts with no Node.js option of the caller's, so no preload
  // sees its env.
  const { pid } = JSON.parse(readFileSync(join(dir, 'job.json'), 'utf8'));
  assert.equal(readFileSync(join(home, 'net.txt'), 'utf8'), '200 403');
  assert.deepEqual(listening(pid), []);
  const listed = execFileSync('/bin/ps', ['-ww', '-o', 'command=', '-p', String(pid)], { encoding: 'utf8' });
  assert.match(listed, /plain\.mts run /);
  assert.equal(existsSync(join(root, 'home', 'run-env.json')), false);
  const args = readFileSync(join(home, 'args.txt'), 'utf8');
  for (const token of Object.values(TOKENS)) assert.deepEqual([listed.includes(token), args.includes(token)], [false, false], token);

  // The configured Claude token, not the host's, and no GitHub token variable, as gh reads hosts.yml in its config folder; gh's
  // credential helper after an empty one, the SSH rewrites, the signing settings and the owner's identity.
  const vars = Object.fromEntries(readFileSync(join(home, 'env.txt'), 'utf8').split('\n').filter(Boolean).map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]));
  const settings = [['credential.helper', ''], ['credential.https://github.com.helper', `!${realpathSync(GH)} auth git-credential`], ['url.https://github.com/.insteadOf', 'git@github.com:'], ['url.https://github.com/.insteadOf', 'ssh://git@github.com/'], ['gpg.format', 'ssh'], ['gpg.ssh.program', '/usr/bin/ssh-keygen'], ['user.signingkey', join(dir, 'signing', 'key')], ['commit.gpgsign', 'true'], ['tag.gpgsign', 'true']];
  const expected = {
    CLAUDE_CODE_OAUTH_TOKEN: TOKENS.claude, GH_TOKEN: undefined, GITHUB_TOKEN: undefined, GH_ENTERPRISE_TOKEN: undefined, GITHUB_ENTERPRISE_TOKEN: undefined, GH_CONFIG_DIR: join(dir, 'gh'), GIT_CONFIG_GLOBAL: '/dev/null',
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
  const job = { dir, worktree, plugin: PLUGIN, plugins: [], read: [sh], configHome: config, domains: ['example.org'], program, git: { gh: GH, name: 'Owner Name', email: 'owner@example.com' } };
  const inBox = (argv) => new Promise((resolve) => {
    const c = srt.wrap({ file: run, args: argv, env: { PATH: SYSTEM } }, job, WRAP_TOKENS);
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
  // On Linux a write beside the key lands in a throwaway tmpfs, as srt hides the job folder: there the host folder staying as it was
  // is what counts.
  const beside = [['/bin/ln', '-s', '/etc/hosts', join(signing, 'other')], ['/bin/mv', signing, join(dir, 'moved')]];
  for (const argv of [[put, staged], ['/bin/rm', '-f', staged], ['/bin/mv', staged, join(home, 'key')], ['/bin/ln', '-sf', '/etc/hosts', staged], ['/bin/chmod', '600', staged], ['/bin/rm', '-rf', signing], ['/bin/cat', sources.tokens.github.file], ...(MAC ? beside : [])]) {
    const r = await inBox(argv);
    assert.notEqual(r.code, 0, argv.join(' '));
    assert.match(r.out, DENIED, argv.join(' '));
  }
  for (const argv of MAC ? [] : beside) await inBox(argv);
  assert.deepEqual([...stagedKey(staged, key), readdirSync(signing)], [true, true, 0o400, ['key']]);
  // Its output may hold a token: no assertion message shows it.
  const filled = await inBox([fill]);
  assert.equal(filled.code, 0, 'git credential fill failed inside the sandbox');
  assert.ok(filled.out.split('\n').includes(`password=${TOKENS.github}`), 'git credential fill gave no test token');
});
