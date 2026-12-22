import { runs } from "../providers/agent/contract.mjs";
import {} from "../providers/tracker/contract.mjs";
import { budget } from "../core/registry.mjs";
import { authorLogin } from "../core/precheck.mjs";
import { agentPost } from "../core/thread.mjs";
import { adoptRed, failedStep, fenced, infraReruns, isRed, PAUSED, redTask, NOT_PASSED, stepLog } from "./watch.mjs";
import { branchKey, COMMIT, log, message, namesOf, note, noteHeld, notes, repositoryOf, own, trackerOf } from "./common.mjs";
import { readJournal, reduceRun } from "../core/journal.mjs";
import { FlowValidationError } from "../core/flow.mjs";
import {} from "../core/flow-select.mjs";
import { pickAt, pickTemplate, RERUN_ASKED, startFlowRun } from "./flow-runner.mjs";
import { hostedCandidates } from "./model-servers.mjs";
import { admitted, queue, scopeHeld } from "./starts.mjs";
import { ownerIssue } from "./ends.mjs";
import { sameRepo } from "../shared/repository.mjs";
function newestRuns(repo, head) {
  const newest = /* @__PURE__ */ new Map();
  for (const r of repositoryOf(repo).headRuns(repo, head)) {
    if (!sameRepo(r.headRepository, repo)) continue;
    const k = `${r.workflowId} ${r.event}`;
    if (!newest.has(k) || (newest.get(k)?.createdAt ?? "") < r.createdAt) newest.set(k, r);
  }
  return [...newest.values()];
}
function failedRuns(repo, newest) {
  return newest.filter((r) => NOT_PASSED.includes(r.conclusion ?? "")).map((r) => ({ id: r.id, name: r.name, conclusion: r.conclusion, attempt: r.attempt, jobs: repositoryOf(repo).runJobs(repo, r.id) }));
}
const withLogs = (repo, runs2) => runs2.map((r) => ({ ...r, jobs: r.jobs.map((j) => {
  if (!failedStep(j) || j.log !== void 0 || j.unread !== void 0) return j;
  try {
    return { ...j, log: repositoryOf(repo).jobLog(repo, j.id) };
  } catch (e) {
    return { ...j, unread: message(e) };
  }
}) }));
const rerunLogs = (repo, runs2) => runs2.every((r) => r.attempt === 1) ? withLogs(repo, runs2) : runs2;
function rerunAll(repo, runs2, poll, at) {
  try {
    for (const r of runs2) repositoryOf(repo).rerunFailed(repo, r.id);
    return runs2;
  } catch (e) {
    note(poll, `${at} rerun`, `refused: ${message(e)}`, "warn");
    return [];
  }
}
const failedLogs = (runs2) => runs2.flatMap((r) => r.jobs.flatMap((j) => j.steps.filter((s) => s.conclusion === "failure").map((s) => ({ run: r.name, job: j.name, step: s.name, lines: j.unread === void 0 ? stepLog(j.log ?? "", s) : [`(log not read: ${j.unread})`] }))));
const RED_RISK = "critical";
const checkName = (k) => {
  const [kind, name, workflow] = k.split("\n");
  return kind === "run" && workflow ? `${workflow} / ${name}` : name ?? k;
};
const SHOWN_CHECKS = 3;
function redLine(oid, failed) {
  const names = (failed ?? []).map(checkName);
  const shown = names.length > SHOWN_CHECKS ? [...names.slice(0, SHOWN_CHECKS), `${names.length - SHOWN_CHECKS} more`] : names;
  return `red at ${oid.slice(0, 7)}${shown.length ? ` (${shown.join(", ")})` : ""}, merges held`;
}
const markRed = (red, repo, head) => {
  const k = repo.toLowerCase();
  if (head && isRed(head)) {
    if (red.get(k)?.oid !== head.oid) red.set(k, { oid: head.oid, since: Date.now() });
  } else if (head?.state !== "PENDING" || red.get(k)?.oid !== head.oid) red.delete(k);
};
function holdsRed(repo, oid, pr, poll) {
  if (!COMMIT.test(pr.headRefOid) || pr.headRefOid === oid) return false;
  const mark = poll.red.get(repo.toLowerCase());
  const cached = mark?.oid === oid ? mark.contains?.get(pr.headRefOid) : void 0;
  if (cached !== void 0) return cached;
  try {
    const has = repositoryOf(repo).compareStatus(repo, oid, pr.headRefOid, true) === "ahead";
    if (mark?.oid === oid) (mark.contains ??= /* @__PURE__ */ new Map()).set(pr.headRefOid, has);
    return has;
  } catch (e) {
    if (budget.paused()) throw e;
    note(poll, `${repo}#${pr.number} compare`, `not compared with ${oid.slice(0, 7)}: ${message(e)}`);
    return null;
  }
}
function fixRed(repo, base, oid, failed, clone, cfg, paused, prs, owners, fixes, poll, hooks) {
  const build = cfg.models.build;
  const at = `${repo} ${base}`;
  const red = redLine(oid, failed);
  const mark = poll.red.get(repo.toLowerCase()) ?? { oid };
  if (!mark.checked) {
    let reran = [];
    let rerunning = false;
    try {
      const newest = newestRuns(repo, oid);
      rerunning = newest.some((r) => r.attempt > 1 && r.status !== "completed");
      if (!rerunning) reran = rerunAll(repo, infraReruns(rerunLogs(repo, failedRuns(repo, newest))), poll, at);
    } catch (e) {
      note(poll, `${at} runs`, `not read: ${message(e)}`, "warn");
    }
    if (rerunning) {
      noteHeld(poll, at, `${red}, a rerun runs`, "merges");
      return null;
    }
    if (reran.length) {
      log(`${at}: ${red}, reran ${reran.map((r) => `${r.name} (${r.id})`).join(", ")}: the runs failed outside the code`, "info", "merges");
      return null;
    }
    mark.checked = true;
  }
  if (paused) {
    delete mark.adopted;
    noteHeld(poll, at, `${red}, no fix: ${PAUSED}`, "merges");
    return null;
  }
  let unknown = false;
  const contains = (pr) => {
    const has = holdsRed(repo, oid, pr, poll);
    if (has === null) unknown = true;
    return has === true;
  };
  const github = namesOf(repo).repository === "github";
  const adoptOf = (appBot) => adoptRed(prs, { base, self: poll.self ?? "", appBot, codeOwners: owners, ...mark.adopted === void 0 ? {} : { current: mark.adopted }, contains, own: (pr) => own(repo, pr.checks) });
  const adopted = adoptOf(github ? poll.appBot ?? null : null);
  if (adopted) {
    mark.adopted = adopted.number;
    noteHeld(poll, at, `${red}, adopted #${adopted.number} as the fix`, "merges");
    return adopted.number;
  }
  if (github && poll.appBot === void 0 && [...new Set(prs.map((pr) => authorLogin(pr.author?.login)))].some((login) => login.endsWith("[bot]") && adoptOf(login))) {
    noteHeld(poll, at, `${red}, the fix waits: a bot's pull request may be the fix, and the GitHub App bot login was not read this poll`, "merges", "warn");
    return null;
  }
  if (unknown) {
    noteHeld(poll, at, `${red}, the fix waits: a pull request's head was not compared with ${oid.slice(0, 7)}`, "merges", "warn");
    return null;
  }
  delete mark.adopted;
  if (!hostedCandidates(build.candidates, poll.cfg.modelServers).some((c) => runs(c.agent, poll.cfg.workerPermissionMode) && !poll.refused.has(c.agent))) {
    const none = `models.build names no candidate whose agent runs a worker in workerPermissionMode ${poll.cfg.workerPermissionMode} and has no refusal that holds`;
    noteHeld(poll, at, `${red}, no fix: ${none}`, "merges");
    return null;
  }
  const before = fixes.find(({ run, red: fixed }) => fixed.oid !== oid && (run.status === "open" || run.pr !== null && prs.some((pr) => pr.number === run.pr)));
  if (before) {
    noteHeld(poll, at, `${red}, the fix waits for the fix of ${before.red.oid.slice(0, 7)}${before.run.pr === null ? `, flow run ${before.run.runId}` : `, #${before.run.pr}`}`, "merges");
    return null;
  }
  const branch = `cedarloom/red-${oid.slice(0, 7)}`;
  queue(poll, { repo, work: "red", at, title: `${base} red at ${oid.slice(0, 7)}` }, (hold) => {
    const room = admitted(poll, { build, fix: true });
    if (!room.fits) {
      poll.redWaits.add(repo.toLowerCase());
      return hold(`${red}, the fix waits: ${room.line}`);
    }
    const limit = scopeHeld(poll, repo, false);
    if (limit) return hold(`${red}, the fix waits: ${limit}`);
    try {
      let picked;
      try {
        picked = pickTemplate(cfg.flow, { risk: RED_RISK, repo, paths: [], labels: [] }, pickAt(clone(), base, repo));
      } catch (e) {
        if (e instanceof FlowValidationError) return hold(`${red}, the fix waits: ${e.message}`);
        throw e;
      }
      const runId = startFlowRun({ repo, clone: clone(), base, branch, issue: null, red: { oid }, body: redTask({ repo, base, oid, checks: repositoryOf(repo).webUrl(repo, { kind: "checks", sha: oid }) }), risk: RED_RISK, labels: [], taskKeys: [], template: picked.template, step: picked.step, sandbox: poll.cfg.sandbox, files: [], config: cfg }, hooks);
      const run = reduceRun(runId, readJournal(runId).events);
      if (run.status === "ended") return hold(`${red}, fix not started: flow run ${runId} ended ${run.outcome ?? ""} at its start: ${run.reason ?? ""}`, null);
      poll.running.add(branchKey(repo, branch));
      poll.runFiles.set(branchKey(repo, branch), []);
      mark.fixed = true;
      noteHeld(poll, at, `${red}, fix flow run ${runId} of ${picked.template} started on ${branch}`, "merges");
    } catch (e) {
      hold(`${red}, fix not started: ${message(e)}`);
    }
  });
  return null;
}
const newestOid = (repo) => repositoryOf(repo).defaultBranchHead(repo);
const causeOf = (state) => state.pr === null ? state.steps.findLast((x) => x.reason?.startsWith(RERUN_ASKED))?.reason?.slice(RERUN_ASKED.length) || null : null;
function redRunEnded(state, { oid }) {
  const repo = state.repo ?? "", at = `${repo} red at ${oid.slice(0, 7)}`;
  const cause = causeOf(state);
  if (!cause) return;
  const seen = { seen: /* @__PURE__ */ new Map() };
  try {
    const runs2 = newestOid(repo) === oid ? failedRuns(repo, newestRuns(repo, oid)).filter((r) => r.attempt === 1) : null;
    if (runs2 === null) log(`${at}: rerun not run: the default branch has a newer commit`, "warn");
    else if (!runs2.length) log(`${at}: rerun not run: no failed run is on its first attempt`, "warn");
    else {
      const reran = rerunAll(repo, runs2, seen, at);
      if (reran.length) log(`${at}: flow run ${state.runId} found no cause in the code (${cause.split("\n")[0]}), reran ${reran.map((r) => `${r.name} (${r.id})`).join(", ")} once`);
    }
  } catch (e) {
    log(`${at}: runs not read: ${message(e)}`, "warn");
  }
}
const QUOTED_CAUSE = 300;
function redRun(repo, base, head, fixes, prs, poll) {
  const owner = `${repo} ${base} red fix`;
  const endStep = () => {
    if (notes.get(owner.toLowerCase())?.hold === "owner") note(poll, owner, "its fix is not used up");
  };
  const found = head && isRed(head) ? fixes.find(({ red }) => red.oid === head.oid) : void 0;
  if (!found || !head) return endStep();
  const { run } = found;
  const open = run.pr !== null && prs.some((pr) => pr.number === run.pr);
  const line = redLine(head.oid, head.failed);
  const state = run.status === "open" ? "runs" : `ended ${run.outcome ?? ""}`.trim();
  noteHeld(poll, `${repo} ${base}`, `${line}, fix flow run ${run.runId} of ${run.template} ${state} on ${run.branch ?? "its branch"}${open ? `, pull request #${run.pr}` : ""}`, "merges");
  if (run.status === "open" || open) return endStep();
  const cause = causeOf(run)?.split("\n")[0]?.slice(0, QUOTED_CAUSE);
  note(poll, owner, `${line.replace(", merges held", "")}: flow run ${run.runId} of ${run.template} ended ${run.outcome ?? ""} without a fix that merged, and no other starts for this commit${cause ? `; its build worker found no cause in the code: ${cause}` : ""}. Fix it yourself: ${repositoryOf(repo).webUrl(repo, { kind: "checks", sha: head.oid })}`, "warn", "owner");
}
const OFF_HEAD = ["schedule", "workflow_dispatch", "repository_dispatch", "deployment"];
const RUN_FAILED = ["failure", "timed_out", "startup_failure"];
const WORKFLOW_FAILED = "Workflow failed";
const QUOTED_STEPS = 5;
function workflowText(run, logs) {
  const more = logs.length - QUOTED_STEPS;
  return {
    title: `${WORKFLOW_FAILED}: ${run.path}`,
    body: [
      `The newest ${run.event} run of \`${run.path}\` on the default branch failed (${run.conclusion}): ${run.url}`,
      "",
      "No push runs it, so the default branch stays green. The CedarLoom watcher updates this issue on each newer failed run and closes it once one passes.",
      ...logs.length ? logs.slice(0, QUOTED_STEPS).flatMap((l) => ["", `${l.job} / ${l.step}, the last lines:`, "", fenced(l.lines.join("\n").slice(-4e3))]) : ["", "No step failed with a log: the run page shows the cause."],
      ...more > 0 ? ["", `${more} more failed steps: the run page shows them.`] : []
    ].join("\n")
  };
}
function pollWorkflows(repo, base, poll) {
  const newest = /* @__PURE__ */ new Map();
  for (const r of repositoryOf(repo).completedRuns(repo, base)) {
    if (OFF_HEAD.includes(r.event) && (newest.get(r.workflowId)?.createdAt ?? "") < r.createdAt) newest.set(r.workflowId, r);
  }
  if (!newest.size) return;
  const active = new Set(repositoryOf(repo).activeWorkflows(repo));
  for (const id of newest.keys()) if (!active.has(id)) newest.delete(id);
  if (!newest.size) return;
  const listed = trackerOf(repo).list(repo, { state: "all", search: `in:title "${WORKFLOW_FAILED}" author:@me`, limit: 100 });
  for (const run of newest.values()) {
    const at = `${repo} ${run.path}`;
    const found = listed.find((i) => i.title === `${WORKFLOW_FAILED}: ${run.path}`);
    if (run.conclusion === "success" && found?.state === "OPEN") {
      trackerOf(repo).close(repo, found.number, { comment: agentPost(`The newest ${run.event} run passed: ${run.url}`) });
      note(poll, at, `passed, owner issue #${found.number} closed`);
    } else if (RUN_FAILED.includes(run.conclusion ?? "") && !found?.body.includes(run.url)) {
      note(poll, at, `failed, owner issue #${ownerIssue(repo, workflowText(run, failedLogs(withLogs(repo, failedRuns(repo, [run])))), true, found?.number)}`);
    }
  }
}
export {
  failedLogs,
  failedRuns,
  fixRed,
  holdsRed,
  markRed,
  newestRuns,
  pollWorkflows,
  redLine,
  redRun,
  redRunEnded,
  rerunAll,
  rerunLogs,
  withLogs
};
