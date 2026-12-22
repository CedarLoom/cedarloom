import { closeSync, constants, copyFileSync, existsSync, fstatSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, realpathSync, renameSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, resolve, sep } from "node:path";
import { parseArgs } from "node:util";
import { hookFreeGit } from "../../core/git.mjs";
const OPERATIONS = ["rebase-merge", "rebase-apply", "MERGE_HEAD", "MERGE_AUTOSTASH", "CHERRY_PICK_HEAD", "REVERT_HEAD", "sequencer", "BISECT_LOG"];
const gitOf = ({ worktree, gitDir }, env = {}) => hookFreeGit(worktree, void 0, void 0, { GIT_DIR: gitDir, GIT_WORK_TREE: worktree, ...env });
function operations(worktree, git) {
  const paths = git("rev-parse", ...OPERATIONS.flatMap((name) => ["--git-path", name])).split("\n");
  return OPERATIONS.filter((_, i) => existsSync(resolve(worktree, paths[i] ?? "")));
}
const hiddenFiles = (git) => git("ls-files", "-v", "-z").split("\0").filter((entry) => /^[a-zS] /.test(entry)).length;
const changes = (git) => git("status", "--porcelain", "-z", "--untracked-files=all", "--no-renames").split("\0").filter(Boolean).map((entry) => entry.slice(3));
function filtered(git, paths) {
  let count = 0;
  for (let i = 0; i < paths.length; i += 1e3) {
    const part = paths.slice(i, i + 1e3);
    const attrs = git("check-attr", "-z", "filter", "--", ...part).split("\0");
    count += part.filter((_, j) => !["unspecified", "unset"].includes(attrs[j * 3 + 2] ?? "unspecified")).length;
  }
  return count;
}
function refusal(worktree, git) {
  const unfinished = operations(worktree, git);
  if (unfinished.length) return `an unfinished git operation: ${unfinished.join(", ")}`;
  if (git("ls-files", "--stage", "-z").split("\0").some((entry) => entry.startsWith("160000 "))) return "it holds a submodule";
  const paths = changes(git);
  if (paths.some((path) => path.endsWith("/"))) return "it holds a nested repository";
  const hidden = hiddenFiles(git);
  if (hidden) return `${hidden} tracked files marked assume-unchanged or skip-worktree, whose edits git status hides`;
  const rewritten = filtered(git, paths);
  if (rewritten) return `a filter rewrites ${rewritten} changed files on add, so the copy would not hold them as they are`;
  try {
    git("rev-parse", "--verify", "--quiet", "refs/remotes/origin/HEAD");
  } catch {
    return "origin/HEAD is not set (git remote set-head origin --auto sets it)";
  }
  return null;
}
function held(at) {
  if (!existsSync(at.worktree)) return null;
  const git = gitOf(at);
  const unfinished = operations(at.worktree, git);
  if (unfinished.length) return { reason: `an unfinished git operation: ${unfinished.join(", ")}`, salvageable: false };
  const changed = changes(git);
  if (changed.length) return { reason: `uncommitted changes in ${changed.length} paths`, salvageable: true };
  const unpushed = Number(git("rev-list", "--count", "HEAD", "--not", "--remotes=origin").trim());
  if (unpushed) return { reason: `${unpushed} commits that no origin branch holds`, salvageable: true };
  return null;
}
function snapshot(at, dir) {
  const index = join(dir, "index");
  const own = resolve(at.worktree, gitOf(at)("rev-parse", "--git-path", "index").trim());
  const git = gitOf(at, { GIT_INDEX_FILE: index });
  try {
    copyFileSync(own, index);
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
    git("read-tree", "HEAD");
  }
  git("add", "-A");
  return { git, head: git("rev-parse", "HEAD").trim(), tree: git("write-tree").trim() };
}
function state(at) {
  const dir = mkdtempSync(join(tmpdir(), "cedarloom-salvage-"));
  try {
    const { head, tree } = snapshot(at, dir);
    return `${head} ${tree}`;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const restore = (job, from, head, bundle, diff) => `The work of CedarLoom job ${job}, branch ${from.branch} of the clone ${from.repo}, saved before its worktree was removed, at HEAD ${head}.
Restore it in that clone or another checkout of the same repository:
${bundle ? `  git fetch <this folder>/commits.bundle HEAD && git checkout --detach FETCH_HEAD
` : `  git checkout --detach ${head}
`}${diff ? "  git apply --binary --whitespace=nowarn <this folder>/changes.diff\n" : ""}`;
function salvage(at, folder, job, from) {
  const { worktree } = at;
  if (!isAbsolute(folder) || resolve(folder) === resolve(worktree) || resolve(folder).startsWith(resolve(worktree) + sep)) throw new Error(`--salvage takes an absolute folder outside the worktree: ${folder}`);
  const git = gitOf(at);
  const refused = refusal(worktree, git);
  if (refused) throw new Error(`not salvaged: ${refused}`);
  mkdirSync(dirname(folder), { recursive: true, mode: 448 });
  const tmp = `${folder}.tmp-${process.pid}`;
  rmSync(tmp, { recursive: true, force: true });
  mkdirSync(tmp, { mode: 448 });
  try {
    const { git: indexed, head, tree } = snapshot(at, tmp);
    const saved = `${head} ${tree}`;
    for (let n = 2, first = folder; existsSync(folder); folder = `${first}-${n++}`) {
      let before = "";
      try {
        before = readFileSync(join(folder, "state.txt"), "utf8");
      } catch {
      }
      if (before === saved) {
        rmSync(tmp, { recursive: true, force: true });
        return { folder, state: saved };
      }
    }
    if (indexed("ls-files", "--stage", "-z").split("\0").some((entry) => entry.startsWith("160000 "))) throw new Error("not salvaged: it holds a nested repository or submodule");
    const paths = indexed("diff", "--cached", "--name-only", "-z", "--no-renames", "HEAD").split("\0").filter(Boolean);
    if (filtered(git, paths)) throw new Error("not salvaged: a filter rewrites changed files on add, so the copy would not hold them as they are");
    let bundle = false;
    try {
      git("merge-base", "--is-ancestor", "HEAD", "refs/remotes/origin/HEAD");
    } catch {
      const file = join(tmp, "commits.bundle");
      git("bundle", "create", file, "HEAD", "--not", "refs/remotes/origin/HEAD");
      git("bundle", "verify", file);
      if (!git("bundle", "list-heads", file).split("\n").includes(`${head} HEAD`)) throw new Error("not salvaged: the bundle does not name HEAD");
      bundle = true;
    }
    const diff = paths.length > 0;
    if (diff) {
      indexed("diff", "--cached", "--binary", "--no-ext-diff", "--no-textconv", "--no-color", "--no-renames", "--src-prefix=a/", "--dst-prefix=b/", `--output=${join(tmp, "changes.diff")}`, "HEAD");
      const check = join(tmp, "check");
      const apply = gitOf(at, { GIT_INDEX_FILE: check });
      apply("read-tree", "HEAD");
      apply("apply", "--cached", "--binary", "--whitespace=nowarn", join(tmp, "changes.diff"));
      if (apply("write-tree").trim() !== tree) throw new Error("not salvaged: changes.diff does not give back the files as they are");
      rmSync(check);
    }
    rmSync(join(tmp, "index"));
    writeFileSync(join(tmp, "README.txt"), restore(job, from, head, bundle, diff), { mode: 384 });
    writeFileSync(join(tmp, "state.txt"), saved, { mode: 384 });
    renameSync(tmp, folder);
    return { folder, state: saved };
  } catch (e) {
    rmSync(tmp, { recursive: true, force: true });
    throw e;
  }
}
function cleanupMode(args) {
  const usage = new Error("usage: cleanup <job> [--dry-run | --salvage <absolute folder>]");
  let values;
  try {
    ({ values } = parseArgs({ args, options: { "dry-run": { type: "boolean" }, salvage: { type: "string" } } }));
  } catch {
    throw usage;
  }
  if (values["dry-run"] && values.salvage !== void 0) throw usage;
  if (values["dry-run"]) return { dryRun: true };
  if (values.salvage === "") throw usage;
  return values.salvage === void 0 ? {} : { salvage: values.salvage };
}
function decide(id, job, mode) {
  const keep = (reason) => ({ out: { job: id, removed: false, reason, ...mode.dryRun ? { dryRun: true } : {} } });
  if (existsSync(job.worktree)) {
    if (typeof job.gitDir !== "string" || !isAbsolute(job.gitDir)) return keep("its job.json names no git folder (gitDir); remove its worktree by hand");
    if (lstatSync(join(job.worktree, ".git"), { throwIfNoEntry: false })?.isDirectory() && real(join(job.worktree, ".git")) !== real(job.gitDir)) return keep("its .git is a repository of its own, not the git folder its start recorded");
  }
  const kept = held(job);
  if (mode.dryRun) {
    if (!kept) return { out: { job: id, removed: false, dryRun: true, wouldRemove: true } };
    const refused = refusal(job.worktree, gitOf(job));
    return { out: { job: id, removed: false, dryRun: true, reason: kept.reason, salvage: refused ? `not salvaged: ${refused}` : true } };
  }
  if (!kept) return repoint(job, {});
  if (!mode.salvage || !kept.salvageable) return { out: { job: id, removed: false, reason: kept.reason } };
  const saved = salvage(job, mode.salvage, id, job);
  if (state(job) !== saved.state) return { out: { job: id, removed: false, reason: `it changed during its salvage, kept; the salvage is in ${saved.folder}` } };
  return repoint(job, { salvaged: saved.folder });
}
const real = (path) => {
  try {
    return realpathSync(path);
  } catch {
    return null;
  }
};
function repoint({ worktree, gitDir }, go) {
  const file = join(worktree, ".git"), text = `gitdir: ${gitDir}
`;
  if (readSmall(file) === text) return go;
  try {
    unlinkSync(file);
  } catch (e) {
    const code = e.code;
    if (code === "EISDIR" || code === "EPERM") return go;
    if (code !== "ENOENT") throw e;
  }
  try {
    writeFileSync(file, text, { flag: "wx" });
  } catch (e) {
    if (e.code !== "ENOENT" || existsSync(worktree)) throw e;
  }
  return go;
}
function readSmall(path) {
  let fd;
  try {
    fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  } catch {
    return null;
  }
  try {
    return fstatSync(fd).isFile() ? readFileSync(fd, "utf8") : null;
  } finally {
    closeSync(fd);
  }
}
export {
  cleanupMode,
  decide,
  hiddenFiles,
  operations,
  readSmall,
  salvage
};
