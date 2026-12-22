import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { CHAIN_GO_ON, FlowValidationError, issueRisk, RISKS } from "../core/flow.mjs";
import { groupBatches, sizeOfAll } from "./batch.mjs";
import { handGroups, recordPlan, settleHand } from "./batch-command.mjs";
import { runs } from "../providers/agent/contract.mjs";
import {} from "../shared/account-usage.mjs";
import { authorLogin, trusts } from "../core/precheck.mjs";
import { agentPost, byAgent } from "../core/thread.mjs";
import { buildFor, configFacts, levelAt, overrideLabel } from "../core/config.mjs";
import { read as readTasks } from "./tasks.mjs";
import { keysOf } from "./caps.mjs";
import { classModels, labelSources, resolveRunModels, shownIgnored, storedSources } from "../core/model-override.mjs";
import { clearExpired, expired, readOverrides, storedOf } from "./overrides.mjs";
import { doneLines, goal, size, startsAfter } from "../skills/workflow/scripts/text.mjs";
import { lowerOf, stackOn, stacksOn } from "./stack.mjs";
import { fold } from "../shared/fold.mjs";
import { areasOf, scopeRoom, sessionOf } from "../shared/order.mjs";
import { busyServers, planRoutine, serverOf } from "./model-servers.mjs";
import { refOf } from "./queue.mjs";
import { branchOf, branchStem, filesOf, labelRisk, paths, pick, outsideTrust, priority, PRIORITIES, tier, workerBrief } from "./ready.mjs";
import { claimOf, staleClaim, staleComment } from "../core/claim.mjs";
import { fenced, reviewAfterOf, TOOK } from "./watch.mjs";
import { addLabel, ALERTS, TASKS, askOf, branchKey, comment, dropLabel, edited, homeOf, key, labelsOf, log, message, note, noteHeld, ownRepository, readJson, READY, READY_COMMENTS, record, repoConfig, repositoryOf, sameLabel, trackerOf, UNSETTLED, WORKER, writeJson } from "./common.mjs";
import { admitted, areaScopes, hostRoom, queue, QUEUE_READ, scopeHeld } from "./starts.mjs";
import { defaulted, headOf, labelTimes, ownerAnswer, ownerIssue, RETRY, RETRY_BRANCH, retryOnce, retryPost, toOwner, withBot } from "./ends.mjs";
import { issueText } from "./alerts.mjs";
import { readyHold } from "./start-points.mjs";
import { listRuns, MAX_CHAIN_DEPTH, readJournal, reduceRun } from "../core/journal.mjs";
import { alertsOf, batchIssuesOf, CANCELLED, isFlowRun, issueHome, openFlowRuns, pickAt, pickTemplate, redOf, runDrafts, runFilesOf, stackParent, startFlowRun } from "./flow-runner.mjs";
import { FlowNotFoundError } from "../core/flows.mjs";
import { holdsHuman, ownerCleared } from "../core/verdict.mjs";
import { filedPlan } from "./runs.mjs";
import { redRunEnded } from "./red.mjs";
import { sameRepo } from "../shared/repository.mjs";
const factsOf = (cfg, { candidate, usage }) => candidate && usage ? configFacts(cfg, candidate.agent, usage) : "";
function pollIssues(repo, clone, base, head, prs, cfg, writes, poll, queued, labelled) {
  const trackers = /* @__PURE__ */ new Map();
  for (const q of queued) if (q.tracker !== void 0) trackers.set(q.tracker.toLowerCase(), [...trackers.get(q.tracker.toLowerCase()) ?? [], q]);
  poll.readyWaits.delete(repo.toLowerCase());
  pollTracker(repo, repo, clone, base, head, prs, cfg, writes, poll, queued.filter((q) => q.tracker === void 0), labelled);
  for (const group of trackers.values()) pollTracker(repo, group[0]?.tracker ?? repo, clone, base, head, prs, cfg, () => false, poll, group, false);
}
function pollTracker(repo, home, clone, base, head, prs, cfg, writes, poll, queued, labelled) {
  const { trustedAuthors, models: { build } } = cfg;
  const inside = sameRepo(home, repo);
  const ref = (n) => refOf(home, n, queued[0]?.key === true);
  const names = labelsOf(repo);
  const ready = names.ready;
  const at = `${home} ready issues`;
  const clearPlan = () => {
    if (inside) try {
      recordPlan(repo, []);
    } catch (e) {
      note(poll, "batches", `not written: ${message(e)}`, "error");
    }
  };
  if (!cfg.flow.batch.enabled) clearPlan();
  const waiting = (host) => {
    if (host || !poll.readyWaits.has(repo.toLowerCase())) poll.readyWaits.set(repo.toLowerCase(), host);
  };
  if (labelled) createLabels(repo, [[ready, "Ready for a CedarLoom worker"], ...PRIORITIES], poll);
  const listed = labelled ? trackerOf(repo).list(repo, { state: "open", label: ready, limit: 100 }) : [];
  const taken = takenIn(home);
  const building = (n) => !inside && prs.some((pr) => !pr.isCrossRepository && new RegExp(`^(?:(?:feat|fix)/${branchStem(home, n)}-|cedarloom/[a-z0-9-]+/${branchStem(home, n)}$)`).test(pr.headRefName));
  for (const q of queued.filter((q2) => building(q2.number))) noteHeld(poll, `queue ${ref(q.number)}`, `held: an open pull request of ${repo} builds it`);
  const issues = [...queued, ...listed.filter((i) => !queued.some((q) => q.number === i.number))].filter((i) => !taken.has(i.number) && !building(i.number));
  const free = (i) => !i.labels.some((l) => [names.session, names.needsHuman].some((name) => sameLabel(l.name, name)));
  const board = (blockersOf, started2 = []) => {
    if (!labelled) return;
    let kept = {};
    try {
      kept = readJson(READY, {});
    } catch {
    }
    if (!kept || typeof kept !== "object" || Array.isArray(kept)) kept = {};
    const others = kept;
    const entry = { repo, read: (/* @__PURE__ */ new Date()).toISOString(), issues: issues.filter((i) => !started2.includes(i.number)).map((i) => ({ number: i.number, title: i.title, priority: priority(i.labels), size: size(i.body), labels: i.labels.map((l) => l.name), assignees: i.assignees ?? [], risk: issueRisk(i.body), goal: goal(i.body), done: doneLines(i.body), blockers: blockersOf(i) })) };
    try {
      writeJson(READY, { ...others, [repo.toLowerCase()]: entry });
    } catch (e) {
      note(poll, "ready", `not written: ${message(e)}`, "error");
    }
  };
  board(() => null);
  if (!issues.length) {
    clearPlan();
    return note(poll, at, "none");
  }
  const startOf = (i, t) => ({ repo, work: "ready", at: ref(i.number), number: i.number, title: i.title, tier: t, age: i.createdAt, ...i.queued === void 0 ? {} : { queued: i.queued }, ...i.head ? { head: i.head } : {} });
  const waits = (i, t, why) => queue(poll, startOf(i, t), (hold) => hold(`not picked: ${why}`));
  const parked = (i) => i.labels.some((l) => sameLabel(l.name, names.deferred));
  const onHold = `it is on hold (${names.deferred})`;
  const unread = (why) => {
    for (const i of issues.filter(free)) waits(i, tier(i), parked(i) ? onHold : why);
  };
  if (!issues.some((i) => free(i) && !parked(i))) {
    for (const i of issues.filter((i2) => free(i2) && parked(i2))) waits(i, tier(i), onHold);
    return noteHeld(poll, at, `${issues.length} held`);
  }
  const allCandidates = cfg.models.levels?.build ? [...new Map(RISKS.flatMap((r) => [...cfg.models.levels.build[r].candidates, ...cfg.models.levels.build[r].sized ?? []]).map((c) => [JSON.stringify(c), c])).values()] : [...build.candidates, ...build.sized ?? []];
  const { byRisk: _byRisk, ...flatBuild } = build;
  const repoSession = sessionOf(cfg.watch, repo, cfg.session);
  const routineCandidates = cfg.models.levels?.build.routine.candidates ?? build.candidates;
  const serverFree = planRoutine({
    risk: "routine",
    candidates: routineCandidates,
    servers: cfg.modelServers,
    pools: poll.serverPools,
    busy: busyServers(poll)
  }).eligible;
  const cap = admitted(poll, { build: { ...flatBuild, candidates: allCandidates }, session: repoSession });
  const room = Math.max(cap.limit - poll.running.size, serverFree ? 1 : 0);
  if (room < 1) {
    poll.issuesRead.delete(repo.toLowerCase());
    if (queued.length) poll.issuesRead.delete(QUEUE_READ);
    unread("it waits for room under the worker cap");
    waiting(true);
    return noteHeld(poll, at, `held: ${cap.line}`);
  }
  const limit = { room, waits: "room under the worker cap" };
  const labeler = labelerOf(home, ready, poll);
  const blockers = (n) => openBlockers(home, n).map((b) => b.toLowerCase().startsWith(`${home.toLowerCase()}#`) ? b.slice(home.length) : b);
  const areas = areasOf(poll.cfg.watch, repo);
  if (areas.length) readPrFiles(repo, prs, poll);
  const batchOn = inside && cfg.flow.batch.enabled;
  const files = areas.length || batchOn ? filesOf(treeOf(repo, head, base, poll)) : (_named) => [];
  const stackRuns = openFlowRuns().filter((r) => sameRepo(r.repo, repo));
  const occupied = new Set(stackRuns.flatMap((r) => stackParent(r) ?? []));
  const stackFor = (i) => {
    if (!inside || i.queued !== void 0 || !stacksOn(cfg)) return null;
    try {
      const lower = lowerOf({ repo, blockers: openBlockers(home, i.number), after: startsAfter(i.body) }, (n) => stackRuns.find((r) => r.issue === n && issueHome(r).toLowerCase() === home.toLowerCase())?.pr ?? null);
      const stack = lower === null ? null : stackOn(prs, lower, { def: base, needsHuman: names.needsHuman, owned: (n) => stackRuns.some((r) => r.pr === n), occupied, bots: cfg.reviewBots.logins });
      if (stack) occupied.add(stack.parent);
      return stack;
    } catch (e) {
      note(poll, `${repo}#${i.number} stack`, `not stacked: ${message(e)}`, "warn");
      return null;
    }
  };
  const stacked = /* @__PURE__ */ new Map();
  const candidates = issues.map((i) => {
    const stack = free(i) ? stackFor(i) : null;
    if (stack) stacked.set(i.number, stack);
    return { number: i.number, labels: i.labels, files: files(paths(i.body)), body: i.body, ...i.queued !== void 0 ? { queued: i.queued, labeler: null, blockers: [] } : free(i) ? { labeler: labeler(i.number, i.updatedAt), blockers: stack ? [] : blockers(i.number), ...stack ? { stacked: true } : {} } : { labeler: null, blockers: [] } };
  });
  const blockersRead = (i) => free(i) || i.queued !== void 0 ? candidates.find((c) => c.number === i.number)?.blockers ?? null : null;
  board(blockersRead);
  const areaRoom = areaScopes(poll, repo).map((s) => ({ area: s.area, ...scopeRoom([s], true) }));
  const retried = (i) => {
    if (!inside) return false;
    const at2 = key(home, i.number);
    const known = poll.retried.get(at2);
    if (known?.updatedAt === i.updatedAt) return known.retry;
    let retry;
    try {
      retry = trackerOf(home).comments(home, i.number, false).some((p) => retryPost(p.author, p.body, poll.self ?? ""));
    } catch (e) {
      log(`${ref(i.number)}: comments not read, taken as a retry this poll: ${message(e)}`, "warn");
      return true;
    }
    poll.retried.set(at2, { updatedAt: i.updatedAt, retry });
    return retry;
  };
  const alone = (i) => retried(i) ? "a retry" : taskRisk(home, inside, i.number, i.body, i.labels.map((l) => l.name), poll) === "critical" ? "critical work" : null;
  const pullStates = /* @__PURE__ */ new Map();
  const pull = (ref2) => {
    const k = ref2.toLowerCase();
    const known = pullStates.get(k);
    if (known !== void 0) return known;
    const state = pullState(ref2);
    pullStates.set(k, state);
    return state;
  };
  const options = { trusted: writes, ...limit, now: Date.now(), pull, areas, areaRoom, labels: names };
  const criticalBuild = cfg.models.levels?.build.critical ?? build;
  const criticalRoom = issues.some((i) => free(i) && alone(i) === "critical work") ? hostRoom(poll, { build: criticalBuild, risk: "critical", critical: true }) : null;
  const retryRoom = issues.some((i) => free(i) && alone(i) === "a retry") ? hostRoom(poll, { build, retry: true }) : null;
  const waitsAlone = (i) => {
    const kind = alone(i);
    return kind !== null && (kind === "critical work" ? criticalRoom : retryRoom)?.fits === false;
  };
  const aloneCandidates = criticalRoom?.fits === false || retryRoom?.fits === false ? candidates.filter((c) => {
    const i = issues.find((i2) => i2.number === c.number);
    return i !== void 0 && free(i) && waitsAlone(i);
  }) : [];
  const held = aloneCandidates.length ? pick(aloneCandidates, { ...options, room: Infinity, areaRoom: areaRoom.map((a) => ({ ...a, room: a.room < 1 ? 0 : Infinity })) }).picked : [];
  for (const i of issues.filter((i2) => held.includes(i2.number))) {
    poll.issuesRead.delete(i.queued === void 0 ? repo.toLowerCase() : QUEUE_READ);
    waits(i, tier(i), `${alone(i)} waits for ${alone(i) === "critical work" ? "the first build candidate or one within the bench margin" : "the first build candidate"}: ${(alone(i) === "critical work" ? criticalRoom : retryRoom)?.line}`);
  }
  const overrideOf = (i) => i.labels.some((l) => isOverrideLabel(home, l.name)) || (() => {
    try {
      const o = storedOf(readOverrides(), ref(i.number));
      return o !== void 0 && !expired(o, Date.now());
    } catch {
      return true;
    }
  })();
  const planned = batchOn ? (() => {
    const solo = new Set(issues.filter((i) => !free(i) || i.queued !== void 0 || stacked.has(i.number) || held.includes(i.number) || retried(i) || overrideOf(i) || unbatched.has(ref(i.number))).map((i) => i.number));
    const eligible = new Set(pick(candidates.map((c) => ({ ...c, blockers: [] })), { ...options, room: Infinity, areas: [], areaRoom: [] }).picked);
    let groups = [];
    try {
      groups = handGroups(repo);
    } catch (e) {
      note(poll, "batches", `groups started by hand not read: ${message(e)}`, "warn");
    }
    const hand = new Map(groups.flatMap((g, i) => g.map((n) => [n, `hand:${i}`])));
    const startable = issues.filter((i) => eligible.has(i.number)).sort((a, b) => tier(a) - tier(b) || a.number - b.number);
    return groupBatches(startable.map((i) => ({ number: i.number, labels: i.labels.map((l) => l.name), milestone: milestoneOf(home, i), ...hand.has(i.number) ? { group: hand.get(i.number) } : {}, files: candidates.find((c) => c.number === i.number)?.files ?? [], risk: taskRisk(home, inside, i.number, i.body, i.labels.map((l) => l.name), poll), blockers: candidates.find((c) => c.number === i.number)?.blockers ?? [] })), cfg.flow.batch, solo, areas);
  })() : [];
  if (batchOn) try {
    recordPlan(repo, planned);
  } catch (e) {
    note(poll, "batches", `not written: ${message(e)}`, "error");
  }
  const leads = new Map(planned.map((b) => [b.issues[0], b])), mates = new Map(planned.flatMap((b) => b.issues.slice(1).map((n) => [n, b.issues[0]])));
  const unit = candidates.filter((c) => !held.includes(c.number) && !mates.has(c.number)).map((c) => {
    const b = leads.get(c.number);
    return b ? { ...c, blockers: [], files: b.files } : c;
  });
  const { picked, skipped } = pick(unit, options);
  for (const [n, lead] of mates) {
    const why = skipped.find((s) => s.number === lead);
    if (why) skipped.push({ number: n, reason: `batched with #${lead}: ${why.reason}` });
  }
  const appBot = inside && cfg.providers.issues === "github";
  const byPolicy = trusts({ trustedAuthors: withBot(trustedAuthors, appBot ? poll.appBot : null) }, writes);
  const trusted = inside ? byPolicy : outsideTrust(byPolicy);
  const appPending = (item) => appBot && poll.appBot === void 0 && authorLogin(item.author).endsWith("[bot]");
  readyComments(home, issues, skipped.flatMap((s) => s.problems ? [{ number: s.number, problems: s.problems }] : []), { labelled, trusted, appPending, ready, outside: !inside }, poll);
  for (const { number, reason } of skipped) {
    if (reason === `it waits for ${limit.waits}`) {
      waiting(true);
      poll.issuesRead.delete(repo.toLowerCase());
      if (queued.length) poll.issuesRead.delete(QUEUE_READ);
    }
    const i = issues.find((i2) => i2.number === number), c = candidates.find((c2) => c2.number === number);
    if (i && c) waits(i, tier(c), reason);
  }
  if (!picked.length) return note(poll, at, "none picked");
  note(poll, at, `picked ${picked.map((n) => `#${n}`).join(", ")}`);
  const started = [];
  for (const n of picked) {
    const issue = issues.find((i) => i.number === n);
    const candidate = unit.find((i) => i.number === n);
    if (!issue || !candidate) continue;
    queue(poll, startOf(issue, tier(candidate)), (hold) => {
      const group = leads.get(n);
      const sized = sizeOfAll([issue.body, ...group?.issues.slice(1).map((m) => issues.find((i) => i.number === m)?.body ?? "") ?? []].map(size));
      const risk = higher(taskRisk(home, inside, n, issue.body, issue.labels.map((l) => l.name), poll), group?.risk);
      const risky = risk === "critical";
      const retry = retried(issue);
      const levelBuild = cfg.models.levels?.build[risk] ?? build;
      const own = risky || retry ? levelBuild : buildFor(levelBuild, sized);
      if (own !== levelBuild && !own.candidates.some((c) => risk === "routine" && serverOf(c, poll.cfg.modelServers) !== null || serverOf(c, poll.cfg.modelServers) === null && runs(c.agent, poll.cfg.workerPermissionMode) && !poll.refused.has(c.agent))) {
        poll.issuesRead.delete(issue.queued === void 0 ? repo.toLowerCase() : QUEUE_READ);
        if (group) unbatched.add(ref(n));
        return hold(`not picked: models.build names no size ${sized} candidate whose agent runs a worker in workerPermissionMode ${poll.cfg.workerPermissionMode} and has no refusal that holds`);
      }
      const first = risky || retry;
      const issueRole = { build: own, risk, session: repoSession, ...risky ? { critical: true } : {}, ...retry ? { retry: true } : {} };
      const now = (first ? hostRoom : admitted)(poll, issueRole);
      const overridden = overrideOf(issue);
      const limit2 = now.fits || overridden ? scopeHeld(poll, repo, true, candidate.files) : null;
      if (!now.fits && !overridden || limit2) {
        if (!limit2?.startsWith("area ")) {
          poll.issuesRead.delete(issue.queued === void 0 ? repo.toLowerCase() : QUEUE_READ);
          if (now.fits || !first) waiting(!now.fits);
        }
        return hold(`not picked: it waits for room under ${limit2 ?? "the worker cap"}`);
      }
      const item = trackerOf(home).read(home, n, !inside);
      if (item.pullRequest || item.number !== n || item.state !== "OPEN" || !sameRepo(item.repo, home)) return hold(`not started: it is no longer an open issue of ${home}`, null);
      const has = item.labels.map((l) => l.name.toLowerCase());
      const claimed = [names.session, names.needsHuman, names.deferred].find((l) => has.includes(l.toLowerCase()));
      if (claimed || issue.queued === void 0 && !has.includes(ready.toLowerCase())) return hold(`not started: ${claimed ? `it has ${claimed}` : `it no longer has ${ready}`}`, null);
      const leadRisk = taskRisk(home, inside, n, item.body, item.labels.map((l) => l.name), poll);
      const found = leadRisk === "critical" || !group ? [] : group.issues.slice(1).flatMap((m) => {
        try {
          const it = trackerOf(home).read(home, m, false), h = it.labels.map((l) => l.name.toLowerCase());
          const ok = !it.pullRequest && it.number === m && it.state === "OPEN" && it.repo.toLowerCase() === home.toLowerCase() && h.includes(ready.toLowerCase()) && ![names.session, names.needsHuman, names.deferred].some((l) => h.includes(l.toLowerCase())) && trusted(it) && !appPending(it);
          const itRisk = ok ? taskRisk(home, inside, m, it.body, it.labels.map((l) => l.name), poll) : "critical";
          if (itRisk === "critical") return [];
          const stop = readyHold(cfg.flow.points.ready.before, { repo, issue: m, title: it.title, labels: it.labels.map((l) => l.name), risk: itRisk, branch: branchOf(branchStem(null, m), it.title, it.labels.map((l) => l.name)) });
          if (stop) {
            note(poll, ref(m), `not batched with #${n}: ${stop}`);
            return [];
          }
          return [{ item: it, risk: itRisk }];
        } catch (e) {
          log(`${ref(m)}: not batched with #${n}, read failed: ${message(e)}`, "warn");
          return [];
        }
      });
      const out = new Set(group?.issues.slice(1).filter((m) => !found.some((b) => b.item.number === m)));
      const batched = found.filter((b) => {
        if (!(candidates.find((c) => c.number === b.item.number)?.blockers ?? []).some((x) => out.has(Number(x.slice(1))))) return true;
        out.add(b.item.number);
        return false;
      });
      const freshRisk = batched.reduce((r, b) => higher(r, b.risk), leadRisk);
      const freshRisky = freshRisk === "critical";
      const freshLevelBuild = cfg.models.levels?.build[freshRisk] ?? build;
      const freshOwn = freshRisky || retry ? freshLevelBuild : buildFor(freshLevelBuild, sizeOfAll([item.body, ...batched.map((b) => b.item.body)].map(size)));
      const reviewAfter = reviewAfterOf(freshRisk, cfg);
      const models = runModels(home, n, ref(n), item.labels.map((l) => l.name), freshRisk, cfg, (login) => writes(login) || trustedAuthors.some((a) => a.toLowerCase() === login.toLowerCase()), poll);
      if (models === null) {
        poll.issuesRead.delete(issue.queued === void 0 ? repo.toLowerCase() : QUEUE_READ);
        return hold("not started: its model override (overrides.json or its labels) was not read, tried again next poll");
      }
      const effectiveRole = { build: models.build ? { candidates: models.build.candidates } : freshOwn, risk: freshRisk, session: repoSession, ...freshRisky ? { critical: true } : {}, ...retry ? { retry: true } : {}, ...models.build ? { override: true } : {} };
      const candidateRoom = freshRisk === risk && !models.build && now.fits ? now : (freshRisky || retry ? hostRoom : admitted)(poll, effectiveRole);
      if (!candidateRoom.fits) {
        poll.issuesRead.delete(issue.queued === void 0 ? repo.toLowerCase() : QUEUE_READ);
        if (overridden && !now.fits && !first) waiting(true);
        return hold(`not picked: ${models.build ? candidateRoom.line : "it waits for room under the worker cap"}`);
      }
      const comments = trackerOf(home).comments(home, n, false);
      const pushed = inside ? retriedBranch(comments, poll.self ?? "", n) : void 0;
      const kept = pushed !== void 0 && headOf({ repo, branch: pushed }) !== null ? pushed : void 0;
      const outside = inside ? void 0 : { tracker: home, ref: ref(n) };
      const stack = stacked.get(n);
      const into = stack?.base ?? base;
      const trustedBrief = workerBrief({ repo, number: n, ...outside ? { outside } : {}, title: item.title, labels: item.labels.map((l) => l.name), base: into, issue: item, comments, trusted, template: readFileSync(WORKER, "utf8"), kept, facts: "", reviewAfter });
      if (!trustedBrief) {
        if (appPending(item)) {
          poll.issuesRead.delete(issue.queued === void 0 ? repo.toLowerCase() : QUEUE_READ);
          return hold("not started: its body is by a bot, and the GitHub App bot login was not read this poll");
        }
        return hold(`not started: ${bodyToOwner(home, n, item, ready, issue.queued !== void 0)}`, null);
      }
      const stepHeld = readyHold(cfg.flow.points.ready.before, { repo, ...inside ? {} : { tracker: home }, issue: n, title: item.title, labels: item.labels.map((l) => l.name), risk: freshRisk, branch: trustedBrief.branch });
      if (stepHeld) {
        if (group) unbatched.add(ref(n));
        return hold(`not started: ${stepHeld}`);
      }
      const labels = item.labels.map((l) => l.name);
      let picked2;
      try {
        picked2 = batched.length ? { template: cfg.flow.batch.flow[freshRisk], layer: "default" } : pickTemplate(cfg.flow, { risk: freshRisk, repo, paths: [], labels }, pickAt(clone(), base, repo));
      } catch (e) {
        if (e instanceof FlowValidationError) return hold(`not started: ${e.message}`);
        throw e;
      }
      const { template } = picked2;
      const continues = headOf({ repo, branch: trustedBrief.branch }) !== null;
      let runId;
      try {
        runId = startFlowRun({ repo, clone: clone(), base: into, ...stack ? { stack: stack.parent } : {}, branch: trustedBrief.branch, issue: n, ...inside ? {} : { tracker: home, key: issue.key === true }, ...issue.queued === void 0 ? {} : { queued: true }, ...retry ? { retry: true } : {}, ...batched.length ? { batch: { issues: batched.map((b) => ({ number: b.item.number, title: b.item.title, body: b.item.body })), hardFiles: cfg.flow.batch.hardFiles } } : {}, body: item.body, risk: freshRisk, labels, models, continues, taskKeys: [key(home, n), ...batched.map((b) => key(home, b.item.number))], template, step: picked2.step, sandbox: poll.cfg.sandbox, files: candidate.files, config: cfg }, flowHooks);
      } catch (e) {
        if (e instanceof FlowValidationError || e instanceof FlowNotFoundError) {
          if (batched.length) unbatched.add(ref(n));
          return hold(`not started: ${e.message}`);
        }
        throw e;
      }
      unbatched.delete(ref(n));
      const run = reduceRun(runId, readJournal(runId).events);
      if (run.status === "ended") return hold(`not started: flow run ${runId} ended ${run.outcome ?? ""} at its start: ${run.reason ?? ""}`, null);
      poll.running.add(branchKey(repo, trustedBrief.branch));
      poll.runFiles.set(branchKey(repo, trustedBrief.branch), candidate.files);
      if (inside) record({ event: "claimed", at: (/* @__PURE__ */ new Date()).toISOString(), repo, issue: n, pr: null }, ref(n));
      let claim = "";
      try {
        addLabel(home, n, "issue", names.session);
        if (inside) dropLabel(home, n, "issue", ready);
      } catch (e) {
        claim = `; claim not labelled, the run holds it: ${message(e)}`;
      }
      started.push(n);
      for (const b of batched) {
        const m = b.item.number;
        record({ event: "claimed", at: (/* @__PURE__ */ new Date()).toISOString(), repo, issue: m, pr: null }, ref(m));
        try {
          addLabel(home, m, "issue", names.session);
          dropLabel(home, m, "issue", ready);
        } catch (e) {
          claim += `; ${ref(m)}'s claim not labelled, the run holds it: ${message(e)}`;
        }
        started.push(m);
      }
      board(blockersRead, started);
      if (batched.length) try {
        settleHand(repo, [n, ...batched.map((b) => b.item.number)]);
      } catch (e) {
        note(poll, "batches", `hand group not settled: ${message(e)}`, "warn");
      }
      return note(poll, ref(n), `flow run ${runId} of ${template} ${continues ? "continues" : "started on"} ${trustedBrief.branch}${batched.length ? ` with ${batched.map((b) => ref(b.item.number)).join(", ")}` : ""}${claim}`);
    });
  }
}
function pollShape(repo, clone, base, cfg, writes, poll) {
  const names = labelsOf(repo);
  const label = names.shape;
  createLabels(repo, [[label, "Shaped by a CedarLoom flow run"]], poll);
  const taken = takenIn(repo);
  const issues = trackerOf(repo).list(repo, { state: "open", label, limit: 100 }).filter((i) => !taken.has(i.number) && !i.labels.some((l) => [names.session, names.needsHuman].some((name) => sameLabel(l.name, name))));
  if (!issues.length) return note(poll, `${repo} shape issues`, "none");
  const labeler = labelerOf(repo, label, poll);
  const trusted = trusts({ trustedAuthors: withBot(cfg.trustedAuthors, cfg.providers.issues === "github" ? poll.appBot : null) }, writes);
  const { flow: template } = cfg.flow.triggers["shape"];
  for (const i of issues) {
    const n = i.number, at = `${repo}#${n}`;
    const by = labeler(n, i.updatedAt);
    if (!writes(by ?? void 0)) {
      note(poll, at, `no shape run: ${by ?? "an unknown account"} added ${label} without write access`);
      continue;
    }
    const item = trackerOf(repo).read(repo, n);
    if (item.pullRequest || item.number !== n || item.state !== "OPEN" || !sameRepo(item.repo, repo)) continue;
    const has = item.labels.map((l) => l.name);
    if (!has.some((l) => sameLabel(l, label)) || has.some((l) => [names.session, names.needsHuman].some((name) => sameLabel(l, name)))) continue;
    if (!trusted(item)) {
      if (!(cfg.providers.issues === "github" && poll.appBot === void 0 && authorLogin(item.author).endsWith("[bot]"))) note(poll, at, `no shape run: ${bodyToOwner(repo, n, item, label, false)}`);
      continue;
    }
    const branch = shapeBranch(n);
    const runId = startFlowRun({ repo, clone: clone(), base, branch, issue: n, body: item.body, risk: taskRisk(repo, true, n, item.body, has, poll), labels: has, taskKeys: [key(repo, n)], template, sandbox: poll.cfg.sandbox, files: [], config: cfg }, flowHooks);
    const run = reduceRun(runId, readJournal(runId).events);
    if (run.status === "ended") {
      note(poll, at, `no shape run: flow run ${runId} ended ${run.outcome ?? ""} at its start: ${run.reason ?? ""}`);
      continue;
    }
    record({ event: "claimed", at: (/* @__PURE__ */ new Date()).toISOString(), repo, issue: n, pr: null }, at);
    let claim = "";
    try {
      addLabel(repo, n, "issue", names.session);
      dropLabel(repo, n, "issue", label);
    } catch (e) {
      claim = `; claim not labelled, the run holds it: ${message(e)}`;
    }
    note(poll, at, `flow run ${runId} of ${template} started on ${branch}${claim}`);
  }
}
const shapeBranch = (n) => `shape/${n}`;
function holdRunSlots(poll, repos) {
  const watched = new Set(repos.map(([r]) => r.toLowerCase()));
  for (const r of openFlowRuns()) {
    if (r.repo === null || !watched.has(r.repo.toLowerCase()) || r.branch === null || r.pr !== null || r.issue !== null && r.branch === shapeBranch(r.issue)) continue;
    const slot = branchKey(r.repo, r.branch);
    poll.running.add(slot);
    poll.runFiles.set(slot, runFilesOf(r));
  }
}
function releaseStaleClaims(repo, cfg, poll) {
  if (cfg.providers.issues !== "github" || poll.takes.partial) return;
  const flows = listRuns({ only: isFlowRun });
  if (flows.unreadable.length) return;
  const open = openFlowRuns(flows.runs);
  const names = labelsOf(repo);
  const tracker = trackerOf(repo);
  const chained = chainHeld(repo);
  const tracked = (n) => poll.jobs.some((j) => !j.handled && j.issue === n && sameRepo(homeOf(j), repo)) || open.some((r) => (r.issue === n || r.batch?.issues.includes(n)) && sameRepo(issueHome(r), repo)) || chained.has(n) || Object.hasOwn(poll.takes.claims, key(repo, n));
  for (const { number: n } of tracker.list(repo, { state: "open", label: names.session, limit: 100 })) {
    if (tracked(n)) continue;
    try {
      const labelled = labelTimes(repo, n, true)("labeled", names.session);
      const beat = labelled === null ? null : claimOf(tracker.comments(repo, n, false), labelled)?.at ?? null;
      if (!staleClaim({ tracked: false, labelled, beat, hours: cfg.sessionHours, now: Date.now() })) continue;
      dropLabel(repo, n, "issue", names.session);
      tracker.comment(repo, n, staleComment(cfg.sessionHours, names.session, `${repo}#${n}`));
      log(`${repo}#${n}: ${names.session} removed, no worker or flow run on it and no heartbeat for ${cfg.sessionHours} hours`);
    } catch (e) {
      log(`${repo}#${n}: claim not released: ${message(e)}`, "warn");
    }
  }
}
const takenIn = (repo) => new Set(openFlowRuns().flatMap((r) => sameRepo(issueHome(r), repo) ? [r.issue, ...r.batch?.issues ?? []] : []));
const higher = (a, b) => b !== void 0 && RISKS.indexOf(b) > RISKS.indexOf(a) ? b : a;
const milestones = /* @__PURE__ */ new Map();
const unbatched = /* @__PURE__ */ new Set();
const MILESTONES_KEPT = 2e3;
function milestoneOf(home, i) {
  const at = `${key(home, i.number)}@${i.updatedAt}`;
  if (!milestones.has(at)) {
    if (milestones.size >= MILESTONES_KEPT) milestones.clear();
    try {
      milestones.set(at, trackerOf(home).view(home, i.number).milestone);
    } catch {
      return null;
    }
  }
  return milestones.get(at) ?? null;
}
const isOverrideLabel = (home, name) => {
  const { model, effort, vendor } = labelsOf(home);
  return overrideLabel({ model: [fold(model)], effort: [fold(effort)], vendor: [fold(vendor)] }, name);
};
function runModels(home, n, task, labels, risk, cfg, trusted, poll) {
  const at = `${task} model override`;
  let stored;
  try {
    const gone = clearExpired();
    for (const g of gone) note(poll, `${g} model override`, "expired and cleared");
    stored = storedOf(readOverrides(), task);
  } catch (e) {
    note(poll, at, `not read: ${message(e)}`, "warn");
    return null;
  }
  const marked = labels.filter((l) => isOverrideLabel(home, l));
  let sources = [];
  let ignored = [];
  if (stored) {
    const own = storedSources(stored.texts, stored.from);
    if ("problems" in own) ignored = own.problems.map((p) => shownIgnored({ what: `${stored.from}: ${p.what}`, why: p.why }));
    else sources = own;
    ignored = [...ignored, ...marked.map((l) => shownIgnored({ what: l, why: "the override set with cedarloom model replaces the labels" }))];
  } else if (marked.length) {
    let added;
    try {
      const item = trackerOf(home).labelled([{ repo: home, number: n }])[0];
      if (!item) {
        note(poll, at, "not read: the label history has no entry for it", "warn");
        return null;
      }
      added = item.added;
    } catch (e) {
      note(poll, at, `not read: ${message(e)}`, "warn");
      return null;
    }
    const key2 = `${home.toLowerCase()}#${n}`;
    const ends = readTasks(TASKS).flatMap((e) => e.event === "ended" ? [e] : []);
    const ofIssue = (e) => sameRepo(e.tracker ?? e.repo, home) && e.issue === n;
    const prs = new Set([...ends.filter((e) => ofIssue(e) && e.pr !== null), ...poll.jobs.filter((j) => j.pr !== void 0 && keysOf(j, poll.jobs).includes(key2))].map((e) => `${e.repo.toLowerCase()}#${e.pr}`));
    const ran = [
      ...ends.filter((e) => ofIssue(e) || e.pr !== null && prs.has(`${e.repo.toLowerCase()}#${e.pr}`)).map((e) => [Date.parse(e.start), Date.parse(e.at)]),
      ...poll.jobs.filter((j) => !j.handled && keysOf(j, poll.jobs).includes(key2)).map((j) => [Date.parse(j.started), Infinity])
    ];
    ({ sources, ignored } = labelSources(labels, labelsOf(home), added, trusted, (time) => ran.some(([from = 0, to = 0]) => Date.parse(time) >= from && Date.parse(time) <= to)));
  }
  if (!sources.length && !ignored.length) return {};
  const models = resolveClass(sources, cfg, risk);
  const all = [...ignored, ...models.ignored ?? []];
  if (all.length) note(poll, at, `ignored: ${all.map((i) => `${i.what}: ${i.why}`).join("; ")}`, "warn");
  return all.length ? { ...models, ignored: all } : models;
}
function resolveClass(sources, cfg, risk, steps) {
  const { bases, floors } = classModels(cfg.models, risk);
  return resolveRunModels(sources, bases, risk, { agents: cfg.agents, grades: cfg.grades }, floors, steps);
}
const taskRisk = (home, inside, n, body, labels, poll) => labelRisk(issueRisk(body), labels, labelsOf(home).risk, (label) => inside && ownerAdded(home, n, label, poll));
function ownerAdded(repo, n, label, poll) {
  const last = trackerOf(repo).labelled([{ repo, number: n }])[0]?.added.filter((e) => e.label.toLowerCase() === label.toLowerCase()).at(-1);
  return last !== void 0 && Date.parse(last.labelUpdatedAt) <= Date.parse(last.at) && last.actor?.toLowerCase() === (poll.self ||= ownRepository().login()).toLowerCase();
}
const labelerOf = (repo, label, poll) => (n, updatedAt) => {
  const at = `${key(repo, n)} ${label.toLowerCase()}`;
  const known = poll.labelers.get(at);
  if (known?.updatedAt === updatedAt) return known.login;
  const login = trackerOf(repo).timeline(repo, n).filter((e) => e.event === "labeled" && e.label?.toLowerCase() === label.toLowerCase()).at(-1)?.actor ?? null;
  poll.labelers.set(at, { updatedAt, login });
  return login;
};
function createLabels(repo, labels, poll) {
  const labelKey = `${repo.toLowerCase()} ${labels[0][0].toLowerCase()}`;
  if (poll.readyLabelled.has(labelKey)) return;
  for (const [name, description] of labels) try {
    trackerOf(repo).createLabel(repo, { name, description, color: "ededed" });
  } catch (e) {
    if (!/already exists/.test(String(e.stderr ?? ""))) throw e;
  }
  poll.readyLabelled.add(labelKey);
}
function bodyToOwner(repo, n, item, ready, queued) {
  const by = item.author ?? "a deleted account";
  const why = `its body is by ${by}, whose text does not count, or was edited by an account whose text does not`;
  toOwner(repo, n, `No CedarLoom worker started for this issue: ${why}`, ready, queued, null);
  dropLabel(repo, n, "issue", ready);
  return `${why}; labelled ${labelsOf(repo).needsHuman}`;
}
function readyComments(repo, issues, failing, { labelled, trusted, appPending, ready, outside }, poll) {
  let all = {};
  try {
    const kept = readJson(READY_COMMENTS, {});
    if (kept && typeof kept === "object" && !Array.isArray(kept)) all = kept;
  } catch {
  }
  const mine = Object.fromEntries(Object.entries(all[repo.toLowerCase()] ?? {}).filter(([n]) => !labelled || issues.some((i) => String(i.number) === n)));
  for (const { number, problems } of failing) {
    const issue = issues.find((i) => i.number === number);
    const hash = createHash("sha256").update(issue?.body ?? "").digest("hex");
    if (mine[number] === hash) continue;
    const text = `No CedarLoom worker starts for this issue yet: its body fails the ready check.

${fenced(problems.join("\n"))}

Edit the body to fix them, and the watcher checks it again on its next ready read.`;
    try {
      const item = trackerOf(repo).read(repo, number, outside);
      if (!trusted(item) && appPending(item)) {
        poll.issuesRead.delete(issue?.queued === void 0 ? repo.toLowerCase() : QUEUE_READ);
        note(poll, `${key(repo, number)} ready check`, "not commented: its body is by a bot, and the GitHub App bot login was not read this poll");
        continue;
      }
      if (!trusted(item)) {
        note(poll, `${key(repo, number)} ready check`, bodyToOwner(repo, number, item, ready, issue?.queued !== void 0));
        continue;
      }
      trackerOf(repo).comment(repo, number, agentPost(text));
      mine[number] = hash;
    } catch (e) {
      note(poll, `${key(repo, number)} ready check`, `comment failed: ${message(e)}`, "warn");
    }
  }
  try {
    writeJson(READY_COMMENTS, { ...all, [repo.toLowerCase()]: mine });
  } catch (e) {
    note(poll, "ready comments", `not written: ${message(e)}`, "error");
  }
}
function treeOf(repo, head, base, poll) {
  const kept = (poll.trees ??= /* @__PURE__ */ new Map()).get(repo.toLowerCase());
  if (head !== void 0 && kept?.head === head) return kept.files;
  const tracked = repositoryOf(repo).treeFiles(repo, head ?? base);
  if (head !== void 0) poll.trees.set(repo.toLowerCase(), { head, files: tracked });
  return tracked;
}
function readPrFiles(repo, prs, poll) {
  const unread = prs.filter((pr) => poll.prFiles.get(key(repo, pr.number))?.head !== pr.headRefOid);
  if (unread.length) for (const got of repositoryOf(repo).headFiles(repo, unread.map((pr) => pr.number))) poll.prFiles.set(key(repo, got.number), { head: got.head, files: got.files });
  const open = new Set(prs.map((pr) => key(repo, pr.number)));
  for (const k of poll.prFiles.keys()) if (k.startsWith(`${repo.toLowerCase()}#`) && !open.has(k)) poll.prFiles.delete(k);
}
function retriedBranch(comments, self, n) {
  const post = comments.findLast((c) => retryPost(c.author, c.body, self));
  const named = post?.body?.slice(RETRY.length).match(new RegExp(`${RETRY_BRANCH} \`([^\`]+)\``))?.[1];
  return named !== void 0 && new RegExp(`^(?:feat|fix)/${n}-[a-z0-9-]+$`).test(named) ? named : void 0;
}
const openBlockers = (repo, n, key2 = false) => trackerOf(repo).blockers(repo, n, true).filter((b) => b.state === "OPEN").map((b) => key2 ? `${b.repo}-${b.number}` : `${b.repo}#${b.number}`);
function pullState(ref) {
  const [, repo = "", n = ""] = /^(.+)#(\d+)$/.exec(ref) ?? [];
  try {
    const { state, merged } = repositoryOf(repo).pullRequestState(repo, n);
    return merged ? "merged" : state === "open" ? "open" : "closed";
  } catch (e) {
    return { unread: String(e.stderr || e.message).trim().split("\n")[0] ?? "" };
  }
}
function flowEnded(state, again = false) {
  const { repo, issue } = state;
  if (repo === null) return;
  if (state.template === "builtin/maintain" && state.outcome === "done") {
    let drafts = null;
    try {
      drafts = runDrafts(state);
    } catch (e) {
      log(`${repo} flow run ${state.runId}: its drafts not read, so no plan filed: ${message(e)}`, "warn");
    }
    if (drafts !== null) try {
      log(`${repo} flow run ${state.runId}: ${filedPlan(repo, drafts)}`);
    } catch (e) {
      log(`${repo} flow run ${state.runId}: its plan not filed, tried again next poll: ${message(e)}`, "warn");
      if (!again) try {
        unsettled(state.runId, false);
      } catch (f) {
        log(`${repo} flow run ${state.runId}: its unsettled end not recorded, so it is not tried again: ${message(f)}`, "error");
      }
      return;
    }
  }
  if (!again && state.next.length > 0 && !chainGoesOn(state)) try {
    unsettled(state.runId, true);
  } catch (e) {
    log(`${repo} flow run ${state.runId}: its early record not dropped: ${message(e)}`, "warn");
  }
  if (state.next.length > 0 && state.chainDepth >= MAX_CHAIN_DEPTH) log(`${repo} flow run ${state.runId}: its chain ${state.chainOf ?? ""} is ${MAX_CHAIN_DEPTH} deep, so ${state.next[0]} does not follow`, "warn");
  if (chainGoesOn(state)) {
    if (again) return;
    try {
      unsettled(state.runId, false);
    } catch (e) {
      log(`${repo} flow run ${state.runId}: its chain's next run not recorded, so none starts: ${message(e)}`, "error");
    }
    try {
      addLabel(repo, issue, "issue", labelsOf(repo).session);
    } catch (e) {
      log(`${repo}#${issue}: flow run ${state.runId}: its chain's claim not labelled: ${message(e)}`, "warn");
    }
    return;
  }
  if (issue === null && state.trigger !== null) return triggerRunEnded(state, null, again);
  if (issue === null) {
    let red;
    try {
      red = redOf(state);
    } catch (e) {
      log(`${repo} flow run ${state.runId} ended, its start not read, tried again next poll: ${message(e)}`, "warn");
      if (!again) try {
        unsettled(state.runId, false);
      } catch (f) {
        log(`${repo} flow run ${state.runId}: its unsettled end not recorded, so it is not tried again: ${message(f)}`, "error");
      }
      return;
    }
    return red ? redEnded(state, red, again) : alertRunEnded(state, again);
  }
  const home = issueHome(state);
  if (state.trigger !== null) return triggerRunEnded(state, { home, issue }, again);
  try {
    leavePullRequest(state);
    const { ready, shape } = labelsOf(repo);
    const label = state.branch === shapeBranch(issue) ? shape : ready;
    const ended = state.steps.filter((x) => x.endedAt !== null).sort((a, b) => Date.parse(a.endedAt) - Date.parse(b.endedAt));
    const failed = ended.filter((x) => x.transition === "fail"), last = failed.at(-1);
    const siblings = last !== void 0 && ended.slice(ended.indexOf(last) + 1).every((x) => (x.branchPath?.length ?? 0) > 0 || x.target !== void 0);
    const failure = state.outcome === "failed" && state.pr === null && label === ready && state.batch === null && siblings && failed.every((x) => x.failure !== void 0) ? last.failure : void 0;
    const ask = failure ? levelAt(askOf(repo, "questions"), state.risk ?? "routine") : "always";
    let retried = false;
    if (failure && ask !== "always" && !again) {
      try {
        retried = retryOnce({ repo, branch: state.branch ?? "", issue, ready, ...state.risk ? { risk: state.risk } : {}, ...state.tracker === null ? {} : { tracker: state.tracker }, ...state.queued ? { queued: true } : {} }, failure, ask, ownRepository().login());
      } catch (e) {
        log(`${home}#${issue}: flow run ${state.runId} not retried, so it goes to you: ${message(e)}`, "warn");
      }
    }
    if (retried) {
      log(`${home}#${issue}: flow run ${state.runId} ${failure} without a pull request, retried once by needsHuman ${ask}`);
      return;
    }
    for (const n of [issue, ...state.batch?.issues ?? []]) {
      dropLabel(home, n, "issue", labelsOf(home).session);
      if (state.tracker === null) dropLabel(home, n, "issue", label);
      const why = `Flow run ${state.runId} of ${state.template} ended ${state.outcome}`;
      if (!["done", "merged", "proposals-only"].includes(state.outcome ?? "")) {
        const atNever = askOf(repo, "questions") === "never" ? { self: state.tracker === null ? ownRepository().login() : null, since: state.startedAt ?? "" } : void 0;
        const said = !atNever && again && trackerOf(home).comments(home, n, false).some((p) => byAgent(p.body) && p.body?.startsWith(`${why};`));
        toOwner(home, n, said ? null : `${why}; \`cedarloom run show ${state.runId}\` says why`, label, state.queued, null, atNever);
      }
    }
    if (again) unsettled(state.runId, true);
  } catch (e) {
    log(`${home}#${issue}: flow run ${state.runId} ended, its labels not settled, tried again next poll: ${message(e)}`, "warn");
    if (!again) try {
      unsettled(state.runId, false);
    } catch (f) {
      log(`${home}#${issue}: flow run ${state.runId}: its unsettled end not recorded, so it is not tried again: ${message(f)}`, "error");
    }
  }
}
const chainGoesOn = (state) => state.next.length > 0 && state.issue !== null && state.tracker === null && state.chainDepth < MAX_CHAIN_DEPTH && CHAIN_GO_ON.includes(state.outcome);
function needsHumanHolds(repo, pr, verdicts, label) {
  if (!holdsHuman(verdicts)) return false;
  const { labelled, unlabelled } = ownerAnswer(repo, pr, label, repoConfig(repo)?.cfg.trustedAuthors ?? [], ownRepository().login());
  return holdsHuman(ownerCleared(verdicts, labelled, unlabelled));
}
function followChains(repo, clone, base, cfg, writes, poll) {
  const labels = labelsOf(repo);
  const trusted = trusts({ trustedAuthors: withBot(cfg.trustedAuthors, cfg.providers.issues === "github" ? poll.appBot : null) }, writes);
  const appBotUnread = cfg.providers.issues === "github" && poll.appBot === void 0;
  for (const runId of Object.keys(readJson(UNSETTLED, {}))) {
    const { events } = readJournal(runId);
    const parent = events.length ? reduceRun(runId, events) : null;
    if (parent === null || parent.status !== "ended" || !sameRepo(parent.repo, repo) || !chainGoesOn(parent)) continue;
    const own = parent.issue, next = parent.next[0], at = `${repo}#${own}`;
    const last = parent.steps.filter((x) => x.endedAt !== null).sort((a, b) => Date.parse(a.endedAt) - Date.parse(b.endedAt)).at(-1);
    const named = last?.filed ?? [own];
    const since = last?.startedAt ?? parent.startedAt ?? "";
    const children = () => listRuns({ only: isFlowRun }).runs.filter((r) => r.parentRunId === parent.runId);
    let waits = false;
    for (const n of named) {
      if (children().some((r) => r.issue === n)) continue;
      const why = linkRefusal(repo, n, own, since, labels, trusted, appBotUnread);
      let hold = null;
      if (typeof why !== "string") try {
        hold = linkHold(repo, n, why, cfg, labels.deferred, linkRisk(repo, n, why, parent, poll));
      } catch (e) {
        hold = `its blockers not read: ${message(e)}`;
      }
      if (why === "wait" || hold !== null) {
        waits = true;
        if (hold !== null) note(poll, `${repo}#${n}`, `the ${next} run after flow run ${parent.runId} waits: ${hold}`);
        continue;
      }
      if (typeof why === "string") {
        note(poll, `${repo}#${n}`, `no ${next} run after flow run ${parent.runId}: ${why}`, "warn");
        continue;
      }
      const carried = [];
      let late = false;
      if (n === own) for (const m of parent.batch ? batchIssuesOf(parent) : []) {
        const read = linkRefusal(repo, m.number, m.number, since, labels, trusted, appBotUnread);
        if (read === "wait") {
          late = true;
          break;
        }
        if (typeof read === "string") {
          note(poll, `${repo}#${m.number}`, `not carried to the ${next} run after flow run ${parent.runId}: ${read}`, "warn");
          continue;
        }
        const risk = taskRisk(repo, true, m.number, read.body, read.labels.map((l) => l.name), poll);
        let held = risk === "critical" ? "it is critical now" : null;
        if (held === null) try {
          held = linkHold(repo, m.number, read, cfg, labels.deferred, linkRisk(repo, m.number, read, parent, poll));
        } catch (e) {
          held = `its blockers not read: ${message(e)}`;
        }
        if (held !== null) {
          note(poll, `${repo}#${m.number}`, `not carried to the ${next} run after flow run ${parent.runId}: ${held}`, "warn");
          continue;
        }
        carried.push({ number: m.number, title: read.title, body: read.body, risk });
      }
      if (late) {
        waits = true;
        continue;
      }
      if (!startLink(repo, n, why, parent, carried, clone, base, cfg, poll)) waits = true;
    }
    if (waits) continue;
    try {
      if (!openFlowRuns().some((r) => r.issue === own && sameRepo(issueHome(r), repo))) dropLabel(repo, own, "issue", labels.session);
      for (const m of parent.batch?.issues ?? []) {
        if (openFlowRuns().some((r) => (r.issue === m || r.batch?.issues.includes(m)) && sameRepo(issueHome(r), repo))) continue;
        dropLabel(repo, m, "issue", labels.session);
        const why = `Flow run ${parent.runId} of batch with #${own} ended, and its chain went on without this issue; \`cedarloom run show ${parent.runId}\` says more`;
        const said = trackerOf(repo).comments(repo, m, false).some((p) => byAgent(p.body) && p.body?.startsWith(`${why},`));
        toOwner(repo, m, said ? null : why, labels.ready, false, null);
      }
      unsettled(parent.runId, true);
    } catch (e) {
      note(poll, at, `flow run ${parent.runId}: its chain's end not settled, tried again next poll: ${message(e)}`, "warn");
    }
  }
}
function chainHeld(repo) {
  return new Set(Object.keys(readJson(UNSETTLED, {})).flatMap((runId) => {
    try {
      const { events } = readJournal(runId);
      const s = events.length ? reduceRun(runId, events) : null;
      return s !== null && s.status === "ended" && chainGoesOn(s) && sameRepo(s.repo, repo) ? [s.issue, ...s.batch?.issues ?? []] : [];
    } catch {
      return [];
    }
  }));
}
const linkRisk = (repo, n, item, parent, poll) => RISKS[Math.max(RISKS.indexOf(taskRisk(repo, true, n, item.body, item.labels.map((l) => l.name), poll)), RISKS.indexOf(parent.risk ?? "routine"))];
function startLink(repo, n, item, parent, carried, clone, base, cfg, poll) {
  const next = parent.next[0], labels = item.labels.map((l) => l.name);
  const branch = branchOf(branchStem(null, n), item.title, labels);
  try {
    const risk = carried.reduce((r, c) => higher(r, c.risk), linkRisk(repo, n, item, parent, poll));
    const child = startFlowRun({ repo, clone: clone(), base, branch, issue: n, body: item.body, risk, labels, continues: headOf({ repo, branch }) !== null, taskKeys: [key(repo, n), ...carried.map((i) => key(repo, i.number))], ...carried.length ? { batch: { issues: carried.map(({ number, title, body }) => ({ number, title, body })), hardFiles: parent.batch.hardFiles } } : {}, template: next, links: { of: parent.chainOf, next: parent.next.slice(1) }, chain: { parentRunId: parent.runId, depth: parent.chainDepth + 1 }, sandbox: poll.cfg.sandbox, files: [], config: cfg }, flowHooks);
    for (const m of [n, ...carried.map((c) => c.number)]) record({ event: "claimed", at: (/* @__PURE__ */ new Date()).toISOString(), repo, issue: m, pr: null }, `${repo}#${m}`);
    const { session, ready } = labelsOf(repo);
    try {
      addLabel(repo, n, "issue", session);
      dropLabel(repo, n, "issue", ready);
    } catch (e) {
      note(poll, `${repo}#${n}`, `claim not labelled, the run holds it: ${message(e)}`, "warn");
    }
    note(poll, `${repo}#${n}`, `flow run ${child} of ${next} started on ${branch}, after flow run ${parent.runId} of chain ${parent.chainOf}`);
    return true;
  } catch (e) {
    if (e instanceof FlowValidationError || e instanceof FlowNotFoundError) {
      note(poll, `${repo}#${n}`, `no ${next} run after flow run ${parent.runId}: ${message(e)}`, "warn");
      return true;
    }
    note(poll, `${repo}#${n}`, `the ${next} run after flow run ${parent.runId} not started, tried again next poll: ${message(e)}`, "warn");
    return false;
  }
}
function linkRefusal(repo, n, own, since, labels, trusted, appBotUnread) {
  let item;
  try {
    item = trackerOf(repo).read(repo, n);
  } catch (e) {
    const gone = /HTTP 404|HTTP 410/.test(`${message(e)} ${String(e.stderr ?? "")}`);
    if (gone) return `#${n} is gone`;
    log(`${repo}#${n}: not read for its chain's next run, tried again next poll: ${message(e)}`, "warn");
    return "wait";
  }
  if (item.pullRequest || item.number !== n || !sameRepo(item.repo, repo)) return `#${n} is no issue of ${repo}`;
  if (item.state !== "OPEN") return `#${n} is closed`;
  if (n !== own && !(Date.parse(item.at) >= Date.parse(since))) return `#${n} was not filed by the step that ended the run`;
  if (openFlowRuns().some((r) => r.issue === n && sameRepo(issueHome(r), repo))) return "another flow run holds it";
  const claimed = item.labels.find((l) => (n === own ? [labels.needsHuman] : [labels.session, labels.needsHuman]).some((name) => sameLabel(l.name, name)));
  if (claimed) return `it has ${claimed.name}`;
  if (!trusted(item)) {
    if (appBotUnread && authorLogin(item.author).endsWith("[bot]")) return "wait";
    return `its body's author ${authorLogin(item.author) || "unknown"} is not trusted`;
  }
  return item;
}
function linkHold(repo, n, item, cfg, deferred, risk) {
  if (item.labels.some((l) => sameLabel(l.name, deferred))) return `it is on hold (${deferred})`;
  const blockers = openBlockers(repo, n);
  if (blockers.length) return `blocked by ${blockers.join(", ")}`;
  const branch = branchOf(branchStem(null, n), item.title, item.labels.map((l) => l.name));
  return readyHold(cfg.flow.points.ready.before, { repo, issue: n, title: item.title, labels: item.labels.map((l) => l.name), risk, branch });
}
function leavePullRequest(state) {
  const { repo, pr } = state;
  if (repo === null || pr === null || !(state.outcome === "escalated" || state.outcome === "failed" && (state.verdicts.at(-1)?.verdict === "fail" || needsHumanHolds(repo, pr, state.verdicts.filter((v) => v.headSha === state.prHead), labelsOf(repo).needsHuman)))) return;
  if (askOf(repo, "questions") !== "never") {
    addLabel(repo, pr, "pull request", labelsOf(repo).needsHuman);
    return;
  }
  const heading = `${TOOK} leaving it open instead of asking: flow run ${state.runId}`;
  if (repositoryOf(repo).pullRequestComments(repo, pr, false).some((p) => byAgent(p.body) && p.body?.startsWith(`${heading} ended`))) return;
  const why = `flow run ${state.runId} of ${state.template} ended ${state.outcome}`;
  defaulted({ repo, n: pr, kind: "left open", ask: "never", reason: why, ...state.risk ? { risk: state.risk } : {} }, () => comment(repo, pr, `${heading} ended ${state.outcome}, and \`cedarloom run show ${state.runId}\` says why. It gets no \`${labelsOf(repo).needsHuman}\`, and nothing merges or follows up this head; a head you push goes on by the usual rules. To take it yourself, add \`${labelsOf(repo).needsHuman}\`.`));
}
function triggerRunEnded(state, at, again) {
  const where = at === null ? `${state.repo ?? ""} flow run ${state.runId}` : `${at.home}#${at.issue}: flow run ${state.runId}`;
  try {
    leavePullRequest(state);
    if (at !== null && !["done", "merged", "proposals-only"].includes(state.outcome ?? "")) {
      const { home, issue } = at;
      const why = `Flow run ${state.runId} of ${state.template}, which trigger ${state.trigger} started, ended ${state.outcome}`;
      const said = again && trackerOf(home).comments(home, issue, false).some((p) => byAgent(p.body) && p.body?.startsWith(`${why};`));
      if (!said) trackerOf(home).comment(home, issue, agentPost(`${why}; \`cedarloom run show ${state.runId}\` says why.`));
    }
    if (again || at === null) unsettled(state.runId, true);
  } catch (e) {
    log(`${where} ended, its end not settled, tried again next poll: ${message(e)}`, "warn");
    if (!again) try {
      unsettled(state.runId, false);
    } catch (f) {
      log(`${where}: its unsettled end not recorded, so it is not tried again: ${message(f)}`, "error");
    }
  }
}
function flowEnding(state) {
  if (state.repo === null || state.issue !== null && state.next.length === 0) return;
  try {
    unsettled(state.runId, false);
  } catch (e) {
    log(`${state.repo} flow run ${state.runId}: its end not recorded as unsettled first: ${message(e)}`, "warn");
  }
}
const flowHooks = { ending: flowEnding, ended: (state) => flowEnded(state) };
function openedOn(repo, branch, startedAt) {
  const at = Date.parse(startedAt);
  if (!branch || Number.isNaN(at)) return null;
  return repositoryOf(repo).pullRequests(repo, { state: "all", head: branch }).find((p) => p.headRefName === branch && !p.isCrossRepository && Date.parse(p.createdAt) >= at - 10 * 6e4 && !(p.closedAt && Date.parse(p.closedAt) < at))?.number ?? null;
}
const unsettled = (runId, settled) => edited(UNSETTLED, () => {
  const all = readJson(UNSETTLED, {});
  if (settled) delete all[runId];
  else all[runId] = (/* @__PURE__ */ new Date()).toISOString();
  writeJson(UNSETTLED, all);
});
function alertRunEnded(state, again) {
  const repo = state.repo ?? "", branch = state.branch ?? "", at = `${repo} flow run ${state.runId}`;
  try {
    const { alerts, retries } = alertsOf(state);
    if (!alerts.length) return unsettled(state.runId, true);
    const pr = state.pr ?? openedOn(repo, branch, state.startedAt ?? "");
    if (pr !== null) {
      edited(ALERTS, () => {
        const handled = readJson(ALERTS, {});
        const missing = alerts.filter((k) => !Object.hasOwn(handled, k));
        for (const k of missing) handled[k] = { job: state.runId };
        if (missing.length) writeJson(ALERTS, handled);
      });
      leavePullRequest({ ...state, pr });
      unsettled(state.runId, true);
      return;
    }
    const pushed = headOf({ repo, branch }) !== null;
    if (state.outcome === "stopped" && state.reason === CANCELLED && !pushed) {
      edited(ALERTS, () => {
        const handled = readJson(ALERTS, {});
        for (const k of alerts) if (handled[k]?.job === state.runId) {
          if (retries === null) delete handled[k];
          else handled[k] = { retry: retries };
        }
        writeJson(ALERTS, handled);
      });
    } else {
      const reason = `Flow run ${state.runId} of ${state.template} ended ${state.outcome}; \`cedarloom run show ${state.runId}\` says why.`;
      const issue = ownerIssue(repo, issueText(repo, alerts[0] ?? "", repositoryOf(repo), { run: state.runId, branch, alerts, reason, pushed }), true, retries ?? void 0);
      edited(ALERTS, () => {
        const handled = readJson(ALERTS, {});
        for (const k of alerts) handled[k] = { job: state.runId, issue };
        writeJson(ALERTS, handled);
      });
    }
    unsettled(state.runId, true);
  } catch (e) {
    log(`${at} ended, its alerts not settled, tried again next poll: ${message(e)}`, "warn");
    if (!again) try {
      unsettled(state.runId, false);
    } catch (f) {
      log(`${at}: its unsettled end not recorded, so it is not tried again: ${message(f)}`, "error");
    }
  }
}
function redEnded(state, red, again) {
  redRunEnded(state, red);
  if (again) unsettled(state.runId, true);
}
function settleFlowRuns() {
  for (const runId of Object.keys(readJson(UNSETTLED, {}))) try {
    const { events } = readJournal(runId);
    const state = events.length ? reduceRun(runId, events) : null;
    if (state !== null && state.status !== "ended") continue;
    if (state !== null && chainGoesOn(state)) continue;
    if (state !== null && (state.issue === null || !takenIn(issueHome(state)).has(state.issue))) flowEnded(state, true);
    else unsettled(runId, true);
  } catch (e) {
    log(`flow run ${runId}: its end not settled, tried again next poll: ${message(e)}`, "warn");
  }
}
export {
  factsOf,
  flowEnded,
  flowHooks,
  followChains,
  holdRunSlots,
  openBlockers,
  ownerAdded,
  pollIssues,
  pollShape,
  readPrFiles,
  releaseStaleClaims,
  resolveClass,
  settleFlowRuns,
  taskRisk
};
