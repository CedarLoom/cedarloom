import { execFileSync, spawn, spawnSync } from "node:child_process";
import { closeSync, copyFileSync, fstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { branchDiffs, gitProgram, hookFreeGit, program } from "../../../core/git.mjs";
import { gitEnv, plainFile, Refused, resolveConfig } from "../../../core/config.mjs";
import { POINTS, RISKS } from "../../../core/flow.mjs";
import { fileList, GATE_LOG, GATE_RUN, runStep, stepsHash, writeKept, writePoint } from "../../../core/point-step.mjs";
import { TEST_FILE } from "../../../core/test-files.mjs";
import { MAX_ARTIFACT_BYTES } from "../../../core/journal.mjs";
import { help } from "../../../core/help.mjs";
import { blockedPaths } from "../../../core/owner-paths.mjs";
const USAGE = "usage: node gate.mjs --risk routine|elevated|critical [--changed <base>] [--red-tests] -- <gate command>, or node gate.mjs --stop";
const STOP_WAIT_MS = 5e3;
const FAILING = /\b(?:errors?|fail(?:s|ed|ing|ures?)?|not ok)\b|\u2716/i;
const PASSED = /^\s*(?:\u2714|ok \d|PASS\b)/;
const SHOWN_LINES = 100;
const UI = /\.(?:tsx|jsx|vue|svelte|css|scss|html)$/;
const GATE_BEFORE_MS = POINTS["gate.before"].timeout * 1e3;
const GATE_MS = 60 * 6e4;
function tail(fd, max = Infinity) {
  const size = fstatSync(fd).size, from = Math.max(0, size - max);
  const bytes = Buffer.alloc(size - from);
  for (let at = 0, n = 1; at < bytes.length && n > 0; at += n) n = readSync(fd, bytes, at, bytes.length - at, from + at);
  return bytes;
}
const written = (fd) => tail(fd).toString("utf8");
function found(name) {
  const file = program(name);
  if (!file) throw new Refused(`${name} not found on PATH`);
  return file;
}
function changedFiles(git, base, pathspecs, deleted = false) {
  const names = (args) => {
    try {
      return execFileSync(git, ["--no-replace-objects", "-c", "core.fsmonitor=false", ...args, "--", ...pathspecs], { env: gitEnv(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 << 20, timeout: 6e4, killSignal: "SIGKILL", windowsHide: true }).split("\0").filter(Boolean);
    } catch (e) {
      throw new Refused(`git ${args.join(" ")} failed: ${shown(String(e.stderr || e.message).trim())}`);
    }
  };
  const diffs = deleted ? branchDiffs(base).map((range) => ["--no-renames", "--ignore-submodules=none", ...range]) : [["--diff-filter=d", base]];
  const files = [...diffs.flatMap((range) => names(["diff", "--name-only", "-z", "--merge-base", ...range])), ...names(["ls-files", "-z", "--others", "--exclude-standard"])];
  return [...new Set(files)].map((f) => f.startsWith("-") ? `./${f}` : f);
}
function gitOut(git, args) {
  try {
    return execFileSync(git, ["-c", "core.fsmonitor=false", ...args], { env: gitEnv(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 << 20, timeout: 6e4, killSignal: "SIGKILL", windowsHide: true });
  } catch (e) {
    throw new Refused(`git ${args.join(" ")} failed: ${shown(String(e.stderr || e.message).trim())}`);
  }
}
async function runGate(command, args, cwd, log, show) {
  const fd = openSync(log, "wx+");
  console.log(`gate: log ${log}`);
  const closed = () => closeSync(fd);
  let child;
  try {
    child = spawn(command.includes("/") ? command : found(command), args, { cwd, env: gitEnv(), stdio: ["ignore", fd, fd], detached: true, windowsHide: true });
  } catch (e) {
    closed();
    throw e;
  }
  const result = new Promise((done) => {
    child.once("error", (error) => done({ status: null, signal: null, error }));
    child.once("close", (status, signal) => done({ status, signal }));
  });
  const timer = setTimeout(() => endGroup(child.pid), GATE_MS);
  let record = () => {
  };
  const onSignal = () => {
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {
    }
    record();
    process.exit(1);
  };
  const signals = ["SIGTERM", "SIGINT", "SIGHUP"];
  for (const signal of signals) process.once(signal, onSignal);
  try {
    record = recordRun(child);
  } catch (e) {
    clearTimeout(timer);
    for (const signal of signals) process.off(signal, onSignal);
    endGroup(child.pid, true);
    closed();
    throw e;
  }
  const r = await result;
  clearTimeout(timer);
  for (const signal of signals) process.off(signal, onSignal);
  record();
  const code = r.status ?? 1;
  if (code !== 0 && show) {
    const output = lines(written(fd));
    const failing = output.filter((line) => FAILING.test(line) && !PASSED.test(line));
    for (const line of (failing.length ? failing : output.slice(-40)).slice(0, SHOWN_LINES)) console.log(line);
    if (failing.length > SHOWN_LINES) console.log(`... ${failing.length - SHOWN_LINES} more failing lines in the log`);
  }
  if (show) {
    try {
      const git = gitProgram();
      if (!git) throw new Error("git is in no absolute folder of PATH");
      writeKept(git, gitOut(git, ["rev-parse", "--show-toplevel"]).trim(), GATE_LOG, tail(fd, MAX_ARTIFACT_BYTES));
    } catch (e) {
      console.log(`gate: log not kept at ${GATE_LOG}: ${shown(e.message)}`);
    }
  }
  closed();
  return { code, how: ended(r), signaled: r.signal !== null };
}
const ended = (r) => r.status !== null ? `exit ${r.status}` : r.signal ? `ended by ${r.signal}` : `not run: ${r.error?.message}`;
const shown = (text2) => text2.replace(/(?!\t)[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "?");
const text = (file) => {
  try {
    return plainFile(file);
  } catch {
    return null;
  }
};
const lines = (text2) => text2.trimEnd().split("\n").map(shown);
function recordRun(child) {
  const git = gitProgram();
  if (!git) throw new Refused("git is in no absolute folder of PATH");
  const top = gitOut(git, ["rev-parse", "--show-toplevel"]).trim();
  const text2 = `${JSON.stringify({ group: child.pid })}
`;
  writeKept(git, top, GATE_RUN, text2);
  return () => {
    try {
      if (readFileSync(join(top, GATE_RUN), "utf8") === text2) rmSync(join(top, GATE_RUN));
    } catch {
    }
  };
}
const running = (pgid) => {
  try {
    process.kill(-pgid, 0);
    return true;
  } catch {
    return false;
  }
};
function endGroup(pgid, wait = false) {
  try {
    process.kill(-pgid, "SIGTERM");
  } catch {
    return false;
  }
  const kill = () => {
    try {
      process.kill(-pgid, "SIGKILL");
    } catch {
    }
  };
  if (!wait) {
    setTimeout(kill, STOP_WAIT_MS);
    return true;
  }
  for (let waited = 0; running(pgid) && waited < STOP_WAIT_MS; waited += 100) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
  kill();
  return true;
}
function stop() {
  const git = gitProgram();
  if (!git) throw new Refused("git not found on PATH");
  const file = join(gitOut(git, ["rev-parse", "--show-toplevel"]).trim(), GATE_RUN);
  let text2 = "";
  let group;
  try {
    text2 = readFileSync(file, "utf8");
    group = JSON.parse(text2).group;
  } catch {
    group = void 0;
  }
  if (!Number.isInteger(group) || group <= 1 || !endGroup(group, true)) {
    rmSync(file, { force: true });
    console.log("gate: no run to stop in this checkout");
    return 0;
  }
  try {
    if (readFileSync(file, "utf8") === text2) rmSync(file);
  } catch {
  }
  console.log(`gate: stopped the run of group ${String(group)}`);
  return 0;
}
async function main() {
  const { values, positionals, tokens } = parseArgs({ allowPositionals: true, tokens: true, options: { changed: { type: "string", default: "HEAD" }, risk: { type: "string" }, "red-tests": { type: "boolean", default: false }, stop: { type: "boolean", default: false } } });
  if (values.stop) {
    if (tokens.length !== 1) throw new Refused(USAGE);
    return stop();
  }
  const base = values.changed;
  const risk = values.risk;
  if (!positionals.length || base.startsWith("-") || !tokens.some((t) => t.kind === "option-terminator") || !RISKS.includes(risk)) throw new Refused(USAGE);
  const git = gitProgram();
  if (!git) throw new Refused("git not found on PATH");
  const touched = changedFiles(git, base, [], true).map((f) => f.replace(/^\.\//, ""));
  const cfg = resolveConfig({ project: "." });
  if (risk !== "critical") {
    const sensitive = [...cfg.sensitivePaths, ...blockedPaths(cfg.ownerPaths)].map((p) => p.replace(/\/$/, ""));
    const floor = touched.filter((f) => sensitive.some((p) => f === p || f.startsWith(`${p}/`)));
    if (floor.length) {
      console.log(`gate: risk ${risk} is below the floor critical: the branch changes sensitivePaths ${floor.map(shown).join(", ")}; run the critical flow`);
      return 1;
    }
  }
  const ui = touched.filter((f) => UI.test(f));
  console.log(ui.length ? `Screenshots: required: ${ui.map(shown).join(", ")}` : "Screenshots: not required");
  for (const { run, files, layer } of cfg.flow.points.gate.before) {
    const [name = "", ...args2] = run;
    const changed = changedFiles(git, base, files ?? []);
    const label = `gate.before (${layer}): ${run.map(shown).join(" ")}`;
    if (!changed.length) {
      console.log(`${label}: no changed file, skipped`);
      continue;
    }
    const before = changed.map(text);
    const r = spawnSync(found(name), [...args2, ...changed], { env: gitEnv(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 << 20, timeout: GATE_BEFORE_MS, killSignal: "SIGKILL", windowsHide: true });
    const code = r.status ?? 1;
    console.log(`${label}: ${changed.length} files, ${ended(r)}`);
    const rewritten = changed.filter((f, i) => text(f) !== before[i]);
    if (rewritten.length) console.log(`${label}: rewrote ${rewritten.map(shown).join(" ")}; commit them`);
    if (code === 0) continue;
    for (const line of lines(`${r.stdout ?? ""}${r.stderr ?? ""}`)) console.log(line);
    return code;
  }
  const [command = "", ...args] = positionals;
  const folder = mkdtempSync(join(tmpdir(), "cedarloom-gate-"));
  const gate = await runGate(command, args, ".", join(folder, "gate.log"), true);
  console.log(`gate: ${gate.how}`);
  if (gate.code !== 0 || gate.signaled) return gate.code || 1;
  const tested = values["red-tests"] ? await redTests(git, base, command, args, folder) : 0;
  if (tested !== 0 && tested !== 3) return tested;
  return prBefore(git, base, risk, cfg.flow.points.pr.before) ? 1 : tested;
}
function prBefore(git, base, risk, steps) {
  if (!steps.length) return false;
  if (gitOut(git, ["status", "--porcelain", "-z", "--untracked-files=normal"]).length) {
    console.log("pr.before: the working tree holds changes not committed: commit them, then run the gate again");
    return true;
  }
  const top = gitOut(git, ["rev-parse", "--show-toplevel"]).trim();
  const head = gitOut(git, ["rev-parse", "--verify", "HEAD^{commit}"]).trim();
  const tree = gitOut(git, ["rev-parse", "--verify", `${head}^{tree}`]).trim();
  const at = gitOut(git, ["merge-base", base, head]).trim();
  const names = gitOut(git, ["diff", "--name-only", "-z", `${at}..${head}`, "--"]).split("\0").filter(Boolean);
  const input = { point: "pr.before", risk, base: at, head, tree, ...fileList(names) };
  const ruleHash = stepsHash(steps);
  let held = 0;
  for (const [i, step] of steps.entries()) {
    const v = runStep("pr.before", step, input, top);
    writePoint(git, top, `pr.before.${i + 1}.json`, { point: "pr.before", risk, reviewer: `${i + 1}. ${v.step}`, verdict: v.verdict, text: v.text, headSha: head, treeSha: tree, baseSha: at, ruleHash });
    console.log(`pr.before: ${shown(v.step)}: ${v.verdict === "pass" ? "passed" : v.verdict === "void" ? "no verdict" : "failed"}${v.text ? `: ${shown(v.text)}` : ""}`);
    if (v.verdict !== "pass") held++;
  }
  if (held) console.log(`pr.before: ${held} of ${steps.length} steps did not pass: no pull request`);
  return held > 0;
}
async function redTests(git, base, command, args, folder) {
  const tests = changedFiles(git, base, []).map((f) => f.replace(/^\.\//, "")).filter((f) => TEST_FILE.test(f));
  if (!tests.length) {
    console.log("red tests: no added or changed test file");
    return 0;
  }
  const at = gitOut(git, ["merge-base", base, "HEAD"]).trim();
  const tree = join(folder, "base");
  const free = (project, ...a) => {
    try {
      return hookFreeGit(project, git)(...a);
    } catch (e) {
      throw new Refused(`git ${a.join(" ")} failed: ${shown(e.message)}`);
    }
  };
  const named = tests.map(shown).join(", ");
  try {
    free(".", "worktree", "add", "--quiet", "--detach", tree, at);
    for (const f of tests) {
      mkdirSync(dirname(join(tree, f)), { recursive: true });
      copyFileSync(f, join(tree, f));
    }
    const red = await runGate(command, args, tree, join(folder, "red-tests.log"), false);
    if (red.signaled) {
      console.log(`red tests: the run was ended (${red.how})`);
      return 1;
    }
    if (red.code === 0) {
      console.log(`red tests: the gate passes on the merge base ${at.slice(0, 7)} with the branch's test files ${named}: they catch nothing`);
      return 1;
    }
    for (const f of tests) rmSync(join(tree, f), { force: true });
    free(tree, "checkout", at, "--", ".");
    const bare = await runGate(command, args, tree, join(folder, "merge-base.log"), false);
    if (bare.signaled) {
      console.log(`red tests: the run was ended (${bare.how})`);
      return 1;
    }
    if (bare.code !== 0) {
      console.log(`red tests: the gate fails on the bare merge base ${at.slice(0, 7)} too (${bare.how}), so it cannot judge the branch's test files ${named}`);
      return 3;
    }
    console.log(`red tests: the gate fails on the merge base ${at.slice(0, 7)} with the branch's test files ${named} (${red.how}) and passes without them: they catch the change`);
    return 0;
  } finally {
    try {
      free(".", "worktree", "remove", "--force", tree);
    } catch (e) {
      console.log(`red tests: ${e.message}; remove the worktree ${tree} by hand`);
    }
  }
}
if (!help(import.meta.url, process.argv.slice(2))) {
  try {
    process.exitCode = await main();
  } catch (error) {
    const code = error.code;
    if (!(error instanceof Refused) && code !== "ERR_PARSE_ARGS_UNKNOWN_OPTION" && code !== "ERR_PARSE_ARGS_INVALID_OPTION_VALUE") throw error;
    console.error(error.message);
    process.exitCode = 2;
  }
}
