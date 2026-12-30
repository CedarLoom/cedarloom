// The checks of the scout skill: prepares the local folder .cedarloom/scout/ in the clone's main worktree and prints, as JSON,
// its sources.md, validated, and what the checkout builds on that no source covers.
// Usage, from a clone of the repository or one of its worktrees: node scout.mjs
// Exit 0 ok, 1 refused (a bare clone, a link, tracked files, a folder git does not ignore), 2 a bad line in sources.md, 3 any other failure.

// plugins/cedarloom-skills/skills/scout/scripts/scout.mts
import { execFileSync as execFileSync3 } from "node:child_process";
import { closeSync as closeSync3, constants as constants3, fstatSync as fstatSync2, readFileSync as readFileSync3 } from "node:fs";
import { isIP } from "node:net";
import { join as join3 } from "node:path";

// plugins/cedarloom-skills/lib/git.mts
import { execFileSync, spawnSync } from "node:child_process";
import { accessSync, closeSync, constants, lstatSync, openSync, readdirSync, realpathSync, statSync } from "node:fs";
import { delimiter, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

// packages/shared/src/child.mts
var REPO_VARS = /^GIT_(DIR|WORK_TREE|COMMON_DIR|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|NAMESPACE|PREFIX)$/i;
var REPOSITORY_VARS = { gh: "GH_REPO", glab: "GITLAB_REPO" };
var ELSEWHERE = new Set(Object.values(REPOSITORY_VARS));

// plugins/cedarloom-skills/lib/git.mts
function openNoFollow(path, flags, mode) {
  const refuseLink = () => {
    if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) throw Object.assign(new Error(`ELOOP: ${path} is a link`), { code: "ELOOP" });
  };
  refuseLink();
  const fd = openSync(path, flags | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0), mode);
  try {
    refuseLink();
  } catch (e) {
    closeSync(fd);
    throw e;
  }
  return fd;
}
var SYSTEM_GIT_PATHS = [
  "/Library/Developer/CommandLineTools/usr/bin/git",
  "/Applications/Xcode.app/Contents/Developer/usr/bin/git",
  "/usr/bin/git",
  "/usr/local/bin/git",
  "/opt/homebrew/bin/git",
  join(process.env["ProgramFiles"] ?? "C:\\Program Files", "Git", "cmd", "git.exe"),
  join(process.env["LOCALAPPDATA"] ?? "", "Programs", "Git", "cmd", "git.exe")
];
var GIT = SYSTEM_GIT_PATHS.find((p) => resolve(p) === p && Boolean(statSync(p, { throwIfNoEntry: false })?.isFile()));
var CONFIG_VARS = /^GIT_CONFIG_(PARAMETERS|COUNT|KEY_\d+|VALUE_\d+)$/i;
function gitEnv(env = process.env) {
  const fromHook = Object.keys(env).some((k) => REPO_VARS.test(k));
  const filtered = {};
  for (const [k, v] of Object.entries(env)) {
    if (REPO_VARS.test(k)) continue;
    if (fromHook && CONFIG_VARS.test(k)) continue;
    filtered[k] = v;
  }
  filtered["GIT_TERMINAL_PROMPT"] = "0";
  return filtered;
}
var NO_FSMONITOR = ["-c", "core.fsmonitor=false"];
function gitOptions(env = process.env, timeout = 6e4) {
  return { env: gitEnv(env), windowsHide: true, timeout, killSignal: "SIGKILL" };
}
function gitArgs(root, args, gitBin = GIT) {
  if (!gitBin) throw new Error("git is not in the macOS developer tools, /usr/bin, /usr/local/bin, /opt/homebrew/bin, Program Files or the Programs folder of %LOCALAPPDATA%");
  return [gitBin, [...NO_FSMONITOR, "-C", root, ...args]];
}
function trackedAt(root, base, gitBin = GIT) {
  const [bin, prefixArgs] = gitArgs(root, [], gitBin);
  const real = realpathSync.native(root);
  const names = (rel) => {
    try {
      return [rel, relative(real, realpathSync.native(join(root, rel))).split(sep).join("/")];
    } catch (e) {
      const { code } = e;
      if (code === "ENOENT" || code === "ENOTDIR") return [rel];
      throw e;
    }
  };
  const parts = base.split("/").filter(Boolean);
  if (!parts.length) return void 0;
  const above = parts.slice(0, -1).flatMap((_, i) => names(parts.slice(0, i + 1).join("/"))).map((p) => p.toLowerCase());
  const bases = names(parts.join("/")).map((p) => p.toLowerCase());
  const tracked = execFileSync(
    bin,
    [...prefixArgs, "--no-literal-pathspecs", "--icase-pathspecs", "ls-files", "-z", "--", .../* @__PURE__ */ new Set([...above, ...bases])],
    { ...gitOptions(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1 << 26 }
  ).split("\0");
  return tracked.find((p) => {
    if (!p) return false;
    const lower = p.toLowerCase();
    return above.includes(lower) || bases.some((b) => lower === b || lower.startsWith(`${b}/`));
  });
}

// packages/shared/src/help.mts
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
function help(url, args, more = "") {
  if (args[0] !== "--help") return false;
  const lines = readFileSync(fileURLToPath(url), "utf8").split(/\r?\n/);
  const head = lines.slice(lines[0]?.startsWith("#!") ? 1 : 0);
  const end = head.findIndex((line) => !line.startsWith("//"));
  const comment = head.slice(0, end < 0 ? head.length : end).map((line) => line.replace(/^\/\/ ?/, ""));
  process.stdout.write(`${[...comment, more].filter(Boolean).join("\n")}
`);
  return true;
}

// plugins/cedarloom-skills/lib/main.mts
import { realpathSync as realpathSync2 } from "node:fs";
import { fileURLToPath as fileURLToPath2 } from "node:url";
function isMain(url) {
  if (!process.argv[1]) return false;
  try {
    return realpathSync2(process.argv[1]) === realpathSync2(fileURLToPath2(url));
  } catch {
    return false;
  }
}

// plugins/cedarloom-skills/lib/local-folder.mts
import { execFileSync as execFileSync2, spawnSync as spawnSync2 } from "node:child_process";
import { appendFileSync, closeSync as closeSync2, constants as constants2, fstatSync, lstatSync as lstatSync2, mkdirSync, readdirSync as readdirSync2, readFileSync as readFileSync2 } from "node:fs";
import { dirname as dirname2, join as join2, resolve as resolve2 } from "node:path";
var Refused = class extends Error {
};
function baseParts(base) {
  if (!base || base.startsWith("/") || base.endsWith("/") || base.includes("\\")) {
    throw new Error(`invalid local folder path: ${base}`);
  }
  const parts = base.split("/");
  if (parts.some((p) => !p || p === "." || p === "..")) {
    throw new Error(`invalid local folder path: ${base}`);
  }
  return parts;
}
function isLink(path) {
  try {
    return lstatSync2(path).isSymbolicLink();
  } catch (e) {
    if (e.code === "ENOENT") return false;
    throw e;
  }
}
function listDir(dir) {
  try {
    return readdirSync2(dir).sort();
  } catch (e) {
    if (e.code === "ENOENT") return [];
    throw e;
  }
}
function refusePathLinks(root, base) {
  const parts = baseParts(base);
  for (let i = 1; i <= parts.length; i++) {
    const rel = parts.slice(0, i).join("/");
    if (isLink(join2(root, rel))) throw new Refused(`${rel} is a link`);
  }
}
function git(root, args, gitBin) {
  return execFileSync2(...gitArgs(root, args, gitBin), {
    ...gitOptions(),
    encoding: "utf8",
    maxBuffer: 1 << 26,
    stdio: ["ignore", "pipe", "pipe"]
  }).trim();
}
function allIgnored(root, paths, gitBin) {
  const unique = [...new Set(paths)];
  if (!unique.length) return false;
  if (unique.some((p) => !p || p.includes("\0"))) throw new Error("invalid ignore check path");
  const check = spawnSync2(
    ...gitArgs(root, ["--no-literal-pathspecs", "check-ignore", "--stdin", "-z"], gitBin),
    { ...gitOptions(), input: `${unique.join("\0")}\0`, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] }
  );
  if (check.status !== 0 && check.status !== 1) {
    const detail = check.error?.message ?? (check.stderr.trim() || `exit ${String(check.status ?? check.signal)}`);
    throw new Error(`git check-ignore failed: ${detail}`);
  }
  return check.stdout.split("\0").filter(Boolean).length === unique.length;
}
function refuseSharedFolder(root, base, gitBin = GIT) {
  refusePathLinks(root, base);
  const dir = join2(root, base);
  for (const name of listDir(dir)) {
    if (isLink(join2(dir, name))) throw new Refused(`${base}/${name} is a link`);
  }
  const hit = trackedAt(root, base, gitBin);
  if (hit) throw new Refused(`${hit} is tracked`);
}
function excludeLocalFolder(root, base, paths = [base], gitBin = GIT) {
  baseParts(base);
  const targets = paths.length ? paths : [base];
  if (allIgnored(root, targets, gitBin)) return false;
  const exclude = resolve2(root, git(root, ["rev-parse", "--git-path", "info/exclude"], gitBin));
  mkdirSync(dirname2(exclude), { recursive: true });
  const fd = openNoFollow(exclude, constants2.O_RDWR | constants2.O_APPEND | constants2.O_CREAT, 420);
  let added = false;
  try {
    if (!fstatSync(fd).isFile()) throw new Refused(`${exclude} is no regular file`);
    const text = readFileSync2(fd, "utf8");
    added = !text.split(/\r?\n/).includes(`${base}/`);
    if (added) appendFileSync(fd, `${text && !text.endsWith("\n") ? "\n" : ""}${base}/
`);
  } finally {
    closeSync2(fd);
  }
  if (!allIgnored(root, targets, gitBin)) {
    throw new Refused(`git does not ignore ${base}/ even with the line in info/exclude: a .gitignore rule keeps it`);
  }
  return added;
}
function prepareLocalFolder(root, base, options = {}) {
  const { paths, gitBin = GIT } = options;
  refuseSharedFolder(root, base, gitBin);
  const dir = join2(root, base);
  if (!paths?.length) {
    mkdirSync(dir, { recursive: true, mode: 448 });
    refusePathLinks(root, base);
    const excluded2 = excludeLocalFolder(root, base, [base], gitBin);
    return { dir, excluded: excluded2 };
  }
  const excluded = excludeLocalFolder(root, base, paths, gitBin);
  mkdirSync(dir, { recursive: true, mode: 448 });
  refusePathLinks(root, base);
  return { dir, excluded };
}

// plugins/cedarloom-skills/skills/scout/scripts/scout.mts
var BadInput = class extends Error {
};
var BASE = ".cedarloom/scout";
var ID = /^[a-z0-9][a-z0-9-]*$/;
var REPO = /^(?!\.{1,2}\/)[A-Za-z0-9_.-]+\/(?!\.{1,2}$)[A-Za-z0-9_.-]+$/;
var FILE = /^[A-Za-z0-9_-][A-Za-z0-9_.-]*(\/[A-Za-z0-9_-][A-Za-z0-9_.-]*)*$/;
var LINE = /^- `([^`]+)` (required|proposed): (.+), (\S.*)$/;
var git2 = (root, ...args) => execFileSync3(...gitArgs(root, args), { ...gitOptions(), encoding: "utf8", maxBuffer: 1 << 26, stdio: ["ignore", "pipe", "pipe"] }).trim();
function prepare(root) {
  return prepareLocalFolder(root, BASE).dir;
}
function pageUrl(text) {
  let url;
  try {
    url = new URL(text);
  } catch {
    return void 0;
  }
  const host = url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (url.protocol !== "https:" || url.username || url.password || isIP(host) || !host.includes(".") || /(^|\.)(localhost|local|internal)$/i.test(host)) return void 0;
  return url.href;
}
function parseSources(text) {
  const result = { sources: [], watch: [], skipped: [] };
  const ids = /* @__PURE__ */ new Set();
  let section = "";
  text.split(/\r?\n/).forEach((line, i) => {
    const heading = /^## (.+)$/.exec(line);
    if (heading) {
      section = (heading[1] ?? "").trim();
      return;
    }
    if (!line.startsWith("- ")) return;
    if (section === "Watch list") {
      result.watch.push(line.slice(2).trim());
      return;
    }
    if (section === "Skipped") {
      result.skipped.push(line.slice(2).trim());
      return;
    }
    if (section !== "Sources") return;
    const bad = (why) => new BadInput(`sources.md:${i + 1}: ${why}: ${line}`);
    const m = LINE.exec(line);
    if (!m) throw bad('not a "- `<id>` required|proposed: <name>, <where>" line');
    const [, id = "", marker, name = "", where = ""] = m;
    if (!ID.test(id) || ids.has(id)) throw bad(ids.has(id) ? "a second line with this id" : "an id of lowercase letters, digits and dashes only");
    ids.add(id);
    const required = marker === "required";
    const [, releases] = /^`([^`]+)` releases$/.exec(where) ?? [];
    const [, repo, path] = /^`([^`]+)` `([^`]+)`$/.exec(where) ?? [];
    if (releases !== void 0) {
      if (!REPO.test(releases)) throw bad("not an owner/repo");
      result.sources.push({ id, required, name, releases });
    } else if (repo !== void 0 && path !== void 0) {
      if (!REPO.test(repo) || !FILE.test(path)) throw bad("not an owner/repo and a plain file path");
      result.sources.push({ id, required, name, repo, file: path });
    } else {
      const url = pageUrl(where);
      if (!url) throw bad("not `owner/repo` releases, `owner/repo` `<path>` or a public https URL");
      result.sources.push({ id, required, name, url });
    }
  });
  return result;
}
var PROGRAM_CALL = /(?<![\w.:])([\w.:]+)\(\s*(?:\[\s*)?(['"`])([^'"`\s]+)\2/g;
var SPAWNS = /^(spawn|spawnsync|exec|execsync|execfile|execfilesync|execa|execasync|run|sh|program|programof|which|onpath|popen|call|check_call|check_output|command)$|(^|::)command::new$/i;
function classify(path) {
  if (/(^|\/)(tests?|__tests__|fixtures?)\//.test(path) || /[._-](test|spec)\.[^.]+$/.test(path)) return void 0;
  const base = path.split("/").pop() ?? "";
  const manifest = base === "package.json" ? "package" : /^requirements.*\.txt$/.test(base) ? "requirements" : base === "pyproject.toml" ? "pyproject" : base === "go.mod" ? "gomod" : base === "Cargo.toml" ? "cargo" : base === "Gemfile" ? "gemfile" : /\.ya?ml$/.test(base) && (/(^|\/)\.github\//.test(path) || /^action\.ya?ml$/.test(base)) ? "action" : void 0;
  const content = /^(Dockerfile|Containerfile)(\..+)?$|\.(Dockerfile|dockerfile|Containerfile)$/.test(base) ? "dockerfile" : /^\.?devcontainer\.json$/.test(base) ? "devcontainer" : /^(docker-)?compose.*\.ya?ml$/.test(base) ? "compose" : /\.([cm]?[jt]s|[jt]sx|py|go|rs|rb)$/.test(base) ? "source" : void 0;
  return manifest || content ? [manifest, content] : void 0;
}
function items(path, text) {
  const match = classify(path);
  if (!match) return [];
  const [manifest, content] = match;
  const out = [];
  text = text.replace(/^\uFEFF/, "");
  const add = (kind, name) => {
    if (name && /^@?[\w.+:-]+(\/[\w.+:-]+)*$/.test(name)) out.push({ kind, name, file: path });
  };
  const all = (re) => [...text.matchAll(re)].map((m) => m[1]);
  if (manifest === "package") {
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      return out;
    }
    const object = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
    for (const key of ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]) {
      const deps = object(json) ? json[key] : void 0;
      if (object(deps)) {
        for (const name of Object.keys(deps)) if (!name.startsWith("@types/")) add("dependency", name);
      }
    }
  } else if (manifest === "requirements") {
    for (const line of text.split("\n")) if (!line.includes("://")) add("dependency", /^([A-Za-z0-9][\w.-]*)/.exec(line)?.[1]);
  } else if (manifest === "pyproject") {
    const open = /^dependencies\s*=\s*\[/m.exec(text);
    const close = /([\s\S]*?)\]\s*(#.*)?$/my;
    close.lastIndex = open ? open.index + open[0].length : text.length + 1;
    const deps = (close.exec(text)?.[1] ?? "").replace(/#.*/g, "");
    for (const m of deps.matchAll(/(?:^|[,\n])[^\S\n]*["']([A-Za-z0-9][\w.-]*)/g)) add("dependency", m[1]);
  } else if (manifest === "gomod") {
    for (const line of text.split("\n")) if (!line.includes("// indirect")) add("dependency", /^\s*(?:require\s+)?([^\s.]+\.[^\s/]+\/\S+)\s+v\S+/.exec(line)?.[1]);
  } else if (manifest === "cargo") {
    let deps = false;
    for (const line of text.split("\n")) {
      const header = /^\s*\[([^\]]+)\]/.exec(line)?.[1];
      if (header !== void 0) {
        deps = /(^|\.)(dev-|build-)?dependencies$/.test(header);
        add("dependency", /(?:^|\.)(?:dev-|build-)?dependencies\.([\w-]+)$/.exec(header)?.[1]);
      } else if (deps) add("dependency", /^([\w-]+)\s*=/.exec(line)?.[1]);
    }
  } else if (manifest === "gemfile") {
    for (const name of all(/^[ \t]*gem\s+['"]([^'"]+)['"]/gm)) add("dependency", name);
  } else if (manifest === "action") {
    for (const uses of all(/^[ \t]*(?:-[ \t]*)?uses:\s*['"]?([^'"\s@#]+)@/gm)) if (!uses?.startsWith("./") && !uses?.startsWith("docker://")) add("action", uses?.split("/").slice(0, 2).join("/"));
  }
  if (content === "dockerfile") {
    const stages = /* @__PURE__ */ new Set();
    for (const m of text.matchAll(/^[ \t]*FROM\s+(?:--\S+\s+)*(\S+)(?:\s+AS\s+(\S+))?/gim)) {
      if (m[1] && m[1] !== "scratch" && !stages.has(m[1].toLowerCase())) add("image", image(m[1]));
      if (m[2]) stages.add(m[2].toLowerCase());
    }
  } else if (content === "devcontainer") {
    add("image", image(/"image"\s*:\s*"([^"]+)"/.exec(text)?.[1]));
  } else if (content === "compose") {
    for (const name of all(/^[ \t]*image:\s*['"]?([^'"\s#]+)/gm)) add("image", image(name));
  } else if (content === "source") {
    for (const m of text.matchAll(PROGRAM_CALL)) {
      const [, callee = "", , arg = ""] = m;
      if (SPAWNS.test(callee.split(".").pop() ?? "") && /^([A-Za-z][\w.+-]*|\/[\w./+-]+)$/.test(arg)) add("program", arg.split("/").pop());
    }
  }
  return out;
}
var image = (ref) => ref?.replace(/@[\s\S]*$/, "").replace(/:[^/:]*$/, "");
var KIND = /-(releases|changelog|docs|blog|news)$/;
function covers(sources) {
  const ids = new Set(sources.flatMap((s) => [s.id, s.id.replace(KIND, "")]));
  const repos = sources.flatMap((s) => "releases" in s ? [s.releases] : "repo" in s ? [s.repo] : []).map((r) => r.toLowerCase());
  const names = new Set(repos.map((r) => r.split("/")[1]));
  return (name) => {
    const n = name.toLowerCase().replace(/\/v\d+$/, "");
    const parts = n.split("/");
    const scope = n.startsWith("@") ? parts[0]?.slice(1) : void 0;
    return ids.has((parts.at(-1) ?? "").replace(/[_.]/g, "-")) || repos.includes(n) || repos.includes(parts.slice(-2).join("/")) || parts.length === 1 && names.has(n) || scope !== void 0 && (names.has(scope) || ids.has(scope));
  };
}
function missing(checkout, files, { sources, skipped }) {
  const covered = covers(sources);
  const skip = new Set(skipped.map((s) => s.toLowerCase()));
  const seen = /* @__PURE__ */ new Set();
  const out = [];
  for (const file of files) {
    if (!classify(file)) continue;
    let fd;
    try {
      fd = openNoFollow(join3(checkout, file), constants3.O_RDONLY);
    } catch (e) {
      if (["ELOOP", "ENOENT", "EISDIR"].includes(e.code ?? "")) continue;
      throw e;
    }
    let text;
    try {
      const stat = fstatSync2(fd);
      if (stat.isFile() && stat.size <= 1 << 20) text = readFileSync3(fd, "utf8");
    } finally {
      closeSync3(fd);
    }
    for (const item of text === void 0 ? [] : items(file, text)) {
      const id = `${item.kind} ${item.name}`;
      if (seen.has(id) || skip.has(item.name.toLowerCase()) || covered(item.name)) continue;
      seen.add(id);
      out.push(item);
    }
  }
  return out;
}
function mainWorktree(cwd) {
  const [first = "", ...attributes] = git2(cwd, "worktree", "list", "--porcelain", "-z").split("\0\0")[0]?.split("\0") ?? [];
  if (attributes.includes("bare")) throw new Refused("the clone is bare: run the scout in a clone with a main worktree");
  return first.replace(/^worktree /, "");
}
function run(cwd) {
  const folder = prepare(mainWorktree(cwd));
  const checkout = git2(cwd, "rev-parse", "--show-toplevel");
  const file = join3(folder, "sources.md");
  let fd;
  try {
    fd = openNoFollow(file, constants3.O_RDONLY);
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  let parsed = { sources: [], watch: [], skipped: [] };
  if (fd !== void 0) {
    try {
      if (!fstatSync2(fd).isFile()) throw new Error(`${BASE}/sources.md is no regular file`);
      parsed = parseSources(readFileSync3(fd, "utf8"));
    } finally {
      closeSync3(fd);
    }
  }
  return JSON.stringify({ folder, ...parsed, missing: missing(checkout, git2(checkout, "ls-files", "-z").split("\0").filter(Boolean), parsed) }, null, 2);
}
if (isMain(import.meta.url) && !help(import.meta.url, process.argv.slice(2))) {
  try {
    console.log(run(process.cwd()));
  } catch (e) {
    console.error(e.message.split("\n")[0]);
    process.exitCode = e instanceof Refused ? 1 : e instanceof BadInput ? 2 : 3;
  }
}
export {
  BadInput,
  Refused,
  items,
  parseSources,
  prepare,
  run
};
