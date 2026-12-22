import { execFileSync, spawn } from "node:child_process";
import { appendFileSync, closeSync, constants, existsSync, fstatSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync, writeSync } from "node:fs";
import { open } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { agent } from "../agent/contract.mjs";
import { configDir } from "../agent/opencode.mjs";
import { accountOf, boxJobOf, capabilitiesAgent, composeProject, credentialsInput, git, pluginDirs, pluginFolders, pluginsOf, prepareClaude, probe, quoted, refusal, removeJob, renewal, runEnv, sandboxOf, stageKey, startJob, stateDir, tokensOf, workerEnv, workerPlugin, wrapped } from "./plain.mjs";
import { EXCLUDED, PROMPT, readResult, writeBrief } from "./worker-files.mjs";
import { groupAlive, signalGroup } from "../../core/process-group.mjs";
import { readJob, writeJob } from "./process.mjs";
import { sandbox } from "../sandbox/contract.mjs";
import { startProxy } from "../sandbox/proxy.mjs";
import { removeAppToken, writeAppToken } from "../sandbox/srt.mjs";
import { cleanupMode, readSmall } from "./salvage.mjs";
import { requireProgram, startTime } from "../../core/lock.mjs";
const SELF = fileURLToPath(import.meta.url);
const LAUNCH_WAIT = 3e4;
const jobsDir = () => stateDir("session/terminal");
const TOKENS = "tokens";
const START_LIMIT = 95e3;
const BEGAN = Date.now() - process.uptime() * 1e3;
const stateFolder = (dir, job) => job.sandbox ? join(dir, "tmp") : dir;
const CLAUDE_VARS = ["CLAUDE_CONFIG_DIR", "CLAUDE_CODE_PLUGIN_CACHE_DIR", "CLAUDE_CODE_PLUGIN_DIRS"];
function prefix(given) {
  if (given !== void 0) {
    let argv;
    try {
      argv = JSON.parse(given);
    } catch {
      argv = null;
    }
    if (!Array.isArray(argv) || !argv.length || argv.some((a) => typeof a !== "string" || !a)) throw new Error("usage: --terminal-command must be a JSON list of non-empty strings, the program first");
    return argv;
  }
  if (process.platform === "darwin") return ["open", "-a", "Terminal"];
  if (process.platform === "linux") return ["x-terminal-emulator", "-e"];
  throw new Error(`no default terminal on ${process.platform}: set terminalCommand`);
}
function terminalStatus({ alive: alive2, state, result, error, writing }) {
  if (result) return { status: result.reason === null ? "done" : "failed", result };
  if (error && !(alive2 && writing)) return { status: "failed", result: null, reason: error };
  if (alive2) return state === "needs-you" ? { status: "needs-you", result: null, reason: "the worker waits for a person in its terminal window" } : { status: "running", result: null };
  return { status: "stopped", result: null };
}
const alive = (job) => job.pid !== void 0 && startTime(job.pid) === job.started;
function start(argv) {
  let dirs = [];
  let account;
  let boxed2;
  const excluded = [...EXCLUDED];
  return startJob(argv, jobsDir(), excluded, ({ job, dir, worktree, gitDir, repo, branch, worker, brief, values, given, reads }) => {
    const launch = prefix(values["terminal-command"]);
    const [first = "", ...rest] = launch;
    const launcher = isAbsolute(first) ? first : requireProgram(first);
    const cli = requireProgram(agent(worker.agent).program);
    writeBrief(worktree, brief);
    const record2 = { job, repo, worktree, gitDir, branch, ...given ? { given } : {}, ...boxed2 ? { sandbox: boxed2.box.name } : {} };
    const states = stateFolder(dir, record2);
    if (boxed2) mkdirSync(states, { mode: 448 });
    const write = (name, value) => `printf '%s' ${value} > ${quoted(join(states, `${name}.`))}$$.tmp && mv ${quoted(join(states, `${name}.`))}$$.tmp ${quoted(join(states, name))}`;
    const working = { hooks: [{ type: "command", command: write("state", "running") }] };
    const settings = {
      hooks: {
        Notification: [{ matcher: "permission_prompt|idle_prompt|elicitation_dialog|elicitation_url_dialog", hooks: [{ type: "command", command: write("state", "needs-you") }] }],
        UserPromptSubmit: [working],
        PreToolUse: [{ matcher: "*", ...working }],
        PostToolUse: [{ matcher: "*", ...working }]
      }
    };
    const folders = worker.agent !== "claude" ? [] : boxed2 ? pluginFolders(boxed2.plugin, boxed2.dirs, account, true) : pluginFolders(account ? workerPlugin("claude") : "", dirs, account, false);
    if (worker.agent === "claude") prepareClaude(worktree, join(dir, "settings.json"), folders, account, boxed2 !== void 0, reads, settings);
    const extra = worker.agent === "claude" ? ["--settings", join(dir, "settings.json"), ...boxed2 ? [] : folders.flatMap((d) => ["--plugin-dir", d])] : [];
    const cliArgs = agent(worker.agent).args(worker, "session", PROMPT, extra);
    const execArgv = account ? (() => {
      const w = wrapped(account, cliArgs);
      return [w.file, ...w.args];
    })() : [cli, ...cliArgs];
    let runner;
    let handed = !boxed2?.credentials;
    try {
      if (boxed2?.credentials) {
        stageKey(dir, boxed2.credentials.key);
        const boxJob = boxJobOf(dir, worktree, repo, boxed2, reads);
        const env = { ...workerEnv(), COMPOSE_PROJECT_NAME: composeProject(repo, job), TMPDIR: states };
        const run = { file: cli, args: cliArgs, env: Object.fromEntries(Object.entries(env).filter(([k]) => runEnv(k))) };
        probe(boxed2.box, boxJob, cli, boxed2.credentials.tokens, run.env);
        record2.box = { worker, job: boxJob, run };
        execFileSync("mkfifo", ["-m", "600", join(dir, TOKENS)], { stdio: "ignore" });
      }
      const script = join(dir, "run.sh");
      writeFileSync(script, [
        "#!/bin/sh",
        `# CedarLoom worker ${job}: records its process, then becomes ${boxed2 ? "the runner of " : ""}${agent(worker.agent).program}${boxed2 ? ` in ${boxed2.box.name}` : ""} in the worktree.`,
        "unset GIT_DIR GIT_WORK_TREE GIT_COMMON_DIR GIT_INDEX_FILE GIT_OBJECT_DIRECTORY GIT_ALTERNATE_OBJECT_DIRECTORIES GIT_NAMESPACE GIT_PREFIX",
        // In the script, since the window's environment is the terminal app's, not this call's.
        `export COMPOSE_PROJECT_NAME=${quoted(composeProject(repo, job))}`,
        // Claude Code's config and plugin folders as the plugin listing of workerSettings read them, which the window's own may differ from.
        // With an --account, unset CLAUDE_CONFIG_DIR so the accounts provider's wrap sets the account profile's own without warning.
        ...CLAUDE_VARS.map((k) => {
          const v = account && k === "CLAUDE_CONFIG_DIR" ? void 0 : process.env[k];
          return v === void 0 ? `unset ${k}` : `export ${k}=${quoted(v)}`;
        }),
        // The Codex home whose CedarLoom hooks the start checked (refuseHooksOff), which the window's own may differ from.
        ...worker.agent === "codex" ? [`export CODEX_HOME=${quoted(process.env["CODEX_HOME"] || join(homedir(), ".codex"))}`] : [],
        // The OpenCode config folder whose plugins the start checked (refuseHooksOff).
        ...worker.agent === "opencode" ? [`export OPENCODE_CONFIG_DIR=${quoted(configDir(process.env))}`] : [],
        `cd ${quoted(worktree)} || exit 1`,
        // A sandboxed job's runner holds its tokens in memory, so no Node.js option of the window's environment loads code into it.
        ...boxed2 ? ["unset NODE_OPTIONS"] : [],
        // The job folder, not the job id: the window's environment may set another XDG_STATE_HOME than this call's.
        `${quoted(process.execPath)} ${quoted(SELF)} record ${quoted(dir)} "$$" || exit 1`,
        // A sandboxed job's runner reads its tokens from the FIFO: this script holds none.
        boxed2 ? `exec ${quoted(process.execPath)} ${quoted(SELF)} boxed ${quoted(dir)}` : `exec ${execArgv.map(quoted).join(" ")}`,
        ""
      ].join("\n"), { mode: 448 });
      writeJob(jobsDir(), record2);
      const log = openSync(join(dir, "launch.log"), "a");
      const child = spawn(launcher, [...rest, script], { cwd: dir, env: workerEnv(), detached: true, stdio: ["ignore", log, log], windowsHide: true });
      child.on("error", () => {
      });
      closeSync(log);
      if (child.pid === void 0) throw new Error(`${first} did not start`);
      child.unref();
      const pause2 = new Int32Array(new SharedArrayBuffer(4));
      const said = (line) => readFileSync(join(dir, "launch.log"), "utf8").trim().split("\n").at(line === "first" ? 0 : -1) || "nothing";
      const until = Math.min(Date.now() + LAUNCH_WAIT, boxed2 ? BEGAN + START_LIMIT : Infinity);
      for (runner = readJob(jobsDir(), job); runner.pid === void 0 || !handed; runner = readJob(jobsDir(), job)) {
        if (runner.pid === void 0) {
          if (Date.now() > until) throw new Error(`no worker started in a terminal window in time: check terminalCommand; the launcher said: ${said("first")}`);
        } else {
          if (!alive(runner)) throw new Error(`the terminal window's worker ended before it took its credentials: ${said("last")}`);
          if (Date.now() > until) throw new Error(`the terminal window's worker took no credentials in time, so it was ended: ${said("last")}`);
          handed = handTokens(join(dir, TOKENS), credentialsInput(boxed2.credentials));
        }
        if (runner.pid === void 0 || !handed) Atomics.wait(pause2, 0, 0, 250);
      }
    } catch (e) {
      try {
        if (!handed && runner?.pid !== void 0 && alive(runner)) end(runner);
      } catch {
      }
      try {
        boxed2?.box.remove?.(dir);
      } catch {
      }
      throw e;
    } finally {
      if (boxed2?.credentials) rmSync(join(dir, TOKENS), { force: true });
    }
  }, ["terminal-command", "plugins", "account", "accounts-provider", "sandbox"], (worker, values) => {
    const plugins = pluginsOf(values["plugins"]);
    const name = values["sandbox"] ?? "none";
    account = accountOf(worker, values["account"], values["accounts-provider"], sandbox(name).name);
    if (name === "none") {
      dirs = worker.agent === "claude" ? pluginDirs(plugins) : [];
      return false;
    }
    if (name !== "srt") throw refusal(`refused start: ${name}: runs no terminal worker, which srt alone sandboxes`);
    if (process.platform !== "linux") throw refusal(`refused start: srt: runs a terminal worker on Linux only, as on ${process.platform} it would reach every terminal of the user: use the plain session provider for a sandboxed worker there`);
    boxed2 = sandboxOf(worker, name, plugins, values["repo"]);
    excluded.push(...boxed2.box.excluded ?? []);
    return { clone: true, provider: boxed2.credentials.git.provider };
  });
}
function handTokens(path, text) {
  let fd;
  try {
    fd = openSync(path, constants.O_WRONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
  } catch (e) {
    if (e.code === "ENXIO") return false;
    throw e;
  }
  try {
    if (!fstatSync(fd).isFIFO()) throw new Error(`${path} is no FIFO`);
    const bytes = Buffer.from(text);
    const pause2 = new Int32Array(new SharedArrayBuffer(4));
    for (let at = 0, tries = 0; at < bytes.length; ) {
      try {
        at += writeSync(fd, bytes, at);
      } catch (e) {
        if (e.code !== "EAGAIN" || ++tries > 100) throw e;
        Atomics.wait(pause2, 0, 0, 20);
      }
    }
  } finally {
    closeSync(fd);
  }
  return true;
}
function groupsUnder(pid) {
  const stats = readdirSync("/proc").filter((name) => /^\d+$/.test(name)).flatMap((name) => {
    try {
      const [, parent, group] = readFileSync(`/proc/${name}/stat`, "utf8").replace(/^.*\) /s, "").split(" ");
      return [{ pid: Number(name), parent: Number(parent), group: Number(group) }];
    } catch {
      return [];
    }
  });
  if (stats.find((p) => p.pid === pid)?.group !== pid) return [];
  const under = /* @__PURE__ */ new Set([pid]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const p of stats) if (!under.has(p.pid) && under.has(p.parent)) {
      under.add(p.pid);
      grew = true;
    }
  }
  return [...new Set(stats.filter((p) => under.has(p.pid) && p.group !== pid && p.group > 1).map((p) => p.group))];
}
const signalGroups = (groups, name) => {
  for (const g of groups) signalGroup(g, name);
};
async function boxed(folder) {
  if (!isAbsolute(folder)) throw new Error("usage: boxed takes the job folder");
  const job = readJob(dirname(folder), basename(folder));
  if (!job.sandbox || !job.box) throw new Error("the job runs in no sandbox");
  const refuse = (reason) => {
    process.stderr.write(`${reason}
`);
    try {
      appendFileSync(join(folder, "launch.log"), `${reason}
`);
    } catch {
    }
    process.kill(process.pid, "SIGTERM");
    throw new Error(reason);
  };
  if (!groupAlive(process.pid)) refuse("the terminal command runs the launch script in a process group of another process, so stop and pause could not reach the worker: use one that gives the script a group of its own, as a new window does");
  const deadline = setTimeout(() => refuse("no credentials came from the start in time"), START_LIMIT);
  let text;
  try {
    const handle = await open(join(folder, TOKENS), constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      if (!(await handle.stat()).isFIFO()) refuse(`${join(folder, TOKENS)} is no FIFO`);
      text = await handle.readFile("utf8");
    } finally {
      await handle.close();
    }
  } finally {
    clearTimeout(deadline);
  }
  const { tokens, app } = tokensOf(text, job.box.worker);
  if (!tokens) throw new Error("no credentials reached the worker");
  const box = sandbox(job.sandbox);
  const proxy = box.proxied?.(job.box.job) ? await startProxy() : null;
  const boxJob = proxy ? { ...job.box.job, port: proxy.port } : job.box.job;
  const hidden = [tokens.agent.value, ...Object.values(tokens.providers)];
  if (app) writeAppToken(folder, tokens.providers["github"] ?? "");
  const stopRenewal = app ? renewal(app, folder, tokens, hidden) : () => {
  };
  for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(signal, () => {
    stopRenewal();
    signalGroups(groupsUnder(process.pid), signal);
  });
  process.on("SIGWINCH", () => signalGroups(groupsUnder(process.pid), "SIGWINCH"));
  try {
    const shown = Object.fromEntries(Object.entries(process.env).filter(([k]) => /^(TERM|LANG|LC_[A-Z_]+)$/.test(k)));
    const c = box.wrap({ ...job.box.run, env: { ...job.box.run.env, ...shown } }, boxJob, tokens);
    const child = spawn(c.file, c.args, { cwd: job.worktree, env: c.env, stdio: "inherit", windowsHide: true });
    const code = await new Promise((done) => {
      child.on("error", () => done(1));
      child.on("exit", (status2, signal) => done(status2 ?? (signal ? 128 : 1)));
    });
    process.exitCode = code;
  } finally {
    stopRenewal();
    if (app) removeAppToken(folder);
    proxy?.close();
  }
  return { job: job.job };
}
function record(folder, pidText) {
  const pid = Number(pidText);
  if (!isAbsolute(folder) || !Number.isInteger(pid) || pid !== process.ppid) throw new Error("usage: record takes the job folder and the process id of the launch script that runs it");
  const job = readJob(dirname(folder), basename(folder));
  if (job.pid !== void 0) throw new Error("the job recorded its worker already");
  writeJob(dirname(folder), { ...job, pid, started: startTime(pid) ?? "" });
  return { job: job.job, pid };
}
function status(id) {
  const job = readJob(jobsDir(), id);
  const dir = join(jobsDir(), id);
  let result = null;
  let error = null;
  let writing = false;
  try {
    result = readResult(job.worktree, () => git(job.repo, "remote", "get-url", "origin"));
  } catch (e) {
    error = e.message;
    writing = e instanceof SyntaxError;
  }
  const s = terminalStatus({ alive: alive(job), state: readSmall(join(stateFolder(dir, job), "state")), result, error, writing });
  return { job: id, status: s.status, worktree: job.worktree, branch: job.branch, result: s.result, session: null, ...job.sandbox ? { sandbox: job.sandbox, repo: job.repo } : {}, ...s.reason === void 0 ? {} : { reason: s.reason } };
}
function send(job, name, under = job.sandbox ? groupsUnder(job.pid) : []) {
  if (job.sandbox) {
    const sent = signalGroup(job.pid, name);
    signalGroups(under, name);
    return sent;
  }
  try {
    process.kill(job.pid, name);
    return true;
  } catch (e) {
    if (e.code === "ESRCH") return false;
    throw e;
  }
}
function end(job) {
  const under = job.sandbox ? groupsUnder(job.pid) : [];
  const left = () => alive(job) || job.sandbox !== void 0 && !existsSync(`/proc/${job.pid}`) && groupAlive(job.pid) || under.some(groupAlive);
  send(job, "SIGCONT", under);
  send(job, "SIGTERM", under);
  const wait = new Int32Array(new SharedArrayBuffer(4));
  for (let i = 0; i < 20 && left(); i++) Atomics.wait(wait, 0, 0, 500);
  if (left()) {
    if (alive(job) || job.sandbox !== void 0 && !existsSync(`/proc/${job.pid}`)) send(job, "SIGKILL", under);
    else signalGroups(under, "SIGKILL");
  }
  if (job.sandbox) removeAppToken(join(jobsDir(), job.job));
}
function pause(id) {
  const job = readJob(jobsDir(), id);
  if (!alive(job) || !send(job, "SIGSTOP")) return { job: id, paused: false, reason: "the worker is not running" };
  if (job.sandbox && existsSync(join(jobsDir(), id, "app"))) try {
    process.kill(job.pid, "SIGCONT");
  } catch {
  }
  return { job: id, paused: true };
}
function resume(id) {
  const job = readJob(jobsDir(), id);
  if (!alive(job) || !send(job, "SIGCONT")) return { job: id, resumed: false, reason: "the worker is not running" };
  return { job: id, resumed: true };
}
function stop(id) {
  const job = readJob(jobsDir(), id);
  if (!alive(job)) {
    if (job.sandbox) removeAppToken(join(jobsDir(), id));
    return { job: id, stopped: false, reason: "the worker is not running" };
  }
  const ended = ["done", "failed"].includes(status(id).status);
  end(job);
  return ended ? { job: id, stopped: false, reason: "the worker had ended; its session is closed" } : { job: id, stopped: true };
}
function cleanup(id, mode) {
  const job = readJob(jobsDir(), id);
  const { status: now } = status(id);
  if (now === "running" || now === "needs-you") return { job: id, removed: false, reason: "the worker is running; stop it first" };
  if (alive(job) && !mode.dryRun) end(job);
  return removeJob(jobsDir(), id, job, mode);
}
function capabilities(argv) {
  const a = capabilitiesAgent(argv);
  return { permissionMode: true, plugins: a === "claude", worktreesBesideClone: true, terminalCommand: true, needsYou: a === "claude", limit: false, link: false, account: a === "claude", worktree: true, read: true };
}
async function main() {
  const [command, ...rest] = process.argv.slice(2);
  try {
    const out = command === "capabilities" ? capabilities(rest) : command === "start" ? start(rest) : command === "status" ? status(rest[0] ?? "") : command === "stop" ? stop(rest[0] ?? "") : command === "pause" ? pause(rest[0] ?? "") : command === "resume" ? resume(rest[0] ?? "") : command === "cleanup" ? cleanup(rest[0] ?? "", cleanupMode(rest.slice(1))) : command === "record" ? record(rest[0] ?? "", rest[1] ?? "") : command === "boxed" ? await boxed(rest[0] ?? "") : (() => {
      throw new Error("usage: terminal.mjs capabilities|start|status|stop|pause|resume|cleanup");
    })();
    if (command !== "boxed") console.log(JSON.stringify(out));
    if ("removed" in out && !out.removed) process.exitCode = 1;
  } catch (e) {
    console.error(String(e.message).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "?"));
    process.exitCode = e.refused ? 3 : 2;
  }
}
const isMain = () => {
  try {
    return realpathSync(process.argv[1] ?? "") === realpathSync(SELF);
  } catch {
    return false;
  }
};
if (isMain()) void main();
export {
  terminalStatus
};
