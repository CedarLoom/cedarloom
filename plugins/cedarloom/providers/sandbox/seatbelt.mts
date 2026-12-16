// The seatbelt sandbox provider: runs a Claude Code worker under macOS's /usr/bin/sandbox-exec with a profile that denies by default.
// The worker reads the system toolchain, its CLI, Node.js, the plugins, its settings, the user's CedarLoom config and the shared git
// folder, which its checkout borrows objects from. It writes its checkout, a clone of its own with its git folder (plain.mts prepareJob),
// and a private home and temp folder in the job folder; never the shared git folder. It reads its signing key and writes nothing beside
// it. It reaches no unix socket but the DNS resolver's, and the host network.
//
// The base profile, the container engine paths, the toolchain lookup, the folders anchored against a move, the environment Claude Code
// needs and the mktemp shim are ported from Sandcastle 0.19.0 (@ai-hero/sandcastle,
// dist/sandboxes/seatbelt.js and its chunks), under its license:
//
// MIT License
//
// Copyright (c) 2026 Matt Pocock
//
// Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files
// (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge,
// publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do
// so, subject to the following conditions:
//
// The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
// MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE
// FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION
// WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { posix } from 'node:path';
import { PROVIDER_ENV } from '../../watcher/policy.mjs';
import type { Command, SandboxJob, SandboxProvider, Tokens } from './contract.mts';

const SANDBOX_EXEC = '/usr/bin/sandbox-exec';
const { dirname, join, normalize } = posix;

// What every worker reads: the system's programs, libraries and settings, and Homebrew's and MacPorts' prefixes, whose tools load
// libraries from them beside their PATH folders; no other folder under /opt, where a checkout can live. /bin/sh picks the shell it
// runs from /private/var/select.
const SYSTEM_READ_ROOTS = ['/bin', '/sbin', '/usr', '/System', '/Library', '/opt/homebrew', '/opt/local', '/private/etc', '/private/var/db', '/private/var/select'];
// The one unix socket a worker connects to: the DNS resolver's. Any other could be an agent's (gpg, ssh, a password manager).
const RESOLVER = '/private/var/run/mDNSResponder';
// Container engines' sockets, machines and configs: a way into one would be a way out.
const ENGINE_HOME_DIRS = ['.docker', '.colima', '.orbstack', '.lima', '.rd', '.local/share/containers/podman/machine', '.config/containers/podman/machine'];
const ENGINE_SOCKETS = ['/private/var/run/docker.sock', '/private/var/run/com.docker.vmnetd.sock'];
const ENGINE_DIRS = ['/private/tmp/podman'];
const ENGINE_PATTERNS = ['^/private/var/folders/[^/]+/[^/]+/T/podman(/|$)'];
// Folders of the home no PATH entry opens for reading: keys, tokens and the agents' own homes.
const SECRET_HOME_DIRS = ['.ssh', '.gnupg', '.aws', '.config', '.codex', '.claude', '.kube', 'Library/Keychains', ...ENGINE_HOME_DIRS];

const BASE = String.raw`(version 1)
(deny default)

(allow process-exec)
(allow process-fork)
(allow signal (target same-sandbox))
(allow process-info* (target same-sandbox))

(allow sysctl-read
  (sysctl-name "hw.activecpu")
  (sysctl-name "hw.busfrequency_compat")
  (sysctl-name "hw.byteorder")
  (sysctl-name "hw.cacheconfig")
  (sysctl-name "hw.cachelinesize_compat")
  (sysctl-name "hw.cpufamily")
  (sysctl-name "hw.cpufrequency_compat")
  (sysctl-name "hw.cputype")
  (sysctl-name "hw.l1dcachesize_compat")
  (sysctl-name "hw.l1icachesize_compat")
  (sysctl-name "hw.l2cachesize_compat")
  (sysctl-name "hw.l3cachesize_compat")
  (sysctl-name "hw.logicalcpu_max")
  (sysctl-name "hw.machine")
  (sysctl-name "hw.model")
  (sysctl-name "hw.memsize")
  (sysctl-name "hw.ncpu")
  (sysctl-name "hw.nperflevels")
  (sysctl-name-prefix "hw.optional.arm.")
  (sysctl-name-prefix "hw.optional.armv8_")
  (sysctl-name "hw.packages")
  (sysctl-name "hw.pagesize_compat")
  (sysctl-name "hw.pagesize")
  (sysctl-name "hw.physicalcpu")
  (sysctl-name "hw.physicalcpu_max")
  (sysctl-name "hw.logicalcpu")
  (sysctl-name "hw.cpufrequency")
  (sysctl-name "hw.tbfrequency_compat")
  (sysctl-name "hw.vectorunit")
  (sysctl-name "machdep.cpu.brand_string")
  (sysctl-name "kern.argmax")
  (sysctl-name "kern.hostname")
  (sysctl-name "kern.maxfilesperproc")
  (sysctl-name "kern.maxproc")
  (sysctl-name "kern.osproductversion")
  (sysctl-name "kern.osrelease")
  (sysctl-name "kern.ostype")
  (sysctl-name "kern.osvariant_status")
  (sysctl-name "kern.osversion")
  (sysctl-name "kern.secure_kernel")
  (sysctl-name "kern.sysv.semmns")
  (sysctl-name "kern.usrstack64")
  (sysctl-name "kern.version")
  (sysctl-name "sysctl.proc_cputype")
  (sysctl-name "vm.loadavg")
  (sysctl-name-prefix "hw.perflevel")
  (sysctl-name-prefix "kern.proc.pgrp.")
  (sysctl-name-prefix "kern.proc.pid.")
  (sysctl-name-prefix "net.routetable."))
(allow sysctl-write (sysctl-name "kern.grade_cputype"))

(allow iokit-open (iokit-registry-entry-class "RootDomainUserClient"))
(allow ipc-posix-sem)
(allow ipc-posix-shm-read* (ipc-posix-name "apple.shm.notification_center"))
(allow system-mac-syscall (mac-policy-name "vnguard"))
(allow system-mac-syscall
  (require-all (mac-policy-name "Sandbox") (mac-syscall-number 67)))
(allow system-fsctl (fsctl-command FSIOC_CAS_BSDFLAGS))

(allow mach-lookup
  (global-name "com.apple.system.opendirectoryd.libinfo")
  (global-name "com.apple.system.opendirectoryd.membership")
  (global-name "com.apple.system.DirectoryService.libinfo_v1")
  (global-name "com.apple.system.logger")
  (global-name "com.apple.system.notification_center")
  (global-name "com.apple.bsd.dirhelper")
  (global-name "com.apple.logd")
  (global-name "com.apple.diagnosticd")
  (global-name "com.apple.secinitd")
  (global-name "com.apple.trustd")
  (global-name "com.apple.trustd.agent")
  (global-name "com.apple.SecurityServer")
  (global-name "com.apple.networkd")
  (global-name "com.apple.ocspd")
  (global-name "com.apple.SystemConfiguration.DNSConfiguration")
  (global-name "com.apple.SystemConfiguration.configd")
  (global-name "com.apple.PowerManagement.control"))

; Path lookups: any path's metadata, never its contents.
(allow file-read-metadata)
(allow file-read* (literal "/"))

; Devices: no terminal of the owner's, as a detached worker has none of its own.
(allow file-read* file-write* file-ioctl
  (literal "/dev/null")
  (literal "/dev/zero")
  (literal "/dev/tty")
  (literal "/dev/dtracehelper"))
(allow file-read* (literal "/dev/random") (literal "/dev/urandom"))
(allow file-read-data file-write-data (subpath "/dev/fd"))

; The host network.
(allow network*)
(allow system-socket
  (require-all (socket-domain AF_SYSTEM) (socket-protocol 2)))`;

// Apple's mktemp ignores TMPDIR and picks the host's per-user temp folder, which the sandbox cannot write: first on the sandbox's PATH,
// this adds -p "$TMPDIR" when a call names neither a folder (-p, --tmpdir) nor a template. Otherwise it runs mktemp unchanged: -p would
// move a relative template.
const MKTEMP_SHIM = `#!/bin/sh
[ -n "$TMPDIR" ] || exec /usr/bin/mktemp "$@"
skip= opts=1
for a; do
  if [ -n "$skip" ]; then skip=; continue; fi
  case $opts$a in
    1--) opts= ;;
    1--tmpdir*) exec /usr/bin/mktemp "$@" ;;
    1--*) ;;
    1-?*)
      o=\${a#-}
      o=\${a#-"\${o%%[pt]*}"}
      case $o in
        p*) exec /usr/bin/mktemp "$@" ;;
        t) skip=1 ;;
      esac
      ;;
    *) exec /usr/bin/mktemp "$@" ;;
  esac
done
exec /usr/bin/mktemp -p "$TMPDIR" "$@"
`;

// Whether path is root or inside it.
const within = (path: string, root: string) => root === '/' || path === root || path.startsWith(`${root}/`);
const real = (path: string) => { try { return realpathSync(path); } catch { return null; } };

// The job's paths as the profile takes them, each a real path: the job folder, its checkout, the shared git folder, the host's home
// folder, the paths read beside the system's (the toolchain, the plugins, the user config, the private bin folder), and the signing
// key, <job>/signing/key, when the worker signs.
type Layout = { dir: string; worktree: string; commonDir: string; hostHome: string; read: string[]; key?: string };

// A (param "<prefix>_<n>") reference for each path: no path is spliced into the profile's text.
class Params {
  entries: [string, string][] = [];
  ref(prefix: string, value: string) {
    const key = `${prefix}_${this.entries.length}`;
    this.entries.push([key, value]);
    return `(param "${key}")`;
  }
}
const allowSubpaths = (operations: string, refs: string[]) => (refs.length ? [`(allow ${operations}\n${refs.map((r) => `  (subpath ${r})`).join('\n')})`] : []);


// The Seatbelt profile of a layout and its -D parameters. Deny by default; the allows; then the denies that narrow them, last, as the
// last matching rule wins. Throws on a readable or writable path that holds the host's home folder or the job folder.
export function seatbeltProfile(l: Layout) {
  // Of the shared git folder, only the objects the checkout borrows: its config can hold an origin URL with a credential.
  const read = [...new Set([...SYSTEM_READ_ROOTS, join(l.dir, 'settings.json'), join(l.commonDir, 'objects'), ...l.read])];
  // The checkout with its git folder, and the private home and temp folder.
  const write = [l.worktree, join(l.dir, 'home'), join(l.dir, 'tmp')];
  const signing = join(l.dir, 'signing');
  if (l.key !== undefined && l.key !== join(signing, 'key')) throw new Error(`seatbelt: the signing key ${l.key} is not ${join(signing, 'key')}`);
  for (const path of [...read, ...write]) if (within(l.hostHome, path) || within(l.dir, path) || within(path, signing)) throw new Error(`seatbelt: ${path} holds the home folder or the job folder, or lies in the signing folder, which no rule opens`);
  if (within(l.commonDir, l.worktree) || within(l.worktree, l.commonDir)) throw new Error(`seatbelt: the checkout ${l.worktree} and the shared git folder ${l.commonDir} overlap`);
  const p = new Params();
  const engine = [
    ...ENGINE_SOCKETS.map((socket) => `  (literal ${p.ref('ENGINE', socket)})`),
    ...[...ENGINE_HOME_DIRS.map((name) => join(l.hostHome, name)), ...ENGINE_DIRS].map((dir) => `  (subpath ${p.ref('ENGINE', dir)})`),
    ...ENGINE_PATTERNS.map((pattern) => `  (regex #"${pattern}")`),
  ].join('\n');
  const profile = [
    BASE,
    '; Read-only: the system toolchain, the agent CLI, Node.js, gh, the plugins, the worker settings, the user config file and the shared objects.',
    ...allowSubpaths('file-read* file-map-executable', read.map((path) => p.ref('READ', path))),
    '; Read/write: the checkout with its own git folder, the private home and temp folder. The shared git folder stays read-only.',
    ...allowSubpaths('file-read* file-write* file-map-executable', write.map((path) => p.ref('WRITE', path))),
    ...(l.key === undefined ? [] : ['; Read-only: the signing key file alone.', `(allow file-read* (literal ${p.ref('KEY', l.key)}))`]),
    '; No unix socket but the DNS resolver\'s.',
    '(deny network-outbound (remote unix-socket))',
    `(allow network-outbound (remote unix-socket (path-literal ${p.ref('SOCKET', RESOLVER)})))`,
    '; No way into a container engine, which would be a way out.',
    `(deny file-read* file-write* network-outbound process-exec\n${engine})`,
    '(deny mach-lookup (xpc-service-name-prefix ""))',
    '; Last, so nothing above reopens them: the writable folders cannot be moved or removed.',
    ...write.map((dir) => `(deny file-write-unlink (require-all (vnode-type DIRECTORY) (literal ${p.ref('ANCHOR', dir)})))`),
    '; Nothing in the signing folder is written, renamed, removed or linked.',
    `(deny file-write* (subpath ${p.ref('SIGNING', signing)}))`,
    '; Writes through read-only descriptors (F_MAKECOMPRESSED, F_TRANSFEREXTENTS).',
    '(deny system-fcntl (fcntl-command 80 110))',
    '',
  ].join('\n');
  return { profile, params: p.entries };
}

// The folder a program's file was installed with: inside node_modules the package folder (the nearest with a package.json below the
// home folder), else the file's own folder.
function installRoot(file: string, home: string) {
  for (let dir = dirname(file); dir.split('/').includes('node_modules') && !within(home, dir); dir = dirname(dir)) {
    if (existsSync(join(dir, 'package.json'))) return dir;
  }
  return dirname(file);
}

// Whether dir is the home folder or above it, or in or above a secret folder of the home: no rule opens it.
const shut = (dir: string, home: string) => within(home, dir) || SECRET_HOME_DIRS.map((name) => join(home, name)).some((s) => within(dir, s) || within(s, dir));

// The PATH entries the sandbox keeps and the folders it reads for them: each absolute entry that is not the home folder or above it, and
// neither in nor above a secret folder of the home; the real folder of each outside the system's, and the install folder each link in
// them points to outside them, unless it is a repository's top folder.
function toolchain(path: string, home: string) {
  const refused = (dir: string) => shut(dir, home);
  const covered = (dir: string) => SYSTEM_READ_ROOTS.some((root) => within(dir, root));
  const accepted = [...new Set(path.split(':').filter((entry) => entry.startsWith('/')).map((entry) => normalize(entry).replace(/(.)\/$/, '$1')))].flatMap((entry) => {
    const dir = refused(entry) ? null : real(entry);
    return dir && !refused(dir) ? [{ entry, dir }] : [];
  });
  const roots: string[] = [];
  for (const dir of new Set(accepted.map((a) => a.dir))) {
    let names: string[] = [];
    try { names = readdirSync(dir); } catch { /* unreadable: no links to follow */ }
    for (const name of names) {
      let link = false;
      try { link = lstatSync(join(dir, name)).isSymbolicLink(); } catch { /* gone */ }
      const target = link ? real(join(dir, name)) : null;
      if (!target || within(target, dir) || covered(target)) continue;
      const root = installRoot(target, home);
      if (!refused(root) && !existsSync(join(root, '.git'))) roots.push(root);
    }
  }
  const dirs = [...new Set([...accepted.filter((a) => !covered(a.dir)).map((a) => a.dir), ...roots])];
  return { entries: accepted.map((a) => a.entry), read: dirs.filter((dir) => !dirs.some((other) => other !== dir && within(dir, other))) };
}

// The active developer folder git and xcrun read, from Apple's link, else xcode-select: an Xcode app's whole Contents folder.
function developerDir() {
  let dir = real('/var/db/xcode_select_link');
  if (!dir && existsSync('/usr/bin/xcode-select')) {
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'DEVELOPER_DIR'));
    const printed = spawnSync('/usr/bin/xcode-select', ['-p'], { env, encoding: 'utf8', timeout: 5_000, killSignal: 'SIGKILL' });
    dir = printed.status === 0 && printed.stdout.trim() ? real(printed.stdout.trim()) : null;
  }
  return dir ? [/^.+\.app\/Contents\/Developer$/.test(dir) ? dirname(dir) : dir] : [];
}

// The real path of path; a path that does not resolve throws.
const must = (path: string) => {
  const found = real(path);
  if (!found) throw new Error(`seatbelt: ${path} does not resolve`);
  return found;
};

// Each -D parameter, then the profile, then the command.
const execArgs = ({ profile, params }: ReturnType<typeof seatbeltProfile>, file: string, args: string[]) => [...params.flatMap(([key, value]) => ['-D', `${key}=${value}`]), '-p', profile, '--', file, ...args];

// The folders a worker reads for the PATH of env and the programs it runs, beside the system's: the toolchain, the install folder of
// each program, refused when no rule may open it, and the developer folder. Also the PATH entries kept.
function reachOf(env: NodeJS.ProcessEnv, programs: string[], home: string) {
  const tools = toolchain(env['PATH'] ?? '', home);
  const installs = programs.map((file) => installRoot(must(file), home));
  for (const dir of installs) if (shut(dir, home)) throw new Error(`seatbelt: ${dir} is the home folder or above it, or in or above a secret folder of the home`);
  return { read: [...installs, ...developerDir(), ...tools.read], entries: tools.entries };
}

// The layout of a job whose worker runs command and pushes with gh, every path resolved on the host from the job, with the temp and bin
// folders made in the job folder and the mktemp shim in bin. The private home, with its .claude (the worker's CLAUDE_CONFIG_DIR) and
// .config/gh (gh's GH_CONFIG_DIR), is made at the first wrap only: the worker writes it after, and no host write follows its links.
// The signing key must be a file there, no link. The user config is read as its one file. Also the PATH entries kept.
function layoutOf(command: Command, job: SandboxJob, gh: string) {
  const dir = must(job.dir);
  const key = join(dir, 'signing', 'key');
  let file = false;
  try { file = lstatSync(key).isFile(); } catch { /* none: refused below */ }
  if (!file) throw new Error(`seatbelt: the signing key ${key} is no file`);
  let first = true;
  try { mkdirSync(join(dir, 'home'), { mode: 0o700 }); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e; first = false; }
  if (first) for (const sub of ['home/.claude', 'home/.config', 'home/.config/gh']) mkdirSync(join(dir, sub), { mode: 0o700 });
  for (const sub of ['tmp', 'bin']) mkdirSync(join(dir, sub), { recursive: true, mode: 0o700 });
  writeFileSync(join(dir, 'bin', 'mktemp'), MKTEMP_SHIM, { mode: 0o755 });
  const hostHome = must(homedir());
  const worktree = must(job.worktree);
  const commonDir = must(job.commonDir);
  const reach = reachOf(command.env, [command.file, gh], hostHome);
  const read = [join(dir, 'bin'), must(job.plugin), ...job.plugins.map(must), ...job.read.map(must), ...configReads(job.configHome), ...reach.read];
  return { layout: { dir, worktree, commonDir, hostHome, read, key } satisfies Layout, entries: reach.entries };
}

// The user config's real file under configHome, and the organization's rules file it names (rules.extra) when that lies in the config's
// own folder: the working rules hook reads it inside, and stops the session's work without it. None when there is no user config.
const configReads = (configHome: string) => {
  const config = real(join(configHome, 'cedarloom', 'cedarloom.json'));
  return config ? [config, ...rulesIn(config)] : [];
};
function rulesIn(config: string) {
  let extra: unknown;
  try { extra = (JSON.parse(readFileSync(config, 'utf8')) as { rules?: { extra?: unknown } } | null)?.rules?.extra; } catch { return []; }
  const file = typeof extra === 'string' ? real(extra) : null;
  return file && within(file, dirname(config)) ? [file] : [];
}

// GIT_CONFIG_COUNT, GIT_CONFIG_KEY_<n> and GIT_CONFIG_VALUE_<n> for pairs: they outrank every config file and its includes.
const gitConfig = (pairs: [string, string][]) => ({ GIT_CONFIG_COUNT: String(pairs.length), ...Object.fromEntries(pairs.flatMap(([k, v], i) => [[`GIT_CONFIG_KEY_${i}`, k], [`GIT_CONFIG_VALUE_${i}`, v]])) });

// How git and gh in the sandbox push to host and sign: an empty helper first, which drops every helper before it (macOS's osxkeychain),
// then gh's, which answers with the GitHub token. An SSH origin goes over https, as no SSH key or agent is inside. Commits and tags are signed
// with key by the system's ssh-keygen. The owner's identity comes as the author and committer variables. gh keeps its config in the private home.
function gitEnv(gh: string, host: string, key: string, git: NonNullable<SandboxJob['git']>, home: string) {
  return {
    // No global or XDG git config: the host's sits in a folder the sandbox denies, and git stops at a config it may not read.
    GIT_CONFIG_GLOBAL: '/dev/null',
    GH_CONFIG_DIR: join(home, '.config', 'gh'),
    GIT_AUTHOR_NAME: git.name, GIT_AUTHOR_EMAIL: git.email, GIT_COMMITTER_NAME: git.name, GIT_COMMITTER_EMAIL: git.email,
    ...gitConfig([
      ['credential.helper', ''],
      [`credential.https://${host}.helper`, `!${gh} auth git-credential`],
      [`url.https://${host}/.insteadOf`, `git@${host}:`],
      [`url.https://${host}/.insteadOf`, `ssh://git@${host}/`],
      ['gpg.format', 'ssh'],
      ['gpg.ssh.program', '/usr/bin/ssh-keygen'],
      ['user.signingkey', key],
      ['commit.gpgsign', 'true'],
      ['tag.gpgsign', 'true'],
    ]),
  };
}

// The host variable of each repository and issue provider's CLI, as GH_HOST, which a sandboxed worker keeps when set.
const PROVIDER_HOSTS = new Set(Object.values(PROVIDER_ENV).map((env) => env.host));
// The Claude token in CLAUDE_CODE_OAUTH_TOKEN, and each provider's token in the variable its CLI reads it from for the host its host
// variable names in host (GH_ENTERPRISE_TOKEN for a GitHub Enterprise Server host); a provider the registry does not list is refused.
function tokenEnv(host: NodeJS.ProcessEnv, tokens: Tokens) {
  const env: Record<string, string> = {};
  for (const [name, token] of Object.entries(tokens.providers)) {
    const spec = Object.hasOwn(PROVIDER_ENV, name) ? PROVIDER_ENV[name] : undefined;
    if (!spec) throw new Error(`seatbelt: ${name} is no repository or issue provider`);
    env[spec.token(host[spec.host] || undefined)] = token;
  }
  return { ...env, CLAUDE_CODE_OAUTH_TOKEN: tokens.claude };
}

// The configured tokens first (tokenEnv), so no other setting here takes a token's name. Then Claude Code's own temp folder setting, which it reads in place of TMPDIR, and xcrun's cache, which it keeps in the host's per-user temp
// folder otherwise and fails on each call. With the locale and terminal, the Compose project the worker env sets, each provider's host
// variable when set, and the git and gh settings (gitEnv). No other host variable passes: no host token, SSH agent or cloud key.
function sandboxEnv(host: NodeJS.ProcessEnv, dir: string, entries: string[], configHome: string, git: Record<string, string>, tokens: Record<string, string>): NodeJS.ProcessEnv {
  const home = join(dir, 'home'), tmp = join(dir, 'tmp');
  const kept = Object.entries(host).filter(([k]) => k === 'LANG' || k.startsWith('LC_') || k === 'TERM' || k === 'COMPOSE_PROJECT_NAME' || (PROVIDER_HOSTS.has(k) && host[k]));
  return { ...tokens, CLAUDE_CODE_TMPDIR: tmp, xcrun_db: join(tmp, 'xcrun_db'), ...Object.fromEntries(kept), PATH: [join(dir, 'bin'), ...(entries.length ? entries : ['/usr/bin:/bin:/usr/sbin:/sbin'])].join(':'), HOME: home, TMPDIR: tmp, CLAUDE_CONFIG_DIR: join(home, '.claude'), XDG_CONFIG_HOME: configHome, ...git, CEDARLOOM_SANDBOX: 'seatbelt' };
}

// A layout with no real job: check's probe runs the profile on /usr/bin/true.
const PROBE: Layout = { dir: '/var/empty/job', worktree: '/var/empty/worktree', commonDir: '/var/empty/git', hostHome: '/var/empty/home', read: [] };

export const seatbelt: SandboxProvider & { check: (execPath?: string) => string | null } = {
  name: 'seatbelt',
  check(execPath: string = SANDBOX_EXEC) {
    if (process.platform !== 'darwin') return 'Seatbelt runs on macOS only';
    if (!existsSync(execPath)) return `${execPath} is missing`;
    const probe = spawnSync(execPath, execArgs(seatbeltProfile(PROBE), '/usr/bin/true', []), { stdio: ['ignore', 'ignore', 'pipe'], encoding: 'utf8', timeout: 30_000, killSignal: 'SIGKILL' });
    if (probe.status === 0) return null;
    const why = probe.stderr?.trim() || probe.error?.message || (probe.signal ? `signal ${probe.signal}` : `exit code ${probe.status}`);
    return `${execPath} cannot start the sandbox: ${why}${/Operation not permitted/i.test(why) ? '; this process may run inside a sandbox already, and macOS refuses to nest one' : ''}`;
  },
  // A Claude Code worker: its CLI loads the CedarLoom plugin and each other plugin from its install folder (--plugin-dir), as its private
  // CLAUDE_CONFIG_DIR has none installed. It runs on its configured tokens, gh and identity, and refuses without them.
  wrap(command, job, tokens) {
    if (!job.git || !tokens?.claude || !Object.keys(tokens.providers).length || Object.values(tokens.providers).some((t) => !t)) throw new Error('seatbelt: a worker needs its Claude token, a token for each of its providers, gh and git identity');
    // gh's real file, which git runs through a shell: a character the shell reads would split or change the command.
    const gh = must(job.git.gh);
    if (!/^\/[\w./+@-]+$/.test(gh)) throw new Error(`seatbelt: ${gh} holds a character the shell reads`);
    const host = command.env['GH_HOST'] || 'github.com';
    if (!/^[A-Za-z0-9.-]+(:\d+)?$/.test(host)) throw new Error('seatbelt: GH_HOST is no host name');
    const { layout, entries } = layoutOf(command, job, gh);
    const args = [...[job.plugin, ...job.plugins].flatMap((dir) => ['--plugin-dir', must(dir)]), ...command.args];
    const git = gitEnv(gh, host, layout.key, job.git, join(layout.dir, 'home'));
    return { file: SANDBOX_EXEC, args: execArgs(seatbeltProfile(layout), command.file, args), env: sandboxEnv(command.env, layout.dir, entries, job.configHome, git, tokenEnv(command.env, tokens)) };
  },
  reach(env, programs, configHome) {
    return [...SYSTEM_READ_ROOTS, ...reachOf(env, programs, must(homedir())).read, ...configReads(configHome)];
  },
};
