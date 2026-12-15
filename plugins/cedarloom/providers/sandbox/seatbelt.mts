// The seatbelt sandbox provider: runs a Claude Code worker under macOS's /usr/bin/sandbox-exec with a profile that denies by default.
// The worker reads the system toolchain, its CLI, Node.js, the plugins, its settings, the user's CedarLoom config and the shared git
// folder. It writes its worktree, a private home and temp folder in the job folder, and in the shared git folder only what a commit,
// a fetch and a push of its branch write. It reaches no unix socket but the DNS resolver's, and the host network.
//
// The base profile, the container engine paths, the toolchain lookup, the git control files kept read-only, the folders anchored
// against a move, the environment Claude Code needs and the mktemp shim are ported from Sandcastle 0.19.0 (@ai-hero/sandcastle,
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
import type { Command, SandboxJob, SandboxProvider } from './contract.mts';

const SANDBOX_EXEC = '/usr/bin/sandbox-exec';
const { basename, dirname, join, normalize } = posix;

// What every worker reads: the system's programs, libraries and settings. /bin/sh picks the shell it runs from /private/var/select.
const SYSTEM_READ_ROOTS = ['/bin', '/sbin', '/usr', '/System', '/Library', '/opt', '/private/etc', '/private/var/db', '/private/var/select'];
// The one unix socket a worker connects to: the DNS resolver's. Any other could be an agent's (gpg, ssh, a password manager).
const RESOLVER = '/private/var/run/mDNSResponder';
// Container engines' sockets, machines and configs: a way into one would be a way out.
const ENGINE_HOME_DIRS = ['.docker', '.colima', '.orbstack', '.lima', '.rd', '.local/share/containers/podman/machine', '.config/containers/podman/machine'];
const ENGINE_SOCKETS = ['/private/var/run/docker.sock', '/private/var/run/com.docker.vmnetd.sock'];
const ENGINE_DIRS = ['/private/tmp/podman'];
const ENGINE_PATTERNS = ['^/private/var/folders/[^/]+/[^/]+/T/podman(/|$)'];
// Folders of the home no PATH entry opens for reading: keys, tokens and the agents' own homes.
const SECRET_HOME_DIRS = ['.ssh', '.gnupg', '.aws', '.config', '.codex', '.claude', '.kube', 'Library/Keychains', ...ENGINE_HOME_DIRS];
// The git control files kept read-only: in the shared git folder, and in each of its worktrees/* entries.
const COMMON_CONTROL = ['config', 'config.worktree', 'hooks', 'info', 'commondir', 'modules', 'index', 'HEAD', 'refs/heads'];
const WORKTREE_CONTROL = ['gitdir', 'commondir', 'config.worktree'];
// Below the object folder, in Seatbelt's regex, which takes no {n}: a loose object's folder, <2 hex>; a temp file git writes there; and
// a loose object's final name, <2 hex>/<38 hex>, or 62 hex in a SHA-256 repository.
const hex = (n: number) => '[0-9a-f]'.repeat(n);
const FAN_OUT = `/${hex(2)}$`;
const TEMP = `/${hex(2)}/tmp_obj_[^/]+$`;
const OBJECT = `/${hex(2)}/${hex(38)}(${hex(24)})?$`;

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

// The job's paths as the profile takes them, each a real path: the job folder, the worktree, the shared git folder, the job's own
// worktrees/<id> in it, every worktrees/* entry in it (the job's among them), the host's home folder, and the paths read beside the
// system's (the toolchain, the plugins, the user config, the private bin folder).
type Layout = { dir: string; worktree: string; commonDir: string; admin: string; admins: string[]; hostHome: string; read: string[] };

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

// The folders a write rule opens: the worktree, what a commit, a fetch and a push of the job's branch write in the shared git folder
// (the job's own worktrees/<id> and the remote-tracking refs with their logs; objects/ has rules of its own), and the private home and
// temp folder.
const writable = (l: Layout) => [l.worktree, l.admin, join(l.commonDir, 'refs/remotes'), join(l.commonDir, 'logs/refs/remotes'), join(l.dir, 'home'), join(l.dir, 'tmp')];
// The paths no rule lets the worker write: the worktree's .git pointer and the git control files.
const protectedPaths = (l: Layout) => [join(l.worktree, '.git'), ...COMMON_CONTROL.map((name) => join(l.commonDir, name)), ...l.admins.flatMap((admin) => WORKTREE_CONTROL.map((name) => join(admin, name)))];

// The Seatbelt profile of a layout and its -D parameters. Deny by default; the allows; then the denies that narrow them, last, as the
// last matching rule wins. Throws on a readable or writable path that holds the host's home folder or the job folder.
export function seatbeltProfile(l: Layout) {
  const read = [...new Set([...SYSTEM_READ_ROOTS, join(l.dir, 'settings.json'), l.commonDir, ...l.read])];
  const write = writable(l);
  for (const path of [...read, ...write]) if (within(l.hostHome, path) || within(l.dir, path)) throw new Error(`seatbelt: ${path} holds the home folder or the job folder, which no rule opens`);
  const protect = protectedPaths(l);
  // Each folder from a read-only path up to the writable folder it is in, and the writable folders: none can be moved or removed.
  const anchors = new Set(write);
  for (const path of protect) {
    for (let dir = dirname(path); write.some((root) => within(dir, root)); dir = dirname(dir)) {
      anchors.add(dir);
      if (dirname(dir) === dir) break;
    }
  }
  const p = new Params();
  // A regex of the object folder's path, every character it holds matched as itself.
  const objects = p.ref('OBJECTS', `^${join(l.commonDir, 'objects').replace(/[.^$*+?()[\]{}|\\]/g, '\\$&')}`);
  const engine = [
    ...ENGINE_SOCKETS.map((socket) => `  (literal ${p.ref('ENGINE', socket)})`),
    ...[...ENGINE_HOME_DIRS.map((name) => join(l.hostHome, name)), ...ENGINE_DIRS].map((dir) => `  (subpath ${p.ref('ENGINE', dir)})`),
    ...ENGINE_PATTERNS.map((pattern) => `  (regex #"${pattern}")`),
  ].join('\n');
  const profile = [
    BASE,
    '; Read-only: the system toolchain, the agent CLI, Node.js, the plugins, the worker settings, the user config and the shared git folder.',
    ...allowSubpaths('file-read* file-map-executable', read.map((path) => p.ref('READ', path))),
    '; Read/write: the worktree, what a commit, a fetch and a push write in the shared git folder, the private home and temp folder.',
    ...allowSubpaths('file-read* file-write* file-map-executable', write.map((path) => p.ref('WRITE', path))),
    '; The shared object store: git adds a new loose object as a temp file it links or renames to its final name. No object, pack or',
    '; info/ file in it can be rewritten, moved, removed or linked elsewhere, so host git never reads a forged object under a known id.',
    `(allow file-write-create (require-all (vnode-type DIRECTORY) (regex (string-append ${objects} "${FAN_OUT}"))))`,
    `(allow file-write* file-link (regex (string-append ${objects} "${TEMP}")))`,
    `(allow file-write-create (regex (string-append ${objects} "${OBJECT}")))`,
    `(deny file-write-data file-write-unlink file-write-mode file-write-flags file-write-owner file-write-setugid file-write-xattr file-link (regex (string-append ${objects} "${OBJECT}")))`,
    '; No unix socket but the DNS resolver\'s.',
    '(deny network-outbound (remote unix-socket))',
    `(allow network-outbound (remote unix-socket (path-literal ${p.ref('SOCKET', RESOLVER)})))`,
    '; No way into a container engine, which would be a way out.',
    `(deny file-read* file-write* network-outbound process-exec\n${engine})`,
    '(deny mach-lookup (xpc-service-name-prefix ""))',
    '; Last, so nothing above reopens them: the read-only git control files, and the folders that hold them, which cannot be moved aside.',
    ...protect.map((path) => `(deny file-write* (subpath ${p.ref('PROTECTED', path)}))`),
    ...[...anchors].map((dir) => `(deny file-write-unlink (require-all (vnode-type DIRECTORY) (literal ${p.ref('ANCHOR', dir)})))`),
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

// The PATH entries the sandbox keeps and the folders it reads for them: each absolute entry that is not the home folder or above it, and
// neither in nor above a secret folder of the home; the real folder of each outside the system's, and the install folder each link in
// them points to outside them, unless it is a repository's top folder.
function toolchain(path: string, home: string) {
  const secret = SECRET_HOME_DIRS.map((name) => join(home, name));
  const refused = (dir: string) => within(home, dir) || secret.some((s) => within(dir, s) || within(s, dir));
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

// The job's worktrees/<id> in the shared git folder: the one entry whose gitdir file names the worktree's .git, found from the
// repository's side and never from the worktree's .git pointer, which an earlier run could have rewritten. None, or more than one, throws.
function admins(commonDir: string, worktree: string) {
  const all: string[] = [];
  try {
    for (const name of readdirSync(join(commonDir, 'worktrees'))) {
      const dir = join(commonDir, 'worktrees', name);
      if (lstatSync(dir).isDirectory()) all.push(dir);
    }
  } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
  const mine = all.filter((dir) => {
    let named: string;
    try { named = readFileSync(join(dir, 'gitdir'), 'utf8').trim(); } catch { return false; }
    return basename(named) === '.git' && real(dirname(named)) === worktree;
  });
  if (mine.length !== 1) throw new Error(`seatbelt: ${mine.length ? 'more than one' : 'no'} worktrees entry of ${commonDir} names the worktree ${worktree}`);
  return { admin: mine[0] as string, admins: all };
}

// The real path of path; a path that does not resolve throws.
const must = (path: string) => {
  const found = real(path);
  if (!found) throw new Error(`seatbelt: ${path} does not resolve`);
  return found;
};

// Each -D parameter, then the profile, then the command.
const execArgs = ({ profile, params }: ReturnType<typeof seatbeltProfile>, file: string, args: string[]) => [...params.flatMap(([key, value]) => ['-D', `${key}=${value}`]), '-p', profile, '--', file, ...args];

// The layout of a job whose worker runs command, every path resolved on the host from the job, with the private home (its .claude the
// worker's CLAUDE_CONFIG_DIR), temp and bin folders made in the job folder and the mktemp shim in bin. Also the PATH entries kept.
function layoutOf(command: Command, job: SandboxJob) {
  const dir = must(job.dir);
  for (const sub of ['home/.claude', 'tmp', 'bin']) mkdirSync(join(dir, sub), { recursive: true, mode: 0o700 });
  writeFileSync(join(dir, 'bin', 'mktemp'), MKTEMP_SHIM, { mode: 0o755 });
  const hostHome = must(homedir());
  const worktree = must(job.worktree);
  const commonDir = must(job.commonDir);
  const tools = toolchain(command.env['PATH'] ?? '', hostHome);
  const config = real(join(job.configHome, 'cedarloom'));
  const read = [join(dir, 'bin'), must(job.plugin), ...job.plugins.map(must), ...job.read.map(must), ...(config ? [config] : []), installRoot(must(command.file), hostHome), ...developerDir(), ...tools.read];
  return { layout: { dir, worktree, commonDir, ...admins(commonDir, worktree), hostHome, read } satisfies Layout, entries: tools.entries };
}

const GIT_SETTINGS = [['fetch.unpackLimit', '2147483647'], ['transfer.unpackLimit', '2147483647'], ['gc.auto', '0'], ['maintenance.auto', 'false']];
const GIT_CONFIG = { GIT_CONFIG_COUNT: String(GIT_SETTINGS.length), ...Object.fromEntries(GIT_SETTINGS.flatMap(([key, value], i) => [[`GIT_CONFIG_KEY_${i}`, key], [`GIT_CONFIG_VALUE_${i}`, value]])) };

// Claude Code's own temp folder setting, which it reads in place of TMPDIR, and xcrun's cache, which it keeps in the host's per-user temp
// folder otherwise and fails on each call. git's own settings: a fetch unpacks into loose objects, as objects/pack is read-only, and
// no automatic gc or maintenance tries to repack. With the locale and terminal, the Compose project the worker env sets, and a Claude
// token when one is set. No other host variable passes: no GitHub token, SSH agent or cloud key.
function sandboxEnv(host: NodeJS.ProcessEnv, dir: string, entries: string[], configHome: string): NodeJS.ProcessEnv {
  const home = join(dir, 'home'), tmp = join(dir, 'tmp');
  const kept = Object.entries(host).filter(([k]) => k === 'LANG' || k.startsWith('LC_') || k === 'TERM' || k === 'COMPOSE_PROJECT_NAME' || (k === 'CLAUDE_CODE_OAUTH_TOKEN' && host[k]));
  return { CLAUDE_CODE_TMPDIR: tmp, xcrun_db: join(tmp, 'xcrun_db'), ...GIT_CONFIG, ...Object.fromEntries(kept), PATH: [join(dir, 'bin'), ...(entries.length ? entries : ['/usr/bin:/bin:/usr/sbin:/sbin'])].join(':'), HOME: home, TMPDIR: tmp, CLAUDE_CONFIG_DIR: join(home, '.claude'), XDG_CONFIG_HOME: configHome, CEDARLOOM_SANDBOX: 'seatbelt' };
}

// A layout with no real job: check's probe runs the profile on /usr/bin/true.
const PROBE: Layout = { dir: '/var/empty/job', worktree: '/var/empty/worktree', commonDir: '/var/empty/git', admin: '/var/empty/git/worktrees/w', admins: ['/var/empty/git/worktrees/w'], hostHome: '/var/empty/home', read: [] };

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
  // CLAUDE_CONFIG_DIR has none installed.
  wrap(command, job) {
    const { layout, entries } = layoutOf(command, job);
    const args = [...[job.plugin, ...job.plugins].flatMap((dir) => ['--plugin-dir', must(dir)]), ...command.args];
    return { file: SANDBOX_EXEC, args: execArgs(seatbeltProfile(layout), command.file, args), env: sandboxEnv(command.env, layout.dir, entries, job.configHome) };
  },
};
