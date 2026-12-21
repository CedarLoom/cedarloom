// The srt sandbox provider: runs a Claude Code worker under a pinned srt (@anthropic-ai/sandbox-runtime), an outside program the owner
// installs, as gh is. srt applies the job's settings file, <job>/srt.json, which the host writes before each run: reads denied but
// for the system, the job's own files, the toolchain, the plugins and the user config; writes only to the worker's clone (plain.mts
// prepareJob), its private home and its temp folder. The network is open through CedarLoom's proxy (proxy.mts), or with a list of
// hosts (sandboxDomains) only those, through srt's own proxy.
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { accessSync, closeSync, constants, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { posix } from 'node:path';
import { executable } from '../../core/git.mts';
import { PROVIDER_ENV } from '../../core/policy.mts';
import { REPOSITORY_PROVIDERS } from '../tracker/contract.mts';
import type { Command, SandboxJob, SandboxProvider, Tokens } from './contract.mts';

const { basename, dirname, isAbsolute, join, normalize } = posix;

// The one srt release CedarLoom runs, and how to install it.
const SRT_VERSION = '0.0.83';
const INSTALL = `npm install -g @anthropic-ai/sandbox-runtime@${SRT_VERSION}`;
// A host name srt's allowedDomains takes, in lowercase: labels of letters, digits and -, a dot between them, a letter first in the last
// one, and srt's own wildcard, *., in front at most. No scheme, port, path or IP address.
export const HOST_NAME = /^(?=.{1,253}$)(?:\*\.)?(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

// srt wraps a worker in macOS's Seatbelt or, on Linux, in bubblewrap: the platform picks the read roots and the secret paths.
const LINUX = process.platform === 'linux';
// What every worker reads: the system's programs, libraries and settings, on macOS also Homebrew's and MacPorts' prefixes, whose tools
// load from there. On Linux /bin, /sbin and the /lib folders are links to /usr where /usr is merged.
const SYSTEM = LINUX ? ['/usr', '/etc', '/bin', '/sbin', '/lib', '/lib32', '/lib64'] : ['/bin', '/sbin', '/usr', '/System', '/Library', '/opt/homebrew', '/opt/local', '/private/etc', '/private/var/db', '/private/var/select'];
// On macOS the top-level links themselves, which programs resolve paths through: srt reads each as the link alone, and none opens
// /private/tmp or /private/var/folders behind it, as their real paths would. And the devices; on Linux srt mounts a /dev of its own.
const LINKS = LINUX ? [] : ['/var', '/tmp', '/etc'];
const DEVICES = LINUX ? [] : ['/dev/null', '/dev/zero', '/dev/random', '/dev/urandom', '/dev/fd'];
// Denied for reading even below an allow that covers them: keys, tokens, keyrings and password stores, the agents' own homes, and the
// container engines, whose sockets would be a way out. In the home folder, then elsewhere.
const SECRET_HOME = ['.ssh', '.config/gh', '.config/glab-cli', '.config/tea', '.config/gt', '.config/gitea', '.config/gitea-cli', '.config/forgejo-cli', '.local/share/forgejo-cli', '.azure', '.codex', '.claude', '.gnupg', '.aws', '.kube', '.docker', '.colima', '.lima', '.rd', '.local/share/containers', '.config/containers', ...(LINUX ? ['.local/share/keyrings', '.password-store'] : ['Library/Keychains', 'Library/Application Support/glab-cli', 'Library/Application Support/tea', 'Library/Application Support/gt', 'Library/Application Support/gitea', 'Library/Application Support/gitea-cli', 'Library/Application Support/forgejo-cli', 'Library/Application Support/Cyborus.forgejo-cli', '.orbstack'])];
const SECRET_PATHS = LINUX ? ['/run/docker.sock', '/var/run/docker.sock', '/run/podman', '/run/user'] : ['/private/tmp/podman', '/private/var/run/docker.sock'];
// The names srt 0.0.83 denies writes to in the worker's checkout, on both platforms (DANGEROUS_FILES and getDangerousDirectories() of
// its dist/sandbox/sandbox-utils.js). On Linux it puts a placeholder at each missing one, which a SIGKILL leaves on the host.
const PROTECTED = ['.gitconfig', '.gitmodules', '.bashrc', '.bash_profile', '.zshrc', '.zprofile', '.profile', '.ripgreprc', '.mcp.json', '.vscode', '.idea', '.claude/commands', '.claude/agents'];
// The brief the worker reads and must not change, in its checkout (worker-files.mts BRIEF).
const BRIEF = '.cedarloom/brief.md';
// A path in the private home and in the temp folder that no one makes. Denied for writing, it pins its folder on macOS: srt then denies
// unlinking or moving each folder above a denied path, and creating the path itself, so the worker cannot swap either folder for a link.
// On Linux bubblewrap mounts both folders, and a mount point cannot be moved or removed.
const PIN = '.cedarloom';

// Apple's mktemp ignores TMPDIR and makes its file in the per-user temp folder, which the sandbox denies, when given no template, with
// or without -t. This one, first on the worker's PATH, gives it -p "$TMPDIR" then; a template or a -p of the caller's runs as given.
const MKTEMP = `#!/bin/sh
while getopts dp:qt:u opt 2>/dev/null; do
  case $opt in p) exec /usr/bin/mktemp "$@" ;; esac
done
if [ "$OPTIND" -gt "$#" ]; then exec /usr/bin/mktemp -p "\${TMPDIR:?}" "$@"; fi
exec /usr/bin/mktemp "$@"
`;

// A GitHub App's token of a sandboxed job (Tokens app), which the runner on the host renews (plain.mts renewal): <job>/app/token,
// and beside it <job>/app/gh, which the worker runs as gh, first on its PATH, and git as its credential helper. The worker reads the
// folder and writes nothing in it. Each file is written to a new file opened without following a link, then renamed into place, so gh
// never reads half a token.
const appFolder = (dir: string) => join(dir, 'app');
function writeAppFile(dir: string, name: string, text: string, mode: number) {
  mkdirSync(appFolder(dir), { recursive: true, mode: 0o700 });
  const fresh = join(appFolder(dir), `${name}.${randomUUID()}`);
  const fd = openSync(fresh, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, mode);
  try {
    try { writeFileSync(fd, text); } finally { closeSync(fd); }
    renameSync(fresh, join(appFolder(dir), name));
  } catch (e) {
    rmSync(fresh, { force: true });
    throw e;
  }
}
export const writeAppToken = (dir: string, token: string) => writeAppFile(dir, 'token', token, 0o600);
export const removeAppToken = (dir: string) => rmSync(appFolder(dir), { recursive: true, force: true, maxRetries: 3 });
// A word for sh, whatever it holds.
const quoted = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`;
// The gh the worker runs in the job in dir: the real gh at path, with the token file's token in variable, read at each call.
export const writeAppGh = (dir: string, path: string, variable: string) => writeAppFile(dir, 'gh', `#!/bin/sh
${variable}=$(cat ${quoted(join(appFolder(dir), 'token'))}) || exit 1
export ${variable}
exec ${quoted(path)} "$@"
`, 0o700);
// The folder the worker reads its App's token and gh from, made where tokens has one, else null.
export function appGh(dir: string, tokens: Tokens) {
  if (!tokens.app) return null;
  mkdirSync(appFolder(dir), { recursive: true, mode: 0o700 });
  return appFolder(dir);
}

// Whether path is root or inside it.
const within = (path: string, root: string) => root === '/' || path === root || path.startsWith(`${root}/`);
const real = (path: string) => { try { return realpathSync(path); } catch { return null; } };
// The real path of path; a path that does not resolve throws.
const must = (path: string) => {
  const found = real(path);
  if (!found) throw new Error(`srt: ${path} does not resolve`);
  return found;
};

// srt's own temp folder for the job in dir: <job>/srt, or on Linux /tmp/cedarloom-srt-<job id>. There srt binds its bridge sockets,
// and a unix socket path has room for 108 bytes, which a path in the job folder can pass.
const srtTemp = (dir: string) => (LINUX ? `/tmp/cedarloom-srt-${basename(dir)}` : join(dir, 'srt'));

// The job's paths as the settings take them, each a real path: the job folder, its checkout, the host's home folder, srt's package
// folder, the paths read beside the system's and the job's own (the toolchain, the plugins, the user config). Then the only hosts the
// worker reaches, or none for the open network through CedarLoom's proxy at port.
// offline: a flow run's command step (srtStep): no host at all.
type Layout = { dir: string; worktree: string; hostHome: string; srt: string; read: string[]; domains: string[]; port?: number | undefined; offline?: true };

// The folders of earlier steps' outputs a worker reads (SandboxJob.outputs), each by its real path and the path given, which the worker's
// text names: refused where it holds the home folder, or holds or lies in the job folder, the worktree or a secret folder. The sandbox
// opens each to the worker at the path given.
export function outputReads({ outputs = [], dir, worktree }: Pick<SandboxJob, 'outputs' | 'dir' | 'worktree'>): { real: string; at: string }[] {
  const resolved = (path: string) => {
    const found = real(path);
    if (!found) throw new Error(`sandbox: ${path} does not resolve`);
    return found;
  };
  const hostHome = resolved(homedir());
  const closed = [resolved(dir), resolved(worktree), ...SECRET_HOME.map((name) => join(hostHome, name)), ...SECRET_PATHS];
  return outputs.map((at) => {
    const found = resolved(at);
    if (within(hostHome, found) || closed.some((c) => within(found, c) || within(c, found))) throw new Error(`sandbox: ${at} holds the home folder, or holds or lies in the job folder, the worktree or a secret folder, which no worker reads`);
    return { real: found, at };
  });
}

// The srt settings of a layout. Reads are denied from / down, then allowed where the worker needs them, with the secret folders denied
// again. In srt an allow beats a broader deny, so this throws on an allow that holds the home folder or the job folder, one in the
// signing folder but its key, a domain that is no host name, and an open network without a proxy port. srt's own proxy serves the open
// network's SOCKS port, where its empty list refuses every host.
export function srtSettings(l: Layout) {
  const home = join(l.dir, 'home'), tmp = join(l.dir, 'tmp'), signing = join(l.dir, 'signing'), key = join(signing, 'key');
  const write = [l.worktree, home, tmp];
  // On Linux srt runs its seccomp helper from its package folder inside the sandbox, and its bridge sockets in its temp folder serve
  // the proxy there. The worker reads both; seccomp keeps it from opening a unix socket.
  const own = LINUX ? [srtTemp(l.dir), l.srt] : [];
  const read = [...write, join(l.dir, 'bin'), join(l.dir, 'job.json'), join(l.dir, 'settings.json'), ...own, ...l.read];
  for (const path of [...SYSTEM, ...read]) if (within(l.hostHome, path) || within(l.dir, path) || within(path, signing)) throw new Error(`srt: ${path} holds the home folder or the job folder, or lies in the signing folder, which no rule opens`);
  const bad = l.domains.find((domain) => !HOST_NAME.test(domain));
  if (bad !== undefined) throw new Error(`srt: sandboxDomains holds ${JSON.stringify(bad)}, which is no host name`);
  const open = l.domains.length === 0 && !l.offline;
  if (open && !(Number.isInteger(l.port) && l.port! > 0 && l.port! < 65536)) throw new Error('srt: the open network needs the port of CedarLoom\'s proxy');
  return {
    network: open ? { allowedDomains: [], deniedDomains: [], httpProxyPort: l.port } : { allowedDomains: [...new Set(l.domains)], deniedDomains: [], strictAllowlist: true },
    filesystem: {
      denyRead: ['/', ...SECRET_HOME.map((name) => join(l.hostHome, name)), ...SECRET_PATHS],
      allowRead: [...new Set([...SYSTEM, ...LINKS, ...DEVICES, key, ...read])],
      allowWrite: write,
      denyWrite: [join(l.worktree, BRIEF), join(home, PIN), join(tmp, PIN), signing],
    },
    // On macOS gh checks TLS certificates through trustd, which srt closes without it (docs/providers/sandbox.md, Limits); an offline step
    // reaches no host, so it keeps trustd closed.
    ...(LINUX || l.offline ? {} : { enableWeakerNetworkIsolation: true }),
  };
}

// The folder a program came with, from its real file: its package folder inside node_modules, else the file's own folder.
function installOf(file: string) {
  const parts = file.split('/');
  const at = parts.lastIndexOf('node_modules');
  const end = at === -1 ? -1 : at + (parts[at + 1]?.startsWith('@') ? 2 : 1);
  return at !== -1 && end < parts.length - 1 ? parts.slice(0, end + 1).join('/') : dirname(file);
}

// The developer folder git and xcrun run their tools from, when it lies outside the system roots: an Xcode app's Contents folder.
// Asked once per process, so a runner's later wraps block nothing while its proxy serves.
let developer: string[] | undefined;
function developerFolder() {
  if (developer) return developer;
  const found = process.platform === 'darwin' ? spawnSync('/usr/bin/xcode-select', ['-p'], { env: {}, encoding: 'utf8', timeout: 10_000, killSignal: 'SIGKILL' }) : null;
  const dir = found?.status === 0 ? real(found.stdout.trim()) : null;
  developer = !dir || SYSTEM.some((root) => within(dir, root)) ? [] : [dir.endsWith('.app/Contents/Developer') ? dirname(dir) : dir];
  return developer;
}

// Whether folder or one above it, up to the home folder when it lies there, else up to /, holds a .git entry: it is in a repository.
function inRepository(folder: string, home: string) {
  const top = within(folder, home) ? home : '/';
  for (let at = folder; ; at = dirname(at)) {
    try { lstatSync(join(at, '.git')); return true; } catch { /* none here */ }
    if (at === top || at === '/') return false;
  }
}

// The install folder of each tool file a PATH folder links to, as nvm's npm links to ../lib/node_modules/npm, outside the system roots.
// A link to a folder opens nothing, as its parent could be any folder of code. None is kept that lies in a repository, holds one of out,
// or lies in or holds a secret folder of home.
function linkedInstalls(dir: string, home: string, out: string[]) {
  let names: string[] = [];
  try { names = readdirSync(dir, { withFileTypes: true }).filter((e) => e.isSymbolicLink()).map((e) => e.name); } catch { return []; }
  const secret = SECRET_HOME.map((name) => join(home, name));
  const file = (path: string | null): path is string => { try { return path !== null && statSync(path).isFile(); } catch { return false; } };
  return names.map((name) => real(join(dir, name))).filter(file).map(installOf)
    .filter((install) => !SYSTEM.some((root) => within(install, root)) && !out.some((o) => within(o, install)) && !secret.some((s) => within(install, s) || within(s, install)) && !inRepository(install, home));
}

// The folders a worker reads beside the system roots for the PATH of env and the programs it runs, Node.js always, as real paths: each
// program's install folder, the active developer folder, each PATH entry outside the system roots and the installs its links lead to.
// Also the PATH entries it keeps: every absolute one that resolves, holds neither home nor any of out, and lies in no secret folder of
// home nor holds one, which an allow on it would reopen.
function reachOf(env: NodeJS.ProcessEnv, programs: string[], home: string, out: string[] = []) {
  const shut = [home, ...out];
  const secret = SECRET_HOME.map((name) => join(home, name));
  const kept = (dir: string | null): dir is string => dir !== null && !shut.some((o) => within(o, dir)) && !secret.some((s) => within(dir, s) || within(s, dir));
  const entries = [...new Set((env['PATH'] ?? '').split(':').filter((entry) => entry.startsWith('/')).map(real).filter(kept))];
  const read = [...[...programs, process.execPath].map((file) => installOf(must(file))), ...developerFolder(), ...entries.filter((dir) => !SYSTEM.some((root) => within(dir, root))), ...entries.flatMap((dir) => linkedInstalls(dir, home, shut))];
  return { read: [...new Set(read)], entries };
}

// The user config's file under configHome, and the rules files it names that lie in the config's own folder (rulesIn), each as its
// real file and the path the worker opens it at: the working rules hook reads them inside, and stops the session's work without one.
// None when there is no user config.
export const configFiles = (configHome: string) => {
  const at = join(configHome, 'cedarloom', 'cedarloom.json');
  const config = real(at);
  return config ? [{ real: config, at }, ...rulesIn(config, at)] : [];
};
export const configReads = (configHome: string) => configFiles(configHome).map((f) => f.real);
// The rules files the user config names in its own folder, each absolute path once as normalized (a container refuses two mounts at
// one target) and none at the config's own path at: the organization's
// (rules.extra) and each repository's local one (rules.extra of a repos section but a // comment key), which the working rules hook
// adds in a sandboxed session too. Keyed on the path the config writes, as a container mounts each file there. The job names no
// owner/repo, so every repository's local file is readable, as the user config that names them is.
function rulesIn(config: string, at: string) {
  type Rules = { rules?: { extra?: unknown } } | null;
  let doc: (Rules & { repos?: unknown }) | null;
  try { doc = JSON.parse(readFileSync(config, 'utf8')) as typeof doc; } catch { return []; }
  const repos = doc?.repos && typeof doc.repos === 'object' && !Array.isArray(doc.repos) ? Object.entries(doc.repos as Record<string, Rules>) : [];
  const named = [doc?.rules?.extra, ...repos.filter(([key]) => !key.startsWith('//')).map(([, r]) => r?.rules?.extra)];
  const found = new Map<string, string>();
  for (const extra of named) {
    const path = typeof extra === 'string' && isAbsolute(extra) ? normalize(extra) : null;
    const file = path && path !== at ? real(path) : null;
    if (path && file && within(file, dirname(config)) && !found.has(path)) found.set(path, file);
  }
  return [...found].map(([path, file]) => ({ real: file, at: path }));
}

// GIT_CONFIG_COUNT, GIT_CONFIG_KEY_<n> and GIT_CONFIG_VALUE_<n> for pairs: they outrank every config file and its includes.
const gitConfig = (pairs: [string, string][]) => ({ GIT_CONFIG_COUNT: String(pairs.length), ...Object.fromEntries(pairs.flatMap(([k, v], i) => [[`GIT_CONFIG_KEY_${i}`, k], [`GIT_CONFIG_VALUE_${i}`, v]])) });

// How git and gh in a sandbox get credentials for the repository provider's host (git.origin) alone and sign: an empty helper first, which drops
// every helper before it (macOS's osxkeychain), then one for that host: on GitHub gh's, which answers with the GitHub token, and on any
// other host one that answers with the provider's token from the variable the worker already holds it in, so no token is written to a
// config or file (GitLab, Gitea, Forgejo and Azure DevOps take a token as the password of any user name). A GitHub SSH origin goes over
// https, as no SSH key or agent is inside. Commits and tags are signed with key by keygen, the system's ssh-keygen. The owner's identity
// comes as the author and committer variables. gh keeps its config in the private home.
export function gitEnv(gh: string, key: string, git: NonNullable<SandboxJob['git']>, home: string, keygen = '/usr/bin/ssh-keygen') {
  // An origin is scheme, host and port alone: no user, path, query or fragment. URL drops a default port such as :443.
  const url = URL.canParse(git.origin) ? new URL(git.origin) : null;
  if (url?.protocol !== 'https:' || url.href !== `${url.origin}/`) throw new Error(`sandbox: ${git.origin} is no https scheme and host of a repository provider`);
  const { host, origin } = url;
  if (!Object.hasOwn(REPOSITORY_PROVIDERS, git.provider)) throw new Error(`sandbox: ${git.provider} is no repository provider`);
  const variable = git.provider === 'github' ? null : REPOSITORY_PROVIDERS[git.provider]!.env.token(undefined);
  const login = variable === null ? `!${quoted(gh)} auth git-credential` : `!f() { test "$1" = get && printf 'username=oauth2\\npassword=%s\\n' "$${variable}"; }; f`;
  return {
    // No global or XDG git config: the host's sits in a folder the sandbox denies, and git stops at a config it may not read.
    GIT_CONFIG_GLOBAL: '/dev/null',
    GH_CONFIG_DIR: join(home, '.config', 'gh'),
    GIT_AUTHOR_NAME: git.name, GIT_AUTHOR_EMAIL: git.email, GIT_COMMITTER_NAME: git.name, GIT_COMMITTER_EMAIL: git.email,
    ...gitConfig([
      ['credential.helper', ''],
      [`credential.${origin}.helper`, login],
      ...(variable === null ? [[`url.https://${host}/.insteadOf`, `git@${host}:`], [`url.https://${host}/.insteadOf`, `ssh://git@${host}/`]] as [string, string][] : []),
      ['gpg.format', 'ssh'],
      ['gpg.ssh.program', keygen],
      ['user.signingkey', key],
      ['commit.gpgsign', 'true'],
      ['tag.gpgsign', 'true'],
    ]),
  };
}

// The host variables a worker keeps, none a secret: the locale, the terminal type, the Compose project, and each repository and issue
// provider's host and extra variables (such as GH_HOST, GITLAB_SUBFOLDER and JIRA_EMAIL), when set.
const KEPT = /^(LANG|LC_[A-Z_]+|TERM|COMPOSE_PROJECT_NAME)$/;
const PROVIDER_HOSTS = new Set(Object.values(PROVIDER_ENV).flatMap((env) => [env.host, ...(env.extra ?? [])]));
export const hostVars = (host: NodeJS.ProcessEnv) => Object.fromEntries(Object.entries(host).filter(([k]) => KEPT.test(k) || (PROVIDER_HOSTS.has(k) && host[k]))) as Record<string, string>;

// The agent's token in its CLI's variable, and each provider's token in the variable its CLI reads it from for the host its host
// variable names in host (GH_ENTERPRISE_TOKEN for a GitHub Enterprise Server host); a provider the registry does not list is refused.
export function tokenEnv(host: NodeJS.ProcessEnv, tokens: Tokens) {
  const env: Record<string, string> = {};
  for (const [name, token] of Object.entries(tokens.providers)) {
    const spec = Object.hasOwn(PROVIDER_ENV, name) ? PROVIDER_ENV[name] : undefined;
    if (!spec) throw new Error(`${name} is no repository or issue provider`);
    env[spec.token(host[spec.host] || undefined)] = token;
  }
  return { ...env, [tokens.agent.env]: tokens.agent.value };
}

// The whole environment of srt and, through it, the worker: the configured tokens first (tokenEnv), so no other setting here takes a
// token's name, then KEPT of host, the folder of a GitHub App's gh (appGh) and the job's bin folder before the PATH entries kept, the private home with Claude Code's config folder
// in it, and the user's config home. srt's own temp folder (srtTemp), for its proxy sockets: on macOS the worker cannot reach it, on
// Linux it reads it and opens no socket there. srt hands the worker CLAUDE_CODE_TMPDIR, <job>/tmp, as its TMPDIR. xcrun keeps its
// cache there too, and Node.js fetch goes through srt's proxy only with NODE_USE_ENV_PROXY.
function srtEnv(host: NodeJS.ProcessEnv, dir: string, entries: string[], configHome: string, git: Record<string, string>, tokens: Record<string, string>, app: string | null): NodeJS.ProcessEnv {
  const home = join(dir, 'home'), tmp = join(dir, 'tmp');
  return {
    ...tokens,
    ...hostVars(host),
    PATH: [...(app ? [app] : []), join(dir, 'bin'), ...entries].join(':'),
    HOME: home,
    TMPDIR: srtTemp(dir),
    CLAUDE_CODE_TMPDIR: tmp,
    xcrun_db: join(tmp, 'xcrun_db'),
    CLAUDE_CONFIG_DIR: join(home, '.claude'),
    XDG_CONFIG_HOME: configHome,
    NODE_USE_ENV_PROXY: '1',
    ...git,
    CEDARLOOM_SANDBOX: 'srt',
  };
}

// The settings as <job>/srt.json, mode 600: written to a new file opened without following a link, then renamed into place.
function writeSettings(dir: string, settings: ReturnType<typeof srtSettings>) {
  const fresh = join(dir, `srt.json.${randomUUID()}`);
  const fd = openSync(fresh, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  try {
    try { writeFileSync(fd, `${JSON.stringify(settings, null, 2)}\n`); } finally { closeSync(fd); }
    renameSync(fresh, join(dir, 'srt.json'));
  } catch (e) {
    rmSync(fresh, { force: true });
    throw e;
  }
}

// The job's folders the worker uses, made in the job folder: the private home, with its .claude (the worker's CLAUDE_CONFIG_DIR) and
// .config/gh (gh's GH_CONFIG_DIR), made at the first wrap only, as the worker writes it after and no host write follows its links; the
// temp folder; and bin, with the mktemp shim. The settings pin the home and temp folder (PIN), and one that is no folder refuses the
// run, so the settings never name a folder the worker chose. Then srt's own temp folder (srtTemp). On Linux it lies in /tmp, where
// others write: one already there must be this user's own folder, which no one else enters, and no link.
function prepare(dir: string) {
  let first = true;
  try { mkdirSync(join(dir, 'home'), { mode: 0o700 }); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e; first = false; }
  if (first) for (const sub of ['home/.claude', 'home/.config', 'home/.config/gh']) mkdirSync(join(dir, sub), { mode: 0o700 });
  for (const sub of ['tmp', 'bin']) mkdirSync(join(dir, sub), { recursive: true, mode: 0o700 });
  for (const sub of ['home', 'tmp']) if (!lstatSync(join(dir, sub)).isDirectory()) throw new Error(`srt: ${join(dir, sub)} is no folder: the worker replaced it`);
  writeFileSync(join(dir, 'bin', 'mktemp'), MKTEMP, { mode: 0o755 });
  const temp = srtTemp(dir);
  try { mkdirSync(temp, { mode: 0o700 }); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e; }
  const st = lstatSync(temp);
  if (!st.isDirectory() || st.uid !== process.getuid?.() || (st.mode & 0o077) !== 0) throw new Error(`srt: ${temp} is no private folder of this user's`);
}

// The real path of a node_modules folder that exists, and of each package in it, scoped ones included, that is a link.
function linkedModules(folder: string): string[] {
  const at = real(folder);
  if (!at) return [];
  const links = (dir: string): string[] => {
    try {
      return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isSymbolicLink() ? [real(join(dir, e.name))].filter((p): p is string => p !== null) : e.isDirectory() && e.name.startsWith('@') ? links(join(dir, e.name)) : []));
    } catch { return []; }
  };
  return [at, ...links(at)];
}

// Whether file is an executable regular file.
const runs = (file: string) => { try { accessSync(file, constants.X_OK); return statSync(file).isFile(); } catch { return false; } };

// Why srt cannot wrap a worker on this Linux machine, or null. srt needs bubblewrap, socat and ripgrep on PATH, git signs with the
// system's ssh-keygen, and srt's package folder at root holds the seccomp helper for this processor, without which srt only warns
// and leaves unix sockets open. Last, bubblewrap must make an unprivileged user namespace, as srt has it do.
function linuxRefusal(root: string) {
  const bwrap = executable('bwrap');
  const missing = [bwrap ? '' : 'bwrap', executable('socat') ? '' : 'socat', executable('rg') ? '' : 'rg', runs('/usr/bin/ssh-keygen') ? '' : '/usr/bin/ssh-keygen'].filter(Boolean);
  if (!bwrap || missing.length) return `srt needs ${missing.join(', ')}, which this machine lacks: install them with sudo apt-get install bubblewrap socat ripgrep openssh-client, or your distribution's packages of those tools`;
  const arch = process.arch === 'x64' || process.arch === 'arm64' ? process.arch : null;
  const helper = arch ? join(root, 'vendor', 'seccomp', arch, 'apply-seccomp') : null;
  if (!helper || !runs(helper)) return `srt has no seccomp helper for this ${process.arch} processor in ${root}, and without one a worker opens unix sockets: install srt again with ${INSTALL}`;
  const ran = spawnSync(bwrap, ['--ro-bind', '/', '/', '--dev', '/dev', '--proc', '/proc', '--unshare-net', '--unshare-user', '--unshare-pid', '/usr/bin/true'], { env: {}, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 10_000, killSignal: 'SIGKILL' });
  if (ran.status === 0) return null;
  let restricted = false;
  try { restricted = readFileSync('/proc/sys/kernel/apparmor_restrict_unprivileged_userns', 'utf8').trim() === '1'; } catch { /* no AppArmor setting */ }
  if (restricted) return 'bubblewrap cannot make a user namespace, as AppArmor restricts them: run sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0, or grant bwrap userns in an AppArmor profile';
  const out = `${ran.stderr ?? ''}${ran.stdout ?? ''}`.trim();
  return `bubblewrap cannot make a user namespace (${ran.error?.message ?? (ran.signal ? `signal ${ran.signal}` : `exit code ${ran.status}`)})${out ? `: ${out.slice(-500)}` : ''}`;
}

// Where root lies in or holds one of folders, the first such folder.
const overlap = (root: string, folders: string[]) => folders.find((folder) => within(root, folder) || within(folder, root));

// A flow run's command step in the run's srt sandbox (watcher/flow-runner.mts runCommand): command runs with no token and no network,
// writes the worktree, which the runner then checks as a read-only step's, and the step's own home and temp folders in dir, and reads as
// a worker reads; programs: the files it runs besides command's own, whose install folders it reads too. dir: a new folder of the step's
// own, which the caller removes. Throws where srt cannot run, as check finds it.
export function srtStep(command: Command, step: { dir: string; worktree: string; programs?: string[] }): Command {
  const checked = srt.check([step.worktree, step.dir]);
  if ('refused' in checked) throw new Error(`srt: ${checked.refused}`);
  if (!checked.program) throw new Error('srt: no program');
  const dir = must(step.dir);
  prepare(dir);
  const hostHome = must(homedir());
  const reach = reachOf(command.env, [command.file, ...(step.programs ?? [])], hostHome, [dir]);
  writeSettings(dir, srtSettings({ dir, worktree: must(step.worktree), hostHome, srt: dirname(dirname(checked.program)), read: reach.read, domains: [], offline: true }));
  // srt hands the command CLAUDE_CODE_TMPDIR as its TMPDIR: the step's own temp folder, never srt's shared one.
  const env = { ...command.env, ...hostVars(command.env), PATH: [join(dir, 'bin'), ...reach.entries].join(':'), HOME: join(dir, 'home'), TMPDIR: srtTemp(dir), CLAUDE_CODE_TMPDIR: join(dir, 'tmp'), CEDARLOOM_SANDBOX: 'srt' };
  return { file: process.execPath, args: [checked.program, '--settings', join(dir, 'srt.json'), '--', must(command.file), ...command.args], env };
}

export const srt: SandboxProvider = {
  name: 'srt',
  excluded: PROTECTED,
  // srt from PATH, as its real file, dist/cli.js of its package, which no worker can change: neither it, its package folder nor any
  // node_modules folder Node.js would load a module from overlaps a folder a worker writes, srt's /tmp/claude included. Checked
  // before srt runs, then its version against the pin, then on Linux what srt needs there (linuxRefusal).
  check(writable) {
    const found = executable('srt');
    if (!found) return { refused: `srt is in no absolute folder of PATH: install it with ${INSTALL}` };
    const file = real(found);
    if (!file || basename(file) !== 'cli.js' || basename(dirname(file)) !== 'dist') return { refused: `${found} is not dist/cli.js of an installed srt package: install it with ${INSTALL}` };
    const root = dirname(dirname(file));
    const modules: string[] = [];
    for (let dir = root; ; dir = dirname(dir)) {
      modules.push(join(dir, 'node_modules'));
      if (dir === '/') break;
    }
    const shut = [...writable, '/tmp/claude', '/private/tmp/claude'];
    // Each node_modules folder by its own path and its real one, and the real folder of each package in it that is a link.
    for (const path of [file, root, ...modules, ...modules.flatMap(linkedModules)]) {
      const folder = overlap(path, shut);
      if (folder !== undefined) return { refused: `srt's ${path} overlaps ${folder}, which a worker can write: install srt outside it, as with ${INSTALL}` };
    }
    const ran = spawnSync(process.execPath, [file, '--version'], { env: {}, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 10_000, killSignal: 'SIGKILL' });
    const version = ran.status === 0 ? ran.stdout.trim() : null;
    if (version !== SRT_VERSION) return { refused: `srt --version ${version === null ? `failed (${ran.error?.message ?? (ran.signal ? `signal ${ran.signal}` : `exit code ${ran.status}`)})` : `prints ${version.slice(0, 100)}`}, and CedarLoom runs srt ${SRT_VERSION} only: ${INSTALL}` };
    if (LINUX) {
      const why = linuxRefusal(root);
      if (why) return { refused: why };
    } else if (process.platform !== 'darwin') return { refused: `srt runs workers on macOS and Linux only, and this machine runs ${process.platform}` };
    return { program: file };
  },
  // A Claude Code worker: its CLI loads the CedarLoom plugin and each other plugin from its install folder (--plugin-dir), as its private
  // CLAUDE_CONFIG_DIR has none installed. It runs on its configured tokens, gh and identity, and refuses without them, and with an srt
  // that is no longer the real file check found.
  wrap(command, job, tokens) {
    if (!job.git || !tokens?.agent.value || !Object.keys(tokens.providers).length || Object.values(tokens.providers).some((t) => !t)) throw new Error('srt: a worker needs its Claude token, a token for each of its providers, gh and git identity');
    if (!job.program || real(job.program) !== job.program) throw new Error(`srt: ${job.program ?? 'no program'} is not the real srt file the start checked`);
    const gh = must(job.git.gh);
    const dir = must(job.dir);
    const key = join(dir, 'signing', 'key');
    let file = false;
    try { file = lstatSync(key).isFile(); } catch { /* none: refused below */ }
    if (!file) throw new Error(`srt: the signing key ${key} is no file`);
    prepare(dir);
    // A GitHub App's token reaches gh and git through the job's own gh, which reads it at each call (appGh).
    const app = appGh(dir, tokens);
    const helper = app ? join(app, 'gh') : gh;
    const secrets = tokenEnv(command.env, tokens);
    if (app) writeAppGh(dir, gh, PROVIDER_ENV['github']!.token(command.env['GH_HOST'] || undefined));
    const hostHome = must(homedir());
    const reach = reachOf(command.env, [command.file, gh], hostHome, [dir]);
    const read = [must(job.plugin), must(job.scripts), ...job.plugins.map(must), ...job.read.map(must), ...outputReads(job).map((o) => o.real), ...configReads(job.configHome), ...reach.read, ...(app ? [app] : [])];
    writeSettings(dir, srtSettings({ dir, worktree: must(job.worktree), hostHome, srt: dirname(dirname(job.program)), read, domains: job.domains, port: job.port }));
    const args = [...[job.plugin, ...job.plugins].flatMap((d) => ['--plugin-dir', must(d)]), ...command.args];
    const git = gitEnv(helper, key, job.git, join(dir, 'home'));
    // The CLI runs as its real file, in its install folder: the link PATH found it by can lie in a folder the worker does not read.
    return { file: process.execPath, args: [job.program, '--settings', join(dir, 'srt.json'), '--', must(command.file), ...args], env: srtEnv(command.env, dir, reach.entries, job.configHome, git, secrets, app) };
  },
  proxied: (job) => job.domains.length === 0,
  // srt's temp folder of the job, which on Linux lies outside the job folder: only a real folder of this user's, never through a link.
  remove(dir) {
    const temp = srtTemp(dir);
    let st;
    try { st = lstatSync(temp); } catch { return; }
    if (st.isDirectory() && st.uid === process.getuid?.()) rmSync(temp, { recursive: true, force: true });
  },
  reach(env, programs, configHome) {
    const hostHome = must(homedir());
    return [...SYSTEM, ...reachOf(env, programs, hostHome).read, ...configReads(configHome)];
  },
};
