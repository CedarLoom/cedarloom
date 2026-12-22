import { closeSync, constants, fstatSync, lstatSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fingerprintOf } from "../core/fingerprint.mjs";
import { appendEvent, foldRunToIndexes, readJournal, readTaskGeneration, recordArtifact, reduceRun, taskGeneration } from "../core/journal.mjs";
import { RISKS } from "../core/flow.mjs";
import { resolveConfig } from "../core/config.mjs";
import { hookFreeGit } from "../core/git.mjs";
import { GATE_LOG, POINT_FILES, stepName, stepsHash } from "../core/point-step.mjs";
import { parseVerdict, ruleHashOf } from "../core/verdict.mjs";
import { keysOf } from "./caps.mjs";
import { log, message, outsideSandbox, readJson, repositoryOf, task, TASKS, UNSANDBOXED } from "./common.mjs";
import { riskSection } from "../core/grade.mjs";
import {} from "../shared/log.mjs";
import {} from "./tasks.mjs";
const TEMPLATE = "builtin/build";
const claimRun = (job) => `${job}.take`;
const isTakeRun = (runId) => runId.endsWith(".take");
const fenceOf = (takes, keys) => ({ keys, generation: taskGeneration(takes.runs, keys), only: isTakeRun, unreadable: takes.unreadable });
function takeMoved(takes, keys) {
  const fence = fenceOf(takes, keys);
  try {
    const now = readTaskGeneration(keys, {}, isTakeRun);
    return now.generation !== fence.generation || now.unreadable.some((r) => !fence.unreadable.includes(r));
  } catch {
    return true;
  }
}
const MAX_LINES = 1e3;
const MAX_CONFIG_BYTES = 1 << 20;
const MAX_VERDICTS = 50;
const VERDICTS_MS = 3e4;
const MAX_POINT_FILES = 50;
const POINT_FILE = /^(?:review\.(?:before|findings)\.\d{1,2}|pr\.before)\.\d{1,2}\.json$/;
const riskOf = (job) => job.role?.risk ?? (job.role?.critical ? "critical" : "routine");
const who = (job) => ({ ...job.agent === void 0 ? {} : { agent: job.agent }, ...job.model === void 0 ? {} : { model: job.model }, ...job.effort === void 0 ? {} : { effort: job.effort } });
const outsideOf = (job) => job.tracker === void 0 || job.issue === void 0 ? {} : { tracker: job.tracker, ...job.key ? { key: true } : {} };
function start(job, step, jobs, takes) {
  const at = { at: job.started };
  const taskKeys = keysOf(job, jobs);
  appendEvent(job.job, { event: "run.started", repo: job.repo, template: TEMPLATE, risk: riskOf(job), issue: job.issue ?? null, ...outsideOf(job), pr: job.pr ?? null, branch: job.branch, taskKeys, jobId: job.job, sessionProvider: job.sessionProvider, ...who(job) }, at);
  appendEvent(job.job, { event: "step.started", step, kind: "skill", ...who(job) }, { ...at, ...takes ? { fence: fenceOf(takes, taskKeys) } : {} });
}
function runStarted(job, step, jobs, takes) {
  if (job.flow) return;
  try {
    start(job, step, jobs, takes);
  } catch (e) {
    log(`${job.repo}: job ${job.job}: run journal not started: ${message(e)}`, "warn");
  }
}
function ownerGate(holder, repo, pr, head, summary) {
  const { runId } = holder, gateId = `owner-${head}`;
  try {
    const { events } = readJournal(runId);
    if (!events.length) throw new Error(`run ${runId} has no journal`);
    if (Object.hasOwn(reduceRun(runId, events).gates, gateId)) return;
    appendEvent(runId, { event: "gate.opened", gateId, kind: "owner", headSha: head, summary });
  } catch (e) {
    log(`${repo}#${pr}: owner gate at ${head} not recorded: ${message(e)}`, "warn");
  }
}
function unsandboxed(jobs, since) {
  const open = jobs.find(outsideSandbox);
  if (open) return `worker ${open.job} ran without a sandbox`;
  const unreadable = "the record of the workers that ran without a sandbox is unreadable";
  let left;
  try {
    left = readJson(UNSANDBOXED, null);
  } catch (e) {
    return `${unreadable}: ${message(e)}`;
  }
  if (left === null) return null;
  if (typeof left !== "object" || typeof left.job !== "string" || typeof left.until !== "string" || Number.isNaN(Date.parse(left.until))) return unreadable;
  if (Number.isNaN(Date.parse(since))) return `its job's or run's start, ${since}, is unreadable`;
  return Date.parse(left.until) >= Date.parse(since) ? `worker ${left.job} ran without a sandbox until ${left.until}, after ${since}, when its job or run started` : null;
}
function gateDecision(runId, head) {
  const { events } = readJournal(runId);
  return events.length ? reduceRun(runId, events).gates[`owner-${head}`]?.decision ?? null : null;
}
const stepOutcome = (outcome) => outcome === null || outcome === "closed" || outcome === "question" ? "ok" : outcome === "stopped" ? "stopped" : "failed";
function runEnded(job, event, strict, say = log) {
  let replaces = false;
  try {
    const { events } = readJournal(job.job);
    const state = reduceRun(job.job, events);
    const before = events.findLast((e) => e.event === "run.ended");
    replaces = before !== void 0 && before.taskEvent?.outcome !== event.outcome;
    if (replaces) {
      foldRunToIndexes(job.job);
    } else if (state.status !== "ended") {
      const step = event.kind;
      if (state.steps.some((s) => s.step === step && s.status === "running")) {
        appendEvent(job.job, { event: "step.ended", step, outcome: stepOutcome(event.outcome), ...event.reason ? { reason: event.reason.text } : {}, durationMs: Math.max(0, Date.parse(event.exitAt ?? event.at) - Date.parse(job.started)) });
      }
      const has = (kind) => state.artifacts.some((a) => a.kind === kind);
      if (!has("result")) result(job, step, say);
      if (!has("verdicts")) verdicts(job, step, say);
      if (!has("gate-log")) gateLog(job, step, say);
      if (!has("merge-risk") && event.kind === "build" && event.pr !== null) risk(job, event.pr, step, say);
      points(job, step, say, new Set(state.artifacts.filter((a) => a.kind === "point").map((a) => a.name)));
      appendEvent(job.job, { event: "run.ended", outcome: event.outcome ?? "done", ...event.reason ? { reason: event.reason.text } : {}, ...fingerprintOf(job.repo), taskEvent: event });
    }
    if (!replaces) {
      foldRunToIndexes(job.job);
      return true;
    }
  } catch (e) {
    say(`${job.repo}: job ${job.job}: run journal not ended, its ended event written to tasks.jsonl itself: ${message(e)}`, "warn");
    if (written(event)) return true;
  }
  if (replaces) say(`${job.repo}: job ${job.job}: its end ${event.outcome ?? "done"} replaces its run's end, written to tasks.jsonl itself`, "debug");
  return write(job, event, strict, say);
}
function written(event) {
  try {
    return readFileSync(TASKS, "utf8").split("\n").includes(JSON.stringify(event));
  } catch {
    return false;
  }
}
function stepEnded(job, event, strict, say = log) {
  try {
    const last = readFileSync(TASKS, "utf8").split("\n").filter((l) => l.includes(`"job":${JSON.stringify(job.job)}`)).map((l) => JSON.parse(l)).findLast((e) => e.event === "ended" && e.job === job.job);
    if (last !== void 0 && last.outcome === event.outcome) return true;
  } catch (e) {
    if (e.code !== "ENOENT") say(`${job.repo}: job ${job.job}: tasks.jsonl not read, its ended event written once more: ${message(e)}`, "warn");
  }
  return write(job, event, strict, say);
}
function write(job, event, strict, say) {
  if (strict) {
    task(event);
    return true;
  }
  try {
    task(event);
    return true;
  } catch (e) {
    say(`${job.repo}: job ${job.job}: task event ended not written: ${message(e)}`, "error");
    return false;
  }
}
function own(job, name) {
  if (!job.worktree) return null;
  const folder = join(job.worktree, ".cedarloom");
  const found = lstatSync(folder, { throwIfNoEntry: false });
  if (!found) return null;
  if (!found.isDirectory()) throw new Error(`${folder} is no folder`);
  return join(folder, name);
}
function copied(job, file, kind, step) {
  try {
    return recordArtifact(job.job, { sourcePath: file, name: basename(file), kind, step });
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
}
function result(job, step, say) {
  try {
    const file = own(job, "result.json");
    if (file) copied(job, file, "result", step);
  } catch (e) {
    say(`${job.repo}: job ${job.job}: result file not recorded: ${message(e)}`, "warn");
  }
}
function gateLog(job, step, say) {
  try {
    const file = own(job, basename(GATE_LOG));
    if (file && (lstatSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0) >= Date.parse(job.started)) copied(job, file, "gate-log", step);
  } catch (e) {
    say(`${job.repo}: job ${job.job}: gate log not recorded: ${message(e)}`, "warn");
  }
}
function risk(job, pr, step, say) {
  let folder;
  try {
    const lines = riskSection(repositoryOf(job.repo).pullRequest(job.repo, pr).body);
    if (lines === null) return;
    folder = mkdtempSync(join(tmpdir(), "cedarloom-risk-"));
    writeFileSync(join(folder, "merge-risk.md"), `${lines.join("\n")}
`, { mode: 384 });
    copied(job, join(folder, "merge-risk.md"), "merge-risk", step);
  } catch (e) {
    say(`${job.repo}: job ${job.job}: merge risk lines not recorded: ${message(e)}`, "warn");
  } finally {
    if (folder) rmSync(folder, { recursive: true, force: true });
  }
}
function unbound(git, head, rules, v, asked) {
  const once = (key, ask) => {
    if (!asked.has(key)) {
      try {
        asked.set(key, ask());
      } catch (e) {
        if (typeof e.status !== "number") throw e;
        asked.set(key, "");
      }
    }
    return asked.get(key);
  };
  const ancestor = (a, b) => once(`${a}..${b}`, () => {
    git("merge-base", "--is-ancestor", a, b);
    return "yes";
  }) === "yes";
  if (!rules.has(v.ruleHash)) return `rule ${v.ruleHash} is the gates of no risk level from the job's up in the worktree's config`;
  if (v.baseSha === v.headSha) return `base ${v.baseSha} is its head: no change to review`;
  if (!ancestor(v.headSha, head)) return `head ${v.headSha} is no commit of the job's head ${head}`;
  if (once(`${v.headSha}^{tree}`, () => git("rev-parse", "--verify", "--quiet", `${v.headSha}^{tree}`).trim()) !== v.treeSha) return `tree ${v.treeSha} is not the tree of ${v.headSha}`;
  if (!ancestor(v.baseSha, v.headSha)) return `base ${v.baseSha} is no ancestor of ${v.headSha}`;
  return null;
}
function flowOf(repo, worktree) {
  const path = join(worktree, "cedarloom.json");
  let fd;
  try {
    fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
    return resolveConfig({ project: null, repo, skipProject: true }).flow;
  }
  try {
    const found = fstatSync(fd);
    if (!found.isFile() || found.size > MAX_CONFIG_BYTES) throw new Error(`${path} is no regular file of at most ${MAX_CONFIG_BYTES} bytes`);
    return resolveConfig({ project: null, repo, repository: path, text: readFileSync(fd, "utf8") }).flow;
  } finally {
    closeSync(fd);
  }
}
function points(job, step, say, recorded) {
  try {
    const folder = own(job, POINT_FILES.slice(".cedarloom/".length));
    const found = folder && lstatSync(folder, { throwIfNoEntry: false });
    if (!folder || !found) return;
    if (!found.isDirectory()) throw new Error(`${folder} is no folder`);
    const since = Date.parse(job.started);
    const files = readdirSync(folder).filter((name) => POINT_FILE.test(name) && !recorded.has(name)).sort().filter((name) => (lstatSync(join(folder, name), { throwIfNoEntry: false })?.mtimeMs ?? 0) >= since);
    if (files.length > MAX_POINT_FILES) say(`${job.repo}: job ${job.job}: step outputs past ${MAX_POINT_FILES} not recorded`, "warn");
    let pr;
    for (const name of files.slice(0, MAX_POINT_FILES)) {
      try {
        const copy = copied(job, join(folder, name), "point", step);
        if (!copy || !name.startsWith("pr.before.") || !job.worktree) continue;
        pr ??= prCheck(job);
        const why = prVerdict(job, pr, copy, Number(name.split(".")[2]));
        if (why) say(`${job.repo}: job ${job.job}: pr.before verdict ${name} not recorded: ${why}`, "warn");
      } catch (e) {
        say(`${job.repo}: job ${job.job}: step output ${name} not recorded: ${message(e)}`, "warn");
      }
    }
  } catch (e) {
    say(`${job.repo}: job ${job.job}: step outputs not recorded: ${message(e)}`, "warn");
  }
}
function prCheck(job) {
  const git = hookFreeGit(job.worktree, void 0, 1e4);
  const steps = flowOf(job.repo, job.worktree).points.pr.before;
  return { git, head: git("rev-parse", "--verify", "HEAD^{commit}").trim(), steps, rule: stepsHash(steps), asked: /* @__PURE__ */ new Map() };
}
function prVerdict(job, pr, copy, n) {
  let v;
  try {
    v = JSON.parse(readFileSync(copy.artifactPath, "utf8"));
  } catch {
    return "its output is no JSON";
  }
  const { point, risk: risk2, reviewer, verdict, headSha, treeSha, baseSha, ruleHash } = v ?? {};
  if (point !== "pr.before" || !RISKS.includes(risk2) || typeof reviewer !== "string" || verdict !== "pass" && verdict !== "fail" && verdict !== "void" || ![headSha, treeSha, baseSha].every((h) => typeof h === "string" && /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(h)) || typeof ruleHash !== "string" || !/^[0-9a-f]{64}$/.test(ruleHash)) return "its output is no pr.before verdict";
  if (verdict === "void") return null;
  if (ruleHash !== pr.rule) return `rule ${ruleHash} is not the hash of the worktree config's pr.before steps`;
  const step = pr.steps[n - 1];
  if (!step || reviewer !== `${n}. ${stepName(step)}`) return `it names no step ${n} of the worktree config's pr.before steps`;
  if (RISKS.indexOf(risk2) < RISKS.indexOf(riskOf(job))) return `risk ${risk2} is below the job's ${riskOf(job)}`;
  const why = unbound(pr.git, pr.head, /* @__PURE__ */ new Set([ruleHash]), { reviewer, verdict, headSha, treeSha, baseSha, ruleHash, at: "", round: 0 }, pr.asked);
  if (why) return why;
  appendEvent(job.job, { event: "verdict.recorded", step: "pr.before", reviewer, verdict, treeSha, baseSha, ruleHash, artifactId: copy.event.id });
  return null;
}
function verdicts(job, step, say) {
  try {
    const file = own(job, "verdicts.jsonl");
    const copy = file && copied(job, file, "verdicts", step);
    if (!copy || !job.worktree) return;
    const git = hookFreeGit(job.worktree, void 0, 1e4);
    const head = git("rev-parse", "--verify", "HEAD^{commit}").trim();
    const gates = flowOf(job.repo, job.worktree).gates;
    const rules = new Set(RISKS.slice(RISKS.indexOf(riskOf(job))).map((r) => ruleHashOf(r, gates[r])));
    const asked = /* @__PURE__ */ new Map();
    const since = Date.parse(job.started);
    const until = Date.now() + VERDICTS_MS;
    let read = 0, checked = 0;
    for (const [i, line] of readFileSync(copy.artifactPath, "utf8").split("\n").entries()) {
      if (!line.trim()) continue;
      const stop = ++read > MAX_LINES ? `${MAX_LINES} lines` : Date.now() > until ? `${VERDICTS_MS / 1e3} seconds` : null;
      if (stop) {
        say(`${job.repo}: job ${job.job}: verdicts from line ${i + 1} on not recorded: past ${stop}`, "warn");
        break;
      }
      const v = parseVerdict(line);
      if (typeof v !== "string" && Date.parse(v.at) < since) continue;
      if (++checked > MAX_VERDICTS) {
        say(`${job.repo}: job ${job.job}: verdicts from line ${i + 1} on not recorded: past ${MAX_VERDICTS} verdicts`, "warn");
        break;
      }
      const why = typeof v === "string" ? v : job.review && v.headSha !== job.head ? `head ${v.headSha} is not the head the review job was started on` : unbound(git, head, rules, v, asked);
      if (why !== null || typeof v === "string") {
        say(`${job.repo}: job ${job.job}: verdict on line ${i + 1} not recorded: ${why}`, "warn");
        continue;
      }
      try {
        appendEvent(job.job, { event: "verdict.recorded", step, reviewer: v.reviewer, verdict: v.verdict, ...v.reason ? { reason: v.reason } : {}, treeSha: v.treeSha, baseSha: v.baseSha, headSha: v.headSha, ruleHash: v.ruleHash, ...v.findings ? { findings: v.findings } : {}, ...v.raised ? { raised: v.raised } : {}, artifactId: copy.event.id });
      } catch (e) {
        say(`${job.repo}: job ${job.job}: verdict on line ${i + 1} not recorded: ${message(e)}`, "warn");
      }
    }
  } catch (e) {
    say(`${job.repo}: job ${job.job}: verdicts not recorded: ${message(e)}`, "warn");
  }
}
export {
  TEMPLATE,
  claimRun,
  flowOf,
  gateDecision,
  isTakeRun,
  ownerGate,
  runEnded,
  runStarted,
  stepEnded,
  takeMoved,
  unbound,
  unsandboxed
};
