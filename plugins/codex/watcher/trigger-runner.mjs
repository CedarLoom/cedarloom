import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, anyOf, CHAINED_OUTCOMES, TRIGGER_EVENTS } from "../core/trigger-events.mjs";
import { nextDue } from "../core/schedule-time.mjs";
import { GROUP_RUN, groupEnd, groupNonce, stepEnv } from "../core/point-step.mjs";
import { program } from "../core/git.mjs";
import { classModels, overrideBelow } from "../core/model-override.mjs";
import { eventSupport, inActiveHours, LABEL_TRIGGERS, runPair, withinRunWindow } from "../core/triggers.mjs";
import { isFlowRun, issueHome, newFlowRunId, openFlowRuns, startFlowRun } from "./flow-runner.mjs";
import { listRuns, MAX_CHAIN_DEPTH } from "../core/journal.mjs";
import { CHANGE_PAGE, issueChange, mergesSince } from "./schedules.mjs";
import { background, backgroundRun } from "./background.mjs";
import { homeOf, key, labelsOf, log, message, namesOf, note, repositoryOf, sameLabel, trackerOf, trackersOf, watched } from "./common.mjs";
import { FlowValidationError, issueRisk } from "../core/flow.mjs";
import { headOf, withBot } from "./ends.mjs";
import { flowHooks, taskRisk } from "./issues.mjs";
import { authorLogin, trusts } from "../core/precheck.mjs";
import { readyHold } from "./start-points.mjs";
import { refOf } from "./queue.mjs";
import { branchStem, outsideTrust } from "./ready.mjs";
import { admitted, MIN_ROOM, queue } from "./starts.mjs";
import { advanceCursor, dropUnread, dropUnstarted, lastStart, passEvent, startedKeys, startTriggered, triggerCursor } from "./trigger-state.mjs";
import { isOwnAuthor } from "./watch.mjs";
const SUBJECTS = { issues: "issue", "pull-requests": "pull-request", runs: "run" };
function runsEnded(repo, trigger, filter, since) {
  const runs = /* @__PURE__ */ new Map();
  const matches = listRuns({ only: isFlowRun }).runs.filter((r) => r.status === "ended" && r.endedAt !== null && same(r.repo, repo) && after(r.endedAt, since) && anyOf(filter.templates, [r.template]) && CHAINED_OUTCOMES.includes(r.outcome) && anyOf(filter.outcomes, [r.outcome])).map((r) => {
    const key2 = `${r.runId}:${trigger}`;
    runs.set(key2, r);
    return { key: key2, at: r.endedAt, subject: { kind: "run", number: null, title: r.template, url: "" } };
  });
  return { matches, runs };
}
function lastDue(spec, cursor, now) {
  let due = null;
  const back = now.getTime() - 32 * 864e5, set = Date.parse(cursor);
  const from = set > now.getTime() + 36e5 ? back : Math.max(set, back);
  for (let t = nextDue(spec.at ?? "", spec.timezone, from); t <= now.getTime(); t = nextDue(spec.at ?? "", spec.timezone, t)) due = t;
  if (due === null) return [];
  const at = new Date(due).toISOString();
  return [{ key: `schedule:${at}`, at, subject: null }];
}
const NOTHING_DUE = "nothing due";
const HISTORY = 100;
const PRECHECK_MS = 3e4;
const MAX_PRECHECKS = 5;
function runPrecheck(run, cwd) {
  const file = program(run[0] ?? "", process.env["PATH"]);
  if (!file) return { status: null, error: `${run[0] ?? ""} not found on PATH` };
  const gh = mkdtempSync(join(tmpdir(), "cedarloom-precheck-"));
  try {
    const nonce = groupNonce();
    const r = spawnSync(process.execPath, ["-e", GROUP_RUN, String(PRECHECK_MS), "drop", file, ...run.slice(1)], { cwd, env: stepEnv(process.env, gh), input: nonce, stdio: ["pipe", "ignore", "pipe"], encoding: "utf8", timeout: PRECHECK_MS + 5e3, killSignal: "SIGTERM", windowsHide: true });
    if (r.error) return { status: null, error: r.error.message };
    const { status, why, said } = groupEnd(r.stderr, nonce);
    if (why === "timeout") return { status: null, error: `ran past ${PRECHECK_MS / 1e3} seconds` };
    if (why === "nostart") return { status: null, error: "did not start" };
    if (status === null) return { status: null, error: why ? `ended by ${why}` : (said.trim().split("\n").at(-1) ?? "") || "ended without saying how" };
    return { status, error: null };
  } finally {
    rmSync(gh, { recursive: true, force: true });
  }
}
function failedRow(repo, name, runs) {
  const mine = runs.filter((r) => same(r.repo, repo) && r.trigger === name && r.startedAt !== null).sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
  let row = 0;
  for (const r of mine) {
    if (r.dedupKey?.startsWith("manual:") || r.status !== "ended" || r.outcome !== "failed") break;
    row++;
  }
  return { row, last: mine[0]?.startedAt ?? null };
}
function backedOff(spec, at, { row, last }) {
  if (row < 2 || last === null) return null;
  const every = Math.min(2 ** (row - 1), 8);
  let due = 0;
  for (let t = nextDue(spec.at ?? "", spec.timezone, Date.parse(last)); t <= Date.parse(at) && due < every; t = nextDue(spec.at ?? "", spec.timezone, t)) due++;
  return due >= every ? null : `backoff: ${row} runs failed in a row, so it fires on every ${every === 2 ? "2nd" : `${every}th`} due time`;
}
function backgroundHold(repo, cfg, now, runs, jobs, room) {
  const open = backgroundRun(repo, cfg, now, runs);
  if (open) return open;
  const analysis = jobs.find((j) => j.schedule !== void 0 && !j.handled && same(j.repo, repo));
  if (analysis) return `the ${analysis.schedule} run ${analysis.job} runs`;
  const { fits, line, room: left } = room();
  if (!fits) return line;
  return left !== null && left <= MIN_ROOM ? `the usage room is not above ${MIN_ROOM}%` : null;
}
function pairStart(repo, name) {
  const pair = runPair(name);
  if (pair === null) return null;
  const [a, b] = [lastStart(repo, pair), lastStart(repo, `${pair}-merges`)];
  return a === null || b !== null && b.at > a.at ? b : a;
}
function countFrom(repo, name, cursor, history) {
  const head = pairStart(repo, name)?.head;
  const at = (oid) => {
    const i = history.findIndex((c) => c.oid === oid);
    return i < 0 ? Infinity : i;
  };
  return head !== void 0 && at(head) < at(cursor) ? head : cursor;
}
function mergesDue(spec, cursor, branch, now) {
  const past = branch.history.length >= HISTORY && !branch.history.some((c) => c.oid === cursor);
  if (!past && mergesSince(branch.history, cursor) < (spec.count ?? 1)) return [];
  return [{ key: `merges:${branch.oid}`, at: now.toISOString(), subject: null, cursor: branch.oid }];
}
const subjectless = (name, spec, m) => `Flow trigger ${name} fired on ${spec.trigger}: ${m.subject === null ? m.cursor === void 0 ? `${spec.at ?? ""} came due at ${m.at}` : `${spec.count ?? 1} merges came to the default branch, up to ${m.cursor}` : /^https:\/\/\S+$/.test(m.subject.url) ? m.subject.url : m.key}
`;
const triggerBranch = (trigger, n, tracker) => tracker === null ? `cedarloom/${trigger}-${n}` : `cedarloom/${trigger}/${branchStem(tracker, n)}`;
const IO = {
  events: (capability, repo, ...ask) => (capability === "issues" ? trackerOf(repo) : repositoryOf(repo)).triggerEvents(repo, ...ask),
  issue: (repo, n, editors) => trackerOf(repo).read(repo, n, editors),
  pull: (repo, n) => repositoryOf(repo).pullRequest(repo, n),
  head: (repo, branch) => headOf({ repo, branch }),
  start: (start) => {
    startFlowRun(start, flowHooks);
  },
  // A key that is a watched repository too is held, as the queue holds it.
  trackers: (poll, repo) => {
    const mapped = trackersOf(repo);
    if (!mapped.length) return [];
    const own = new Set(watched(poll.cfg, poll).map(([r]) => r.toLowerCase()));
    for (const [tracker] of mapped.filter(([t]) => own.has(t.toLowerCase()))) note(poll, `${tracker} triggers`, "held: it is both a watched repository and a providers.issueMap key", "warn");
    return mapped.filter(([tracker]) => !own.has(tracker.toLowerCase()));
  },
  history: (repo) => repositoryOf(repo).defaultBranch(repo, [])?.head ?? null,
  room: (poll, role) => admitted(poll, role),
  precheck: (run, cwd) => runPrecheck(run, cwd),
  changed: (repo, since, self, appBot) => issueChange(trackerOf(repo).updatedSince(repo, since, CHANGE_PAGE), self, labelsOf(repo), appBot),
  later: (poll, repo, title, run) => queue(poll, { repo, work: "scheduled", at: `${repo} ${title}`, title }, (hold, idle) => {
    const line = run();
    if (line === NOTHING_DUE) idle();
    else if (line !== null) hold(line, line.startsWith("held: ") ? void 0 : null);
  })
};
function fireTriggers(repo, clone, base, cfg, writes, poll, now = /* @__PURE__ */ new Date(), io = IO) {
  let runs;
  const all = () => runs ??= listRuns({ only: isFlowRun }).runs;
  const startsOf = (name) => all().filter((r) => r.repo?.toLowerCase() === repo.toLowerCase() && r.trigger === name && r.startedAt !== null).map((r) => new Date(r.startedAt));
  let branch;
  for (const [name, spec] of Object.entries(cfg.flow.triggers).sort(([a], [b]) => a.localeCompare(b))) {
    if (LABEL_TRIGGERS.includes(name) || !spec.enabled) continue;
    const prechecks = { ran: 0 };
    const go = (home, issues) => () => {
      try {
        return fire(repo, home, issues, name, spec, clone, base, cfg, writes, poll, now, () => startsOf(name), all, prechecks, { ...io, history: () => branch ??= io.history(repo), start: (start) => {
          io.start(start);
          runs = void 0;
        } });
      } catch (e) {
        log(`${home} trigger ${name}: not fired: ${message(e)}`, "warn");
        return `held: not fired: ${message(e)}`;
      }
    };
    if (background(spec)) io.later(poll, repo, `trigger ${name}`, go(repo, cfg.providers.issues));
    else go(repo, cfg.providers.issues)();
    if (TRIGGER_EVENTS[spec.trigger].capability === "issues") for (const [tracker, { issues }] of io.trackers(poll, repo)) go(tracker, issues)();
  }
}
function fire(repo, home, issues, name, spec, clone, base, cfg, writes, poll, now, startsOf, runs, prechecks, io) {
  const at = `${home} trigger ${name}`;
  const outside = home !== repo, byKey = outside && !home.includes("/");
  const said = (line) => {
    note(poll, at, line);
    return line;
  };
  const { capability, category, state } = TRIGGER_EVENTS[spec.trigger];
  const subject = SUBJECTS[category];
  const support = eventSupport(spec, { issues, repository: cfg.providers.repository });
  if (!support.supported) return said(`held: ${support.reason ?? `its provider does not report ${spec.trigger}`}`);
  if (outside && spec.trigger === "issue.matched" && issues !== cfg.providers.issues) return said(`held: its query is written for ${cfg.providers.issues}, which ${issues} does not read`);
  if (!inActiveHours(spec, now)) return said(`held: outside its activeHours ${spec.activeHours ?? ""}`);
  const pair = outside ? null : runPair(name);
  const shared = pairStart(repo, name);
  const tip = spec.trigger === "merges" || pair !== null ? io.history(repo) : null;
  if (spec.trigger === "merges" && tip === null) return said("held: the default branch has no commit to count merges from");
  const cursor = triggerCursor(home, name, spec.trigger);
  if (cursor === null && !state) {
    const from = (spec.trigger === "merges" ? tip?.oid : void 0) ?? now.toISOString();
    for (const key2 of dropUnread(home, name, /* @__PURE__ */ new Set())) note(poll, `${at} ${key2}`, "no run: its start failed, and its event is past", "warn");
    advanceCursor(home, name, spec.trigger, from);
    return said(`fires on its events from ${from}`);
  }
  if (background(spec) && poll.readyWaits.has(repo.toLowerCase())) return said("held: a ready issue of the repository waits");
  const since = cursor === null || Number.isNaN(Date.parse(cursor)) ? cursor ?? (/* @__PURE__ */ new Date(0)).toISOString() : new Date(Date.parse(cursor) - 1e3).toISOString();
  const ended = spec.trigger === "run.ended" ? runsEnded(repo, name, spec.filter ?? {}, since) : null;
  const read = capability === "clock" ? lastDue(spec, cursor ?? now.toISOString(), now) : spec.trigger === "merges" && tip !== null ? mergesDue(spec, countFrom(repo, name, cursor ?? tip.oid, tip.history), tip, now) : (ended?.matches ?? io.events(capability, home, spec.trigger, spec.filter ?? {}, since)).filter((m) => subject === void 0 || m.subject.kind === subject && (subject === "run" || m.subject.number !== null));
  for (const key2 of dropUnread(home, name, new Set(read.map((m) => m.key)))) note(poll, `${at} ${key2}`, `no run: its start failed, and its event is past`, "warn");
  const matches = read.sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const started = startedKeys(home, name);
  const recent = startsOf();
  let last = cursor, held2 = null, fired = false;
  const later = (m) => {
    const t = m.cursor ?? m.at;
    if (m.cursor !== void 0 || last === null || Date.parse(t) > Date.parse(last)) last = t;
  };
  const pass = (m, where, why, level) => {
    dropUnstarted(home, name, m.key);
    note(poll, where, `no run: ${why}`, level);
    later(m);
  };
  for (const m of matches) {
    if (started.has(m.key)) {
      later(m);
      continue;
    }
    const backoff = capability === "clock" ? backedOff(spec, m.at, failedRow(repo, name, runs())) : null;
    if (backoff !== null) {
      note(poll, at, backoff);
      later(m);
      continue;
    }
    if (spec.trigger === "schedule" && pair !== null && shared !== null && tip !== null && mergesSince(tip.history, shared.head) === 0 && (pair !== "backlog" || !io.changed(repo, shared.at, poll.self ?? "", cfg.providers.issues === "github" ? poll.appBot ?? null : null))) {
      pass(m, at, `nothing changed since its last run at ${shared.at}: no merge${pair === "backlog" ? " and no issue change" : ""}`, "info");
      continue;
    }
    if (!withinRunWindow(spec, recent, now)) {
      held2 = said(`held: ${spec.maxRunsPerWindow?.runs} runs in ${spec.maxRunsPerWindow?.minutes} minutes (maxRunsPerWindow)`);
      break;
    }
    const parent = ended?.runs.get(m.key) ?? null;
    const depth = parent === null ? null : parent.chainDepth + 1;
    const n = parent !== null ? parent.tracker === null ? parent.issue : null : subject === void 0 ? null : m.subject.number;
    const where = n === null ? `${repo} trigger ${name} ${parent?.runId ?? m.key}` : `${refOf(home, n, byKey)} trigger ${name}`;
    const runId = newFlowRunId();
    const found = depth !== null && depth > MAX_CHAIN_DEPTH ? { skip: `flow run ${parent.runId} is ${parent.chainDepth} deep in its chain, and a chain goes ${MAX_CHAIN_DEPTH} deep at most` } : subject === "pull-request" ? pullStart(io.pull(repo, n), repo, n, base, poll) : n !== null ? issueStart(io.issue(home, n, outside), repo, home, n, spec.trigger === "issue.closed" || parent?.outcome === "merged", cfg, writes, poll) : parent !== null ? { body: "", title: `flow run ${parent.runId}`, labels: [], branch: `cedarloom/${name}-${parent.runId}` } : { body: subjectless(name, spec, m), title: `trigger ${name}`, labels: [], branch: `cedarloom/${runId}` };
    if ("hold" in found) {
      held2 = said(`held: ${found.hold}`);
      break;
    }
    if ("skip" in found) {
      pass(m, where, found.skip, depth !== null && depth > MAX_CHAIN_DEPTH ? "warn" : "info");
      continue;
    }
    const branch = found.branch ?? triggerBranch(name, n, outside ? home : null);
    const risk = n === null ? parent === null && subject === void 0 ? "elevated" : issueRisk(found.body) : taskRisk(repo, !outside && (subject !== "pull-request" || namesOf(repo).issues === "github"), n, found.body, found.labels, poll);
    const below = spec.models === void 0 ? null : overrideBelow("build", spec.models, classModels(cfg.models, risk).floors, risk, cfg.grades);
    if (below !== null) {
      pass(m, where, `the trigger's models run below the floor: ${below}`, "warn");
      continue;
    }
    if (background(spec)) {
      const build = spec.models ? { candidates: spec.models } : cfg.models.levels?.build[risk] ?? cfg.models.build;
      const busy = backgroundHold(repo, cfg, now, runs(), poll.jobs, () => io.room(poll, { build, ...spec.models ? { override: true } : {} }));
      if (busy !== null) {
        held2 = said(`held: ${busy}`);
        break;
      }
    }
    const hold = readyHold(cfg.flow.points.ready.before, { repo, ...outside ? { tracker: home } : {}, issue: subject === "pull-request" ? null : n, title: found.title, labels: found.labels, risk, branch });
    if (hold !== null) {
      held2 = said(`held: ${hold}`);
      break;
    }
    if (spec.precheck !== void 0) {
      if (prechecks.ran++ >= MAX_PRECHECKS) {
        held2 = said(`held: ${MAX_PRECHECKS} prechecks ran this poll`);
        break;
      }
      const checked = io.precheck(spec.precheck, clone());
      note(poll, where, checked.status === 0 ? "precheck run" : checked.status === 1 ? "precheck skip" : `precheck error: ${checked.error ?? `exit ${checked.status}`}, so it runs`, checked.status === 0 || checked.status === 1 ? "info" : "warn");
      if (checked.status === 1) {
        dropUnstarted(home, name, m.key);
        passEvent(home, name, m.key);
        later(m);
        continue;
      }
    }
    const start = {
      repo,
      clone: clone(),
      base,
      branch,
      issue: subject === "pull-request" ? null : n,
      ...outside ? { tracker: home, ...byKey ? { key: true } : {} } : {},
      body: found.body,
      risk,
      labels: found.labels,
      taskKeys: n === null ? [] : [key(home, n)],
      template: spec.flow,
      ...spec.models === void 0 ? {} : { models: { build: { candidates: spec.models, from: "trigger", by: name, asked: [] } } },
      ...spec.step === void 0 ? {} : { step: spec.step },
      sandbox: poll.cfg.sandbox,
      files: [],
      config: cfg,
      continues: io.head(repo, branch) !== null,
      ...parent === null ? {} : { chain: { parentRunId: parent.runId, depth } }
    };
    let run;
    try {
      run = startTriggered({ repo: home, trigger: name, event: spec.trigger, dedupKey: m.key, cursor: m.cursor ?? m.at, runId, ...pair === null || tip === null ? {} : { head: tip.oid } }, (id) => {
        io.start({ ...start, runId: id, trigger: { name, dedupKey: m.key } });
      });
    } catch (e) {
      if (!(e instanceof FlowValidationError)) throw e;
      pass(m, where, message(e), "warn");
      continue;
    }
    later(m);
    if (run.started) {
      fired = true;
      recent.push(now);
      note(poll, where, `flow run ${run.runId} of ${spec.flow} started on ${branch} by ${spec.trigger} (${m.key})${parent === null ? "" : `, after flow run ${parent.runId}, ${depth} deep in its chain`}`);
    }
  }
  if (last !== null && last !== cursor) advanceCursor(home, name, spec.trigger, last);
  return fired ? null : held2 ?? NOTHING_DUE;
}
function issueStart(item, repo, home, n, closed, cfg, writes, poll) {
  const outside = home !== repo;
  if (item.pullRequest || item.number !== n || item.repo.toLowerCase() !== home.toLowerCase()) return { skip: `#${n} is no issue of ${home}` };
  if (item.state !== "OPEN" && !closed) return { skip: `#${n} is closed` };
  if (held(home, n, null, poll, outside)) return { skip: "an open flow run or a worker holds it" };
  const { session, needsHuman } = labelsOf(repo);
  const claimed = item.labels.find((l) => [session, needsHuman].some((name) => sameLabel(l.name, name)));
  if (claimed) return { skip: `it has ${claimed.name}` };
  const github = !outside && cfg.providers.issues === "github";
  const byPolicy = trusts({ trustedAuthors: withBot(cfg.trustedAuthors, github ? poll.appBot : null) }, outside ? () => false : writes);
  if (!(outside ? outsideTrust(byPolicy) : byPolicy)(item)) {
    if (github && poll.appBot === void 0 && authorLogin(item.author).endsWith("[bot]")) return { hold: "the GitHub App bot login was not read this poll" };
    return { skip: `its body's author ${authorLogin(item.author) || "unknown"} is not trusted` };
  }
  return { body: item.body, title: item.title, labels: item.labels.map((l) => l.name) };
}
function pullStart(pr, repo, n, base, poll) {
  if (pr.number !== n) return { skip: `#${n} is no pull request of ${repo}` };
  if (pr.state !== "OPEN") return { skip: `#${n} is not open` };
  if (pr.isCrossRepository) return { skip: "a fork's pull request, whose branch the watcher does not push" };
  const login = pr.author?.login ?? void 0;
  if (!isOwnAuthor(login, poll.self ?? "", null)) return { skip: `${login ?? "an unknown account"} opened it, not the watcher's login, whose pull requests alone a run continues` };
  if (pr.baseRefName !== base || pr.headRefName === base) return { skip: `it goes from ${pr.headRefName} into ${pr.baseRefName}, not into ${base} from another branch` };
  const { session, needsHuman } = labelsOf(repo);
  const claimed = pr.labels.find((l) => [session, needsHuman].some((name) => sameLabel(l.name, name)));
  if (claimed) return { skip: `it has ${claimed.name}` };
  if (held(repo, n, pr.headRefName, poll)) return { skip: "an open flow run or a worker holds it" };
  return { body: pr.body, title: `pull request #${n}`, labels: pr.labels.map((l) => l.name), branch: pr.headRefName };
}
const same = (a, b) => (a ?? "").toLowerCase() === b.toLowerCase();
const held = (repo, n, branch, poll, outside = false) => openFlowRuns().some((r) => same(issueHome(r), repo) && (r.issue === n || r.batch?.issues.includes(n) === true) || !outside && same(r.repo, repo) && (r.pr === n || branch !== null && r.branch === branch)) || poll.jobs.some((j) => !j.handled && (same(homeOf(j), repo) && j.issue === n || !outside && same(j.repo, repo) && (j.pr === n || branch !== null && j.branch === branch)));
export {
  backedOff,
  countFrom,
  failedRow,
  fireTriggers,
  runPrecheck,
  runsEnded
};
