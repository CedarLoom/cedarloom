import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { appendFileSync, closeSync, constants, existsSync, fstatSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, readSync, realpathSync, renameSync, rmSync, unlinkSync, writeFileSync, writeSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { executable, hookFreeGit } from "../../core/git.mjs";
import { requireProgram, running, startTime } from "../../core/lock.mjs";
import { claudeDependencyPluginDirs } from "../../core/skills.mjs";
import { stateFolder, userFolder } from "../../core/state.mjs";
import { PROVIDER_ENV } from "../../core/policy.mjs";
import { links, originMatch } from "../../core/registry.mjs";
import { configHome, containerLine, resolveConfig } from "../../core/config.mjs";
import { MAX_STEPS } from "../../core/flow.mjs";
import { ACCOUNT_ID, accountsProvider } from "../accounts/contract.mjs";
import { CSWAP_ACCOUNT } from "../accounts/cswap.mjs";
import { agent, workerOf } from "../agent/contract.mjs";
import { hostPlugin } from "../agent/installs.mjs";
import { DEV_CONFIGS, ENGINE_VARS } from "../sandbox/container.mjs";
import { CONTAINER_SANDBOXES, sandbox } from "../sandbox/contract.mjs";
import { proxyThread, startProxy } from "../sandbox/proxy.mjs";
import { removeAppToken, writeAppToken } from "../sandbox/srt.mjs";
import { apiBase, appSync, mintInChild, normalizeHost } from "../tracker/github/app.mjs";
import { cleanupMode, decide } from "./salvage.mjs";
import { groupAlive, othersInGroup, signalGroup } from "../../core/process-group.mjs";
import { JOB_ID, readJob, writeJob } from "./process.mjs";
import { createdSince, engine, firstLine, jobContainers, removeContainers, stopContainers } from "./containers.mjs";
import { BRIEF, clearRun, EXCLUDED, PROMPT, readBrief, readResult, RESULT, writeBrief } from "./worker-files.mjs";
import { sameRepo } from "../../shared/repository.mjs";
const OPENCODE_SESSION = /^ses_[A-Za-z0-9]{1,64}$/;
const STATE = stateFolder();
const stateDir = (name) => join(STATE, name);
const jobsDir = () => stateDir("session/plain");
const tempOf = (id) => join(jobsDir(), id, "tmp");
const REPO_VARS = /^GIT_(DIR|WORK_TREE|COMMON_DIR|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|NAMESPACE|PREFIX)$/;
const CONFIG_VARS = /^GIT_CONFIG_(PARAMETERS|COUNT|KEY_\d+|VALUE_\d+)$/;
const workerEnv = () => {
  const fromHook = Object.keys(process.env).some((k) => REPO_VARS.test(k));
  return Object.fromEntries(Object.entries(process.env).filter(([k]) => !REPO_VARS.test(k) && !(fromHook && CONFIG_VARS.test(k))));
};
const composeProject = (repo, job) => `${basename(repo).toLowerCase().replace(/[^a-z0-9_-]/g, "")}-${job.slice(0, 8)}`.replace(/^[-_]+/, "");
const git = (dir, ...args) => hookFreeGit(dir)(...args).trim();
const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
function mergeArg(commit) {
  if (commit !== void 0 && !COMMIT.test(commit)) throw new Error("usage: --merge must be a full commit id");
}
function mergeInto(worktree, commit) {
  const merging = () => {
    try {
      return git(worktree, "rev-parse", "--verify", "--quiet", "MERGE_HEAD") === commit;
    } catch {
      return false;
    }
  };
  try {
    git(worktree, "merge", "--quiet", "--no-commit", "--no-ff", commit);
  } catch (e) {
    if (e.status === 1 && merging()) return;
    throw e;
  }
  if (!merging()) throw new Error(`merging ${commit} left no merge in progress: the head already holds it`);
}
function pluginsOf(given) {
  if (given === void 0) return [];
  let list;
  try {
    list = JSON.parse(given);
  } catch {
    list = null;
  }
  if (!Array.isArray(list) || list.some((p) => typeof p !== "string" || !isAbsolute(p) || p.endsWith("/") || p.endsWith("\\") || resolve(p) === sep || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(p) || p.split(/[\\/]/).some((part) => part === "." || part === ".."))) {
    throw new Error("usage: --plugins must be a JSON list of absolute plugin folder paths");
  }
  return list;
}
function pluginDirs(plugins, boxName) {
  const dirs = [];
  const seen = /* @__PURE__ */ new Set();
  for (const p of plugins) {
    let realPath = null;
    try {
      const normalized = isAbsolute(p) ? resolve(p) : "";
      if (normalized && normalized !== sep) {
        const st = lstatSync(normalized);
        if (st.isDirectory()) {
          const resolved = realpathSync(normalized);
          if (resolved !== sep) realPath = resolved;
        }
      }
    } catch {
    }
    if (!realPath) {
      if (boxName) throw refusal(`refused start: ${boxName}: plugin folder ${p} is not an existing directory`);
      throw new Error(`--plugins folder ${p} is not an existing directory`);
    }
    if (!seen.has(realPath)) {
      seen.add(realPath);
      dirs.push(realPath);
    }
  }
  return dirs;
}
const DENY = ["git stash", "git gc", "gh pr merge", "podman system reset"].map((command) => `Bash(${command}:*)`);
const CEDARLOOM = "cedarloom@cedarloom";
const INLINE = "cedarloom@inline";
const PLUGIN_LIST_MS = 6e4;
const withoutClaudeConfigDir = (env) => Object.fromEntries(Object.entries(env).filter(([k]) => k !== "CLAUDE_CONFIG_DIR"));
function accountOf(worker, value, providerName, boxName = "none") {
  if (value === void 0 && providerName === void 0) return void 0;
  if (value === void 0 || providerName === void 0) throw new Error("usage: --account and --accounts-provider go together");
  if (worker.agent !== "claude") throw new Error("usage: --account is for claude only");
  if (boxName !== "none") throw new Error(`usage: --account requires --sandbox none, not ${boxName}`);
  if (!ACCOUNT_ID.test(value)) throw new Error("usage: --account must be an account id of letters, digits, ., _, : and -");
  if (!accountsProvider(providerName).wrap) throw new Error(`usage: accounts provider ${providerName} wraps no command`);
  workerPlugin("claude");
  return { id: value, provider: providerName };
}
function wrapped(account, args) {
  try {
    return accountsProvider(account.provider).wrap(account.id, args);
  } catch (e) {
    throw refusal(`refused start: accounts provider ${account.provider} wrap failed: ${e.message}`);
  }
}
function workerPlugin(agent2) {
  const folder = hostPlugin(agent2);
  if (!folder) throw refusal(`refused start: the plugin is not installed for ${agent2} at this version: cedarloom setup installs it`);
  return folder;
}
function dependencies() {
  const folder = hostPlugin("claude");
  if (!folder) return [];
  const { dependencies: named = [] } = JSON.parse(readFileSync(join(folder, ".claude-plugin", "plugin.json"), "utf8"));
  return named.map((d) => `${d.name}@${d.marketplace}`);
}
function pluginList(worktree, ms, account, args = [], env = workerEnv()) {
  const list = [...args, "plugin", "list", "--json"];
  let raw;
  if (account !== void 0) {
    const cmd = wrapped(account, list);
    const run2 = `plugin list on account ${account.id} of ${account.provider}`;
    try {
      raw = execFileSync(cmd.file, cmd.args, { cwd: worktree, env: withoutClaudeConfigDir(env), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 << 20, timeout: ms, killSignal: "SIGKILL", windowsHide: true });
    } catch (e) {
      const err = e;
      if (err.code === "ETIMEDOUT" || err.killed) throw new Error(`${run2} ran past ${Math.ceil(ms / 1e3)} s`);
      if (typeof err.status === "number") throw new Error(`${run2} failed with exit status ${err.status}`);
      if (err.signal) throw new Error(`${run2} ended with ${err.signal}`);
      throw new Error(`${run2} failed`);
    }
  } else {
    raw = execFileSync(requireProgram("claude"), list, { cwd: worktree, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 << 20, timeout: ms, killSignal: "SIGKILL", windowsHide: true });
  }
  let listed;
  try {
    listed = JSON.parse(raw);
  } catch {
    throw new Error(account !== void 0 ? `plugin list --json on account ${account.id} of ${account.provider} printed no JSON` : "claude plugin list --json printed no JSON");
  }
  if (!Array.isArray(listed) || listed.some((p) => typeof p?.id !== "string")) throw new Error("claude plugin list --json printed no list of plugins with ids");
  return listed;
}
function workerSettings(worktree, extraEnabled = [], ms = PLUGIN_LIST_MS, account, reads = []) {
  const off = pluginList(worktree, ms, account).map((p) => p.id).filter((id) => !id.endsWith("@builtin"));
  const on = account !== void 0 ? [] : [CEDARLOOM, ...dependencies(), ...extraEnabled];
  return { disableAllHooks: false, permissions: { deny: [...DENY, ...reads.map((folder) => `Edit(/${folder}/**)`)], ...reads.length ? { allow: reads.map((folder) => `Read(/${folder}/**)`) } : {} }, enabledPlugins: Object.fromEntries([...off.map((id) => [id, false]), ...on.map((id) => [id, true])]) };
}
const pluginFolders = (plugin, dirs, account, boxed) => boxed ? [plugin, ...dirs] : account ? [.../* @__PURE__ */ new Set([plugin, ...claudeDependencyPluginDirs(), ...dirs])] : dirs;
function unloaded(id, worktree, args, ms = PLUGIN_LIST_MS, account, env = workerEnv()) {
  const found = pluginList(worktree, ms, account, args, env).filter((p) => p.id === id);
  const errors = new Set(found.flatMap((p) => Array.isArray(p.errors) ? p.errors.map(String) : []));
  if (errors.size) return [...errors].join("; ");
  if (!found.length) return `${id} is not installed`;
  return found.every((p) => p.enabled === true) ? void 0 : `${id} is off`;
}
function refuseUnloaded(worktree, file, folders, { account, boxed = false, ms } = {}) {
  const args = [...file === null ? [] : ["--settings", file], ...folders.flatMap((folder) => ["--plugin-dir", folder])];
  const { CLAUDE_CODE_PLUGIN_CACHE_DIR: _cache, CLAUDE_CODE_PLUGIN_DIRS: _dirs, ...env } = workerEnv();
  const empty = boxed ? mkdtempSync(join(tmpdir(), "cedarloom-claude-")) : null;
  let why;
  try {
    why = unloaded(account || boxed ? INLINE : CEDARLOOM, worktree, args, ms, account, empty === null ? void 0 : { ...env, CLAUDE_CONFIG_DIR: empty });
  } finally {
    if (empty !== null) rmSync(empty, { recursive: true, force: true });
  }
  if (why !== void 0) throw refusal(`refused start: Claude Code would run the worker without CedarLoom: ${why}`);
}
function prepareClaude(worktree, file, folders, account, boxed, reads, more = {}) {
  const ms = boxed ? PLUGINS_MS : PLUGIN_LIST_MS, until = Date.now() + ms;
  writeFileSync(file, `${JSON.stringify({ ...workerSettings(worktree, [], ms, account, reads), ...more }, null, 2)}
`);
  refuseUnloaded(worktree, file, folders, { account, boxed, ms: Math.max(1, until - Date.now()) });
}
function checkReads(reads) {
  const closed = [join(STATE, "session"), userFolder()].flatMap((p) => [realOr(p), resolve(p)]);
  for (const folder of reads) {
    if (!isAbsolute(folder) || !lstatSync(folder, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`usage: --read ${folder}: must be the absolute path of a folder, no link`);
    if ([realOr(folder), resolve(folder)].some((found) => closed.some((c) => inside(found, c) || inside(c, found)))) throw new Error(`usage: --read ${folder}: holds or lies in the session providers' job folders or the CedarLoom config folder`);
  }
}
function startJob(argv, root, excluded, launch2, options = [], refuse = () => false) {
  const strings = Object.fromEntries(["repo", "branch", "base", "merge", "worktree", "brief-file", "agent", "permission-mode", "model", "effort", ...options].map((o) => [o, { type: "string" }]));
  const { values: parsed } = parseArgs({ args: argv, options: { ...strings, "worktrees-beside-clone": { type: "boolean" }, read: { type: "string", multiple: true } }, strict: true });
  const { "worktrees-beside-clone": beside, read: reads = [], ...rest } = parsed;
  checkReads(reads);
  const values = rest;
  const { repo, branch, base, merge, worktree: given, "brief-file": briefFile } = values;
  if (!repo || !isAbsolute(repo)) throw new Error("usage: --repo must be an absolute path");
  if (!branch || !briefFile) throw new Error("usage: --branch and --brief-file are required");
  if (values["permission-mode"] === void 0) throw new Error("usage: --permission-mode is required");
  if (given !== void 0 && (!isAbsolute(given) || base !== void 0 || merge !== void 0 || beside)) throw new Error("usage: --worktree takes an absolute path, without --base, --merge or --worktrees-beside-clone");
  mergeArg(merge);
  const worker = workerOf(values);
  refuseHooksOff(worker, values["sandbox"]);
  const clone = refuse(worker, values);
  for (const name of [branch, base]) if (name !== void 0) git(repo, "check-ref-format", "--branch", name);
  const from = base ?? branch;
  const brief = readBrief(briefFile);
  const started = (job2, dir, worktree2, gitDir) => {
    agent(worker.agent).refuseBranchHooks(worktree2, mainCheckout(repo));
    launch2({ job: job2, dir, worktree: worktree2, gitDir, repo, branch, worker, brief, values, given: given === void 0 ? void 0 : (/* @__PURE__ */ new Date()).toISOString(), reads });
  };
  const { job, worktree } = given === void 0 ? prepareJob({ repo, from, merge, beside, root, excluded, clone }, started) : adoptJob({ repo, worktree: given, root, excluded, clone }, started);
  return { job, worktree, branch };
}
const mainCheckout = (repo) => dirname(git(repo, "rev-parse", "--path-format=absolute", "--git-common-dir"));
const cloned = (job) => job.sandbox !== void 0 && job.sandbox !== "none";
function dropWorktree(repo, worktree, clone) {
  if (clone) rmSync(worktree, { recursive: true, force: true });
  else if (existsSync(worktree)) git(repo, "worktree", "remove", "--force", worktree);
  else git(repo, "worktree", "prune");
}
function foreignGit(worktree) {
  if (!lstatSync(worktree).isDirectory()) return "its worktree is no folder: a link or a file points elsewhere";
  const top = realpathSync(worktree);
  let folder = false;
  try {
    folder = lstatSync(join(worktree, ".git")).isDirectory();
  } catch {
  }
  if (!folder) return "its .git is no folder: a link, a file or its absence points git elsewhere";
  const objects = join(worktree, ".git", "objects");
  const link = (path) => {
    try {
      return lstatSync(path).isSymbolicLink();
    } catch {
      return false;
    }
  };
  let entries = [];
  try {
    entries = readdirSync(objects);
  } catch {
  }
  if ([objects, ...entries.map((name) => join(objects, name))].some(link)) return "its .git/objects holds a link, which would send git's writes elsewhere";
  let alternates = false;
  try {
    lstatSync(join(objects, "info", "alternates"));
    alternates = true;
  } catch {
  }
  if (alternates) return "its .git/objects/info/alternates borrows objects from another repository, which a job clone never does: salvage or remove it by hand";
  let real = "";
  try {
    real = realpathSync(objects);
  } catch {
  }
  if (dirname(real) !== join(top, ".git")) return "its .git/objects is not its own folder";
  if (git(worktree, "rev-parse", "--show-toplevel") !== top || git(worktree, "rev-parse", "--absolute-git-dir") !== join(top, ".git")) return "its git config moves its work tree or git folder elsewhere (core.worktree)";
  if (git(worktree, "rev-parse", "--path-format=absolute", "--git-common-dir") !== join(top, ".git")) return "its .git/commondir sends git's objects, refs and config elsewhere";
  return null;
}
const credentialed = (url) => /^[a-z][a-z0-9+.-]*:\/\/[^/?#]*@/i.test(url) && (/^https?:/i.test(url) || /^[a-z][a-z0-9+.-]*:\/\/[^/?#@]*:[^/?#]*@/i.test(url));
function claimSlot(parent, slot) {
  mkdirSync(parent, { recursive: true, mode: 448 });
  for (let n = 1; ; n++) {
    try {
      mkdirSync(join(parent, slot(n)), { mode: 448 });
      return join(parent, slot(n));
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
    }
  }
}
function prepareJob({ repo, from, merge, beside, root, excluded, clone }, launch2) {
  git(repo, "fetch", "--quiet", "origin", `+refs/heads/${from}:refs/remotes/origin/${from}`);
  const job = randomUUID();
  const dir = join(root, job);
  const rawOrigin = clone ? git(repo, "remote", "get-url", "origin") : "";
  if (credentialed(rawOrigin)) throw refusal("refused start: the origin URL of the clone carries a user name or password, which the sandboxed worker would read: remove it from the URL");
  const origin = clone ? sandboxOrigin(repo, rawOrigin, clone.provider) : rawOrigin;
  if (clone) refuseOtherOrigin(origin, clone.provider);
  const top = git(repo, "rev-parse", "--show-toplevel");
  mkdirSync(dir, { recursive: true, mode: 448 });
  let worktree;
  try {
    worktree = beside ? claimSlot(`${top}.worktrees`, (n) => `slot-${n}`) : claimSlot(join(root, "slots", `${basename(top)}-${createHash("sha256").update(top).digest("hex").slice(0, 12)}`), String);
  } catch (e) {
    rmSync(dir, { recursive: true, force: true });
    throw e;
  }
  try {
    if (!clone) git(repo, "worktree", "add", "--quiet", "--detach", worktree, `refs/remotes/origin/${from}`);
    if (clone) {
      const head = git(repo, "rev-parse", "--verify", `refs/remotes/origin/${from}^{commit}`);
      git(repo, "init", "--quiet", worktree);
      git(worktree, "remote", "add", "origin", origin);
      git(worktree, "fetch", "--quiet", "--no-tags", top, "+refs/remotes/origin/*:refs/remotes/origin/*");
      git(worktree, "update-ref", `refs/remotes/origin/${from}`, head);
      let originHead = `refs/remotes/origin/${from}`;
      try {
        const own = git(repo, "symbolic-ref", "--quiet", "refs/remotes/origin/HEAD");
        if (own.startsWith("refs/remotes/origin/")) {
          git(worktree, "rev-parse", "--verify", "--quiet", `${own}^{commit}`);
          originHead = own;
        }
      } catch {
      }
      git(worktree, "symbolic-ref", "refs/remotes/origin/HEAD", originHead);
      git(worktree, "checkout", "--quiet", "--detach", head);
    }
    const gitDir = git(worktree, "rev-parse", "--absolute-git-dir");
    if (merge !== void 0) mergeInto(worktree, merge);
    excludeIn(worktree, excluded);
    launch2(job, dir, worktree, gitDir);
  } catch (e) {
    if (e.keepJob) throw e;
    try {
      rmSync(worktree, { recursive: true, force: true });
      if (!clone) git(repo, "worktree", "prune");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    throw e;
  }
  return { job, worktree };
}
function excludeIn(worktree, excluded) {
  const exclude = resolve(worktree, git(worktree, "rev-parse", "--git-path", "info/exclude"));
  let text = "";
  try {
    text = readFileSync(exclude, "utf8");
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  const lines = text.split(/\r?\n/);
  const missing = excluded.map((path) => `/${path}`).filter((line) => !lines.includes(line));
  if (!missing.length) return;
  mkdirSync(dirname(exclude), { recursive: true });
  const fd = openSync(exclude, constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | (constants.O_NOFOLLOW ?? 0));
  try {
    appendFileSync(fd, `${text && !text.endsWith("\n") ? "\n" : ""}${missing.map((line) => `${line}
`).join("")}`);
  } finally {
    closeSync(fd);
  }
}
function adoptJob({ repo, worktree, root, excluded, clone }, launch2) {
  let top = "";
  try {
    if (lstatSync(worktree).isDirectory()) top = realpathSync(git(worktree, "rev-parse", "--show-toplevel"));
  } catch {
  }
  if (top !== realOr(worktree)) throw new Error(`--worktree ${worktree} is no top folder of a git worktree`);
  if ([dirname(root), `${mainCheckout(repo)}.worktrees`].some((own) => inside(top, realOr(own)))) throw new Error(`--worktree ${worktree} lies in the session providers' own folders`);
  const foreign = foreignGit(worktree);
  const common = (path) => git(path, "rev-parse", "--path-format=absolute", "--git-common-dir");
  if (clone && foreign) throw new Error(`--worktree ${worktree}: a sandboxed worker needs a repository of its own, and ${foreign}`);
  if (clone) {
    let linked = [];
    try {
      linked = readdirSync(join(top, ".git", "worktrees"));
    } catch {
    }
    if (common(worktree) === common(repo) || linked.length) throw new Error(`--worktree ${worktree}: a sandboxed worker needs a repository of its own, and this one is ${linked.length ? "shared by linked worktrees" : `${repo}'s clone`}, whose git folder git outside the sandbox reads`);
  }
  if (!clone && foreign && common(worktree) !== common(repo)) throw new Error(`--worktree ${worktree} is no worktree of ${repo} and no repository of its own`);
  mkdirSync(root, { recursive: true, mode: 448 });
  const holder = otherHolder(root, "", top);
  if (holder) throw new Error(`--worktree ${worktree}: job ${holder} holds it; clean it up first`);
  const raw = git(worktree, "remote", "get-url", "origin");
  const https = (url) => clone ? sandboxOrigin(repo, url, clone.provider) : url;
  const origin = https(raw);
  if (!foreign && origin !== https(git(repo, "remote", "get-url", "origin"))) throw new Error(`--worktree ${worktree}: its origin is not ${repo}'s`);
  if (clone && credentialed(raw)) throw refusal("refused start: the origin URL of the worktree carries a user name or password, which the sandboxed worker would read: remove it from the URL");
  if (clone) refuseOtherOrigin(origin, clone.provider);
  if (origin !== raw) git(worktree, "remote", "set-url", "origin", origin);
  const job = randomUUID();
  const dir = join(root, job);
  try {
    const gitDir = git(worktree, "rev-parse", "--absolute-git-dir");
    excludeIn(worktree, excluded);
    clearRun(worktree);
    mkdirSync(dir, { recursive: true, mode: 448 });
    launch2(job, dir, worktree, gitDir);
  } catch (e) {
    if (!e.keepJob) {
      rmSync(dir, { recursive: true, force: true });
      if (origin !== raw) git(worktree, "remote", "set-url", "origin", raw);
    }
    throw e;
  }
  return { job, worktree };
}
const runsOf = (output) => output.split("\n").flatMap((line) => {
  let v;
  try {
    v = JSON.parse(line);
  } catch {
    return [];
  }
  if (v?.type !== "result") return [];
  return [{ session: typeof v.session_id === "string" && JOB_ID.test(v.session_id) ? v.session_id : null, stopped: Number(v.subagent_stats?.killed?.system) > 0 }];
});
const RESUME = `Your turn ended while a subagent you started still ran, and the headless session stopped it. Run it again in the foreground, wait for it in this turn, and go on with ${BRIEF}.`;
const NUDGE = `Your turn ended without ${RESULT}. Go on with ${BRIEF} until its work is done, then write ${RESULT} as it says; if you cannot go on, write the file with your question or your reason.`;
const deniedReads = (output) => output.split("\n").some((line) => {
  let v;
  try {
    v = JSON.parse(line);
  } catch {
    return false;
  }
  return Array.isArray(v?.denied_actions) && v.denied_actions.some((a) => a?.action === "read_file");
});
const refusal = (reason) => Object.assign(new Error(reason), { refused: true });
function refuseHooksOff(worker, box = "none") {
  if (worker.agent === "antigravity" && box !== "none") return;
  try {
    agent(worker.agent).refuseHooksOff?.();
  } catch (e) {
    throw refusal(`refused start: ${e.message}, then restart the watcher`);
  }
}
const PLUGIN = fileURLToPath(new URL("../../", import.meta.url));
const PROXY_VARS = ["HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy", "NO_PROXY", "no_proxy", "NODE_USE_ENV_PROXY"];
const APP_PERMISSIONS = { contents: "write", pull_requests: "write" };
const RENEW_MS = 15 * 6e4;
const RENEW_CALL_MS = 4e4;
const RENEW_TICK_MS = 6e4;
const SECRET_MAX = 64 << 10;
const TOKEN = /^[\x21-\x7e]+$/;
const inside = (path, root) => path === root || path.startsWith(root.endsWith(sep) ? root : `${root}${sep}`);
const realOr = (path) => {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
};
function secretFile(path) {
  let fd;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
  } catch (e) {
    const code = e.code;
    throw new Error(code === "ELOOP" ? `${path} is a link: name the file it points to` : `${path} cannot be read: ${code ?? "no error code"}`);
  }
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) throw new Error(`${path} is no regular file`);
    if (stat.uid !== process.getuid?.()) throw new Error(`${path} belongs to another user`);
    if (stat.mode & 63) throw new Error(`${path} has mode ${(stat.mode & 511).toString(8).padStart(4, "0")}, which lets others read it: chmod 600 it`);
    const bytes = Buffer.alloc(SECRET_MAX + 1);
    let size = 0;
    for (let n = -1; n !== 0 && size < bytes.length; size += n) n = readSync(fd, bytes, size, bytes.length - size, size);
    if (size > SECRET_MAX) throw new Error(`${path} holds more than 64 KiB`);
    return bytes.subarray(0, size);
  } finally {
    closeSync(fd);
  }
}
const COMMAND_MS = 1e4;
const COMMANDS_MS = 2e4;
function secretCommand(file, program, args, ms) {
  let out;
  const env = Object.fromEntries(["PATH", "HOME", "USER", "LANG"].flatMap((k) => process.env[k] === void 0 ? [] : [[k, process.env[k]]]));
  if (ms <= 0) throw new Error(`the command ${file} did not run: the secret commands used up their ${COMMANDS_MS / 1e3} seconds`);
  try {
    out = execFileSync(program, args, { cwd: homedir(), env, stdio: ["ignore", "pipe", "ignore"], timeout: ms, killSignal: "SIGKILL", maxBuffer: SECRET_MAX, windowsHide: true });
  } catch (e) {
    const { status: status2, signal, code } = e;
    throw new Error(`the command ${file} ${code === "ETIMEDOUT" ? `ran past ${Math.ceil(ms / 1e3)} seconds` : code === "ENOBUFS" ? "printed more than 64 KiB" : typeof status2 === "number" ? `exited with code ${status2}` : signal ? `ended with ${signal}` : `did not run: ${code ?? "no error code"}`}`);
  }
  if (!out.length) throw new Error(`the command ${file} printed nothing`);
  return out;
}
function unlockedKey(key) {
  const path = join(tmpdir(), `cedarloom-key-${randomUUID()}`);
  const fd = openSync(path, constants.O_RDWR | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 384);
  try {
    unlinkSync(path);
    for (let at = 0; at < key.length; ) at += writeSync(fd, key, at, key.length - at, at);
    const checked = spawnSync("/usr/bin/ssh-keygen", ["-y", "-P", "", "-f", "/dev/stdin"], { stdio: [fd, "ignore", "ignore"], timeout: 1e4, killSignal: "SIGKILL" });
    if (checked.error && checked.error.code !== "ETIMEDOUT") throw new Error(`/usr/bin/ssh-keygen did not run: ${checked.error.code ?? "no error code"}`);
    return checked.status === 0;
  } finally {
    closeSync(fd);
  }
}
function credentialsOf(box, own, repo, programs, folders, bound) {
  const refuse = (why) => refusal(`refused start: ${box.name}: ${why}`);
  try {
    return readCredentials(box, own, repo, programs, folders, bound, refuse);
  } catch (e) {
    throw e.refused ? e : refuse(e.message);
  }
}
function workerFolders(box, repo, programs, folders, watch) {
  const clones = [...repo === null ? [] : [git(repo, "rev-parse", "--show-toplevel")], ...Object.values(watch.repos).map((r) => r.path), ...Object.values(watch.owners).flatMap((o) => Object.values(o.repos ?? {}).map((r) => r.path))].filter((path) => typeof path === "string");
  const writable = [STATE, ...clones.flatMap((clone) => [clone, `${clone}.worktrees`]), join(configHome(process.env), "cedarloom")].map(realOr);
  const readable = [...box.reach?.(process.env, programs, configHome(process.env)) ?? [], PLUGIN, ...folders, process.execPath].map(realOr);
  return { readable, writable };
}
function readSecret(key, source, { readable, writable }, deadline, refuse) {
  if (!source) throw refuse(`workers.${key} is not set in the user config, and a sandboxed worker reaches no other credential`);
  if ("app" in source) throw refuse(`workers.${key} is a GitHub App credential, which only workers.tokens.github may be: use a { file } or { command } source`);
  const [path = "", ...args] = "file" in source ? [source.file] : source.command;
  const where = (root) => refuse(`workers.${key}: ${path} lies in ${root}, which a sandboxed worker can ${"file" in source ? "read or " : ""}write: keep it elsewhere, as in ~/.local/share/cedarloom-secrets`);
  if ("file" in source) {
    const real = join(realOr(dirname(path)), basename(path));
    const root = [...writable, ...readable].find((r) => inside(real, r));
    if (root !== void 0) throw where(root);
  }
  let program = "";
  if (!("file" in source)) {
    try {
      program = realpathSync(path);
    } catch (e) {
      throw refuse(`workers.${key}: the command ${path} cannot be found: ${e.code ?? "no error code"}`);
    }
    const root = writable.find((r) => inside(resolve(path), r) || inside(program, r));
    if (root !== void 0) throw where(root);
  }
  try {
    return "file" in source ? secretFile(path) : secretCommand(path, program, args, Math.min(COMMAND_MS, deadline - Date.now()));
  } catch (e) {
    throw refuse(`workers.${key}: ${e.message}`);
  }
}
function configuredApp() {
  const source = resolveConfig({ project: null, skipProject: true, env: process.env }).workers.tokens["github"];
  return source && "app" in source ? source.app : null;
}
function appBotLogin(app) {
  const resolved = resolveConfig({ project: null, skipProject: true, env: process.env });
  const gh = executable("gh");
  const deadline = Date.now() + COMMANDS_MS;
  const pem = readSecret("tokens.github.app.key", app.key, workerFolders(sandbox(resolved.sandbox), null, gh ? [gh] : [], [], resolved.watch), deadline, (why) => new Error(why)).toString("utf8");
  return appSync("login", { client: app.client, privateKeyPem: pem, api: apiBase(process.env["GH_HOST"] || "github.com") }, deadline - Date.now());
}
function readCredentials(box, own, repo, programs, folders, bound, refuse) {
  let resolved;
  try {
    resolved = resolveConfig({ project: repo, skipProject: true, env: process.env });
  } catch (e) {
    throw refuse(`the user config: ${e.message}`);
  }
  const gh = executable("gh");
  if (!gh) throw refuse("gh is in no absolute folder of PATH, and a sandboxed worker runs it");
  const { readable, writable } = workerFolders(box, repo, [...programs, gh], folders, resolved.watch);
  const deadline = Date.now() + COMMANDS_MS;
  const secret = (key2, source) => readSecret(key2, source, { readable, writable }, deadline, refuse);
  const token = (key2, source) => {
    const value2 = secret(key2, source).toString("utf8").trim();
    if (!TOKEN.test(value2)) throw refuse(`workers.${key2} gives no token: it is empty, or holds a space or a character no token has`);
    return value2;
  };
  const value = token(own.key, resolved.workers[own.key]);
  const key = secret("signingKey", resolved.workers.signingKey);
  if (!unlockedKey(key)) throw refuse("workers.signingKey gives no SSH private key without a passphrase: make one with ssh-keygen -N ''");
  let app;
  const providerToken = (name2) => {
    const source = resolved.workers.tokens[name2];
    if (!source || !("app" in source)) return token(`tokens.${name2}`, source);
    const pem = secret(`tokens.${name2}.app.key`, source.app.key).toString("utf8");
    const repository = appRepository(repo, resolved.providers.repository, deadline, (why) => refuse(`workers.tokens.${name2}: ${why}`));
    if (bound !== void 0 && !sameRepo(repository, bound)) throw refuse(`workers.tokens.${name2}: origin now names ${repository}, and this job started on ${bound}: start a new worker`);
    try {
      const api = apiBase(process.env["GH_HOST"] || "github.com");
      const minted = appSync("mint", { client: source.app.client, privateKeyPem: pem, api, ownerRepo: repository, permissions: APP_PERMISSIONS }, deadline - Date.now());
      app = { client: source.app.client, key: pem, api, repo: repository, expires: minted.expiresAt, proxy: Object.fromEntries(PROXY_VARS.flatMap((k) => process.env[k] ? [[k, process.env[k]]] : [])) };
      return minted.token;
    } catch (e) {
      throw refuse(`workers.tokens.${name2}: ${e.message}`);
    }
  };
  const providers = Object.fromEntries([...new Set(Object.values(resolved.providers))].map((name2) => [name2, providerToken(name2)]));
  const tokens = { agent: { env: own.env, value }, providers, ...app ? { app: true } : {} };
  const ownConfig = Object.fromEntries(Object.keys(process.env).filter((k) => k.startsWith("GIT_CONFIG")).map((k) => [k, void 0]));
  const config = (name2) => {
    try {
      return hookFreeGit(repo, void 0, void 0, ownConfig)(...["config", name2]).trim();
    } catch (e) {
      if (e.status === 1) return "";
      throw e;
    }
  };
  const [name, email] = [config("user.name"), config("user.email")];
  if (!name || !email) throw refuse(`git config user.name and user.email must be set for ${repo}: a sandboxed worker commits as that identity`);
  known = [tokens.agent.value, ...Object.values(tokens.providers)];
  return { tokens, key, git: { gh, name, email, provider: resolved.providers.repository, origin: links(resolved.providers.repository).origin() }, domains: resolved.sandboxDomains, network: resolved.sandboxNetwork, writable, ...app ? { app } : {} };
}
function sshDestination(url) {
  if (/^(?:ssh|git\+ssh):\/\//i.test(url)) {
    const m = /^(?:ssh|git\+ssh):\/\/(([^@/:?#\\\s]*@)?[^@/:?#\\\s]+)(?::(\d*))?\/(.*)$/i.exec(url);
    if (!m) return null;
    return { dest: m[1], user: m[2] ?? "", ...m[3] ? { port: m[3] } : {}, path: m[4] };
  }
  if (/^[a-z][a-z0-9+.-]*:\/\/|^[a-z]:[\\/]/i.test(url)) return null;
  const scp = /^(([^@/:\s]+@)?[^@/:\s]+):(.*)$/.exec(url);
  if (!scp) return null;
  return { dest: scp[1], user: scp[2] ?? "", path: scp[3] };
}
function resolveSshHost(sshDest, deadline, refuse) {
  const ssh = executable("ssh");
  if (!ssh) throw refuse(`ssh is in no absolute folder of PATH, and origin's ssh destination ${sshDest.dest} is ssh's to resolve`);
  const left = deadline - Date.now();
  if (left <= 0) throw refuse(`no time was left to resolve origin's ssh destination ${sshDest.dest}`);
  try {
    return /^hostname (\S+)$/m.exec(
      execFileSync(ssh, ["-G", ...sshDest.port ? ["-p", sshDest.port] : [], "--", sshDest.dest], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
        timeout: left,
        killSignal: "SIGKILL",
        windowsHide: true
      })
    )?.[1]?.toLowerCase() ?? "";
  } catch (e) {
    throw refuse(`ssh -G could not resolve origin's ssh destination ${sshDest.dest}: ${e.message.split("\n")[0] ?? ""}`);
  }
}
function refuseOtherOrigin(url, provider) {
  if (provider === "github") return;
  const want = links(provider).origin();
  let at = "";
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "https:") at = parsed.origin;
  } catch {
  }
  if (!want.startsWith("https:")) throw refusal(`refused start: a sandboxed worker pushes over https alone, and ${provider}'s host is ${want}: name an https host in its host variable`);
  if (at !== want) throw refusal(`refused start: a sandboxed worker pushes over https to ${want} alone, and the origin of the clone is ${url}: set an https origin on that host`);
}
function sandboxOrigin(repo, url, provider) {
  return provider === "github" && sshDestination(url) !== null && !ownerSshCommand(repo) ? cloneOriginUrl(url, provider) : url;
}
function ownerSshCommand(repo) {
  try {
    return git(repo, "config", "core.sshCommand").length > 0;
  } catch (e) {
    return e.status !== 1;
  }
}
function cloneOriginUrl(url, provider) {
  if (provider !== "github" || process.env["GIT_SSH_COMMAND"] || process.env["GIT_SSH"]) return url;
  const sshDest = sshDestination(url);
  if (!sshDest) return url;
  let want = "";
  let goes = "";
  try {
    want = normalizeHost(process.env["GH_HOST"] || "github.com").replace(/:\d+$/, "");
    goes = resolveSshHost(sshDest, Date.now() + COMMAND_MS, (why) => new Error(why));
  } catch {
    return url;
  }
  if (!goes || goes !== want && !(want === "github.com" && goes === "ssh.github.com")) return url;
  const gh = links("github");
  const repo = gh.parseRepository(`${sshDest.user}gh-alias:${sshDest.path}`);
  if (!repo) return url;
  try {
    const httpsUrl = gh.cloneUrl(repo);
    const parsed = new URL(httpsUrl);
    return parsed.protocol === "https:" && !credentialed(httpsUrl) ? httpsUrl : url;
  } catch {
    return url;
  }
}
function appRepository(repo, provider, deadline, refuse) {
  let url = "";
  try {
    url = git(repo, "remote", "get-url", "origin");
  } catch (e) {
    const { status: status2, stderr } = e;
    if (status2 !== 2 && status2 !== 128) throw refuse(`git could not read origin's URL: ${(String(stderr ?? "").trim() || e.message).split("\n")[0] ?? ""}`);
  }
  if (provider !== "github" || !url) throw refuse(`the origin of ${repo} names no repository on the host gh asks, and the App's token is limited to it`);
  const sshDest = sshDestination(url);
  if (!sshDest && /^(?:ssh|git\+ssh):\/\//i.test(url)) throw refuse("origin's ssh URL holds a user, host or port ssh -G cannot be given");
  if (sshDest !== null) {
    let want = "";
    try {
      want = normalizeHost(process.env["GH_HOST"] || "github.com").replace(/:\d+$/, "");
    } catch (e) {
      throw refuse(e.message);
    }
    const goes = resolveSshHost(sshDest, deadline, refuse);
    if (goes !== want && !(want === "github.com" && goes === "ssh.github.com")) throw refuse(`origin's ssh destination ${sshDest.dest} goes to ${goes || "no host"}, not to ${want}, the host gh asks`);
    const parsed = links("github").parseRepository(`${sshDest.user}gh-alias:${sshDest.path}`);
    if (!parsed) throw refuse(`the origin of ${repo} names no repository on the host gh asks, and the App's token is limited to it`);
    return parsed;
  }
  const origin = originMatch(url);
  if (!origin || origin.links !== links("github")) throw refuse(`the origin of ${repo} names no repository on the host gh asks, and the App's token is limited to it`);
  return origin.repo;
}
let known = [];
const scrubbed = (text, tokens) => tokens.reduce((t, token) => t.replaceAll(token, "[token]"), text);
function sandboxOf(worker, name, plugins, repo, bound) {
  if (name === void 0) throw new Error("usage: --sandbox is required");
  const box = sandbox(name);
  if (box.name === "none") return { box, plugin: worker.agent === "claude" ? workerPlugin("claude") : PLUGIN, dirs: worker.agent === "claude" ? pluginDirs(plugins) : [], credentials: null };
  if (!box.engine && worker.agent !== "claude") throw refusal(`refused start: ${box.name}: runs Claude Code workers only, and ${worker.agent === "opencode" ? "an OpenCode worker is untested inside it" : `${worker.agent} starts a sandbox of its own, which ${box.name} cannot nest`}`);
  const plugin = workerPlugin(worker.agent);
  const dirs = worker.agent === "claude" ? [.../* @__PURE__ */ new Set([...pluginDirs(plugins, box.name), ...claudeDependencyPluginDirs()])] : [];
  const cli = executable(agent(worker.agent).program);
  if (box.engine && !cli) throw refusal(`refused start: ${box.name}: ${agent(worker.agent).program} is in no absolute folder of PATH, and it names the CLI the container runs`);
  const own = agent(worker.agent).token;
  if (!own) throw refusal(`refused start: ${box.name}: runs no ${worker.agent} worker`);
  const credentials = credentialsOf(box, own, repo, cli ? [cli] : [], [plugin, ...dirs], bound);
  const checked = box.check(credentials.writable);
  if ("refused" in checked) throw refusal(`refused start: ${box.name}: ${checked.refused}`);
  return { box, plugin, dirs, credentials, ...checked.program ? { program: checked.program } : {} };
}
function stageKey(dir, key) {
  mkdirSync(join(dir, "signing"), { mode: 448 });
  const fd = openSync(join(dir, "signing", "key"), constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 256);
  try {
    writeFileSync(fd, key);
  } finally {
    closeSync(fd);
  }
}
const VERSION_MS = 1e4;
const PLUGINS_MS = 2e4;
const BEGUN = Date.now();
const START_MS = 1e5;
const PROBE_MS = 15e3;
function probe(box, boxJob, cli, tokens, env) {
  let proxy = null;
  try {
    proxy = box.proxied?.(boxJob) ? proxyThread() : null;
  } catch (e) {
    throw refusal(`refused start: ${box.name}: ${e.message}`);
  }
  try {
    const job = proxy ? { ...boxJob, port: proxy.port } : boxJob;
    try {
      box.wrap({ file: cli, args: [], env }, job, tokens);
    } catch (e) {
      throw refusal(`refused start: ${box.name}: ${e.message}`);
    }
    if (!box.engine) probeWith(box, job, tokens, env);
  } finally {
    proxy?.close();
  }
}
function probeWith(box, job, tokens, env) {
  const hidden = [tokens.agent.value, ...Object.values(tokens.providers)];
  let why = "";
  for (let tries = 0; tries < 2; tries++) {
    const left = BEGUN + START_MS - Date.now();
    if (left < 1e3) {
      why ||= "no time was left for it before the watcher's limit";
      break;
    }
    let c;
    try {
      c = box.wrap({ file: "/usr/bin/true", args: [], env }, job, tokens);
    } catch (e) {
      throw refusal(`refused start: ${box.name}: ${e.message}`);
    }
    const ran = spawnSync(c.file, c.args, { cwd: job.worktree, env: c.env, stdio: ["ignore", "pipe", "pipe"], encoding: "utf8", timeout: Math.min(PROBE_MS, left), killSignal: "SIGKILL", windowsHide: true });
    if (ran.status === 0) return;
    const out = scrubbed(`${ran.stderr ?? ""}${ran.stdout ?? ""}`.trim(), hidden);
    why = `${ran.error ? ran.error.message : ran.signal ? `signal ${ran.signal}` : `exit code ${ran.status}`}${out ? `: ${out.slice(-1e3)}` : ""}`;
  }
  throw refusal(scrubbed(`refused start: ${box.name}: the sandbox did not start for this job, ${why}`, hidden));
}
const STDERR_GRACE_MS = 2e3;
const LINGER_MS = Number(process.env["CEDARLOOM_LINGER_MS"]) > 0 ? Number(process.env["CEDARLOOM_LINGER_MS"]) : 6e4;
const GRACE = "grace";
const RUN_VARS = /^(PATH|HOME|USER|LOGNAME|LANG|LC_[A-Z_]+|TERM|TMPDIR|COMPOSE_PROJECT_NAME|XDG_STATE_HOME|XDG_CONFIG_HOME)$/;
const PROVIDER_HOSTS = new Set(Object.values(PROVIDER_ENV).flatMap((env) => [env.host, ...env.extra ?? []]));
const runEnv = (k) => RUN_VARS.test(k) || ENGINE_VARS.has(k) || PROVIDER_HOSTS.has(k);
function refuseOldClaude(cli, worker, dir, ms = 2e4) {
  if (worker.agent !== "claude") return;
  const version = (text) => /(\d+)\.(\d+)\.(\d+)/.exec(text)?.slice(1).map(Number);
  const release = JSON.parse(readFileSync(new URL("../../core/release.json", import.meta.url), "utf8"));
  const min = version(String(release.claudeCode ?? ""));
  if (!min) throw new Error("the plugin's core/release.json names no Claude Code minimum in claudeCode");
  const probe2 = spawnSync(cli, ["--version"], { cwd: dir, env: workerEnv(), encoding: "utf8", timeout: ms, killSignal: "SIGKILL", windowsHide: true });
  if (probe2.error) throw probe2.error;
  const have = probe2.status === 0 ? version(probe2.stdout) : void 0;
  const below = !have || ((have[0] ?? 0) - (min[0] ?? 0) || (have[1] ?? 0) - (min[1] ?? 0) || (have[2] ?? 0) - (min[2] ?? 0)) < 0;
  if (below) throw refusal(`refused start: claude --version prints ${have ? have.join(".") : "no version"}, and a worker needs Claude Code ${min.join(".")} or later: run claude update, then restart the watcher`);
}
const inBox = (worker, box) => box?.engine && worker.agent !== "claude" ? { ...worker, mode: "bypassPermissions" } : worker;
function refuseFallback(cli, worker, dir) {
  if (worker.agent !== "antigravity" || worker.mode !== "auto") return;
  const probe2 = spawnSync(cli, ["--print-timeout", "1ms", ...agent(worker.agent).args(worker, "print", "Reply OK.")], { cwd: dir, env: workerEnv(), encoding: "utf8", timeout: 2e4, killSignal: "SIGKILL", windowsHide: true });
  if (probe2.error) throw probe2.error;
  const warned = /--mode \S+ is not available for this account/.exec(probe2.stderr);
  if (warned) throw refusal(`refused start: agy says ${warned[0]}, and its default mode lets a headless worker read no file`);
}
async function run(output, cli, json, name, boxJob, accountArg = "", providerArg = "") {
  const box = sandbox(name), given = JSON.parse(boxJob);
  const worker = inBox(JSON.parse(json), box);
  const account = accountArg ? { id: accountArg, provider: providerArg } : void 0;
  let tokens, app;
  if (box.name !== "none") {
    ({ tokens, app } = tokensOf(readFileSync(0, "utf8"), worker));
    closeSync(0);
  }
  const proxy = box.proxied?.(given) ? await startProxy() : null;
  const job = proxy ? { ...given, port: proxy.port } : given;
  try {
    await runs(output, cli, worker, box, job, tokens, app, account);
  } finally {
    proxy?.close();
    if (box.engine) for (const line of stopContainers(jobContainers([job.worktree], [box.engine])).kept) console.error(`${(/* @__PURE__ */ new Date()).toISOString()} ${line}`);
  }
}
function tokensOf(text, worker) {
  const read = (() => {
    try {
      return JSON.parse(text || "null");
    } catch {
      return null;
    }
  })();
  const providers = read?.providers;
  const strings = typeof providers === "object" && providers !== null && !Array.isArray(providers) && Object.values(providers).every((v) => typeof v === "string");
  const value = read?.agent?.value, own = agent(worker.agent).token;
  const m = read?.mint;
  const proxy = m?.["proxy"];
  const app = m && ["client", "key", "api", "repo"].every((k) => typeof m[k] === "string") && typeof m["expires"] === "number" && typeof proxy === "object" && proxy !== null && Object.values(proxy).every((v) => typeof v === "string") ? m : void 0;
  return { tokens: own && typeof value === "string" && strings ? { agent: { env: own.env, value }, providers, ...app ? { app: true } : {} } : void 0, app };
}
const credentialsInput = (credentials) => JSON.stringify({ ...credentials.tokens, ...credentials.app ? { mint: credentials.app } : {} });
function renewal(app, dir, tokens, hidden) {
  let busy = false, over = false;
  const abort = new AbortController();
  const tick = async () => {
    if (busy || over || Date.now() < app.expires - RENEW_MS) return;
    busy = true;
    try {
      const minted = await mintInChild({ client: app.client, privateKeyPem: app.key, api: app.api, ownerRepo: app.repo, permissions: APP_PERMISSIONS }, { ...process.env, ...app.proxy }, RENEW_CALL_MS, abort.signal);
      if (over) return;
      hidden.push(minted.token);
      tokens.providers["github"] = minted.token;
      writeAppToken(dir, minted.token);
      app.expires = minted.expiresAt;
    } catch (e) {
      if (!over) console.error(scrubbed(`${(/* @__PURE__ */ new Date()).toISOString()} the GitHub App token was not renewed: ${e.message}; tried again in ${RENEW_TICK_MS / 1e3} s`, hidden));
    } finally {
      busy = false;
    }
  };
  const timer = setInterval(() => void tick(), RENEW_TICK_MS);
  timer.unref();
  void tick();
  return () => {
    over = true;
    abort.abort();
    clearInterval(timer);
  };
}
async function runs(output, cli, worker, box, job, tokens, app, account) {
  const hidden = tokens ? [tokens.agent.value, ...Object.values(tokens.providers)] : [];
  if (app && tokens) writeAppToken(job.dir, tokens.providers["github"] ?? "");
  const stopRenewal = app && tokens ? renewal(app, job.dir, tokens, hidden) : () => {
  };
  let signalled = false;
  for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(signal, () => {
    signalled = true;
    stopRenewal();
  });
  const streamed = (c) => new Promise((done) => {
    const child = spawn(c.file, c.args, { cwd: job.worktree, stdio: ["ignore", "inherit", "pipe"], env: c.env, windowsHide: true });
    let tail = "", ended = false, flushed = false;
    const finish = (r) => {
      if (!flushed) {
        flushed = true;
        process.stderr.write(scrubbed(tail, hidden), "latin1");
        done(r);
      }
    };
    const end = (r) => {
      if (ended) return;
      ended = true;
      if (child.stderr.closed) return finish(r);
      const timer = setTimeout(() => {
        child.stderr.destroy();
        finish(r);
      }, STDERR_GRACE_MS);
      child.stderr.once("close", () => {
        clearTimeout(timer);
        finish(r);
      });
    };
    child.stderr.on("data", (chunk) => {
      const keep = Math.max(...hidden.map((token) => token.length)) - 1;
      const text = scrubbed(tail + chunk.toString("latin1"), hidden);
      process.stderr.write(text.slice(0, Math.max(0, text.length - keep)), "latin1");
      tail = text.slice(Math.max(0, text.length - keep));
    });
    child.on("error", (error) => end({ error, signal: null, status: null }));
    child.on("exit", (status2, signal) => end({ signal, status: status2 }));
  });
  const spawned = async (argv) => {
    try {
      const base = account ? { ...wrapped(account, argv), env: withoutClaudeConfigDir(process.env) } : { file: cli, args: argv, env: process.env };
      const c = box.wrap(base, job, tokens);
      return tokens ? await streamed(c) : spawnSync(c.file, c.args, { cwd: job.worktree, stdio: "inherit", env: c.env, windowsHide: true });
    } catch (e) {
      return { error: e, signal: null, status: null };
    }
  };
  const once = async (argv) => {
    const r = await spawned(argv);
    console.error(scrubbed(`${(/* @__PURE__ */ new Date()).toISOString()} worker ended: ${r.error ? `not started: ${r.error.message}` : r.signal ? `signal ${r.signal}` : `exit code ${r.status}`}`, hidden));
    return r;
  };
  const extra = [
    "--settings",
    join(dirname(output), "settings.json"),
    ...worker.agent === "claude" && box.name === "none" ? pluginFolders(job.plugin, job.plugins, account, false).flatMap((d) => ["--plugin-dir", d]) : []
  ];
  const turn = () => new Promise((done) => setImmediate(done));
  try {
    const first = await once(agent(worker.agent).args(worker, "print", PROMPT, extra));
    await turn();
    if (worker.agent === "claude" && !signalled && first.signal === null && !existsSync(join(job.worktree, RESULT))) {
      const text = readFileSync(output, "utf8");
      const last = runsOf(text).at(-1);
      if (last?.session && !agent("claude").limitOf(text, Date.now())) {
        await once(agent(worker.agent).args(worker, "print", last.stopped ? RESUME : NUDGE, [...extra, "--resume", last.session, "--allow-account-switch"]));
        await turn();
      }
    }
  } finally {
    stopRenewal();
    if (app) removeAppToken(job.dir);
  }
  if (!signalled && existsSync(join(job.worktree, RESULT))) await endLingering(dirname(output), hidden);
}
async function endLingering(dir, hidden) {
  const pgid = process.pid;
  const log = (text) => console.error(scrubbed(`${(/* @__PURE__ */ new Date()).toISOString()} processes left after the result: ${text}`, hidden));
  writeFileSync(join(dir, GRACE), "");
  const wait = async (ms) => {
    for (const until = Date.now() + ms; othersInGroup(pgid) && Date.now() < until; ) await new Promise((done) => setTimeout(done, 500));
    return othersInGroup(pgid);
  };
  const signal = (name) => {
    log(`${name} to the group`);
    signalGroup(pgid, name);
  };
  try {
    if (!await wait(LINGER_MS)) return;
    signal("SIGTERM");
    if (await wait(1e4)) signal("SIGKILL");
  } catch (e) {
    log(`group not read, left running: ${e.message}`);
  }
}
const boxJobOf = (dir, worktree, repo, { plugin, dirs, credentials, program: boxProgram }, reads = []) => ({ dir, worktree, repo, plugin, scripts: PLUGIN, plugins: dirs, read: [process.execPath], ...reads.length ? { outputs: reads } : {}, configHome: configHome(process.env), domains: credentials?.domains ?? [], ...credentials?.network ? { network: credentials.network } : {}, ...boxProgram ? { program: boxProgram } : {}, ...credentials ? { git: credentials.git } : {} });
function launch(job, dir, worktree, gitDir, repo, branch, worker, { box, plugin, dirs, credentials, program: boxProgram }, account, given, reads) {
  const cli = requireProgram(agent(worker.agent).program);
  if (worker.agent === "claude") prepareClaude(worktree, join(dir, "settings.json"), pluginFolders(plugin, dirs, account, credentials !== null), account, credentials !== null, reads);
  if (credentials) stageKey(dir, credentials.key);
  const boxJob = boxJobOf(dir, worktree, repo, { plugin, dirs, credentials, ...boxProgram ? { program: boxProgram } : {} }, reads);
  mkdirSync(tempOf(job), { recursive: true, mode: 448 });
  const env = { ...workerEnv(), COMPOSE_PROJECT_NAME: composeProject(repo, job), TMPDIR: tempOf(job) };
  const boxEnv = Object.fromEntries(Object.entries(env).filter(([k]) => runEnv(k)));
  if (credentials) probe(box, boxJob, cli, credentials.tokens, boxEnv);
  const log = openSync(join(dir, "worker.log"), "a", 384);
  const output = openSync(join(dir, "output.jsonl"), "a", 384);
  const args = [fileURLToPath(import.meta.url), "run", join(dir, "output.jsonl"), cli, JSON.stringify(worker), box.name, JSON.stringify(boxJob), ...account ? [account.id, account.provider] : []];
  const child = credentials ? spawn(process.execPath, args, { cwd: dir, env: boxEnv, detached: true, stdio: ["pipe", output, log], windowsHide: true }) : spawn(process.execPath, [...process.execArgv, ...args], { cwd: worktree, env, detached: true, stdio: ["ignore", output, log], windowsHide: true });
  child.on("error", () => {
  });
  child.stdin?.on("error", () => {
  });
  if (credentials) child.stdin?.end(credentialsInput(credentials));
  closeSync(log);
  closeSync(output);
  if (child.pid === void 0) throw new Error(`${agent(worker.agent).program} did not start`);
  const pid = child.pid;
  child.unref();
  try {
    writeJob(jobsDir(), { job, pid, started: startTime(pid) ?? "", repo, worktree, gitDir, branch, ...given ? { given } : {}, agent: worker.agent, sandbox: box.name, ...account ? { account: account.id, accountsProvider: account.provider } : {}, ...credentials?.app ? { app: credentials.app.repo } : {}, ...reads.length ? { reads } : {} });
  } catch (e) {
    signalGroup(pid, "SIGKILL");
    throw e;
  }
}
function start(argv) {
  let boxed;
  let account;
  const excluded = [...EXCLUDED];
  return startJob(argv, jobsDir(), excluded, ({ job, dir, worktree, gitDir, repo, branch, worker, brief, given, reads }) => {
    refuseOldClaude(requireProgram(agent(worker.agent).program), worker, dir, boxed?.credentials ? VERSION_MS : void 0);
    refuseFallback(requireProgram(agent(worker.agent).program), inBox(worker, boxed?.box), dir);
    writeBrief(worktree, brief);
    writeFileSync(join(dir, "brief.md"), brief, { flag: "wx" });
    try {
      launch(job, dir, worktree, gitDir, repo, branch, worker, boxed, account, given, reads);
    } catch (e) {
      try {
        boxed?.box.remove?.(dir);
      } catch {
      }
      throw e;
    }
  }, ["plugins", "sandbox", "account", "accounts-provider"], (worker, values) => {
    const plugins = pluginsOf(values["plugins"]);
    if (values["sandbox"] === void 0) throw new Error("usage: --sandbox is required");
    const boxName = sandbox(values["sandbox"]).name;
    account = accountOf(worker, values["account"], values["accounts-provider"], boxName);
    boxed = sandboxOf(worker, values["sandbox"], plugins, values["repo"]);
    excluded.push(...boxed.box.excluded ?? []);
    return cloned({ sandbox: boxed.box.name }) ? { clone: true, provider: boxed.credentials.git.provider } : false;
  });
}
const PATH = /^(?!-)[^\0\n]{1,4096}$/;
const REGENERATE = fileURLToPath(new URL("regenerate.mjs", import.meta.url));
function regenerateSpec(text) {
  const v = JSON.parse(text);
  const lines = (a, max, ok) => Array.isArray(a) && a.length >= 1 && a.length <= max && a.every(ok);
  if (typeof v !== "object" || v === null || Array.isArray(v) || Object.keys(v).some((k) => !["files", "commands", "gate", "base", "head", "config", "engine"].includes(k))) throw new Error("usage: the spec must be { files, commands, gate, base, head, config, engine }");
  if (!lines(v["files"], 1e3, (x) => typeof x === "string" && PATH.test(x))) throw new Error("usage: the spec's files must be 1 to 1000 paths");
  if (!lines(v["commands"], MAX_STEPS, containerLine)) throw new Error(`usage: the spec's commands must be 1 to ${MAX_STEPS} command lines`);
  if (!containerLine(v["gate"])) throw new Error("usage: the spec's gate must be a command line");
  if (typeof v["base"] !== "string" || !v["base"]) throw new Error("usage: the spec's base must be a branch name");
  if (typeof v["head"] !== "string" || !COMMIT.test(v["head"])) throw new Error("usage: the spec's head must be a full commit id");
  if (!DEV_CONFIGS.includes(v["config"])) throw new Error(`usage: the spec's config must be one of ${DEV_CONFIGS.join(", ")}`);
  if (!(v["engine"] === null || typeof v["engine"] === "string" && /^[A-Za-z0-9_./-]{1,4096}$/.test(v["engine"]) && !v["engine"].startsWith("-"))) throw new Error("usage: the spec's engine must be a program or null");
  return v;
}
function regenerate(argv) {
  const { values } = parseArgs({ args: argv, options: { repo: { type: "string" }, branch: { type: "string" }, merge: { type: "string" }, "spec-file": { type: "string" }, "worktrees-beside-clone": { type: "boolean" } }, strict: true });
  const { repo, branch, merge, "spec-file": specFile, "worktrees-beside-clone": beside } = values;
  if (!repo || !isAbsolute(repo)) throw new Error("usage: --repo must be an absolute path");
  if (!branch || !merge || !specFile) throw new Error("usage: --branch, --merge and --spec-file are required");
  mergeArg(merge);
  const spec = regenerateSpec(readFileSync(specFile, "utf8"));
  for (const name of [branch, spec.base]) git(repo, "check-ref-format", "--branch", name);
  const { job, worktree } = prepareJob({ repo, from: branch, merge, beside, root: jobsDir(), excluded: [], clone: false }, (job2, dir, worktree2, gitDir) => {
    const head = git(worktree2, "rev-parse", "HEAD");
    if (head !== spec.head) throw new Error(`${branch} moved to ${head} since the watcher checked ${spec.head}`);
    writeFileSync(join(dir, "spec.json"), `${JSON.stringify(spec, null, 2)}
`, { flag: "wx" });
    const log = openSync(join(dir, "regenerate.log"), "a", 384);
    mkdirSync(tempOf(job2), { mode: 448 });
    const child = spawn(process.execPath, [REGENERATE, dir, branch], { cwd: worktree2, env: { ...workerEnv(), COMPOSE_PROJECT_NAME: composeProject(repo, job2), TMPDIR: tempOf(job2) }, detached: true, stdio: ["ignore", log, log], windowsHide: true });
    child.on("error", () => {
    });
    closeSync(log);
    if (child.pid === void 0) throw new Error("regenerate.mjs did not start");
    const pid = child.pid;
    child.unref();
    try {
      writeJob(jobsDir(), { job: job2, pid, started: startTime(pid) ?? "", repo, worktree: worktree2, gitDir, branch, script: true });
    } catch (e) {
      signalGroup(pid, "SIGKILL");
      throw e;
    }
  });
  return { job, worktree, branch };
}
const ASIDE = ".before-continue";
const CONTINUE = "The previous run stopped before its end; continue from the worktree's state.";
function continuedBrief(file, copy) {
  const text = file === void 0 ? readFileSync(copy, "utf8") : readBrief(file);
  return file !== void 0 || text.trimEnd().endsWith(CONTINUE) ? text : `${text.trimEnd()}

${CONTINUE}
`;
}
function continueJob(id, argv) {
  const old = readJob(jobsDir(), id);
  if ("script" in old) throw new Error("a regenerate job runs no agent to continue");
  if (running(old)) throw new Error("the worker is running; stop it first");
  const foreign = cloned(old) ? foreignGit(old.worktree) : null;
  if (foreign) throw new Error(`the job's clone is kept: ${foreign}`);
  const { values } = parseArgs({ args: argv, options: Object.fromEntries(["agent", "permission-mode", "model", "effort", "plugins", "account", "accounts-provider", "sandbox", "brief-file"].map((o) => [o, { type: "string" }])), strict: true });
  if (values["permission-mode"] === void 0) throw new Error("usage: --permission-mode is required");
  const worker = workerOf(values);
  const plugins = pluginsOf(values["plugins"]);
  refuseHooksOff(worker, values["sandbox"]);
  if (values["sandbox"] === void 0) throw new Error("usage: --sandbox is required");
  const account = accountOf(worker, values["account"], values["accounts-provider"], sandbox(values["sandbox"]).name);
  const boxed = sandboxOf(worker, values["sandbox"], plugins, old.repo, old.app);
  const clone = cloned(old);
  if (clone && credentialed(git(old.worktree, "remote", "get-url", "origin"))) throw refusal("refused start: the origin URL of the job's clone carries a user name or password, which the sandboxed worker would read: start a new worker");
  if (clone !== cloned({ sandbox: boxed.box.name })) throw new Error(`the job's worktree is ${clone ? "a clone of its own" : "a linked worktree of the clone"}, and sandbox ${boxed.box.name} runs in ${clone ? "a linked worktree" : "a clone of its own"}: continue it with its own sandbox, or start a new worker`);
  refuseOldClaude(requireProgram(agent(worker.agent).program), worker, join(jobsDir(), id), boxed.credentials ? VERSION_MS : void 0);
  refuseFallback(requireProgram(agent(worker.agent).program), inBox(worker, boxed.box), join(jobsDir(), id));
  const next = continuedBrief(values["brief-file"], join(jobsDir(), id, "brief.md"));
  if (inside(resolve(old.worktree), join(jobsDir(), id))) throw new Error("the job's worktree lies in its job folder, which continue removes: start a new worker");
  const job = randomUUID();
  const dir = join(jobsDir(), job);
  const worktree = old.worktree;
  agent(worker.agent).refuseBranchHooks(worktree, mainCheckout(old.repo));
  const found = jobContainers([worktree], void 0, () => id);
  const containers = removeContainers(old.given ? createdSince(found, old.given) : found);
  mkdirSync(dir, { mode: 448 });
  const aside = [];
  try {
    let folder = false;
    try {
      folder = lstatSync(join(worktree, ".cedarloom")).isDirectory();
    } catch {
    }
    if (folder) {
      for (const file of [BRIEF, RESULT]) {
        try {
          renameSync(join(worktree, file), join(worktree, `${file}${ASIDE}`));
          aside.push(file);
        } catch (e) {
          if (e.code !== "ENOENT") throw e;
        }
      }
    }
    writeBrief(worktree, next);
    writeFileSync(join(dir, "brief.md"), next, { flag: "wx" });
    launch(job, dir, worktree, clone ? join(worktree, ".git") : old.gitDir, old.repo, old.branch, worker, boxed, account, old.given, old.reads ?? []);
  } catch (e) {
    try {
      rmSync(join(dir, "signing"), { recursive: true, force: true });
    } catch {
    }
    try {
      boxed.box.remove?.(dir);
    } catch {
    }
    for (const file of aside) renameSync(join(worktree, `${file}${ASIDE}`), join(worktree, file));
    rmSync(dir, { recursive: true, force: true });
    throw e;
  }
  const kept = [], left = [];
  for (const file of aside) {
    try {
      rmSync(join(worktree, `${file}${ASIDE}`), { force: true });
    } catch (e) {
      kept.push(e.message);
    }
  }
  for (const path of [join(jobsDir(), id, "signing"), join(jobsDir(), id)]) {
    try {
      rmSync(path, { recursive: true, force: true });
    } catch (e) {
      left.push(e.message);
    }
  }
  try {
    boxed.box.remove?.(join(jobsDir(), id));
  } catch (e) {
    left.push(e.message);
  }
  return { job, worktree, branch: old.branch, containers, ...kept.length ? { aside: kept.join("; ") } : {}, ...left.length ? { left: left.join("; ") } : {} };
}
const quoted = (s) => `'${s.replaceAll("'", `'\\''`)}'`;
function sessionOf(id, job) {
  if ("script" in job || job.agent === "antigravity" || job.agent === "codex" && CONTAINER_SANDBOXES.includes(job.sandbox)) return null;
  let output = "";
  try {
    output = readFileSync(join(jobsDir(), id, "output.jsonl"), "utf8");
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
  if (job.agent === "claude") {
    const sid = runsOf(output).findLast((r) => r.session !== null)?.session ?? null;
    if (job.accountsProvider?.includes("/")) return null;
    const acc = typeof job.account === "string" && CSWAP_ACCOUNT.test(job.account) ? job.account : void 0;
    return sid ? { id: sid, open: `cd ${quoted(job.worktree)} && ${acc ? `cswap run ${acc} -- --resume ${sid}` : `claude --resume ${sid}`}` } : null;
  }
  if (job.agent === "codex") {
    for (const line of output.split("\n")) {
      let v;
      try {
        v = JSON.parse(line);
      } catch {
        continue;
      }
      if (v?.type === "thread.started" && typeof v.thread_id === "string" && JOB_ID.test(v.thread_id)) {
        return { id: v.thread_id, open: `cd ${quoted(job.worktree)} && codex resume ${v.thread_id}` };
      }
    }
    return null;
  }
  for (const line of output.split("\n")) {
    let v;
    try {
      v = JSON.parse(line);
    } catch {
      continue;
    }
    if (typeof v?.sessionID === "string" && OPENCODE_SESSION.test(v.sessionID)) {
      return { id: v.sessionID, open: `cd ${quoted(job.worktree)} && opencode --session ${v.sessionID}` };
    }
  }
  return null;
}
function status(id) {
  const job = readJob(jobsDir(), id);
  const out = statusOf(id, job);
  const session = sessionOf(id, job);
  return "script" in job ? { ...out, session: null } : { ...out, session, sandbox: job.sandbox, repo: job.repo };
}
function statusOf(id, job) {
  if (running(job) && !existsSync(join(jobsDir(), id, GRACE))) return { job: id, status: "running", worktree: job.worktree, temp: tempOf(id), branch: job.branch, result: null };
  let result;
  try {
    result = readResult("script" in job ? join(jobsDir(), id) : job.worktree, () => git(job.repo, "remote", "get-url", "origin"));
  } catch (e) {
    return { job: id, status: "failed", worktree: job.worktree, temp: tempOf(id), branch: job.branch, result: null, reason: e.message };
  }
  if (!result) {
    if ("script" in job) return { job: id, status: "failed", worktree: job.worktree, temp: tempOf(id), branch: job.branch, result: null, reason: `the regenerate job ended without ${RESULT}` };
    let output = "", at = Date.now();
    try {
      const fd = openSync(join(jobsDir(), id, "output.jsonl"), "r");
      try {
        at = fstatSync(fd).mtimeMs;
        output = readFileSync(fd, "utf8");
      } finally {
        closeSync(fd);
      }
    } catch {
    }
    const runs2 = runsOf(output);
    const limit = agent(job.agent).limitOf(output, at);
    if (limit) return { job: id, status: "failed", worktree: job.worktree, temp: tempOf(id), branch: job.branch, result: null, reason: `the worker stopped at the ${job.agent} usage limit`, limit: { agent: job.agent, resetsAt: limit.resetsAt === null ? null : new Date(limit.resetsAt).toISOString() } };
    if (deniedReads(output)) return { job: id, status: "failed", worktree: job.worktree, temp: tempOf(id), branch: job.branch, result: null, reason: "refused start: the agent denied the worker its file reads, as its permission mode allows none in a headless run", refused: true };
    const reason = runs2.length > 1 && runs2.at(-1)?.stopped && runs2.at(-2)?.stopped ? "the worker ended its turn while a subagent still ran, also after its one resume, and the session stopped the subagent" : `the worker ended without ${RESULT}`;
    return { job: id, status: "failed", worktree: job.worktree, temp: tempOf(id), branch: job.branch, result: null, reason };
  }
  return { job: id, status: result.reason === null ? "done" : "failed", worktree: job.worktree, temp: tempOf(id), branch: job.branch, result };
}
function stop(id) {
  const job = readJob(jobsDir(), id);
  if (!running(job) && !(startTime(job.pid, { excludeExited: true }) === null && othersInGroup(job.pid))) {
    removeAppToken(join(jobsDir(), id));
    return { job: id, stopped: false, reason: "the worker is not running", ...containersOf(job) };
  }
  signalGroup(job.pid, "SIGCONT");
  signalGroup(job.pid, "SIGTERM");
  const wait = new Int32Array(new SharedArrayBuffer(4));
  for (let i = 0; i < 20 && groupAlive(job.pid); i++) Atomics.wait(wait, 0, 0, 500);
  signalGroup(job.pid, "SIGKILL");
  removeAppToken(join(jobsDir(), id));
  return { job: id, stopped: true, ...containersOf(job) };
}
function containersOf(job) {
  const box = engineOf(job);
  if (!box) return {};
  try {
    requireProgram(box);
  } catch {
    return { containers: { stopped: [], kept: [`${box} not found on PATH: its containers not read`] } };
  }
  const found = jobContainers([job.worktree], [box]);
  for (const c of found.containers.filter((c2) => c2.running)) {
    try {
      engine(c.engine, ["unpause", c.id]);
    } catch {
    }
  }
  return { containers: stopContainers(found) };
}
const engineOf = (job) => "sandbox" in job ? sandbox(job.sandbox).engine : void 0;
function pauseContainers(job, command) {
  const box = engineOf(job);
  if (!box) return {};
  const found = jobContainers([job.worktree], [box]);
  const kept = [...found.kept];
  for (const c of found.containers.filter((c2) => c2.running)) {
    try {
      engine(c.engine, [command, c.id]);
    } catch (e) {
      kept.push(`${c.name} not ${command}d: ${firstLine(e)}`);
    }
  }
  return kept.length ? { kept } : {};
}
function pause(id) {
  const job = readJob(jobsDir(), id);
  if (!running(job) || !signalGroup(job.pid, "SIGSTOP")) return { job: id, paused: false, reason: "the worker is not running" };
  if ("app" in job && job.app) try {
    process.kill(job.pid, "SIGCONT");
  } catch {
  }
  return { job: id, paused: true, ...pauseContainers(job, "pause") };
}
function resume(id) {
  const job = readJob(jobsDir(), id);
  if (!running(job) || !signalGroup(job.pid, "SIGCONT")) return { job: id, resumed: false, reason: "the worker is not running" };
  return { job: id, resumed: true, ...pauseContainers(job, "unpause") };
}
function otherHolder(root, id, worktree) {
  const real = (path) => {
    try {
      return realpathSync(path);
    } catch {
      return resolve(path);
    }
  };
  const paths = /* @__PURE__ */ new Set([resolve(worktree), real(worktree)]);
  return readdirSync(root).find((name) => {
    if (name === id || !JOB_ID.test(name)) return false;
    try {
      const other = readJob(root, name).worktree;
      return typeof other === "string" && (paths.has(resolve(other)) || paths.has(real(other)));
    } catch {
      return false;
    }
  });
}
function removeJob(root, id, job, mode = {}) {
  const holder = otherHolder(root, id, job.worktree);
  const dropBox = () => {
    if (!job.sandbox) return {};
    try {
      sandbox(job.sandbox).remove?.(join(root, id));
      return {};
    } catch (e) {
      return { left: e.message };
    }
  };
  if (job.given && mode.salvage !== void 0) return { job: id, removed: false, reason: "its worktree is its caller's, which cleanup keeps: nothing to salvage" };
  if (holder) {
    const worktree = `kept: job ${holder} holds it`;
    if (mode.dryRun) return { job: id, removed: false, dryRun: true, wouldRemove: true, worktree };
    const left2 = dropBox();
    rmSync(join(root, id), { recursive: true, force: true });
    return { job: id, removed: true, worktree, ...left2 };
  }
  if (job.given) {
    const worktree = "kept: its caller's";
    if (mode.dryRun) return { job: id, removed: false, dryRun: true, wouldRemove: true, worktree };
    const containers2 = createdSince(jobContainers([job.worktree], void 0, () => id), job.given);
    const left2 = dropBox();
    rmSync(join(root, id), { recursive: true, force: true });
    return { job: id, removed: true, worktree, containers: removeContainers(containers2), ...left2 };
  }
  const foreign = cloned(job) && existsSync(job.worktree) ? foreignGit(job.worktree) : null;
  if (foreign) return { job: id, removed: false, reason: foreign, ...mode.dryRun ? { dryRun: true } : {} };
  const containers = mode.dryRun ? { containers: [], kept: [] } : jobContainers([job.worktree], void 0, () => id);
  const go = decide(id, job, mode);
  if ("out" in go) return go.out;
  dropWorktree(job.repo, job.worktree, cloned(job));
  const left = dropBox();
  rmSync(join(root, id), { recursive: true, force: true });
  return { job: id, removed: true, ...go.salvaged ? { salvaged: go.salvaged } : {}, containers: removeContainers(containers), ...left };
}
function cleanup(id, mode) {
  const job = readJob(jobsDir(), id);
  if (running(job)) return { job: id, removed: false, reason: "the worker is running; stop it first" };
  return removeJob(jobsDir(), id, job, mode);
}
function capabilitiesAgent(argv) {
  const { values } = parseArgs({ args: argv, options: { agent: { type: "string" } }, strict: true });
  return workerOf({ agent: values["agent"] }).agent;
}
function capabilities(argv) {
  const a = capabilitiesAgent(argv);
  return { permissionMode: true, plugins: a === "claude", worktreesBesideClone: true, terminalCommand: false, needsYou: false, limit: true, link: a !== "antigravity", account: a === "claude", worktree: true, read: true };
}
function main() {
  const [command, ...rest] = process.argv.slice(2);
  if (command === "run") return void run(rest[0] ?? "", rest[1] ?? "", rest[2] ?? "", rest[3] ?? "", rest[4] ?? "", rest[5] ?? "", rest[6] ?? "");
  try {
    const out = command === "capabilities" ? capabilities(rest) : command === "start" ? start(rest) : command === "regenerate" ? regenerate(rest) : command === "status" ? status(rest[0] ?? "") : command === "stop" ? stop(rest[0] ?? "") : command === "pause" ? pause(rest[0] ?? "") : command === "resume" ? resume(rest[0] ?? "") : command === "cleanup" ? cleanup(rest[0] ?? "", cleanupMode(rest.slice(1))) : command === "continue" ? continueJob(rest[0] ?? "", rest.slice(1)) : (() => {
      throw new Error("usage: plain.mjs capabilities|start|regenerate|status|stop|pause|resume|cleanup|continue");
    })();
    console.log(JSON.stringify(out));
    if ("removed" in out && !out.removed) process.exitCode = 1;
  } catch (e) {
    console.error(scrubbed(String(e.message), known).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "?"));
    process.exitCode = e.refused ? 3 : 2;
  }
}
const isMain = () => {
  try {
    return realpathSync(process.argv[1] ?? "") === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
};
if (isMain()) main();
export {
  CEDARLOOM,
  INLINE,
  NUDGE,
  PLUGINS_MS,
  accountOf,
  appBotLogin,
  boxJobOf,
  capabilitiesAgent,
  checkReads,
  cloneOriginUrl,
  composeProject,
  configuredApp,
  continuedBrief,
  credentialsInput,
  excludeIn,
  git,
  inside,
  mergeArg,
  mergeInto,
  otherHolder,
  pluginDirs,
  pluginFolders,
  pluginsOf,
  prepareClaude,
  probe,
  quoted,
  realOr,
  refusal,
  refuseFallback,
  refuseUnloaded,
  regenerateSpec,
  removeJob,
  renewal,
  runEnv,
  sandboxOf,
  sandboxOrigin,
  stageKey,
  startJob,
  stateDir,
  tokensOf,
  unloaded,
  workerEnv,
  workerPlugin,
  workerSettings,
  wrapped
};
