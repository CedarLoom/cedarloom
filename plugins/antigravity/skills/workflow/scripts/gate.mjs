// Usage: node gate.mjs --risk low|medium|high|critical [--changed <base>] [--red-tests] -- <gate command>
//        node gate.mjs --stop
// Run at the repository's checkout root. First the risk floor: a file changed since the merge base with <base>, committed, staged or in
// the working tree, deleted and untracked ones too, at or under a path of the config's sensitivePaths makes the floor critical, and a
// --risk below it exits 1, naming those files, before any command runs. Then warns, with the exit code left as it is, where the commits
// between origin/<base> and HEAD, those of origin/HEAD left out, hold the head of another branch of origin than the checked-out one
// (local refs only; none on a detached HEAD, as in the watcher's worktrees). Then prints `Screenshots: required` with the changed UI files
// (UI), else `Screenshots: not required`. Then runs each flow.points.gate.before step of the user, local and project config, in that
// order, on the files changed since the merge base with <base> (HEAD without --changed), uncommitted and untracked ones too, deleted
// ones not, that its files pathspecs match, appended as arguments, and names the files it rewrote, to be committed; a step no changed
// file matches is skipped. A failed step prints its output and ends the call with its exit code, before the gate. Then runs the gate
// command, a program on PATH or a path from the checkout, with its output to gate.log in a new folder below the temp folder, whose path
// it prints first, and a copy at .cedarloom/gate.log of the checkout, kept out of commits, for the watcher's run journal; prints the
// gate's failing lines (those naming an error or a failure, else its last 40 lines) and exits with the gate's exit code. With
// --red-tests, a gate that passed runs once more in a detached worktree of the merge base with <base> that holds the branch's added and
// changed test files (packages/shared/src/test-files.mts) and nothing else of it, without the gate.before steps; when that run passes too, it exits 1
// naming those files, as they catch nothing. When it fails, the gate runs once more on the bare merge base, and exits 3 when that fails
// too: the worktree cannot run the gate (it lacks ignored files such as installed dependencies), so it cannot judge the tests. A branch
// without such a file runs the gate once. git runs hook-free in the worktree, which goes after the run. Last, where the gate passed and
// red tests did not end the call, runs each flow.points.pr.before step (packages/flow/src/point-step.mts) on the committed head, with { point, risk,
// base, head, tree, files }: one that does not pass, or a working tree with changes not committed, exits 1, so the session opens no
// pull request. Each verdict goes to .cedarloom/points/pr.before.<n>.json, kept out of commits, bound to the risk class and the head's
// tree, which the watcher records in the job's run journal.
// The gate command runs in a process group of its own, recorded in .cedarloom/gate.run of the checkout, kept out of commits, while it
// runs. --stop, run at the checkout root, ends that group, the gate command and its children, and no other run: the way for a worker to
// end its own orphaned gate, where a pattern kill (pkill -f, killall) would also end other workers' gates.
// One run of the gate command ends after gate.minutes of the config, 60 by default. A run that its time limit or a signal ended, the
// gate command's own or this call's, is reported as timed out or killed with the step's name, never by the lines that name a failure.
// A SIGKILL to this call leaves it no report.
// Exit 2 on a usage error, a refused config, a failed git call or a program not on PATH.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { closeSync, copyFileSync, fstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readSync, rmSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { branchDiffs, gitProgram, hookFreeGit, program } from "@cedarloom/shared/git";
import { gitEnv, plainFile, Refused, resolveConfig } from "@cedarloom/config/config";
import { POINTS } from "@cedarloom/config/flow";
import { RISKS } from "@cedarloom/shared/ranks";
import { fileList, runStep, stepsHash, writeKept, writePoint } from "@cedarloom/flow/point-step";
import { GATE_LOG, GATE_RUN } from "@cedarloom/shared/run-files";
import { TEST_FILE } from "@cedarloom/shared/test-files";
import { MAX_ARTIFACT_BYTES } from "@cedarloom/flow/journal";
import { help } from "@cedarloom/shared/help";
import { groupAlive, killGroup, signalGroup } from "@cedarloom/shared/process-group";
import { blockedPaths } from "@cedarloom/contracts/owner-paths";
const USAGE = "usage: node gate.mjs --risk low|medium|high|critical [--changed <base>] [--red-tests] -- <gate command>, or node gate.mjs --stop";
const STOP_WAIT_MS = 5e3;
const FAILING = /\b(?:errors?|fail(?:s|ed|ing|ures?)?|not ok)\b|\u2716/i;
const PASSED = /^\s*(?:\u2714|ok \d|PASS\b)/;
const SHOWN_LINES = 100;
const UI = /\.(?:tsx|jsx|vue|svelte|css|scss|html)$/;
const GATE_BEFORE_MS = POINTS["gate.before"].timeout * 1e3;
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
function carried(git, base) {
  const origin = "refs/remotes/origin/";
  const own = gitOut(git, ["branch", "--show-current"]).trim();
  const refs = gitOut(git, ["for-each-ref", "--format=%(objectname) %(refname)", origin]).split("\n").filter(Boolean).map((line) => line.split(" "));
  const into = `${origin}${base.replace(/^(?:refs\/remotes\/)?origin\//, "")}`;
  if (!own || !refs.some(([, ref]) => ref === into)) return void 0;
  const landed = [into, `${origin}HEAD`].filter((name) => refs.some(([, ref]) => ref === name));
  const commits = gitOut(git, ["--no-replace-objects", "rev-list", "--topo-order", "HEAD", "--not", ...landed, "--"]).split("\n");
  const at = new Map(commits.map((commit, i) => [commit, i]));
  const others = refs.filter(([commit, ref]) => at.has(commit) && ref !== `${origin}${own}` && ref !== `${origin}HEAD`).sort(([a], [b]) => at.get(a) - at.get(b)).map(([, ref]) => shown(ref.slice("refs/remotes/".length)));
  if (!others.length) return void 0;
  const to = shown(into.slice("refs/remotes/".length));
  return `Warning: this branch holds the commits of ${others.join(", ")}, which conflict with ${to} once squashed there. Unless the chain is deliberate, take them out before the first push: git rebase --onto ${to} ${others[0]}`;
}
async function runGate(step, limitMs, command, args, cwd, log, show) {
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
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    endGroup(child.pid);
  }, limitMs);
  let record = () => {
  };
  const onSignal = (signal) => {
    killGroup(child.pid);
    record();
    writeSync(1, `gate: ${step} killed by ${signal}
`);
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
  const cut = timedOut || r.signal !== null;
  if ((code !== 0 || cut) && show) {
    const output = lines(written(fd));
    const failing = cut ? [] : output.filter((line) => FAILING.test(line) && !PASSED.test(line));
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
  return { code, how: timedOut ? `${ended(r, limitMs)} (gate.minutes)` : ended(r), cut };
}
const ended = (r, limitMs) => {
  if (limitMs !== void 0) return `timed out after ${limitMs / 6e4} minutes`;
  return r.status !== null ? `exit ${r.status}` : r.signal ? `killed by ${r.signal}` : `not run: ${r.error?.message}`;
};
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
function endGroup(pgid, wait = false) {
  try {
    if (!signalGroup(pgid, "SIGTERM")) return false;
  } catch {
    return false;
  }
  const kill = () => killGroup(pgid);
  if (!wait) {
    setTimeout(kill, STOP_WAIT_MS);
    return true;
  }
  for (let waited = 0; groupAlive(pgid) && waited < STOP_WAIT_MS; waited += 100) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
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
  const warning = carried(git, base);
  if (warning) console.log(warning);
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
    const timedOut = !!r.error && "code" in r.error && r.error.code === "ETIMEDOUT";
    console.log(`${label}: ${changed.length} files, ${ended(r, timedOut ? GATE_BEFORE_MS : void 0)}`);
    const rewritten = changed.filter((f, i) => text(f) !== before[i]);
    if (rewritten.length) console.log(`${label}: rewrote ${rewritten.map(shown).join(" ")}; commit them`);
    if (code === 0) continue;
    for (const line of lines(`${r.stdout ?? ""}${r.stderr ?? ""}`)) console.log(line);
    return code;
  }
  const [command = "", ...args] = positionals;
  const folder = mkdtempSync(join(tmpdir(), "cedarloom-gate-"));
  const limitMs = cfg.gate.minutes * 6e4;
  const gate = await runGate("gate command", limitMs, command, args, ".", join(folder, "gate.log"), true);
  console.log(`gate: ${gate.cut ? "gate command " : ""}${gate.how}`);
  if (gate.code !== 0 || gate.cut) return gate.code || 1;
  const tested = values["red-tests"] ? await redTests(git, base, limitMs, command, args, folder) : 0;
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
async function redTests(git, base, limitMs, command, args, folder) {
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
    const redStep = "red tests run";
    const red = await runGate(redStep, limitMs, command, args, tree, join(folder, "red-tests.log"), false);
    if (red.cut) {
      console.log(`gate: ${redStep} ${red.how}`);
      return 1;
    }
    if (red.code === 0) {
      console.log(`red tests: the gate passes on the merge base ${at.slice(0, 7)} with the branch's test files ${named}: they catch nothing`);
      return 1;
    }
    for (const f of tests) rmSync(join(tree, f), { force: true });
    free(tree, "checkout", at, "--", ".");
    const bareStep = "red tests run on the bare merge base";
    const bare = await runGate(bareStep, limitMs, command, args, tree, join(folder, "merge-base.log"), false);
    if (bare.cut) {
      console.log(`gate: ${bareStep} ${bare.how}`);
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
