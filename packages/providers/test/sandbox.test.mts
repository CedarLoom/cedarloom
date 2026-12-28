import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { generateKeyPairSync, randomUUID, verify } from 'node:crypto';
import { chmodSync, closeSync, constants, existsSync, fstatSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer as createHttpsServer } from 'node:https';
import { createServer, type AddressInfo } from 'node:net';
import { homedir, tmpdir, userInfo } from 'node:os';
import { basename, delimiter, dirname, isAbsolute, join } from 'node:path';
import type { Duplex } from 'node:stream';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { Command, SandboxJob } from '@cedarloom/contracts/sandbox';
import { groupAlive } from '@cedarloom/shared/process-group';
import { codexHome } from '../../shared/test/codex-home.mts';
import { pluginList } from '../../shared/test/fake-claude.mts';
import { clonedRepo, gitAt } from '../../shared/test/git-repo.mts';
import { killGroup } from '../../shared/test/leftovers.mts';

// The staged key's content match, regular-file type and mode, read through one descriptor opened without following a link.
const stagedKey = (path: string, key: string) => {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const st = fstatSync(fd);
    return [readFileSync(fd, 'utf8') === key, st.isFile(), st.mode & 0o777];
  } finally { closeSync(fd); }
};

const PLAIN = fileURLToPath(new URL('../src/session/plain.mts', import.meta.url));
const PLUGIN = realpathSync(fileURLToPath(new URL('../../../plugins/cedarloom/', import.meta.url)));
const { runEnv } = await import('../src/session/start.mts');
const { srt, srtSettings, configFiles } = await import('../src/sandbox/srt.mts');
const { docker, podman } = await import('../src/sandbox/container.mts');
const { startProxy } = await import('../src/sandbox/proxy.mts');
const MAC = process.platform === 'darwin';
// The test tokens, which no file, argv or error of the provider may hold.
const TOKENS = { claude: 'test-claude-token-XYZ', github: 'test-gh-token-XYZ' };
// The tokens as the start and the runner hand them to wrap, by provider name.
const WRAP_TOKENS = { agent: { env: 'CLAUDE_CODE_OAUTH_TOKEN', value: TOKENS.claude }, providers: { github: TOKENS.github } };
// The PATH folders of this test process, and the srt among them: the live tests run it, and no other test sees it.
const FOLDERS = (process.env['PATH'] ?? '').split(delimiter).filter((folder) => isAbsolute(folder));
// A program on PATH, else where its installers put it.
const installed = (name: string, ...places: string[]) => [...FOLDERS.map((folder) => join(folder, name)), ...places].find((file) => existsSync(file));
const SRT = installed('srt');
const GIT = installed('git') ?? 'git';
const NO_SRT = FOLDERS.filter((folder) => !existsSync(join(folder, 'srt'))).join(delimiter);
// The real gh, which a live srt worker pushes with.
const GH = installed('gh', '/opt/homebrew/bin/gh', '/usr/local/bin/gh');
// CEDARLOOM_SRT_LIVE=1, as the run before a push and the srt-linux job set it, fails the live tests instead of skipping them without srt.
const LIVE = process.env['CEDARLOOM_SRT_LIVE'] === '1';
const LIVE_SKIP = !SRT && !LIVE ? 'srt is not installed: install @anthropic-ai/sandbox-runtime@0.0.84, or set CEDARLOOM_SRT_LIVE=1 to fail here' : false;
// The TCP ports process pid listens on, by lsof.
const LSOF = ['/usr/sbin/lsof', '/usr/bin/lsof'].find((file) => existsSync(file)) ?? 'lsof';
const listening = (pid: number) => spawnSync(LSOF, ['-a', '-p', String(pid), '-iTCP', '-sTCP:LISTEN', '-n', '-P', '-Fn'], { encoding: 'utf8' }).stdout.split('\n').filter((line) => line.startsWith('n')).map((line) => line.slice(1));
// Removes a test's root once each job's detached runner it started has ended with its process group, killed after 30 s: a runner
// still writes in the job folder after the result a test waits for, and a removal racing it fails with ENOTEMPTY.
async function removeRoot(root: string, state = join(root, 'state')) {
  const jobs = join(state, 'cedarloom', 'session', 'plain');
  for (const job of existsSync(jobs) ? readdirSync(jobs) : []) {
    let pid;
    try { ({ pid } = JSON.parse(readFileSync(join(jobs, job, 'job.json'), 'utf8'))); } catch { continue; }
    for (let i = 0; i < 300 && groupAlive(pid); i++) await new Promise((done) => setTimeout(done, 100));
    if (groupAlive(pid)) killGroup(pid);
  }
  rmSync(root, { recursive: true, force: true });
}

// Whether ready came true within two minutes, a limit only a hung worker reaches: a loaded machine takes many times a quiet one's time.
async function until(ready: () => unknown) {
  for (const end = Date.now() + 120_000; Date.now() < end;) {
    if (ready()) return true;
    await new Promise((done) => setTimeout(done, 100));
  }
  return false;
}
// The result file of the job in folder dir once its worker's process group has ended, null for none: a shell makes the file empty
// before it writes the text, so the file alone is no sign of a result.
async function resultOf(dir: string, worktree: string) {
  const { pid } = JSON.parse(readFileSync(join(dir, 'job.json'), 'utf8'));
  await until(() => !groupAlive(pid));
  try { return readFileSync(join(worktree, '.cedarloom', 'result.json'), 'utf8'); } catch { return null; }
}

// A live test's temp folder, short: a unix socket path has room for 104 bytes on macOS and 108 on Linux.
const liveRoot = (prefix: string) => realpathSync(mkdtempSync(join(MAC ? '/private/tmp' : tmpdir(), prefix)));
// srt's own temp folder for a job on Linux, which a live test removes with its root (srt.mts srtTemp).
const srtTempOf = (id: string) => `/tmp/cedarloom-srt-${id}`;
// What a denied read or write prints inside: Seatbelt refuses it; bubblewrap shows no file there, a read-only one, or a mount point.
const DENIED = MAC ? /Operation not permitted/ : /No such file|Read-only file system|Permission denied|Device or resource busy/;

// The real srt file, checked against the pin, which a live test runs: a missing or other srt fails it.
function pinnedSrt() {
  assert.ok(SRT, 'CEDARLOOM_SRT_LIVE=1 is set and no srt is on PATH');
  const file = realpathSync(SRT);
  assert.equal(execFileSync(process.execPath, [file, '--version'], { encoding: 'utf8' }).trim(), '0.0.84');
  return file;
}

// A fake srt package in folder, whose cli.js prints version for --version, and for any other call the GitHub token it gets on stderr
// and exit code 71, or with run the command after its -- as given, with the seccomp helper of each processor srt ships unless seccomp
// is false; and a bin folder whose srt links to it: that folder and the cli.js.
function fakeSrt(folder: string, version: string, { run = false, seccomp = true } = {}) {
  const pkg = join(folder, 'node_modules', '@anthropic-ai', 'sandbox-runtime');
  mkdirSync(join(pkg, 'dist'), { recursive: true });
  writeFileSync(join(pkg, 'package.json'), '{"name":"@anthropic-ai/sandbox-runtime","type":"module"}\n');
  const other = run
    ? "const at = process.argv.indexOf('--');\nprocess.exit(spawnSync(process.argv[at + 1], process.argv.slice(at + 2), { stdio: 'inherit' }).status ?? 1);\n"
    : "console.error('probe failed', process.env.GH_TOKEN); process.exit(71);\n";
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
function signingKey(folder: string, passphrase = '') {
  const key = join(folder, passphrase ? 'locked' : 'key');
  execFileSync('/usr/bin/ssh-keygen', ['-q', '-t', 'ed25519', '-N', passphrase, '-C', 'cedarloom-test', '-f', key]);
  return key;
}

// The test tokens and a key where the guide keeps them, in ~/.local/share/cedarloom-secrets with root/home as the home folder, each a
// file only this user reads, and the user config's workers sources naming them.
function credentials(root: string) {
  const dir = join(root, 'home', '.local', 'share', 'cedarloom-secrets');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(join(dir, 'claude'), `${TOKENS.claude}\n`, { mode: 0o600 });
  writeFileSync(join(dir, 'gh'), `  ${TOKENS.github}\n`, { mode: 0o600 });
  return { dir, sources: { claudeToken: { file: join(dir, 'claude') }, tokens: { github: { file: join(dir, 'gh') } }, signingKey: { file: signingKey(dir) } } };
}
const writeUser = (configHome: string, workers: object) => {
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
  for (const cli of ['claude', 'codex', 'agy']) writeFileSync(join(bin, cli), `#!/bin/sh\ncase "$1" in --version) echo '2.1.354 (Claude Code)'; exit 0 ;; esac\n${pluginList()}\ntouch '${marker}'\n`, { mode: 0o755 });
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  // The outer sandbox runs no setuid ps: this one finds no process, as the ended job's has none.
  writeFileSync(join(bin, 'ps'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  const brief = join(root, 'brief.md');
  writeFileSync(brief, 'do it');
  const { dir: secrets, sources } = credentials(root);
  const configHome = join(root, 'config');
  writeUser(configHome, sources);
  const env = { ...process.env, HOME: join(root, 'home'), PATH: `${bin}${delimiter}${NO_SRT}`, XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: configHome, CODEX_HOME: codexHome(), CLAUDE_CONFIG_DIR: join(root, 'claude') };
  const plain = (args: string[], extra = {}) => spawnSync(process.execPath, [PLAIN, ...args], { env: { ...env, ...extra }, encoding: 'utf8' });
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
  const install = 'npm install -g @anthropic-ai/sandbox-runtime@0.0.84';
  const writable = fakeSrt(join(state, 'cedarloom', 'tools'), '0.0.84');
  // An srt outside, one of whose node_modules packages links into the state folder.
  const linked = fakeSrt(join(root, 'linked'), '0.0.84');
  mkdirSync(join(state, 'cedarloom', 'planted'), { recursive: true });
  symlinkSync(join(state, 'cedarloom', 'planted'), join(root, 'linked', 'node_modules', 'planted'));
  // A PATH of an srt and the fake CLIs, with fakes of srt's Linux tools, bwrap running script unless it is null, and the real git: no
  // real bwrap is on it.
  const linux = (name: string, script: string | null, srtBin = fakeSrt(join(root, name), '0.0.84').bin) => {
    const tools = join(root, `${name}-tools`);
    mkdirSync(tools);
    const programs: [tool: string, text: string][] = [['socat', 'exit 0'], ['rg', 'exit 0']];
    if (script !== null) programs.push(['bwrap', script]);
    for (const [tool, text] of programs) writeFileSync(join(tools, tool), `#!/bin/sh\n${text}\n`, { mode: 0o755 });
    symlinkSync(GIT, join(tools, 'git'));
    return [srtBin, bin, tools].join(delimiter);
  };
  let restricted = false;
  try { restricted = readFileSync('/proc/sys/kernel/apparmor_restrict_unprivileged_userns', 'utf8').trim() === '1'; } catch { /* no AppArmor setting */ }
  const cases = [
    ['no srt', path, 'srt is in no absolute folder of PATH: install it with npm install -g @anthropic-ai/sandbox-runtime@0.0.84'],
    ['another version', `${fakeSrt(join(root, 'old'), '0.0.82').bin}${delimiter}${path}`, `srt --version prints 0.0.82, and CedarLoom runs srt 0.0.84 only: ${install}`],
    ['a folder a worker writes', `${writable.bin}${delimiter}${path}`, `srt's ${writable.cli} overlaps ${join(state, 'cedarloom')}, which a worker can write: install srt outside it, as with ${install}`],
    ['a module linked into a folder a worker writes', `${linked.bin}${delimiter}${path}`, `srt's ${join(state, 'cedarloom', 'planted')} overlaps ${join(state, 'cedarloom')}, which a worker can write: install srt outside it, as with ${install}`],
    // The probe's output holds the GitHub token, which the reason shows replaced.
    ['a failing probe', linux('pinned', 'exit 0'), 'the sandbox did not start for this job, exit code 71: probe failed [token]'],
    // On Linux: a missing tool, a package without the seccomp helper, and a bubblewrap that makes no user namespace, by AppArmor or else.
    ...(MAC ? [] : [
      ['no bwrap', linux('nobwrap', null), 'srt needs bwrap, which this machine lacks: install them with sudo apt-get install bubblewrap socat ripgrep openssh-client, or your distribution\'s packages of those tools'],
      ['no seccomp helper', linux('noseccomp', 'exit 0', fakeSrt(join(root, 'noseccomp'), '0.0.84', { seccomp: false }).bin), `srt has no seccomp helper for this ${process.arch} processor in ${join(root, 'noseccomp', 'node_modules', '@anthropic-ai', 'sandbox-runtime')}, and without one a worker opens unix sockets: install srt again with ${install}`],
      ['no user namespace', linux('userns', 'echo \'bwrap: setting up uid map: Permission denied\' >&2; exit 1'), restricted ? 'bubblewrap cannot make a user namespace, as AppArmor restricts them: run sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0, or grant bwrap userns in an AppArmor profile' : 'bubblewrap cannot make a user namespace (exit code 1): bwrap: setting up uid map: Permission denied'],
    ]),
  ];
  // srt's temp folders on Linux, outside the job folder: a refused start or continue leaves none, the failing probe's included. Only
  // those of real job ids: proxy.test.mts, which may run meanwhile, makes one for a job folder named job.
  const temps = () => (MAC ? [] : readdirSync('/tmp').filter((name) => /^cedarloom-srt-[0-9a-f]{8}-/.test(name)).sort());
  const before = temps();
  for (const [what, PATH, reason] of cases) {
    const started = plain(['start', '--repo', clone, '--branch', 'main', '--brief-file', brief, '--agent', 'claude', '--permission-mode', 'auto', '--sandbox', 'srt'], { PATH });
    assert.equal(started.status, 3, `${what}: ${started.stderr}`);
    assert.equal(started.stderr, `refused start: srt: ${reason}\n`, what);
    assert.deepEqual([existsSync(marker), jobs(), worktrees(), temps()], [false, [id], 1, before], what);
    // A continue takes the same check: the case that runs the probe stands for the others.
    if (what !== 'a failing probe') continue;
    const continued = plain(['continue', id, '--agent', 'claude', '--permission-mode', 'auto', '--sandbox', 'srt', '--brief-file', brief], { PATH });
    assert.equal(continued.status, 3, `${what}: ${continued.stderr}`);
    assert.equal(continued.stderr, `refused start: srt: ${reason}\n`, what);
    assert.deepEqual([existsSync(marker), jobs(), existsSync(worktree), temps()], [false, [id], true, before], what);
  }
});

test('step output paths: plain start and continue --sandbox srt give srt each --read folder to read, and refuse one that holds a secret folder', (t) => {
  const { root, clone, bin, brief, plain } = setup();
  t.after(() => removeRoot(root));
  const state = join(root, 'state');
  // An srt whose probe keeps the settings file it was given, then fails, so the start ends there.
  const fake = fakeSrt(join(root, 'kept'), '0.0.84');
  const kept = join(root, 'kept.json');
  writeFileSync(fake.cli, `import { copyFileSync } from 'node:fs';\nif (process.argv[2] === '--version') { console.log('0.0.84'); process.exit(0); }\ncopyFileSync(process.argv[process.argv.indexOf('--settings') + 1], ${JSON.stringify(kept)});\nprocess.exit(71);\n`, { mode: 0o755 });
  const tools = join(root, 'tools');
  mkdirSync(tools);
  for (const tool of ['socat', 'rg', 'bwrap']) writeFileSync(join(tools, tool), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  symlinkSync(GIT, join(tools, 'git'));
  const PATH = [fake.bin, bin, tools].join(delimiter);
  const outputs = join(root, 'run.out', 'look');
  mkdirSync(outputs, { recursive: true });
  const read = () => { const { filesystem } = JSON.parse(readFileSync(kept, 'utf8')); rmSync(kept); return filesystem; };
  const started = plain(['start', '--repo', clone, '--branch', 'main', '--brief-file', brief, '--agent', 'claude', '--permission-mode', 'auto', '--sandbox', 'srt', '--read', outputs], { PATH });
  assert.equal(started.status, 3, started.stderr);
  const first = read();
  assert.deepEqual([first.allowRead.includes(outputs), first.allowWrite.some((p: string) => outputs.startsWith(p))], [true, false]);
  // A continue gives the folders its job recorded again.
  const { id } = cloneJob(state, clone);
  const job = join(state, 'cedarloom', 'session', 'plain', id, 'job.json');
  writeFileSync(job, JSON.stringify({ ...JSON.parse(readFileSync(job, 'utf8')), reads: [outputs] }));
  const continued = plain(['continue', id, '--agent', 'claude', '--permission-mode', 'auto', '--sandbox', 'srt', '--brief-file', brief], { PATH });
  assert.equal(continued.status, 3, continued.stderr);
  assert.ok(read().allowRead.includes(outputs));
  // A folder that holds a secret folder of the home folder starts nothing.
  const secret = join(root, 'home', '.ssh');
  mkdirSync(secret, { recursive: true });
  const refused = plain(['start', '--repo', clone, '--branch', 'main', '--brief-file', brief, '--agent', 'claude', '--permission-mode', 'auto', '--sandbox', 'srt', '--read', secret], { PATH, HOME: join(root, 'home') });
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /or a secret folder, which no worker reads/);
  assert.equal(existsSync(kept), false);
});

test('start worktree sandbox: under srt a linked worktree of the clone, and the clone itself, are refused before anything starts, and a repository of its own goes on to the sandbox and stays after its failed start', () => {
  const { root, clone, bin, marker, brief, plain, jobs } = setup();
  // An srt and the fake CLIs, with fakes of srt's Linux tools and the real git: the probe fails, as no real srt runs.
  const tools = join(root, 'tools');
  mkdirSync(tools);
  for (const tool of ['socat', 'rg', 'bwrap']) writeFileSync(join(tools, tool), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  symlinkSync(GIT, join(tools, 'git'));
  const PATH = [fakeSrt(join(root, 'srt'), '0.0.84').bin, bin, tools].join(delimiter);
  const start = (worktree: string) => plain(['start', '--repo', clone, '--branch', 'main', '--worktree', worktree, '--brief-file', brief, '--agent', 'claude', '--permission-mode', 'auto', '--sandbox', 'srt'], { PATH });
  const linked = join(root, 'linked');
  gitAt(clone)('worktree', 'add', '-q', '--detach', linked, 'origin/HEAD');
  for (const worktree of [linked, clone]) {
    const refused = start(worktree);
    assert.equal(refused.status, 2, refused.stderr);
    assert.match(refused.stderr, /a sandboxed worker needs a repository of its own/);
  }
  assert.deepEqual([existsSync(marker), jobs(), existsSync(linked)], [false, [], true]);
  const { worktree: own } = cloneJob(join(root, 'other'), clone);
  const probed = start(own);
  assert.equal(probed.status, 3, probed.stderr);
  assert.match(probed.stderr, /the sandbox did not start for this job/);
  assert.deepEqual([existsSync(marker), jobs(), existsSync(join(own, '.git'))], [false, [], true]);
});

test('sandbox: under srt a Codex or Antigravity worker and a plugin without an install folder are refused before any worktree', () => {
  const { clone, marker, brief, plain, jobs, worktrees } = setup();
  const start = (...args: string[]) => plain(['start', '--repo', clone, '--branch', 'main', '--brief-file', brief, '--permission-mode', 'auto', '--sandbox', 'srt', ...args]);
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

test('sandbox credentials: the guide\'s setup resolves; a missing source, one a worker reaches, an unreadable, group- or world-readable file, a FIFO, a link, a failing, slow or silent command and a key with a passphrase refuse the start with exit 3 before any worktree, naming the key and no value', async () => {
  const { root, clone, bin, marker, brief, plain, env, jobs, worktrees, secrets, sources, configHome } = setup();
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
  const file = (name: string, mode: number) => {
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
  const sh = (script: string, arg = 'x') => ({ command: ['/bin/sh', '-c', script, arg] });
  const cases = [
    { tokens: {} },
    { claudeToken: undefined },
    { signingKey: undefined },
    { tokens: { github: { file: join(secrets, 'none') } } },
    { tokens: { github: { file: reached } } },
    { tokens: { github: { file: toolchain } } },
    { tokens: { github: { command: [swapped] } } },
    // Root reads any file: the case holds for every other user.
    ...(process.getuid?.() === 0 ? [] : [{ tokens: { github: file('unreadable', 0o000) } }]),
    { tokens: { github: file('group', 0o640) } },
    { claudeToken: file('world', 0o604) },
    { tokens: { github: { file: fifo } } },
    { tokens: { github: { file: link } } },
    { tokens: { github: sh('echo "$0"; echo leaked-stderr-XYZ >&2; exit 4', TOKENS.github) } },
    { tokens: { github: sh('echo leaked-stderr-XYZ >&2') } },
    { signingKey: { file: signingKey(secrets, 'test-passphrase') } },
  ];
  const key = readFileSync(sources.signingKey.file, 'utf8');
  const check = (change: (typeof cases)[number] | typeof slow, refused: { status: number | null; stderr: string }) => {
    const at = JSON.stringify(change);
    assert.equal(refused.status, 3, `${at}: ${refused.stderr}`);
    const named = 'tokens' in change ? 'tokens.github' : Object.keys(change)[0];
    assert.ok(refused.stderr.includes(`workers.${named}`), `${at}: ${refused.stderr}`);
    for (const secret of [TOKENS.claude, TOKENS.github, 'leaked-stderr-XYZ', 'test-passphrase', key.split('\n')[2] ?? '']) assert.equal(refused.stderr.includes(secret), false, at);
    assert.deepEqual([existsSync(marker), jobs(), worktrees()], [false, [], 1], at);
    if ('tokens' in change && change.tokens?.github && 'file' in change.tokens.github && change.tokens.github.file === toolchain) assert.ok(refused.stderr.includes(`workers.tokens.github: ${toolchain} lies in ${bin}, which a sandboxed worker can read or write`), refused.stderr);
  };
  // The slow command runs out its 10 seconds beside the other cases, on a user config of its own.
  const slow = { claudeToken: sh('echo "$0"; exec sleep 30', TOKENS.claude) };
  const slowHome = join(root, 'config-slow');
  writeUser(slowHome, { ...sources, ...slow });
  const waiting = spawn(process.execPath, [PLAIN, ...start], { env: { ...env, XDG_CONFIG_HOME: slowHome }, stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = '';
  waiting.stderr.on('data', (b) => { stderr += b; });
  const ended = new Promise<number | null>((resolve) => { waiting.on('close', resolve); });
  for (const change of cases) {
    writeUser(configHome, { ...sources, ...change });
    check(change, plain(start));
  }
  check(slow, { status: await ended, stderr });
  assert.equal(existsSync(join(root, 'state', 'cedarloom', 'session', 'plain')), false);
});

// An ended srt job of the plain provider under state (its XDG_STATE_HOME), its worktree a repository of its own with clone's origin URL
// and remote-tracking refs, detached at origin/HEAD, in a slot of its own outside the job folder, as prepareJob makes it: its id,
// folder and worktree.
function cloneJob(state: string, clone: string) {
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
const settingsFile = (path: string) => {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try { return [fstatSync(fd).mode & 0o777, JSON.parse(readFileSync(fd, 'utf8'))]; } finally { closeSync(fd); }
};
// The system roots: on Linux /usr, /etc and the folders merged-usr links to /usr, and none of /tmp, /var, /run, /home, /root, /proc or /sys.
const SYSTEM_ROOTS = MAC ? ['/bin', '/sbin', '/usr', '/System', '/Library', '/opt/homebrew', '/opt/local', '/private/etc', '/private/var/db', '/private/var/select'] : ['/usr', '/etc', '/bin', '/sbin', '/lib', '/lib32', '/lib64'];

// The App's client ID, the tokens the fake API mints, and the start's arguments for setup's clone and brief.
const CLIENT = 'Iv23liTEST0001';
const MINTED = 'ghs_TESTminted0001', RENEWED = 'ghs_TESTrenewed0002';
const startArgs = (s: { clone: string; brief: string }) => ['start', '--repo', s.clone, '--branch', 'main', '--brief-file', s.brief, '--agent', 'claude', '--permission-mode', 'auto', '--sandbox', 'srt'];

// A request the fake GitHub API got, and its answer to one: the status and body, or null to answer never.
type ApiRequest = { method: string | undefined; path: string | undefined; authorization: string | undefined; body: unknown };
type Answer = (request: ApiRequest) => [status: number, body: unknown] | null;
// How a process ended.
type Ended = { status: number | null; stdout: string; stderr: string };

// setup's environment with a GitHub App as workers.tokens.github, its key a throwaway RSA key, origin acme/widgets through an SSH
// alias, and a fake GitHub API over TLS on 127.0.0.1 with a certificate openssl makes here, which GH_HOST names and NODE_EXTRA_CA_CERTS
// trusts. The API records each request (method, path, Authorization, JSON body) and answers it with answer(request): [status, body],
// or null to answer never; by default the installation and a token of MINTED. Also a job folder for run, with a fake srt that runs the
// CLI as given and a fake gh that prints the token it gets, and runJob: run spawned as launch spawns it, with input on its stdin.
async function appFixture(t: TestContext) {
  const s = setup();
  t.after(() => removeRoot(s.root));
  const tls = join(s.root, 'tls');
  mkdirSync(tls);
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', join(tls, 'key.pem'), '-out', join(tls, 'cert.pem'), '-days', '1', '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1'], { stdio: 'ignore' });
  const minting = (token: string, minutes: number): Answer => (r) => (r.method === 'GET' && r.path === '/api/v3/repos/acme/widgets/installation' ? [200, { id: 42 }]
    : r.method === 'POST' && r.path === '/api/v3/app/installations/42/access_tokens' ? [201, { token, expires_at: new Date(Date.now() + minutes * 60_000).toISOString(), repository_selection: 'selected', permissions: { contents: 'write', pull_requests: 'write', metadata: 'read' } }] : [404, {}]);
  const api: { requests: ApiRequest[]; answer: Answer } = { requests: [], answer: minting(MINTED, 60) };
  const sockets = new Set<Duplex>();
  const server = createHttpsServer({ key: readFileSync(join(tls, 'key.pem')), cert: readFileSync(join(tls, 'cert.pem')) }, (req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      const request = { method: req.method, path: req.url, authorization: req.headers.authorization, body: body ? JSON.parse(body) : null };
      api.requests.push(request);
      const answer = api.answer(request);
      if (answer) res.writeHead(answer[0], { 'Content-Type': 'application/json' }).end(JSON.stringify(answer[1]));
    });
  });
  server.on('connection', (socket) => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)); });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => { server.close(); for (const socket of sockets) socket.destroy(); });
  const host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
  writeFileSync(join(s.secrets, 'app.pem'), privateKey, { mode: 0o600 });
  writeUser(s.configHome, { ...s.sources, tokens: { github: { app: { client: CLIENT, key: { file: join(s.secrets, 'app.pem') } } } } });
  gitAt(s.clone)('remote', 'set-url', 'origin', 'gh-test:acme/widgets.git');
  // ssh -G as the owner's ssh config resolves the aliases: gh-test to the fake API's host, but for user forge (a Match user block) and
  // gh-other to another forge.
  writeFileSync(join(s.bin, 'ssh'), `#!/bin/sh\n[ "$1 $2" = '-G --' ] || exit 2\ncase "$3" in forge@gh-test|forge@github.example) echo 'hostname gitlab.com' ;; gh-test|*@gh-test) echo 'hostname 127.0.0.1' ;; gh-other|*@gh-other) echo 'hostname gitlab.com' ;; *) echo "hostname $3" ;; esac\n`, { mode: 0o755 });
  const env = { ...s.env, GH_HOST: host, NODE_EXTRA_CA_CERTS: join(tls, 'cert.pem') };
  const plain = (args: string[], more = {}) => new Promise<Ended>((resolve) => {
    const child = spawn(process.execPath, [PLAIN, ...args], { env: { ...env, ...more }, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    child.stdout.on('data', (b) => { stdout += b; });
    child.stderr.on('data', (b) => { stderr += b; });
    child.on('close', (status) => resolve({ status, stdout, stderr }));
  });
  const id = randomUUID(), dir = join(s.root, id), worktree = join(dir, 'worktree');
  if (!MAC) t.after(() => rmSync(srtTempOf(id), { recursive: true, force: true }));
  for (const folder of [worktree, join(dir, 'signing'), join(s.root, 'tools')]) mkdirSync(folder, { recursive: true });
  execFileSync('git', ['init', '-q', worktree]);
  writeFileSync(join(dir, 'signing', 'key'), 'key\n', { mode: 0o400 });
  writeFileSync(join(dir, 'settings.json'), '{}\n');
  const gh = join(s.root, 'tools', 'gh');
  // gh reads GH_ENTERPRISE_TOKEN for a host other than github.com and *.ghe.com, as the fake API's is.
  writeFileSync(gh, '#!/bin/sh\nprintf \'%s\\n\' "$GH_ENTERPRISE_TOKEN"\n', { mode: 0o755 });
  const fake = fakeSrt(join(s.root, 'srt-run'), '0.0.84', { run: true });
  const mint = { client: CLIENT, key: privateKey, api: `https://${host}/api/v3`, repo: 'acme/widgets', proxy: {} };
  const runJob = (cli: string, input: unknown) => new Promise<{ status: number | null; stderr: string; argv: string }>((resolve) => {
    const job = { dir, worktree, plugin: PLUGIN, scripts: PLUGIN, plugins: [], read: [], configHome: s.configHome, domains: ['example.org'], program: fake.cli, git: { gh, name: 't', email: 't@example.com', provider: 'github', origin: 'https://github.com' } };
    writeFileSync(join(dir, 'output.jsonl'), '');
    const runner = spawn(process.execPath, [PLAIN, 'run', join(dir, 'output.jsonl'), cli, JSON.stringify({ agent: 'claude', mode: 'auto' }), 'srt', JSON.stringify(job)], { cwd: dir, env: { PATH: '/usr/bin:/bin', HOME: join(s.root, 'home'), GH_HOST: host, NODE_EXTRA_CA_CERTS: env.NODE_EXTRA_CA_CERTS }, stdio: ['pipe', 'ignore', 'pipe'] });
    let stderr = '';
    runner.stderr.on('data', (b) => { stderr += b; });
    runner.stdin.end(JSON.stringify(input));
    runner.on('close', (status) => resolve({ status, stderr, argv: runner.spawnargs.join(' ') }));
  });
  const input = (expires: number) => ({ ...WRAP_TOKENS, providers: { github: MINTED }, mint: { ...mint, expires } });
  return { ...s, api, minting, host, privateKey, publicKey, plain, dir, input, runJob };
}

// The header and payload of the JWT an Authorization header carries, and whether publicKey verifies its RS256 signature.
function jwtOf(authorization: string, publicKey: string) {
  const [header, payload, signature = ''] = authorization.replace(/^Bearer /, '').split('.');
  const json = (part = '') => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
  return { header: json(header), payload: json(payload), valid: verify('sha256', Buffer.from(`${header}.${payload}`), publicKey, Buffer.from(signature, 'base64url')) };
}

test('sandbox: app token per job: the start mints a GitHub App token for origin\'s repository alone with Contents and Pull requests write and a JWT the App\'s key signed, run hands it to the job\'s gh for the run alone, and no token, key or JWT reaches argv, job files, output or errors', async (t) => {
  const f = await appFixture(t);
  const started = await f.plain(startArgs(f));
  // Past the credentials, the sandbox's own check refuses: no srt is on PATH here.
  assert.equal(started.status, 3, started.stderr);
  assert.match(started.stderr, /^refused start: srt: srt is in no absolute folder of PATH/);
  assert.deepEqual(f.api.requests.map((r) => [r.method, r.path]), [['GET', '/api/v3/repos/acme/widgets/installation'], ['POST', '/api/v3/app/installations/42/access_tokens']]);
  assert.deepEqual(f.api.requests[1]?.body, { repositories: ['widgets'], permissions: { contents: 'write', pull_requests: 'write' } });
  for (const request of f.api.requests) {
    const jwt = jwtOf(request.authorization ?? '', f.publicKey);
    assert.deepEqual([jwt.header, jwt.payload.iss, jwt.payload.exp - jwt.payload.iat, jwt.valid], [{ alg: 'RS256', typ: 'JWT' }, CLIENT, 600, true]);
  }
  const key = f.privateKey.split('\n')[1] ?? '', jwt = f.api.requests[0]?.authorization?.slice(7, 40) ?? '';
  for (const secret of [MINTED, key, jwt]) assert.equal(started.stdout.includes(secret) || started.stderr.includes(secret), false);
  assert.deepEqual([existsSync(f.marker), f.jobs(), f.worktrees()], [false, [], 1]);

  // run as launch starts it: the CLI records its argv, its environment, what the gh on its PATH gets and the job's token file.
  const cli = join(f.root, 'tools', 'claude');
  writeFileSync(cli, `#!/bin/sh\nprintf '%s\\n' "$@" > '${join(f.root, 'argv.txt')}'\nenv > '${join(f.root, 'env.txt')}'\ngh > '${join(f.root, 'gh.txt')}'\ncat '${join(f.dir, 'app', 'token')}' > '${join(f.root, 'token.txt')}'\n`, { mode: 0o755 });
  const ran = await f.runJob(cli, f.input(Date.now() + 60 * 60_000));
  assert.equal(ran.status, 0, ran.stderr);
  assert.equal(readFileSync(join(f.root, 'gh.txt'), 'utf8'), `${MINTED}\n`);
  assert.equal(readFileSync(join(f.root, 'token.txt'), 'utf8'), MINTED);
  const env = readFileSync(join(f.root, 'env.txt'), 'utf8');
  for (const text of [readFileSync(join(f.root, 'argv.txt'), 'utf8'), ran.argv, ran.stderr, env]) {
    for (const secret of text === env ? [key] : [MINTED, key]) assert.equal(text.includes(secret), false);
  }
  // srt lets the worker read the job's app folder, write none of it, and never read the App's key.
  const { allowRead, allowWrite } = JSON.parse(readFileSync(join(f.dir, 'srt.json'), 'utf8')).filesystem;
  const under = (path: string, folder: string) => path === folder || path.startsWith(folder.endsWith('/') ? folder : `${folder}/`), app = join(f.dir, 'app');
  assert.deepEqual([allowRead.includes(app), allowWrite.some((p: string) => under(app, p) || under(p, app)), allowRead.some((p: string) => under(join(f.secrets, 'app.pem'), p))], [true, false, false]);
  // The token file goes with the run.
  assert.equal(existsSync(join(f.dir, 'app')), false);
});

test('sandbox credentials: a GitHub App mint that fails, at 401, 404, an expiry too soon, no token or other permissions, refuses the start with exit 3 before any worktree, naming the key and never the key or JWT', async (t) => {
  const f = await appFixture(t);
  const later = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();
  const installed = (token: () => [number, unknown]): Answer => (r) => (r.method === 'GET' ? [200, { id: 42 }] : token());
  const cases: [answer: Answer, reason: string][] = [
    [() => [401, { message: 'Bad credentials' }], 'HTTP 401'],
    [() => [404, { message: 'Not Found' }], 'HTTP 404'],
    [installed(() => [201, { token: MINTED, expires_at: later(5) }]), 'expires_at'],
    [installed(() => [201, { token: 'not a token', expires_at: later(60) }]), 'no valid token'],
    [installed(() => [201, { token: MINTED, expires_at: later(60), permissions: { contents: 'write', pull_requests: 'write', workflows: 'write' } }]), 'other permissions'],
  ];
  for (const [answer, reason] of cases) {
    f.api.requests.length = 0;
    f.api.answer = answer;
    const refused = await f.plain(startArgs(f));
    assert.equal(refused.status, 3, `${reason}: ${refused.stderr}`);
    assert.ok(refused.stderr.startsWith('refused start: srt: workers.tokens.github: ') && refused.stderr.includes(reason), refused.stderr);
    const jwt = f.api.requests[0]?.authorization?.slice(7, 40);
    for (const secret of [MINTED, f.privateKey.split('\n')[1] ?? '', ...(jwt ? [jwt] : [])]) assert.equal(refused.stderr.includes(secret), false, reason);
    assert.deepEqual([existsSync(f.marker), f.jobs(), f.worktrees()], [false, [], 1], reason);
  }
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
  // An ssh:// origin on the gh host goes through ssh -G too.
  gitAt(f.clone)('remote', 'set-url', 'origin', 'ssh://forge@github.example/acme/widgets.git');
  const url = await f.plain(startArgs(f), { GH_HOST: 'github.example' });
  assert.equal(url.status, 3, url.stderr);
  assert.match(url.stderr, /^refused start: srt: workers\.tokens\.github: origin's ssh destination forge@github\.example goes to gitlab\.com, not to github\.example, the host gh asks/);
  // One the check cannot read, as with a password, refuses; an empty port goes to ssh -G without -p.
  gitAt(f.clone)('remote', 'set-url', 'origin', 'ssh://forge:secret@github.example/acme/widgets.git');
  const unread = await f.plain(startArgs(f), { GH_HOST: 'github.example' });
  assert.equal(unread.status, 3, unread.stderr);
  assert.match(unread.stderr, /^refused start: srt: workers\.tokens\.github: origin's ssh URL holds a user, host or port ssh -G cannot be given/);
  gitAt(f.clone)('remote', 'set-url', 'origin', 'ssh://forge@github.example:/acme/widgets.git');
  const empty = await f.plain(startArgs(f), { GH_HOST: 'github.example' });
  assert.equal(empty.status, 3, empty.stderr);
  assert.match(empty.stderr, /origin's ssh destination forge@github\.example goes to gitlab\.com/);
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
  assert.equal(f.api.requests.length, 0);
  // The same repository passes the credentials: past them, the sandbox's own check refuses, as no srt is on PATH here.
  writeFileSync(record, JSON.stringify({ ...JSON.parse(readFileSync(record, 'utf8')), app: 'acme/widgets' }));
  const same = await f.plain(['continue', id, '--agent', 'claude', '--permission-mode', 'auto', '--sandbox', 'srt', '--brief-file', f.brief]);
  assert.match(same.stderr, /^refused start: srt: srt is in no absolute folder of PATH/);
  assert.ok(f.api.requests.some((r) => r.path === '/api/v3/repos/acme/widgets/installation'), JSON.stringify(f.api.requests));
});

test('sandbox: renewal: with 14 minutes left run mints a new token at once, which the running worker\'s gh then gets and worker.log never shows; a failed renewal leaves the worker running', async (t) => {
  const f = await appFixture(t);
  const cli = join(f.root, 'tools', 'claude');
  // Calls gh until it gets the renewed token, then says so, and prints the token on stderr too, which worker.log hides.
  writeFileSync(cli, `#!/bin/sh\ni=0\nuntil [ "$(gh)" = ${RENEWED} ] || [ $i -ge 200 ]; do sleep 0.1; i=$((i + 1)); done\n[ "$(gh)" = ${RENEWED} ] && echo 'gh got the renewed token' >&2\necho "token $(gh)" >&2\n`, { mode: 0o755 });
  f.api.answer = f.minting(RENEWED, 60);
  const renewed = await f.runJob(cli, f.input(Date.now() + 14 * 60_000));
  assert.equal(renewed.status, 0, renewed.stderr);
  assert.match(renewed.stderr, /gh got the renewed token\n.*token \[token\]/);
  assert.deepEqual([renewed.stderr.includes(RENEWED), renewed.stderr.includes(MINTED), existsSync(join(f.dir, 'app'))], [false, false, false]);

  // A token request that fails: the worker, which waits until the API saw it, runs on to its end.
  const go = join(f.root, 'go'), ran = join(f.root, 'ran');
  f.api.answer = (r) => (r.method === 'GET' ? [200, { id: 42 }] : (writeFileSync(go, ''), [500, {}]));
  writeFileSync(cli, `#!/bin/sh\ni=0\nuntil [ -e '${go}' ] || [ $i -ge 200 ]; do sleep 0.1; i=$((i + 1)); done\nsleep 0.5\ntouch '${ran}'\n`, { mode: 0o755 });
  const failed = await f.runJob(cli, f.input(Date.now() + 14 * 60_000));
  assert.deepEqual([failed.status, existsSync(ran)], [0, true], failed.stderr);
  assert.match(failed.stderr, /the GitHub App token was not renewed: the token request answered HTTP 500/);
});

test('sandbox: plain start --sandbox srt rewrites an SSH alias origin in the job clone to https and pushes with the minted App token', async (t) => {
  const s = setup();
  t.after(() => removeRoot(s.root));
  const execPath = execFileSync('/usr/bin/git', ['--exec-path'], { encoding: 'utf8' }).trim();
  const httpBackend = join(execPath, 'git-http-backend');
  const projectRoot = join(s.root, 'srv');
  const bare = join(projectRoot, 'acme', 'widgets.git');
  mkdirSync(bare, { recursive: true });
  gitAt(bare)('init', '-q', '--bare', '-b', 'main');
  gitAt(bare)('config', 'http.receivepack', 'true');
  const hostClone = join(s.root, 'host-clone');
  gitAt(s.root)('clone', '-q', bare, hostClone);
  gitAt(hostClone)('config', 'user.email', 'owner@example.com');
  gitAt(hostClone)('config', 'user.name', 'Owner');
  gitAt(hostClone)('config', 'commit.gpgsign', 'false');
  writeFileSync(join(hostClone, 'README.md'), 'init\n');
  gitAt(hostClone)('add', 'README.md');
  gitAt(hostClone)('commit', '-qm', 'init');
  gitAt(hostClone)('push', '-q', 'origin', 'HEAD:refs/heads/main');
  gitAt(hostClone)('remote', 'set-url', 'origin', 'gh-test:acme/widgets.git');

  // Local HTTPS server handles both GitHub App token minting (/api/v3/...) and git-http-backend push (/acme/widgets.git/...).
  const tls = join(s.root, 'tls');
  mkdirSync(tls);
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', join(tls, 'key.pem'), '-out', join(tls, 'cert.pem'), '-days', '1', '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1'], { stdio: 'ignore' });
  const authSeen: string[] = [];
  const sockets = new Set<Duplex>();
  const server = createHttpsServer({ key: readFileSync(join(tls, 'key.pem')), cert: readFileSync(join(tls, 'cert.pem')) }, (req, res) => {
    const url = req.url ?? '/';
    if (url.startsWith('/api/v3/')) {
      req.resume();
      req.on('end', () => {
        if (req.method === 'GET' && url === '/api/v3/repos/acme/widgets/installation') {
          res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ id: 42 }));
        } else if (req.method === 'POST' && url === '/api/v3/app/installations/42/access_tokens') {
          res.writeHead(201, { 'Content-Type': 'application/json' }).end(JSON.stringify({ token: MINTED, expires_at: new Date(Date.now() + 60 * 60_000).toISOString(), repository_selection: 'selected', permissions: { contents: 'write', pull_requests: 'write', metadata: 'read' } }));
        } else {
          res.writeHead(404).end('{}');
        }
      });
      return;
    }
    const auth = req.headers.authorization;
    if (!auth || !auth.startsWith('Basic ')) {
      res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="git"' }).end('auth required');
      return;
    }
    const decoded = Buffer.from(auth.slice(6), 'base64').toString('utf8');
    authSeen.push(decoded);
    const [pathInfo, query = ''] = url.split('?');
    const cgi = spawn(httpBackend, [], {
      env: {
        PATH: process.env['PATH'],
        GIT_PROJECT_ROOT: projectRoot,
        GIT_HTTP_EXPORT_ALL: '1',
        PATH_INFO: pathInfo,
        QUERY_STRING: query,
        REQUEST_METHOD: req.method ?? 'GET',
        CONTENT_TYPE: req.headers['content-type'] ?? '',
        REMOTE_USER: decoded.split(':')[0] ?? 'x-access-token',
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    req.pipe(cgi.stdin);
    const chunks: Buffer[] = [];
    cgi.stdout.on('data', (c) => chunks.push(c));
    cgi.on('close', () => {
      const buf = Buffer.concat(chunks);
      const sep = buf.indexOf('\r\n\r\n');
      const headerText = (sep >= 0 ? buf.subarray(0, sep) : buf).toString('utf8');
      const body = sep >= 0 ? buf.subarray(sep + 4) : Buffer.alloc(0);
      let status = 200;
      const headers: Record<string, string> = {};
      for (const line of headerText.split('\r\n')) {
        const idx = line.indexOf(':');
        if (idx < 0) continue;
        const k = line.slice(0, idx).trim();
        const v = line.slice(idx + 1).trim();
        if (k.toLowerCase() === 'status') status = Number(v.split(' ')[0]) || 200;
        else headers[k] = v;
      }
      res.writeHead(status, headers).end(body);
    });
  });
  server.on('connection', (sock) => { sockets.add(sock); sock.on('close', () => sockets.delete(sock)); });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => { server.close(); for (const sock of sockets) sock.destroy(); });
  const host = `127.0.0.1:${(server.address() as AddressInfo).port}`;

  // Configure GitHub App credentials and fake srt/ssh/gh/claude so plain start --sandbox srt runs end-to-end.
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
  writeFileSync(join(s.secrets, 'app.pem'), privateKey, { mode: 0o600 });
  writeUser(s.configHome, { ...s.sources, tokens: { github: { app: { client: CLIENT, key: { file: join(s.secrets, 'app.pem') } } } } });
  const fake = fakeSrt(join(s.root, 'srt-alias'), '0.0.84', { run: true });
  for (const tool of ['bwrap', 'socat', 'rg']) writeFileSync(join(s.bin, tool), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  writeFileSync(join(s.bin, 'ssh'), `#!/bin/sh
if [ "$1" = '-G' ]; then
  shift
  if [ "$1" = '-p' ]; then shift 2; fi
  [ "$1" = '--' ] || exit 2
  case "$2" in gh-test|*@gh-test) echo 'hostname 127.0.0.1' ;; *) echo "hostname $2" ;; esac
  exit 0
fi
exec /usr/bin/git upload-pack '${bare}'
`, { mode: 0o755 });
  // Fake gh answers `gh auth git-credential get` with the minted App token from GH_ENTERPRISE_TOKEN.
  writeFileSync(join(s.bin, 'gh'), `#!/bin/sh
if [ "$1 $2 $3" = 'auth git-credential get' ]; then
  cat >/dev/null
  printf 'protocol=https\\nhost=%s\\nusername=x-access-token\\npassword=%s\\n' "$GH_HOST" "$GH_ENTERPRISE_TOKEN"
  exit 0
fi
exit 1
`, { mode: 0o755 });
  // Fake claude inside the sandbox commits and pushes to origin (which must now be the rewritten https URL).
  writeFileSync(join(s.bin, 'claude'), `#!/bin/sh
if [ "$1" = '--version' ]; then echo '2.1.354 (Claude Code)'; exit 0; fi
${pluginList()}
ref="feat-$(basename "$PWD")"
echo "pushed via https ($ref)" > change.txt
/usr/bin/git add change.txt
/usr/bin/git -c commit.gpgsign=false commit -qm 'alias push'
/usr/bin/git -c http.sslCAInfo='${join(tls, 'cert.pem')}' push origin "HEAD:refs/heads/$ref"
mkdir -p .cedarloom
/usr/bin/git rev-parse HEAD > .cedarloom/pushed-sha.txt
printf '{"pr":null,"summary":"pushed","followUps":[]}\\n' > .cedarloom/result.json
`, { mode: 0o755 });

  const startPath = `${fake.bin}:${s.bin}:/usr/bin:/bin`;
  const startEnv = { ...s.env, PATH: startPath, GH_HOST: host, NODE_EXTRA_CA_CERTS: join(tls, 'cert.pem'), GIT_SSH_COMMAND: undefined, GIT_SSH: undefined };
  const waitWorker = (wt: string) => until(() => existsSync(join(wt, '.cedarloom', 'result.json')) && existsSync(join(wt, '.cedarloom', 'pushed-sha.txt')));
  const started = await new Promise<Ended>((resolve) => {
    const child = spawn(process.execPath, [PLAIN, 'start', '--repo', hostClone, '--branch', 'feat-alias', '--base', 'main', '--brief-file', s.brief, '--agent', 'claude', '--permission-mode', 'auto', '--sandbox', 'srt'], { env: startEnv, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    child.stdout.on('data', (b) => { stdout += b; });
    child.stderr.on('data', (b) => { stderr += b; });
    child.on('close', (status) => resolve({ status, stdout, stderr }));
  });
  assert.equal(started.status, 0, started.stderr);
  const { job: id, worktree } = JSON.parse(started.stdout);
  if (!MAC) t.after(() => rmSync(srtTempOf(id), { recursive: true, force: true }));

  // Host clone keeps its SSH alias; the job clone gets the provider's HTTPS clone URL.
  assert.equal(gitAt(hostClone)('remote', 'get-url', 'origin').toString().trim(), 'gh-test:acme/widgets.git');
  assert.equal(gitAt(worktree)('remote', 'get-url', 'origin').toString().trim(), `https://${host}/acme/widgets.git`);

  // Wait for the sandboxed worker to push and write result.json, then verify token auth and bare repo ref.
  assert.equal(await waitWorker(worktree), true, 'worker finished SCP alias push');
  const pushedSha = readFileSync(join(worktree, '.cedarloom', 'pushed-sha.txt'), 'utf8').trim();
  assert.ok(authSeen.includes(`x-access-token:${MINTED}`), JSON.stringify(authSeen));
  assert.equal(gitAt(bare)('rev-parse', `refs/heads/feat-${basename(worktree)}`).toString().trim(), pushedSha);

  // ssh:// alias also works through appRepository, rewrites to HTTPS on start, and pushes with the minted App token.
  gitAt(hostClone)('remote', 'set-url', 'origin', 'ssh://git@gh-test/acme/widgets.git');
  const startedScheme = await new Promise<Ended>((resolve) => {
    const child = spawn(process.execPath, [PLAIN, 'start', '--repo', hostClone, '--branch', 'feat-scheme', '--base', 'main', '--brief-file', s.brief, '--agent', 'claude', '--permission-mode', 'auto', '--sandbox', 'srt'], { env: startEnv, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    child.stdout.on('data', (b) => { stdout += b; });
    child.stderr.on('data', (b) => { stderr += b; });
    child.on('close', (status) => resolve({ status, stdout, stderr }));
  });
  assert.equal(startedScheme.status, 0, startedScheme.stderr);
  const { job: id2, worktree: wt2 } = JSON.parse(startedScheme.stdout);
  if (!MAC) t.after(() => rmSync(srtTempOf(id2), { recursive: true, force: true }));
  assert.equal(gitAt(wt2)('remote', 'get-url', 'origin').toString().trim(), `https://${host}/acme/widgets.git`);
  assert.equal(await waitWorker(wt2), true, 'worker finished ssh:// alias push');
  const pushedSha2 = readFileSync(join(wt2, '.cedarloom', 'pushed-sha.txt'), 'utf8').trim();
  assert.equal(gitAt(bare)('rev-parse', `refs/heads/feat-${basename(wt2)}`).toString().trim(), pushedSha2);
});

test('sandbox: srt wraps the CLI as Node.js running the pinned srt with the job\'s settings file, the plugin folders and an env allowlist', (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'sandbox-')));
  const clone = clonedRepo(root);
  const { id, dir, worktree } = cloneJob(join(root, 'state'), clone);
  // srt's own temp folder: on Linux a short path in /tmp, as its bridge sockets need.
  const srtTemp = MAC ? join(dir, 'srt') : srtTempOf(id);
  t.after(() => rmSync(srtTemp, { recursive: true, force: true }));
  mkdirSync(join(dir, 'signing'));
  writeFileSync(join(dir, 'signing', 'key'), 'key\n', { mode: 0o400 });
  const fake = fakeSrt(join(root, 'srt'), '0.0.84');
  mkdirSync(join(root, 'tools'));
  const gh = join(root, 'tools', 'gh'), cli = join(root, 'tools', 'claude');
  for (const file of [gh, cli]) writeFileSync(file, '#!/bin/sh\n', { mode: 0o755 });
  const other = realpathSync(mkdtempSync(join(tmpdir(), 'plugin-')));
  const host = { PATH: join(root, 'tools'), LANG: 'C.UTF-8', TERM: 'xterm', GH_TOKEN: 'gh', GITHUB_TOKEN: 'gh', SSH_AUTH_SOCK: '/tmp/agent', AWS_SECRET_ACCESS_KEY: 'k', SOME_HOST_VAR: 'x', CLAUDE_CODE_OAUTH_TOKEN: 'oauth', COMPOSE_PROJECT_NAME: 'p', NODE_OPTIONS: '--inspect' };
  // A user config whose organization rules file and a repository's local rules file lie beside it, in the config folder; a second
  // repository names the local file in another spelling, which is read and mounted once.
  const configHome = join(root, 'config');
  const config = join(configHome, 'cedarloom', 'cedarloom.json'), rules = join(configHome, 'cedarloom', 'organization.md'), local = join(configHome, 'cedarloom', 'acme-app.md');
  mkdirSync(join(configHome, 'cedarloom'), { recursive: true });
  writeFileSync(rules, '# Rules\n');
  writeFileSync(local, '# Local\n');
  writeFileSync(config, JSON.stringify({ rules: { extra: rules }, repos: { 'acme/app': { rules: { extra: local } }, 'acme/web': { rules: { extra: `${configHome}/cedarloom/./acme-app.md` } } } }));
  // Each file once, so a container engine never sees two mounts at one target.
  assert.deepEqual(configFiles(configHome).map((f) => f.at), [config, rules, local]);
  const job = { dir, worktree, repo: clone, plugin: PLUGIN, scripts: PLUGIN, plugins: [other], read: [], configHome, domains: ['models.example.com'], program: fake.cli, git: { gh, name: 'Owner Name', email: 'owner@example.com', provider: 'github', origin: 'https://github.com' } };
  assert.throws(() => srt.wrap({ file: cli, args: [], env: host }, job), /needs its Claude token/);
  // srt by its link, which a change of the link would send elsewhere, and no srt at all.
  const { program: checked, ...unchecked } = job;
  assert.equal(checked, fake.cli);
  for (const other of [{ ...job, program: join(fake.bin, 'srt') }, unchecked]) assert.throws(() => srt.wrap({ file: cli, args: [], env: host }, other, WRAP_TOKENS), /is not the real srt file the start checked/);
  const wrapped = srt.wrap({ file: cli, args: ['-p', 'brief'], env: host }, job, WRAP_TOKENS);
  assert.deepEqual([wrapped.file, wrapped.args], [process.execPath, [fake.cli, '--settings', join(dir, 'srt.json'), '--', cli, '--plugin-dir', PLUGIN, '--plugin-dir', other, '-p', 'brief']]);
  const home = join(dir, 'home'), tmp = join(dir, 'tmp');
  const gitSettings = [['credential.helper', ''], ['credential.https://github.com.helper', `!'${gh}' auth git-credential`], ['url.https://github.com/.insteadOf', 'git@github.com:'], ['url.https://github.com/.insteadOf', 'ssh://git@github.com/'], ['gpg.format', 'ssh'], ['gpg.ssh.program', '/usr/bin/ssh-keygen'], ['user.signingkey', join(dir, 'signing', 'key')], ['commit.gpgsign', 'true'], ['tag.gpgsign', 'true']];
  assert.deepEqual(wrapped.env, {
    LANG: 'C.UTF-8', TERM: 'xterm', COMPOSE_PROJECT_NAME: 'p', PATH: `${join(dir, 'bin')}:${join(root, 'tools')}`, HOME: home, TMPDIR: srtTemp, CLAUDE_CODE_TMPDIR: tmp, xcrun_db: join(tmp, 'xcrun_db'),
    CLAUDE_CONFIG_DIR: join(home, '.claude'), XDG_CONFIG_HOME: configHome, NODE_USE_ENV_PROXY: '1',
    CLAUDE_CODE_OAUTH_TOKEN: TOKENS.claude, GH_TOKEN: TOKENS.github, GH_CONFIG_DIR: join(home, '.config', 'gh'), GIT_CONFIG_GLOBAL: '/dev/null',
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
  const own = [join(dir, 'signing', 'key'), worktree, home, tmp, join(dir, 'bin'), join(dir, 'job.json'), join(dir, 'settings.json'), join(dir, 'env.sh')];
  const beside = [PLUGIN, other, config, rules, local, join(root, 'tools'), dirname(realpathSync(process.execPath))];
  // A full Xcode, as on GitHub's macOS runners, lies outside the system roots and opens its Contents folder; the command line tools do not.
  const selected = MAC ? realpathSync(execFileSync('/usr/bin/xcode-select', ['-p'], { env: {}, encoding: 'utf8' }).trim()) : '';
  if (selected.endsWith('.app/Contents/Developer')) beside.push(dirname(selected));
  assert.deepEqual(settings, {
    network: { allowedDomains: ['models.example.com'], deniedDomains: [], strictAllowlist: true },
    filesystem: {
      denyRead: ['/', ...secrets.map((name) => join(hostHome, name)), ...(MAC ? ['/private/tmp/podman', '/private/var/run/docker.sock'] : ['/run/docker.sock', '/var/run/docker.sock', '/run/podman', '/run/user'])],
      allowRead: MAC
        ? [...SYSTEM_ROOTS, '/var', '/tmp', '/etc', '/dev/null', '/dev/zero', '/dev/random', '/dev/urandom', '/dev/fd', ...own, ...beside]
        : [...SYSTEM_ROOTS, ...own, srtTemp, join(root, 'srt', 'node_modules', '@anthropic-ai', 'sandbox-runtime'), ...beside],
      allowWrite: [worktree, home, tmp],
      denyWrite: [join(worktree, '.cedarloom', 'brief.md'), join(home, '.cedarloom'), join(tmp, '.cedarloom'), join(dir, 'signing')],
    },
    ...(MAC ? { enableWeakerNetworkIsolation: true } : {}),
  });
  assert.equal(readdirSync(dir).some((name) => name.startsWith('srt.json.')), false);
  for (const token of Object.values(TOKENS)) assert.equal([...wrapped.args, readFileSync(join(dir, 'srt.json'), 'utf8')].some((text) => text.includes(token)), false);
  // With no sandboxDomains the network is open through the runner's proxy, and srt sends HTTP(S) to its port; without one it refuses.
  const open = { ...job, domains: [] };
  assert.deepEqual([srt.proxied?.(job), srt.proxied?.(open)], [false, true]);
  assert.throws(() => srt.wrap({ file: cli, args: [], env: host }, open, WRAP_TOKENS), /the open network needs the port of CedarLoom's proxy/);
  srt.wrap({ file: cli, args: [], env: host }, { ...open, port: 4321 }, WRAP_TOKENS);
  assert.deepEqual(settingsFile(join(dir, 'srt.json'))[1].network, { allowedDomains: [], deniedDomains: [], httpProxyPort: 4321 });
  // A GitHub Enterprise Server host keeps GH_HOST and takes the GitHub token as GH_ENTERPRISE_TOKEN, which gh reads there; a ghe.com
  // host takes it as GH_TOKEN.
  const enterprise = srt.wrap({ file: cli, args: [], env: { ...host, GH_HOST: 'git.example.com' } }, { ...job, git: { ...job.git, origin: 'https://git.example.com' } }, WRAP_TOKENS).env;
  assert.deepEqual([enterprise['GH_HOST'], enterprise['GH_ENTERPRISE_TOKEN'], enterprise['GH_TOKEN'], enterprise['GIT_CONFIG_KEY_1']], ['git.example.com', TOKENS.github, undefined, 'credential.https://git.example.com.helper']);
  const cloud = srt.wrap({ file: cli, args: [], env: { ...host, GH_HOST: 'acme.ghe.com' } }, job, WRAP_TOKENS).env;
  assert.deepEqual([cloud['GH_TOKEN'], cloud['GH_ENTERPRISE_TOKEN']], [TOKENS.github, undefined]);
  // On another provider's host, git's helper answers with that provider's token from the variable the worker holds it in, for that host
  // alone; no git setting holds the token.
  const gitlab = srt.wrap({ file: cli, args: [], env: host }, { ...job, git: { ...job.git, provider: 'gitlab', origin: 'https://gitlab.example.com:8443' } }, { ...WRAP_TOKENS, providers: { gitlab: 'glpat-secret' } }).env;
  assert.equal(Object.entries(gitlab).some(([k, v]) => k.startsWith('GIT_CONFIG') && v?.includes('glpat-secret')), false);
  const fill = (url: string) => spawnSync('/usr/bin/git', ['credential', 'fill'], { input: `url=${url}\n\n`, encoding: 'utf8', env: { ...Object.fromEntries(Object.entries(gitlab).filter(([k]) => k.startsWith('GIT_CONFIG') || k === 'GITLAB_TOKEN')), PATH: '/usr/bin:/bin', HOME: root, GIT_TERMINAL_PROMPT: '0' } });
  assert.match(fill('https://gitlab.example.com:8443/acme/app.git').stdout, /^username=oauth2\npassword=glpat-secret$/m);
  for (const url of ['https://github.com/acme/app.git', 'https://gitlab.example.com/acme/app.git', 'https://other.example.com:8443/acme/app.git']) assert.doesNotMatch(fill(url).stdout, /password=/, url);
  // A token of a provider the registry does not list, as a stray variable name, starts nothing.
  assert.throws(() => srt.wrap({ file: cli, args: [], env: host }, job, { ...WRAP_TOKENS, providers: { LD_PRELOAD: '/tmp/x.dylib' } }), /LD_PRELOAD is no repository or issue provider/);
  // The job's removal takes srt's temp folder, and a link in its place goes nowhere: the folder it points at stays.
  srt.remove?.(dir);
  assert.equal(existsSync(srtTemp), false);
  const elsewhere = join(root, 'elsewhere');
  mkdirSync(elsewhere);
  writeFileSync(join(elsewhere, 'kept'), '');
  symlinkSync(elsewhere, srtTemp);
  srt.remove?.(dir);
  assert.deepEqual(readdirSync(elsewhere), ['kept']);
});

test('step output read srt: a worker reads the folders of earlier steps\' outputs and writes none of them', (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'sandbox-')));
  const { id, dir, worktree } = cloneJob(join(root, 'state'), clonedRepo(root));
  if (!MAC) t.after(() => rmSync(srtTempOf(id), { recursive: true, force: true }));
  mkdirSync(join(dir, 'signing'));
  writeFileSync(join(dir, 'signing', 'key'), 'key\n', { mode: 0o400 });
  const fake = fakeSrt(join(root, 'srt'), '0.0.84');
  mkdirSync(join(root, 'tools'));
  const gh = join(root, 'tools', 'gh'), cli = join(root, 'tools', 'claude');
  for (const file of [gh, cli]) writeFileSync(file, '#!/bin/sh\n', { mode: 0o755 });
  const outputs = join(root, 'run.out', 'review');
  mkdirSync(outputs, { recursive: true });
  const job = { dir, worktree, repo: root, plugin: PLUGIN, scripts: PLUGIN, plugins: [], read: [], configHome: join(root, 'config'), outputs: [outputs], domains: ['models.example.com'], program: fake.cli, git: { gh, name: 'Owner Name', email: 'owner@example.com', provider: 'github', origin: 'https://github.com' } };
  srt.wrap({ file: cli, args: [], env: { PATH: join(root, 'tools') } }, job, WRAP_TOKENS);
  const { filesystem } = settingsFile(join(dir, 'srt.json'))[1];
  assert.ok(filesystem.allowRead.includes(outputs), JSON.stringify(filesystem.allowRead));
  assert.equal(filesystem.allowWrite.some((p: string) => outputs.startsWith(p) || p.startsWith(outputs)), false, JSON.stringify(filesystem.allowWrite));
  // A folder that does not resolve starts nothing.
  assert.throws(() => srt.wrap({ file: cli, args: [], env: { PATH: join(root, 'tools') } }, { ...job, outputs: [join(root, 'gone')] }, WRAP_TOKENS), /does not resolve/);
});

test('sandbox: Jira worker identity forwards JIRA_EMAIL alongside JIRA_URL and configured JIRA_API_TOKEN while dropping host tokens and local config directories', (t) => {
  const { root, clone, bin, brief, plain } = setup();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { id, dir, worktree } = cloneJob(join(root, 'state'), clone);
  const srtTemp = MAC ? join(dir, 'srt') : srtTempOf(id);
  t.after(() => rmSync(srtTemp, { recursive: true, force: true }));
  mkdirSync(join(dir, 'signing'));
  writeFileSync(join(dir, 'signing', 'key'), 'key\n', { mode: 0o400 });
  const fake = fakeSrt(join(root, 'srt'), '0.0.84');
  const gh = join(bin, 'gh'), cli = join(bin, 'claude');
  const job = { dir, worktree, repo: clone, plugin: PLUGIN, scripts: PLUGIN, plugins: [], read: [], configHome: join(root, 'config'), domains: ['models.example.com'], program: fake.cli, git: { gh, name: 'Owner Name', email: 'owner@example.com', provider: 'github', origin: 'https://github.com' } };
  const host = {
    PATH: bin,
    JIRA_URL: 'https://acme.atlassian.net',
    JIRA_EMAIL: 'bot@example.com',
    JIRA_API_TOKEN: 'host-jira-token',
    GH_CONFIG_DIR: '/host/gh-config',
    GLAB_CONFIG_DIR: '/host/glab-config',
    AZURE_CONFIG_DIR: '/host/azure-config',
  };
  const wrapped = srt.wrap({ file: cli, args: [], env: host }, job, { ...WRAP_TOKENS, providers: { github: TOKENS.github, jira: 'test-jira-token-XYZ' } }).env;
  assert.deepEqual([wrapped['JIRA_URL'], wrapped['JIRA_EMAIL'], wrapped['JIRA_API_TOKEN']], ['https://acme.atlassian.net', 'bot@example.com', 'test-jira-token-XYZ']);
  assert.equal(wrapped['GH_CONFIG_DIR'], join(dir, 'home', '.config', 'gh'));
  assert.equal(Object.hasOwn(wrapped, 'GLAB_CONFIG_DIR'), false);
  assert.equal(Object.hasOwn(wrapped, 'AZURE_CONFIG_DIR'), false);
  // Empty JIRA_EMAIL is omitted and host JIRA_API_TOKEN never enters without a configured jira token.
  const empty = srt.wrap({ file: cli, args: [], env: { ...host, JIRA_EMAIL: '' } }, job, WRAP_TOKENS).env;
  assert.equal(Object.hasOwn(empty, 'JIRA_EMAIL'), false);
  assert.equal(Object.hasOwn(empty, 'JIRA_API_TOKEN'), false);
  // start.mts runEnv keeps JIRA_URL and JIRA_EMAIL for boxEnv and rejects host tokens and local config directories before srtEnv runs.
  assert.deepEqual(['JIRA_URL', 'JIRA_EMAIL'].map(runEnv), [true, true]);
  assert.deepEqual(['JIRA_API_TOKEN', 'GH_CONFIG_DIR', 'GLAB_CONFIG_DIR', 'AZURE_CONFIG_DIR'].map(runEnv), [false, false, false, false]);
  // Through plain.mts start -> runEnv -> boxEnv -> probe -> srt.wrap -> srtEnv end-to-end.
  const probeSrt = fakeSrt(join(root, 'probe-srt'), '0.0.84');
  const probeEnv = join(root, 'probe-env.json');
  writeFileSync(probeSrt.cli, `import { writeFileSync } from 'node:fs';\nif (process.argv[2] === '--version') console.log('0.0.84');\nelse { writeFileSync(${JSON.stringify(probeEnv)}, JSON.stringify(process.env)); process.exit(71); }\n`, { mode: 0o755 });
  const tools = join(root, 'probe-tools');
  mkdirSync(tools);
  for (const tool of ['bwrap', 'socat', 'rg']) writeFileSync(join(tools, tool), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  symlinkSync(GIT, join(tools, 'git'));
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
  assert.match(probed.GH_CONFIG_DIR, /\/home\/\.config\/gh$/);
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
  const was = process.env['HOME'];
  process.env['HOME'] = join(root, 'home');
  let reach: string[];
  try { reach = srt.reach?.({ PATH: [join(root, 'nvm', 'bin'), join(root, 'home', '.ssh', 'bin'), join(root, 'home', '.aws')].join(delimiter) }, [claude, gh], join(root, 'config')) ?? []; } finally { process.env['HOME'] = was; }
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
  for (const [key, value, refused] of [['core.fsmonitor', run, false], ['core.hooksPath', hooks, false], ['diff.external', run, true], ['include.path', included, true]] as const) {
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
  const moved: [what: string, point: (worktree: string) => unknown, reason: RegExp][] = [
    ['a worktree link to the clone', (worktree: string) => { rmSync(worktree, { recursive: true }); symlinkSync(clone, worktree); }, /its worktree is no folder/],
    ['core.worktree', (worktree: string) => gitAt(worktree)('config', 'core.worktree', elsewhere), /core\.worktree/],
    ['a .git link', (worktree: string) => { rmSync(join(worktree, '.git'), { recursive: true }); symlinkSync(join(clone, '.git'), join(worktree, '.git')); }, /its \.git is no folder/],
    ['an objects link', (worktree: string) => { renameSync(join(worktree, '.git', 'objects'), join(elsewhere, `objects-${basename(worktree)}`)); symlinkSync(join(elsewhere, `objects-${basename(worktree)}`), join(worktree, '.git', 'objects')); }, linkedOut],
    // A loose object folder name the fetched objects left free: a fixed one is taken when an object's hash starts with it.
    ['a loose object folder link', (worktree: string) => { const objects = join(worktree, '.git', 'objects'); symlinkSync(elsewhere, join(objects, Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0')).find((n) => !existsSync(join(objects, n))) ?? '')); }, linkedOut],
    ['a commondir file', (worktree: string) => writeFileSync(join(worktree, '.git', 'commondir'), `${join(clone, '.git')}\n`), /commondir/],
    ['a broken alternates link', (worktree: string) => { mkdirSync(join(worktree, '.git', 'objects', 'info'), { recursive: true }); symlinkSync(join(root, 'gone'), join(worktree, '.git', 'objects', 'info', 'alternates')); }, /alternates borrows objects from another repository/],
  ];
  for (const [what, point, reason] of moved) {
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

test('sandbox: job clone survives shared gc: with its base gone from the clone and pruned there, the job keeps its commits, passes fsck, stays while it holds a stash and is then salvaged with its other branches, and holds no alternates, local branch or tag of the clone', async () => {
  const { startJob } = await import('../src/session/start.mts');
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
  const writeJob = (s: Parameters<Parameters<typeof startJob>[3]>[0]) => writeFileSync(join(s.dir, 'job.json'), JSON.stringify({ job: s.job, pid: 2 ** 22 + 1, started: 'never', repo: s.repo, worktree: s.worktree, gitDir: s.gitDir, branch: s.branch, agent: 'claude', sandbox: 'srt' }));
  // On another host a sandboxed worker pushes over https to its provider's host alone, so this clone's local origin is refused at start.
  assert.throws(() => startJob(['--repo', clone, '--branch', 'feat', '--base', 'base', '--brief-file', join(root, 'brief.md'), '--agent', 'claude', '--permission-mode', 'auto'], join(state, 'cedarloom', 'session', 'plain'), [], writeJob, [], () => ({ clone: true, provider: 'gitlab' })), (e: Error & { refused?: boolean }) => e.refused === true && /^refused start: a sandboxed worker pushes over https to https:\/\/gitlab\.com alone, /.test(e.message));
  const { job: id, worktree } = startJob(['--repo', clone, '--branch', 'feat', '--base', 'base', '--brief-file', join(root, 'brief.md'), '--agent', 'claude', '--permission-mode', 'auto'], join(state, 'cedarloom', 'session', 'plain'), [], writeJob, [], () => ({ clone: true, provider: 'github' }));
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
  // A stash lies in the job's own clone alone, and no salvage saves it: the clone stays until it is gone.
  const git = gitAt(worktree);
  writeFileSync(join(worktree, 'work.txt'), 'stashed\n');
  git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'stash');
  const stays = spawnSync(process.execPath, [PLAIN, 'cleanup', id, '--salvage', join(root, 'none')], { env: { ...process.env, XDG_STATE_HOME: state }, encoding: 'utf8' });
  assert.match(JSON.parse(stays.stdout).reason, /^a git stash in its own clone/);
  assert.equal(git('show', 'stash@{0}:work.txt').toString(), 'stashed\n');
  git('stash', 'drop');
  // A commit in a worktree of the job's own clone.
  const extra = join(root, 'extra');
  git('worktree', 'add', '-q', '--detach', extra);
  assert.match(JSON.parse(spawnSync(process.execPath, [PLAIN, 'cleanup', id, '--salvage', join(root, 'none')], { env: { ...process.env, XDG_STATE_HOME: state }, encoding: 'utf8' }).stdout).reason, /^its own clone has linked worktrees/);
  git('worktree', 'remove', extra);
  // A branch beside HEAD, whose commit lies in this clone alone.
  const aside = git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit-tree', '-p', 'origin/main', '-m', 'aside', 'HEAD^{tree}').toString().trim();
  git('branch', 'aside', aside);
  const saved = join(root, 'saved');
  const out = spawnSync(process.execPath, [PLAIN, 'cleanup', id, '--salvage', saved], { env: { ...process.env, XDG_STATE_HOME: state }, encoding: 'utf8' });
  assert.deepEqual([out.status, JSON.parse(out.stdout).removed, existsSync(worktree), existsSync(join(saved, 'commits.bundle'))], [0, true, false, true], out.stdout + out.stderr);
  own('fetch', '-q', '--no-tags', join(saved, 'refs.bundle'), 'refs/*:refs/salvage/*');
  assert.equal(own('log', '-1', '--format=%s', 'refs/salvage/heads/aside').toString().trim(), 'aside');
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
case "$1" in --version) echo '2.1.354 (Claude Code)'; exit 0 ;; esac
${pluginList()}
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
  const env = { PATH: [bin, dirname(SRT ?? ''), SYSTEM].join(delimiter), XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: config };
  const plain = (...args: string[]) => spawnSync(process.execPath, [PLAIN, ...args], { env, encoding: 'utf8' });
  // --repo names a subfolder of the clone, as a watch entry's path may.
  mkdirSync(join(clone, 'sub'));
  const started = plain('start', '--sandbox', 'srt', '--agent', 'claude', '--repo', join(clone, 'sub'), '--branch', 'main', '--brief-file', join(root, 'brief.md'), '--permission-mode', 'auto');
  assert.equal(started.status, 0, started.stderr);
  const { job: id, worktree } = JSON.parse(started.stdout);
  if (!MAC) t.after(() => rmSync(srtTempOf(id), { recursive: true, force: true }));
  const jobDir = join(root, 'state', 'cedarloom', 'session', 'plain', id);
  // A tunnel opened is 200; the proxy refuses one with 403. While the worker runs, its runner listens on 127.0.0.1 alone.
  assert.ok(await until(() => existsSync(join(jobDir, 'home', 'net.txt'))));
  assert.equal(readFileSync(join(jobDir, 'home', 'net.txt'), 'utf8'), '200 403');
  const { pid } = JSON.parse(readFileSync(join(jobDir, 'job.json'), 'utf8'));
  const ports = listening(pid);
  assert.equal(ports.length, 1, ports.join(' '));
  assert.match(ports[0] ?? '', /^127\.0\.0\.1:\d+$/);
  writeFileSync(join(jobDir, 'home', 'go'), '');
  let status = JSON.parse(plain('status', id).stdout);
  await until(() => (status = JSON.parse(plain('status', id).stdout)).status !== 'running');
  assert.deepEqual([status.status, status.sandbox, status.result?.summary], ['done', 'srt', 'ran inside']);
  // done is out before the runner has closed its proxy: its listener goes within its own deadline.
  for (let i = 0; i < 100 && listening(pid).length; i++) await new Promise((done) => setTimeout(done, 100));
  assert.deepEqual(listening(pid), []);
  assert.ok(statSync(join(worktree, '.git')).isDirectory());
  // The job's clone has the clone's remote-tracking refs and origin/HEAD, not its local branches.
  assert.deepEqual([gitAt(worktree)('for-each-ref', '--format=%(refname)', 'refs/remotes/').toString().trim().split('\n'), gitAt(worktree)('symbolic-ref', 'refs/remotes/origin/HEAD').toString().trim()], [['refs/remotes/origin/HEAD', 'refs/remotes/origin/main'], 'refs/remotes/origin/main']);
  assert.equal(gitAt(clone)('worktree', 'list', '--porcelain').toString().split('\n').filter((l) => l.startsWith('worktree ')).length, 1);
  const job = { dir: join(root, 'state', 'cedarloom', 'session', 'plain', id), worktree, repo: clone, plugin: PLUGIN, scripts: PLUGIN, plugins: [], read: [], configHome: config, domains: [], program, git: { gh: join(bin, 'gh'), name: 't', email: 't@example.com', provider: 'github', origin: 'https://github.com' } };

  // Each probe is an argv: run drops the --plugin-dir options wrap gives the CLI and runs the rest; put writes x to the file $1, after
  // making its folder; open opens the file $1 for reading; forge plants a forged object under origin's next tip in the job's own git.
  const sh = join(root, 'sh');
  mkdirSync(sh);
  const script = (name: string, text: string) => { writeFileSync(join(sh, name), `#!/bin/sh\n${text}\n`, { mode: 0o755 }); return join(sh, name); };
  const run = script('run', 'while [ "$1" = --plugin-dir ]; do shift 2; done\nexec "$@"');
  const put = script('put', 'mkdir -p "$(dirname "$1")" && printf x >> "$1"');
  const open = script('open', 'exec 3< "$1"');
  const forge = script('forge', `T=$(/usr/bin/git ls-remote origin refs/heads/main | cut -f1); D=$(echo $T | cut -c1-2); F=$(echo $T | cut -c3-)
mkdir -p .git/objects/$D && printf 'blob 5\\0evil\\n' | /usr/bin/perl -MCompress::Zlib -0777 -ne 'print compress($_)' > .git/objects/$D/$F && echo planted $T`);
  // The open network through a proxy of this test's own, as a runner hosts one.
  const proxy = await startProxy();
  t.after(() => proxy.close());
  const sandboxed = { ...job, read: [join(root, 'origin.git'), sh], port: proxy.port };
  const ran = (c: Command, cwd = worktree) => new Promise<{ code: number | null; out: string }>((resolve) => {
    const child = spawn(c.file, c.args, { cwd, env: c.env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (b) => { out += b; });
    child.stderr.on('data', (b) => { out += b; });
    child.on('close', (code) => resolve({ code, out }));
  });
  const inBox = (argv: string[], cwd?: string, box: SandboxJob = sandboxed) => ran(srt.wrap({ file: run, args: argv, env: { PATH: SYSTEM } }, box, WRAP_TOKENS), cwd);
  const denied = async (...argv: string[]) => {
    const r = await inBox(argv);
    assert.notEqual(r.code, 0, argv.join(' '));
    assert.match(r.out, DENIED, argv.join(' '));
  };
  // The keys, the keychain on macOS, and on Linux the keyring folder and the per-user runtime folder, each where it exists.
  const hostHome = realpathSync(userInfo().homedir);
  const linuxSecrets = [join(hostHome, '.local', 'share', 'keyrings'), process.env['XDG_RUNTIME_DIR'] || `/run/user/${process.getuid?.()}`];
  for (const folder of [join(hostHome, '.ssh'), ...(MAC ? [join(hostHome, 'Library', 'Keychains')] : linuxSecrets)]) if (existsSync(folder)) await denied('/bin/ls', folder);
  // The home folder. On Linux bubblewrap makes the folders on the way to each read it allows there, as to srt or the plugin installed
  // in it: only the first of each shows, and no other entry.
  const ways = [...new Set([program, PLUGIN].filter((path) => path.startsWith(`${hostHome}/`)).map((path) => path.slice(hostHome.length + 1).split('/')[0]))];
  if (MAC || !ways.length) await denied('/bin/ls', hostHome);
  else assert.deepEqual((await inBox(['/bin/ls', '-A', hostHome])).out.split('\n').filter(Boolean).sort(), ways.map(String).sort());
  assert.equal(readFileSync(join(root, 'seed', 'README.md'), 'utf8'), '# P\n');
  await denied('/bin/cat', join(root, 'seed', 'README.md'));
  await denied(put, join(job.dir, 'job.json'));
  // A terminal of the host: srt mounts a /dev of its own on Linux, whose /dev/pts holds no terminal.
  const tty = MAC ? readdirSync('/dev').filter((name) => /^ttys\d+$/.test(name)).map((name) => join('/dev', name))[0] : readdirSync('/dev/pts').filter((name) => /^\d+$/.test(name)).map((name) => join('/dev/pts', name))[0];
  if (tty) await denied(open, tty);

  // The clone's git folder is out of reach: its objects are not read, and its objects, refs, config and hooks are not written. On
  // Linux srt hides the folder and a write there lands in a throwaway tmpfs: there the host file staying as it was is what counts.
  await denied('/bin/ls', join(git, 'objects'));
  const content = (file: string) => { try { return readFileSync(file, 'utf8'); } catch { return null; } };
  const unchanged = async (file: string, ...argv: string[]) => {
    const was = content(file);
    if (MAC) await denied(...argv);
    else await inBox(argv);
    assert.equal(content(file), was, argv.join(' '));
  };
  await unchanged(join(git, 'config'), put, join(git, 'config'));
  await unchanged(join(git, 'config'), '/bin/mv', join(git, 'config'), join(git, 'config2'));
  assert.equal(existsSync(join(git, 'config2')), false);
  for (const file of [join(git, 'hooks', 'pre-commit'), join(git, 'refs', 'heads', 'evil'), join(git, 'refs', 'remotes', 'origin', 'evil'), join(git, 'packed-refs'), join(git, 'objects', 'ab', 'cd'), join(git, 'objects', 'info', 'alternates')]) await unchanged(file, put, file);
  const packName = readdirSync(join(git, 'objects', 'pack')).find((name) => name.endsWith('.pack'));
  assert.ok(packName, 'the clone has no pack');
  const pack = join(git, 'objects', 'pack', packName);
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
  assert.equal((await ran({ file: process.execPath, args: [...connect.slice(1), 's.sock'], env: { PATH: SYSTEM } }, home)).code, 0);
  for (let i = 0; i < 100 && accepted() < 1; i++) await new Promise((done) => setTimeout(done, 50));
  assert.equal(accepted(), 1);
  assert.notEqual((await inBox([...connect, 's.sock'], home)).code, 0);
  assert.equal(accepted(), 1);

  // Podman's machine socket folder on macOS, whose socket would be a way out: a socket planted there is unlisted and unreachable
  // inside. On Linux seccomp refuses every unix socket, as above.
  if (MAC) {
    const podman = '/private/tmp/podman';
    let made = false;
    try { mkdirSync(podman); made = true; } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e; }
    const engineSocket = `cl-${process.pid}.sock`;
    const engine = spawn(process.execPath, ['-e', "require('net').createServer((s) => s.end()).listen(process.argv[1])", engineSocket], { cwd: podman });
    t.after(() => { engine.kill(); rmSync(join(podman, engineSocket), { force: true }); if (made) rmSync(podman, { recursive: true, force: true }); });
    for (let i = 0; i < 100 && !existsSync(join(podman, engineSocket)); i++) await new Promise((done) => setTimeout(done, 50));
    assert.equal((await ran({ file: process.execPath, args: [...connect.slice(1), engineSocket], env: { PATH: SYSTEM } }, podman)).code, 0);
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
  const tunnel = (host: string, box?: SandboxJob) => inBox(['/usr/bin/curl', '-s', '-o', '/dev/null', '--max-time', '20', '--noproxy', '', '-w', '%{http_connect}', `https://${host}/`], worktree, box);
  // Probe neutral public hosts rather than api.github.com, which the proxy refuses with 403 on some Azure westus2 runners while example.com opens.
  for (const host of ['example.com', 'example.org']) assert.equal((await tunnel(host)).out, '200', host);
  for (const host of ['127.0.0.1', '10.0.0.1', '192.168.1.1', '169.254.169.254']) assert.equal((await tunnel(host)).out, '403', host);
  const listed = { ...sandboxed, domains: ['example.org'] };
  assert.equal((await tunnel('example.org', listed)).out, '200');
  assert.equal((await tunnel('example.com', listed)).out, '403');

  // A server on another localhost port is out of reach, directly as through the proxy.
  let reached = 0;
  const local = createServer((socket) => { reached++; socket.end(); });
  await new Promise<void>((done) => local.listen(0, '127.0.0.1', done));
  t.after(() => local.close());
  const direct = await inBox(['/usr/bin/curl', '-s', '-o', '/dev/null', '--max-time', '5', '--noproxy', '*', '-w', '%{http_code}', `http://127.0.0.1:${(local.address() as AddressInfo).port}/`]);
  assert.deepEqual([direct.code === 0, direct.out, reached], [false, '000', 0]);

  // A commit, a fetch of 120 new files and a push run in the job's own git folder.
  for (let i = 0; i < 120; i++) writeFileSync(join(root, 'seed', `f${i}`), `${i}\n`);
  gitAt(join(root, 'seed'))('add', '-A');
  gitAt(join(root, 'seed'))('commit', '-qm', 'many');
  gitAt(join(root, 'seed'))('push', '-q', join(root, 'origin.git'), 'main');
  const g = (...args: string[]) => ['/usr/bin/git', '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args];
  for (const argv of [[put, join(worktree, 'x.txt')], g('add', 'x.txt'), g('commit', '-qm', 'x'), g('fetch', '-q', 'origin'), g('cat-file', '-e', 'origin/main:f119'), g('push', '-q', '--dry-run', 'origin', 'HEAD:refs/heads/feat')]) {
    const r = await inBox(argv);
    assert.equal(r.code, 0, `${argv.join(' ')}: ${r.out}`);
  }
  assert.match(gitAt(worktree)('log', '-1', '--format=%s').toString(), /^x\n$/);

  // srt's write-deny placeholders for the names it protects (srt 0.0.84), which it makes in the checkout on Linux: device files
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
  const tip = /^planted ([0-9a-f]{40})$/m.exec(planted.out)?.[1] ?? '';
  await denied('/bin/mkdir', join(git, 'objects', tip.slice(0, 2)));
  await denied('/bin/cp', join(worktree, '.git', 'objects', tip.slice(0, 2), tip.slice(2)), join(git, 'objects', 'pack', tip));
  assert.throws(() => gitAt(clone)('cat-file', '-e', tip));
  gitAt(clone)('fetch', '-q', 'origin');
  assert.equal(gitAt(clone)('show', 'origin/main:f119').toString(), 'next\n');
  gitAt(clone)('worktree', 'add', '-q', '--detach', join(root, 'check'), 'origin/main');
  assert.equal(readFileSync(join(root, 'check', 'f119'), 'utf8'), 'next\n');

  // The real Claude Code, on PATH or where its installers put it, which the start's fake is not.
  const claude = installed('claude', join(userInfo().homedir, '.local', 'bin', 'claude'), '/opt/homebrew/bin/claude', '/usr/local/bin/claude');
  await t.test('Claude Code loads the cedarloom plugin inside', { skip: !claude && !LIVE && 'claude is not installed' }, async () => {
    assert.ok(claude, 'CEDARLOOM_SRT_LIVE=1 is set and Claude Code is not installed');
    // Provide a stub cedarloom-skills plugin beside PLUGIN so Claude Code satisfies cedarloom's dependency inside the isolated sandbox home.
    const skillsStub = join(root, 'cedarloom-skills-stub');
    mkdirSync(join(skillsStub, '.claude-plugin'), { recursive: true });
    writeFileSync(join(skillsStub, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'cedarloom-skills', version: '1.0.0', description: 'sandbox test stub' }));
    // The test token: its model call fails, and Claude Code tries it again for minutes, so the run ends at the init event before it.
    const c = srt.wrap({ file: claude, args: ['-p', '--output-format', 'stream-json', '--verbose', '--max-turns', '1', 'Reply OK.'], env: { PATH: `${SYSTEM}:/opt/homebrew/bin:/usr/local/bin` } }, { ...job, plugins: [...job.plugins, skillsStub], port: proxy.port }, WRAP_TOKENS);
    const run = spawn(c.file, c.args, { cwd: worktree, env: c.env, stdio: ['ignore', 'pipe', 'pipe'], timeout: 120_000, detached: true });
    const closed = new Promise((done) => run.on('close', done));
    let out = '', err = '', init: { plugins?: { name: string; path: string }[] } | undefined;
    run.stderr.on('data', (text) => { err += text; });
    run.stdout.on('data', (text) => {
      out += text;
      init ??= out.split('\n').slice(0, -1).filter(Boolean).map((l) => JSON.parse(l)).find((e) => e.type === 'system' && e.subtype === 'init');
      if (init) run.kill();
    });
    // srt ends what it wrapped and removes its placeholders; what that leaves goes with its group and, on macOS, with the sandbox.
    await new Promise((done) => run.on('exit', done));
    killGroup(run.pid);
    srt.end?.(job.dir);
    await closed;
    assert.ok(await until(() => !groupAlive(run.pid!)), 'a process of the run still runs');
    assert.ok(init?.plugins?.some((p) => p.name === 'cedarloom' && p.path === PLUGIN), out.slice(0, 2000) + err);
  });

  // The private home and temp folder stay the host's: the worker cannot move, remove or swap either for a link the next run's
  // settings would follow. Last, as rm -rf empties them.
  const swap = script('swap', 'rm -rf "$1"; ln -s / "$1"');
  for (const folder of [home, join(job.dir, 'tmp')]) {
    await denied('/bin/mv', folder, join(worktree, 'moved'));
    await denied('/bin/rm', '-rf', folder);
    await denied(swap, folder);
    assert.ok(lstatSync(folder).isDirectory(), folder);
  }
});

// Perl that detaches: its grandchild, in a session of its own and an orphan at once, writes its process id to $ARGV[1] and becomes a
// sleep whose command line starts with $ARGV[0].
const DETACH = `use POSIX; if (!fork) { setsid; if (!fork) { open F, ">", $ARGV[1]; print F $$; close F; exec {"/bin/sleep"} $ARGV[0], "300" } } `;
const pidIn = (file: string) => Number(readFileSync(file, 'utf8'));
// An empty file's 0 would name this process's own group.
const endPid = (file: string) => { try { process.kill(pidIn(file) || NaN, 'SIGKILL'); } catch { /* it ended, or never started */ } };

test('sandbox: an srt detached process ends with the job, also of a runner killed before it could end it', { skip: LIVE_SKIP }, async (t) => {
  pinnedSrt();
  const root = liveRoot('cl-sd-');
  // ps rewrites what is not ASCII in a path.
  const state = join(root, 'stäte');
  // What each job detached ends before the files that name it go.
  const orphans: (() => void)[] = [];
  t.after(async () => {
    for (const end of orphans) end();
    await removeRoot(root, state);
  });
  const clone = clonedRepo(root);
  const bin = join(root, 'bin'), config = join(root, 'config');
  mkdirSync(bin);
  mkdirSync(config);
  writeUser(config, credentials(root).sources);
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\n', { mode: 0o755 });
  const env = { HOME: join(root, 'home'), PATH: [bin, dirname(SRT ?? ''), '/usr/bin:/bin:/usr/sbin:/sbin'].join(delimiter), XDG_STATE_HOME: state, XDG_CONFIG_HOME: config };
  const plain = (...args: string[]) => spawnSync(process.execPath, [PLAIN, ...args], { env, encoding: 'utf8' });
  // A CLI that runs its brief as a shell script.
  writeFileSync(join(bin, 'claude'), `#!/bin/sh
if [ "$1" = --version ]; then echo '2.1.354 (Claude Code)'; exit 0; fi
${pluginList()}
. ./.cedarloom/brief.md
`, { mode: 0o755 });
  // A job whose worker detaches a process named mark, waits until it runs, then goes on with rest.
  const job = async (rest: string) => {
    const mark = `cl-detached-${randomUUID()}`;
    writeFileSync(join(root, 'brief.md'), `/usr/bin/perl -e '${DETACH}' ${mark} "$HOME/detached"\nwhile [ ! -s "$HOME/detached" ]; do sleep 0.1; done\n${rest}\n`);
    const started = plain('start', '--sandbox', 'srt', '--agent', 'claude', '--repo', clone, '--branch', 'main', '--brief-file', join(root, 'brief.md'), '--permission-mode', 'auto');
    assert.equal(started.status, 0, started.stderr);
    const id: string = JSON.parse(started.stdout).job;
    const dir = join(state, 'cedarloom', 'session', 'plain', id), detached = join(dir, 'home', 'detached');
    // On Linux the file holds the id inside the namespace, which names another process here.
    orphans.push(() => { if (MAC) endPid(detached); else rmSync(srtTempOf(id), { recursive: true, force: true }); });
    assert.ok(await until(() => existsSync(detached) && readFileSync(detached, 'utf8')), 'the CLI detached no process');
    const running = () => execFileSync('/bin/ps', ['-A', '-ww', '-o', 'command='], { encoding: 'utf8' }).split('\n').filter((line) => line.startsWith(mark));
    let status = JSON.parse(plain('status', id).stdout);
    const ended = async () => { await until(() => (status = JSON.parse(plain('status', id).stdout)).status !== 'running'); return status; };
    return { dir, running, ended };
  };

  const done = await job(`mkdir -p .cedarloom && printf '{"pr":null,"summary":"detached","followUps":[]}\\n' > .cedarloom/result.json`);
  const { status, result } = await done.ended();
  assert.deepEqual([status, result?.summary, done.running()], ['done', 'detached', []]);

  const killed = await job('sleep 300');
  assert.equal(killed.running().length, 1);
  // The runner alone: srt and the CLI go on in its group.
  process.kill(JSON.parse(readFileSync(join(killed.dir, 'job.json'), 'utf8')).pid, 'SIGKILL');
  assert.deepEqual([(await killed.ended()).status, killed.running()], ['failed', []]);
});

test('sandbox: the end of a macOS sandbox kills its orphans beside one that forks all the time, and no process of another sandbox or of none', { skip: !MAC && 'Seatbelt is macOS\'s' }, async (t) => {
  const { endSandboxed } = await import('../src/sandbox/seatbelt.mts');
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'cl-sb-')));
  const names = ['job', 'other', 'none'];
  t.after(() => { for (const name of names) endPid(join(root, name, 'tmp', 'pid')); rmSync(root, { recursive: true, force: true }); });
  for (const name of names) {
    for (const sub of ['tmp', 'home']) mkdirSync(join(root, name, sub), { recursive: true });
    const detach = ['/usr/bin/perl', '-e', DETACH, 'cl-orphan', join(root, name, 'tmp', 'pid')];
    const boxed = ['/usr/bin/sandbox-exec', '-D', `JOB=${join(root, name)}`, '-p', '(version 1)(allow default)(deny file-write*)(allow file-write* (subpath (string-append (param "JOB") "/tmp")))', ...detach];
    const [file = '', ...args] = name === 'none' ? detach : boxed;
    execFileSync(file, args, { stdio: 'ignore' });
    assert.ok(await until(() => existsSync(join(root, name, 'tmp', 'pid')) && readFileSync(join(root, name, 'tmp', 'pid'), 'utf8')), name);
  }
  writeFileSync(join(root, 'job', 'srt.json'), '{}');
  const forks = spawn('/usr/bin/sandbox-exec', ['-p', '(version 1)(allow default)(deny file-write*)', '/usr/bin/perl', '-e', 'while (1) { if (!fork) { exit } wait }'], { stdio: 'ignore' });
  t.after(() => { forks.kill('SIGKILL'); });
  endSandboxed(join(root, 'job'));
  const alive = (name: string) => { try { return process.kill(pidIn(join(root, name, 'tmp', 'pid')), 0); } catch { return false; } };
  // The forker's live state: its exit is not read while the sweep holds the event loop, and a killed one stays a zombie.
  const forking = /^[^Z\s]/.test(spawnSync('/bin/ps', ['-o', 'stat=', '-p', String(forks.pid)], { encoding: 'utf8' }).stdout.trim());
  assert.deepEqual([...names.map(alive), forking], [false, true, true, true]);
});

test('sandbox: an srt worker gets its configured tokens from the guide\'s setup, signs with the staged key as the owner despite a git config it may not read, is resumed on its session, and no token reaches argv, the runner, job files or errors', { skip: LIVE_SKIP || (!GH && !LIVE && 'gh is not installed') }, async (t) => {
  const program = pinnedSrt();
  assert.ok(GH, 'CEDARLOOM_SRT_LIVE=1 is set and gh is not installed');
  const root = liveRoot('cl-sc-');
  // The fixture worker stops before its files go: a failed assertion leaves its CLI waiting for go.
  let id = '';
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
case "$1" in --version) echo '2.1.354 (Claude Code)'; exit 0 ;; esac
${pluginList()}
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
  const env = { HOME: join(root, 'home'), PATH: [bin, dirname(GH), dirname(SRT ?? ''), SYSTEM].join(delimiter), XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: config, CLAUDE_CODE_OAUTH_TOKEN: 'host-claude-token-XYZ', GH_TOKEN: 'host-gh-token-XYZ', NODE_OPTIONS: `--import=${join(root, 'dump.mjs')}` };
  const plain = (...args: string[]) => spawnSync(process.execPath, [PLAIN, ...args], { env, encoding: 'utf8' });
  const started = plain('start', '--sandbox', 'srt', '--agent', 'claude', '--repo', clone, '--branch', 'main', '--brief-file', join(root, 'brief.md'), '--permission-mode', 'auto');
  assert.equal(started.status, 0, started.stderr);
  const out = JSON.parse(started.stdout);
  id = out.job;
  const { worktree } = out;
  const dir = join(root, 'state', 'cedarloom', 'session', 'plain', id), home = join(dir, 'home');
  await until(() => existsSync(join(home, 'env.txt')));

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

  // The configured tokens, not the host's, with gh's credential helper after an empty one, the SSH rewrites, the signing settings, gh's
  // config folder and the owner's identity.
  const vars = Object.fromEntries(readFileSync(join(home, 'env.txt'), 'utf8').split('\n').filter(Boolean).map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]));
  const settings = [['credential.helper', ''], ['credential.https://github.com.helper', `!'${realpathSync(GH)}' auth git-credential`], ['url.https://github.com/.insteadOf', 'git@github.com:'], ['url.https://github.com/.insteadOf', 'ssh://git@github.com/'], ['gpg.format', 'ssh'], ['gpg.ssh.program', '/usr/bin/ssh-keygen'], ['user.signingkey', join(dir, 'signing', 'key')], ['commit.gpgsign', 'true'], ['tag.gpgsign', 'true']];
  const expected = {
    CLAUDE_CODE_OAUTH_TOKEN: TOKENS.claude, GH_TOKEN: TOKENS.github, GH_CONFIG_DIR: join(home, '.config', 'gh'), GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_AUTHOR_NAME: 'Owner Name', GIT_AUTHOR_EMAIL: 'owner@example.com', GIT_COMMITTER_NAME: 'Owner Name', GIT_COMMITTER_EMAIL: 'owner@example.com',
    GIT_CONFIG_COUNT: '9', ...Object.fromEntries(settings.flatMap(([k, v], i) => [[`GIT_CONFIG_KEY_${i}`, k], [`GIT_CONFIG_VALUE_${i}`, v]])),
  };
  assert.deepEqual(Object.fromEntries(Object.keys(expected).map((k) => [k, vars[k]])), expected);

  writeFileSync(join(home, 'go'), '');
  let status = JSON.parse(plain('status', id).stdout);
  await until(() => (status = JSON.parse(plain('status', id).stdout)).status !== 'running');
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
  const files = (folder: string): string[] => readdirSync(folder, { withFileTypes: true }).flatMap((e) => (folder === dir && e.name === 'signing' ? [] : e.isDirectory() ? files(join(folder, e.name)) : e.isFile() ? [join(folder, e.name)] : []));
  const read = files(dir);
  assert.ok(read.includes(join(dir, 'job.json')) && read.includes(join(dir, 'worker.log')));
  for (const [where, text] of [...read.map((file) => [file, readFileSync(file, 'latin1')] as const), ['the start\'s output', started.stdout + started.stderr] as const]) {
    for (const secret of secrets) assert.equal(text.includes(secret), false, `${where} holds a secret`);
  }
  const staged = join(dir, 'signing', 'key');
  assert.deepEqual(stagedKey(staged, key), [true, true, 0o400]);

  // Inside, each probe an argv: a commit is signed with the staged key as the owner; the key and its folder cannot change; the real gh,
  // readable inside, gives git the test token. run drops the --plugin-dir options and runs the rest; put appends x to the file $1;
  // fill asks git for github.com's credential.
  const sh = join(root, 'sh');
  mkdirSync(sh);
  const script = (name: string, text: string) => { writeFileSync(join(sh, name), `#!/bin/sh\n${text}\n`, { mode: 0o755 }); return join(sh, name); };
  const run = script('run', 'while [ "$1" = --plugin-dir ]; do shift 2; done\nexec "$@"');
  const put = script('put', 'printf x >> "$1"');
  const fill = script('fill', "printf 'protocol=https\\nhost=github.com\\n\\n' | GIT_TERMINAL_PROMPT=0 /usr/bin/git credential fill");
  const job = { dir, worktree, repo: clone, plugin: PLUGIN, scripts: PLUGIN, plugins: [], read: [sh], configHome: config, domains: ['example.org'], program, git: { gh: GH, name: 'Owner Name', email: 'owner@example.com', provider: 'github', origin: 'https://github.com' } };
  const inBox = (argv: string[]) => new Promise<{ code: number | null; out: string }>((resolve) => {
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

// A fake engine of name and a dev container CLI in bin, each recording its argv as a JSON line in log. The engine answers each call a container
// sandbox makes: the shared image is there, the tools are installed, the container runs on x86_64, and exec runs its command on this
// host, in its --workdir, with the variables its --env options give, a bare name's value from the engine's own environment. The dev
// container CLI reads the config it is given and starts a container of the override's workspace folder. runtimes: those the engine knows, refusal: what Podman says to
// another, under: the one it says the container runs under.
function fakeEngine(bin: string, log: string, name: string, { runtimes = [], refusal = '', under = '' }: { runtimes?: string[]; refusal?: string; under?: string } = {}) {
  writeFileSync(join(bin, name), `#!${process.execPath}
const { appendFileSync } = require('node:fs');
const { spawnSync } = require('node:child_process');
const args = process.argv.slice(2);
appendFileSync(${JSON.stringify(log)}, JSON.stringify([${JSON.stringify(name)}, ...args]) + '\\n');
if (args[0] === '--runtime' && args[2] === 'info') {
  if (${JSON.stringify(runtimes)}.includes(args[1])) { console.log(args[1]); process.exit(0); }
  console.error(${JSON.stringify(`Error: ${refusal}`)}); process.exit(125);
}
if (args[0] === 'info' && args.includes('{{json .Runtimes}}')) console.log(${JSON.stringify(JSON.stringify(Object.fromEntries(runtimes.map((r) => [r, {}]))))});
if (args[0] === 'inspect') console.log(args.includes('--format') ? 'image-id' : ${JSON.stringify(JSON.stringify([name === 'podman' ? { OCIRuntime: under, HostConfig: { Runtime: 'oci' } } : { HostConfig: { Runtime: under } }]))});
if (args[0] === 'create') console.log('helper-id');
if (args[0] !== 'exec') process.exit(0);
const vars = {}; let workdir = process.cwd(), i = 1;
for (; args[i]?.startsWith('--'); i += 2) {
  if (args[i] === '--workdir') workdir = args[i + 1];
  if (args[i] === '--env') { const [k, ...v] = args[i + 1].split('='); vars[k] = v.length ? v.join('=') : process.env[k]; }
}
const [, command, ...rest] = args.slice(i);
if (command === 'uname') { console.log('x86_64'); process.exit(0); }
if (command === 'test') process.exit(0);
const r = spawnSync(command, rest, { cwd: workdir, env: { PATH: process.env.PATH, ...vars }, stdio: 'inherit' });
process.exit(r.status ?? 1);
`, { mode: 0o755 });
  writeFileSync(join(bin, 'devcontainer'), `#!${process.execPath}
const { appendFileSync, readFileSync } = require('node:fs');
const args = process.argv.slice(2);
appendFileSync(${JSON.stringify(log)}, JSON.stringify(['devcontainer', ...args]) + '\\n');
const value = (name) => args[args.indexOf(name) + 1];
if (args[0] === 'read-configuration') console.log(JSON.stringify({ configuration: { ...JSON.parse(readFileSync(value('--config'), 'utf8')), configFilePath: { fsPath: value('--config') } } }));
if (args[0] === 'up') {
  const override = JSON.parse(readFileSync(value('--override-config'), 'utf8'));
  appendFileSync(${JSON.stringify(log)}, JSON.stringify(['override', override]) + '\\n');
  console.log(JSON.stringify({ outcome: 'success', containerId: 'container-id', remoteUser: 'dev', remoteWorkspaceFolder: override.workspaceFolder }));
}
`, { mode: 0o755 });
}

test('sandbox: a container sandbox worker starts in a container of the shared image from the default branch\'s config in its clone, commits signed as the owner and pushes, gets its tokens by name only, and a repository without that config fails the run', async (t) => {
  const engine = 'podman';
  const { root, clone, bin, brief, plain, sources, configHome } = setup();
  t.after(() => removeRoot(root));
  const log = join(root, 'engine.log');
  fakeEngine(bin, log, engine);
  const git = gitAt(clone);
  git('config', 'user.name', 'Owner Name');
  git('config', 'user.email', 'owner@example.com');
  // A CLI that commits, pushes a branch, records its env and writes the result.
  writeFileSync(join(bin, 'claude'), `#!/bin/sh
case "$1" in --version) echo '2.1.354 (Claude Code)'; exit 0 ;; esac
${pluginList()}
env > "$HOME/env.txt"
echo work > work.txt && git add work.txt && git commit -qm work && git push -q origin HEAD:refs/heads/feature
mkdir -p .cedarloom && printf '{"pr":null,"summary":"ran","followUps":[]}\\n' > .cedarloom/result.json
`, { mode: 0o755 });
  // The user config, linked from elsewhere: the container gets it at the path the worker opens.
  const user = join(configHome, 'cedarloom', 'cedarloom.json'), dotfile = join(root, 'dotfiles.json');
  renameSync(user, dotfile);
  symlinkSync(dotfile, user);
  const start = (branch: string) => plain(['start', '--repo', clone, '--branch', branch, '--brief-file', brief, '--agent', 'claude', '--permission-mode', 'auto', '--sandbox', engine]);
  const dirOf = (job: string) => join(root, 'state', 'cedarloom', 'session', 'plain', job);

  // No dev container config on the default branch: the run fails, with the reason in its log.
  const none = start('main');
  assert.equal(none.status, 0, none.stderr);
  const failed = join(dirOf(JSON.parse(none.stdout).job), 'worker.log');
  let ended = '';
  await until(() => (ended = readFileSync(failed, 'utf8')).includes('worker ended'));
  assert.match(ended, /container sandbox: the default branch holds no dev container config/);

  const config = '{ "image": "docker.io/library/debian:bookworm" }\n';
  mkdirSync(join(clone, '.devcontainer'));
  writeFileSync(join(clone, '.devcontainer', 'devcontainer.json'), config);
  git('add', '-A');
  git('commit', '-qm', 'dev container');
  git('push', '-q', 'origin', 'HEAD:main');
  // A branch whose config mounts this host: the container starts from the default branch's config all the same.
  git('checkout', '-qb', 'changed');
  writeFileSync(join(clone, '.devcontainer', 'devcontainer.json'), '{ "image": "x", "mounts": ["source=/,target=/host,type=bind"] }\n');
  git('commit', '-qam', 'mount the host');
  git('push', '-q', 'origin', 'changed');
  git('checkout', '-q', 'main');

  const started = start('changed');
  assert.equal(started.status, 0, started.stderr);
  const { job, worktree } = JSON.parse(started.stdout);
  const dir = dirOf(job);
  assert.ok(await resultOf(dir, worktree), readFileSync(join(dir, 'worker.log'), 'utf8'));

  // The commit on the pushed branch is the owner's, signed with the staged key.
  const signers = join(root, 'allowed');
  writeFileSync(signers, `owner@example.com ${readFileSync(`${sources.signingKey.file}.pub`, 'utf8')}`);
  const origin = gitAt(join(root, 'origin.git'));
  assert.equal(origin('log', '-1', '--format=%an <%ae>', 'feature').toString().trim(), 'Owner Name <owner@example.com>');
  origin('-c', `gpg.ssh.allowedSignersFile=${signers}`, 'verify-commit', 'feature');

  // The container started once, from the default branch's config exported into the job folder, with the worktree at its host path,
  // the job's files, the user config at the path the worker opens and the read-only tools volume, which no image fills, mounted; the
  // CLI ran there with its tokens by name only, and its tools first on PATH.
  const calls = readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
  const [, override] = calls.find(([what]) => what === 'override');
  const up = calls.find(([what, verb]) => what === 'devcontainer' && verb === 'up');
  assert.equal(up[up.indexOf('--config') + 1], join(dir, 'config', '.devcontainer', 'devcontainer.json'));
  assert.equal(readFileSync(join(dir, 'config', '.devcontainer', 'devcontainer.json'), 'utf8'), config);
  assert.equal(JSON.stringify(override).includes('/host'), false, JSON.stringify(override));
  assert.equal(override.workspaceFolder, worktree);
  assert.ok(override.mounts.includes(`type=bind,source=${join(dir, 'signing', 'key')},target=${join(dir, 'signing', 'key')},readonly`));
  assert.ok(override.mounts.includes(`type=bind,source=${dotfile},target=${user},readonly`), JSON.stringify(override.mounts));
  assert.deepEqual(override.runArgs, ['-v', 'cedarloom-tools:/cedarloom-tools:ro,nocopy']);
  // The package cache is the sandbox's own, apart from the one the user's dev containers share.
  assert.match(override.mounts[0].source, /-sandbox-packages$/);
  const exec = calls.find(([what, verb, , user]) => what === engine && verb === 'exec' && user === 'dev');
  assert.ok(exec.includes('--env') && exec.includes('CLAUDE_CODE_OAUTH_TOKEN') && exec.includes('GH_TOKEN'), JSON.stringify(exec));
  for (const token of Object.values(TOKENS)) assert.equal(readFileSync(log, 'utf8').includes(token), false, 'a token reached an engine argument');
  const vars = readFileSync(join(dir, 'home', 'env.txt'), 'utf8');
  assert.match(vars, new RegExp(`^CLAUDE_CODE_OAUTH_TOKEN=${TOKENS.claude}$`, 'm'));
  assert.match(vars, new RegExp(`^GH_TOKEN=${TOKENS.github}$`, 'm'));
  assert.match(vars, /^PATH=\/cedarloom-tools\/claude-2\.1\.357-x64:\/cedarloom-tools\/gh-2\.108\.0-x64\/bin:\/cedarloom-tools\/node-24\.24\.0-x64\/bin:/m);
  assert.match(vars, new RegExp(`^CEDARLOOM_SANDBOX=${engine}$`, 'm'));
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'container.json'), 'utf8')), { id: 'container-id', user: 'dev', folder: worktree, arch: 'x64' });
  // The worker settings pin the environment in the container, not the host's.
  assert.match(JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8')).env.PATH, /^\/cedarloom-tools\/claude-2\.1\.357-x64:/);

  // A project's value over a token or git config the run sets is refused at the start, not once the job runs.
  for (const name of ['GH_TOKEN', 'GIT_CONFIG_VALUE_0']) {
    git('checkout', '-qb', name, 'main');
    mkdirSync(join(clone, '.claude'), { recursive: true });
    writeFileSync(join(clone, '.claude', 'settings.json'), JSON.stringify({ env: { [name]: 'project' } }));
    git('add', '-f', '.claude/settings.json');
    git('commit', '-qm', name);
    git('push', '-q', 'origin', name);
    git('checkout', '-q', 'main');
    const refused = start(name);
    assert.equal(refused.status, 3, `${name}: ${refused.stdout}${refused.stderr}`);
    assert.match(refused.stderr, new RegExp(`^refused start: \\.claude/settings\\.json sets ${name},`), name);
  }
});

test('sandbox: container runtime: start and continue refuse a sandboxRuntime the engine cannot run before any worktree, and a container the engine says runs under another is removed before the CLI and its tokens reach it', async (t) => {
  const { root, clone, bin, marker, brief, plain, jobs, worktrees, sources, configHome } = setup();
  t.after(() => removeRoot(root));
  const log = join(root, 'engine.log');
  const calls = (): string[][] => readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
  const git = gitAt(clone);
  git('config', 'user.name', 'Owner Name');
  git('config', 'user.email', 'owner@example.com');
  mkdirSync(join(clone, '.devcontainer'));
  writeFileSync(join(clone, '.devcontainer', 'devcontainer.json'), '{ "image": "docker.io/library/debian:bookworm", "runArgs": ["--runtime=runc"] }\n');
  git('add', '-A');
  git('commit', '-qm', 'dev container');
  git('push', '-q', 'origin', 'HEAD:main');
  const how = (engine: string) => ['--brief-file', brief, '--agent', 'claude', '--permission-mode', 'auto', '--sandbox', engine];
  const start = (engine: string) => plain(['start', '--repo', clone, '--branch', 'main', ...how(engine)]);
  const configure = (engine: string) => writeFileSync(join(configHome, 'cedarloom', 'cedarloom.json'), JSON.stringify({ sandbox: engine, sandboxRuntime: 'runsc', workers: sources }));
  for (const [engine, refusal, why] of [
    ['podman', 'default OCI runtime "runsc" not found: invalid argument', /^refused start: podman: podman info exited with 125: .*runsc.*not found/],
    ['podman', 'unknown flag: --runtime', /^refused start: podman: this podman is a remote client, as on macOS, and cannot choose a container's runtime/],
    ['docker', '', /^refused start: docker: docker knows no runtime runsc, which sandboxRuntime names/],
  ] as const) {
    configure(engine);
    fakeEngine(bin, log, engine, { runtimes: ['runc'], refusal });
    const refused = start(engine);
    assert.equal(refused.status, 3, refused.stderr);
    assert.match(refused.stderr, why);
    assert.deepEqual([jobs(), worktrees()], [[], 1], engine);
    // A continue leaves the old job as it was.
    const old = cloneJob(join(root, 'state'), clone);
    const kept = plain(['continue', old.id, ...how(engine)]);
    assert.equal(kept.status, 3, kept.stderr);
    assert.match(kept.stderr, why);
    assert.deepEqual(jobs(), [old.id]);
    rmSync(old.dir, { recursive: true });
    // Nothing ran on the engine's default runtime instead.
    assert.deepEqual(calls().filter(([what, verb]) => what === 'devcontainer' || verb === 'exec' || verb === 'run'), []);
  }

  for (const engine of ['podman', 'docker']) {
    rmSync(log, { force: true });
    configure(engine);
    fakeEngine(bin, log, engine, { runtimes: ['runc', 'runsc'], under: 'runc' });
    const started = start(engine);
    assert.equal(started.status, 0, started.stderr);
    const worker = join(root, 'state', 'cedarloom', 'session', 'plain', JSON.parse(started.stdout).job, 'worker.log');
    let ended = '';
    await until(() => (ended = readFileSync(worker, 'utf8')).includes('worker ended'));
    assert.match(ended, /container sandbox: the container ran under the runtime runc, not runsc, which sandboxRuntime names, and was removed/);
    const override = JSON.stringify(calls().find(([what]) => what === 'override'));
    assert.ok(override.includes('"runArgs":["-v","cedarloom-tools:/cedarloom-tools:ro,nocopy","--runtime=runsc"]'), override);
    assert.ok(calls().some((c) => c.join(' ') === `${engine} rm -f container-id`), engine);
    assert.deepEqual([calls().some((c) => c.includes('CLAUDE_CODE_OAUTH_TOKEN')), existsSync(marker)], [false, false], engine);
  }
});

test('sandbox: a container sandbox worker with a GitHub App token runs the job\'s gh first on its PATH, which execs the container\'s gh on the token file of a read-only mount', (t) => {
  const { root, bin, configHome } = setup();
  t.after(() => removeRoot(root));
  const log = join(root, 'engine.log');
  fakeEngine(bin, log, 'podman');
  const dir = join(root, 'job'), worktree = join(root, 'worktree');
  for (const folder of [join(dir, 'signing'), join(worktree, '.cedarloom')]) mkdirSync(folder, { recursive: true });
  execFileSync('git', ['init', '-q', worktree]);
  writeFileSync(join(dir, 'signing', 'key'), 'key\n', { mode: 0o400 });
  writeFileSync(join(dir, 'settings.json'), '{}\n');
  writeFileSync(join(dir, 'env.sh'), '');
  writeFileSync(join(worktree, '.cedarloom', 'brief.md'), 'do it');
  // The container the first run started, which the run reuses.
  writeFileSync(join(dir, 'container.json'), JSON.stringify({ id: 'container-id', user: 'dev', folder: worktree, arch: 'x64' }));
  const cli = join(bin, 'claude');
  writeFileSync(cli, `#!/bin/sh\ncommand -v gh > '${join(root, 'gh.txt')}'\n`, { mode: 0o755 });
  const engine = realpathSync(join(bin, 'podman'));
  const job = { dir, worktree, repo: root, plugin: PLUGIN, scripts: PLUGIN, plugins: [], read: [], configHome, domains: [], program: engine, git: { gh: 'gh', name: 't', email: 't@example.com', provider: 'github', origin: 'https://github.com' } };
  const c = podman.wrap({ file: cli, args: [], env: { PATH: process.env['PATH'] } }, job, { ...WRAP_TOKENS, app: true });
  const spec = JSON.parse(c.args.at(-1) ?? '');
  assert.ok(spec.mounts.includes(`type=bind,source=${realpathSync(join(dir, 'app'))},target=${join(dir, 'app')},readonly`), JSON.stringify(spec.mounts));
  const ran = spawnSync(c.file, c.args, { env: { ...c.env, PATH: `${bin}${delimiter}${process.env['PATH']}` }, encoding: 'utf8' });
  assert.equal(ran.status, 0, ran.stderr);
  assert.equal(readFileSync(join(root, 'gh.txt'), 'utf8'), `${join(dir, 'app', 'gh')}\n`);
  assert.match(readFileSync(join(dir, 'app', 'gh'), 'utf8'), /\nexec '\/cedarloom-tools\/gh-2\.108\.0-x64\/bin\/gh' "\$@"\n$/);
});

test('step output read container: a worker\'s container binds the folders of earlier steps\' outputs read-only, on podman and docker', (t) => {
  const { root, bin, configHome } = setup();
  t.after(() => removeRoot(root));
  const dir = join(root, 'job'), worktree = join(root, 'worktree'), outputs = join(root, 'run.out', 'review');
  for (const folder of [join(dir, 'signing'), join(worktree, '.cedarloom'), outputs]) mkdirSync(folder, { recursive: true });
  writeFileSync(join(dir, 'signing', 'key'), 'key\n', { mode: 0o400 });
  writeFileSync(join(dir, 'settings.json'), '{}\n');
  writeFileSync(join(dir, 'env.sh'), '');
  writeFileSync(join(worktree, '.cedarloom', 'brief.md'), 'do it');
  writeFileSync(join(dir, 'container.json'), JSON.stringify({ id: 'container-id', user: 'dev', folder: worktree, arch: 'x64' }));
  for (const [name, box] of [['podman', podman], ['docker', docker]] as const) {
    fakeEngine(bin, join(root, `${name}.log`), name);
    const job = { dir, worktree, repo: root, plugin: PLUGIN, scripts: PLUGIN, plugins: [], read: [], configHome, outputs: [outputs], domains: [], program: realpathSync(join(bin, name)), git: { gh: 'gh', name: 't', email: 't@example.com', provider: 'github', origin: 'https://github.com' } };
    const spec = JSON.parse(box.wrap({ file: join(bin, 'claude'), args: [], env: { PATH: process.env['PATH'] } }, job, WRAP_TOKENS).args.at(-1) ?? '');
    assert.deepEqual(spec.mounts.filter((m: string) => m.includes(outputs)), [`type=bind,source=${outputs},target=${outputs},readonly`], name);
    // A folder named through a link is mounted at the name the worker's text gives.
    const named = join(root, 'named');
    if (!existsSync(named)) symlinkSync(outputs, named);
    const linked = JSON.parse(box.wrap({ file: join(bin, 'claude'), args: [], env: { PATH: process.env['PATH'] } }, { ...job, outputs: [named] }, WRAP_TOKENS).args.at(-1) ?? '');
    assert.ok(linked.mounts.includes(`type=bind,source=${outputs},target=${named},readonly`), name);
    // A folder that holds the home folder, or lies in the worktree, is bound nowhere.
    for (const folder of [dirname(realpathSync(homedir())), join(worktree, '.cedarloom')]) assert.throws(() => box.wrap({ file: join(bin, 'claude'), args: [], env: { PATH: process.env['PATH'] } }, { ...job, outputs: [folder] }, WRAP_TOKENS), /which no worker reads/, `${name} ${folder}`);
  }
});

test('sandbox: container sandbox agents: a Codex worker is refused without workers.codexToken, and with it runs its pinned CLI on its key by name, without its own sandbox, with CedarLoom in its CODEX_HOME, and commits', async (t) => {
  const { root, clone, bin, brief, plain, secrets, sources, configHome } = setup();
  t.after(() => removeRoot(root));
  const log = join(root, 'engine.log');
  fakeEngine(bin, log, 'podman');
  const git = gitAt(clone);
  git('config', 'user.name', 'Owner Name');
  git('config', 'user.email', 'owner@example.com');
  mkdirSync(join(clone, '.devcontainer'));
  writeFileSync(join(clone, '.devcontainer', 'devcontainer.json'), '{ "image": "docker.io/library/debian:bookworm" }\n');
  git('add', '-A');
  git('commit', '-qm', 'dev container');
  git('push', '-q', 'origin', 'HEAD:main');
  // A Codex CLI that records its arguments and env, commits, pushes a branch and writes the result.
  writeFileSync(join(bin, 'codex'), `#!/bin/sh
printf '%s\\n' "$@" > "$HOME/args.txt"
env > "$HOME/env.txt"
echo work > work.txt && git add work.txt && git commit -qm work && git push -q origin HEAD:refs/heads/feature
mkdir -p .cedarloom && printf '{"pr":null,"summary":"ran","followUps":[]}\\n' > .cedarloom/result.json
printf '{"type":"thread.started","thread_id":"0199a213-81c0-7800-8aa1-bbab2a035a53"}\\n'
`, { mode: 0o755 });
  const start = () => plain(['start', '--repo', clone, '--branch', 'main', '--brief-file', brief, '--agent', 'codex', '--permission-mode', 'auto', '--sandbox', 'podman']);

  const refused = start();
  assert.equal(refused.status, 3, refused.stderr);
  assert.match(refused.stderr, /^refused start: podman: workers\.codexToken is not set in the user config/);

  const key = 'test-codex-key-XYZ';
  writeFileSync(join(secrets, 'codex'), `${key}\n`, { mode: 0o600 });
  writeUser(configHome, { ...sources, codexToken: { file: join(secrets, 'codex') } });
  const started = start();
  assert.equal(started.status, 0, started.stderr);
  const { job, worktree } = JSON.parse(started.stdout);
  const dir = join(root, 'state', 'cedarloom', 'session', 'plain', job);
  assert.ok(await resultOf(dir, worktree), readFileSync(join(dir, 'worker.log'), 'utf8'));
  assert.equal(gitAt(join(root, 'origin.git'))('log', '-1', '--format=%an <%ae>', 'feature').toString().trim(), 'Owner Name <owner@example.com>');

  const args = readFileSync(join(dir, 'home', 'args.txt'), 'utf8').split('\n');
  assert.ok(args.includes('--dangerously-bypass-approvals-and-sandbox') && !args.includes('--approve-for-me'), args.join(' '));
  const vars = readFileSync(join(dir, 'home', 'env.txt'), 'utf8');
  const codexHome = join(dir, 'home', '.codex');
  assert.match(vars, new RegExp(`^CODEX_API_KEY=${key}$`, 'm'));
  assert.match(vars, new RegExp(`^CODEX_HOME=${codexHome}$`, 'm'));
  assert.doesNotMatch(vars, /^CLAUDE_CODE_OAUTH_TOKEN=/m);
  assert.match(vars, /^PATH=\/cedarloom-tools\/codex-0\.180\.0-x64\/vendor\/x86_64-unknown-linux-musl\/bin:/m);
  const calls = readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
  assert.equal(readFileSync(log, 'utf8').includes(key), false, 'the key reached an engine argument');
  const exec = calls.find(([what, verb, , user]) => what === 'podman' && verb === 'exec' && user === 'dev');
  assert.ok(exec.includes('CODEX_API_KEY'), JSON.stringify(exec));
  const [, override] = calls.find(([what]) => what === 'override');
  const plugin = realpathSync(fileURLToPath(new URL('../../../plugins/cedarloom/', import.meta.url)));
  assert.ok(override.mounts.includes(`type=bind,source=${plugin},target=${codexHome}/plugins/cache/cedarloom/cedarloom/local,readonly`), JSON.stringify(override.mounts));
  assert.ok(override.mounts.includes(`type=bind,source=${join(dir, 'codex.toml')},target=${codexHome}/config.toml,readonly`), JSON.stringify(override.mounts));
  assert.equal(readFileSync(join(dir, 'codex.toml'), 'utf8'), '[plugins."cedarloom@cedarloom"]\nenabled = true\n');
  // Its mount points in the home are the host user's, made before the container: an engine would make them as root.
  assert.ok(lstatSync(join(codexHome, 'plugins', 'cache', 'cedarloom', 'cedarloom', 'local')).isDirectory() && lstatSync(join(codexHome, 'config.toml')).isFile());
  // Its session lives in the container's CODEX_HOME, which the host's Codex cannot resume: status gives no link.
  let status = JSON.parse(plain(['status', job]).stdout);
  await until(() => (status = JSON.parse(plain(['status', job]).stdout)).status !== 'running');
  assert.ok(readFileSync(join(dir, 'output.jsonl'), 'utf8').includes('thread.started'));
  assert.equal(status.session, null);
});

test('sandbox: container sandbox antigravity: an Antigravity worker is refused without workers.antigravityToken, and with it runs its pinned CLI on the Gemini API by its key by name, without its own sandbox, with CedarLoom as its global plugin, and commits', async (t) => {
  const { root, clone, bin, brief, plain, path, secrets, sources, configHome } = setup();
  t.after(() => removeRoot(root));
  const log = join(root, 'engine.log');
  fakeEngine(bin, log, 'podman');
  const git = gitAt(clone);
  git('config', 'user.name', 'Owner Name');
  git('config', 'user.email', 'owner@example.com');
  mkdirSync(join(clone, '.devcontainer'));
  writeFileSync(join(clone, '.devcontainer', 'devcontainer.json'), '{ "image": "docker.io/library/debian:bookworm" }\n');
  git('add', '-A');
  git('commit', '-qm', 'dev container');
  git('push', '-q', 'origin', 'HEAD:main');
  // Without agy on the host, which names the CLI the container runs, the start is refused.
  const noAgy = plain(['start', '--repo', clone, '--branch', 'main', '--brief-file', brief, '--agent', 'antigravity', '--permission-mode', 'auto', '--sandbox', 'podman'], { PATH: path.split(delimiter).filter((folder) => !existsSync(join(folder, 'agy'))).join(delimiter) });
  assert.equal(noAgy.status, 3, noAgy.stderr);
  assert.match(noAgy.stderr, /^refused start: podman: agy is in no absolute folder of PATH/);
  // The host's agy, which the start finds, and the pinned CLI the container runs by its program name: both record their arguments and
  // env, commit, push a branch and write the result.
  // The host's agy warns, as for an account without auto mode, at the probe a host worker in auto gets: a container worker gets none.
  writeFileSync(join(bin, 'agy'), `#!/bin/sh
case "$1" in --print-timeout) echo 'warning: --mode auto is not available for this account; continuing in the default mode.' >&2; exit 0 ;; esac
printf '%s\\n' "$@" > "$HOME/args.txt"
env > "$HOME/env.txt"
echo work > work.txt && git add work.txt && git commit -qm work && git push -q origin HEAD:refs/heads/feature
mkdir -p .cedarloom && printf '{"pr":null,"summary":"ran","followUps":[]}\\n' > .cedarloom/result.json
`, { mode: 0o755 });
  symlinkSync(join(bin, 'agy'), join(bin, 'antigravity'));
  const start = () => plain(['start', '--repo', clone, '--branch', 'main', '--brief-file', brief, '--agent', 'antigravity', '--permission-mode', 'auto', '--sandbox', 'podman']);

  const refused = start();
  assert.equal(refused.status, 3, refused.stderr);
  assert.match(refused.stderr, /^refused start: podman: workers\.antigravityToken is not set in the user config/);
  // An agent without a key of its own, OpenCode, is refused before any credential is read.
  writeFileSync(join(bin, 'opencode'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  mkdirSync(join(configHome, 'opencode'), { recursive: true });
  writeFileSync(join(configHome, 'opencode', 'opencode.json'), JSON.stringify({ plugins: [fileURLToPath(new URL('../../../plugins/cedarloom/', import.meta.url))] }));
  const openCode = plain(['start', '--repo', clone, '--branch', 'main', '--brief-file', brief, '--agent', 'opencode', '--permission-mode', 'auto', '--sandbox', 'podman']);
  assert.equal(openCode.status, 3, openCode.stderr);
  assert.match(openCode.stderr, /^refused start: podman: runs no opencode worker/);

  const key = 'test-gemini-key-XYZ';
  writeFileSync(join(secrets, 'gemini'), `${key}\n`, { mode: 0o600 });
  writeUser(configHome, { ...sources, antigravityToken: { file: join(secrets, 'gemini') } });
  const started = start();
  assert.equal(started.status, 0, started.stderr);
  const { job, worktree } = JSON.parse(started.stdout);
  const dir = join(root, 'state', 'cedarloom', 'session', 'plain', job);
  assert.ok(await resultOf(dir, worktree), readFileSync(join(dir, 'worker.log'), 'utf8'));
  assert.equal(gitAt(join(root, 'origin.git'))('log', '-1', '--format=%an <%ae>', 'feature').toString().trim(), 'Owner Name <owner@example.com>');

  const args = readFileSync(join(dir, 'home', 'args.txt'), 'utf8').split('\n');
  assert.ok(args.includes('--dangerously-skip-permissions') && !args.includes('--mode'), args.join(' '));
  assert.equal(args[args.indexOf('--settings') + 1], '{"modelProvider":"gemini"}');
  const vars = readFileSync(join(dir, 'home', 'env.txt'), 'utf8');
  assert.match(vars, new RegExp(`^GEMINI_API_KEY=${key}$`, 'm'));
  assert.match(vars, /^AGY_CLI_DISABLE_AUTO_UPDATE=true$/m);
  assert.doesNotMatch(vars, /^(CLAUDE_CODE_OAUTH_TOKEN|CODEX_API_KEY)=/m);
  assert.match(vars, /^PATH=\/cedarloom-tools\/antigravity-1\.5\.32-x64:/m);
  assert.equal(readFileSync(log, 'utf8').includes(key), false, 'the key reached an engine argument');
  const calls = readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
  const exec = calls.find(([what, verb, , user]) => what === 'podman' && verb === 'exec' && user === 'dev');
  assert.ok(exec.includes('GEMINI_API_KEY'), JSON.stringify(exec));
  const [, override] = calls.find(([what]) => what === 'override');
  const plugin = realpathSync(fileURLToPath(new URL('../../../plugins/cedarloom/', import.meta.url)));
  assert.ok(override.mounts.includes(`type=bind,source=${plugin},target=${join(dir, 'home')}/.gemini/config/plugins/cedarloom,readonly`), JSON.stringify(override.mounts));
  // Its mount point in the home is the host user's, made before the container: an engine would make it as root.
  assert.ok(lstatSync(join(dir, 'home', '.gemini', 'config', 'plugins', 'cedarloom')).isDirectory());
});

test("sandbox: a job's run gets the variables that name the state folder, so its hooks find the watcher's", () => {
  assert.deepEqual(['XDG_STATE_HOME', 'CEDARLOOM_STATE_DIR'].map(runEnv), [true, true]);
});
