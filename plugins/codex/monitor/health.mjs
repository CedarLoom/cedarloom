import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {} from "../core/health-check.mjs";
import { activeClaims } from "../core/journal.mjs";
import { startTime, withLock } from "../core/lock.mjs";
import { checkStates } from "../core/merge.mjs";
import { stateFolder } from "../core/state.mjs";
import { parsed, readLog } from "../shared/log.mjs";
import { releaseOf } from "../watcher/watch.mjs";
import { readHost, readMachine } from "../watcher/capacity.mjs";
import { readResources } from "../watcher/resources.mjs";
import { continued, fold, hoursToMerge, median, read, rounds, tokensKnown, total } from "../watcher/tasks.mjs";
const HOUR = 36e5;
const DAY = 24 * HOUR;
const LIMITS = {
  pollAgeMin: [15, 60],
  pollSeconds: [120, 600],
  readyToMergeHours: [24, 72],
  followUpRounds: [2, 4],
  failedShare: [0.25, 0.5],
  startupMs: [5e3, 15e3],
  renderMs: [2e3, 1e4],
  routeMs: [1e3, 5e3],
  clientErrors: [0, 10],
  readyWaitHours: [6, 24],
  staleClaimHours: [24, 72],
  releaseHours: [12, 48],
  freeMiB: [256, 64],
  logErrors: [5, 50],
  repeatedFailures: [3, 6],
  tokenRatio: [3, 6]
};
const over = (value, [warn, fail]) => value === null ? "unknown" : value > fail ? "fail" : value > warn ? "warn" : "ok";
const round = (n) => Math.round(n * 100) / 100;
const json = (file) => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
};
const liveJobs = (folder) => (json(join(folder, "jobs.json")) ?? []).filter((j) => !j.handled);
const defaults = () => {
  const folder = join(stateFolder(), "watcher");
  return {
    folder,
    now: Date.now(),
    machine: readMachine,
    // shortcut: containers count only while no worker of jobs.json runs, so a job's own never counts; narrow by label once an idle job's containers are listable.
    containers: () => {
      if (liveJobs(folder).length) return [];
      const names = /* @__PURE__ */ new Set();
      let answered = false;
      for (const engine of ["podman", "docker"]) {
        try {
          for (const name of execFileSync(engine, ["ps", "--format", "{{.Names}}"], { encoding: "utf8", timeout: 1e4, stdio: ["ignore", "pipe", "ignore"] }).split("\n").filter(Boolean)) names.add(name);
          answered = true;
        } catch {
        }
      }
      return answered ? [...names] : null;
    },
    // shortcut: a CedarLoom process outside the watcher, its workers and the app counts, as resources.mjs attributes it.
    orphans: () => {
      const w = json(join(folder, "watcher.json"));
      const up = (p) => p?.pid !== void 0 && startTime(p.pid) === p.started ? p.pid : null;
      const jobs = liveJobs(folder).map((j) => ({ job: j.job, repo: j.repo ?? "", number: j.pr ?? j.issue ?? null, agent: j.agent ?? null, model: j.model ?? null, started: j.started ?? "", worktree: j.worktree ?? null }));
      const rs = readResources({ jobs, supervisor: up(w?.supervisor), run: up(w), plugin: fileURLToPath(new URL("..", import.meta.url)), folder });
      return rs.components.find((c) => c.id === "other")?.processes ?? 0;
    }
  };
};
const one = (id, area, status, value, threshold, command) => ({ id, area, status, value, threshold, command });
const FIXES = {
  "watcher-alive": "Start the watcher with `cedarloom start`.",
  "stale-claims": "Release a claim nothing tracks with `cedarloom claim release --owner <name>`.",
  "leftover-containers": "Stop the containers `podman ps` or `docker ps` lists that no worker uses.",
  "orphan-processes": "Stop the CedarLoom processes `cedarloom resources` lists under other, which no worker or the watcher owns."
};
function health(src = defaults()) {
  const { folder, now } = src;
  const checks = [];
  const guard = (area, ids, f) => {
    try {
      checks.push(...f());
    } catch {
      checks.push(...ids.map((id) => one(id, area, "unknown", null, null, "cedarloom logs")));
    }
  };
  const tasks = (() => {
    try {
      return fold(read(join(folder, "tasks.jsonl")));
    } catch {
      return null;
    }
  })();
  const week = tasks?.filter((t) => Date.parse(t.start) >= now - 7 * DAY) ?? null;
  guard("watcher", ["watcher-alive", "watcher-poll-age", "watcher-poll-duration"], () => {
    const w = json(join(folder, "watcher.json"));
    const alive = w?.pid !== void 0 && startTime(w.pid) === w.started;
    const age = w?.polled === void 0 ? null : (now - Date.parse(w.polled)) / 6e4;
    const poll = json(join(folder, "poll.json"));
    return [
      one("watcher-alive", "watcher", alive ? "ok" : "fail", alive ? "running" : "not running", "running", "cedarloom status"),
      one("watcher-poll-age", "watcher", alive ? over(age, LIMITS.pollAgeMin) : "unknown", age === null ? null : round(age), `${LIMITS.pollAgeMin[0]} minutes`, "cedarloom status"),
      one("watcher-poll-duration", "watcher", over(poll?.ms === void 0 ? null : poll.ms / 1e3, LIMITS.pollSeconds), poll?.ms === void 0 ? null : round(poll.ms / 1e3), `${LIMITS.pollSeconds[0]} seconds`, "cedarloom logs")
    ];
  });
  guard("throughput", ["merges-per-day", "ready-to-merge-hours", "follow-up-rounds", "failed-runs"], () => {
    if (week === null) throw new Error("no tasks");
    const merged = week.filter((t) => t.outcome === "merged");
    const hours = median(merged.flatMap((t) => hoursToMerge(t) ?? []));
    const roundsPerTask = merged.length ? merged.reduce((s, t) => s + rounds(t), 0) / merged.length : null;
    const jobs = week.flatMap((t) => t.jobs).filter((j) => !continued(j.outcome));
    const failed = jobs.filter((j) => j.outcome !== null && !["merged", "closed", "question"].includes(j.outcome));
    const share = jobs.length ? failed.length / jobs.length : null;
    return [
      one("merges-per-day", "throughput", week.length && !merged.length ? "warn" : "ok", round(merged.length / 7), "> 0 with work started", "cedarloom tasks --since 7d"),
      one("ready-to-merge-hours", "throughput", over(merged.length ? hours : null, LIMITS.readyToMergeHours), merged.length ? round(hours) : null, `${LIMITS.readyToMergeHours[0]} hours`, "cedarloom tasks --since 7d"),
      one("follow-up-rounds", "throughput", over(roundsPerTask, LIMITS.followUpRounds), roundsPerTask === null ? null : round(roundsPerTask), `${LIMITS.followUpRounds[0]} per merged task`, "cedarloom tasks --since 7d"),
      one("failed-runs", "throughput", over(share, LIMITS.failedShare), failed.length, `${LIMITS.failedShare[0] * 100}% of ${jobs.length} runs`, "cedarloom tasks --since 7d")
    ];
  });
  guard("queue", ["oldest-ready-wait", "stale-claims"], () => {
    const waiting = (tasks ?? []).filter((t) => t.phases.queued && !t.phases.claimed && t.outcome === null).map((t) => (now - Date.parse(t.phases.queued.start)) / HOUR);
    const oldest = tasks === null ? null : waiting.length ? Math.max(...waiting) : 0;
    const claims = Object.values(activeClaims({ env: { ...process.env, XDG_STATE_HOME: dirname(dirname(folder)) } }).claims).filter((c) => now - Date.parse(c.at) > LIMITS.staleClaimHours[0] * HOUR);
    return [
      one("oldest-ready-wait", "queue", over(oldest, LIMITS.readyWaitHours), oldest === null ? null : round(oldest), `${LIMITS.readyWaitHours[0]} hours`, "cedarloom queue"),
      one("stale-claims", "queue", claims.length ? "warn" : "ok", claims.length, `claims older than ${LIMITS.staleClaimHours[0]} hours`, "cedarloom list")
    ];
  });
  guard("branches", ["branches"], () => {
    const state = json(join(folder, "poll.json"));
    const fresh = state?.at !== void 0 && now - Date.parse(state.at) <= LIMITS.pollAgeMin[1] * 6e4;
    const red = state?.red ?? {};
    const pulls = json(join(folder, "pulls.json"));
    const out = [];
    for (const repo of Object.keys(pulls?.repos ?? {})) {
      const r = red[repo.toLowerCase()];
      out.push(one(`branch-red:${repo}`, "branches", !fresh ? "unknown" : r ? "fail" : "ok", !fresh ? null : r ? round((now - Date.parse(r.since)) / HOUR) : 0, "green", `cedarloom overview`));
      const release = Object.entries(pulls?.pulls ?? {}).find(([k, p]) => k.toLowerCase().startsWith(`${repo.toLowerCase()}#`) && releaseOf(p) !== null)?.[1];
      if (!release) {
        out.push(one(`release-pr:${repo}`, "branches", "ok", 0, `${LIMITS.releaseHours[0]} hours`, "cedarloom todo"));
        continue;
      }
      const age = (now - Date.parse(release.createdAt)) / HOUR;
      const bad = checkStates(release.checks).some((c) => c.state === "red") || release.mergeStateStatus === "BEHIND";
      out.push(one(`release-pr:${repo}`, "branches", bad ? over(age, LIMITS.releaseHours) : "ok", bad ? round(age) : 0, `${LIMITS.releaseHours[0]} hours open, red or behind`, "cedarloom todo"));
    }
    return out;
  });
  guard("resources", ["cpu-busy", "free-memory", "leftover-containers", "orphan-processes"], () => {
    const m = src.machine();
    const host = readHost(folder);
    const holdPct = host?.holdCpuPct ?? 85;
    const busy = m?.cpu == null ? null : round(m.cpu * 100);
    const load = m && m.cpu == null ? round(m.load / m.cores * 100) : null;
    const free = m ? round(m.available / 2 ** 20) : null;
    const containers = src.containers();
    const orphans = src.orphans();
    return [
      one("cpu-busy", "resources", busy !== null ? busy >= (host?.hardCpuPct ?? 98) ? "fail" : busy >= holdPct ? "warn" : "ok" : load !== null ? load >= 100 ? "warn" : "ok" : "unknown", busy ?? load, `${holdPct}% busy`, "cedarloom resources"),
      one("free-memory", "resources", free === null ? "unknown" : free < LIMITS.freeMiB[1] ? "fail" : free < LIMITS.freeMiB[0] ? "warn" : "ok", free, `${LIMITS.freeMiB[0]} MiB`, "cedarloom resources"),
      one("leftover-containers", "resources", containers === null ? "unknown" : containers.length ? "warn" : "ok", containers === null ? null : containers.length, "0", "cedarloom resources"),
      one("orphan-processes", "resources", orphans === null ? "unknown" : orphans ? "warn" : "ok", orphans, "0", "cedarloom resources")
    ];
  });
  guard("bugs", ["log-errors", "repeated-job-failures"], () => {
    const errors = readLog(folder, new Date(now - DAY).toISOString()).split("\n").flatMap((l) => {
      const p = parsed(l);
      return p && p.level === "error" && Date.parse(p.at) >= now - DAY ? [p.text.replace(/\b[0-9a-f]{7,40}\b|\d+/g, "N")] : [];
    });
    const worst = [...Map.groupBy(errors, (e) => e)].toSorted((a, b) => b[1].length - a[1].length)[0];
    const failures = Map.groupBy((week ?? []).flatMap((t) => t.jobs).filter((j) => j.reason), (j) => j.reason.class);
    const repeated = [...failures].toSorted((a, b) => b[1].length - a[1].length)[0];
    return [
      one("log-errors", "bugs", over(worst ? worst[1].length : 0, LIMITS.logErrors), worst ? worst[1].length : 0, `${LIMITS.logErrors[0]} of one pattern in 24 hours`, "cedarloom logs --level error --since 24h"),
      // Without the task history no failure is known, which is no zero.
      one("repeated-job-failures", "bugs", week === null ? "unknown" : over(repeated ? repeated[1].length : 0, LIMITS.repeatedFailures), week === null ? null : repeated ? `${repeated[0]}: ${repeated[1].length}` : 0, `${LIMITS.repeatedFailures[0]} of one reason in 7 days`, "cedarloom tasks --since 7d")
    ];
  });
  guard("tokens", ["tokens-per-task"], () => {
    const known = (week ?? []).filter((t) => tokensKnown(t));
    const sums = known.map((t) => t.jobs.reduce((s, j) => s + (total(j.tokens) ?? 0), 0));
    const mid = median(sums);
    const ratio = known.length && mid > 0 ? Math.max(...sums) / mid : null;
    return [one("tokens-per-task", "tokens", over(ratio, LIMITS.tokenRatio), ratio === null ? null : round(ratio), `${LIMITS.tokenRatio[0]}x the median`, "cedarloom tasks --since 7d")];
  });
  guard("app", ["app-startup", "app-render-p95", "app-route-p95", "app-client-errors"], () => {
    let text;
    try {
      text = readFileSync(join((process.env["CEDARLOOM_STATE_DIR"] ?? "") || dirname(folder), "app-metrics.jsonl"), "utf8");
    } catch (e) {
      if (e.code === "ENOENT") text = "";
      else throw e;
    }
    const all = text.split("\n").flatMap((l) => {
      try {
        return [JSON.parse(l)];
      } catch {
        return [];
      }
    });
    const lines = all.filter((m) => m.at !== void 0 && now - Date.parse(m.at) >= 0 && now - Date.parse(m.at) <= DAY);
    const p95 = (kind) => {
      const ms = lines.filter((m) => m.kind === kind).map((m) => m.ms ?? 0).toSorted((a, b) => a - b);
      return ms.length ? ms[Math.ceil(ms.length * 0.95) - 1] ?? null : null;
    };
    const startup = all.findLast((m) => m.kind === "startup")?.ms ?? null;
    const errors = lines.length ? lines.filter((m) => m.kind === "error").length : null;
    return [
      one("app-startup", "app", over(startup, LIMITS.startupMs), startup, `${LIMITS.startupMs[0]} ms`, "cedarloom doctor"),
      one("app-render-p95", "app", over(p95("render"), LIMITS.renderMs), p95("render"), `${LIMITS.renderMs[0]} ms`, "cedarloom doctor"),
      one("app-route-p95", "app", over(p95("route"), LIMITS.routeMs), p95("route"), `${LIMITS.routeMs[0]} ms`, "cedarloom doctor"),
      one("app-client-errors", "app", over(errors, LIMITS.clientErrors), errors, `${LIMITS.clientErrors[0]} in 24 hours`, "cedarloom doctor")
    ];
  });
  const at = new Date(now).toISOString();
  const before = (() => {
    try {
      return json(join(folder, "health.json")) ?? {};
    } catch {
      return {};
    }
  })();
  return { schema_version: 1, at, checks: checks.map((c) => ({ ...c, since: before[c.id]?.status === c.status ? before[c.id].since : at, fix: c.status === "ok" ? null : FIXES[c.id] ?? null })) };
}
const record = (h) => {
  const file = join(stateFolder(), "watcher", "health.json");
  mkdirSync(dirname(file), { recursive: true, mode: 448 });
  const before = (() => {
    try {
      return json(file) ?? {};
    } catch {
      return {};
    }
  })();
  const kept = h.checks.some((c) => c.id === "branches" && c.status === "unknown") ? Object.entries(before).filter(([id]) => id.includes(":")) : [];
  writeFileSync(`${file}.${process.pid}.tmp`, JSON.stringify({ ...Object.fromEntries(kept), ...Object.fromEntries(h.checks.map((c) => [c.id, c.status === "unknown" && before[c.id] ? before[c.id] : { status: c.status, since: c.since }])) }));
  renameSync(`${file}.${process.pid}.tmp`, file);
};
const line = (c) => `${c.status.padEnd(7)} ${c.id.padEnd(28)} ${String(c.value ?? "-").padEnd(24)} ${c.threshold ?? "-"}`;
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const { values } = parseArgs({ options: { json: { type: "boolean" } }, strict: true });
  const state = join(stateFolder(), "watcher");
  let h;
  try {
    mkdirSync(state, { recursive: true, mode: 448 });
    h = withLock(join(state, "health.lock"), () => {
      const r = health();
      record(r);
      return r;
    }, 3e4);
  } catch (error) {
    console.error(`health.json not written: ${error.message}`);
    process.exit(1);
  }
  console.log(values.json ? JSON.stringify(h, null, 2) : h.checks.map(line).join("\n"));
}
export {
  health
};
