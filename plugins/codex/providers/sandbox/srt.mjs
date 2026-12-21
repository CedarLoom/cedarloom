import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { accessSync, closeSync, constants, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { posix } from "node:path";
import { executable } from "../../core/git.mjs";
import { PROVIDER_ENV } from "../../core/policy.mjs";
const { basename, dirname, isAbsolute, join, normalize } = posix;
const SRT_VERSION = "0.0.83";
const INSTALL = `npm install -g @anthropic-ai/sandbox-runtime@${SRT_VERSION}`;
const HOST_NAME = /^(?=.{1,253}$)(?:\*\.)?(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const LINUX = process.platform === "linux";
const SYSTEM = LINUX ? ["/usr", "/etc", "/bin", "/sbin", "/lib", "/lib32", "/lib64"] : ["/bin", "/sbin", "/usr", "/System", "/Library", "/opt/homebrew", "/opt/local", "/private/etc", "/private/var/db", "/private/var/select"];
const LINKS = LINUX ? [] : ["/var", "/tmp", "/etc"];
const DEVICES = LINUX ? [] : ["/dev/null", "/dev/zero", "/dev/random", "/dev/urandom", "/dev/fd"];
const SECRET_HOME = [".ssh", ".config/gh", ".config/glab-cli", ".config/tea", ".config/gt", ".config/gitea", ".config/gitea-cli", ".config/forgejo-cli", ".local/share/forgejo-cli", ".azure", ".codex", ".claude", ".gnupg", ".aws", ".kube", ".docker", ".colima", ".lima", ".rd", ".local/share/containers", ".config/containers", ...LINUX ? [".local/share/keyrings", ".password-store"] : ["Library/Keychains", "Library/Application Support/glab-cli", "Library/Application Support/tea", "Library/Application Support/gt", "Library/Application Support/gitea", "Library/Application Support/gitea-cli", "Library/Application Support/forgejo-cli", "Library/Application Support/Cyborus.forgejo-cli", ".orbstack"]];
const SECRET_PATHS = LINUX ? ["/run/docker.sock", "/var/run/docker.sock", "/run/podman", "/run/user"] : ["/private/tmp/podman", "/private/var/run/docker.sock"];
const PROTECTED = [".gitconfig", ".gitmodules", ".bashrc", ".bash_profile", ".zshrc", ".zprofile", ".profile", ".ripgreprc", ".mcp.json", ".vscode", ".idea", ".claude/commands", ".claude/agents"];
const BRIEF = ".cedarloom/brief.md";
const PIN = ".cedarloom";
const MKTEMP = `#!/bin/sh
while getopts dp:qt:u opt 2>/dev/null; do
  case $opt in p) exec /usr/bin/mktemp "$@" ;; esac
done
if [ "$OPTIND" -gt "$#" ]; then exec /usr/bin/mktemp -p "\${TMPDIR:?}" "$@"; fi
exec /usr/bin/mktemp "$@"
`;
const appFolder = (dir) => join(dir, "app");
function writeAppFile(dir, name, text, mode) {
  mkdirSync(appFolder(dir), { recursive: true, mode: 448 });
  const fresh = join(appFolder(dir), `${name}.${randomUUID()}`);
  const fd = openSync(fresh, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, mode);
  try {
    try {
      writeFileSync(fd, text);
    } finally {
      closeSync(fd);
    }
    renameSync(fresh, join(appFolder(dir), name));
  } catch (e) {
    rmSync(fresh, { force: true });
    throw e;
  }
}
const writeAppToken = (dir, token) => writeAppFile(dir, "token", token, 384);
const removeAppToken = (dir) => rmSync(appFolder(dir), { recursive: true, force: true, maxRetries: 3 });
const quoted = (s) => `'${s.replaceAll("'", `'\\''`)}'`;
const writeAppGh = (dir, path, variable) => writeAppFile(dir, "gh", `#!/bin/sh
${variable}=$(cat ${quoted(join(appFolder(dir), "token"))}) || exit 1
export ${variable}
exec ${quoted(path)} "$@"
`, 448);
function appGh(dir, tokens) {
  if (!tokens.app) return null;
  mkdirSync(appFolder(dir), { recursive: true, mode: 448 });
  return appFolder(dir);
}
const within = (path, root) => root === "/" || path === root || path.startsWith(`${root}/`);
const real = (path) => {
  try {
    return realpathSync(path);
  } catch {
    return null;
  }
};
const must = (path) => {
  const found = real(path);
  if (!found) throw new Error(`srt: ${path} does not resolve`);
  return found;
};
const srtTemp = (dir) => LINUX ? `/tmp/cedarloom-srt-${basename(dir)}` : join(dir, "srt");
function outputReads({ outputs = [], dir, worktree }) {
  const resolved = (path) => {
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
function srtSettings(l) {
  const home = join(l.dir, "home"), tmp = join(l.dir, "tmp"), signing = join(l.dir, "signing"), key = join(signing, "key");
  const write = [l.worktree, home, tmp];
  const own = LINUX ? [srtTemp(l.dir), l.srt] : [];
  const read = [...write, join(l.dir, "bin"), join(l.dir, "job.json"), join(l.dir, "settings.json"), ...own, ...l.read];
  for (const path of [...SYSTEM, ...read]) if (within(l.hostHome, path) || within(l.dir, path) || within(path, signing)) throw new Error(`srt: ${path} holds the home folder or the job folder, or lies in the signing folder, which no rule opens`);
  const bad = l.domains.find((domain) => !HOST_NAME.test(domain));
  if (bad !== void 0) throw new Error(`srt: sandboxDomains holds ${JSON.stringify(bad)}, which is no host name`);
  const open = l.domains.length === 0 && !l.offline;
  if (open && !(Number.isInteger(l.port) && l.port > 0 && l.port < 65536)) throw new Error("srt: the open network needs the port of CedarLoom's proxy");
  return {
    network: open ? { allowedDomains: [], deniedDomains: [], httpProxyPort: l.port } : { allowedDomains: [...new Set(l.domains)], deniedDomains: [], strictAllowlist: true },
    filesystem: {
      denyRead: ["/", ...SECRET_HOME.map((name) => join(l.hostHome, name)), ...SECRET_PATHS],
      allowRead: [.../* @__PURE__ */ new Set([...SYSTEM, ...LINKS, ...DEVICES, key, ...read])],
      allowWrite: write,
      denyWrite: [join(l.worktree, BRIEF), join(home, PIN), join(tmp, PIN), signing]
    },
    // On macOS gh checks TLS certificates through trustd, which srt closes without it (docs/providers/sandbox.md, Limits); an offline step
    // reaches no host, so it keeps trustd closed.
    ...LINUX || l.offline ? {} : { enableWeakerNetworkIsolation: true }
  };
}
function installOf(file) {
  const parts = file.split("/");
  const at = parts.lastIndexOf("node_modules");
  const end = at === -1 ? -1 : at + (parts[at + 1]?.startsWith("@") ? 2 : 1);
  return at !== -1 && end < parts.length - 1 ? parts.slice(0, end + 1).join("/") : dirname(file);
}
let developer;
function developerFolder() {
  if (developer) return developer;
  const found = process.platform === "darwin" ? spawnSync("/usr/bin/xcode-select", ["-p"], { env: {}, encoding: "utf8", timeout: 1e4, killSignal: "SIGKILL" }) : null;
  const dir = found?.status === 0 ? real(found.stdout.trim()) : null;
  developer = !dir || SYSTEM.some((root) => within(dir, root)) ? [] : [dir.endsWith(".app/Contents/Developer") ? dirname(dir) : dir];
  return developer;
}
function inRepository(folder, home) {
  const top = within(folder, home) ? home : "/";
  for (let at = folder; ; at = dirname(at)) {
    try {
      lstatSync(join(at, ".git"));
      return true;
    } catch {
    }
    if (at === top || at === "/") return false;
  }
}
function linkedInstalls(dir, home, out) {
  let names = [];
  try {
    names = readdirSync(dir, { withFileTypes: true }).filter((e) => e.isSymbolicLink()).map((e) => e.name);
  } catch {
    return [];
  }
  const secret = SECRET_HOME.map((name) => join(home, name));
  const file = (path) => {
    try {
      return path !== null && statSync(path).isFile();
    } catch {
      return false;
    }
  };
  return names.map((name) => real(join(dir, name))).filter(file).map(installOf).filter((install) => !SYSTEM.some((root) => within(install, root)) && !out.some((o) => within(o, install)) && !secret.some((s) => within(install, s) || within(s, install)) && !inRepository(install, home));
}
function reachOf(env, programs, home, out = []) {
  const shut = [home, ...out];
  const secret = SECRET_HOME.map((name) => join(home, name));
  const kept = (dir) => dir !== null && !shut.some((o) => within(o, dir)) && !secret.some((s) => within(dir, s) || within(s, dir));
  const entries = [...new Set((env["PATH"] ?? "").split(":").filter((entry) => entry.startsWith("/")).map(real).filter(kept))];
  const read = [...[...programs, process.execPath].map((file) => installOf(must(file))), ...developerFolder(), ...entries.filter((dir) => !SYSTEM.some((root) => within(dir, root))), ...entries.flatMap((dir) => linkedInstalls(dir, home, shut))];
  return { read: [...new Set(read)], entries };
}
const configFiles = (configHome) => {
  const at = join(configHome, "cedarloom", "cedarloom.json");
  const config = real(at);
  return config ? [{ real: config, at }, ...rulesIn(config, at)] : [];
};
const configReads = (configHome) => configFiles(configHome).map((f) => f.real);
function rulesIn(config, at) {
  let doc;
  try {
    doc = JSON.parse(readFileSync(config, "utf8"));
  } catch {
    return [];
  }
  const repos = doc?.repos && typeof doc.repos === "object" && !Array.isArray(doc.repos) ? Object.entries(doc.repos) : [];
  const named = [doc?.rules?.extra, ...repos.filter(([key]) => !key.startsWith("//")).map(([, r]) => r?.rules?.extra)];
  const found = /* @__PURE__ */ new Map();
  for (const extra of named) {
    const path = typeof extra === "string" && isAbsolute(extra) ? normalize(extra) : null;
    const file = path && path !== at ? real(path) : null;
    if (path && file && within(file, dirname(config)) && !found.has(path)) found.set(path, file);
  }
  return [...found].map(([path, file]) => ({ real: file, at: path }));
}
const gitConfig = (pairs) => ({ GIT_CONFIG_COUNT: String(pairs.length), ...Object.fromEntries(pairs.flatMap(([k, v], i) => [[`GIT_CONFIG_KEY_${i}`, k], [`GIT_CONFIG_VALUE_${i}`, v]])) });
function gitEnv(gh, host, key, git, home, keygen = "/usr/bin/ssh-keygen") {
  return {
    // No global or XDG git config: the host's sits in a folder the sandbox denies, and git stops at a config it may not read.
    GIT_CONFIG_GLOBAL: "/dev/null",
    GH_CONFIG_DIR: join(home, ".config", "gh"),
    GIT_AUTHOR_NAME: git.name,
    GIT_AUTHOR_EMAIL: git.email,
    GIT_COMMITTER_NAME: git.name,
    GIT_COMMITTER_EMAIL: git.email,
    ...gitConfig([
      ["credential.helper", ""],
      [`credential.https://${host}.helper`, `!${quoted(gh)} auth git-credential`],
      [`url.https://${host}/.insteadOf`, `git@${host}:`],
      [`url.https://${host}/.insteadOf`, `ssh://git@${host}/`],
      ["gpg.format", "ssh"],
      ["gpg.ssh.program", keygen],
      ["user.signingkey", key],
      ["commit.gpgsign", "true"],
      ["tag.gpgsign", "true"]
    ])
  };
}
const KEPT = /^(LANG|LC_[A-Z_]+|TERM|COMPOSE_PROJECT_NAME)$/;
const PROVIDER_HOSTS = new Set(Object.values(PROVIDER_ENV).flatMap((env) => [env.host, ...env.extra ?? []]));
const hostVars = (host) => Object.fromEntries(Object.entries(host).filter(([k]) => KEPT.test(k) || PROVIDER_HOSTS.has(k) && host[k]));
function tokenEnv(host, tokens) {
  const env = {};
  for (const [name, token] of Object.entries(tokens.providers)) {
    const spec = Object.hasOwn(PROVIDER_ENV, name) ? PROVIDER_ENV[name] : void 0;
    if (!spec) throw new Error(`${name} is no repository or issue provider`);
    env[spec.token(host[spec.host] || void 0)] = token;
  }
  return { ...env, [tokens.agent.env]: tokens.agent.value };
}
function srtEnv(host, dir, entries, configHome, git, tokens, app) {
  const home = join(dir, "home"), tmp = join(dir, "tmp");
  return {
    ...tokens,
    ...hostVars(host),
    PATH: [...app ? [app] : [], join(dir, "bin"), ...entries].join(":"),
    HOME: home,
    TMPDIR: srtTemp(dir),
    CLAUDE_CODE_TMPDIR: tmp,
    xcrun_db: join(tmp, "xcrun_db"),
    CLAUDE_CONFIG_DIR: join(home, ".claude"),
    XDG_CONFIG_HOME: configHome,
    NODE_USE_ENV_PROXY: "1",
    ...git,
    CEDARLOOM_SANDBOX: "srt"
  };
}
function writeSettings(dir, settings) {
  const fresh = join(dir, `srt.json.${randomUUID()}`);
  const fd = openSync(fresh, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 384);
  try {
    try {
      writeFileSync(fd, `${JSON.stringify(settings, null, 2)}
`);
    } finally {
      closeSync(fd);
    }
    renameSync(fresh, join(dir, "srt.json"));
  } catch (e) {
    rmSync(fresh, { force: true });
    throw e;
  }
}
function prepare(dir) {
  let first = true;
  try {
    mkdirSync(join(dir, "home"), { mode: 448 });
  } catch (e) {
    if (e.code !== "EEXIST") throw e;
    first = false;
  }
  if (first) for (const sub of ["home/.claude", "home/.config", "home/.config/gh"]) mkdirSync(join(dir, sub), { mode: 448 });
  for (const sub of ["tmp", "bin"]) mkdirSync(join(dir, sub), { recursive: true, mode: 448 });
  for (const sub of ["home", "tmp"]) if (!lstatSync(join(dir, sub)).isDirectory()) throw new Error(`srt: ${join(dir, sub)} is no folder: the worker replaced it`);
  writeFileSync(join(dir, "bin", "mktemp"), MKTEMP, { mode: 493 });
  const temp = srtTemp(dir);
  try {
    mkdirSync(temp, { mode: 448 });
  } catch (e) {
    if (e.code !== "EEXIST") throw e;
  }
  const st = lstatSync(temp);
  if (!st.isDirectory() || st.uid !== process.getuid?.() || (st.mode & 63) !== 0) throw new Error(`srt: ${temp} is no private folder of this user's`);
}
function linkedModules(folder) {
  const at = real(folder);
  if (!at) return [];
  const links = (dir) => {
    try {
      return readdirSync(dir, { withFileTypes: true }).flatMap((e) => e.isSymbolicLink() ? [real(join(dir, e.name))].filter((p) => p !== null) : e.isDirectory() && e.name.startsWith("@") ? links(join(dir, e.name)) : []);
    } catch {
      return [];
    }
  };
  return [at, ...links(at)];
}
const runs = (file) => {
  try {
    accessSync(file, constants.X_OK);
    return statSync(file).isFile();
  } catch {
    return false;
  }
};
function linuxRefusal(root) {
  const bwrap = executable("bwrap");
  const missing = [bwrap ? "" : "bwrap", executable("socat") ? "" : "socat", executable("rg") ? "" : "rg", runs("/usr/bin/ssh-keygen") ? "" : "/usr/bin/ssh-keygen"].filter(Boolean);
  if (!bwrap || missing.length) return `srt needs ${missing.join(", ")}, which this machine lacks: install them with sudo apt-get install bubblewrap socat ripgrep openssh-client, or your distribution's packages of those tools`;
  const arch = process.arch === "x64" || process.arch === "arm64" ? process.arch : null;
  const helper = arch ? join(root, "vendor", "seccomp", arch, "apply-seccomp") : null;
  if (!helper || !runs(helper)) return `srt has no seccomp helper for this ${process.arch} processor in ${root}, and without one a worker opens unix sockets: install srt again with ${INSTALL}`;
  const ran = spawnSync(bwrap, ["--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", "--unshare-net", "--unshare-user", "--unshare-pid", "/usr/bin/true"], { env: {}, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 1e4, killSignal: "SIGKILL" });
  if (ran.status === 0) return null;
  let restricted = false;
  try {
    restricted = readFileSync("/proc/sys/kernel/apparmor_restrict_unprivileged_userns", "utf8").trim() === "1";
  } catch {
  }
  if (restricted) return "bubblewrap cannot make a user namespace, as AppArmor restricts them: run sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0, or grant bwrap userns in an AppArmor profile";
  const out = `${ran.stderr ?? ""}${ran.stdout ?? ""}`.trim();
  return `bubblewrap cannot make a user namespace (${ran.error?.message ?? (ran.signal ? `signal ${ran.signal}` : `exit code ${ran.status}`)})${out ? `: ${out.slice(-500)}` : ""}`;
}
const overlap = (root, folders) => folders.find((folder) => within(root, folder) || within(folder, root));
function srtStep(command, step) {
  const checked = srt.check([step.worktree, step.dir]);
  if ("refused" in checked) throw new Error(`srt: ${checked.refused}`);
  if (!checked.program) throw new Error("srt: no program");
  const dir = must(step.dir);
  prepare(dir);
  const hostHome = must(homedir());
  const reach = reachOf(command.env, [command.file, ...step.programs ?? []], hostHome, [dir]);
  writeSettings(dir, srtSettings({ dir, worktree: must(step.worktree), hostHome, srt: dirname(dirname(checked.program)), read: reach.read, domains: [], offline: true }));
  const env = { ...command.env, ...hostVars(command.env), PATH: [join(dir, "bin"), ...reach.entries].join(":"), HOME: join(dir, "home"), TMPDIR: srtTemp(dir), CLAUDE_CODE_TMPDIR: join(dir, "tmp"), CEDARLOOM_SANDBOX: "srt" };
  return { file: process.execPath, args: [checked.program, "--settings", join(dir, "srt.json"), "--", must(command.file), ...command.args], env };
}
const srt = {
  name: "srt",
  excluded: PROTECTED,
  // srt from PATH, as its real file, dist/cli.js of its package, which no worker can change: neither it, its package folder nor any
  // node_modules folder Node.js would load a module from overlaps a folder a worker writes, srt's /tmp/claude included. Checked
  // before srt runs, then its version against the pin, then on Linux what srt needs there (linuxRefusal).
  check(writable) {
    const found = executable("srt");
    if (!found) return { refused: `srt is in no absolute folder of PATH: install it with ${INSTALL}` };
    const file = real(found);
    if (!file || basename(file) !== "cli.js" || basename(dirname(file)) !== "dist") return { refused: `${found} is not dist/cli.js of an installed srt package: install it with ${INSTALL}` };
    const root = dirname(dirname(file));
    const modules = [];
    for (let dir = root; ; dir = dirname(dir)) {
      modules.push(join(dir, "node_modules"));
      if (dir === "/") break;
    }
    const shut = [...writable, "/tmp/claude", "/private/tmp/claude"];
    for (const path of [file, root, ...modules, ...modules.flatMap(linkedModules)]) {
      const folder = overlap(path, shut);
      if (folder !== void 0) return { refused: `srt's ${path} overlaps ${folder}, which a worker can write: install srt outside it, as with ${INSTALL}` };
    }
    const ran = spawnSync(process.execPath, [file, "--version"], { env: {}, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 1e4, killSignal: "SIGKILL" });
    const version = ran.status === 0 ? ran.stdout.trim() : null;
    if (version !== SRT_VERSION) return { refused: `srt --version ${version === null ? `failed (${ran.error?.message ?? (ran.signal ? `signal ${ran.signal}` : `exit code ${ran.status}`)})` : `prints ${version.slice(0, 100)}`}, and CedarLoom runs srt ${SRT_VERSION} only: ${INSTALL}` };
    if (LINUX) {
      const why = linuxRefusal(root);
      if (why) return { refused: why };
    } else if (process.platform !== "darwin") return { refused: `srt runs workers on macOS and Linux only, and this machine runs ${process.platform}` };
    return { program: file };
  },
  // A Claude Code worker: its CLI loads the CedarLoom plugin and each other plugin from its install folder (--plugin-dir), as its private
  // CLAUDE_CONFIG_DIR has none installed. It runs on its configured tokens, gh and identity, and refuses without them, and with an srt
  // that is no longer the real file check found.
  wrap(command, job, tokens) {
    if (!job.git || !tokens?.agent.value || !Object.keys(tokens.providers).length || Object.values(tokens.providers).some((t) => !t)) throw new Error("srt: a worker needs its Claude token, a token for each of its providers, gh and git identity");
    if (!job.program || real(job.program) !== job.program) throw new Error(`srt: ${job.program ?? "no program"} is not the real srt file the start checked`);
    const gh = must(job.git.gh);
    const host = command.env["GH_HOST"] || "github.com";
    if (!/^[A-Za-z0-9.-]+(:\d+)?$/.test(host)) throw new Error("srt: GH_HOST is no host name");
    const dir = must(job.dir);
    const key = join(dir, "signing", "key");
    let file = false;
    try {
      file = lstatSync(key).isFile();
    } catch {
    }
    if (!file) throw new Error(`srt: the signing key ${key} is no file`);
    prepare(dir);
    const app = appGh(dir, tokens);
    const helper = app ? join(app, "gh") : gh;
    const secrets = tokenEnv(command.env, tokens);
    if (app) writeAppGh(dir, gh, PROVIDER_ENV["github"].token(command.env["GH_HOST"] || void 0));
    const hostHome = must(homedir());
    const reach = reachOf(command.env, [command.file, gh], hostHome, [dir]);
    const read = [must(job.plugin), must(job.scripts), ...job.plugins.map(must), ...job.read.map(must), ...outputReads(job).map((o) => o.real), ...configReads(job.configHome), ...reach.read, ...app ? [app] : []];
    writeSettings(dir, srtSettings({ dir, worktree: must(job.worktree), hostHome, srt: dirname(dirname(job.program)), read, domains: job.domains, port: job.port }));
    const args = [...[job.plugin, ...job.plugins].flatMap((d) => ["--plugin-dir", must(d)]), ...command.args];
    const git = gitEnv(helper, host, key, job.git, join(dir, "home"));
    return { file: process.execPath, args: [job.program, "--settings", join(dir, "srt.json"), "--", must(command.file), ...args], env: srtEnv(command.env, dir, reach.entries, job.configHome, git, secrets, app) };
  },
  proxied: (job) => job.domains.length === 0,
  // srt's temp folder of the job, which on Linux lies outside the job folder: only a real folder of this user's, never through a link.
  remove(dir) {
    const temp = srtTemp(dir);
    let st;
    try {
      st = lstatSync(temp);
    } catch {
      return;
    }
    if (st.isDirectory() && st.uid === process.getuid?.()) rmSync(temp, { recursive: true, force: true });
  },
  reach(env, programs, configHome) {
    const hostHome = must(homedir());
    return [...SYSTEM, ...reachOf(env, programs, hostHome).read, ...configReads(configHome)];
  }
};
export {
  HOST_NAME,
  appGh,
  configFiles,
  configReads,
  gitEnv,
  hostVars,
  outputReads,
  removeAppToken,
  srt,
  srtSettings,
  srtStep,
  tokenEnv,
  writeAppGh,
  writeAppToken
};
