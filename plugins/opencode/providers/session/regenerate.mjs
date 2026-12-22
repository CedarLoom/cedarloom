import { spawnSync } from "node:child_process";
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { POINTS } from "../../core/flow.mjs";
import { hookFreeGit } from "../../core/git.mjs";
import { engineEnv as engineVars } from "../sandbox/container.mjs";
import { OVERRIDE, SCRIPT as DEVCONTAINER } from "../sandbox/devcontainer.mjs";
import { git, regenerateSpec, workerEnv } from "./plain.mjs";
import { RESULT } from "./worker-files.mjs";
import { jobContainers, stopContainers } from "./containers.mjs";
import { requireProgram } from "../../core/lock.mjs";
import { writeFileAtomic } from "../../shared/atomic-write.mjs";
const STEP = POINTS["followUp.conflict"].timeout * 1e3;
const REASON = 300;
const engineEnv = () => engineVars(workerEnv());
class Failed extends Error {
}
const fail = (reason) => {
  throw new Failed(reason);
};
const oneLine = (text) => text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ").trim().slice(0, REASON);
const named = (files) => files.length > 5 ? `${files.slice(0, 5).join(", ")} and ${files.length - 5} more` : files.join(", ");
function step(worktree2, file, args) {
  const r = spawnSync(file, args, { cwd: worktree2, env: engineEnv(), stdio: ["ignore", "inherit", "inherit"], timeout: STEP, killSignal: "SIGKILL", windowsHide: true });
  if (r.error) return r.error.code === "ETIMEDOUT" ? `no end after ${STEP / 6e4} minutes` : r.error.message;
  return r.status ?? `signal ${r.signal}`;
}
const ended = (status) => typeof status === "number" ? `exit ${status}` : status;
function regular(path) {
  let fd;
  try {
    fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  } catch {
    return null;
  }
  try {
    return fstatSync(fd).isFile() ? readFileSync(fd) : null;
  } finally {
    closeSync(fd);
  }
}
function regenerate(dir2, branch2, worktree2, g2, head2, gitDir2) {
  const spec = regenerateSpec(readFileSync(join(dir2, "spec.json"), "utf8"));
  const listed = (out) => out.split("\0").filter(Boolean);
  if (head2 !== spec.head) fail(`the worktree is at ${head2}, not at the head the watcher checked, ${spec.head}`);
  const base = g2("rev-parse", "--verify", "MERGE_HEAD");
  const files = new Set(spec.files);
  const unmerged = [...new Set(listed(g2("diff", "--name-only", "--diff-filter=U", "-z")))];
  if (unmerged.length !== files.size || unmerged.some((f) => !files.has(f))) fail(`the conflicting files are not the generated ones the watcher found: ${named(unmerged)}`);
  for (const file of spec.files) {
    g2("checkout", "--theirs", "--", file);
    g2("add", "--", file);
  }
  const config = join(worktree2, spec.config);
  const own = pinnedGit("cat-file", "blob", `${base}:${spec.config}`);
  const pinned = () => {
    if (spec.config.includes("/") && !lstatSync(dirname(config), { throwIfNoEntry: false })?.isDirectory()) return false;
    return regular(config)?.toString("utf8") === own;
  };
  if (!pinned()) fail(`${spec.config} is not the default branch's`);
  const engine = spec.engine === null ? [] : ["--docker-path", spec.engine];
  const shared = ["--workspace-folder", worktree2, "--config", config, ...engine];
  let devcontainer;
  try {
    devcontainer = requireProgram("devcontainer");
  } catch (e) {
    return fail(`no dev container: ${e.message}`);
  }
  const read = spawnSync(devcontainer, ["read-configuration", ...shared], { cwd: worktree2, env: engineEnv(), encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], timeout: STEP, maxBuffer: 64 << 20, windowsHide: true });
  if (read.error || read.status !== 0) fail(`no dev container: devcontainer read-configuration ${read.error ? read.error.message : `exit ${read.status}`}`);
  const { configuration } = JSON.parse(read.stdout);
  if (!configuration) return fail("no dev container: devcontainer read-configuration printed no configuration");
  if (configuration["initializeCommand"] !== void 0) fail("the dev container config has an initializeCommand, which would run on this host");
  if (configuration["dockerComposeFile"] !== void 0) fail("the dev container config uses Compose, which a regenerate job does not run");
  const up = step(worktree2, process.execPath, [DEVCONTAINER, "up", ...shared]);
  if (up !== 0) fail(`the dev container did not start: ${ended(up)}`);
  const inside = (command) => step(worktree2, devcontainer, ["exec", ...shared, "--override-config", join(gitDir2, OVERRIDE), "sh", "-c", command]);
  for (const command of spec.commands) {
    const status = inside(command);
    if (status !== 0) fail(`regeneration failed: ${command} ${ended(status)}`);
  }
  const changed = [.../* @__PURE__ */ new Set([...listed(g2("diff", "--name-only", "-z")), ...listed(g2("ls-files", "--others", "--exclude-standard", "-z"))])];
  const other = changed.filter((f) => !files.has(f));
  if (other.length) fail(`the regeneration changed other files: ${named(other)}`);
  if (changed.length) g2("add", "--", ...changed);
  const gate = inside(spec.gate);
  if (gate !== 0) fail(`the gate failed: ${ended(gate)}`);
  const after = listed(g2("diff", "--name-only", "-z"));
  if (after.length) fail(`the gate changed files: ${named(after)}`);
  g2("commit", "--quiet", "-m", `Merge branch '${spec.base}' into ${branch2}`);
  const sha = g2("rev-parse", "HEAD");
  try {
    g2("push", "--quiet", "origin", `HEAD:refs/heads/${branch2}`);
  } catch (e) {
    fail(`push refused: ${e.message}`);
  }
  return `regenerated ${named(spec.files)}, gate passed, pushed ${sha}`;
}
function write(dir2, result2) {
  const file = join(dir2, RESULT);
  mkdirSync(dirname(file), { recursive: true });
  writeFileAtomic(file, `${JSON.stringify(result2)}
`);
}
process.on("SIGTERM", () => {
});
const [dir = "", branch = ""] = process.argv.slice(2);
const worktree = process.cwd();
const dotGit = regular(join(worktree, ".git"));
const gitDir = git(worktree, "rev-parse", "--absolute-git-dir");
const head = git(worktree, "rev-parse", "HEAD");
const pinnedGit = hookFreeGit(worktree, void 0, void 0, { GIT_DIR: gitDir, GIT_WORK_TREE: worktree });
const g = (...args) => pinnedGit(...args).trim();
const restore = () => {
  if (dotGit && !regular(join(worktree, ".git"))?.equals(dotGit)) {
    rmSync(join(worktree, ".git"), { recursive: true, force: true });
    writeFileSync(join(worktree, ".git"), dotGit, { flag: "wx" });
  }
};
const logged = (run) => {
  try {
    run();
  } catch (error) {
    console.error(oneLine(error.message));
  }
};
let result;
try {
  result = { summary: regenerate(dir, branch, worktree, g, head, gitDir), reason: null };
} catch (e) {
  result = { reason: oneLine(e instanceof Failed ? e.message : `the regenerate job failed: ${e.message}`) };
  console.error(result.reason);
}
logged(restore);
const reset = () => {
  if (result.reason !== null) for (const args of [["reset", "--hard", "--quiet", head], ["clean", "-fdq"]]) logged(() => void g(...args));
};
reset();
write(dir, result);
logged(() => {
  const lines = stopContainers(jobContainers([worktree])).kept;
  if (lines.length) console.error(oneLine(lines.join("; ")));
});
logged(restore);
reset();
