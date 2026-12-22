import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFileSync, closeSync, constants, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { agent, workerOf } from "../agent/contract.mjs";
import { MAX_RESET_MS } from "../agent/usage.mjs";
import { capabilitiesAgent, checkReads, continuedBrief, git, inside, otherHolder, realOr, mergeArg, mergeInto, NUDGE, quoted, refuseUnloaded, stateDir, workerEnv, workerSettings } from "./plain.mjs";
import { clearRun, FLOW_DRAFT, PR_FIELDS, readBrief, readResult, RESULT } from "./worker-files.mjs";
import { createdSince, jobContainers, removeContainers } from "./containers.mjs";
import { JOB_ID } from "./process.mjs";
import { requireProgram } from "../../core/lock.mjs";
import { cleanupMode, decide } from "./salvage.mjs";
import { VERDICTS } from "../../core/verdict.mjs";
import { GATE_LOG, GATE_RUN, POINT_FILES } from "../../core/point-step.mjs";
import { writeFileAtomic } from "../../shared/atomic-write.mjs";
const jobsDir = () => stateDir("session/orca");
const SETTINGS = ".claude/settings.local.json";
const orcaProgram = () => {
  const named = process.env["ORCA_CLI_COMMAND"];
  return named && isAbsolute(named) ? named : requireProgram(process.platform === "linux" ? "orca-ide" : "orca");
};
const run = (cmd, args) => execFileSync(cmd, args, { env: workerEnv(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 << 20, timeout: 12e4, killSignal: "SIGKILL", windowsHide: true });
const HELPER = /^(?:[a-z][a-z0-9+.-]*::|(?!(?:https?|ftps?|ssh|git|file|git\+ssh|ssh\+git):\/\/)[a-z][a-z0-9+.-]*:\/\/)/i;
function orca(...args) {
  let out;
  try {
    out = run(orcaProgram(), [...args, "--environment=local", "--json"]);
  } catch (e) {
    out = String(e.stdout ?? "");
    if (!out.trim()) throw new Error(`orca ${args[0]} ${args[1]} failed: ${String(e.stderr ?? "").trim() || (e.status ?? e.code)}`);
  }
  let reply;
  try {
    reply = JSON.parse(out);
  } catch {
    throw new Error(`orca ${args[0]} ${args[1]} printed no JSON`);
  }
  if (reply.ok !== true || reply.result === void 0) {
    const { code = "error", message = "" } = reply.error ?? {};
    throw Object.assign(new Error(`orca ${args[0]} ${args[1]}: ${message === code ? code : `${code}: ${message}`}`), { code });
  }
  return reply.result;
}
const gone = (e) => e.code === "selector_not_found";
const terminalGone = (e) => gone(e) || e.code === "terminal_handle_stale";
const readJob = (id) => {
  if (!JOB_ID.test(id)) throw new Error("usage: the job id is no job id start printed");
  return JSON.parse(readFileSync(join(jobsDir(), id, "job.json"), "utf8"));
};
const writeJob = (job) => {
  const dir = join(jobsDir(), job.job);
  writeFileAtomic(join(dir, "job.json"), `${JSON.stringify(job, null, 2)}
`);
};
const paneOf = (t) => `${t.tabId}:${t.leafId}`;
const terminalsOf = (job) => {
  const { terminals, truncated } = orca("terminal", "list", `--worktree=id:${job.worktreeId}`, "--limit=1000");
  if (truncated) throw new Error("orca terminal list cut its list short");
  return terminals;
};
const workerTerminal = (job) => terminalsOf(job).find((t) => paneOf(t) === job.paneKey);
const SAFE_ARG = /^[A-Za-z0-9._:-]+$/;
const MAX_EPOCH = 864e13 - MAX_RESET_MS;
const TERMINAL_TAIL_LINES = 20;
function terminalLimit(job, terminal) {
  if (!job.agent) return null;
  const reader = agent(job.agent)?.limitInText;
  if (!reader) return null;
  let tail;
  try {
    tail = orca("terminal", "read", `--terminal=${terminal.handle}`, "--screen").terminal?.tail;
  } catch (e) {
    if (terminalGone(e)) return null;
    throw e;
  }
  if (!Array.isArray(tail)) return null;
  const strings2 = tail.filter((line) => typeof line === "string");
  const nonEmpty = strings2.flatMap((line, i) => line.trim().length > 0 ? [i] : []);
  const start2 = nonEmpty[Math.max(0, nonEmpty.length - TERMINAL_TAIL_LINES)];
  const end = nonEmpty.at(-1);
  const output = start2 === void 0 || end === void 0 ? "" : strings2.slice(start2, end + 1).join("\n");
  const at = typeof terminal.lastOutputAt === "number" && Number.isFinite(terminal.lastOutputAt) && terminal.lastOutputAt > 0 && terminal.lastOutputAt <= MAX_EPOCH ? terminal.lastOutputAt : Date.now();
  const limit = reader(output, at);
  return limit ? { agent: job.agent, resetsAt: limit.resetsAt === null ? null : new Date(limit.resetsAt).toISOString() } : null;
}
function jobStatus(job) {
  let matching = [];
  try {
    matching = orca("agent", "list", `--worktree=id:${job.worktreeId}`).agents.filter((a) => a.paneKey === job.paneKey);
  } catch (e) {
    if (!gone(e)) throw e;
  }
  const states = matching.map((a) => a.state);
  let terminal;
  try {
    terminal = workerTerminal(job);
  } catch (e) {
    if (!gone(e)) throw e;
  }
  const sid = matching.findLast((a) => typeof a.orcaSessionId === "string" && a.orcaSessionId)?.orcaSessionId;
  const session = sid && terminal?.handle ? { id: sid, open: `orca terminal switch --terminal ${SAFE_ARG.test(terminal.handle) ? terminal.handle : quoted(terminal.handle)}` } : null;
  const out = (status2, result2, reason) => ({ job: job.job, status: status2, worktree: job.worktree, branch: job.branch, result: result2, session, ...reason === void 0 ? {} : { reason } });
  if (states.some((s) => s === "blocked" || s === "waiting")) return out("needs-you", null, "Orca shows an approval or a question in the worker");
  if (states.some((s) => s !== "done")) return out("running", null);
  const alive = Boolean(terminal?.agentIdentity);
  if (!states.length && alive) return out("running", null);
  let result;
  try {
    result = readResult(job.worktree, () => git(job.repo, "remote", "get-url", "origin"));
  } catch (e) {
    return out("failed", null, e.message);
  }
  if (result) return out(result.reason === null ? "done" : "failed", result);
  if (!job.stopped && terminal) {
    const limit = terminalLimit(job, terminal);
    if (limit) return { ...out("failed", null, `the worker stopped at the ${limit.agent} usage limit`), limit };
  }
  if (alive) return { ...out("needs-you", null, `the worker waits at its prompt without ${RESULT}`), ...job.nudged ? {} : { nudge: true } };
  return job.stopped ? out("stopped", null, `the worker was stopped without ${RESULT}`) : out("failed", null, `the worker ended without ${RESULT}`);
}
function excludeFiles(repo) {
  const exclude = resolve(repo, git(repo, "rev-parse", "--git-path", "info/exclude"));
  let excluded = "";
  let read;
  try {
    read = openSync(exclude, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  if (read !== void 0) {
    try {
      if (!fstatSync(read).isFile()) throw new Error(`${exclude} is no regular file`);
      excluded = readFileSync(read, "utf8");
    } finally {
      closeSync(read);
    }
  }
  const lines = excluded.split(/\r?\n/);
  const missing = [RESULT, SETTINGS, VERDICTS, POINT_FILES, GATE_LOG, GATE_RUN, PR_FIELDS, FLOW_DRAFT].map((path) => `/${path}`).filter((line) => !lines.includes(line));
  if (!missing.length) return;
  mkdirSync(dirname(exclude), { recursive: true });
  const fd = openSync(exclude, constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    appendFileSync(fd, `${excluded && !excluded.endsWith("\n") ? "\n" : ""}${missing.map((line) => `${line}
`).join("")}`);
  } finally {
    closeSync(fd);
  }
}
const worktreeName = (repo, branch, job) => [basename(repo).toLowerCase().replace(/[^a-z0-9_-]/g, "").replace(/^[-_]+/, ""), /(?:^|\/)(\d+)(?=-|\/|$)/.exec(branch)?.[1], job.slice(0, 8)].filter(Boolean).join("-");
function refuseHooksOffInMain(worktree) {
  const file = join(dirname(git(worktree, "rev-parse", "--path-format=absolute", "--git-common-dir")), SETTINGS);
  let off = false;
  try {
    off = JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""))?.disableAllHooks === true;
  } catch {
  }
  if (off) throw new Error(`refused start: Claude Code would run the worker without its hooks: ${file} sets disableAllHooks, which outranks the worker settings`);
}
function writeSettings(worktree, reads = [], claim = () => {
}) {
  if (git(worktree, "ls-files", "--", SETTINGS)) throw new Error(`the branch tracks ${SETTINGS}, where the worker settings go`);
  refuseHooksOffInMain(worktree);
  const settings = `${JSON.stringify(workerSettings(worktree, [], void 0, void 0, reads), null, 2)}
`;
  const folder = join(worktree, ".claude");
  mkdirSync(folder, { recursive: true });
  if (!lstatSync(folder).isDirectory()) throw new Error(".claude in the worktree is no folder");
  claim();
  rmSync(join(worktree, SETTINGS), { force: true });
  writeFileSync(join(worktree, SETTINGS), settings, { flag: "wx" });
  refuseUnloaded(worktree, null, []);
}
function dropSettings(worktree) {
  let folder = false;
  try {
    folder = lstatSync(join(worktree, ".claude")).isDirectory();
  } catch {
  }
  if (folder) rmSync(join(worktree, SETTINGS), { force: true });
}
function launch(job, worker, brief) {
  const { agent: name, model, effort } = worker;
  const { outcome, receipt, prompt } = orca(
    "agent",
    "launch",
    `--worktree=id:${job.worktreeId}`,
    `--agent=${name}`,
    ...model === void 0 ? [] : [`--model=${model}`],
    ...effort === void 0 ? [] : [`--effort=${effort}`],
    "--surface=terminal",
    `--prompt=${agent(name).prompt(brief)}`
  );
  if (outcome?.kind !== "terminal" || !outcome.paneKey) throw new Error(`Orca started no terminal agent: ${receipt?.detail ?? "its reply has no outcome"}`);
  writeJob({ ...job, paneKey: outcome.paneKey });
  if (prompt?.outcome !== "handed-to-terminal" && prompt?.outcome !== "journaled") throw new Error(`Orca did not hand the brief to the worker: ${prompt?.outcome ?? "no prompt outcome"}`);
}
function workerFrom(values) {
  const worker = workerOf(values);
  refuseOpenCode(worker.agent);
  const { refuseUntrustedHooks, refuseHooksOff } = agent(worker.agent);
  (refuseUntrustedHooks ?? refuseHooksOff)?.();
  if (worker.mode !== void 0) console.error(`--permission-mode ${worker.mode} is ignored: Orca's agent permission setting applies`);
  return worker;
}
const WORKER_OPTIONS = ["agent", "permission-mode", "model", "effort", "brief-file"];
const strings = (names) => Object.fromEntries(names.map((o) => [o, { type: "string" }]));
function start(argv) {
  const { values: parsed } = parseArgs({ args: argv, options: { ...strings(["repo", "branch", "base", "merge", "worktree", ...WORKER_OPTIONS]), read: { type: "string", multiple: true } }, strict: true });
  const { read: reads = [], ...rest2 } = parsed;
  const values = rest2;
  checkReads(reads);
  const { repo, branch, base, merge, worktree: given, "brief-file": briefFile } = values;
  if (!repo || !isAbsolute(repo)) throw new Error("usage: --repo must be an absolute path");
  if (!branch || !briefFile) throw new Error("usage: --branch and --brief-file are required");
  if (given !== void 0 && (!isAbsolute(given) || base !== void 0 || merge !== void 0)) throw new Error("usage: --worktree takes an absolute path, without --base or --merge");
  mergeArg(merge);
  const worker = workerFrom(values);
  for (const name2 of [branch, base]) if (name2 !== void 0) git(repo, "check-ref-format", "--branch", name2);
  const from = base ?? branch;
  const brief = readBrief(briefFile);
  if (git(repo, "config", "--get-all", "remote.origin.url").split("\n").some((url) => HELPER.test(url))) throw new Error("remote.origin.url names a remote helper, which git runs as a command");
  const common = (path) => git(path, "rev-parse", "--path-format=absolute", "--git-common-dir");
  if (given !== void 0) {
    let top = "";
    try {
      if (lstatSync(given).isDirectory()) top = git(given, "rev-parse", "--show-toplevel");
    } catch {
    }
    if (!top || realpathSync(top) !== realpathSync(given) || common(given) !== common(repo) || git(given, "rev-parse", "--absolute-git-dir") === common(repo)) throw new Error(`--worktree ${given} is no top folder of a linked worktree of ${repo}`);
    if (worker.agent === "codex") agent(worker.agent).refuseBranchHooks(given, dirname(common(repo)));
  }
  if (given === void 0) git(repo, "fetch", "--quiet", "origin", `+refs/heads/${from}:refs/remotes/origin/${from}`);
  if (worker.agent === "codex" && given === void 0) for (const commit of [`refs/remotes/origin/${from}`, ...merge === void 0 ? [] : [merge]]) agent(worker.agent).refuseBranchHooks({ commit, lsTree: (tree) => git(repo, "ls-tree", "-z", tree) }, dirname(git(repo, "rev-parse", "--path-format=absolute", "--git-common-dir")));
  try {
    orca("repo", "show", `--repo=path:${repo}`);
  } catch (e) {
    if (e.code !== "repo_not_found") throw e;
    orca("repo", "add", `--path=${repo}`);
  }
  excludeFiles(repo);
  if (given !== void 0) return startIn(given, repo, branch, worker, brief, reads);
  const job = randomUUID();
  const name = worktreeName(repo, branch, job);
  mkdirSync(join(jobsDir(), job), { recursive: true, mode: 448 });
  let created;
  try {
    writeFileSync(join(jobsDir(), job, "brief.md"), brief, { flag: "wx" });
    created = orca("worktree", "create", `--repo=path:${repo}`, `--name=${name}`, `--base-branch=refs/remotes/origin/${from}`, "--no-parent", "--setup=skip");
    const record = { job, repo, worktreeId: created.worktree.id, worktree: created.worktree.path, gitDir: git(created.worktree.path, "rev-parse", "--absolute-git-dir"), paneKey: "", branch, agent: worker.agent, stopped: false, ...reads.length ? { reads } : {} };
    writeJob(record);
    if (merge !== void 0) mergeInto(record.worktree, merge);
    if (worker.agent === "claude") writeSettings(record.worktree, record.reads);
    launch(record, worker, brief);
  } catch (e) {
    try {
      orca("worktree", "rm", created ? `--worktree=id:${created.worktree.id}` : `--worktree=name:${name}`, "--force", "--delete-branch");
    } catch (undo) {
      if (created) throw new Error(`${e.message}; removing its worktree failed too (${undo.message}): run stop and cleanup for job ${job}`);
      if (!gone(undo)) throw new Error(`${e.message}; removing its worktree failed too (${undo.message}): remove the Orca worktree named ${name} by hand`);
    }
    rmSync(join(jobsDir(), job), { recursive: true, force: true });
    throw e;
  }
  return { job, worktree: created.worktree.path, branch };
}
function startIn(worktree, repo, branch, worker, brief, reads) {
  if ([dirname(jobsDir()), `${dirname(git(repo, "rev-parse", "--path-format=absolute", "--git-common-dir"))}.worktrees`].some((own) => inside(realOr(worktree), realOr(own)))) throw new Error(`--worktree ${worktree} lies in the session providers' own folders`);
  mkdirSync(jobsDir(), { recursive: true, mode: 448 });
  const holder = otherHolder(jobsDir(), "", worktree);
  if (holder) throw new Error(`--worktree ${worktree}: job ${holder} holds it; clean it up first`);
  if (worker.agent === "claude" && existsSync(join(worktree, SETTINGS))) throw new Error(`--worktree ${worktree} holds ${SETTINGS}, where the worker settings go`);
  const shown = orca("worktree", "show", `--worktree=path:${worktree}`);
  const job = randomUUID();
  const dir = join(jobsDir(), job);
  const record = { job, repo, worktreeId: shown.worktree.id, worktree: shown.worktree.path, gitDir: git(worktree, "rev-parse", "--absolute-git-dir"), paneKey: "", branch, agent: worker.agent, stopped: false, given: (/* @__PURE__ */ new Date()).toISOString(), ...worker.agent === "claude" ? { settings: true } : {}, ...reads.length ? { reads } : {} };
  const terminals = terminalsOf(record);
  if (terminals.some((t) => t.agentIdentity)) throw new Error(`--worktree ${worktree}: an agent runs in it`);
  const before = new Set(terminals.map(paneOf));
  mkdirSync(dir, { recursive: true, mode: 448 });
  try {
    clearRun(record.worktree);
    writeFileSync(join(dir, "brief.md"), brief, { flag: "wx" });
    writeJob(record);
    if (worker.agent === "claude") writeSettings(record.worktree, record.reads);
    launch(record, worker, brief);
  } catch (e) {
    rmSync(dir, { recursive: true, force: true });
    if (record.settings) dropSettings(record.worktree);
    try {
      for (const t of terminalsOf(record)) if (t.agentIdentity && !before.has(paneOf(t))) orca("terminal", "close", `--terminal=${t.handle}`);
    } catch (undo) {
      throw new Error(`${e.message}; closing the agent it started failed too (${undo.message}): close the agent's terminal in ${worktree} in Orca by hand`);
    }
    throw e;
  }
  return { job, worktree: record.worktree, branch };
}
function continueJob(id, argv) {
  const old = readJob(id);
  const { status: now } = jobStatus(old);
  if (now === "running" || now === "needs-you") throw new Error(`the worker is ${now}; stop it first`);
  if (!existsSync(old.worktree)) throw new Error(`the worktree ${old.worktree} is gone`);
  const { values } = parseArgs({ args: argv, options: strings(WORKER_OPTIONS), strict: true });
  const worker = workerFrom(values);
  const brief = continuedBrief(values["brief-file"], join(jobsDir(), id, "brief.md"));
  agent(worker.agent).refuseBranchHooks(old.worktree, dirname(git(old.worktree, "rev-parse", "--path-format=absolute", "--git-common-dir")));
  excludeFiles(old.repo);
  let claim;
  if (old.given && worker.agent === "claude" && !old.settings) {
    if (existsSync(join(old.worktree, SETTINGS))) throw new Error(`the worktree ${old.worktree} holds ${SETTINGS}, where the worker settings go`);
    claim = () => {
      old.settings = true;
      writeJob(old);
    };
  }
  if (worker.agent === "claude") writeSettings(old.worktree, old.reads, claim);
  const open = workerTerminal(old);
  if (open?.agentIdentity) orca("terminal", "close", `--terminal=${open.handle}`);
  let folder = false;
  try {
    folder = lstatSync(join(old.worktree, ".cedarloom")).isDirectory();
  } catch {
  }
  if (folder) rmSync(join(old.worktree, RESULT), { force: true });
  const job = randomUUID();
  const dir = join(jobsDir(), job);
  const record = { ...old, job, agent: worker.agent, paneKey: "", stopped: false, nudged: false };
  const before = new Set(terminalsOf(old).map(paneOf));
  mkdirSync(dir, { recursive: true, mode: 448 });
  try {
    writeFileSync(join(dir, "brief.md"), brief, { flag: "wx" });
    writeJob(record);
    launch(record, worker, brief);
  } catch (e) {
    rmSync(dir, { recursive: true, force: true });
    try {
      for (const t of terminalsOf(old)) if (t.agentIdentity && !before.has(paneOf(t))) orca("terminal", "close", `--terminal=${t.handle}`);
    } catch (undo) {
      throw new Error(`${e.message}; closing the agent it started failed too (${undo.message}): close the agent's terminal in ${old.worktree} in Orca by hand`);
    }
    throw e;
  }
  let left;
  try {
    rmSync(join(jobsDir(), id), { recursive: true, force: true });
  } catch (e) {
    left = e.message;
  }
  return { job, worktree: old.worktree, branch: old.branch, ...left === void 0 ? {} : { left } };
}
const status = (id) => jobStatus(readJob(id));
function nudge(id) {
  const job = readJob(id);
  const terminal = "nudge" in jobStatus(job) ? workerTerminal(job) : void 0;
  if (!terminal) return { job: id, nudged: false, reason: job.nudged ? "the worker had its nudge" : `the worker does not wait at its prompt without ${RESULT}` };
  writeJob({ ...job, nudged: true });
  orca("terminal", "send", `--terminal=${terminal.handle}`, `--text=${NUDGE}`, "--enter", "--wait-submit=20");
  return { job: id, nudged: true };
}
function stop(id) {
  const job = readJob(id);
  const { status: now, limit } = jobStatus(job);
  const ended = now !== "running" && now !== "needs-you";
  const terminal = workerTerminal(job);
  if (!terminal || ended && !terminal.agentIdentity) return { job: id, stopped: false, reason: "the worker is not running" };
  orca("terminal", "close", `--terminal=${terminal.handle}`);
  if (ended && !limit) return { job: id, stopped: false, reason: "the worker had ended; its session is closed" };
  writeJob({ ...job, stopped: true });
  return { job: id, stopped: true };
}
function cleanup(id, mode) {
  const job = readJob(id);
  const { status: now } = jobStatus(job);
  if (now === "running" || now === "needs-you") return { job: id, removed: false, reason: `the worker is ${now}; stop it first` };
  if (job.given) {
    if (mode.salvage !== void 0) return { job: id, removed: false, reason: "its worktree is its caller's, which cleanup keeps: nothing to salvage" };
    if (mode.dryRun) return { job: id, removed: false, dryRun: true, wouldRemove: true, worktree: "kept: its caller's" };
    let open;
    try {
      open = existsSync(job.worktree) ? workerTerminal(job) : void 0;
    } catch (e) {
      if (!gone(e)) throw e;
    }
    if (open?.agentIdentity) orca("terminal", "close", `--terminal=${open.handle}`);
    const containers2 = createdSince(jobContainers([job.worktree]), job.given);
    if (job.settings) dropSettings(job.worktree);
    rmSync(join(jobsDir(), id), { recursive: true, force: true });
    return { job: id, removed: true, worktree: "kept: its caller's", containers: removeContainers(containers2) };
  }
  const containers = mode.dryRun ? { containers: [], kept: [] } : jobContainers([job.worktree]);
  const go = decide(id, job, mode);
  if ("out" in go) return go.out;
  try {
    orca("worktree", "rm", `--worktree=id:${job.worktreeId}`, "--force", "--delete-branch");
  } catch (e) {
    if (!gone(e)) throw e;
    if (existsSync(job.worktree)) git(job.repo, "worktree", "remove", "--force", job.worktree);
    else git(job.repo, "worktree", "prune");
  }
  rmSync(join(jobsDir(), id), { recursive: true, force: true });
  return { job: id, removed: true, ...go.salvaged ? { salvaged: go.salvaged } : {}, containers: removeContainers(containers) };
}
function refuseOpenCode(name) {
  if (name === "opencode") throw new Error("orca runs no OpenCode worker: OpenCode's main interface takes no model; use the plain or terminal session provider");
}
function capabilities(argv) {
  const name = capabilitiesAgent(argv);
  refuseOpenCode(name);
  return { permissionMode: false, plugins: false, worktreesBesideClone: false, terminalCommand: false, needsYou: true, limit: Boolean(agent(name).limitInText), link: true, account: false, worktree: true, read: true };
}
const [command, ...rest] = process.argv.slice(2);
try {
  const out = command === "capabilities" ? capabilities(rest) : command === "start" ? start(rest) : command === "status" ? status(rest[0] ?? "") : command === "nudge" ? nudge(rest[0] ?? "") : command === "stop" ? stop(rest[0] ?? "") : command === "cleanup" ? cleanup(rest[0] ?? "", cleanupMode(rest.slice(1))) : command === "continue" ? continueJob(rest[0] ?? "", rest.slice(1)) : (() => {
    throw new Error("usage: orca.mjs capabilities|start|status|nudge|stop|cleanup|continue");
  })();
  console.log(JSON.stringify(out));
  if ("removed" in out && !out.removed) process.exitCode = 1;
} catch (e) {
  console.error(String(e.message).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "?"));
  process.exitCode = 2;
}
