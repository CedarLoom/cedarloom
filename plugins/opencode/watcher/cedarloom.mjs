import { execFile, execFileSync, spawn } from "node:child_process";
import { appendFileSync, chmodSync, closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, statfsSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { levelAt } from "../core/config.mjs";
import { workerHost, workerTools } from "../providers/session/registry.mjs";
import { imageRepository } from "../providers/sandbox/registry.mjs";
import { PROVIDERS } from "../providers/session/contract.mjs";
import { hookFreeGit } from "../core/git.mjs";
import { parseQuestion, QUESTION } from "../core/question.mjs";
import { budget, calls, onRateLimit } from "../core/registry.mjs";
import { DEFAULTS as HOST_DEFAULTS, endContainers, followUpThrottle, idleJobs, measureMachine, readMachine } from "./capacity.mjs";
import { keepPoll, pastReadings, readResources } from "./resources.mjs";
import { BRANCH, escaped, watcherEnv } from "../core/policy.mjs";
import { guardProblem } from "../hooks/guard/probe.mjs";
import { LEVELS, logLines, readLog, rotate, stamp } from "../shared/log.mjs";
import { notify } from "../providers/notify/contract.mjs";
import { extensionNotify } from "../extensions/notify.mjs";
import { notifyUrl, send } from "../providers/notify/registry.mjs";
import { cleanAgentWorktrees, cleanBranches, cleanUnlisted, expiredRuns, finished, heldPaths, jobsAt, nextCleanup, pruneDependencies, retain, retire, salvageDue, staleContainers, sweepRuns, sweepSessions, unlisted, unlistedKept, walk } from "./cleanup.mjs";
import { actionCounts, actionNotices } from "../hooks/guard/action-log.mjs";
import { prober, waker } from "./events.mjs";
import { ANSWERS, dockerReadings, readings, step } from "./machine.mjs";
import { ENTRY_ID, isMarks, marked } from "./attention-marks.mjs";
import { ENTRY, entryOf, queued, refOf, resolve } from "./queue.mjs";
import { PLANNED_REASONS, runsOf, supervise, took } from "./supervisor.mjs";
import { load, manager, unload } from "./service.mjs";
import { applied, capOf, keysOf, next as nextCap, overrides, parse as parseCaps, VALUE } from "./caps.mjs";
import { CAPS as DEFAULT_CAPS, measure as usageOf, NAMES, onOf } from "../shared/metrics.mjs";
import { since as sinceOf, within } from "./tasks.mjs";
import { TOOK, capDefault, withoutBots, defaultComment, capStopped, labelComment, NO_TRY, OUT_OF_TIME, POLL, questionComment, QUICK_MINUTES, heldFiles, pace, workerEnd } from "./watch.mjs";
import { acquireClaim, activeClaims, appendEvent, checkSummary, effectiveClaimKeys, isStage, listRuns, readJournal, reduceRun, releaseClaim, runsRoot } from "../core/journal.mjs";
import { requireProgram, withLock } from "../core/lock.mjs";
import { signalGroup } from "../core/process-group.mjs";
import { OWNER_KIND_NAMES } from "../core/owner-paths.mjs";
import { NEEDS_HUMAN } from "../shared/order.mjs";
import { claimRun, isTakeRun, takeMoved, unsandboxed } from "./run-journal.mjs";
import { askOf, ATTENTION, CAPS, CLEAN_NOW, noTried, cleaned, cloneDir, cloneOf, CLONES, isClone, rememberAll, comment, COMMIT, cwds, DIR, dropLabel, edited, exec, HEARTBEAT, homeOf, POLL_STATE, HOUR, isUp, JOBS, labelsOf, lead, live, loader, log, logAt, message, MISHAP, missingJob, mappedOf, namesOf, note, noteHeld, notes, NOTES, ownerLabel, ownerLift, ownRepository, ownState, pending, PULLS, QUEUE, readJobs, readJson, removals, repoConfig, repositoryOf, RESOURCES, SALVAGE, setUserConfig, STOP_REASON, syncCancelled, trackerOf, unlabel, watched, watchEntries, WATCHER, writeJobs, writeJson, configFileOf } from "./common.mjs";
import { capabilitiesOf, ciWaited, collectEnded, configDirs, DISK_FLOOR, ended, endWaits, expireRefusals, GONE, limitOf, markStopped, NO_RESULT_ENDS, provider, QUEUE_READ, readCaps, runStart, scopesNow, spent, startAll, timesOf } from "./starts.mjs";
import { agentPost } from "../core/thread.mjs";
import { closeDone, continueLimited, defaulted, isTaken, labelTimes, late, limitEnd, setAside, stalled, texts, uncapped, wait, waitsOn } from "./ends.mjs";
import { markRed } from "./red.mjs";
import { noPools, reapIdle, serverIdOf, serversUp, stopServer, syncPools } from "./model-servers.mjs";
import { colabFolder } from "../providers/model/registry.mjs";
import { flowHooks, holdRunSlots, openBlockers, resolveClass, settleFlowRuns, taskRisk } from "./issues.mjs";
import { gradeModels, storedSources } from "../core/model-override.mjs";
import { expired, OVERRIDES, readOverrides, storedOf } from "./overrides.mjs";
import { noteOwnerSettings } from "./owner-settings.mjs";
import { advanceFlowRuns, endFlowRun, flowOverrideSteps, flowStepEnded, mayEndDone, openFlowRuns, pickAt, queueFlowSteps, stepRuns, stopFlowRun } from "./flow-runner.mjs";
import { endAnalysis, fileHealthIssues, pollLeftover, stopLeftover } from "./runs.mjs";
import { ALERT_POLL, counted, countJob, pollRepo, retireClosed } from "./poll.mjs";
import { batchCommand, BATCH_USAGE } from "./batch-command.mjs";
import { refreshViews } from "../extensions/views.mjs";
import { startTime } from "../core/lock.mjs";
import { sameRepo } from "../shared/repository.mjs";
const { result: RESULT, jobContainers, removeContainers } = workerTools;
const HINT_GAP = 6e4;
const UNLISTED_PROVIDERS = ["plain", "terminal"];
const STOP_WAIT = 10 * 6e4;
const UNREAD_POLLS = 3;
const PAUSE_LIMIT = 30 * 6e4;
const START_WAIT = 3e4;
const CAP_USAGE = "cap <owner/repo#n|KEY-n> <tokens|x2|unlimited>";
const MODEL_USAGE = "model list | model choices <owner/repo#n|KEY-n> | model set <owner/repo#n|KEY-n> <cli|app> <model:<value>|effort:<value>|vendor:<value>>... [--expect <iso time|none>] [--until <iso time>] | model clear <owner/repo#n|KEY-n> [--expect <iso time|none>]";
const QUEUE_USAGE = "queue add|move|remove <owner/repo#n | KEY-n> [<position>]";
const ATTENTION_USAGE = "attention list | attention seen|resolve|restore <id>...";
const TAKE_USAGE = "take <owner/repo#n>";
const HANDBACK_USAGE = "handback <owner/repo#n> [--push | --discard] [--stage build|review|merge] [--summary <text>]";
const GATE_USAGE = "gate approve|reject <owner/repo#n> [--head <sha>] [--reason <text>]";
const CANCEL_USAGE = "cancel <owner/repo#n>";
const SELF = fileURLToPath(import.meta.url);
onRateLimit((line) => log(line, "warn"));
function pruneCaps(jobs) {
  const live2 = new Set(jobs.filter((j) => !j.closed).flatMap((j) => keysOf(j, jobs)));
  const pruned = () => {
    let caps;
    try {
      caps = parseCaps(readFileSync(CAPS, "utf8"));
    } catch {
      return null;
    }
    const kept = Object.fromEntries(Object.entries(caps).filter(([k]) => live2.has(k)));
    return Object.keys(kept).length < Object.keys(caps).length ? kept : null;
  };
  if (pruned()) edited(CAPS, () => {
    const kept = pruned();
    if (kept) writeJson(CAPS, kept);
  });
}
function pruneClosedClaims(jobs) {
  const liveKeys = new Set(jobs.filter((j) => !j.closed).flatMap((j) => keysOf(j, jobs)));
  const { runs } = listRuns({ only: isTakeRun });
  for (const run2 of runs) {
    if (run2.status !== "open" || !run2.claim.active) continue;
    const keys = effectiveClaimKeys(run2);
    if (keys.length === 0) continue;
    if (keys.some((k) => liveKeys.has(k))) continue;
    releaseClaim(run2.runId, { holder: "watcher", generation: run2.claim.generation, reason: "closed" });
  }
}
const takeClaims = () => activeClaims({ only: isTakeRun });
function readActiveTakes(say = log) {
  try {
    const { claims, all: runs, unreadable } = takeClaims();
    if (unreadable.length > 0) {
      const names = unreadable.map((u) => `${u.runId} (${u.error})`).join("; ");
      say(`runs: unreadable run journal(s), the jobs taken at the last poll stay taken: ${names}`, "warn");
      return { claims, runs, partial: true, unreadable: unreadable.map((u) => u.runId), allUnreadable: false };
    }
    return { claims, runs, partial: false, unreadable: [], allUnreadable: false };
  } catch (e) {
    say(`runs: not read, the jobs taken at the last poll stay taken: ${message(e)}`, "warn");
    return { claims: {}, runs: [], partial: true, unreadable: [], allUnreadable: true };
  }
}
const takenOf = (takes, job, jobs) => {
  const matched = keysOf(job, jobs).flatMap((k) => Object.hasOwn(takes.claims, k) ? [takes.claims[k].at] : []).sort((a, b) => Date.parse(a) - Date.parse(b)).at(-1);
  if (matched !== void 0) return matched;
  if (takes.partial) {
    if (job.takenAt !== void 0 && job.released === void 0) return job.takenAt;
    if (takes.allUnreadable || takes.unreadable.includes(claimRun(job.job))) return job.started;
  }
  return null;
};
const linkOf = (session) => {
  const l = session;
  return l && typeof l === "object" && typeof l.id === "string" && l.id && typeof l.open === "string" && l.open ? { id: l.id, open: l.open } : null;
};
const jobAt = (job) => `${job.repo}${job.pr === void 0 ? ` ${job.branch}` : `#${job.pr}`}`;
const takenStopped = (takes, job, jobs) => keysOf(job, jobs).some((k) => Object.hasOwn(takes.claims, k) && takes.runs.some((r) => r.runId === takes.claims[k].runId && r.claim.state === "taken"));
const TAKE_STOP_WAIT = 6e4;
function stopForTake(job, generation, wait2 = TAKE_STOP_WAIT) {
  const run2 = claimRun(job.job);
  return withLock(join(runsRoot(), run2, "stop.lock"), () => {
    const { claim } = reduceRun(run2, readJournal(run2).events);
    if (!claim.active || claim.generation !== generation) throw new Error(`runs/${run2}: the take of generation ${generation} is no longer active`);
    if (claim.state === "taken") return void 0;
    return stopTaking(job, run2, generation);
  }, wait2);
}
function stopTaking(job, run2, generation) {
  let s;
  try {
    const out = provider(job.sessionProvider, "stop", job.job);
    const kept = out.containers?.kept;
    if (Array.isArray(kept) && kept.length) throw new Error(`worker ${job.job} stopped, its containers not: ${kept.map(String).join("; ")}`);
    s = provider(job.sessionProvider, "status", job.job);
    if (s.status === "running" || s.status === "needs-you") throw new Error(`worker ${job.job} still ${s.status} after its stop`);
  } catch (e) {
    if (!missingJob(e)) throw e;
  }
  appendEvent(run2, { event: "claim.taken", generation });
  return s;
}
function finishTake(run2, jobs) {
  const job = jobs.find((j) => j.job === run2.jobId);
  if (!job) {
    appendEvent(run2.runId, { event: "claim.taken", generation: run2.claim.generation });
    log(`runs/${run2.runId}: taken, its job ${run2.jobId ?? "(none)"} has left jobs.json`);
    return;
  }
  try {
    stopForTake(job, run2.claim.generation, 0);
    log(`${jobAt(job)}: worker ${job.job} stopped for its take, taken`);
  } catch (e) {
    log(`${jobAt(job)}: worker ${job.job} not stopped for its take, tried again next poll: ${message(e)}`, "warn");
  }
}
const releaseOf = (takes, job) => {
  const claim = takes.runs.find((r) => r.runId === claimRun(job.job))?.claim;
  return claim && !claim.active && claim.acquiredAt !== null && claim.releasedAt !== null ? claim : void 0;
};
function markTaken(job, take, stopped, now, release) {
  let changed = false;
  if (take !== null && (job.takenAt !== take || job.released !== void 0)) {
    job.takenAt = take;
    delete job.released;
    delete job.stage;
    changed = true;
  }
  if (stopped && job.paused) {
    delete job.paused;
    endWaits(job, now, "unwatched");
    changed = true;
  }
  if (take === null && (isTaken(job) || release !== void 0 && !(Date.parse(release.releasedAt) <= Date.parse(job.released ?? "")))) {
    if (release !== void 0) job.takenAt = release.acquiredAt;
    job.released = new Date(now).toISOString();
    if (job.flow) job.stage = "build";
    else if (release?.stage) job.stage = release.stage;
    else delete job.stage;
    if (release?.state === "taken" && job.paused) {
      delete job.paused;
      endWaits(job, now, "unwatched");
    }
    endWaits(job, now, "owner");
    changed = true;
  }
  return changed;
}
const outcomeOf = (job, s) => job.outOfTime ? job.capped ? "capped" : job.stalled ? "stalled" : "timed out" : job.stopped ? "stopped" : job.pr === void 0 && s.result?.question ? "question" : s.status === "failed" ? job.refused ? "refused" : "failed" : job.pr !== void 0 ? null : s.status === "stopped" ? "stopped" : "failed";
const gone = (e, id) => /^ENOENT: .*[\\/]([^\\/]+)[\\/]job\.json'$/m.exec(String(e.stderr ?? ""))?.[1] === id;
async function sendNotices(userFile) {
  for (const text of pending.splice(0)) await notify(text, userFile, log, extensionNotify);
}
const REGENERATE_MINUTES = 60;
function pastWaits(job, now, hours) {
  const waits = job.waited ?? [];
  if (!waits.some((w) => w.to === void 0 && w.cause !== "unwatched")) return false;
  const start2 = Math.max(runStart(job), job.released === void 0 ? -Infinity : Date.parse(job.released));
  return within(waits, start2, now) - within(waits.filter((w) => w.cause === "unwatched"), start2, now) >= hours * HOUR;
}
function polledStatus(job, status2, now) {
  if (status2 === "needs-you") wait(job, "owner", now);
  else endWaits(job, now, "owner");
}
function unwatched(memory, jobs, wall, mono) {
  const { clock } = memory;
  const gap = clock ? wall - clock.wall - (mono - clock.mono) : memory.polled === void 0 ? 0 : wall - memory.polled;
  memory.clock = { wall, mono };
  if (gap <= 6e4) return false;
  for (const job of jobs) if (!job.handled) (job.waited ??= []).push({ cause: "unwatched", from: new Date(wall - gap).toISOString(), to: new Date(wall).toISOString() });
  return true;
}
function readQueue(repos, memory) {
  const found = /* @__PURE__ */ new Map();
  let entries;
  try {
    entries = readJson(QUEUE, []);
  } catch (e) {
    note(memory, "queue", `not read: ${message(e)}`, "warn");
    return found;
  }
  if (!Array.isArray(entries) || !entries.every((e) => typeof e === "string")) {
    note(memory, "queue", "not read: not a list of issues", "warn");
    return found;
  }
  memory.seen.delete("queue");
  const watched2 = new Map(repos.map(([repo]) => [repo.toLowerCase(), repo]));
  const place = (tracker) => {
    const own = watched2.get(tracker.toLowerCase()), mapped = mappedOf(tracker);
    if (own !== void 0 && mapped) return `${tracker} is both a watched repository and a providers.issueMap key`;
    if (own !== void 0) return { repo: own };
    if (!mapped) return `${tracker} is not watched and not in providers.issueMap`;
    return watched2.get(mapped.repo.toLowerCase()) === void 0 ? `${tracker} maps to ${mapped.repo}, which is not watched` : { repo: watched2.get(mapped.repo.toLowerCase()) };
  };
  const read = /* @__PURE__ */ new Map();
  const issue = (ref) => {
    const { tracker = "", n = 0, key = false } = entryOf(ref) ?? {};
    const at = place(tracker);
    if (typeof at === "string") throw new Error(at);
    const k = ref.toLowerCase();
    if (!read.has(k)) {
      const found2 = trackerOf(tracker).issue(tracker, n);
      if (!found2) throw new Error(`${ref} is no issue`);
      const pulled = found2.closedBy.some((p) => p.state === "OPEN" && !p.isCrossRepository);
      const outside = sameRepo(at.repo, tracker) ? {} : { tracker, key };
      read.set(k, { number: n, title: found2.title, state: found2.state, labels: found2.labels.map((name) => ({ name })), ...found2.assignees ? { assignees: found2.assignees } : {}, createdAt: found2.createdAt, updatedAt: found2.updatedAt, body: found2.body, pulled, ...outside });
    }
    return { repo: at.repo, tracker, key, n, ...read.get(k) };
  };
  const { start: start2, held, closed } = resolve(entries, (ref) => {
    const i = issue(ref);
    return { open: i.state === "OPEN", labels: i.labels.map((l) => l.name), pulled: i.pulled, blockers: () => openBlockers(i.tracker, i.n, i.key) };
  }, place, labelsOf);
  for (const entry of entries) {
    const why = held.find((h) => h.entry === entry);
    if (why) noteHeld(memory, `queue ${entry}`, `held: ${why.reason}`);
    else memory.seen.delete(`queue ${entry}`);
  }
  if (closed.length) {
    try {
      edited(QUEUE, () => writeJson(QUEUE, readJson(QUEUE, []).filter((e) => !closed.some((c) => c.toLowerCase() === e.toLowerCase()))));
      log(`queue: ${closed.join(", ")} closed, out of the queue`);
    } catch (e) {
      log(`queue: ${closed.join(", ")} closed, not taken out: ${message(e)}`, "warn");
    }
  }
  for (const { ref, position, head } of start2) {
    const { repo, n, title, labels, assignees, createdAt, updatedAt, body, tracker, key } = issue(ref);
    const outside = sameRepo(repo, tracker) ? {} : { tracker, key };
    found.set(repo.toLowerCase(), [...found.get(repo.toLowerCase()) ?? [], { number: n, title, labels, ...assignees ? { assignees } : {}, createdAt, updatedAt, body, queued: position, ...head ? { head } : {}, ...outside }]);
  }
  return found;
}
const LISTED = 500;
function readHeads(repos, memory) {
  const open = memory.open ??= /* @__PURE__ */ new Map(), lists = memory.lists ??= /* @__PURE__ */ new Map();
  const before = new Map(open);
  open.clear();
  lists.clear();
  const byProvider = /* @__PURE__ */ new Map();
  for (const entry of repos) {
    let name;
    try {
      name = namesOf(entry[0]).repository;
    } catch (e) {
      note(memory, `${entry[0]} providers`, `not read, its default branch taken as at its last read: ${message(e)}`, "warn");
      continue;
    }
    memory.seen.delete(`${entry[0]} providers`);
    byProvider.set(name, [...byProvider.get(name) ?? [], entry]);
  }
  for (const [provider2, group] of byProvider) for (let i = 0; i < group.length; i += 50) {
    const part = group.slice(i, i + 50);
    let left = LISTED;
    const asked = part.map(([repo]) => {
      const last = before.get(repo.toLowerCase()) ?? 0;
      const n = last && last < 100 ? Math.min(100, last + 10) : 0;
      if (n > left) return 0;
      left -= n;
      return n;
    });
    try {
      const found = repositoryOf(part[0]?.[0] ?? "").openPullRequests(part.map(([repo], j) => ({ repo, list: asked[j] ?? 0 })));
      part.forEach(([repo], j) => {
        const got = found[j];
        if (typeof got?.count === "number") open.set(repo.toLowerCase(), got.count);
        if (got?.prs && asked[j]) lists.set(repo.toLowerCase(), { prs: got.prs, asked: asked[j] ?? 0 });
        const head = got?.head;
        markRed(memory.red, repo, head && COMMIT.test(head.oid) ? { oid: head.oid, state: ownState(repo, head.oid, head.state).state } : null);
      });
      memory.seen.delete(`default branches ${provider2} ${i}`);
    } catch (e) {
      note(memory, `default branches ${provider2} ${i}`, `not read, taken as at their last read: ${message(e)}`, "warn");
    }
  }
}
function throttleFollowUps(jobs, running, host, act = (j, cmd) => provider(j.sessionProvider, cmd, j.job), now = Date.now()) {
  const followUps = jobs.filter((j) => !j.handled && !isTaken(j) && !j.stopped && !j.outOfTime && !j.limited && !j.waitedOut && !j.regenerate && j.followUp === true && running.has(live(j)) && (j.paused || !waitsOn(j, "owner")));
  const overdue = followUps.filter((j) => j.paused && (j.waited ?? []).some((w) => w.cause === "unwatched" && w.to === void 0 && now - Date.parse(w.from) >= PAUSE_LIMIT));
  const decision = followUpThrottle(host.machine, host.config, followUps.filter((j) => !j.pauseSpent && !overdue.includes(j)));
  const steps = [
    ...overdue.map((j) => [j, "resume", `paused ${PAUSE_LIMIT / 6e4} minutes, the longest a pause lasts`]),
    ...decision.jobs.flatMap((id) => {
      const job = followUps.find((j) => j.job === id);
      return job && decision.action !== "none" ? [[job, decision.action, decision.reason ?? ""]] : [];
    })
  ];
  let changed = false;
  for (const [job, command, reason] of steps) {
    const at = `${job.repo}${job.pr === void 0 ? ` ${job.branch}` : `#${job.pr}`}`;
    try {
      const out = act(job, command);
      if (command === "pause") {
        if (out.paused === true) {
          job.paused = true;
          wait(job, "unwatched", now);
          changed = true;
          log(`${at}: worker ${job.job} paused: ${reason}`, "warn");
        } else log(`${at}: worker ${job.job} not paused: ${escaped(String(out.reason ?? "not supported"))}`, "warn");
      } else if (out.resumed === true) {
        delete job.paused;
        if (overdue.includes(job)) job.pauseSpent = true;
        endWaits(job, now, "unwatched");
        changed = true;
        log(`${at}: worker ${job.job} resumed: ${reason}`);
      } else log(`${at}: worker ${job.job} not resumed: ${escaped(String(out.reason ?? "not supported"))}`, "warn");
    } catch (e) {
      log(`${at}: worker ${job.job} not ${command === "pause" ? "paused" : "resumed"}: ${message(e)}`, "warn");
    }
  }
  return changed;
}
const APP_BOT_TTL = 60 * 6e4;
const APP_BOT_RETRY = 5 * 6e4;
const APP_BOT_KEEP = 6 * APP_BOT_TTL;
function resolveAppBot(memory) {
  let app;
  try {
    app = workerTools.configuredApp();
  } catch (e) {
    delete memory.appBotCache;
    delete memory.appBotRetry;
    note(memory, "github app bot login", `not read: ${message(e)}`, "warn");
    return void 0;
  }
  if (!app) {
    delete memory.appBotCache;
    delete memory.appBotRetry;
    memory.seen.delete("github app bot login");
    return null;
  }
  const key = `${app.client}\0${process.env["GH_HOST"] || "github.com"}\0${JSON.stringify(app.key)}`;
  const cached = memory.appBotCache?.key === key && Date.now() - memory.appBotCache.at < APP_BOT_KEEP ? memory.appBotCache : void 0;
  if (cached && Date.now() - cached.at < APP_BOT_TTL) return cached.login;
  if (memory.appBotRetry?.key === key && Date.now() - memory.appBotRetry.at < APP_BOT_RETRY) return cached?.login;
  try {
    const login = workerTools.appBotLogin(app);
    memory.appBotCache = { key, login, at: Date.now() };
    delete memory.appBotRetry;
    memory.seen.delete("github app bot login");
    return login;
  } catch (e) {
    if (!cached) delete memory.appBotCache;
    memory.appBotRetry = { key, at: Date.now() };
    note(memory, "github app bot login", `not read: ${message(e)}${cached ? `, the last one (${cached.login}) kept` : ""}`, "warn");
    return cached?.login;
  }
}
function dropUnlisted(cfg, memory, listedFrom, repos, failed) {
  const entries = watchEntries(cfg.watch);
  const owners = new Set(failed.filter((r) => !entries.has(r)).map((r) => r.split("/")[0] ?? ""));
  const stale = [...owners].flatMap((o) => {
    const listing = memory.discovered.get(o);
    return listing && listing.at < listedFrom ? [listing] : [];
  });
  if (!stale.length) return repos;
  for (const listing of stale) listing.at = 0;
  const still = new Set(watched(cfg, memory).map(([repo]) => repo.toLowerCase()));
  return repos.filter(([repo]) => {
    if (still.has(repo.toLowerCase())) return true;
    log(`${repo}: not listed by its owner any more, dropped from the watcher's state`);
    memory.seen.delete(repo);
    return false;
  });
}
function endUnlisted(jobs, dropped) {
  const unlisted2 = jobs.filter((j) => !j.handled && dropped.has(j.repo.toLowerCase()));
  for (const job of unlisted2) {
    try {
      provider(job.sessionProvider, "stop", job.job);
    } catch (e) {
      log(`${job.repo}: worker ${job.job} not stopped: ${message(e)}`, "warn");
    }
    job.stopped = true;
    job.handled = true;
    ended(job, "stopped", { status: "stopped", result: null, reason: "stopped by the watcher: its repository is not listed by its owner any more" });
    endWaits(job, Date.now());
    log(`${job.repo}: worker ${job.job} ended, its repository is not listed by its owner any more`);
  }
  if (unlisted2.length) writeJobs(jobs);
}
const refusedBy = /* @__PURE__ */ new Map();
function cycle(memory) {
  Object.assign(calls, { rest: 0, graphql: 0, unchanged: 0 });
  const cfg = loader([]);
  setUserConfig(cfg);
  try {
    noteOwnerSettings();
  } catch (e) {
    log(`owner settings not read: ${message(e)}`, "warn");
  }
  const on = onOf(cfg.caps);
  const { all, jobs } = readJobs();
  for (const j of all.filter((j2) => !jobs.includes(j2))) log(`${j.repo}${j.pr === void 0 ? "" : `#${j.pr}`} worker ${j.job}: dropped from jobs.json, it names no session provider to check, stop or clean it with`, "warn");
  if (jobs.length < all.length) writeJobs(jobs);
  const caps = readCaps();
  uncapped(memory, jobs, caps);
  const takes = readActiveTakes();
  for (const run2 of takes.runs) if (run2.status === "open" && run2.claim.active && run2.claim.state === "taking") finishTake(run2, jobs);
  if (jobs.filter((j) => !j.handled).map((j) => markTaken(j, takenOf(takes, j, jobs), takenStopped(takes, j, jobs), Date.now(), releaseOf(takes, j))).includes(true)) writeJobs(jobs);
  const dropped = /* @__PURE__ */ new Set();
  const running = /* @__PURE__ */ new Set();
  const waiting = /* @__PURE__ */ new Map();
  const aside = /* @__PURE__ */ new Map();
  const merging = /* @__PURE__ */ new Set();
  const ends = /* @__PURE__ */ new Map();
  const crashed = (job, s) => s.status === "failed" && s.result === null && !job.stopped && !job.outOfTime && !job.closed && !dropped.has(job) && !(job.takenAt !== void 0 && Date.parse(job.takenAt) >= Date.parse(job.begun ?? job.started));
  const takeLanded = (job) => {
    if (!takeMoved(takes, keysOf(job, jobs))) return false;
    running.add(live(job));
    if (job.conflict) merging.add(job.repo.toLowerCase());
    log(`${jobAt(job)}: skip: taken`);
    return true;
  };
  const wall = Date.now();
  const before = Math.min(memory.clock?.wall ?? wall, wall);
  if (unwatched(memory, jobs, wall, performance.now())) writeJobs(jobs);
  for (const agent of expireRefusals(memory.refused, wall)) log(`${agent}: refused a worker an hour ago, gets starts again`);
  const appBot = resolveAppBot(memory);
  const unhandled = jobs.filter((j) => !j.handled);
  for (const job of jobs) {
    try {
      countJob(job, jobs);
      if (job.handled) continue;
      if (isTaken(job)) {
        wait(job, "owner", Date.now());
        running.add(live(job));
        if (job.conflict) merging.add(job.repo.toLowerCase());
        continue;
      }
      if (job.stage === "build" && !job.limited && !job.stopped && !job.closed) {
        if (job.flow && (job.asked || job.capped !== void 0) && job.issue !== void 0) ownerLift(homeOf(job), job.issue, "issue");
        ended(job, "taken", null);
        job.limited = true;
        wait(job, "limit", Date.now());
        writeJobs(jobs);
      }
      if (job.limited && !job.stopped && !job.closed && !job.stuck) {
        if (!job.waitedOut && cfg.caps.waits !== false && pastWaits(job, wall, cfg.caps.waits)) setAside(job, jobs, cfg.caps.waits);
        if (job.waitedOut) aside.set(live(job), job);
        else {
          running.add(live(job));
          if (job.conflict) merging.add(job.repo.toLowerCase());
        }
        continue;
      }
      if (job.waitedOut && !job.stopped && !job.closed && !job.stuck && !(job.flow && (job.asked || job.capped !== void 0))) {
        aside.set(live(job), job);
        continue;
      }
      const what = job.schedule ? `${job.schedule} run` : "worker";
      const now = Date.now();
      let quiet = false;
      if (cfg.caps.progress && !job.paused) {
        try {
          quiet = stalled(job, now);
        } catch (e) {
          log(`${job.repo}: ${what} ${job.job}: progress not read: ${message(e)}`, "warn");
        }
      }
      let s;
      let unread2;
      try {
        s = provider(job.sessionProvider, "status", job.job);
      } catch (e) {
        if (gone(e, job.job)) {
          dropped.add(job);
          s = { status: "failed", result: null, reason: GONE };
        } else unread2 = e;
      }
      if (job.stuck && s?.status === "stopped") s = { ...s, status: "failed" };
      if (s?.result && typeof s.result === "object" && s.result.question !== void 0 && s.result.question !== null) {
        try {
          s = { ...s, result: { ...s.result, question: parseQuestion(s.result.question) } };
        } catch (e) {
          s = { status: "failed", ...s.worktree === void 0 ? {} : { worktree: s.worktree }, ...s.temp === void 0 ? {} : { temp: s.temp }, ...s.session === void 0 ? {} : { session: s.session }, result: null, reason: `${RESULT}: ${message(e)}` };
        }
      }
      if (takeLanded(job)) continue;
      if (s?.worktree) job.worktree = s.worktree;
      if (typeof s?.temp === "string" && isAbsolute(s.temp)) job.temp = s.temp;
      const link = linkOf(s?.session);
      if (link) {
        job.session = link;
      } else if (s?.session === null) {
        delete job.session;
      }
      if (job.paused && !job.stopped) {
        if (s === void 0) throw unread2;
        if (s.status === "running" || s.status === "needs-you") {
          delete job.ended;
          running.add(live(job));
          if (s.status === "needs-you") waiting.set(live(job), job);
          if (job.conflict) merging.add(job.repo.toLowerCase());
          continue;
        }
        delete job.paused;
        endWaits(job, now, "unwatched");
      }
      if (job.regenerate && job.pr !== void 0) {
        if (s === void 0) throw unread2;
        if (s.status === "running" && !job.outOfTime && timesOf(job, now).active > REGENERATE_MINUTES) {
          provider(job.sessionProvider, "stop", job.job);
          job.outOfTime = true;
          writeJobs(jobs);
          s = { status: "stopped", result: null };
        }
        if (s.status === "running") {
          running.add(live(job));
          merging.add(job.repo.toLowerCase());
          continue;
        }
        if (s.status === "done") counted(job.repo, job.pr, job.regenerate.count, true);
        job.handled = true;
        writeJobs(jobs);
        log(`${job.repo}#${job.pr}: conflict follow-up: ${s.status === "done" ? `${s.result?.summary ?? "regenerated"}, no worker` : `regenerate job ${job.job} failed: ${job.outOfTime ? `stopped after ${REGENERATE_MINUTES} active minutes` : s.result?.reason ?? s.reason ?? s.status}`}`);
        continue;
      }
      const owner = capOf(caps, job, jobs);
      const cap = applied(owner, job.caps ?? {}, on);
      const usage = !job.stopped && !job.outOfTime && (s === void 0 || s.status === "running" || s.status === "needs-you") ? spent(job, Object.keys(cap).some((m) => m !== "minutes") ? log : () => {
      }) : null;
      if (usage && usage.ci !== null) ciWaited(job, usage.ci);
      const timed = !job.stopped && !job.outOfTime && !job.ended && cap.minutes !== void 0 && timesOf(job, now).active > cap.minutes;
      const overdue = quiet || timed || late(job, now, cfg.scheduleHours);
      if (s === void 0) {
        if (!overdue) throw unread2;
        log(`${job.repo}: ${what} ${job.job}: status not read: ${message(unread2)}`, "warn");
        s = { status: "running", result: null };
      }
      if (s.refused) {
        job.refused = true;
        if (job.agent && (job.pr === void 0 || job.followUp)) memory.refused.set(job.agent, { why: escaped(s.reason ?? "refused its work"), at: null });
      }
      if (s.status === "running" && overrides(owner, on)) job.overridden = true;
      if (!overdue && s.status === "running" && !job.stopped && on.length) {
        const all2 = usage && Array.isArray(usage.tokens) ? usageOf(usage.tokens) : null;
        job.used = Object.fromEntries(on.flatMap((m) => {
          const n = m === "minutes" ? timesOf(job, now).active : all2 ? all2[m] : job.used?.[m];
          return n === void 0 ? [] : [[m, n]];
        }));
      }
      const passed = timed ? "minutes" : !overdue && s.status === "running" && !job.stopped ? on.find((m) => cap[m] !== void 0 && job.used?.[m] !== void 0 && job.used[m] > cap[m]) : void 0;
      const capped = passed !== void 0;
      if ((overdue || capped) && (job.outOfTime || s.status === "running" || (job.schedule !== void 0 || job.flow !== void 0) && s.status === "needs-you")) {
        if (!job.outOfTime) {
          if (takeLanded(job)) continue;
          try {
            provider(job.sessionProvider, "stop", job.job);
          } catch (e) {
            log(`${job.repo}: ${what} ${job.job} not stopped: ${message(e)}`, "warn");
          }
          job.outOfTime = true;
          if (quiet) job.stalled = true;
          if (passed !== void 0) job.capped = { metric: passed, cap: cap[passed] };
          else if (!quiet) job.hours = cfg.scheduleHours;
          writeJobs(jobs);
        }
        s = { status: "stopped", result: null };
      }
      if (s.status === "needs-you" && s.nudge && !job.asked && !job.stopped) {
        if (takeLanded(job)) continue;
        try {
          if (provider(job.sessionProvider, "nudge", job.job).nudged === true) s = { ...s, status: "running" };
        } catch (e) {
          log(`${job.repo}: ${what} ${job.job} not nudged: ${message(e)}`, "warn");
        }
      }
      if (s.status === "running" || s.status === "needs-you") delete job.ended;
      if (!(job.flow && (job.asked || job.capped !== void 0))) polledStatus(job, s.status, now);
      if (s.status === "needs-you" && job.asked && !job.waitedOut && cfg.caps.waits !== false && pastWaits(job, now, cfg.caps.waits)) {
        setAside(job, jobs, cfg.caps.waits);
        if (job.waitedOut) {
          aside.set(live(job), job);
          continue;
        }
      }
      if (job.asked && job.pr !== void 0 && (s.status === "running" || s.status === "done")) {
        if (cfg.resumeOnReply) {
          memory.self ||= ownRepository().login();
          const last = labelTimes(job.repo, job.pr);
          if (labelComment(texts(job.repo, job.pr), memory.self, { labelled: last("labeled", labelsOf(job.repo).needsHuman), unlabelled: last("unlabeled", labelsOf(job.repo).needsHuman) }, QUESTION)) {
            ownerLift(job.repo, job.pr, "pull request");
            log(`${job.repo}#${job.pr}: worker ${job.job} was answered where it runs and is ${s.status}, ${labelsOf(job.repo).needsHuman} removed`);
          }
        }
        delete job.asked;
        writeJobs(jobs);
      }
      if (s.status === "running") {
        if (job.cancelled) {
          try {
            provider(job.sessionProvider, "stop", job.job);
          } catch (e) {
            log(`${job.repo}: cancelled worker ${job.job} not stopped: ${message(e)}`, "warn");
          }
        }
        running.add(live(job));
        if (job.conflict) merging.add(job.repo.toLowerCase());
        continue;
      }
      const flowAsked = job.flow !== void 0 && job.asked;
      if (s.status === "needs-you" && !flowAsked) {
        running.add(live(job));
        waiting.set(live(job), job);
      }
      if (s.status === "needs-you" && job.asked && !flowAsked) continue;
      syncCancelled(job);
      if (s.limit && job.ended) {
        job.stopped = true;
        delete job.ended;
      }
      if (s.limit && !job.stopped && !job.outOfTime && !job.limited && !job.closed) {
        limitEnd(job, s.limit, jobs, cfg.accounts);
        running.add(live(job));
        if (job.conflict) merging.add(job.repo.toLowerCase());
        continue;
      }
      ends.set(job, s);
      const clean = s.result !== null && !s.result.question && !s.result.reason && !s.result.rerun;
      if (job.followUp && job.pr !== void 0 && !job.review && job.left === void 0 && s.status === "done" && clean && !job.stopped && !job.outOfTime && !job.cancelled && job.worktree) {
        try {
          const head = hookFreeGit(job.worktree)("rev-parse", "HEAD").trim();
          if (COMMIT.test(head)) job.left = [head];
        } catch (e) {
          log(`${job.repo}: ${what} ${job.job} head not read: ${message(e)}`, "warn");
        }
      }
      if (job.flow && job.capped !== void 0 && !job.stopped && !job.cancelled && job.issue !== void 0) {
        let open;
        try {
          open = stepRuns(job);
        } catch (e) {
          log(`${job.repo}: ${what} ${job.job}: its flow run ${job.flow.run} not read: ${message(e)}`, "warn");
          running.add(live(job));
          continue;
        }
        const stop2 = job.waited?.find((w) => w.cause === "owner" && w.to === void 0)?.from;
        if (!open) {
          if (stop2 !== void 0) {
            ownerLift(homeOf(job), job.issue, "issue");
            endWaits(job, now);
            job.handled = true;
            writeJobs(jobs);
            log(`${job.repo}#${job.issue}: ${what} ${job.job} of flow run ${job.flow.run} ends with its step, ${labelsOf(job.repo).needsHuman} off`);
            continue;
          }
        } else {
          if (stop2 === void 0) {
            ownerLabel(homeOf(job), job.issue, "issue", `${what} ${job.job} of flow run ${job.flow.run} stopped after ${limitOf(job)}`, job.capped.metric);
            trackerOf(homeOf(job)).comment(homeOf(job), job.issue, agentPost(`The CedarLoom worker of step \`${job.flow.step}\` of flow run ${job.flow.run} on this issue ran out of time (${limitOf(job)}) and was stopped, so its run waits for you. To go on with a higher cap or none: \`cedarloom cap ${refOf(homeOf(job), job.issue, job.key === true)} ${job.capped.metric === "tokens" ? "<tokens|x2|unlimited>" : "<x2|unlimited>"}\`.`));
            ended(job, outcomeOf(job, s), s);
            wait(job, "owner", now);
            writeJobs(jobs);
            log(`${job.repo}#${job.issue}: ${what} ${job.job} of flow run ${job.flow.run} stopped after ${limitOf(job)}, labelled ${labelsOf(job.repo).needsHuman}`);
          } else if (owner !== null && Date.parse(owner.at) > Date.parse(stop2)) {
            ownerLift(homeOf(job), job.issue, "issue");
            job.limited = true;
            wait(job, "limit", now);
            writeJobs(jobs);
            log(`${job.repo}#${job.issue}: ${what} ${job.job} of flow run ${job.flow.run} continues under its new cap, ${labelsOf(job.repo).needsHuman} off`);
            if (job.waitedOut) aside.set(live(job), job);
            else running.add(live(job));
            continue;
          } else if (!job.waitedOut && cfg.caps.waits !== false && pastWaits(job, now, cfg.caps.waits)) setAside(job, jobs, cfg.caps.waits);
          if (job.waitedOut) aside.set(live(job), job);
          else running.add(live(job));
          continue;
        }
      }
      if (job.flow && job.issue !== void 0 && !job.flow.branchPath?.length && job.flow.target === void 0 && !job.stopped && !job.cancelled && !job.outOfTime) {
        const n = job.issue, run2 = job.flow.run, flow = job;
        if (job.asked) {
          let open;
          try {
            open = stepRuns(flow);
          } catch (e) {
            log(`${job.repo}#${n}: ${what} ${job.job}: its flow run ${run2} not read: ${message(e)}`, "warn");
            running.add(live(job));
            continue;
          }
          if (!open) {
            ownerLift(homeOf(job), n, "issue");
            endWaits(job, now);
            job.handled = true;
            writeJobs(jobs);
            log(`${job.repo}#${n}: ${what} ${job.job} of flow run ${run2} ends with its step, ${labelsOf(job.repo).needsHuman} off`);
            continue;
          }
          if (!job.waitedOut && cfg.caps.waits !== false && pastWaits(job, now, cfg.caps.waits)) setAside(job, jobs, cfg.caps.waits);
          if (job.waitedOut) aside.set(live(job), job);
          else running.add(live(job));
          continue;
        }
        const { question: question2, taken: taken2 } = workerEnd(s, false, () => levelAt(askOf(job.repo, "questions"), job.role?.risk ?? "routine"));
        if (question2 && job.flow.asks) {
          if (s.status === "needs-you") {
            try {
              provider(job.sessionProvider, "stop", job.job);
            } catch (e) {
              log(`${job.repo}: ${what} ${job.job} not stopped: ${message(e)}`, "warn");
            }
          }
          ownerLabel(homeOf(job), n, "issue", `${what} ${job.job} of flow run ${run2} asked a question`);
          trackerOf(homeOf(job)).comment(homeOf(job), n, agentPost(questionComment(question2)));
          ended(job, "question", s);
          job.asked = true;
          wait(job, "owner", now);
          writeJobs(jobs);
          running.add(live(job));
          log(`${job.repo}#${n}: ${what} ${job.job} of flow run ${run2} asked a question, labelled ${labelsOf(job.repo).needsHuman}`);
          continue;
        }
        if (question2) {
          if (!job.questionPosted) {
            trackerOf(homeOf(job)).comment(homeOf(job), n, agentPost(questionComment(question2)));
            job.questionPosted = true;
            writeJobs(jobs);
          }
          if (s.status === "done") s = { ...s, status: "failed", reason: "its worker left a question for the owner" };
        }
        if (taken2 && !job.defaultPosted) {
          defaulted({ repo: homeOf(job), n, kind: "worker", ask: taken2.ask, reason: "a question of its worker", choice: taken2.text, ...job.role ? { risk: job.role.risk } : {} }, (allow) => allow ? "" : trackerOf(homeOf(job)).comment(homeOf(job), n, agentPost(defaultComment(taken2.text, taken2.ask))));
          job.defaultPosted = true;
          writeJobs(jobs);
        }
        const done = s.status === "done" ? s.result?.done : void 0;
        let may = false;
        if (typeof done === "string") {
          try {
            may = mayEndDone(flow, s);
          } catch (e) {
            log(`${job.repo}#${n}: ${what} ${job.job}: its flow run ${run2} not read: ${message(e)}`, "warn");
          }
        }
        if (typeof done === "string" && may) {
          const sha = /^[0-9a-f]{40}$/.test(done) ? done : null;
          const closed = job.doneClosed ?? (sha === null ? null : closeDone({ ...job, ready: labelsOf(job.repo).ready }, sha, appBot));
          if (closed === void 0) {
            note(memory, `${job.repo}#${n}`, `${what} ${job.job} reports its issue done, by a bot, and the GitHub App bot login was not read this poll: it waits for the next poll`);
            continue;
          }
          if (closed !== null && job.doneClosed === void 0) {
            job.doneClosed = closed;
            writeJobs(jobs);
          }
          try {
            endFlowRun(run2, closed === null ? "escalated" : "done", closed ?? `its step's worker reports every done check passing on the default branch${sha ? ` at ${sha}` : ", at a commit it did not name in full,"} and built nothing`, flowHooks);
          } catch (e) {
            if (openFlowRuns().some((r) => r.runId === run2)) {
              log(`${job.repo}#${n}: flow run ${run2} not ended, tried again next poll: ${message(e)}`, "warn");
              running.add(live(job));
              continue;
            }
            log(`${job.repo}#${n}: flow run ${run2}: ${message(e)}`, "warn");
          }
          ended(job, closed === null ? "question" : "closed", s);
          job.handled = true;
          writeJobs(jobs);
          log(`${job.repo}#${n}: ${what} ${job.job} reports its issue done: ${closed ?? `flow run ${run2} ended escalated, to the owner`}`);
          continue;
        }
      }
      if (job.flow) {
        if (s.status === "needs-you") {
          try {
            provider(job.sessionProvider, "stop", job.job);
          } catch (e) {
            log(`${job.repo}: ${what} ${job.job} not stopped: ${message(e)}`, "warn");
          }
        }
        const end3 = s.status === "needs-you" ? { ...s, status: "stopped", reason: "stopped by the watcher: nobody answers a flow run's step" } : s;
        try {
          const line = flowStepEnded(job, end3, flowHooks);
          ended(job, end3.status === "done" && !job.stopped && !end3.result?.question ? null : outcomeOf(job, end3), end3);
          job.handled = true;
          writeJobs(jobs);
          log(`${job.repo}: ${what} ${job.job} ${end3.status}: ${line}`);
        } catch (e) {
          log(`${job.repo}: ${what} ${job.job} ${end3.status}: its step's end not recorded, tried again next poll: ${message(e)}`, "warn");
        }
        continue;
      }
      if (job.schedule) {
        if (s.status === "needs-you") {
          try {
            provider(job.sessionProvider, "stop", job.job);
          } catch (e) {
            log(`${job.repo}: ${job.schedule} run ${job.job} not stopped: ${message(e)}`, "warn");
          }
        }
        const end3 = s.status === "needs-you" ? { ...s, status: "stopped", reason: "stopped by the watcher: nobody answers a scheduled run" } : s;
        ended(job, s.status === "done" && !job.stopped && !s.result?.question ? null : outcomeOf(job, end3), end3);
        job.handled = true;
        writeJobs(jobs);
        const filed = job.schedule === "analyze" ? endAnalysis(job, s, cfg, memory) : "nothing filed: this version runs no scheduled job but the analysis";
        log(`${job.repo}: ${what} ${job.job} ${s.status}${job.stopped ? ", stopped by cedarloom stop" : job.outOfTime ? `, stopped after ${limitOf(job)}` : ""}: ${filed}`);
        continue;
      }
      if (job.pr === void 0) {
        job.handled = true;
        ended(job, outcomeOf(job, s) ?? "failed", s);
        log(`${job.repo} ${job.branch}: worker ${job.job} ${s.status} without a pull request`);
        continue;
      }
      if (job.outOfTime) {
        const raise = job.capped === void 0 ? "" : ` To go on with a higher cap or none: \`cedarloom cap ${job.repo}#${job.pr} ${job.capped.metric === "tokens" ? "<tokens|x2|unlimited>" : "<x2|unlimited>"}\`, or for none add the label \`${labelsOf(job.repo).uncapped}\`.`;
        const level = levelAt(askOf(job.repo, "cappedStop"), job.role?.risk ?? "routine");
        const ask = level === "never" || job.capped !== void 0 && !job.requested ? level : "always";
        const viewed = ask === "always" ? null : repositoryOf(job.repo).pullRequest(job.repo, job.pr);
        const read = viewed && repositoryOf(job.repo).commitChecks(job.repo, viewed.headRefOid);
        const view = viewed && read && { labels: viewed.labels, checks: withoutBots(read, () => repoConfig(job.repo)?.cfg.reviewBots.logins ?? [], () => read).checks };
        if (view && ask !== "always" && capDefault(ask, view, labelsOf(job.repo).needsHuman)) {
          dropLabel(job.repo, job.pr, "pull request", labelsOf(job.repo).session);
          const pr2 = job.pr, kind = ask !== "never" || job.capped !== void 0 && !job.requested && capDefault("elevated", view, labelsOf(job.repo).needsHuman) ? "usage cap" : "out of time";
          defaulted({ repo: job.repo, n: pr2, kind, ask, reason: `its worker ran out of time (${limitOf(job)})`, ...job.role ? { risk: job.role.risk } : {} }, (allow) => allow ? "" : comment(job.repo, pr2, `${OUT_OF_TIME} (${limitOf(job)}) and was stopped. ${ask === "never" ? `${TOOK} the usual rules instead of asking: it gets no \`${labelsOf(job.repo).needsHuman}\`, follow-ups go on within their caps, and it merges once green.` : `No check of its pull request is red, so by \`needsHuman\` ${ask} CedarLoom takes the default in place of asking you: it goes on by its usual rules and merges once green.`} To look first, add \`${labelsOf(job.repo).needsHuman}\`.${raise}`));
          job.handled = true;
          ended(job, outcomeOf(job, s), s);
          log(`${job.repo}#${job.pr}: worker ${job.job} stopped after ${limitOf(job)}${ask === "never" ? "" : ", no red check"}: no ${labelsOf(job.repo).needsHuman} by needsHuman ${ask}`);
          continue;
        }
        const stopped = `worker ${job.job} stopped after ${limitOf(job)}, labelled ${labelsOf(job.repo).needsHuman}`;
        ownerLabel(job.repo, job.pr, "pull request", stopped, job.capped?.metric ?? null);
        comment(job.repo, job.pr, `${OUT_OF_TIME} (${limitOf(job)}) and was stopped, so it waits for you.${raise}`);
        job.handled = true;
        ended(job, outcomeOf(job, s), s);
        log(`${job.repo}#${job.pr}: ${stopped}`);
        continue;
      }
      if (job.review && !job.stopped && job.pr !== void 0 && s.status !== "done") {
        const now2 = repositoryOf(job.repo).pullRequest(job.repo, job.pr).headRefOid;
        if (now2 !== job.head) {
          if (s.status === "needs-you") provider(job.sessionProvider, "stop", job.job);
          job.stopped = true;
          job.moved = now2;
          if (job.counted) noTried(job.repo, job.pr, job.job, job.counted);
        }
      }
      const { question, taken, ended: end2 } = workerEnd(s, !!job.stopped, () => levelAt(askOf(job.repo, "questions"), job.role?.risk ?? "routine"));
      if (takeLanded(job)) continue;
      if (end2 && job.followUp && crashed(job, s)) job.quick ??= before - Date.parse(job.started) < QUICK_MINUTES * 6e4;
      const quick = end2 && job.quick === true;
      if (end2) dropLabel(job.repo, job.pr, "pull request", labelsOf(job.repo).session);
      if (quick) {
        if (job.counted) noTried(job.repo, job.pr, job.job, job.counted);
        comment(job.repo, job.pr, NO_TRY);
      }
      const pr = job.pr;
      if (taken) defaulted({ repo: job.repo, n: pr, kind: "worker", ask: taken.ask, reason: "a question of its worker", choice: taken.text, ...job.role ? { risk: job.role.risk } : {} }, (allow) => allow ? "" : comment(job.repo, pr, defaultComment(taken.text, taken.ask)));
      const said = `worker ${job.job} ${job.cancelled ? "cancelled by cedarloom cancel" : job.moved ? `stopped: its head moved to ${job.moved}` : job.stopped ? "stopped by cedarloom stop" : s.status}${question ? `, question posted, labelled ${labelsOf(job.repo).needsHuman}` : taken ? `, its default posted by needsHuman ${taken.ask}` : !job.stopped && s.reason ? `: ${s.reason}` : ""}${end2 ? `, ${labelsOf(job.repo).session} off` : ""}${quick ? ", counts no try" : ""}`;
      if (question) {
        comment(job.repo, job.pr, questionComment(question));
        ownerLabel(job.repo, job.pr, "pull request", said);
      }
      if (end2) {
        job.handled = true;
        ended(job, outcomeOf(job, s), s);
      } else job.asked = true;
      log(`${job.repo}#${job.pr}: ${said}`);
    } catch (e) {
      if (!dropped.has(job)) {
        running.add(live(job));
        if (job.conflict || job.regenerate) merging.add(job.repo.toLowerCase());
      }
      log(`${job.repo}${job.pr === void 0 ? ` ${job.branch}` : `#${job.pr}`}: worker ${job.job}: ${message(e)}`, "error");
    }
  }
  const host = measureMachine(DIR);
  memory.unread = host.machine ? 0 : (memory.unread ?? 0) + 1;
  if ((host.machine || memory.unread >= UNREAD_POLLS) && throttleFollowUps(jobs, running, host)) writeJobs(jobs);
  for (const job of unhandled.filter((j) => j.handled && j.worktree && !dropped.has(j))) {
    const lines = removals({ ...endContainers(job.worktree, cfg.containerEngine), removed: [] });
    if (lines.length) log(`${job.repo}${job.pr === void 0 ? ` ${job.branch}` : `#${job.pr}`}: worker ${job.job} ended: ${lines.join("; ")}`);
  }
  const unrun = unhandled.filter((j) => !j.handled && j.worktree && !dropped.has(j));
  for (const id of idleJobs(unrun.map((j) => ({ job: j.job, runs: !(waiting.has(live(j)) || j.limited || j.waitedOut) })), memory.idle ??= /* @__PURE__ */ new Map(), Date.now(), (host.config ?? HOST_DEFAULTS).containerIdleMinutes)) {
    const job = unrun.find((j) => j.job === id);
    const lines = removals({ ...endContainers(job.worktree, cfg.containerEngine), removed: [] });
    if (lines.length) log(`${job.repo}${job.pr === void 0 ? ` ${job.branch}` : `#${job.pr}`}: worker ${job.job} idle: ${lines.join("; ")}`);
  }
  const noResult = memory.noResult ??= /* @__PURE__ */ new Map();
  for (const [job, s] of ends) {
    if (!job.handled || !job.agent) continue;
    const was = noResult.get(job.agent) ?? { ends: 0, until: 0 };
    const count = crashed(job, s) && (job.pr === void 0 || job.followUp === true) ? was.ends + 1 : 0;
    if (count < NO_RESULT_ENDS) {
      noResult.set(job.agent, { ...was, ends: count });
      continue;
    }
    noResult.set(job.agent, { ends: 0, until: Date.now() + HOUR });
    log(`${job.agent}: ${NO_RESULT_ENDS} workers in a row ended without a result, no start on ${job.agent} for an hour`, "warn");
  }
  const freed = jobs.filter((j) => dropped.has(j) && j.handled && j.pr === void 0);
  if (freed.length) {
    for (const j of freed) log(`${j.repo}: worker ${j.job}: job folder gone, dropped`);
    jobs.splice(0, jobs.length, ...jobs.filter((j) => !freed.includes(j)));
    writeJobs(jobs);
  }
  const asked = memory.asked === true;
  memory.asked = false;
  const listedFrom = Date.now();
  const listedRepos = watched(cfg, memory);
  for (const k of memory.scoped.keys()) if (!listedRepos.some(([repo]) => repo.toLowerCase() === k)) memory.scoped.delete(k);
  readHeads(listedRepos, memory);
  const queueDue = asked || Date.now() - (memory.issuesRead.get(QUEUE_READ) ?? 0) >= ALERT_POLL;
  if (queueDue) memory.issuesRead.set(QUEUE_READ, Date.now());
  memory.serverPools ??= noPools();
  const pools = memory.serverPools;
  syncPools(pools, cfg.modelServers, jobs, (j) => running.has(live(j)), existsSync(join(colabFolder(process.env), "server.json")), serversUp());
  if ([...ends.entries()].some(([j, s]) => j.handled && s.status === "done" && pools[serverIdOf(j) ?? ""]?.up)) {
    for (const [repo] of listedRepos) memory.issuesRead.delete(repo.toLowerCase());
    memory.issuesRead.delete(QUEUE_READ);
  }
  const poll = { ...memory, begun: Date.now(), asked, cfg, configs: /* @__PURE__ */ new Map(), runFiles: /* @__PURE__ */ new Map(), jobs, caps, takes, appBot, running, waiting, aside, merging, redWaits: /* @__PURE__ */ new Set(), hostWaits: /* @__PURE__ */ new Set(), starts: [], committed: /* @__PURE__ */ new Map(), unguarded: /* @__PURE__ */ new Map(), queued: queueDue ? readQueue(listedRepos, memory) : /* @__PURE__ */ new Map(), started: {}, handled: [], pulls: /* @__PURE__ */ new Map(), serverPools: pools };
  try {
    holdRunSlots(poll, listedRepos);
  } catch (e) {
    poll.asked = false;
    poll.queued.clear();
    for (const [repo] of listedRepos) poll.issuesRead.set(repo.toLowerCase(), Date.now());
    poll.issuesRead.set(QUEUE_READ, Date.now());
    note(poll, "flow runs", `their slots not read, so no ready issue starts this poll: ${message(e)}`, "error");
  }
  try {
    settleFlowRuns();
  } catch (e) {
    note(poll, "flow run ends", `not settled, tried again next poll: ${message(e)}`, "error");
  }
  const unread = [];
  const newlyFailed = [];
  const failedFiles = /* @__PURE__ */ new Map();
  const readRepos = /* @__PURE__ */ new Set();
  for (const [repo, path] of listedRepos) {
    try {
      memory.self ||= ownRepository().login();
      if (!memory.self) throw new Error("gh names no login");
      pollRepo(repo, path, { ...poll, self: memory.self });
      poll.seen.delete(repo);
      if (poll.configs.has(repo.toLowerCase())) readRepos.add(repo.toLowerCase());
    } catch (e) {
      unread.push(repo.toLowerCase());
      if (poll.seen.get(repo) !== message(e)) newlyFailed.push(repo.toLowerCase());
      const file = configFileOf(message(e));
      if (file) {
        poll.seen.set(repo, message(e));
        const failed = failedFiles.get(file) ?? { repos: /* @__PURE__ */ new Set(), errors: /* @__PURE__ */ new Set() };
        failed.repos.add(repo.toLowerCase());
        failed.errors.add(message(e).slice(file.length + 2));
        failedFiles.set(file, failed);
      } else note(poll, repo, message(e), "error");
    }
  }
  for (const [file, { repos: repos2, errors }] of failedFiles) {
    refusedBy.set(file, /* @__PURE__ */ new Set([...refusedBy.get(file) ?? [], ...repos2]));
    note(poll, file, [...errors].sort().join("; "), "error", "owner");
  }
  const listedLower = new Set(listedRepos.map(([repo]) => repo.toLowerCase()));
  for (const n of notes.values()) {
    if (n.hold !== "owner" || !n.key.startsWith("/") || !n.key.endsWith(".json") || failedFiles.has(n.key)) continue;
    if ([...refusedBy.get(n.key) ?? []].every((repo) => readRepos.has(repo) || !listedLower.has(repo))) {
      refusedBy.delete(n.key);
      note(poll, n.key, "read without errors");
    }
  }
  const repos = dropUnlisted(cfg, memory, listedFrom, listedRepos, newlyFailed);
  endUnlisted(jobs, new Set(listedRepos.filter(([repo]) => !repos.some(([kept]) => kept === repo)).map(([repo]) => repo.toLowerCase())));
  const polled = new Set(repos.map(([repo]) => repo.toLowerCase()));
  for (const repo of new Map(jobs.filter((j) => !polled.has(j.repo.toLowerCase())).map((j) => [j.repo.toLowerCase(), j.repo])).values()) {
    try {
      retireClosed(repo, repositoryOf(repo).pullRequests(repo, { state: "open", limit: 200 }), poll);
      poll.seen.delete(`${repo} jobs`);
    } catch (e) {
      note(poll, `${repo} jobs`, `not retired, tried again next poll: ${message(e)}`, "warn");
    }
  }
  try {
    queueFlowSteps(poll, repos, flowHooks);
  } catch (e) {
    note(poll, "flow runs", `steps not started, tried again next poll: ${message(e)}`, "error");
  }
  continueLimited(poll);
  startAll(poll);
  if (poll.lastReady) memory.lastReady = poll.lastReady;
  try {
    pollLeftover(poll, repos);
  } catch (e) {
    note(poll, "leftover run", message(e), "error");
  }
  for (const [key, pool] of Object.entries(pools)) {
    const id = key.split("@")[0];
    const reaped = reapIdle({ pool, running: key === id ? jobs.filter((j) => serverIdOf(j) === id && !j.handled && running.has(live(j))).length : Number(pool.activeJob !== null), stop: () => stopServer(id, pool.ref) });
    if (reaped.action === "stopped") log(`${key}: stopped the idle model server`);
    else if (reaped.action === "stop-failed") log(`${key}: could not stop the idle model server: ${reaped.reason}`, "warn");
    if (reaped.action === "stopped" && key !== id) delete pools[key];
  }
  writeJobs(jobs);
  writePulls(cfg, repos, poll.pulls, memory.discovered);
  try {
    pruneCaps(jobs);
  } catch (e) {
    note(poll, "caps", `not pruned, tried again next poll: ${message(e)}`, "warn");
  }
  try {
    pruneClosedClaims(jobs);
  } catch (e) {
    note(poll, "taken", `not pruned, tried again next poll: ${message(e)}`, "warn");
  }
  log(`GitHub calls this poll: ${calls.rest} REST, ${calls.unchanged} of them answered 304 (not counted by GitHub), ${calls.graphql} GraphQL`, "debug");
  return { cfg, repos, handled: poll.handled, unread: unread.filter((r) => repos.some(([repo]) => repo.toLowerCase() === r)), scopes: scopesNow(poll), machine: host.machine };
}
async function checkMachine(machine) {
  const cfg = loader([]);
  const engine = cfg.containerEngine;
  if (engine === null) {
    if (machine.incident) log("machine check: no containerEngine, the machine incident ends");
    machine.incident = null;
    return;
  }
  if (machine.incident && !machine.incident.reading.command.startsWith(`${engine} `)) {
    log(`machine check: containerEngine is ${engine} now, the machine incident ends`);
    machine.incident = null;
  }
  const run2 = (args) => execFileSync(requireProgram(engine), args, { encoding: "utf8", env: watcherEnv(), stdio: ["ignore", "pipe", "pipe"], timeout: 3e4, killSignal: "SIGKILL", windowsHide: true });
  const now = engine === "docker" ? dockerReadings(run2) : readings(run2, process.platform === "linux");
  for (const r of now) if (!r.ok) log(`machine check: ${r.check} failed (${r.value})`, "warn");
  const { incident, notification } = step(machine.incident, now);
  machine.incident = incident;
  if (incident && !incident.started && now.some((r) => r.check === ANSWERS && !r.ok)) {
    incident.started = true;
    const done = (e) => e ? log(`machine check: podman machine start failed: ${message(e)}`, "warn") : log("machine check: podman machine start ran");
    try {
      execFile(requireProgram("podman"), ["machine", "start"], { env: watcherEnv(), timeout: 5 * 6e4, killSignal: "SIGKILL", windowsHide: true }, done);
    } catch (e) {
      done(e);
    }
  }
  if (notification) await notify(notification, cfg.files.user, log, extensionNotify);
}
let probed = 0;
function guardFailures(now = Date.now()) {
  const noticed = readJson(join(DIR, "guard-noticed.json"), {});
  const found = [];
  if (now - probed >= HOUR) {
    probed = now;
    const problem = guardProblem();
    if (problem) found.push({ source: "probe", at: new Date(now).toISOString(), agent: "the watcher's plugin copy", cause: `its hook does not run: ${problem}` });
  }
  const kept = readJson(join(DIR, "guard-failure.json"), null);
  if (kept !== null) {
    if (typeof kept !== "object" || typeof kept["at"] !== "string") throw new Error("guard-failure.json holds no failure");
    const { at, agent, cause } = kept;
    if (!(Date.parse(at) <= Date.parse(noticed.kept?.at ?? ""))) found.push({ source: "kept", at, agent, cause });
  }
  const notices = [];
  for (const f of found) {
    const cause = escaped(String(f.cause).slice(0, 200)), last = noticed[f.source];
    if (cause === last?.cause && now - last.sent < 24 * HOUR) continue;
    const line = `the guard could not run on ${escaped(String(f.agent).slice(0, 40))} at ${escaped(f.at.slice(0, 40))} (${cause}): run cedarloom update, then cedarloom doctor`;
    log(`guard: ${line}`, "error");
    notices.push(`CedarLoom: ${line}.`);
    noticed[f.source] = { at: f.at, cause, sent: now };
  }
  if (notices.length) writeJson(join(DIR, "guard-noticed.json"), noticed);
  return notices;
}
async function heartbeat(userFile, failing) {
  const url = notifyUrl(userFile, "heartbeat", "heartbeat", log);
  if (!url) return;
  const why = await send(failing ? `${url.replace(/\/+$/, "")}/fail` : url, {}, "heartbeat", log);
  try {
    writeJson(HEARTBEAT, { at: (/* @__PURE__ */ new Date()).toISOString(), sent: why === null });
  } catch (e) {
    log(`heartbeat.json not written: ${message(e)}`, "warn");
  }
}
const lsofPaths = () => heldPaths(exec(requireProgram("lsof"), ["-n", "-P", "-w", "-F", "n"]));
const openPaths = (kept) => {
  try {
    return lsofPaths();
  } catch (e) {
    log(`cleanup: open files not read, ${kept} kept: ${message(e)}`, "warn");
    return void 0;
  }
};
const MIB = 2 ** 20;
const logRemovals = (at, out) => {
  for (const r of out.removed) log(`${at}: removed ${r.path} (${(r.bytes / MIB).toFixed(1)} MiB on disk)`);
  for (const f of out.failed) log(`${at}: ${f.path} not removed: ${f.why}`, "warn");
};
const scratchRoot = () => {
  const set = process.env["CLAUDE_CODE_TMPDIR"];
  return join(set && isAbsolute(set) ? set : process.platform === "darwin" ? "/tmp" : tmpdir(), `claude-${process.getuid?.()}`);
};
function cleanPlan() {
  const now = Date.now(), day = 24 * HOUR;
  const size = (path) => {
    if (!path) return null;
    try {
      return walk(path).bytes;
    } catch {
      return null;
    }
  };
  const dry = (name, id) => provider(name, "cleanup", id, "--dry-run");
  const date = (time) => new Date(time).toISOString().slice(0, 10);
  let open;
  try {
    open = lsofPaths();
  } catch {
    open = void 0;
  }
  const { jobs } = readJobs();
  const rows = [];
  for (const job of jobs.filter((j) => !j.continued)) {
    const row = (bytes, verdict, reason) => rows.push({ job: job.job, repo: job.repo, pr: job.pr ?? null, age: Math.floor((now - Date.parse(job.started)) / day), bytes, verdict, reason });
    try {
      if (!PROVIDERS.includes(job.sessionProvider)) {
        row(null, "keep", "not checked: an extension session provider");
        continue;
      }
      const { daysKept: days } = loader(["--repo", job.repo]);
      const s = provider(job.sessionProvider, "status", job.job);
      const bytes = size(s.worktree);
      const pr = job.pr === void 0 ? null : repositoryOf(job.repo).pullRequest(job.repo, job.pr);
      const why = job.pr === void 0 || job.closed ? retire(job, s.status, pr?.state ?? null, now, days) : null;
      if (why) {
        const out = dry(job.sessionProvider, job.job);
        const due = salvageDue(job, pr?.state ?? null, pr?.closedAt ?? null, now, days);
        if (out.wouldRemove) row(bytes, "remove", why);
        else if (due && out.salvage === true) row(bytes, "salvage", `${why}; ${out.reason}, saved to ${join(SALVAGE, job.job)} first`);
        else if (out.salvage === true && pr?.closedAt) row(bytes, "keep", `${out.reason}; salvaged from ${date(Date.parse(pr.closedAt) + days * day)}`);
        else row(bytes, "keep", [out.reason ?? "refused", ...typeof out.salvage === "string" && pr?.closedAt ? [out.salvage] : []].join("; "));
        continue;
      }
      const dependencies = s.worktree && finished(job, s.status) ? pruneDependencies(job, s.status, s.worktree, s.sandbox, s.repo, hookFreeGit(s.worktree), open ?? [], false).removed : [];
      const folders = `${dependencies.length} dependency folders, ${dependencies.reduce((sum, d) => sum + d.bytes, 0)} bytes`;
      if (dependencies.length) row(bytes, open ? "prune dependencies" : "keep", open ? folders : `${folders}, kept: no lsof to see the processes that hold them`);
      else row(bytes, "keep", pr && !job.closed ? `its pull request is ${pr.state.toLowerCase()}` : finished(job, s.status) ? `ended; it goes ${days} days after its start` : `the worker is ${s.status}`);
    } catch (e) {
      row(null, "keep", `not checked: ${message(e)}`);
    }
  }
  const { daysKept } = loader([]);
  const listed = new Set(jobs.map((j) => j.job));
  for (const name of UNLISTED_PROVIDERS) {
    for (const { job, dir, changed } of unlisted(join(DIR, "..", "session", name), listed)) {
      let last = now;
      const row = (verdict, reason) => rows.push({ job, repo: null, pr: null, age: Math.floor((now - last) / day), bytes: size(dir), verdict, reason });
      try {
        last = changed();
        if (now - last < unlistedKept(daysKept)) {
          row("keep", `no jobs.json record lists it; it goes ${daysKept} days after its last change`);
          continue;
        }
        const out = dry(name, job);
        row(out.wouldRemove ? "remove" : "keep", out.wouldRemove ? "no jobs.json record lists it" : out.reason ?? "refused");
      } catch (e) {
        row("keep", `not checked: ${message(e)}`);
      }
    }
  }
  return rows;
}
function cleanNow() {
  if (!lead(readJson(WATCHER, null))) throw new Error("the watcher is not running; it cleans up when it starts");
  writeFileSync(CLEAN_NOW, "", { mode: 384 });
  return { cleanup: "requested", ...wakeNow() };
}
function cleanup(watched2, daysKept, scripts, containerEngine) {
  log("cleanup started");
  const open = openPaths("dependency folders");
  const { jobs } = readJobs();
  const repos = new Map(watched2.map(([repo, path]) => [repo.toLowerCase(), [repo, path]]));
  for (const job of jobs) if (!repos.has(job.repo.toLowerCase())) repos.set(job.repo.toLowerCase(), [job.repo, void 0]);
  const clones2 = [];
  for (const [repo, path] of repos.values()) {
    const at = `cleanup ${repo}`;
    try {
      const { daysKept: days } = loader(["--repo", repo]);
      for (const job of jobs.filter((j) => sameRepo(j.repo, repo) && !j.continued)) {
        try {
          let s;
          try {
            s = provider(job.sessionProvider, "status", job.job);
          } catch (e) {
            if (job.handled && job.count === void 0 && (job.pr === void 0 || job.closed) && missingJob(e)) {
              jobs.splice(jobs.indexOf(job), 1);
              log(`${at}: worker ${job.job}: state gone, removed from jobs.json`);
              continue;
            }
            throw e;
          }
          const pr = job.pr === void 0 ? null : repositoryOf(repo).pullRequest(repo, job.pr);
          const why = job.pr === void 0 || job.closed ? retire(job, s.status, pr?.state ?? null, Date.now(), days) : null;
          if (why) {
            const salvage = PROVIDERS.includes(job.sessionProvider) && salvageDue(job, pr?.state ?? null, pr?.closedAt ?? null, Date.now(), days) ? ["--salvage", join(SALVAGE, job.job)] : [];
            const out = provider(job.sessionProvider, "cleanup", job.job, ...salvage);
            log(`${at}: worker ${job.job}: ${why}, ${cleaned(out)}`);
            if (out.removed) {
              jobs.splice(jobs.indexOf(job), 1);
              continue;
            }
          }
          if (open && s.worktree) logRemovals(`${at}: worker ${job.job}`, pruneDependencies(job, s.status, s.worktree, s.sandbox, s.repo, hookFreeGit(s.worktree), open));
        } catch (e) {
          log(`${at}: worker ${job.job}: ${message(e)}`, "warn");
        }
      }
      writeJobs(jobs);
    } catch (e) {
      log(`${at}: workers not checked: ${message(e)}`, "error");
    }
    try {
      const read = repoConfig(repo);
      if (!read) {
        log(`${at}: no commits yet, skipped`);
        continue;
      }
      const { base } = read;
      const clone = cloneOf(repo, path, false);
      if (clone === void 0) continue;
      clones2.push(clone);
      const git = hookFreeGit(clone);
      const prunable = git("worktree", "list", "--porcelain", "-z").split("\0\0").map((record) => record.split("\0")).filter((lines) => lines.some((l) => l.startsWith("prunable"))).map((lines) => lines[0]?.slice("worktree ".length));
      if (prunable.length) {
        git("worktree", "prune");
        log(`${at}: pruned worktrees ${prunable.join(", ")}`);
      }
      const mergedOf = (branch) => repositoryOf(repo).pullRequests(repo, { state: "merged", head: branch }).filter((pr) => pr.headRefName === branch && !pr.isCrossRepository && COMMIT.test(pr.headRefOid));
      try {
        const agents = cleanAgentWorktrees(hookFreeGit, clone, mergedOf, cwds);
        if (agents.removed.length) log(`${at}: removed agent worktrees ${agents.removed.join(", ")}`);
        for (const k of agents.kept) log(`${at}: kept agent worktree ${k.worktree}: ${k.why}`);
      } catch (e) {
        log(`${at}: agent worktrees not checked: ${message(e)}`, "warn");
      }
      const { deleted, kept } = cleanBranches(git, base, mergedOf);
      if (deleted.length) log(`${at}: deleted branches ${deleted.join("; ")}`);
      for (const k of kept) log(`${at}: kept branch ${k.branch}: ${k.why}`);
    } catch (e) {
      log(`${at}: ${message(e)}`, "warn");
    }
  }
  const listed = new Set(jobs.map((j) => j.job));
  for (const name of UNLISTED_PROVIDERS) {
    try {
      const { removed, kept } = cleanUnlisted(join(DIR, "..", "session", name), listed, Date.now(), daysKept, (id) => {
        const out = provider(name, "cleanup", id);
        if (out.removed && out.containers && (out.containers.removed.length || out.containers.kept.length)) log(`cleanup: ${name} job folder ${id}: ${cleaned(out)}`);
        return out;
      });
      if (removed.length) log(`cleanup: ${name} job folders no jobs.json record lists, removed: ${removed.join(", ")}`);
      for (const k of kept) log(`cleanup: ${name} job folder ${k.job}, which no jobs.json record lists, kept: ${k.why}`);
    } catch (e) {
      log(`cleanup: ${name} job folders not read: ${message(e)}`, "warn");
    }
  }
  try {
    const expired2 = expiredRuns(jobs, Date.now(), daysKept * HOUR * 24);
    for (const u of expired2.unreadable) log(`cleanup: run journal ${u.runId} unreadable, kept: ${u.error}`, "warn");
    const { removed, kept } = sweepRuns(expired2.runs);
    if (removed.length) log(`cleanup: run journals removed: ${removed.join(", ")}`);
    for (const k of kept) log(`cleanup: run journal ${k.run} kept: ${k.why}`, "warn");
  } catch (e) {
    log(`cleanup: run journals not read: ${message(e)}`, "warn");
  }
  try {
    const plain = join(DIR, "..", "session", "plain");
    const covered = new Set([...repos.values()].map(([repo, path]) => cloneDir(repo, path)).filter((dir) => existsSync(dir)).map((dir) => imageRepository(dir)));
    const roots = PROVIDERS.map((name) => join(DIR, "..", "session", name));
    const jobs2 = jobsAt(roots);
    const lines = removals(removeContainers(staleContainers(jobContainers(roots, void 0, (folder) => {
      const held = jobs2.jobsOf(folder);
      return held.length === 1 ? held[0]?.id : void 0;
    }), Date.now(), plain, jobs2, (id) => workerHost("plain").alive(id) === true), { watched: covered, engines: containerEngine === null ? [] : [containerEngine] }));
    if (lines.length) log(`cleanup: worker containers: ${lines.join("; ")}`);
  } catch (e) {
    log(`cleanup: worker containers: ${message(e)}`, "warn");
  }
  for (const engine of ["podman", "docker"]) {
    let path;
    try {
      path = requireProgram(engine);
    } catch {
      continue;
    }
    try {
      const names = exec(path, ["ps", "-a", "--filter", "status=exited", "--format", "{{.Names}}"]).split("\n").filter(Boolean);
      if (names.length) log(`cleanup: ${names.length} stopped ${engine} containers, not removed: ${names.join(", ")}`);
    } catch (e) {
      log(`cleanup: ${engine} containers not read: ${message(e)}`, "warn");
    }
  }
  const openNow = process.getuid && openPaths("session scratch folders");
  if (openNow) {
    try {
      logRemovals("cleanup: session scratch", sweepSessions(scratchRoot(), configDirs(), openNow, Date.now()));
    } catch (e) {
      log(`cleanup: session scratch: ${message(e)}`, "warn");
    }
  }
  for (const path of /* @__PURE__ */ new Set([DIR, ...clones2])) {
    try {
      const disk = statfsSync(path);
      if (disk.bavail * disk.bsize < DISK_FLOOR) log(`cleanup: low disk: ${(disk.bavail * disk.bsize / 2 ** 30).toFixed(1)} GiB free at ${path}, under ${DISK_FLOOR / 2 ** 30}`, "warn");
    } catch (e) {
      log(`cleanup: free disk at ${path} not read: ${message(e)}`, "warn");
    }
  }
  if (scripts) try {
    for (const line of exec(process.execPath, [MISHAP, "detect"]).split("\n").filter(Boolean)) log(`cleanup: mishap ${line}`);
  } catch (e) {
    log(`cleanup: mishaps not detected: ${message(e)}`, "warn");
  }
  log("cleanup done");
}
function alive() {
  const runs = (j) => {
    try {
      return workerHost(j.sessionProvider).alive(j.job) !== false;
    } catch {
      return false;
    }
  };
  try {
    const n = readJobs().jobs.filter((j) => !j.handled && !j.stopped && !j.ended && !j.limited && runs(j)).length;
    return `${n} worker${n === 1 ? "" : "s"} alive`;
  } catch (e) {
    return `workers alive not read: ${message(e)}`;
  }
}
function rateLimits() {
  try {
    const r = ownRepository().rateLimits();
    return { core: { ...r.core, reset: r.core.reset * 1e3 }, graphql: { ...r.graphql, reset: r.graphql.reset * 1e3 } };
  } catch {
    return null;
  }
}
const budgetsOf = (after) => [{ ...after.core, spent: calls.rest - calls.unchanged }, { ...after.graphql, spent: calls.graphql }];
function writePulls(cfg, repos, polled, discovered) {
  const watched2 = new Set(repos.map(([repo]) => repo.toLowerCase()));
  let prevRepos = {};
  let prevPulls = {};
  try {
    const doc = readJson(PULLS, null);
    if (doc && typeof doc === "object" && !Array.isArray(doc)) {
      const r = doc["repos"];
      const p = doc["pulls"];
      if (r && typeof r === "object" && !Array.isArray(r)) prevRepos = r;
      if (p && typeof p === "object" && !Array.isArray(p)) prevPulls = p;
    }
  } catch {
  }
  const nextRepos = {};
  const nextPulls = {};
  for (const [repo, entry] of Object.entries(prevRepos)) {
    const lower = repo.toLowerCase();
    if (!watched2.has(lower) || polled.has(lower)) continue;
    nextRepos[repo] = entry;
  }
  for (const [k, pr] of Object.entries(prevPulls)) {
    const split = k.lastIndexOf("#");
    const lower = split > 0 ? k.slice(0, split).toLowerCase() : "";
    if (!watched2.has(lower) || polled.has(lower)) continue;
    nextPulls[k] = pr;
  }
  for (const entry of polled.values()) {
    const { repo, prs, ...meta } = entry;
    nextRepos[repo] = meta;
    for (const pr of prs) nextPulls[`${repo}#${pr.number}`] = pr;
  }
  const recorded = new Set(Object.keys(nextRepos).map((r) => r.toLowerCase()));
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const owners = {};
  for (const owner of Object.keys(cfg.watch.owners)) {
    const lower = owner.toLowerCase();
    if (cfg.watch.owners[owner]?.enabled !== false && discovered.has(lower) && repos.every(([r]) => r.split("/")[0]?.toLowerCase() !== lower || recorded.has(r.toLowerCase()))) owners[owner] = now;
  }
  try {
    writeJson(PULLS, { owners, repos: nextRepos, pulls: nextPulls });
  } catch (e) {
    log(`pulls.json not written: ${message(e)}`, "error");
  }
}
const writeNotes = () => {
  try {
    writeJson(NOTES, [...notes.values()]);
  } catch (e) {
    log(`notes.json not written: ${message(e)}`, "error");
  }
};
const END_REASONS = ["restart", "update"];
const isTargetProc = (v) => Boolean(v && typeof v === "object" && !Array.isArray(v) && typeof v.pid === "number" && typeof v.started === "string");
const isStopIntent = (v) => Boolean(v && typeof v === "object" && !Array.isArray(v) && PLANNED_REASONS.includes(String(v.reason)) && Array.isArray(v.targets) && v.targets.every(isTargetProc));
const matchesTargets = (intent, targets) => intent.targets.some((t) => targets.some((s) => s.pid === t.pid && s.started === t.started));
const hasLiveStopIntent = () => {
  try {
    const doc = readJson(STOP_REASON, null);
    return isStopIntent(doc) && doc.targets.some((t) => isUp(t));
  } catch {
    return false;
  }
};
const readStopIntent = (targets) => {
  try {
    const doc = readJson(STOP_REASON, null);
    return isStopIntent(doc) && matchesTargets(doc, targets) ? doc : null;
  } catch {
    return null;
  }
};
const writeStopIntent = (reason, targets) => {
  try {
    writeJson(STOP_REASON, { reason, targets, at: (/* @__PURE__ */ new Date()).toISOString() });
  } catch (e) {
    console.error(`stop-reason.json not written: ${message(e)}`);
  }
};
const clearStopIntent = (targets) => {
  try {
    if (!readStopIntent(targets)) return;
    unlinkSync(STOP_REASON);
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
};
const takeStopIntent = (targets) => {
  const intent = readStopIntent(targets);
  if (!intent) return null;
  try {
    unlinkSync(STOP_REASON);
  } catch {
  }
  return intent.reason;
};
async function run(level) {
  logAt(level);
  const [named = "", supAt = ""] = (process.env[SUPERVISOR] ?? "").split(" ");
  const sup = Number(named);
  const self = { pid: process.pid, started: startTime(process.pid) ?? "", at: (/* @__PURE__ */ new Date()).toISOString(), level, ...sup === process.ppid ? { supervisor: { pid: sup, started: startTime(sup) ?? "", at: supAt } } : {} };
  const selfTargets = [{ pid: process.pid, started: self.started ?? "" }, ...self.supervisor ? [{ pid: self.supervisor.pid, started: self.supervisor.started }] : []];
  try {
    const existing = readJson(STOP_REASON, null);
    if (existing !== null && (!isStopIntent(existing) || !matchesTargets(existing, selfTargets) && !existing.targets.some((t) => isUp(t)))) unlinkSync(STOP_REASON);
  } catch {
  }
  let ended2 = false;
  const end2 = (why) => {
    if (ended2) return;
    ended2 = true;
    const line = log(`ended: ${why} after ${took(process.uptime() * 1e3)}, ${alive()}`, "error");
    try {
      writeJson(WATCHER, { ...self, ended: line });
    } catch {
    }
  };
  process.on("exit", (code) => end2(`exit code ${code}`));
  process.on("uncaughtExceptionMonitor", (e, origin) => end2(`${origin === "unhandledRejection" ? "unhandled rejection" : "uncaught exception"}: ${message(e instanceof Error ? e : new Error(String(e)))}`));
  for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(signal, () => {
    const planned = signal === "SIGTERM" ? takeStopIntent(selfTargets) : null;
    end2(planned ? `planned (${planned})` : `signal ${signal}`);
    process.exit(0);
  });
  const wake = waker();
  const probe = prober((repo, numbers) => repositoryOf(repo).pullRequestDigest(repo, numbers), (line) => log(line, "warn"), budget.paused);
  const memory = { scoped: /* @__PURE__ */ new Map(), seen: /* @__PURE__ */ new Map(), green: /* @__PURE__ */ new Map(), labelled: /* @__PURE__ */ new Set(), alerted: /* @__PURE__ */ new Map(), issuesRead: /* @__PURE__ */ new Map(), discovered: /* @__PURE__ */ new Map(), unanswered: /* @__PURE__ */ new Map(), readyLabelled: /* @__PURE__ */ new Set(), labelers: /* @__PURE__ */ new Map(), retried: /* @__PURE__ */ new Map(), red: /* @__PURE__ */ new Map(), empty: /* @__PURE__ */ new Set(), reviewsAsked: /* @__PURE__ */ new Map(), prFiles: /* @__PURE__ */ new Map(), readyWaits: /* @__PURE__ */ new Map(), refused: /* @__PURE__ */ new Map(), sessionSeen: /* @__PURE__ */ new Map(), machine: { incident: null } };
  const last = readJson(WATCHER, null)?.polled;
  const polled = Date.parse(last ?? "");
  if (last !== void 0 && !Number.isNaN(polled)) {
    memory.polled = polled;
    self.polled = last;
  }
  process.on("SIGUSR1", () => {
    memory.asked = true;
    wake.hint();
  });
  try {
    writeJson(WATCHER, self);
  } catch (e) {
    log(`watcher.json not written: ${message(e)}`, "error");
  }
  writeNotes();
  log("started", "error");
  let pollDone = false;
  let pollBegan = Date.now();
  const pollEnded = (failed = false) => {
    pollDone = true;
    try {
      if (!failed) {
        const before = readJson(POLL_STATE, null);
        writeJson(POLL_STATE, { at: (/* @__PURE__ */ new Date()).toISOString(), ms: Date.now() - pollBegan, red: Object.fromEntries([...memory.red].flatMap(([repo, r]) => r.since === void 0 ? [] : [[repo, { oid: r.oid, since: before?.red?.[repo]?.oid === r.oid ? before.red[repo].since : new Date(r.since).toISOString() }]])) });
      }
    } catch (e) {
      log(`poll.json not written: ${message(e)}`, "error");
    }
    self.polled = (/* @__PURE__ */ new Date()).toISOString();
    try {
      writeJson(WATCHER, self);
    } catch (e) {
      log(`watcher.json not written: ${message(e)}`, "error");
    }
    writeNotes();
  };
  for (; ; ) {
    pollDone = false;
    pollBegan = Date.now();
    try {
      try {
        await checkMachine(memory.machine);
      } catch (e) {
        log(`machine check failed: ${message(e)}`, "error");
      }
      const { cfg, repos, handled, unread, scopes, machine } = cycle(memory);
      self.scopes = scopes;
      self.machine = machine;
      pollEnded();
      probe.watch(handled, unread);
      await advanceFlowRuns({ ...flowHooks, untrusted: (run2) => unsandboxed(readJobs().jobs, run2.startedAt ?? "") }, (line) => log(line, "warn"));
      let asked = false;
      try {
        unlinkSync(CLEAN_NOW);
        asked = true;
      } catch (e) {
        if (e.code !== "ENOENT") log(`cleanup: ${CLEAN_NOW} not read: ${message(e)}`, "warn");
      }
      if (asked || memory.cleaned === void 0 || Date.now() >= nextCleanup(memory.cleaned, cfg.watch.cleanupTime)) {
        memory.cleaned = Date.now();
        try {
          cleanup(repos, cfg.daysKept, cfg.monitor.scripts, cfg.containerEngine);
        } catch (e) {
          log(`cleanup failed: ${message(e)}`, "error");
        }
        if (cfg.monitor.issues) try {
          log(`health notices: ${fileHealthIssues(cfg, memory)}`);
        } catch (e) {
          log(`health notices not filed: ${message(e)}`, "warn");
        }
        try {
          const gone2 = retain(DIR, join(DIR, ".."), new Date(Date.now() - cfg.watch.logDays * 24 * HOUR).toISOString());
          if (gone2.length) log(`cleanup: older than watch.logDays: ${gone2.join(", ")}`);
        } catch (e) {
          log(`cleanup: records older than watch.logDays not deleted: ${message(e)}`, "warn");
        }
      }
      try {
        rotate(DIR);
      } catch (e) {
        log(`watcher.log not rotated: ${message(e)}`, "warn");
      }
      try {
        pending.push(...actionNotices());
      } catch (e) {
        log(`action log: new kinds not noticed: ${message(e)}`, "warn");
      }
      try {
        pending.push(...guardFailures());
      } catch (e) {
        log(`guard check: ${message(e)}`, "warn");
      }
      await sendNotices(cfg.files.user);
      await heartbeat(cfg.files.user, memory.machine.incident !== null);
      try {
        await refreshViews(process.env, Date.now(), (line) => log(line, "warn"), Date.now() + 6e4);
      } catch (e) {
        log(`extension views not refreshed: ${message(e)}`, "warn");
      }
      log(`poll done: ${repos.length} repositories`, "debug");
    } catch (e) {
      const file = configFileOf(message(e));
      if (file) {
        if (!refusedBy.has(file)) refusedBy.set(file, /* @__PURE__ */ new Set());
        note(memory, file, message(e).slice(file.length + 2), "error", "owner");
      } else log(`poll failed: ${message(e)}`, "error");
    }
    if (!pollDone) pollEnded(true);
    keepPoll(RESOURCES, () => resources([]), (line) => log(line, "warn"));
    const after = rateLimits();
    const wait2 = after ? pace(budgetsOf(after), Date.now()) : POLL;
    if (after) log(`GitHub budget: core ${after.core.remaining} of ${after.core.limit} left, GraphQL ${after.graphql.remaining} of ${after.graphql.limit}`, "debug");
    if (after && wait2 > POLL && budget.hold(Date.now() + wait2)) log(`GitHub budget short: no GitHub call for ${Math.ceil(wait2 / 6e4)} minutes, core ${after.core.remaining} of ${after.core.limit} left until ${new Date(after.core.reset).toISOString()}, GraphQL ${after.graphql.remaining} of ${after.graphql.limit} until ${new Date(after.graphql.reset).toISOString()}`, "warn");
    await wake.sleep(POLL, HINT_GAP, probe.changed);
  }
}
const SUPERVISOR = "CEDARLOOM_SUPERVISOR";
async function superviseWatcher(level) {
  logAt(level);
  const at = (/* @__PURE__ */ new Date()).toISOString();
  process.env[SUPERVISOR] = `${process.pid} ${at}`;
  let ended2 = false;
  const end2 = (why) => {
    if (ended2) return;
    ended2 = true;
    log(`supervisor ended: ${why} after ${took(process.uptime() * 1e3)}, ${alive()}`, "error");
  };
  process.on("exit", (code) => end2(`exit code ${code}`));
  const selfProc = { pid: process.pid, started: startTime(process.pid) ?? "" };
  let stopped = false;
  let stop2 = () => {
    stopped = true;
  };
  for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(signal, () => {
    if (signal === "SIGTERM" && process.env["CEDARLOOM_SERVICE"] && !hasLiveStopIntent()) writeStopIntent("shutdown", [selfProc]);
    end2(`signal ${signal}`);
    stop2();
  });
  const before = readJson(WATCHER, null);
  const left = isUp(before) ? before : null;
  const record = () => {
    const w = readJson(WATCHER, null);
    const kept = left && isUp(left) ? { pid: left.pid, started: left.started, ...left.level === void 0 ? {} : { level: left.level } } : {};
    writeJson(WATCHER, { ...w?.polled === void 0 ? {} : { polled: w.polled }, level, ...kept, supervisor: { ...selfProc, at } });
  };
  record();
  try {
    if (left) {
      const leftTarget = { pid: left.pid, started: left.started };
      log(`supervisor: the watcher ${left.pid} of an ended supervisor runs; it ends after its poll, then this supervisor starts the watcher`, "error");
      writeStopIntent("handover", [leftTarget]);
      try {
        process.kill(left.pid, "SIGTERM");
      } catch (e) {
        if (e.code !== "ESRCH") throw e;
      }
      while (!stopped && isUp(left)) await new Promise((resolve2) => setTimeout(resolve2, 1e3));
      if (!isUp(left)) clearStopIntent([leftTarget]);
      if (stopped) return;
      record();
    }
    const s = supervise(process.execPath, [SELF, "run", level], (line) => log(line, "error"), void 0, () => `, ${alive()}`);
    stop2 = s.stop;
    const gaveUp = await s.done;
    if (gaveUp) try {
      writeJson(WATCHER, { ...readJson(WATCHER, {}), ended: stamp("error", escaped(gaveUp)) });
    } catch {
    }
  } finally {
    if (!left || !isUp(left)) clearStopIntent([selfProc]);
  }
}
const UNATTENDED_MODES = ["auto", "dontAsk", "bypassPermissions"];
function start(debug) {
  const { watch, sandbox, workerPermissionMode } = loader([]);
  const warning = sandbox === "none" && UNATTENDED_MODES.includes(workerPermissionMode) ? { warning: `warning: sandbox is none and workerPermissionMode is ${workerPermissionMode}: unattended workers reach your whole account (home folder, SSH keys, other repositories)` } : {};
  for (const dir of [DIR, CLONES]) mkdirSync(dir, { recursive: true, mode: 448 });
  chmodSync(join(DIR, ".."), 448);
  chmodSync(CLONES, 448);
  const w = readJson(WATCHER, null);
  const running = lead(w);
  if (running) throw new Error(`a watcher runs already (process ${running.pid})`);
  const log2 = join(DIR, "watcher.log");
  const level = debug ? "debug" : watch.logLevel;
  const service = manager();
  if (service.kind) return { ...load(service.kind, [process.execPath, SELF, "supervise", level], DIR, log2), log: log2, ...warning };
  const out = openSync(log2, "a");
  const env = { ...process.env };
  delete env["ORCA_PROVIDER_TREE"];
  const child = spawn(process.execPath, [SELF, "supervise", level], { cwd: DIR, env, detached: true, stdio: ["ignore", out, out], windowsHide: true });
  child.on("error", () => {
  });
  closeSync(out);
  if (child.pid === void 0) throw new Error("the watcher did not start");
  child.unref();
  const pause = new Int32Array(new SharedArrayBuffer(4));
  const named = () => readJson(WATCHER, null)?.supervisor?.pid === child.pid;
  for (const end2 = Date.now() + START_WAIT; !named() && Date.now() < end2; ) Atomics.wait(pause, 0, 0, 100);
  if (!named()) throw new Error(`the watcher did not start: its supervisor ${child.pid} wrote no watcher.json within ${START_WAIT / 1e3} s; see ${log2}`);
  return { pid: child.pid, log: log2, note: service.note, ...warning };
}
function endWatcher(kill, reason) {
  let service;
  const unloaded = () => {
    try {
      unload(DIR);
    } catch (e) {
      service = `not unloaded: ${message(e)}`;
      process.exitCode = 1;
    }
  };
  const ended2 = (watcher) => ({ watcher, ...service === void 0 ? {} : { service } });
  const w = readJson(WATCHER, null);
  const first = lead(w);
  if (!w || !first) {
    unloaded();
    return ended2("not running");
  }
  const targets = [w.supervisor, w].filter((p) => isUp(p)).map(({ pid, started }) => ({ pid, started }));
  writeStopIntent(reason, targets);
  const signal = (pid, name) => {
    try {
      process.kill(pid, name);
    } catch (e) {
      if (e.code !== "ESRCH") throw e;
    }
  };
  signal(first.pid, "SIGTERM");
  const pause = new Int32Array(new SharedArrayBuffer(4));
  for (const end2 = Date.now() + STOP_WAIT; lead(w) && Date.now() < end2; ) Atomics.wait(pause, 0, 0, 1e3);
  unloaded();
  if (!lead(w)) {
    clearStopIntent(targets);
    return ended2("stopped");
  }
  if (!kill) return ended2("ending");
  const current = readJson(WATCHER, null);
  const aliveWatcher = isUp(current) ? current : isUp(w) ? w : null;
  for (const p of [w.supervisor, w, current]) if (isUp(p)) signal(p.pid, "SIGKILL");
  try {
    signalGroup((w.supervisor ?? first).pid, "SIGTERM");
  } catch {
  }
  clearStopIntent(targets);
  if (aliveWatcher) {
    const elapsed = aliveWatcher.at ? Math.max(0, Date.now() - Date.parse(aliveWatcher.at)) : 0;
    const line = stamp("error", escaped(`ended: planned (${reason}) after ${took(elapsed)}, ${alive()}`));
    if ((current ?? w).level !== "off") try {
      appendFileSync(join(DIR, "watcher.log"), `${line}
`);
    } catch {
    }
    try {
      writeJson(WATCHER, { ...current ?? w, ended: line });
    } catch {
    }
  }
  return ended2("stopped");
}
function end() {
  const raw = process.env["CEDARLOOM_END_REASON"];
  if (raw !== void 0 && !END_REASONS.includes(raw)) throw new Error(`CEDARLOOM_END_REASON takes ${END_REASONS.join(" or ")}, not ${raw}`);
  const out = endWatcher(false, raw ?? "restart");
  if (out.watcher === "ending") process.exitCode = 1;
  return out;
}
function stop() {
  const { watcher, service } = endWatcher(true, "stop");
  const notStopped = [];
  const { jobs } = readJobs();
  const stopOne = (job) => {
    try {
      const out = provider(job.sessionProvider, "stop", job.job);
      if (!markStopped(job, out) && out.stopped === false && !job.stopped && !job.outOfTime) {
        job.ended = true;
        delete job.paused;
        endWaits(job, Date.now());
      }
      return { ...job, ...out };
    } catch (e) {
      let said;
      try {
        said = JSON.parse(e.stdout ?? "").reason;
      } catch {
      }
      const text = typeof said === "string" && said ? escaped(said) : message(e);
      notStopped.push({ job: job.job, repo: job.repo, ...job.pr === void 0 ? {} : { pr: job.pr }, message: text });
      return { ...job, error: text };
    }
  };
  const takes = readActiveTakes((line) => console.error(line));
  for (const run2 of takes.runs) {
    const job = jobs.find((j) => j.job === run2.jobId);
    if (!job || run2.status !== "open" || !run2.claim.active || run2.claim.state !== "taking") continue;
    try {
      stopForTake(job, run2.claim.generation);
    } catch (e) {
      notStopped.push({ job: job.job, repo: job.repo, ...job.pr === void 0 ? {} : { pr: job.pr }, message: message(e) });
    }
  }
  const kept = jobs.filter((j) => !j.handled && takenOf(takes, j, jobs) !== null);
  const active = jobs.filter((j) => !j.handled && !kept.includes(j));
  const workers = active.map(stopOne);
  if (active.length) writeJobs(jobs);
  let servers = {};
  try {
    servers = loader([]).modelServers;
  } catch (e) {
    notStopped.push({ job: "model servers", repo: "extensions", message: `the user config was not read, so only the model servers this watcher started were stopped: ${message(e)}` });
  }
  const known = [{ id: "colab", ref: null }, ...Object.entries(servers).map(([id, ref]) => ({ id, ref })), ...serversUp()];
  for (const [i, { id, ref }] of known.entries()) {
    if (known.findIndex((k) => k.id === id && k.ref === ref) !== i) continue;
    const res = stopServer(id, ref);
    if (!res.ok) notStopped.push({ job: `${id} model server`, repo: ref ?? id, message: res.reason });
  }
  if (notStopped.length) process.exitCode = 1;
  const leftover = stopLeftover("cedarloom stop");
  return { watcher, ...service === void 0 ? {} : { service }, workers, notStopped, kept: kept.map((j) => ({ job: j.job, repo: j.repo, ...j.pr === void 0 ? {} : { pr: j.pr } })), ...leftover ? { leftover } : {} };
}
function resources(self) {
  const w = readJson(WATCHER, null);
  const jobs = readJson(JOBS, []).filter((j) => !j.handled).map((j) => ({ job: j.job, repo: j.repo, number: j.pr ?? j.issue ?? null, agent: j.agent ?? null, model: j.model ?? null, started: j.started, worktree: j.worktree ?? null }));
  return readResources({ jobs, supervisor: isUp(w?.supervisor) ? w.supervisor.pid : null, run: isUp(w) ? w.pid : null, plugin: fileURLToPath(new URL("..", import.meta.url)), self, folder: DIR });
}
function status() {
  const w = readJson(WATCHER, null);
  const ended2 = w ? w.ended ?? null : void 0;
  const running = lead(w);
  const log2 = join(DIR, "watcher.log");
  let text = "";
  const week = new Date(Date.now() - 7 * 24 * HOUR).toISOString();
  const since = running?.at !== void 0 && running.at < week ? running.at : week;
  try {
    text = readLog(DIR, since);
  } catch (e) {
    process.exitCode = 1;
    console.error(`warning: ${log2} not read, no runs: ${message(e)}`);
  }
  const sup = w?.supervisor;
  let atNever = false;
  try {
    atNever = loader(["--repository", "-"], "{}").needsHuman === "never";
  } catch (e) {
    process.exitCode = 1;
    console.error(`warning: config not read, no needsHuman: ${message(e)}`);
  }
  const machine = w?.machine ?? readMachine();
  return {
    running: running !== null,
    ...running ? { pid: running.pid } : {},
    ...ended2 === void 0 || running ? {} : { ended: ended2 },
    polled: w?.polled ?? null,
    scopes: w?.scopes ?? [],
    machine,
    log: log2,
    started: isUp(w) ? w.at ?? null : null,
    supervisor: isUp(sup) ? { pid: sup.pid, started: sup.at ?? null } : null,
    runs: runsOf(text, Date.now(), isUp(w) && w.level !== "off"),
    ...atNever ? { needsHuman: "never" } : {}
  };
}
function logs(args) {
  const { values } = parseArgs({ args, options: { since: { type: "string" }, level: { type: "string" }, lines: { type: "string", short: "n" } } });
  const { level = "debug", lines } = values;
  if (level === "off" || !LEVELS.includes(level)) throw new Error(`--level takes error, warn, info or debug, not ${level}`);
  if (lines !== void 0 && !/^\d{1,9}$/.test(lines)) throw new Error(`-n takes a count of lines, not ${lines}`);
  const file = join(DIR, "watcher.log");
  const since = values.since === void 0 ? null : sinceOf(values.since);
  const text = readLog(DIR, since);
  return { file, bytes: statSync(file, { throwIfNoEntry: false })?.size ?? 0, level: readJson(WATCHER, null)?.level ?? null, lines: logLines(text, { since, level, n: lines === void 0 ? Infinity : Number(lines) }) };
}
function metricsOf(job, caps, jobs, on) {
  const cap = applied(capOf(caps, job, jobs), job.caps ?? {}, on);
  if (job.capped !== void 0) cap[job.capped.metric] = job.capped.cap;
  return Object.fromEntries(on.map((m) => [m, { used: job.used?.[m] ?? null, cap: cap[m] ?? null }]));
}
function metricsOn() {
  try {
    return onOf(loader([]).caps);
  } catch (e) {
    console.error(`config not read, the default usage metrics apply: ${message(e)}`);
    return onOf(DEFAULT_CAPS);
  }
}
function list() {
  const { jobs } = readJobs();
  const now = Date.now();
  const caps = readCaps((line) => console.error(line));
  const takes = readActiveTakes((line) => console.error(line));
  const on = metricsOn();
  return jobs.filter((j) => !j.handled).map((j) => ({
    job: j.job,
    sessionProvider: j.sessionProvider,
    repo: j.repo,
    branch: j.branch,
    started: j.started,
    ...j.pr === void 0 ? {} : { pr: j.pr },
    ...j.followUp ? { followUp: true } : {},
    ...j.issue === void 0 ? {} : { issue: j.issue },
    ...j.schedule ? { schedule: j.schedule } : {},
    status: takenOf(takes, j, jobs) !== null ? "taken" : j.stopped ? "stopped" : j.waitedOut ? "waited out" : j.outOfTime ? j.capped ? "capped" : j.stalled ? "stalled" : "out of time" : j.ended ? "ended" : j.paused ? "paused" : waitsOn(j, "owner") ? "needs-you" : "running",
    metrics: metricsOf(j, caps, jobs, on),
    ...timesOf(j, now),
    lastProgress: j.lastProgress ?? null,
    worktree: j.worktree ?? null,
    session: j.session ?? null
  }));
}
function capCommand(target, value) {
  const entry = entryOf(target);
  if (!entry || !VALUE.test(value)) throw new Error(`usage: cedarloom.mjs ${CAP_USAGE}`);
  const key = `${entry.tracker.toLowerCase()}#${entry.n}`;
  const { jobs } = readJobs();
  const mine = jobs.filter((j) => !j.closed && keysOf(j, jobs).includes(key));
  const job = mine.findLast((j) => !j.handled) ?? mine.at(-1);
  if (!job) throw new Error(`${target}: no job of the watcher works on it`);
  const on = metricsOn();
  const cap = edited(CAPS, () => {
    let caps = {};
    try {
      caps = parseCaps(readFileSync(CAPS, "utf8"));
    } catch (e) {
      if (e.code !== "ENOENT") throw new Error(`${CAPS}: not read, fix or remove it first: ${message(e)}`);
    }
    if (!on.length) throw new Error(`${target}: no usage metric is on in the user config's caps`);
    if (!["x2", "unlimited"].includes(value) && !on.includes("tokens")) throw new Error(`${target}: tokens is off in the user config's caps; give x2 or unlimited`);
    if (!["x2", "unlimited"].includes(value) && job.capped !== void 0 && job.capped.metric !== "tokens") throw new Error(`${target}: its job ${job.job} stopped past its ${NAMES[job.capped.metric]} cap, which a number does not raise; give x2 or unlimited`);
    const now = Object.fromEntries(Object.entries(metricsOf(job, caps, jobs, on)).flatMap(([m, u]) => u.cap === null ? [] : [[m, u.cap]]));
    const set = nextCap(value, now, (/* @__PURE__ */ new Date()).toISOString(), capOf(caps, job, jobs));
    const cap2 = applied(set, job.caps ?? {}, on);
    const under = job.handled || job.outOfTime ? void 0 : on.find((m) => cap2[m] !== void 0 && job.used?.[m] !== void 0 && cap2[m] <= job.used[m]);
    if (under !== void 0) throw new Error(`${target}: a cap of ${cap2[under]} ${NAMES[under]} is at or under the ${job.used?.[under]} its job ${job.job} used by the last poll`);
    writeJson(CAPS, { ...caps, [key]: set });
    return cap2;
  });
  const out = { task: key, job: job.job, metrics: Object.fromEntries(on.map((m) => [m, { used: job.used?.[m] ?? null, cap: cap[m] ?? null }])) };
  if (job.capped === void 0 || job.pr === void 0) return out;
  if (!job.handled) return { ...out, needsOwner: `not removed: the watcher still ends the stopped job; once its ${labelsOf(job.repo).needsHuman} is on, remove it yourself` };
  try {
    const self = ownRepository().login();
    const last = labelTimes(job.repo, job.pr);
    if (!capStopped(texts(job.repo, job.pr), self, { labelled: last("labeled", labelsOf(job.repo).needsHuman), unlabelled: last("unlabeled", labelsOf(job.repo).needsHuman) }, job.started)) return { ...out, needsOwner: "kept: it is off, or a reason other than the cap stop set it" };
    unlabel(job.repo, job.pr, "pull request");
    return { ...out, needsOwner: "removed" };
  } catch (e) {
    process.exitCode = 1;
    return { ...out, needsOwner: `not removed: ${message(e)}` };
  }
}
function takeCommand(target) {
  const [, repo = "", n = ""] = ENTRY.exec(target) ?? [];
  if (!repo) throw new Error(`usage: cedarloom.mjs ${TAKE_USAGE}`);
  const key = `${repo.toLowerCase()}#${n}`;
  const took2 = edited(JOBS, () => {
    const { jobs } = readJobs();
    const mine = jobs.filter((j) => !j.closed && keysOf(j, jobs).includes(key));
    const keys = [.../* @__PURE__ */ new Set([key, ...mine.flatMap((j) => keysOf(j, jobs))])];
    const { claims, unreadable } = takeClaims();
    if (unreadable.length > 0) {
      throw new Error(`runs/${unreadable.map((u) => u.runId).join(", ")}: unreadable run journal, fix or remove it first`);
    }
    const held = keys.filter((k) => Object.hasOwn(claims, k));
    const job = mine.findLast((j) => !j.handled && !j.stopped && !j.outOfTime && !j.waitedOut && !j.limited && !j.ended && !j.regenerate);
    if (!job) throw new Error(`${target}: no running job of the watcher works on it`);
    if (held.length) throw new Error(`${target}: already taken, as ${held.join(", ")}`);
    const ev = acquireClaim(claimRun(job.job), {
      holder: "owner",
      taskKeys: keys,
      repo: job.repo,
      ...job.issue !== void 0 ? { issue: job.issue } : {},
      ...job.pr !== void 0 ? { pr: job.pr } : {},
      branch: job.branch,
      jobId: job.job
    });
    return { job, generation: ev.generation };
  });
  let s;
  try {
    s = stopForTake(took2.job, took2.generation);
  } catch (e) {
    throw new Error(`${target}: taking, worker ${took2.job.job} not stopped: ${message(e)}; the watcher stops it at its next poll`);
  }
  const session = linkOf(s ? s.session : took2.job.session);
  return { task: key, job: took2.job.job, state: "taken", worktree: took2.job.worktree ?? s?.worktree ?? null, generation: took2.generation, session };
}
function takenRuns(target, key) {
  const { jobs } = readJobs();
  const keys = [.../* @__PURE__ */ new Set([key, ...jobs.filter((j) => !j.closed && keysOf(j, jobs).includes(key)).flatMap((j) => keysOf(j, jobs))])];
  const { runs, unreadable } = takeClaims();
  if (unreadable.length > 0) throw new Error(`runs/${unreadable.map((u) => u.runId).join(", ")}: unreadable run journal, fix or remove it first`);
  const taken = runs.filter((r) => r.status === "open" && r.claim.active && effectiveClaimKeys(r).some((k) => keys.includes(k)));
  if (!taken.length) throw new Error(`${target}: not taken`);
  return { jobs, runs: taken };
}
function worktreeGit(job, worktree) {
  if (!lstatSync(worktree).isDirectory()) throw new Error(`its worktree ${worktree} is no folder`);
  const top = realpathSync.native(worktree);
  const own = join(top, ".git");
  const git = hookFreeGit(top);
  const at = (...args) => realpathSync.native(git("rev-parse", "--path-format=absolute", ...args).trim());
  if (at("--show-toplevel") !== top) throw new Error(`its git config moves its work tree elsewhere (core.worktree)`);
  const dir = at("--git-dir"), common = at("--git-common-dir");
  const linked = () => {
    try {
      const clone = realpathSync.native(hookFreeGit(cloneDir(job.repo, watchEntries(loader([]).watch).get(job.repo.toLowerCase())?.[1]))("rev-parse", "--path-format=absolute", "--git-common-dir").trim());
      return common === clone && dirname(dir) === join(clone, "worktrees") && realpathSync.native(resolvePath(dir, readFileSync(join(dir, "gitdir"), "utf8").trim())) === own;
    } catch {
      return false;
    }
  };
  if (!(dir === own && common === own) && !linked()) throw new Error(`its git folder ${dir} is neither its own .git folder nor a worktree of the repository's clone`);
  return hookFreeGit(top, void 0, void 0, { GIT_DIR: dir, GIT_WORK_TREE: top });
}
const HANDBACK_LOCK = join(DIR, "handback.lock");
const handbackCommand = (args) => withLock(HANDBACK_LOCK, () => handBack(args), TAKE_STOP_WAIT);
function handBack(args) {
  const { values, positionals } = parseArgs({ args, options: { push: { type: "boolean" }, discard: { type: "boolean" }, stage: { type: "string" }, summary: { type: "string" } }, allowPositionals: true, strict: true });
  const [target = ""] = positionals;
  const [, repo = "", n = ""] = ENTRY.exec(target) ?? [];
  if (!repo || positionals.length !== 1 || values.push && values.discard || values.stage !== void 0 && !isStage(values.stage)) throw new Error(`usage: cedarloom.mjs ${HANDBACK_USAGE}`);
  const stage = values.stage;
  if (values.summary !== void 0) checkSummary(values.summary);
  const key = `${repo.toLowerCase()}#${n}`;
  let moved = null;
  const held = values.push || values.discard || stage !== void 0 ? takenRuns(target, key) : null;
  if (held?.runs.some((r) => r.claim.state !== "taken")) throw new Error(`${target}: its worker's stop is not confirmed yet (taking), the watcher stops it at its next poll: nothing pushed, reset or handed back`);
  if (held && stage === "build") {
    const job = held.jobs.findLast((j) => held.runs.some((r) => r.jobId === j.job));
    if (!job?.agent || !capabilitiesOf(job.sessionProvider, job.agent).limit) throw new Error(`${target}: --stage build continues the worker, which ${job ? `its session provider ${escaped(job.sessionProvider)} cannot` : "a job that left jobs.json cannot"}: nothing handed back`);
  }
  if (held && (values.push || values.discard)) {
    const { jobs, runs } = held;
    const job = jobs.findLast((j) => runs.some((r) => r.jobId === j.job));
    if (!job) throw new Error(`${target}: the job it took has left jobs.json, so its worktree is not known: nothing pushed or reset`);
    let worktree = job.worktree;
    if (!worktree) try {
      worktree = provider(job.sessionProvider, "status", job.job).worktree;
    } catch (e) {
      if (!missingJob(e)) throw e;
    }
    if (!worktree) throw new Error(`${target}: its session provider names no worktree for job ${job.job}: nothing pushed or reset`);
    if (!BRANCH.test(job.branch)) throw new Error(`${target}: the job's branch ${escaped(job.branch)} has no plain name`);
    let git;
    try {
      git = worktreeGit(job, worktree);
    } catch (e) {
      throw new Error(`${target}: ${message(e)}: nothing pushed or reset`);
    }
    const urls = (push) => {
      const listed = git("remote", "get-url", "--all", ...push ? ["--push"] : [], "origin").split("\n").map((l) => l.trim()).filter(Boolean);
      const wrong = listed.map((url) => repositoryOf(job.repo).parseRepository(url)).filter((named) => !sameRepo(named, job.repo));
      if (!listed.length || wrong.length) throw new Error(`${target}: a ${push ? "push URL" : "URL"} of the worktree's origin names ${wrong[0] ?? "no repository"}, not ${job.repo}: nothing pushed or reset`);
      return listed;
    };
    const fetchUrl = urls(false)[0] ?? "", pushUrl = urls(true)[0] ?? "";
    if (values.push) git("-c", "push.pushOption=", "push", "--quiet", "--no-follow-tags", "--recurse-submodules=no", pushUrl, `HEAD:refs/heads/${job.branch}`);
    else {
      try {
        git("fetch", "--quiet", "--no-tags", fetchUrl, `refs/heads/${job.branch}`);
      } catch (e) {
        throw new Error(`${target}: ${job.branch} not fetched from origin, nothing reset: ${message(e)}`);
      }
      git("checkout", "--quiet", "--force", "--detach", "FETCH_HEAD");
      git("clean", "--quiet", "-fd");
    }
    moved = { branch: job.branch, head: git("rev-parse", "HEAD").trim() };
  }
  try {
    edited(JOBS, () => {
      const runs = takenRuns(target, key).runs;
      if (held && (runs.length !== held.runs.length || runs.some((r) => !held.runs.some((h) => h.runId === r.runId && h.claim.generation === r.claim.generation)))) throw new Error(`${target}: taken again while it was handed back: not released`);
      for (const run2 of runs) releaseClaim(run2.runId, { holder: "owner", generation: run2.claim.generation, reason: "handback", ...values.summary === void 0 ? {} : { summary: values.summary }, ...stage === void 0 ? {} : { stage } });
    });
  } catch (e) {
    if (!moved) throw e;
    throw new Error(`${message(e)}; the claim stays, though ${moved.branch} was already ${values.push ? "pushed as" : "reset to"} ${moved.head}`);
  }
  return { task: key, released: true, ...moved ? { [values.push ? "pushed" : "reset"]: moved.head, branch: moved.branch } : {} };
}
function gateCommand(args) {
  const usage = new Error(`usage: cedarloom.mjs ${GATE_USAGE}`);
  const [verb = "", target = "", ...rest] = args;
  const [, repo = "", n = ""] = ENTRY.exec(target) ?? [];
  if (!repo || verb !== "approve" && verb !== "reject") throw usage;
  let parsed;
  try {
    parsed = parseArgs({ args: rest, options: { head: { type: "string" }, reason: { type: "string" } } });
  } catch {
    throw usage;
  }
  const { head, reason } = parsed.values;
  const asked = head?.toLowerCase();
  if (asked !== void 0 && !/^[0-9a-f]{40}([0-9a-f]{24})?$/.test(asked)) throw new Error(`${target}: --head takes a full commit hash, not ${escaped(asked)}`);
  const key = `${repo}#${n}`.toLowerCase();
  const jobs = readJobs().jobs;
  const decision = verb === "approve" ? "approved" : "rejected";
  const openGates = (r) => Object.values(r.gates).filter((g) => g.status === "open");
  const headed = (r) => asked !== void 0 && openGates(r).some((g) => g.headSha === asked);
  const runs = openFlowRuns();
  const byTask = runs.find((r) => r.taskKeys.includes(key));
  const byPr = runs.find((r) => r !== byTask && sameRepo(r.repo, repo) && String(r.pr) === n);
  let flow = byTask && openGates(byTask).length ? byTask : void 0;
  if (byPr && openGates(byPr).length) {
    const ambiguous = new Error(`${target}: names the flow run ${byPr.runId} by its pull request number and another task by its own: pass --head with the head of the gate to resolve`);
    if (byTask === void 0) flow = byPr;
    else if (asked === void 0 || headed(byPr) && flow && headed(flow)) throw ambiguous;
    else if (headed(byPr)) flow = byPr;
  }
  if (!flow) throw new Error(`${target}: no open gate`);
  const outside = unsandboxed(jobs, flow.startedAt ?? "");
  if (outside) throw new Error(`${target}: ${outside}, so its run journal is not yours alone`);
  let open = openGates(flow).at(-1);
  const polled = (g) => g.kind === "owner" && g.step === void 0;
  if (flow.pr !== null && polled(open)) {
    const pr = repositoryOf(repo).pullRequest(repo, flow.pr);
    if (pr.state !== "OPEN") throw new Error(`${target}: pull request #${flow.pr} is ${pr.state.toLowerCase()}`);
    const onHead = openGates(flow).findLast((g) => polled(g) && g.headSha === pr.headRefOid);
    if (!onHead) throw new Error(`${target}: its gate is on ${open.headSha}, an older head than ${pr.headRefOid}`);
    open = onHead;
  }
  if (asked !== void 0 && asked !== open.headSha) throw new Error(`${target}: --head ${asked} is not the head of its gate, ${open.headSha}`);
  appendEvent(flow.runId, { event: "gate.resolved", gateId: open.gateId, decision, actor: "owner", authenticated: true, headSha: open.headSha, ...reason === void 0 ? {} : { reason } });
  return { task: target, ...flow.pr === null ? {} : { pr: flow.pr }, run: flow.runId, gate: open.gateId, head: open.headSha, decision };
}
const isCancellable = (j) => !j.closed && !j.handled && !j.stopped && !j.outOfTime && !j.ended && !j.stuck;
function cancelCommand(target) {
  const [, repo = "", n = ""] = ENTRY.exec(target) ?? [];
  if (!repo) throw new Error(`usage: cedarloom.mjs ${CANCEL_USAGE}`);
  const key = `${repo.toLowerCase()}#${n}`;
  const initial = readJobs().jobs;
  const matched = initial.filter((j) => isCancellable(j) && keysOf(j, initial).includes(key)).at(-1);
  if (!matched) {
    const runs = openFlowRuns();
    const flow = runs.find((r) => r.taskKeys.includes(key)) ?? runs.find((r) => r.pr !== null && `${(r.repo ?? "").toLowerCase()}#${r.pr}` === key);
    if (!flow) throw new Error(`${target}: no running or waiting job or open flow run of the watcher works on it`);
    stopFlowRun(flow.runId, flowHooks);
    return { task: key, run: flow.runId, stopped: true };
  }
  let stopped = false;
  if (!matched.limited) {
    try {
      const out = provider(matched.sessionProvider, "stop", matched.job);
      stopped = out.stopped === true;
      if (!matched.waitedOut && out.stopped === false) throw new Error(`${target}: worker ${matched.job} already ended`);
    } catch (e) {
      if (e instanceof Error && e.message === `${target}: worker ${matched.job} already ended`) throw e;
      if (missingJob(e)) {
        if (!matched.waitedOut) throw new Error(`${target}: worker ${matched.job} already ended`);
      } else {
        let said;
        try {
          said = JSON.parse(e.stdout ?? "").reason;
        } catch {
        }
        throw new Error(`${target}: worker ${matched.job} not stopped: ${typeof said === "string" && said ? escaped(said) : message(e)}`);
      }
    }
  }
  const say = (line) => console.error(line);
  const now = Date.now();
  const published = edited(JOBS, () => {
    const { jobs } = readJobs();
    const job = jobs.find((j) => j.job === matched.job && isCancellable(j));
    if (!job) throw new Error(`${target}: job ${matched.job} already ended`);
    job.stopped = true;
    job.cancelled = true;
    if (isTaken(job)) job.released = new Date(now).toISOString();
    endWaits(job, now);
    delete job.paused;
    if (job.limited || job.waitedOut) delete job.outcome;
    delete job.limited;
    delete job.stage;
    delete job.waitedOut;
    writeJson(JOBS, jobs);
    try {
      const keys = /* @__PURE__ */ new Set([key, ...keysOf(job, jobs)]);
      const { runs, unreadable } = takeClaims();
      if (unreadable.length > 0) {
        say(`runs/${unreadable.map((u) => u.runId).join(", ")}: unreadable run journal while cancelling ${target}`);
      }
      for (const run2 of runs) {
        if (effectiveClaimKeys(run2).some((k) => keys.has(k))) {
          releaseClaim(run2.runId, { holder: "owner", generation: run2.claim.generation, reason: "cancelled" });
        }
      }
    } catch (e) {
      say(`run journal: claim not released after cancel of ${target}: ${message(e)}`);
    }
    return { ...job, ...job.waited ? { waited: job.waited.map((w) => ({ ...w })) } : {} };
  });
  const precomputed = published.regenerate ? void 0 : collectEnded(published, say);
  if (!published.regenerate) {
    edited(JOBS, () => {
      const { jobs } = readJobs();
      const job = jobs.find((j) => j.job === matched.job);
      if (!job || job.outcome) return;
      try {
        ended(job, "stopped", null, true, say, precomputed);
      } finally {
        writeJson(JOBS, jobs);
      }
    });
  }
  return { task: key, job: published.job, stopped };
}
function queueCommand(rest) {
  const [verb = "", issue = "", at] = rest;
  const position = at === void 0 ? void 0 : Number(at);
  const parsed = entryOf(issue);
  if (!["add", "move", "remove"].includes(verb) || !parsed || rest.length > 3 || verb === "remove" && at !== void 0 || position !== void 0 && !(Number.isSafeInteger(position) && position >= 1)) throw new Error(`usage: cedarloom.mjs ${QUEUE_USAGE}`);
  if (verb === "add" && parsed.key && !mappedOf(parsed.tracker)) throw new Error(`${parsed.tracker} is not in providers.issueMap: map it to a watched repository first`);
  mkdirSync(DIR, { recursive: true, mode: 448 });
  chmodSync(join(DIR, ".."), 448);
  return edited(QUEUE, () => {
    let list2;
    try {
      list2 = readJson(QUEUE, []);
    } catch (e) {
      throw new Error(`${QUEUE}: not read, fix or remove it first: ${message(e)}`);
    }
    if (!(Array.isArray(list2) && list2.every((e) => typeof e === "string"))) throw new Error(`${QUEUE}: not a list of issues, fix or remove it first`);
    const next = queued(list2, { verb, issue, ...position === void 0 ? {} : { position } });
    writeJson(QUEUE, next);
    return { queue: next };
  });
}
const choicesOf = (steps, agents) => ["", ...steps.map((s) => `${s}:`)].flatMap((scope) => [...["fast", "standard", "frontier"].map((g) => `model:${scope}${g}`), ...["medium", "high", "xhigh", "max"].map((e) => `effort:${scope}${e}`), ...agents.map((a) => `vendor:${scope}${a}`)]);
function classOf(task, entry) {
  const mapped = mappedOf(entry.tracker);
  if (entry.key && !mapped) throw new Error(`${entry.tracker} is not in providers.issueMap: map it to a watched repository first`);
  const repo = mapped?.repo ?? entry.tracker;
  const issue = trackerOf(entry.tracker).issue(entry.tracker, entry.n);
  if (!issue) throw new Error(`${task} is no issue`);
  const read = repoConfig(repo);
  if (!read) throw new Error(`${repo}: its default branch was not read`);
  const { cfg } = read;
  const risk = taskRisk(entry.tracker, sameRepo(entry.tracker, repo), entry.n, issue.body, issue.labels, {});
  try {
    return { cfg, risk, steps: flowOverrideSteps(cfg.flow, { risk, repo, paths: [], labels: issue.labels }, pickAt(cloneOf(repo, void 0), read.base, repo)) };
  } catch (e) {
    throw new Error(`${task}: its flow was not read: ${message(e)}`);
  }
}
function modelCommand(args) {
  const usage = new Error(`usage: cedarloom.mjs ${MODEL_USAGE}; --until is a future time`);
  let parsed;
  try {
    parsed = parseArgs({ args, allowPositionals: true, options: { expect: { type: "string" }, until: { type: "string" } } });
  } catch {
    throw usage;
  }
  const { positionals: rest, values: { expect, until } } = parsed;
  if (expect !== void 0 && !rest.length || until !== void 0 && (args[0] !== "set" || !/^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:\d{2})?)?$/.test(until) || !(Date.parse(until) > Date.now()))) throw usage;
  const [verb = "", task = "", ...more] = rest;
  if (verb === "list" && rest.length === 1) return withGrades(Object.fromEntries(Object.entries(readOverrides()).filter(([, o]) => !expired(o, Date.now()))));
  const entry = entryOf(task);
  const [from = "", ...texts2] = more;
  if (!entry || expect !== void 0 && verb !== "set" && verb !== "clear" || !(verb === "clear" || verb === "choices" ? rest.length === 2 : verb === "set" && (from === "cli" || from === "app") && texts2.length > 0)) throw new Error(`usage: cedarloom.mjs ${MODEL_USAGE}`);
  if (verb === "choices") {
    const { cfg, risk, steps } = classOf(task, entry);
    const all = choicesOf(steps, cfg.agents);
    const allowed = (texts3) => {
      const s = storedSources(texts3);
      return !("problems" in s) && !resolveClass(s, cfg, risk, steps).ignored;
    };
    const scopeOf = (t) => t.split(":").slice(1, -1).join(":");
    const withOne = (t, kind) => all.some((m) => m.startsWith(kind) && scopeOf(m) === scopeOf(t) && allowed([t, m]));
    const choices = all.filter((t) => allowed([t]) || t.startsWith("vendor:") && withOne(t, "model:") || t.startsWith("effort:") && withOne(t, "vendor:"));
    const efforts = Object.fromEntries(choices.filter((t) => t.startsWith("effort:")).map((t) => [t, { alone: allowed([t]), vendors: cfg.agents.filter((a) => allowed([t, `vendor:${scopeOf(t) ? `${scopeOf(t)}:` : ""}${a}`])) }]));
    return { risk, steps, grades: gradeModels(cfg), choices, efforts };
  }
  if (verb === "set") {
    const sources = storedSources(texts2);
    if ("problems" in sources) throw new Error(`${task}: ${sources.problems.map((p) => `${p.what}: ${p.why}`).join("; ")}`);
    const { cfg, risk, steps } = classOf(task, entry);
    const lacking = [...new Set(sources.flatMap((s) => Object.keys(s.asked)))].filter((scope) => scope !== "task" && !steps.includes(scope));
    if (lacking.length) throw new Error(`${task}: its flow has no ${lacking.join(" or ")} step to set (${steps.join(", ")})`);
    const { ignored = [] } = resolveClass(sources, cfg, risk, steps);
    if (ignored.length) throw new Error(`${task} (${risk}): ${ignored.map((i) => `${i.what}: ${i.why}`).join("; ")}`);
  }
  mkdirSync(DIR, { recursive: true, mode: 448 });
  chmodSync(join(DIR, ".."), 448);
  return edited(OVERRIDES, () => {
    const stored = Object.fromEntries(Object.entries(readOverrides()).filter(([, o]) => !expired(o, Date.now())));
    const was = storedOf(stored, task)?.at ?? "none";
    if (expect !== void 0 && expect !== was) throw new Error(`${task}: its override changed since you read it (${was === "none" ? "now none" : `now set at ${was}`}, not ${expect}): read it again`);
    const file = Object.fromEntries(Object.entries(stored).filter(([k]) => k.toLowerCase() !== task.toLowerCase()));
    const next = verb === "set" ? { ...file, [task]: { from, at: (/* @__PURE__ */ new Date()).toISOString(), ...until === void 0 ? {} : { until: new Date(until).toISOString() }, texts: texts2 } } : file;
    const named = withGrades(next);
    writeJson(OVERRIDES, next);
    return named;
  });
}
function withGrades(overrides2) {
  const grades = {};
  for (const task of Object.keys(overrides2)) {
    const entry = entryOf(task);
    if (!entry) continue;
    const cfg = repoConfig(mappedOf(entry.tracker)?.repo ?? entry.tracker)?.cfg;
    if (cfg) grades[task] = gradeModels(cfg);
  }
  return { overrides: overrides2, grades };
}
function attentionCommand(rest) {
  const [verb = "", ...ids] = rest;
  const read = () => {
    try {
      return readJson(ATTENTION, []);
    } catch (e) {
      throw new Error(`${ATTENTION}: not read, fix or remove it first: ${message(e)}`);
    }
  };
  const checked = (list2) => {
    if (!isMarks(list2)) throw new Error(`${ATTENTION}: not a list of attention marks, fix or remove it first`);
    return list2;
  };
  if (verb === "list" && !ids.length) return { marks: checked(read()) };
  if (!(verb === "seen" || verb === "resolve" || verb === "restore") || !ids.length || !ids.every((id) => ENTRY_ID.test(id))) throw new Error(`usage: cedarloom.mjs ${ATTENTION_USAGE}`);
  mkdirSync(DIR, { recursive: true, mode: 448 });
  chmodSync(join(DIR, ".."), 448);
  return edited(ATTENTION, () => {
    const next = marked(checked(read()), verb, [...new Set(ids)], (/* @__PURE__ */ new Date()).toISOString());
    writeJson(ATTENTION, next);
    return { marks: next };
  });
}
function wakeNow() {
  const w = readJson(WATCHER, null);
  if (!lead(w)) return { watcher: "not running" };
  if (!isUp(w) || w.polled === void 0) return { watcher: "not woken: it has ended no poll yet" };
  try {
    process.kill(w.pid, "SIGUSR1");
  } catch (e) {
    if (e.code === "ESRCH") return { watcher: "not running" };
    throw e;
  }
  return { watcher: "woken", pid: w.pid };
}
function sensitive(input) {
  const doc = JSON.parse(input);
  const strings = (v) => Array.isArray(v) && v.every((x) => typeof x === "string");
  const kinds = OWNER_KIND_NAMES.every((k) => NEEDS_HUMAN.includes(doc?.ownerPaths?.[k]?.level) && strings(doc?.ownerPaths?.[k]?.allow) && strings(doc?.ownerPaths?.[k]?.block));
  if (!strings(doc?.files) || !strings(doc.sensitivePaths) || !kinds) throw new Error('sensitive: input is {"files": [...], "sensitivePaths": [...], "ownerPaths": {<kind>: {"level", "allow": [...], "block": [...]}}}');
  return heldFiles(doc.files, doc.sensitivePaths, doc.ownerPaths, []);
}
function clones(input) {
  const repos = JSON.parse(input);
  if (!Array.isArray(repos) || !repos.every((r) => typeof r === "string")) throw new Error("clones: input is a JSON list of owner/repo");
  const entries = watchEntries(loader([]).watch);
  rememberAll(repos);
  return Object.fromEntries(repos.map((repo) => {
    const path = entries.get(repo.toLowerCase())?.[1];
    return [repo, { clone: cloneDir(repo, path), cloned: isClone(repo, path) }];
  }));
}
const isMain = () => {
  try {
    return realpathSync(process.argv[1] ?? "") === realpathSync(SELF);
  } catch {
    return false;
  }
};
if (isMain()) {
  const [command = "", ...rest] = process.argv.slice(2);
  const usage = new Error(`usage: cedarloom.mjs start [--debug] | stop | end | status | resources [--since <t>] | list | poll | ${CAP_USAGE} | ${QUEUE_USAGE} | ${BATCH_USAGE} | ${MODEL_USAGE} | ${ATTENTION_USAGE} | ${TAKE_USAGE} | ${HANDBACK_USAGE} | ${GATE_USAGE} | ${CANCEL_USAGE} | logs [--since <t>] [--level <level>] [-n <lines>] | sensitive <json> | clones <json> | clean [--dry-run] | actions --since <t>`);
  const level = () => {
    if (!rest.length) return loader([]).watch.logLevel;
    const [l = ""] = rest;
    if (rest.length !== 1 || !LEVELS.includes(l)) throw usage;
    return l;
  };
  try {
    const commands = { stop, end, status, resources, list, poll: wakeNow };
    if (command === "run") await run(level());
    else if (command === "supervise") await superviseWatcher(level());
    else if (command === "start" && (!rest.length || rest.length === 1 && rest[0] === "--debug")) console.log(JSON.stringify(start(rest.length === 1)));
    else if (command === "cap" && rest.length === 2) console.log(JSON.stringify(capCommand(rest[0] ?? "", rest[1] ?? "")));
    else if (command === "queue") console.log(JSON.stringify(queueCommand(rest)));
    else if (command === "batch") console.log(JSON.stringify(batchCommand(rest)));
    else if (command === "model") console.log(JSON.stringify(modelCommand(rest)));
    else if (command === "attention") console.log(JSON.stringify(attentionCommand(rest)));
    else if (command === "take" && rest.length === 1) console.log(JSON.stringify(takeCommand(rest[0] ?? "")));
    else if (command === "handback") console.log(JSON.stringify(handbackCommand(rest)));
    else if (command === "gate") console.log(JSON.stringify(gateCommand(rest)));
    else if (command === "cancel" && rest.length === 1) console.log(JSON.stringify(cancelCommand(rest[0] ?? "")));
    else if (command === "logs") console.log(JSON.stringify(logs(rest)));
    else if (command === "resources" && rest.length === 2 && rest[0] === "--since") console.log(JSON.stringify({ ...resources(), past: pastReadings(RESOURCES, sinceOf(rest[1] ?? "")) }));
    else if (command === "sensitive" && rest.length === 1) console.log(JSON.stringify(sensitive(rest[0] ?? "")));
    else if (command === "actions" && rest.length === 2 && rest[0] === "--since") console.log(JSON.stringify(actionCounts(sinceOf(rest[1] ?? ""))));
    else if (command === "clean" && !rest.length) console.log(JSON.stringify(cleanNow()));
    else if (command === "clean" && rest.length === 1 && rest[0] === "--dry-run") console.log(JSON.stringify({ rows: cleanPlan() }));
    else if (command === "clones" && rest.length === 1) console.log(JSON.stringify(clones(rest[0] ?? "")));
    else if (!rest.length && Object.hasOwn(commands, command)) console.log(JSON.stringify(commands[command]?.()));
    else throw usage;
  } catch (e) {
    console.error(message(e));
    process.exitCode = 2;
  }
}
export {
  checkMachine,
  cleanup,
  cycle,
  gateCommand,
  guardFailures,
  heartbeat,
  outcomeOf,
  polledStatus,
  sendNotices,
  throttleFollowUps,
  unwatched
};
