import { spawn } from "node:child_process";
import { closeSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { pickAccount } from "../providers/accounts/contract.mjs";
import { agent, runs } from "../providers/agent/contract.mjs";
import { CONTAINER_SANDBOXES } from "../providers/sandbox/contract.mjs";
import { isExtensionProvider } from "../extensions/manifest.mjs";
import { parseCapabilities } from "../providers/session/contract.mjs";
import { approvedAgentPlugins } from "../extensions/plugins.mjs";
import { budget, provider as registered } from "../core/registry.mjs";
import { RISKS } from "../core/flow.mjs";
import { claudeProjects } from "../core/state.mjs";
import { heldBy, roomOf, routed, unpaused } from "../shared/account-usage.mjs";
import { nonColabCandidates, planColabRoutine, provisionColabRoutine } from "./colab-routing.mjs";
import { bucketKeyOf, pickModel } from "../shared/model-pick.mjs";
import { capacity, measure, readings as hostReadings, reserved } from "./capacity.mjs";
import { escaped, watcherEnv } from "../core/policy.mjs";
import {} from "../shared/log.mjs";
import { accountsMap, described, hookSettings, rowsOn, sandboxSessionWhy } from "../core/config.mjs";
import { openRoutes } from "../providers/model/run.mjs";
import { COLAB_SERVER, colabFolder, COLAB_SESSION } from "../providers/model/registry.mjs";
import { running as alive, startTime } from "../core/lock.mjs";
import { areasOf, limitsOf, priorityOf, sessionOf, scopeRoom, sourceOf, startInOrder } from "../shared/order.mjs";
import { inAreas } from "./ready.mjs";
import { applied, capOf, keysOf, overrides, parse as parseCaps } from "./caps.mjs";
import { capsOf, NAMES, onOf, stallOf } from "../shared/metrics.mjs";
import { modelMismatch, read as readTasks, tokensOf, within } from "./tasks.mjs";
import { benchLines, MARGIN, withinMargin } from "../bench/lines.mjs";
import { CAPPED, hasLabel } from "./watch.mjs";
import { runEnded, runStarted, stepEnded, takeMoved } from "./run-journal.mjs";
import { CAPS, commitWaitedOutContinuation, DIR, exec, key, labelsOf, LIMITS, live, log, message, note, ORDER, readJson, record, SCAN, TASKS, VERSION, writeJobs, writeJson } from "./common.mjs";
const NO_RESULT_ENDS = 3;
const limitOf = (job) => job.capped !== void 0 ? `${CAPPED} ${job.capped.cap} ${NAMES[job.capped.metric]}` : job.stalled ? `${job.stall === void 0 ? "" : `${job.stall} `}active minutes without progress` : `${job.hours} hours of active time`;
const DISK_FLOOR = 20 * 2 ** 30;
const QUEUE_READ = "queue";
const leftOf = (out) => `${typeof out.aside === "string" ? `; its old brief or result file stays aside: ${out.aside}` : ""}${typeof out.left === "string" ? `; its old job folder stays: ${out.left}` : ""}`;
function readCaps(say = log) {
  try {
    return parseCaps(readFileSync(CAPS, "utf8"));
  } catch (e) {
    if (e.code !== "ENOENT") say(`${CAPS}: not read, the jobs keep their own usage caps: ${message(e)}`, "warn");
    return {};
  }
}
function spent(job, say = log) {
  const none = (why) => {
    say(`${job.repo}: job ${job.job}: tokens not read: ${why}`, "warn");
    return { tokens: "unreadable", sessions: "unreadable", calls: "unreadable", ci: null };
  };
  if (!job.worktree) return none("its status named no worktree");
  let scan;
  try {
    scan = JSON.parse(exec(process.execPath, [SCAN, "--json", "--since", job.started, ...job.agent ? ["--agent", job.agent] : [], "--worktree", job.worktree, ...job.temp ? ["--temp", job.temp] : []]));
  } catch (e) {
    return none(message(e));
  }
  const sessions = [...new Set([...scan.tokens, ...scan.usage].filter((r) => !r.reviewer).map((r) => r.session))];
  if (!sessions.length) return none("no session found in its worktree since its start");
  const tools = scan.usage.filter((r) => r.kind === "tool" && !r.reviewer);
  const calls = hookSettings().features.scores ? { failed: tools.reduce((s, r) => s + r.errors, 0), repeated: tools.reduce((s, r) => s + (r.repeats ?? 0), 0) } : null;
  const ci = tools.flatMap((r) => r.ci_waits ?? []).filter(([from]) => Date.parse(from) >= runStart(job)).map(([from, to]) => ({ from, to }));
  return { tokens: tokensOf(scan.tokens), sessions, calls, ci };
}
const NAME = /^[\w.:@-]{1,100}$/;
const named = (name) => NAME.test(name) ? name : "other";
const namedSession = (name) => NAME.test(name) || isExtensionProvider(name) ? name : "other";
function exitOf(job, say = log) {
  if (!job.worktree || (job.agent ?? "claude") !== "claude" || job.outOfTime) return null;
  let at;
  try {
    at = lastWrite(job.worktree, [...configDirs().map((dir) => join(dir, "projects")), ...claudeProjects().slice(1)]);
  } catch (e) {
    say(`${job.repo}: job ${job.job}: exit time not read: ${message(e)}`, "warn");
    return null;
  }
  return at !== null && at >= Date.parse(job.started) ? new Date(at).toISOString() : null;
}
function collectEnded(job, say = log) {
  const exitAt = exitOf(job, say);
  const used = spent(job, say);
  return { exitAt, ...used };
}
const kindOf = (job) => job.flow ? job.flow.kind : job.schedule ? "schedule" : job.followUp ? job.conflict ? "conflict" : job.review ? "review" : "follow-up" : "build";
function ended(job, outcome, s, strict = false, say = log, precomputed) {
  if (job.outcome || job.regenerate) return;
  const reason = reasonOf(job, outcome, s);
  const at = (/* @__PURE__ */ new Date()).toISOString();
  const { exitAt, ci, ...used } = precomputed ?? collectEnded(job, say);
  if (ci !== null) ciWaited(job, ci);
  const end = Date.parse(exitAt ?? at);
  const event = { event: "ended", at, repo: job.repo, issue: job.issue ?? null, ...job.tracker === void 0 ? {} : { tracker: job.tracker }, pr: job.pr ?? null, job: job.job, kind: kindOf(job), start: job.started, exitAt, ...timesOf(job, end), ownerWaits: ownerWaits(job, end), outcome, sessionProvider: namedSession(job.sessionProvider), agent: job.agent ?? null, model: job.model === void 0 ? null : named(job.model), effort: job.effort === void 0 ? null : named(job.effort), ...used, ...job.first === void 0 ? {} : { first: job.first }, ...job.overridden ? { overridden: true } : {}, ...job.waitedOut ? { waitedOut: true } : {}, ...job.begun === void 0 && modelMismatch(job.model, used.tokens) ? { modelMismatch: true } : {}, ...job.state === void 0 ? {} : { maxGap: Math.max(job.maxGap ?? 0, Math.round(quietOf(job, end) / 6e4)) }, ...reason ? { reason } : {}, ...job.version === void 0 ? {} : { version: job.version }, ...job.roundGate ? { roundGate: job.roundGate } : {} };
  if (job.flow ? stepEnded(job, event, strict, say) : runEnded(job, event, strict, say)) job.outcome = true;
}
const CHECKS_RED = /\b(checks|CI)\b[^.;,:]{0,40}\b(red|fail\w*)\b|\b(red|failing) (checks?|CI)\b/i;
const CONFLICT = /\bmerge conflicts?\b|\bconflicts? with\b/i;
const GONE = "its job folder is gone";
function reasonOf(job, outcome, s) {
  if (outcome === "failed") {
    const text = s?.result?.reason || s?.reason || `ended ${s?.status ?? "failed"} without a pull request`;
    const by = !s?.result ? s?.reason === GONE ? "job folder gone" : "no result" : s.result.rerun ? "rerun" : [s.result.reason, s.reason].some((t) => t && SERVER_ERROR.test(t)) ? "github 5xx" : job.conflict || CONFLICT.test(text) ? "conflict" : CHECKS_RED.test(text) ? "checks red" : "other";
    return { class: by, text: by === "rerun" && !s?.result?.reason ? `asked for a rerun: ${s?.result?.rerun ?? ""}` : text };
  }
  if (outcome === "refused") return { class: "refused", text: s?.reason || "its agent refused the work" };
  if (outcome === "timed out" || outcome === "stalled" || outcome === "capped") return { class: outcome === "capped" ? "cap" : "out of time", text: `stopped after ${limitOf(job)}` };
  if (outcome === "stopped") return { class: "stopped", text: job.cancelled ? "cancelled by cedarloom cancel" : job.moved ? `its head moved to ${job.moved}` : job.stopped ? "stopped by cedarloom stop" : s?.reason || "stopped" };
  return null;
}
function provider(name, ...args) {
  const [file, lead] = registered("session", name);
  try {
    return JSON.parse(exec(file, [...lead, ...args]));
  } catch (e) {
    const out = e.status === 1 ? e.stdout : void 0;
    if (out) return JSON.parse(out);
    throw e;
  }
}
const MIN_ROOM = 30;
function admitted(poll, role) {
  const room = hostRoom(poll, role);
  if (!room.fits) poll.hostWaits.add(room.line);
  return room;
}
function criticalCandidates(usable) {
  if (usable.length < 2) return usable;
  try {
    const runs2 = benchLines(process.env);
    return usable.filter((c, i) => i === 0 || withinMargin(runs2, c, usable[0], MARGIN));
  } catch (e) {
    log(`bench.jsonl not read or judged, critical work keeps the first build candidate alone: ${message(e)}`, "warn");
    return usable.slice(0, 1);
  }
}
const ROUTES_KEPT = 5 * 6e4;
const routesFound = /* @__PURE__ */ new Map();
function keptRoutes(models) {
  const key2 = models.join("\0");
  const kept = routesFound.get(key2);
  if (kept && Date.now() - kept.at < ROUTES_KEPT) return kept.found;
  const found = openRoutes(models);
  routesFound.set(key2, { at: Date.now(), found });
  return found;
}
function withOpen(build, cfg) {
  if (build.grade === void 0 || !cfg.agents.includes("opencode")) return build.candidates;
  const [row2] = rowsOn(cfg.grades, "opencode", build.grade, keptRoutes);
  if (!row2) return build.candidates;
  const after = build.candidates.findIndex((c) => cfg.agents.indexOf(c.agent) > cfg.agents.indexOf("opencode"));
  const at = after < 0 ? build.candidates.length : after;
  return [...build.candidates.slice(0, at), { agent: "opencode", model: row2.model }, ...build.candidates.slice(at)];
}
function hostRoom(poll, role) {
  const { build, risk = role.critical ? "critical" : "elevated", disallowColab = false, claude = false, fix = false, critical = false, retry = false, judge = false, override = false } = role;
  const alone = critical || retry;
  if (poll.machine.incident) return { limit: 0, fits: false, limitedBy: "ceiling", line: "machine incident", candidate: null, room: null, role };
  const { cfg, running } = poll;
  if (poll.redWaits.size && !fix) return { limit: 0, fits: false, limitedBy: "ceiling", line: `the fix of red ${[...poll.redWaits].join(", ")} goes first`, candidate: null, room: null, role };
  const hasRunningColab = poll.jobs.some((j) => j.colabSession && !j.handled && running.has(live(j)));
  const colabPlan = planColabRoutine({
    risk,
    candidates: build.candidates,
    pool: poll.colabPool,
    hasRunningColabJob: hasRunningColab,
    disallowColab: Boolean(disallowColab || claude || fix || critical || retry || judge)
  });
  if (colabPlan.eligible) {
    const host = local(poll, measure(DIR, [], () => hostReadings(accountsMap(cfg.accounts))), []);
    if (!host.fits) return { ...host, room: null, role };
    return { limit: 1, fits: true, limitedBy: null, line: "colab routine candidate eligible", candidate: colabPlan.candidate, colabPlan, room: null, role };
  }
  const hostedCandidates = nonColabCandidates(build.candidates);
  const pool = claude || !judge && !runs("opencode", cfg.workerPermissionMode) ? hostedCandidates : withOpen({ ...build, candidates: hostedCandidates }, cfg);
  const usable = pool.filter((c) => claude ? c.agent === "claude" : judge || runs(c.agent, cfg.workerPermissionMode));
  const candidates = (retry ? usable.slice(0, 1) : critical && !build.byRisk ? criticalCandidates(usable) : usable).filter((c) => !poll.refused.has(c.agent));
  const refused = poll.refused.size ? `, as ${[...poll.refused].map(([agent2, { why }]) => `${agent2} (${why})`).join(", ")} refused a worker (a refused start holds an hour, refused work until the watcher restarts)` : "";
  if (!candidates.length) return { limit: 0, fits: false, limitedBy: "ceiling", line: claude ? `its role names no Claude candidate, and the weekly analysis starts on Claude Code${refused}` : alone && usable[0] ? `${retry ? `a retry starts on ${usable[0].agent} alone, which` : `critical work starts on ${usable[0].agent} or a candidate within the bench margin, and those`} refused a worker (a refused start holds an hour, refused work until the watcher restarts): ${poll.refused.get(usable[0].agent)?.why ?? ""}` : `models.build names no candidate whose agent runs a worker in workerPermissionMode ${cfg.workerPermissionMode}: Codex, Antigravity and OpenCode run in auto and bypassPermissions only${refused}`, candidate: null, room: null, role };
  const fallback = !override && cfg.models.fableFallback && cfg.models.fableFallback !== "wait" && !poll.refused.has(cfg.models.fableFallback.agent) && (claude ? cfg.models.fableFallback.agent === "claude" : judge || runs(cfg.models.fableFallback.agent, cfg.workerPermissionMode)) ? cfg.models.fableFallback : void 0;
  const agentsToMeasure = [.../* @__PURE__ */ new Set([...candidates.map((c) => c.agent), ...fallback ? [fallback.agent] : []])];
  const now = Date.now();
  const read = measure(DIR, agentsToMeasure, () => hostReadings(accountsMap(cfg.accounts)));
  const picks = (agent2) => !judge && !role.leftover && cfg.sandbox === "none" && capabilitiesOf(role.session ?? cfg.session, agent2).account;
  const limits = readJson(LIMITS, {});
  const { usage: usage2, paused, held, settled } = heldBy(read.usage, Object.fromEntries(Object.entries(limits).map(([k, t]) => [k, Date.parse(t)])), now, picks);
  if (settled.length) writeJson(LIMITS, Object.fromEntries(Object.entries(limits).filter(([k]) => !settled.includes(k))));
  const measured = { ...read, usage: usage2 };
  const quiet = (h) => poll.noResult?.get(h)?.until ?? 0;
  let order;
  let skipWhy = "";
  const hasFable = candidates.some((c) => c.agent === "claude" && c.model.toLowerCase() === "fable");
  if (build.byRisk || hasFable || override) {
    const allowed = candidates.filter((c) => quiet(c.agent) <= now);
    const levelsMap = Object.fromEntries(RISKS.map((r) => [r, r === risk ? allowed : nonColabCandidates(cfg.models.levels?.build[r]?.candidates ?? [])]));
    const runningMap = {};
    for (const a of agentsToMeasure) runningMap[a] = runningByAccount(poll, a);
    const picked = pickModel({ risk, levels: levelsMap, usage: measured.usage, lines: cfg.usage.lines, paused, fableFallback: fallback ?? "wait", started: poll.started, runningByAccount: runningMap, now });
    order = picked.ordered.map((o) => o.candidate).filter((c) => quiet(c.agent) <= now);
    skipWhy = picked.skipped.map((s) => s.reason).join(", ");
  } else {
    order = unpaused(routed(candidates, { graded: build.grade !== void 0, critical: alone && candidates[0] === usable[0], usage: measured.usage, started: poll.started, now }), paused, now).filter((c) => quiet(c.agent) <= now);
  }
  if (!order.length) {
    const why = [...new Set(candidates.map((c) => c.agent))].flatMap((h) => (paused[h] ?? 0) > now ? [`${h} at its usage limit until ${new Date(paused[h]).toISOString()}${held[h]?.length ? ` (account ${held[h].join(", ")})` : ""}`] : quiet(h) > now ? [`${h} after ${NO_RESULT_ENDS} workers in a row without a result until ${new Date(quiet(h)).toISOString()}`] : []);
    return { limit: 0, fits: false, limitedBy: "ceiling", line: `${override ? `the model override (${candidates.map(described).join(" or ")}) waits for usage room, with no fallback: ` : ""}no agent starts: ${why.length ? why.join(", ") : skipWhy || "every candidate is at its usage limit"}`, candidate: null, room: null, role };
  }
  const decision = local(poll, measured, order);
  return { ...decision, room: decision.candidate ? roomOf(measured.usage, decision.candidate) : null, role, usage: measured.usage };
}
function local(poll, measured, order) {
  const { cfg, running } = poll;
  const config = typeof cfg.maxWorkers === "number" && measured.config ? { ...measured.config, maxWorkers: cfg.maxWorkers } : measured.config;
  const held = /* @__PURE__ */ new Map();
  for (const j of poll.jobs) if (!j.handled && !j.limited && j.agent && running.has(live(j))) held.set(live(j), j.agent);
  const byAgent = {};
  for (const h of held.values()) byAgent[h] = (byAgent[h] ?? 0) + 1;
  const jobs = poll.jobs.filter((j) => !j.handled && !j.limited).map((j) => j.job);
  return capacity({ folder: DIR, working: running.size, byAgent, lines: cfg.usage.lines, diskFloor: DISK_FLOOR, candidates: order, jobs }, { ...measured, config });
}
function colabServer(pool, model) {
  let status = {};
  try {
    status = JSON.parse(exec(process.execPath, [COLAB_SERVER, "status"]));
  } catch (e) {
    return { ok: false, reason: `colab model server status not read: ${message(e)}` };
  }
  if (status.up && status.model === model) {
    pool.starting = null;
    return { ok: true, session: COLAB_SESSION, reused: true };
  }
  if (pool.starting && alive(pool.starting)) return { ok: "wait", reason: "the Colab model server is starting" };
  const log2 = join(colabFolder(process.env), "up.log");
  if (pool.starting) {
    pool.starting = null;
    let last = "";
    try {
      last = readFileSync(log2, "utf8").trim().split("\n").at(-1) ?? "";
    } catch {
    }
    return { ok: false, reason: `the Colab model server did not start: ${escaped(last) || "see its log"}` };
  }
  mkdirSync(colabFolder(process.env), { recursive: true, mode: 448 });
  const out = openSync(log2, "w", 384);
  const child = spawn(process.execPath, [COLAB_SERVER, "up", "--model", model], { env: watcherEnv(), detached: true, stdio: ["ignore", out, out], windowsHide: true });
  closeSync(out);
  child.unref();
  const started = child.pid ? startTime(child.pid) : null;
  if (!child.pid || !started) return { ok: false, reason: "the Colab model server start did not run" };
  pool.starting = { pid: child.pid, started };
  writeFileSync(join(colabFolder(process.env), "up.json"), JSON.stringify(pool.starting), { mode: 384 });
  return { ok: "wait", reason: "the Colab model server is starting" };
}
function resolveRoomBeforeStart(poll, room, role) {
  if (!("colabPlan" in room) || !room.colabPlan) return room;
  if (role.risk !== "routine" || role.disallowColab) {
    return admitted(poll, { ...role, disallowColab: true });
  }
  const provisioned = provisionColabRoutine({ plan: room.colabPlan, pool: poll.colabPool, ensureSession: (model) => colabServer(poll.colabPool, model) });
  if (provisioned.ok === "wait") {
    poll.colabPool.waiting += 1;
    return { fits: false, line: `waits: ${provisioned.reason}`, candidate: null, role };
  }
  if (provisioned.ok) {
    return { fits: true, line: "colab model server ready", candidate: provisioned.candidate, colabSession: provisioned.session, role };
  }
  log(`colab: model server unavailable, falling back to the next routine model: ${provisioned.reason}`, "warn");
  return admitted(poll, { ...role, disallowColab: true });
}
const capabilities = /* @__PURE__ */ new Map();
function capabilitiesOf(name, agent2) {
  const k = `${name}\0${agent2}`;
  const cached = capabilities.get(k);
  if (cached) return cached;
  try {
    const caps = parseCapabilities(provider(name, "capabilities", "--agent", agent2));
    capabilities.set(k, caps);
    return caps;
  } catch (e) {
    throw new Error(`session provider ${escaped(name)} did not answer capabilities for ${agent2}: ${message(e)}`);
  }
}
const workerArgs = (candidate, mode, caps) => ["--agent", candidate.agent, ...caps.permissionMode ? ["--permission-mode", mode] : [], "--model", candidate.model, ...candidate.effort === void 0 ? [] : ["--effort", candidate.effort]];
function pluginArgs(caps) {
  if (!caps.plugins) return [];
  const dirs = approvedAgentPlugins();
  return dirs.length ? ["--plugins", JSON.stringify(dirs)] : [];
}
const sandboxOf = (provider2, sandbox) => sandboxArgs(provider2, sandbox)[1] ?? "none";
const sandboxArgs = (provider2, sandbox) => {
  if (provider2 === "plain") return ["--sandbox", sandbox];
  if (sandbox === "none") return [];
  const why = sandboxSessionWhy(sandbox, provider2);
  if (why) throw new Error(`sandbox ${why}, and this job runs on ${escaped(provider2)}`);
  return ["--sandbox", sandbox];
};
function runningByAccount(poll, agent2) {
  const held = /* @__PURE__ */ new Map();
  for (const j of poll.jobs) if (!j.handled && !j.limited && j.agent && poll.running.has(live(j))) held.set(live(j), j);
  const counts = {};
  for (const j of held.values()) if (j.agent === agent2 && j.account) counts[j.account] = (counts[j.account] ?? 0) + 1;
  return counts;
}
function pickedAccountOf(poll, candidate, usage2, caps) {
  if (!caps.account || poll.cfg.sandbox !== "none" || usage2?.state !== "on") return null;
  const reading = usage2.agents.find((h) => h.agent === candidate.agent);
  return pickAccount(candidate.agent, reading, accountsMap(poll.cfg.accounts), {
    model: candidate.model,
    lines: poll.cfg.usage.lines[candidate.agent],
    now: Date.now(),
    running: runningByAccount(poll, candidate.agent)
  });
}
const accountArgs = (picked) => picked && !picked.active ? ["--account", picked.id] : [];
const continuesCapped = (branch, capped, merge) => capped.flow ? `## Continued step

You continue step \`${capped.flow.step}\` in the worktree of its earlier worker, which stopped to ask the owner a question: the question and the owner's answer are the newest entries of the Thread above. Keep that worker's work in the worktree and finish the step.` : `## ${capped.waitedOut ? "Set-aside" : "Capped"} run

You do not run at \`origin/${branch}\`: you continue in the worktree of the earlier run on this pull request, which the watcher ${capped.waitedOut ? "set aside past its wait limit" : "stopped at its usage cap"}. It holds that run's commits not yet pushed and its uncommitted edits, and may be behind \`origin/${branch}\`, which the watcher fetched. Keep that work: finish and commit it, merge \`origin/${branch}\` in when it moved (never rebase), and go on with the steps above. ${merge ? `The watcher merged nothing into this worktree, so it need not be mid-merge as the Merge conflict step says, and that step's "merge nothing more" does not hold for this one merge: once that run's work is committed, merge ${merge.commit} (\`origin/${merge.base}\`) in when \`git merge-base --is-ancestor ${merge.commit} HEAD\` fails, resolve its conflicts and commit the merge as that step says. The files under Merge conflicts come from \`origin/${branch}\`, not this worktree: take this merge's conflicts from \`git status\`. ` : ""}${capped.head ? `Your start head is ${capped.head}, the earlier run's.` : "Your start head stays the one the steps name."}`;
const experimentalSandboxLogged = /* @__PURE__ */ new Set();
function startWorker(clone, text, job, base, { candidate, role, usage: usage2, colabSession, reads = [] }, poll, capped = null, merge) {
  if (!candidate) throw new Error("no build candidate has room");
  mkdirSync(join(DIR, "briefs"), { recursive: true, mode: 448 });
  const file = join(DIR, "briefs", `${job.repo.replace("/", "-")}-${job.branch.replaceAll("/", "-")}.md`);
  const on = onOf(poll.cfg.caps);
  let caps = {};
  let events = [];
  try {
    events = readTasks(TASKS);
    caps = capsOf(events, kindOf(job), on);
  } catch (e) {
    log(`${job.repo}: tasks.jsonl not read, ${job.branch} starts without a usage cap: ${message(e)}`, "warn");
  }
  const stall = poll.cfg.caps.progress && job.schedule === void 0 ? stallOf(events, kindOf(job)) : void 0;
  const owner = capOf(readCaps(), job, poll.jobs);
  const limits = limitsBlock({ ...job, ...stall === void 0 ? {} : { stall } }, Date.now(), poll.cfg.scheduleHours, applied(owner, caps, on), owner);
  const write = (into) => writeFileSync(file, `${text.trimEnd()}

${into ? `${continuesCapped(job.branch, into, merge)}

` : ""}${limits}`);
  write(capped);
  try {
    const { terminalCommand, worktreesBesideClone } = poll.cfg;
    let sessionProvider = sessionOf(poll.cfg.watch, job.repo, poll.cfg.session);
    const begun = Date.now();
    let started = null;
    let picked = null;
    const fence = () => {
      if (takeMoved(poll.takes, keysOf(job, poll.jobs))) throw new Error("skip: taken");
    };
    if (capped && !colabSession) {
      const at = `${job.repo}${job.pr === void 0 ? ` ${job.branch}` : `#${job.pr}`}`, was = capped.waitedOut ? "set-aside" : capped.flow ? "asked" : "capped";
      let cappedCaps = null;
      try {
        cappedCaps = capabilitiesOf(capped.sessionProvider, candidate.agent);
      } catch (e) {
        if (e.status === 3 || capped.flow) throw e;
        log(`${at}: ${was} worker ${capped.job} not continued, the next worker starts from origin: ${message(e)}`, "warn");
        write(null);
      }
      if (cappedCaps) {
        const cappedPlugins = pluginArgs(cappedCaps);
        fence();
        try {
          const cappedPicked = pickedAccountOf(poll, candidate, usage2, cappedCaps);
          const out = provider(capped.sessionProvider, "continue", capped.job, "--brief-file", file, ...workerArgs(candidate, poll.cfg.workerPermissionMode, cappedCaps), ...cappedPlugins, ...accountArgs(cappedPicked), ...sandboxArgs(capped.sessionProvider, poll.cfg.sandbox));
          started = { ...out, ...capped.head === void 0 ? {} : { head: capped.head } };
          sessionProvider = capped.sessionProvider;
          picked = cappedPicked;
          capped.continued = true;
          log(`${at}: worker ${out.job} continues in the worktree of ${was} worker ${capped.job}${leftOf(out)}`);
        } catch (e) {
          if (e.status === 3 || capped.flow) throw e;
          log(`${at}: ${was} worker ${capped.job} not continued, the next worker starts from origin: ${message(e)}`, "warn");
          write(null);
        }
      }
    }
    if (!started) {
      const caps2 = capabilitiesOf(sessionProvider, candidate.agent);
      const handOff = job.flow?.handOff;
      const given = job.flow && !handOff ? job.worktree : void 0;
      if (job.flow && !handOff && (given === void 0 || !caps2.worktree)) throw new Error(`session provider ${escaped(sessionProvider)} cannot start a worker in the worktree its caller made (no worktree capability)`);
      if (reads.length && !caps2.read) throw new Error(`session provider ${escaped(sessionProvider)} cannot give a worker an earlier step's output to read (no read capability)`);
      fence();
      picked = pickedAccountOf(poll, candidate, usage2, caps2);
      started = provider(
        sessionProvider,
        "start",
        "--repo",
        clone,
        "--branch",
        handOff?.branch ?? job.branch,
        ...base === void 0 ? [] : ["--base", base],
        ...merge === void 0 ? [] : ["--merge", merge.commit],
        ...given === void 0 ? [] : ["--worktree", given],
        "--brief-file",
        file,
        ...workerArgs(candidate, poll.cfg.workerPermissionMode, caps2),
        ...caps2.terminalCommand && terminalCommand ? ["--terminal-command", JSON.stringify(terminalCommand)] : [],
        ...caps2.worktreesBesideClone && worktreesBesideClone && given === void 0 ? ["--worktrees-beside-clone"] : [],
        ...reads.flatMap((folder) => ["--read", folder]),
        ...pluginArgs(caps2),
        ...accountArgs(picked),
        ...sandboxArgs(sessionProvider, poll.cfg.sandbox)
      );
    }
    if (sessionProvider === "plain" && CONTAINER_SANDBOXES.includes(poll.cfg.sandbox) && agent(candidate.agent).token?.experimental) {
      const marked = `${poll.cfg.sandbox}: ${candidate.agent} workers in a container sandbox are experimental, untested live to a commit`;
      if (!experimentalSandboxLogged.has(marked)) {
        log(marked, "warn");
        experimentalSandboxLogged.add(marked);
      }
    }
    const record2 = { ...job, job: started.job, sessionProvider, sandbox: sandboxOf(sessionProvider, poll.cfg.sandbox), ...colabSession ? { colabSession } : {}, agent: candidate.agent, model: candidate.model, ...candidate.effort === void 0 ? {} : { effort: candidate.effort }, ...picked ? { account: picked.id } : {}, role, started: (/* @__PURE__ */ new Date()).toISOString(), version: VERSION, ...Object.keys(caps).length ? { caps } : {}, ...stall === void 0 ? {} : { stall }, ...overrides(owner, on) ? { overridden: true } : {}, ...typeof started.worktree === "string" && started.worktree ? { worktree: started.worktree } : {}, ...started.head === void 0 ? {} : { head: started.head } };
    if (capped?.waitedOut) {
      if (!commitWaitedOutContinuation(poll.jobs, capped, record2, () => {
        capped.handled = true;
        endWaits(capped, Date.now());
      })) {
        delete capped.continued;
        try {
          provider(sessionProvider, "stop", started.job);
        } catch (e) {
          log(`${job.repo}#${job.pr}: cancelled set-aside continuation ${started.job} not stopped, kept for retry: ${message(e)}`, "warn");
          poll.jobs.push({ ...record2, stopped: true, cancelled: true, outcome: true });
          writeJobs(poll.jobs);
        }
        throw new Error(`set-aside worker ${capped.job} was cancelled before continuation committed`);
      }
    } else {
      poll.jobs.push(record2);
      writeJobs(poll.jobs);
    }
    if (colabSession) poll.colabPool.activeJob = record2.job;
    poll.started[candidate.agent] = (poll.started[candidate.agent] ?? 0) + 1;
    const bucket = bucketKeyOf(usage2 ?? { state: "off", why: "" }, candidate);
    if (bucket !== candidate.agent) poll.started[bucket] = (poll.started[bucket] ?? 0) + 1;
    reserved(DIR, begun, record2.job);
    runStarted(record2, kindOf(record2), poll.jobs, poll.takes);
    return record2;
  } catch (e) {
    if (e.status === 3 && !colabSession) poll.refused.set(candidate.agent, { why: message(e), at: Date.now() });
    throw e;
  } finally {
    rmSync(file, { force: true });
  }
}
const queue = (poll, s, run) => {
  const open = poll.unguarded.get(s.repo.toLowerCase()) ?? null;
  poll.starts.push({ tier: 0, age: "", ...s, priority: priorityOf(poll.cfg.watch, s.repo, poll.committed.get(s.repo.toLowerCase())), run: open === null ? run : (hold) => hold(open) });
};
const row = ({ start: s, held }) => ({ class: s.work, source: s.work !== "ready" ? s.work : sourceOf(s), repo: s.repo, number: s.number ?? null, issue: s.work === "ready" ? s.at : null, title: s.title, priority: s.priority, held });
function startAll(poll) {
  let before;
  const idle = /* @__PURE__ */ new Set();
  const ran = startInOrder(poll.starts, (s) => {
    let held = null, failed = null;
    let kind = s.work === "red" ? "merges" : "start";
    if (budget.paused()) {
      if (s.work === "ready") poll.issuesRead.delete(s.queued === void 0 ? s.repo.toLowerCase() : QUEUE_READ);
      held = `held: GitHub calls paused ${budget.why()}, it waits for the next poll`;
    } else try {
      s.run((why, notHeld) => {
        held = why;
        if (notHeld === null) kind = null;
      }, () => idle.add(s));
    } catch (e) {
      failed = message(e);
      note(poll, s.at, failed, "error");
    }
    if (idle.has(s) && !held && !failed) return null;
    if (held && poll.seen.get(s.at) !== held) log(`${s.at}: ${held}${before ? `, behind ${before}` : ""}`, "info", kind);
    if (held && s.work === "ready" && s.number !== void 0 && s.at === `${s.repo}#${s.number}` && !poll.seen.has(s.at)) record({ event: "queued", at: (/* @__PURE__ */ new Date()).toISOString(), repo: s.repo, issue: s.number, pr: null }, s.at);
    if (held) poll.seen.set(s.at, held);
    else if (!failed && s.work === "ready") poll.lastReady = sourceOf(s);
    before = s.at;
    return held ?? failed;
  }, poll.lastReady === "queue" ? "label" : "queue");
  try {
    writeJson(ORDER, ran.filter((r) => !idle.has(r.start)).map(row));
  } catch (e) {
    note(poll, "order", `not written: ${message(e)}`, "error");
  }
}
function usage(poll, only = () => true) {
  const runs2 = new Set(poll.jobs.filter((j) => j.schedule !== void 0).map(live));
  const use = /* @__PURE__ */ new Map();
  const add = (repo, starting) => {
    const u = use.get(repo) ?? { workers: 0, starting: 0 };
    u.workers += 1;
    if (starting) u.starting += 1;
    use.set(repo, u);
  };
  for (const k of poll.running) {
    if (!only(k)) continue;
    const [, repo = "", by, rest = ""] = /^([^#@]*)([#@])(.*)$/.exec(k) ?? [];
    add(repo, by === "@" ? !runs2.has(k) && !poll.scoped.get(repo)?.heads.includes(rest) : !poll.scoped.has(repo));
  }
  return use;
}
function areaScopes(poll, repo, named2) {
  const own = poll.scoped.get(repo.toLowerCase())?.limits ?? limitsOf(poll.cfg.watch, repo, poll.committed.get(repo.toLowerCase())).repo;
  const areas = areasOf(poll.cfg.watch, repo);
  const mine = named2 && inAreas(named2, areas);
  const changed = (k) => poll.prFiles.get(k)?.files ?? poll.jobs.find((j) => live(j) === k)?.files ?? poll.runFiles.get(k) ?? [];
  return areas.filter((a) => Object.keys(a.limits).length && (!mine || mine.includes(a.name))).map((a) => {
    const holds = (k) => inAreas(changed(k), areas).includes(a.name);
    const u = usage(poll, holds).get(repo.toLowerCase()) ?? { workers: 0, starting: 0 };
    const open = (poll.scoped.get(repo.toLowerCase())?.mine ?? []).filter((pr) => !hasLabel(pr, labelsOf(repo).needsHuman) && holds(key(repo, pr.number))).length;
    return { area: a.name, name: `area ${a.name}`, ...a.limits.maxWorkers === void 0 ? {} : { maxWorkers: a.limits.maxWorkers }, maxOpenPullRequests: a.limits.maxOpenPullRequests ?? own.maxOpenPullRequests, ...u, open };
  });
}
function scopesOf(poll, repo, use = usage(poll), named2) {
  const owner = repo.split("/")[0] ?? "";
  const of = (match) => {
    const u = { workers: 0, starting: 0, open: 0 };
    for (const [k, n] of use) if (match(k)) {
      u.workers += n.workers;
      u.starting += n.starting;
    }
    for (const [k, s] of poll.scoped) if (match(k)) u.open += s.mine.filter((pr) => !hasLabel(pr, labelsOf(k).needsHuman)).length;
    return u;
  };
  const limits = limitsOf(poll.cfg.watch, repo, poll.committed.get(repo.toLowerCase()));
  return [
    { name: "host", maxOpenPullRequests: poll.cfg.maxOpenPullRequests, ...of(() => true) },
    { name: `owner ${owner}`, ...limits.owner, ...of((k) => k.startsWith(`${owner.toLowerCase()}/`)) },
    { name: `repo ${repo}`, ...poll.scoped.get(repo.toLowerCase())?.limits ?? limits.repo, ...of((k) => k === repo.toLowerCase()) },
    ...named2 ? areaScopes(poll, repo, named2) : []
  ];
}
const scopeHeld = (poll, repo, open, named2) => {
  const owned = open ? [...poll.scoped.values()].reduce((n, s) => n + s.mine.filter((pr) => hasLabel(pr, labelsOf(s.repo).needsHuman)).length, 0) : 0;
  if (open && owned >= poll.cfg.maxNeedsOwner) return `maxNeedsOwner ${poll.cfg.maxNeedsOwner} (${owned} wait for the owner)`;
  const r = scopeRoom(scopesOf(poll, repo, usage(poll), named2), open);
  return r.room < 1 ? r.by : null;
};
function scopesNow(poll) {
  const use = usage(poll);
  const names = new Map([...poll.scoped].map(([k, s]) => [k, s.repo]));
  for (const k of use.keys()) if (!names.has(k)) names.set(k, k);
  const all = /* @__PURE__ */ new Map();
  for (const repo of names.values()) for (const s of scopesOf(poll, repo, use)) if (!all.has(s.name.toLowerCase())) all.set(s.name.toLowerCase(), s);
  return [...all.values()].filter((s) => s.name === "host" || s.workers || s.open);
}
const SERVER_ERROR = /\bHTTP(?:\/[\d.]+)? 5\d\d\b/;
const workerFailure = (job, s) => s.status === "failed" && s.result === null && !job.outOfTime ? "ended without a result file" : job.outOfTime && job.stalled && job.capped === void 0 ? "stalled" : [s.result?.reason, s.reason].some((t) => t && SERVER_ERROR.test(t)) ? "met a GitHub 5xx" : null;
const hoursOf = (job, scheduleHours) => job.schedule !== void 0 ? scheduleHours : null;
const CAUSES = ["owner", "limit", "unwatched", "ci"];
const runStart = (job) => Date.parse(job.begun ?? job.started);
const activeOf = (job, end) => Math.max(0, end - runStart(job) - within(job.waited ?? [], runStart(job), end));
function timesOf(job, end) {
  const minutes = (ms) => Math.round(ms / 6e4);
  const of = (c) => (job.waited ?? []).filter((w) => w.cause === c && (c !== "limit" || w.to === void 0 || Date.parse(w.to) >= runStart(job)));
  const limits = of("limit");
  const limit = within(limits, 0, Math.max(end, ...limits.flatMap((w) => w.to === void 0 ? [] : [Date.parse(w.to)])));
  return { active: minutes(activeOf(job, end)), waits: Object.fromEntries(CAUSES.map((c) => [c, minutes(c === "limit" ? limit : within(of(c), runStart(job), end))])) };
}
const ownerWaits = (job, end) => (job.waited ?? []).flatMap((w) => {
  const from = Math.max(Date.parse(w.from), runStart(job));
  const to = Math.min(w.to === void 0 ? end : Date.parse(w.to), end);
  return w.cause === "owner" && to > from ? [{ from: new Date(from).toISOString(), to: new Date(to).toISOString() }] : [];
});
const REFUSAL_MS = 60 * 6e4;
function expireRefusals(refused, now) {
  const gone = [...refused].filter(([, { at }]) => at !== null && now - at >= REFUSAL_MS).map(([agent2]) => agent2);
  for (const agent2 of gone) refused.delete(agent2);
  return gone;
}
function endWaits(job, at, cause) {
  for (const w of job.waited ?? []) if (w.to === void 0 && (cause === void 0 || w.cause === cause)) w.to = new Date(at).toISOString();
}
function markStopped(job, out) {
  if (!out.stopped && !job.limited && !job.waitedOut) return false;
  job.stopped = true;
  endWaits(job, Date.now());
  delete job.ended;
  delete job.paused;
  if (job.limited || job.waitedOut) delete job.outcome;
  delete job.waitedOut;
  return true;
}
function ciWaited(job, watches) {
  job.waited = [...(job.waited ?? []).filter((w) => w.cause !== "ci" || Date.parse(w.from) < runStart(job)), ...watches.map((w) => ({ cause: "ci", ...w }))];
}
const USES = { tokens: "tokens weighed by their price (input 1, cache writes 1.25, output 5, cache reads 0.025 to 0.1 by model)", outputTokens: "output tokens" };
function limitsBlock(job, start, scheduleHours, caps, owner = null) {
  const hours = hoursOf(job, scheduleHours);
  const minutes = hours === null ? caps.minutes : hours * 60;
  const span = hours === null ? `${minutes} minutes` : `${hours} hour${hours === 1 ? "" : "s"}`;
  const source = hours !== null ? "" : owner?.minutes !== void 0 ? ", the cap the owner set for this task" : `, from the active time of up to the last 50 ended ${kindOf(job)} runs`;
  return [
    "## Limits",
    "",
    minutes === void 0 ? "- Time: no time limit." : `- Time: the watcher stops you${hours === null ? " as capped" : ""} after ${span} of active time${source}, at ${new Date(start + minutes * 6e4).toISOString().slice(0, 16)}Z at the earliest. Time you wait for an answer, for CI checks in a foreground call on Claude Code, and time no watcher runs do not count; any other wait inside your session does. A run that continues after a usage limit gets ${span} from its own start.`,
    ...Object.entries(caps).flatMap(([m, n]) => m === "minutes" ? [] : [`- Usage cap, ${NAMES[m]}: the watcher stops you as capped once your ${USES[m]} pass ${n}, ${owner?.[m] !== void 0 ? "the cap the owner set for this task" : `1.5 times the 99th percentile of up to the last 50 ended ${kindOf(job)} runs, at least 4 times their median, rounded up`}.`]),
    ...job.stall === void 0 ? [] : [`- Stall: the watcher stops you after ${job.stall} active minutes without progress: no new commit and no change in what \`git status\` lists or in the files it lists, as during one long command or wait.`],
    "- A problem you cannot solve: put why in `reason` in `.cedarloom/result.json`, then end.",
    ""
  ].join("\n");
}
const quietOf = (job, end) => activeOf(job, end) - activeOf(job, Date.parse(job.lastProgress ?? job.started));
function lastWrite(worktree, dirs) {
  let newest = null;
  for (const dir of dirs) {
    const folder = join(dir, worktree.replace(/[^a-zA-Z0-9]/g, "-"));
    let names;
    try {
      names = readdirSync(folder, { encoding: "utf8", recursive: true });
    } catch (e) {
      if (e.code === "ENOENT") continue;
      throw e;
    }
    for (const name of names) {
      if (!name.endsWith(".jsonl")) continue;
      try {
        newest = Math.max(newest ?? 0, statSync(join(folder, name)).mtimeMs);
      } catch (e) {
        if (e.code !== "ENOENT") throw e;
      }
    }
  }
  return newest;
}
const configDirs = () => {
  const set = process.env["CLAUDE_CONFIG_DIR"];
  const dirs = readdirSync(homedir()).filter((name) => name.startsWith(".claude")).map((name) => join(homedir(), name)).filter((dir) => {
    try {
      return statSync(dir).isDirectory();
    } catch {
      return false;
    }
  });
  return set && isAbsolute(set) ? [...dirs, set] : dirs;
};
export {
  DISK_FLOOR,
  GONE,
  MIN_ROOM,
  NO_RESULT_ENDS,
  QUEUE_READ,
  SERVER_ERROR,
  accountArgs,
  activeOf,
  admitted,
  areaScopes,
  capabilitiesOf,
  ciWaited,
  collectEnded,
  configDirs,
  endWaits,
  ended,
  expireRefusals,
  hostRoom,
  hoursOf,
  kindOf,
  leftOf,
  limitOf,
  limitsBlock,
  markStopped,
  pickedAccountOf,
  pluginArgs,
  provider,
  queue,
  quietOf,
  readCaps,
  reasonOf,
  resolveRoomBeforeStart,
  runStart,
  sandboxArgs,
  sandboxOf,
  scopeHeld,
  scopesNow,
  spent,
  startAll,
  startWorker,
  timesOf,
  workerArgs,
  workerFailure
};
