#!/usr/bin/env node
// The maintain pass's local knowledge base in .cedarloom/knowledge/ (knowledge.md): `read` sorts the stored entries into reuse and re-check, `write` stores new ones and drops those whose proof file or folder is gone.
// Usage, from the repository: node knowledge.mjs read | node knowledge.mjs write < entries.json
// read prints { reuse, recheck, ignored }; write takes { <kind>: [entry, ...] } on stdin and prints { written, dropped, removed, excluded }. Exit 0 ok, 1 refused (a link in the base's path or directly inside it, a tracked base, a base git does not ignore), 2 bad input, 3 any other failure (git, the file system).


// plugins/cedarloom-skills/skills/maintain/scripts/knowledge.mts
import { execFileSync as execFileSync3 } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, closeSync as closeSync4, constants as constants4, fstatSync as fstatSync3, lstatSync as lstatSync3, readFileSync as readFileSync3, realpathSync as realpathSync2 } from "node:fs";
import { dirname as dirname3, join as join3, posix, sep as sep2 } from "node:path";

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

// packages/shared/src/atomic-write.mts
import { randomUUID } from "node:crypto";
import { closeSync as closeSync3, constants as constants3, fchmodSync, fstatSync as fstatSync2, fsyncSync, openSync as openSync2, renameSync, rmSync, writeFileSync } from "node:fs";
function writeFileAtomic(file, data, { mode = 384, beforeRename } = {}) {
  const tmp = `${file}.${process.pid}.${randomUUID()}.tmp`;
  const fd = openSync2(tmp, constants3.O_WRONLY | constants3.O_CREAT | constants3.O_EXCL | (constants3.O_NOFOLLOW ?? 0) | (constants3.O_NONBLOCK ?? 0), mode);
  let renamed = false;
  try {
    let stat;
    try {
      stat = fstatSync2(fd);
      if (!stat.isFile()) throw new Error(`${tmp}: not a regular file`);
      fchmodSync(fd, mode);
      writeFileSync(fd, data);
      fsyncSync(fd);
    } finally {
      closeSync3(fd);
    }
    beforeRename?.(stat);
    renameSync(tmp, file);
    renamed = true;
  } finally {
    if (!renamed) rmSync(tmp, { force: true });
  }
}

// packages/shared/src/is-object.mts
var isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);

// plugins/cedarloom-skills/skills/maintain/scripts/knowledge.mts
var KINDS = ["verdicts", "tests", "architecture", "tools", "questions", "coverage", "baseline"];
var VERDICTS = ["open", "approved", "fixed", "kept", "rejected", "issue"];
var REPO_WIDE = ["cleanup", "architecture", "dependencies"];
var BASE = ".cedarloom/knowledge";
var MAX_BYTES = 1024 * 1024;
var MAX_ENTRIES = 500;
var REJECTED_DAYS = 30;
var DAY_MS = 24 * 60 * 60 * 1e3;
var OBJECT = /^[0-9a-f]{40}([0-9a-f]{24})?$/;
var SHA256 = /^[0-9a-f]{64}$/;
var DATE = /^\d{4}-\d{2}-\d{2}$/;
var BadInput = class extends Error {
};
var git2 = (root, ...args) => execFileSync3(...gitArgs(root, args), { ...gitOptions(), encoding: "utf8", maxBuffer: 1 << 26, stdio: ["ignore", "pipe", "pipe"] }).trim();
var sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
function readRegular(path, maxBytes = Infinity) {
  let fd;
  try {
    fd = openNoFollow(path, constants4.O_RDONLY);
  } catch (e) {
    const { code } = e;
    if (code === "ENOENT" || code === "ENOTDIR") return { missing: true };
    if (code === "ELOOP") return { other: true };
    throw e;
  }
  try {
    const stat = fstatSync3(fd);
    if (!stat.isFile()) return { other: true };
    if (stat.size > maxBytes) return { large: true };
    return { bytes: readFileSync3(fd) };
  } finally {
    closeSync4(fd);
  }
}
function proofPath(root, p) {
  const path = join3(root, p);
  let folder;
  try {
    folder = realpathSync2(dirname3(path));
  } catch (e) {
    const { code } = e;
    if (code === "ENOENT" || code === "ENOTDIR") return null;
    throw e;
  }
  const top = realpathSync2(root);
  return folder === top || folder.startsWith(top + sep2) ? path : null;
}
function readProof(root, p) {
  const path = proofPath(root, p);
  return path ? readRegular(path) : { missing: true };
}
var TREE_BATCH = 32e3;
function headTrees(root, dirs) {
  const map = /* @__PURE__ */ new Map();
  for (let start = 0; start < dirs.length; ) {
    let end = start;
    for (let size = 0; end < dirs.length && (end === start || size + dirs[end].length + 1 <= TREE_BATCH); end++) size += dirs[end].length + 1;
    const out = git2(root, "--literal-pathspecs", "ls-tree", "-d", "-t", "-z", "HEAD", "--", ...dirs.slice(start, end));
    for (const line of out.split("\0")) {
      if (!line) continue;
      const tab = line.indexOf("	");
      const obj = tab >= 0 ? line.slice(0, tab).split(" ")[2] : void 0;
      if (tab >= 0 && obj) map.set(line.slice(tab + 1), obj);
    }
    start = end;
  }
  return map;
}
var clean = (root) => git2(root, "--no-literal-pathspecs", "--no-optional-locks", "status", "--porcelain", "--untracked-files=all", "--", ".", `:(exclude)${BASE}`) === "";
var nonEmpty = (v) => typeof v === "string" && v.trim() !== "";
var insidePath = (p) => nonEmpty(p) && p !== "." && !p.startsWith("/") && !p.endsWith("/") && !p.includes("\\") && !p.split("/").includes("..") && posix.normalize(p) === p;
function verdictProblem(e) {
  if (!nonEmpty(e.part) || !nonEmpty(e.file) || !nonEmpty(e.name)) return "a verdict needs part, file and name";
  if (!VERDICTS.includes(e.verdict)) return `verdict must be one of ${VERDICTS.join(", ")}`;
  if (e.verdict === "kept" && (!nonEmpty(e.reason) || !nonEmpty(e.revisit))) return "a kept verdict needs reason and revisit";
  if (e.verdict === "issue" && !(Number.isInteger(e.issue) && e.issue > 0)) return "an issue verdict needs the issue number";
  return "";
}
function storedProblem(kind, e) {
  if (!isObject(e) || !nonEmpty(e.id)) return "no id";
  if (!OBJECT.test(e.commit ?? "") || !DATE.test(e.date ?? "")) return "no commit or date";
  if (e.tree === void 0 && !(isObject(e.files) && Object.keys(e.files).length) && !(isObject(e.dirs) && Object.keys(e.dirs).length)) return "neither files, dirs nor tree";
  if (e.files !== void 0 && !(isObject(e.files) && Object.entries(e.files).every(([p, h]) => insidePath(p) && typeof h === "string" && SHA256.test(h)))) return "files is not path to sha256";
  if (e.dirs !== void 0 && !(isObject(e.dirs) && Object.entries(e.dirs).every(([p, t]) => insidePath(p) && typeof t === "string" && OBJECT.test(t)))) return "dirs is not path to tree object";
  if (e.tree !== void 0 && !OBJECT.test(e.tree)) return "tree is no object name";
  if (kind === "coverage" && e.tree === void 0 && Array.isArray(e.categories) && e.categories.some((c) => typeof c === "string" && REPO_WIDE.includes(c))) return `${REPO_WIDE.join(", ")} need tree`;
  return kind === "verdicts" ? verdictProblem(e) : "";
}
function load(root, kind) {
  const file = readRegular(join3(root, BASE, `${kind}.json`), MAX_BYTES);
  if ("missing" in file) return { entries: [] };
  if ("other" in file) return { ignored: `${kind}.json is no regular file` };
  if ("large" in file) return { ignored: `${kind}.json is larger than 1 MiB` };
  let data;
  try {
    data = JSON.parse(file.bytes.toString("utf8"));
  } catch {
    return { ignored: `${kind}.json does not parse` };
  }
  if (!isObject(data) || !Array.isArray(data["entries"])) return { ignored: `${kind}.json has no entries list` };
  return { entries: data["entries"] };
}
function proofHash(root, p, hashes) {
  const cached = hashes.get(p);
  if (cached !== void 0) return cached;
  const file = readProof(root, p);
  const hash = "bytes" in file ? sha256(file.bytes) : null;
  hashes.set(p, hash);
  return hash;
}
function stalenessBeforeDirs(root, kind, e, tree, isClean, now, hashes) {
  const problem = storedProblem(kind, e);
  if (problem) return `invalid: ${problem}`;
  if (kind === "baseline") return "";
  if (e.verdict === "rejected" && now.getTime() - Date.parse(e.date ?? "") > REJECTED_DAYS * DAY_MS) return `rejected more than ${REJECTED_DAYS} days ago`;
  if (e.tree !== void 0 && e.tree !== tree) return "the tree changed";
  if (e.tree !== void 0 && !isClean) return "the working tree differs from HEAD";
  for (const [p, hash] of Object.entries(e.files ?? {})) {
    const actual = proofHash(root, p, hashes);
    if (actual === null) return `${p} is missing or no regular file`;
    if (actual !== hash) return `${p} changed`;
  }
  if (e.dirs !== void 0 && !isClean) return "the working tree differs from HEAD";
  return "";
}
function dirStaleness(e, trees) {
  for (const [p, object] of Object.entries(e.dirs ?? {})) {
    if (!trees.has(p)) return `${p} is no folder at HEAD`;
    if (trees.get(p) !== object) return `${p} changed`;
  }
  return "";
}
function readBase(root, now) {
  refuseSharedFolder(root, BASE);
  const tree = git2(root, "rev-parse", "HEAD^{tree}");
  const isClean = clean(root);
  const out = { reuse: {}, recheck: {}, ignored: [] };
  const hashes = /* @__PURE__ */ new Map();
  const dirs = /* @__PURE__ */ new Set();
  const loaded = [];
  for (const kind of KINDS) {
    const { entries, ignored } = load(root, kind);
    if (ignored) {
      out.ignored.push(ignored);
      continue;
    }
    const checked = (entries ?? []).map((entry) => ({ entry, why: stalenessBeforeDirs(root, kind, entry, tree, isClean, now, hashes) }));
    loaded.push({ kind, checked });
    if (kind === "baseline") continue;
    for (const { entry, why } of checked) {
      if (!why && entry.dirs !== void 0) for (const p of Object.keys(entry.dirs)) dirs.add(p);
    }
  }
  const trees = headTrees(root, [...dirs]);
  for (const { kind, checked } of loaded) {
    const reuse = [];
    const recheck = [];
    out.reuse[kind] = reuse;
    out.recheck[kind] = recheck;
    for (const { entry, why } of checked) {
      const reason = why || (kind === "baseline" ? "" : dirStaleness(entry, trees));
      if (reason) recheck.push({ id: isObject(entry) && nonEmpty(entry.id) ? entry.id : null, why: reason });
      else reuse.push(entry);
    }
  }
  return out;
}
var proofGone = (root, e, trees) => isObject(e.dirs) && Object.keys(e.dirs).some((p) => insidePath(p) && !trees.has(p)) || isObject(e.files) && Object.keys(e.files).some((p) => {
  if (!insidePath(p)) return false;
  const path = proofPath(root, p);
  if (!path) return true;
  try {
    lstatSync3(path);
    return false;
  } catch (err) {
    const { code } = err;
    if (code === "ENOENT" || code === "ENOTDIR") return true;
    throw err;
  }
});
function stored(root, kind, e, context) {
  if (!isObject(e) || !nonEmpty(e.id)) throw new BadInput(`${kind}: an entry has no id`);
  const where = `${kind} ${e.id}`;
  if (e.files !== void 0 && !(Array.isArray(e.files) && e.files.every(insidePath))) throw new BadInput(`${where}: files must list paths inside the repository`);
  if (e.dirs !== void 0 && !(Array.isArray(e.dirs) && e.dirs.every(insidePath))) throw new BadInput(`${where}: dirs must list folders inside the repository, without a trailing /; the whole repository is tree`);
  if (e.tree !== void 0 && e.tree !== true) throw new BadInput(`${where}: tree must be true or left out`);
  if (!e.files?.length && !e.dirs?.length && e.tree !== true) throw new BadInput(`${where}: needs files, dirs or tree, else nothing shows it is still current`);
  if ((e.tree === true || e.dirs?.length) && !context.isClean) throw new BadInput(`${where}: tree and dirs need a working tree that matches HEAD; commit or stash the changes, or give files`);
  if (kind === "baseline" && e.tree !== true) throw new BadInput(`${where}: a baseline needs tree, the state it measured`);
  const files = e.files?.length ? Object.fromEntries(e.files.map((p) => {
    const file = readProof(root, p);
    if (!("bytes" in file)) throw new BadInput(`${where}: ${p} is no regular file`);
    return [p, sha256(file.bytes)];
  })) : void 0;
  const trees = headTrees(root, e.dirs ?? []);
  const dirs = e.dirs?.length ? Object.fromEntries(e.dirs.map((p) => {
    const obj = trees.get(p);
    if (obj === void 0) throw new BadInput(`${where}: ${p} is no folder at HEAD`);
    return [p, obj];
  })) : void 0;
  const entry = { ...e, commit: context.commit, date: context.date };
  delete entry.files;
  delete entry.dirs;
  delete entry.tree;
  if (files) entry.files = files;
  if (dirs) entry.dirs = dirs;
  if (e.tree === true) entry.tree = context.tree;
  const problem = storedProblem(kind, entry);
  if (problem) throw new BadInput(`${where}: ${problem}`);
  if (FRAME + entryBytes(entry) > MAX_BYTES) throw new BadInput(`${where}: larger than the 1 MiB a file may hold`);
  return entry;
}
var serialized = (entries) => `${JSON.stringify({ entries }, null, 2)}
`;
var entryBytes = (e) => Buffer.byteLength(JSON.stringify(e, null, 2).replace(/^/gm, "    ")) + 2;
var FRAME = Buffer.byteLength(serialized([0])) - entryBytes(0);
function capped(entries) {
  const oldestFirst = entries.map((e, i) => [String(e.date), i]).sort(([a, i], [b, j]) => a < b ? -1 : a > b ? 1 : i - j).map(([, i]) => i);
  const sizes = entries.map(entryBytes);
  let bytes = FRAME + sizes.reduce((sum, n) => sum + n, 0);
  const drop = /* @__PURE__ */ new Set();
  for (const i of oldestFirst) {
    if (entries.length - drop.size <= MAX_ENTRIES && bytes <= MAX_BYTES) break;
    drop.add(i);
    bytes -= sizes[i] ?? 0;
  }
  return { entries: entries.filter((_, i) => !drop.has(i)), dropped: drop.size };
}
function writeBase(root, input, now) {
  if (!isObject(input)) throw new BadInput("input must be an object of kind to entries");
  for (const [kind, list] of Object.entries(input)) {
    if (!KINDS.includes(kind)) throw new BadInput(`unknown kind ${kind}; kinds: ${KINDS.join(", ")}`);
    if (!Array.isArray(list)) throw new BadInput(`${kind} must be a list of entries`);
  }
  refuseSharedFolder(root, BASE);
  const context = { commit: git2(root, "rev-parse", "HEAD"), tree: git2(root, "rev-parse", "HEAD^{tree}"), isClean: clean(root), date: now.toISOString().slice(0, 10) };
  const incoming = Object.fromEntries(Object.entries(input).map(([kind, list]) => [kind, list.map((e) => stored(root, kind, e, context))]));
  const { dir, excluded } = prepareLocalFolder(root, BASE, {
    // Beside each file a name of its temporary file's form (writeFileAtomic), which a rule for the files alone would leave visible.
    paths: KINDS.flatMap((k) => [`${BASE}/${k}.json`, `${BASE}/${k}.json.0.0.tmp`])
  });
  chmodSync(dir, 448);
  const out = { written: {}, dropped: {}, removed: {}, excluded };
  for (const kind of KINDS) {
    const list = incoming[kind];
    const all = (load(root, kind).entries ?? []).filter((e) => isObject(e) && nonEmpty(e.id));
    const trees = headTrees(root, [...new Set(all.flatMap((e) => isObject(e.dirs) ? Object.keys(e.dirs).filter(insidePath) : []))]);
    const current = all.filter((e) => !proofGone(root, e, trees));
    if (!list && current.length === all.length) continue;
    const byId = new Map(current.map((e) => [e.id, e]));
    for (const e of list ?? []) {
      byId.delete(e.id);
      byId.set(e.id, e);
    }
    const { entries, dropped } = capped([...byId.values()]);
    writeFileAtomic(join3(dir, `${kind}.json`), serialized(entries));
    out.written[kind] = entries.length;
    out.dropped[kind] = dropped;
    out.removed[kind] = all.length - current.length;
  }
  return out;
}
function run(argv, { cwd, stdin, now, print }) {
  const [command, ...rest] = argv;
  if (rest.length || command === void 0 || !["read", "write"].includes(command)) throw new BadInput("usage: node knowledge.mjs read | node knowledge.mjs write < entries.json");
  const root = git2(cwd, "rev-parse", "--show-toplevel");
  if (command === "read") {
    print(JSON.stringify(readBase(root, now), null, 2));
    return;
  }
  let input;
  try {
    input = JSON.parse(stdin());
  } catch (e) {
    throw new BadInput(`stdin is no JSON: ${e.message}`);
  }
  print(JSON.stringify(writeBase(root, input, now), null, 2));
}
if (import.meta.main && !help(import.meta.url, process.argv.slice(2))) {
  try {
    run(process.argv.slice(2), { cwd: process.cwd(), stdin: () => readFileSync3(0, "utf8"), now: /* @__PURE__ */ new Date(), print: console.log });
  } catch (e) {
    console.error(e.message);
    process.exitCode = e instanceof Refused ? 1 : e instanceof BadInput ? 2 : 3;
  }
}
export {
  BadInput,
  Refused,
  readBase,
  writeBase
};
