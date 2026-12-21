import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, mkdtempSync, openSync, readdirSync, readFileSync, readlinkSync, readSync, rmSync } from "node:fs";
import { devNull, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { FlowAccessError } from "../core/flow.mjs";
import { hookFreeGit } from "../core/git.mjs";
import { SANDBOXES, sandbox } from "../providers/sandbox/contract.mjs";
import { workerTools } from "../providers/session/registry.mjs";
import { OWN, settings } from "../core/policy.mjs";
const { excluded: EXCLUDED } = workerTools;
function pathState(file) {
  let st;
  try {
    st = lstatSync(file);
  } catch (e) {
    if (e.code === "ENOENT") return "missing";
    throw e;
  }
  if (st.isSymbolicLink()) return `link ${readlinkSync(file, { encoding: "buffer" }).toString("hex")}`;
  if (st.isFile()) return `file ${st.mode.toString(8)} ${fileHash(file)}`;
  if (st.isDirectory()) return `folder ${st.mode.toString(8)} ${folderHash(file)}`;
  return `other ${st.mode.toString(8)}`;
}
function statState(file) {
  try {
    const st = lstatSync(file, { bigint: true });
    return `stat ${st.mode.toString(8)} ${st.size} ${st.ino} ${st.mtimeNs} ${st.ctimeNs}`;
  } catch (e) {
    if (e.code === "ENOENT") return "missing";
    throw e;
  }
}
function fileHash(file) {
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | (constants.O_NONBLOCK ?? 0));
  try {
    if (!fstatSync(fd).isFile()) return "replaced";
    const hash = createHash("sha256");
    const buf = Buffer.alloc(1 << 20);
    for (let n; (n = readSync(fd, buf, 0, buf.length, null)) > 0; ) hash.update(buf.subarray(0, n));
    return hash.digest("hex");
  } finally {
    closeSync(fd);
  }
}
function folderHash(folder) {
  const hash = createHash("sha256");
  for (const name of readdirSync(folder, { encoding: "buffer" }).sort(Buffer.compare)) {
    hash.update(`${name.length}:`).update(name).update(`${pathState(Buffer.concat([Buffer.from(folder), Buffer.from("/"), name]))}
`);
  }
  return hash.digest("hex");
}
const lines = (out) => out.split("\n").filter(Boolean);
const ESCAPES = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13, '"': 34, "\\": 92 };
const UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
function unquoted(name) {
  if (!name.startsWith('"')) return name;
  const bytes = [];
  for (let i = 1; i < name.length - 1; i++) {
    if (name[i] !== "\\") {
      bytes.push(name.charCodeAt(i));
      continue;
    }
    const next = name[++i] ?? "";
    if (/[0-3]/.test(next)) {
      bytes.push(parseInt(name.slice(i, i + 3), 8));
      i += 2;
    } else if (ESCAPES[next] !== void 0) bytes.push(ESCAPES[next]);
    else throw new Error(`git printed a path this snapshot cannot read: ${JSON.stringify(name)}`);
  }
  try {
    return UTF8.decode(Uint8Array.from(bytes));
  } catch {
    throw new Error("a path in the worktree is not UTF-8, so git cannot name it here exactly");
  }
}
function snapshotWorktree(worktree) {
  const git = hookFreeGit(worktree, void 0, void 0, { GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "core.quotePath", GIT_CONFIG_VALUE_0: "true" });
  const listed = lines(git("status", "--porcelain=v1", "-uall", "--no-renames")).map((e) => unquoted(e.slice(3)));
  const head = git("rev-parse", "--verify", "HEAD").trim();
  const ref = git("rev-parse", "--symbolic-full-name", "HEAD").trim();
  const index = git("ls-files", "--stage");
  const flagged = lines(git("ls-files", "-v")).filter((e) => /^[a-zS] /.test(e)).map((e) => [e[0], unquoted(e.slice(2))]);
  const core = settings(git("config", "--list", "--show-scope", "-z")).filter(([, key]) => /^(?:core|filter)\./i.test(key));
  const rules = JSON.stringify([core, pathState(resolve(worktree, git("rev-parse", "--git-path", "info/attributes").trim()))]);
  const hashed = /* @__PURE__ */ new Set([...listed, ...flagged.map(([, path]) => path)]);
  const all = [.../* @__PURE__ */ new Set([...hashed, ...lines(index).map((e) => unquoted(e.slice(e.indexOf("	") + 1)))])].sort();
  const tags = new Map(flagged.map(([tag, path]) => [path, tag]));
  return { head, ref, index, rules, paths: Object.fromEntries(all.map((p) => [p, `${tags.get(p) ?? ""} ${hashed.has(p) ? pathState(resolve(worktree, p)) : statState(resolve(worktree, p))}`])) };
}
function gitFolderState(worktree, sandbox2) {
  const dir = resolve(worktree, ".git");
  if (!lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) return null;
  const own = settings(hookFreeGit(worktree)("config", "--list", "--show-scope", "-z")).filter(([scope, key]) => OWN.includes(scope) && !/^branch\./i.test(key));
  const at = (name) => resolve(dir, "info", name);
  const info = lstatSync(resolve(dir, "info"), { throwIfNoEntry: false })?.isDirectory() ? readdirSync(resolve(dir, "info")).sort().map((n) => [n, n === "exclude" ? excludeLines(at(n), sandbox2) : pathState(at(n))]) : pathState(resolve(dir, "info"));
  return JSON.stringify({ config: own, hooks: pathState(resolve(dir, "hooks")), info, alternates: pathState(resolve(dir, "objects", "info", "alternates")), commondir: pathState(resolve(dir, "commondir")) });
}
function excludeLines(file, box) {
  const added = new Set([...EXCLUDED, ...box !== null && SANDBOXES.includes(box) ? sandbox(box).excluded ?? [] : []].map((path) => `/${path}`));
  let fd;
  try {
    fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | (constants.O_NONBLOCK ?? 0));
  } catch {
    return pathState(file);
  }
  try {
    const st = fstatSync(fd);
    if (!st.isFile() || st.size > 1 << 20) return pathState(file);
    return readFileSync(fd, "utf8").split(/\r?\n/).filter((line) => line !== "" && !added.has(line));
  } finally {
    closeSync(fd);
  }
}
function filesOffHead(worktree) {
  const dir = mkdtempSync(join(tmpdir(), "cedarloom-index-"));
  try {
    const git = hookFreeGit(worktree, void 0, 10 * 6e4, { GIT_INDEX_FILE: join(dir, "index"), GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "core.quotePath", GIT_CONFIG_VALUE_0: "true" });
    git("read-tree", "--no-sparse-checkout", "HEAD");
    return lines(git("--attr-source=HEAD", "-c", `core.attributesFile=${devNull}`, "diff", "--name-only", "--ignore-submodules=all", "HEAD")).map(unquoted);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
function differences(before, after) {
  const found = [];
  if (after.head !== before.head) found.push(`HEAD moved from ${before.head} to ${after.head}`);
  if (after.ref !== before.ref) found.push(`HEAD moved from ${before.ref} to ${after.ref}`);
  if (after.index !== before.index) found.push("the index changed");
  if (after.rules !== before.rules) found.push("the git core or filter settings or info/attributes changed");
  for (const path of [.../* @__PURE__ */ new Set([...Object.keys(before.paths), ...Object.keys(after.paths)])].sort()) {
    if (before.paths[path] !== after.paths[path]) found.push(`${path} changed`);
  }
  return found;
}
function verifyWriteAccess(worktree, writeAccess, before) {
  if (writeAccess !== "read-only") return;
  let after;
  try {
    after = snapshotWorktree(worktree);
  } catch (e) {
    const reason = String(e.stderr ?? "").split("\n").find((l) => l.trim()) ?? e.message.split("\n")[0];
    throw new FlowAccessError(`read-only step: the worktree ${worktree} cannot be read, so it counts as changed: ${reason}`);
  }
  const found = differences(before, after);
  if (found.length) throw new FlowAccessError(`read-only step changed the worktree ${worktree}: ${found.join("; ")}`);
}
export {
  filesOffHead,
  gitFolderState,
  snapshotWorktree,
  verifyWriteAccess
};
