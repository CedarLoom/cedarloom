import { spawn } from "node:child_process";
import { closeSync, openSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { running as workerRuns, startTime } from "../core/lock.mjs";
import { signalGroup } from "../core/process-group.mjs";
import { AGENTS } from "../providers/agent/contract.mjs";
import { budget } from "../core/registry.mjs";
import { burn, parseUsageSamples } from "../shared/account-usage.mjs";
import { HARD_MAX, measure, readings as hostReadings } from "./capacity.mjs";
import { escaped } from "../core/policy.mjs";
import { agentPost } from "../core/thread.mjs";
import { accountsMap, hookSettings } from "../core/config.mjs";
import { begun, claudeModels, keptOf, leftover, nextRun, withModels } from "./leftover.mjs";
import { diffReviewers, ofSplit, userSuite, withModel } from "../bench/bench.mjs";
import { CHILD_ARGS, judges as judgesOf } from "../monitor/score.mjs";
import { fileRunPlan } from "./schedules.mjs";
import { ANALYZE_AT, ANALYZE_REPO, analyzeBrief, analyzeDue, analyzes, draftBody, skipped, toFile } from "./analyze.mjs";
import { folder as mishapFolder } from "../monitor/mishap.mjs";
import { PAUSED } from "./watch.mjs";
import { healthIssues } from "./health-issues.mjs";
import { cloneOf, DIR, exec, isPaused, HEALTH, KAIZEN, labelsOf, LEFTOVER, LEFTOVER_LOG, LEFTOVER_SUITE, live, loader, log, message, MISHAP, note, noteHeld, ownerStep, ownRepository, readJson, repositoryOf, SCHEDULES, trackerOf, watched, writeJson } from "./common.mjs";
import { admitted, MIN_ROOM, queue, scopeHeld, startWorker } from "./starts.mjs";
import { listRuns } from "../core/journal.mjs";
import { isFlowRun } from "./flow-runner.mjs";
import { backgroundRun } from "./background.mjs";
function queueRun(poll, { repo, run, at, clone, base, cfg, by }, mark) {
  const build = cfg.models.analyze;
  queue(poll, { repo, work: "scheduled", at, title: `${run} run` }, (hold) => {
    if (poll.readyWaits.has(repo.toLowerCase())) return hold("held: a ready issue waits");
    const open = backgroundRun(repo, cfg, /* @__PURE__ */ new Date(), listRuns({ only: isFlowRun }).runs);
    if (open) return hold(`held: ${open}`);
    const room = admitted(poll, { build, claude: true });
    if (!room.fits) return hold(`held: ${room.line}`);
    if (room.room !== null && room.room <= MIN_ROOM) return hold(`held: the usage room of ${room.candidate?.agent} is not above ${MIN_ROOM}%`);
    const limit = scopeHeld(poll, repo, false);
    if (limit) return hold(`held: ${limit}`);
    const marked = readJson(SCHEDULES, {});
    try {
      const text = mark();
      if (text === null) return note(poll, at, "nothing to do, not started");
      const job = startWorker(clone(), text, { repo, branch: `cedarloom/${run}`, schedule: run }, base, room, poll);
      poll.running.add(live(job));
      note(poll, at, `started ${job.job} by ${by}`);
    } catch (e) {
      if (message(e) === "skip: taken") {
        writeJson(SCHEDULES, marked);
        return hold("skip: taken");
      }
      hold(`not started, runs again on its next trigger: ${message(e)}`, null);
    }
  });
}
function pollAnalyze(repo, clone, base, cfg, poll) {
  const k = `${repo.toLowerCase()} analyze`;
  const on = analyzes(cfg.monitor.analyze, repo);
  const stored = readJson(SCHEDULES, {})[k]?.last;
  const was = typeof stored === "string" ? Date.parse(stored) : NaN;
  const last = Number.isNaN(was) ? void 0 : was;
  const now = Date.now();
  const keep = on ? last ?? now : void 0;
  const save = (t) => writeJson(SCHEDULES, { ...readJson(SCHEDULES, {}), [k]: { last: t === void 0 ? void 0 : new Date(t).toISOString() } });
  if (keep !== last) save(keep);
  if (!analyzeDue({ on, repo, last, now })) return;
  const at = `${repo} analyze run`;
  if (isPaused(cfg, repo)) return noteHeld(poll, at, `due, held: ${PAUSED}`);
  queueRun(poll, { repo, run: "analyze", at, clone, base, cfg, by: `its time ${ANALYZE_AT}` }, () => {
    save(now);
    return analysisBrief(repo);
  });
}
const openIssues = (repo) => trackerOf(repo).list(repo, { state: "open", limit: 1e3 });
const mishapCauses = () => JSON.parse(exec(process.execPath, [MISHAP, "list", "--json"]));
function analysisBrief(repo) {
  const doc = mishapCauses();
  const skip = skipped(doc.causes, openIssues(repo));
  const causes = doc.causes.filter((c) => !skip.has(c.slug));
  if (!causes.length) return null;
  const dir = mishapFolder();
  const files = causes.map((c) => ({ slug: c.slug, text: readFileSync(join(dir, `${c.slug}.md`), "utf8") }));
  return analyzeBrief({ list: JSON.stringify({ ...doc, causes }, null, 2), files, measures: exec(process.execPath, [KAIZEN]).trim(), rows: exec(process.execPath, [KAIZEN, "--rows"]).trim(), health: exec(process.execPath, [HEALTH, "--json"]).trim() });
}
function privateNames(cfg, memory) {
  memory.self ||= ownRepository().login();
  const listed = watched(cfg, memory).map(([r]) => r);
  const rows = JSON.parse(exec(process.execPath, [KAIZEN, "--rows"])).flatMap((r) => r.repo ? [r.repo] : []);
  const repos = [...listed, ...[...memory.discovered.values()].flatMap((d) => d.listed.map((l) => l.nameWithOwner)), ...rows];
  const names = [...repos, ...repos.flatMap((r) => r.split("/")), ...Object.keys(cfg.watch.owners), memory.self, ...memory.appBotCache ? [memory.appBotCache.login, memory.appBotCache.login.slice(0, -5)] : []];
  const own = [ANALYZE_REPO, ...ANALYZE_REPO.split("/")].map((n) => n.toLowerCase());
  return [...new Set(names.filter((n) => n && !own.includes(n.toLowerCase())))];
}
function endAnalysis(job, s, cfg, memory) {
  const reason = s.result?.question ? `it asks: ${s.result.question.text}` : s.result?.reason || s.reason;
  if (job.stopped || s.status !== "done" || !s.result || s.result.question) return `no draft filed${reason ? `: ${reason}` : ""}`;
  try {
    const { causes } = mishapCauses();
    const { file, dropped } = toFile(s.result.drafts ?? [], { causes: causes.map((c) => c.slug), skip: skipped(causes, openIssues(job.repo)), private: privateNames(cfg, memory) });
    const lines = file.map((d) => {
      try {
        return `${d.slug} filed as ${trackerOf(job.repo).create(job.repo, d.title, [labelsOf(job.repo).plan], agentPost(draftBody(d)))}`;
      } catch (e) {
        return `${d.slug} not filed: ${message(e)}`;
      }
    });
    const out = [...lines, ...dropped.map((d) => `${d.slug ?? "a draft"} not filed: ${d.why}`)];
    return out.length ? out.join("; ") : `no draft${s.result.summary ? `: ${s.result.summary.slice(0, 300)}` : ""}`;
  } catch (e) {
    return `no draft filed: ${message(e)}`;
  }
}
function fileHealthIssues(cfg, memory) {
  if (!watched(cfg, memory).some(([r]) => r.toLowerCase() === ANALYZE_REPO.toLowerCase())) return `${ANALYZE_REPO} is not watched`;
  const { checks } = JSON.parse(exec(process.execPath, [HEALTH, "--json"]));
  const tracker = trackerOf(ANALYZE_REPO);
  memory.self ||= ownRepository().login();
  if (!memory.self) throw new Error("gh names no login");
  const issues = checks.filter((c) => c.fix !== null && c.status !== "ok" && c.status !== "unknown").flatMap((c) => tracker.list(ANALYZE_REPO, { state: "all", search: `author:${memory.self} in:title "health: ${c.id}"`, limit: 20 }));
  const plan = healthIssues({ checks, issues, hidden: privateNames(cfg, memory) });
  for (const c of plan.create) tracker.create(ANALYZE_REPO, c.title, [labelsOf(ANALYZE_REPO).plan], c.body);
  for (const e of plan.edit) tracker.edit(ANALYZE_REPO, e.number, { body: e.body });
  return [`${plan.create.length} filed`, `${plan.edit.length} updated`, ...plan.skipped.map((s) => `${s.id} not filed: ${s.why}`)].join(", ");
}
function filedPlan(repo, drafts) {
  const out = fileRunPlan({ repo, drafts, gh: budget, now: /* @__PURE__ */ new Date() });
  const plan = out.added.length && out.plan ? repositoryOf(repo).parseWebUrl(out.plan) : void 0;
  if (plan?.kind === "issue") ownerStep("needs-human", repo, plan.number, "issue");
  else if (out.added.length) log(`${repo}: the plan ${escaped(out.plan ?? "")} names no issue, so no owner step is noticed`, "warn");
  const filed = out.added.length ? `items ${out.added.map((i) => i.n).join(", ")} filed in the plan ${out.plan}` : "no new item";
  return [filed, ...out.skipped.map((i) => `${i.title} not filed: ${i.why}`), ...out.dropped.map((why) => `not filed: ${why}`)].join("; ");
}
const MODELS = fileURLToPath(new URL("../core/models.json", import.meta.url));
const BENCH = fileURLToPath(new URL("../bench/bench.mjs", import.meta.url)), SCORE = fileURLToPath(new URL("../monitor/score.mjs", import.meta.url));
const LEFTOVER_RUN = fileURLToPath(new URL("leftover-run.mjs", import.meta.url));
const EXIT = /^leftover run exit (-?\d+)$/;
function stopLeftover(why) {
  const run = readJson(LEFTOVER, {}).run;
  if (!run || !workerRuns(run)) return null;
  signalGroup(run.pid, "SIGTERM");
  return `the ${run.kind} run ${run.pid} stopped: ${why}`;
}
function pollLeftover(poll, repos) {
  const at = "leftover run";
  const doc = readJson(LEFTOVER, {});
  let state = keptOf(doc);
  const run = doc["run"];
  const save = (r) => writeJson(LEFTOVER, { ...state, ...r ? { run: r } : {} });
  const readyWaits = [...poll.readyWaits].filter(([repo, host]) => host && !isPaused(poll.cfg, repo) && repos.some(([r]) => r.toLowerCase() === repo)).map(([repo]) => repo);
  const waits = [...poll.hostWaits][0] ?? (readyWaits.length ? `a ready issue of ${readyWaits.join(", ")} waits for room` : void 0);
  if (run) {
    if (workerRuns(run)) {
      return note(poll, at, (waits ? stopLeftover(`a start waits (${waits})`) : null) ?? `the ${run.kind} run ${run.pid} runs`);
    }
    let last = "";
    try {
      last = readFileSync(LEFTOVER_LOG, "utf8").trimEnd().split("\n").at(-1) ?? "";
    } catch {
    }
    const exit = EXIT.exec(last)?.[1];
    if (exit === "0" && run.model !== null) state = { ...state, pending: state.pending.filter((m) => m !== run.model) };
    log(`${at}: the ${run.kind} run ${run.pid} ended${exit === void 0 ? " without an exit status" : ` with exit status ${exit}`}, its output in ${LEFTOVER_LOG}`);
    save(void 0);
  }
  const { features } = hookSettings();
  const { cfg } = poll;
  const benchAuto = features.bench && cfg.bench.auto, judgeAuto = features.judge && cfg.scoring.auto;
  const models = claudeModels(readJson(MODELS, null));
  const read = models.length ? withModels(state, models, benchAuto) : state;
  if (JSON.stringify(read) !== JSON.stringify(state)) {
    state = read;
    save(void 0);
  }
  if (!benchAuto && !judgeAuto) return;
  if (waits) return noteHeld(poll, at, `held: a start waits (${waits})`);
  const suites = /* @__PURE__ */ new Map();
  const onAgent = (suite, a) => {
    const own = { ...suite, configurations: suite.configurations.filter((c) => c.agent === a) };
    return a === "claude" && state.pending[0] !== void 0 && own.configurations.length ? withModel(own, state.pending[0]) : own;
  };
  if (benchAuto) {
    for (const name of cfg.bench.suites) {
      const skip = (why) => note(poll, `${at} bench ${name}`, why);
      let found;
      try {
        found = userSuite(name);
      } catch (e) {
        skip(message(e));
        continue;
      }
      if (!found) {
        skip(`no suite ${name} in the user suite folder (cedarloom bench add --suite ${name})`);
        continue;
      }
      const named = [...new Set(found.suite.tasks.map((t) => t.repo?.toLowerCase()))];
      const entry = named.length === 1 ? repos.find(([repo]) => repo.toLowerCase() === named[0]) : void 0;
      const tasks = ofSplit(found.suite, "dev").tasks.length;
      const runs = Object.fromEntries(AGENTS.map((a) => [a, tasks * onAgent(found.suite, a).configurations.length]));
      if (!entry) skip(`the suite ${name} names no one watched repository in its tasks (repo, else a title owner/repo#n)`);
      else if (isPaused(cfg, entry[0])) noteHeld(poll, `${at} bench ${name}`, `held: ${PAUSED}`);
      else if (!tasks) skip(`the suite ${name} has no task of the dev split, which bench run runs`);
      else {
        let repoCfg;
        try {
          repoCfg = loader(["--repo", entry[0]]);
        } catch (e) {
          skip(message(e));
          continue;
        }
        const extra = Object.fromEntries(AGENTS.filter((a) => (runs[a] ?? 0) > 0).map((a) => {
          const { reviewer, judge: judge2 } = diffReviewers(repoCfg.models, a);
          const others = reviewer && judge2 ? [...new Set([reviewer.agent, judge2.agent].filter((x) => x !== a))] : [];
          return [a, others];
        }));
        suites.set(name, { suite: found.suite, clone: () => cloneOf(entry[0], entry[1]), runs, extra });
      }
    }
  }
  const bench = suites.size ? { suites: [...suites].map(([name, s]) => ({ name, runs: s.runs, extra: s.extra })) } : null;
  const judges = judgeAuto ? judgesOf().filter((j) => Object.hasOwn(CHILD_ARGS, j.agent)) : [];
  const benchAgents = AGENTS.filter((a) => [...suites.values()].some((s) => (s.runs[a] ?? 0) > 0));
  const extraAgents = [...suites.values()].flatMap((s) => Object.values(s.extra).flat());
  const agents = [.../* @__PURE__ */ new Set([...benchAgents, ...extraAgents, ...judges.map((j) => j.agent)])];
  if (!agents.length) return;
  const measured = measure(DIR, agents, () => hostReadings(accountsMap(cfg.accounts)));
  let samples = null;
  try {
    samples = parseUsageSamples(readFileSync(join(DIR, "usage-samples.json"), "utf8"));
  } catch {
  }
  const max = typeof cfg.maxWorkers === "number" ? cfg.maxWorkers : measured.config?.maxWorkers;
  const workers = Math.min(HARD_MAX, typeof max === "number" ? max : measured.machine?.cores ?? HARD_MAX);
  const now = Date.now();
  const left = (agent) => leftover(measured.usage, agent, burn(samples?.[agent]?.samples ?? []), workers, cfg.usage.lines[agent], now);
  const leftByAgent = Object.fromEntries(agents.map((a) => [a, left(a)]));
  const benchLeft = benchAgents.map((a) => ({ agent: a, left: leftByAgent[a] ?? null }));
  const judgeLeft = judges.map((j) => ({ agent: j.agent, left: leftByAgent[j.agent] ?? null }));
  const next = nextRun(state, bench ? { agents: benchLeft, suites: bench.suites, room: leftByAgent } : null, judgeLeft);
  const chosen = (next?.kind === "bench" ? benchLeft : judgeLeft).find((j) => j.agent === next?.agent)?.left;
  if (!next || !chosen) return note(poll, at, "no room a 7-day reset would discard beyond what build workers could use");
  const ran = next.kind === "bench" ? suites.get(next.suite) : void 0;
  const judge = next.kind === "judge" ? judges.find((j) => j.agent === next.agent) : void 0;
  const benched = next.kind === "bench" && ran ? onAgent(ran.suite, next.agent) : void 0;
  const role = next.kind === "bench" || !judge ? { build: { candidates: [{ agent: next.agent, model: benched?.configurations[0]?.model ?? "" }] }, ...next.agent === "claude" ? { claude: true } : {}, leftover: true } : { build: { candidates: [judge] }, judge: true };
  const room = admitted(poll, role);
  if (!room.fits) return noteHeld(poll, at, `held: ${room.line}`);
  let args, cwd;
  if (next.kind === "judge") {
    cwd = DIR;
    args = [SCORE, "--agent", next.agent];
  } else if (benched) {
    cwd = ran.clone();
    writeJson(LEFTOVER_SUITE, benched);
    args = [BENCH, "run", LEFTOVER_SUITE, "--k", "1"];
  } else return;
  const out = openSync(LEFTOVER_LOG, "w");
  let pid;
  try {
    const child = spawn(process.execPath, [LEFTOVER_RUN, String(next.until), ...args], { cwd, detached: true, stdio: ["ignore", out, out], windowsHide: true });
    child.on("error", (e) => log(`${at}: ${message(e)}`, "warn"));
    child.unref();
    pid = child.pid;
  } finally {
    closeSync(out);
  }
  const started = pid === void 0 ? null : startTime(pid);
  if (pid === void 0 || started === null) return note(poll, at, `the ${next.kind} run did not start`, "warn");
  state = begun(state, next, chosen.resetsAt, now);
  save({ kind: next.kind, suite: next.kind === "bench" ? next.suite : null, model: next.kind === "bench" ? next.model : null, pid, started });
  log(`${at}: started the ${next.kind} run ${pid}${next.kind === "bench" ? ` of the suite ${next.suite} on ${next.agent}${next.model ? ` for ${next.model}` : ""}` : ` of the jobs judged on ${next.agent}`}, at most ${next.hours} hours before the 7-day reset at ${new Date(next.until).toISOString()}`);
}
export {
  endAnalysis,
  fileHealthIssues,
  filedPlan,
  pollAnalyze,
  pollLeftover,
  stopLeftover
};
