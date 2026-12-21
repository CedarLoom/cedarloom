import { mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join, sep } from "node:path";
import {} from "../providers/session/contract.mjs";
import { DEV_CONFIGS } from "../providers/sandbox/registry.mjs";
import { ALERT_KINDS } from "../providers/tracker/contract.mjs";
import { addedDependencies, isManifest, manifestChanges } from "./merge-checks.mjs";
import { FlowValidationError, RISKS } from "../core/flow.mjs";
import {} from "../core/flow-select.mjs";
import { inActiveHours } from "../core/triggers.mjs";
import { hookFreeGit } from "../core/git.mjs";
import { listRuns, readJournal, reduceRun } from "../core/journal.mjs";
import { freshness, holdsHuman, ruleHashOf, standing, ownerCleared } from "../core/verdict.mjs";
import { budget, unguarded } from "../core/registry.mjs";
import {} from "../shared/account-usage.mjs";
import { checkStates } from "../core/merge.mjs";
import { BRANCH, keep, RATE_LIMIT } from "../core/policy.mjs";
import { authorLogin, writers } from "../core/precheck.mjs";
import { agentPost } from "../core/thread.mjs";
import { inScope, levelAt, levelFor } from "../core/config.mjs";
import { blockedPaths, OWNER_KIND_NAMES } from "../core/owner-paths.mjs";
import { alertTask, issueText, REOPEN_DAYS, reopen, reopenText, retry, todo, triage } from "./alerts.mjs";
import {} from "./choices.mjs";
import { limitsOf, sessionOf } from "../shared/order.mjs";
import { applied, capOf, keysOf } from "./caps.mjs";
import { claimRun, gateDecision, ownerGate, takeMoved, unsandboxed } from "./run-journal.mjs";
import { alertsOf, isFlowRun, issueHome, mergeHead, openFlowRuns, pickAt, pickTemplate, redOf, startFlowRun } from "./flow-runner.mjs";
import { holdLine, mergeHolds, MERGE_HELD, verifiedTree } from "./merge-before.mjs";
import { onOf } from "../shared/metrics.mjs";
import { grade, GRADE_HIGH, gradeComment, inHours, revertRate } from "../core/grade.mjs";
import { botThreads, closing, FIX_DAYS, fixesAfter, fold, read as readTasks, REVERT_DAYS, reverts, roundGate } from "./tasks.mjs";
import { acceptedPlans, acceptOwn, acceptPlan, ownPlans } from "./plan.mjs";
import { brief, isOwnAuthor, mergeable, withoutBots, movedReviews, reviewAfterOf, reviewBrief, reviewLine, riskClass, sensitiveFiles, TOOK, conflictedFiles, mergeConflicts, generatedOnly, moreOf, namedHead, changedOwners, codeOwners, conflicted, countLine, decide, fixesBots, greenWait, held, heldThreads, hasLabel, lastPost, isRed, PAUSED, releaseComment, reruns, reviewers, rulesetTeams, mergeHold, sessionEnd, skipReason, staleSession, startedLine, WORKTREE_MINUTES, wantsReview, releaseCause, releaseOf, releaseThing } from "./watch.mjs";
import { keptBranchRules } from "./branch-rules.mjs";
import { ALERTS, askOf, branchKey, edited, headChecks, own, homeOf, UNSETTLED, noTried, noTriesOf, restarted, restartsOf, cleaned, cloneOf, comment, COMMIT, commitDate, cwds, DIR, dropLabel, HOUR, isPaused, key, labelsOf, log, message, namesOf, missingJob, note, noteHeld, notes, ownerLabel, ownerLift, ownerStep, readJson, record, repoConfig, repositoryOf, sameLabel, syncCancelled, task, TASKS, trackerOf, VERSION, writeJobs, writeJson } from "./common.mjs";
import {} from "./colab-routing.mjs";
import { admitted, ended, endWaits, kindOf, markStopped, provider, queue, resolveRoomBeforeStart, scopeHeld, startWorker } from "./starts.mjs";
import { recordRedCi, redCiContext } from "./start-points.mjs";
import { chose, closeOutside, defaulted, issueState, isTaken, labelEvents, labelTimes, ownerAnswer, ownerIssue, prOf, texts, withBot } from "./ends.mjs";
import { failedLogs, failedRuns, fixRed, holdsRed, markRed, newestRuns, pollWorkflows, redLine, redRun, rerunAll, rerunLogs, withLogs } from "./red.mjs";
import { factsOf, flowHooks, followChains, ownerAdded, pollIssues, pollShape, releaseStaleClaims } from "./issues.mjs";
import { labelRisk } from "./ready.mjs";
import { fireTriggers } from "./trigger-runner.mjs";
import { pollAnalyze } from "./runs.mjs";
const ALERT_POLL = 10 * 6e4;
const ALERT_RISK = "critical";
const ISSUES_PER_POLL = 10;
const prJobs = (poll, repo, n, branch) => poll.jobs.filter((j) => j.repo.toLowerCase() === repo.toLowerCase() && (j.pr === void 0 ? j.branch === branch : j.pr === n));
const prKeys = (poll, repo, n, branch) => [`${repo.toLowerCase()}#${n}`, ...prJobs(poll, repo, n, branch).flatMap((j) => keysOf(j, poll.jobs))];
function prTaken(poll, repo, n, branch) {
  const mine = prJobs(poll, repo, n, branch);
  const keys = prKeys(poll, repo, n, branch);
  if (mine.some((j) => !j.handled && isTaken(j))) return true;
  if (keys.some((k) => Object.hasOwn(poll.takes.claims, k))) return true;
  if (poll.takes.partial && mine.length > 0 && (poll.takes.allUnreadable || mine.some((j) => poll.takes.unreadable.includes(claimRun(j.job))))) return true;
  return false;
}
const isOwnerKind = (a) => OWNER_KIND_NAMES.includes(a);
const ownerListsOf = (cfg) => Object.fromEntries(OWNER_KIND_NAMES.map((kind) => [kind, { level: levelFor(cfg.answers, kind), ...cfg.ownerPaths[kind] }]));
function mergedAtNever(c, body, said, answers) {
  try {
    defaulted(c, (allow) => allow ? "" : comment(c.repo, c.n, body), answers);
  } catch (e) {
    said(e);
    chose(c, null, answers);
  }
}
const counted = (repo, n, body, once = false) => {
  const named = namedHead(body);
  if (named) restarted(repo, n, named);
  const why = moreOf(body);
  if (why === null) return void comment(repo, n, body);
  const taken = { repo, n, kind: "safety stop", ask: "never", reason: why };
  try {
    defaulted(taken, () => comment(repo, n, body));
  } catch (e) {
    if (once) chose(taken, null);
    throw e;
  }
};
class NextPoll extends Error {
}
const reviewThreads = (repo, n) => repositoryOf(repo).unresolvedThreads(repo, n);
function unverified(repo, n) {
  const verified = repositoryOf(repo).commitVerifications(repo, n);
  return verified.length >= 250 || verified.includes("false");
}
const COMPARED_FILES = 300;
function landedFiles(repo, pr, baseTip) {
  const { head, merge: merge2 } = repositoryOf(repo).testMerge(repo, pr.number);
  if (head !== pr.headRefOid) return `the head moved to ${head}`;
  if (!COMMIT.test(merge2)) throw new Error("not merged: GitHub has no test merge of the head");
  const parents = repositoryOf(repo).commitParents(repo, merge2);
  if (parents.length !== 2 || parents[0] !== baseTip || parents[1] !== pr.headRefOid) throw new Error(`not merged: GitHub's test merge ${merge2.slice(0, 7)} is not of the head into the base's tip`);
  const files = repositoryOf(repo).comparedFiles(repo, baseTip, merge2);
  if (!Array.isArray(files)) return "GitHub compared no files";
  if (files.length >= COMPARED_FILES) return `${files.length} changed files, the most GitHub compares`;
  return { files, merge: merge2 };
}
function manifestHolds(repo, files, baseTip, merge2) {
  if (!files.some((f) => [f.path, f.previousPath].some((p) => p !== null && isManifest(p)))) return { changes: [], added: [] };
  const base = repositoryOf(repo).treeBlobs(repo, baseTip, "package.json");
  const head = repositoryOf(repo).treeBlobs(repo, merge2, "package.json");
  if (base.truncated || head.truncated) return { changes: [`unread: the tree of ${(base.truncated ? baseTip : merge2).slice(0, 7)} is more than GitHub lists`], added: [] };
  const text = (blobs, path) => {
    const sha = blobs.find(([p]) => p === path)?.[1];
    return sha === void 0 ? null : repositoryOf(repo).blobText(repo, sha);
  };
  const seen = /* @__PURE__ */ new Map();
  const read = (path) => {
    let sides = seen.get(path);
    if (!sides) seen.set(path, sides = { base: text(base.blobs, path), head: text(head.blobs, path) });
    return sides;
  };
  return { changes: manifestChanges(files, read), added: addedDependencies(files, read) };
}
function baseTipOf(repo, base) {
  const tip = repositoryOf(repo).branchTip(repo, base);
  if (!COMMIT.test(tip)) throw new Error(`not merged: the tip of ${base} has no commit id`);
  return tip;
}
function baseLinks(repo, baseTip) {
  const tree = repositoryOf(repo).treeLinks(repo, baseTip);
  if (tree.truncated) return `the tree of ${baseTip.slice(0, 7)} is more than GitHub lists`;
  return tree.links.map(([path, sha]) => [path, () => repositoryOf(repo).blobText(repo, sha)]);
}
function merge(repo, n, head, base, queue2, taken, release = () => null, bots = () => []) {
  const now = repositoryOf(repo).pullRequest(repo, n);
  if (now.baseRefName !== base) return `not merged: the base changed to ${now.baseRefName}`;
  const read = headChecks(repo, now.headRefOid, repositoryOf(repo).commitChecks(repo, now.headRefOid));
  const own2 = withoutBots(read, bots, () => read);
  const checks = checkStates(own2.checks);
  const skipped = now.isDraft ? "a draft" : skipReason(now, false, labelsOf(repo), release(now));
  if (skipped) return `not merged: ${skipped}`;
  if (now.headRefOid !== head) return `not merged: the head moved to ${now.headRefOid}`;
  if (checks.some((c) => c.state !== "green") || !mergeable(now.mergeStateStatus, own2.bots)) return "not merged: the checks changed";
  if (taken()) return "skip: taken";
  let failed = "";
  let queued = null;
  try {
    if (queue2) {
      queued = repositoryOf(repo).enqueuePullRequest(repo, n, head);
      if (queued === null) failed = "the merge queue gave no entry";
    } else repositoryOf(repo).mergePullRequest(repo, n, head);
  } catch (e) {
    failed = message(e);
  }
  let after;
  try {
    after = repositoryOf(repo).pullRequest(repo, n);
    if (after.autoMerge) repositoryOf(repo).disableAutoMerge(repo, n);
  } catch (e) {
    try {
      repositoryOf(repo).disableAutoMerge(repo, n);
    } catch {
    }
    const line2 = `not confirmed merged (${message(e)}); auto-merge may be on: check it; labelled ${labelsOf(repo).needsHuman}`;
    ownerLabel(repo, n, "pull request", line2);
    return line2;
  }
  if (after.autoMerge) {
    const line2 = `not merged: the merge command turned on auto-merge, turned off again; labelled ${labelsOf(repo).needsHuman}`;
    ownerLabel(repo, n, "pull request", line2);
    return line2;
  }
  if (after.state === "MERGED") return `merged ${head}`;
  if (queued === head) return `queued ${head}`;
  if (queued !== null) {
    let out = "taken out again";
    try {
      repositoryOf(repo).dequeuePullRequest(repo, n);
    } catch (e) {
      out = `not taken out (${message(e)}): check the queue`;
    }
    const line2 = `not queued: its head was ${queued} after the enqueue, not the judged ${head}; ${out}; labelled ${labelsOf(repo).needsHuman}`;
    ownerLabel(repo, n, "pull request", line2);
    return line2;
  }
  if (!failed) return `not merged (${after.state})`;
  const line = `not merged (${after.state}): ${failed}; labelled ${labelsOf(repo).needsHuman}`;
  if (after.state === "OPEN") ownerLabel(repo, n, "pull request", line);
  return line;
}
function cappedRun(jobs, repo, pr) {
  const last = jobs.findLast((j) => j.pr === pr && j.repo.toLowerCase() === repo.toLowerCase());
  return last?.capped && last.handled || last?.waitedOut && !last.handled && !last.stopped && !last.closed && !last.stuck ? last : null;
}
const revertOf = (agent) => {
  try {
    return revertRate(fold(readTasks(TASKS)), agent);
  } catch (e) {
    log(`tasks.jsonl not read for a merge grade: ${message(e)}`, "warn");
    return { agent, unread: true };
  }
};
const buildOf = (repo, pr) => (j) => j.repo.toLowerCase() === repo.toLowerCase() && !j.followUp && !j.regenerate && !j.schedule && (j.pr === void 0 ? j.branch === pr.headRefName : j.pr === pr.number);
const redFix = (run) => {
  try {
    return redOf(run) !== null;
  } catch {
    return false;
  }
};
function mergeGrade(repo, pr, jobs, runs, labelledCritical, self, appBot) {
  const built = jobs.findLast((j) => buildOf(repo, pr)(j) && j.agent !== void 0);
  const refs = new Map(repositoryOf(repo).closingIssues(repo, pr.number).map((i) => [`${i.repo}#${i.number}`.toLowerCase(), i]));
  if (built?.issue !== void 0) refs.set(`${homeOf(built)}#${built.issue}`.toLowerCase(), { repo: homeOf(built), number: built.issue });
  for (const r of runs) for (const n of [r.issue, ...r.batch?.issues ?? []]) if (n !== null) refs.set(`${issueHome(r)}#${n}`.toLowerCase(), { repo: issueHome(r), number: n });
  return grade({
    body: isOwnAuthor(pr.author?.login, self, appBot) ? repositoryOf(repo).pullRequest(repo, pr.number).body : null,
    issues: [...refs.values()].map((i) => {
      const ref = `${i.repo}#${i.number}`;
      try {
        return { ref, body: trackerOf(i.repo).issue(i.repo, i.number)?.body ?? null };
      } catch (e) {
        if (RATE_LIMIT.test(`${message(e)} ${String(e.stderr ?? "")}`)) throw e;
        log(`${repo}#${pr.number}: ${ref} not read for its merge grade: ${message(e)}`, "warn");
        return { ref, body: null };
      }
    }),
    // A red fix's run takes the critical flow, yet grades no higher for it: its pull request merges past the red hold without the owner
    // (cedarloom#1815). A run whose start cannot be read counts as critical.
    critical: labelledCritical || runs.some((r) => r.risk === "critical" && !redFix(r)),
    revert: built?.agent === void 0 ? null : revertOf(built.agent)
  });
}
function prRisk(repo, pr, jobs, runs, poll) {
  const built = jobs.findLast(buildOf(repo, pr));
  const known = [built?.role?.risk, ...runs.map((r) => r.risk)].flatMap((r) => r ? [RISKS.indexOf(r)] : []);
  const named = known.length || built?.issue === void 0 ? void 0 : riskClass(trackerOf(homeOf(built)).issue(homeOf(built), built.issue)?.body ?? null);
  const own2 = known.length ? RISKS[Math.max(...known)] : named?.toLowerCase() ?? "critical";
  return labelRisk(own2, pr.labels.map((l) => l.name), labelsOf(repo).risk, (label) => namesOf(repo).issues === "github" && ownerAdded(repo, pr.number, label, poll));
}
function ownSince(git, repo, branch, head, left, base, sensitivePaths) {
  if (!BRANCH.test(branch)) throw new Error("a branch has no plain name");
  git("fetch", "--quiet", "origin", `+refs/heads/${branch}:refs/remotes/origin/${branch}`);
  if (git("rev-parse", "--verify", `refs/remotes/origin/${branch}^{commit}`).trim() !== head) return false;
  let links;
  return left.some((from) => {
    try {
      git("merge-base", "--is-ancestor", from, head);
    } catch {
      return false;
    }
    const files = git("diff", "--no-renames", "--name-only", "-z", from, head, "--").split("\0").filter(Boolean);
    if (!files.length) return true;
    links ??= baseLinks(repo, base);
    return typeof links !== "string" && sensitiveFiles(files, sensitivePaths, links).length === 0;
  });
}
const runsRead = /* @__PURE__ */ new WeakMap();
const listedOf = (poll) => {
  if (!runsRead.has(poll)) runsRead.set(poll, listRuns());
  return runsRead.get(poll) ?? { runs: [], unreadable: [] };
};
const runsOf = (poll) => listedOf(poll).runs;
const flowRunsOf = (poll, repo, pr) => {
  const runs = runsOf(poll).filter((r) => isFlowRun(r.runId) && r.repo?.toLowerCase() === repo.toLowerCase() && (r.pr === pr.number || r.pr === null && r.status === "open" && !pr.isCrossRepository && r.branch === pr.headRefName)).sort((a, b) => (a.startedAt ?? "").localeCompare(b.startedAt ?? ""));
  return Object.assign(runs, { critical: runs.some((r) => r.risk === "critical") });
};
function reviewGate(repo, clone, pr, cfg, poll, risk, answered) {
  const gate = cfg.flow.gates[risk];
  const required = reviewAfterOf(risk, cfg);
  const rules = new Set(RISKS.slice(RISKS.indexOf(risk)).map((r) => ruleHashOf(r, cfg.flow.gates[r])));
  const verdicts = ((v) => holdsHuman(v) ? ownerCleared(v, answered().labelled, answered().unlabelled) : v)(runsOf(poll).filter((r) => r.repo?.toLowerCase() === repo.toLowerCase() && (r.pr === null ? r.branch === pr.headRefName : r.pr === pr.number)).flatMap((r) => r.verdicts).filter((v) => rules.has(v.ruleHash)));
  if (!required && !holdsHuman(verdicts)) return null;
  if (!verdicts.length) return { standing: { valid: false, failed: false, recheck: null }, fixRounds: gate.fixRounds };
  if (!BRANCH.test(pr.baseRefName) || !BRANCH.test(pr.headRefName)) throw new Error("a branch has no plain name");
  const git = hookFreeGit(clone());
  git("fetch", "--quiet", "origin", `+refs/heads/${pr.baseRefName}:refs/remotes/origin/${pr.baseRefName}`, `+refs/heads/${pr.headRefName}:refs/remotes/origin/${pr.headRefName}`);
  const tip = (branch) => git("rev-parse", "--verify", `refs/remotes/origin/${branch}^{commit}`).trim();
  const head = tip(pr.headRefName);
  if (head !== pr.headRefOid) throw new NextPoll(`review gate: the head moved to ${head}, judged on the next poll`);
  const base = tip(pr.baseRefName);
  const at = { headSha: head, baseSha: git("merge-base", head, base).trim() };
  let links;
  const sensitive = (files) => {
    links ??= baseLinks(repo, base);
    return typeof links === "string" ? files : sensitiveFiles(files, [...cfg.sensitivePaths, ...blockedPaths(cfg.ownerPaths)], links);
  };
  const found = standing(verdicts, { treeSha: git("rev-parse", `${head}^{tree}`).trim(), baseSha: at.baseSha }, required ? gate.review : 0, (v) => freshness(git, v, at, { recheckShare: cfg.flow.recheckShare, sensitive }));
  const ancestor = (commit) => {
    try {
      git("merge-base", "--is-ancestor", commit, head);
      return true;
    } catch {
      return false;
    }
  };
  return { standing: !found.valid && found.recheck && !ancestor(found.recheck.since) ? { ...found, recheck: null } : found, fixRounds: gate.fixRounds };
}
function shadowGate(repo, pr, f) {
  if (!("pushed" in f) || f.pushed === void 0 || !f.threads?.length) return void 0;
  try {
    const judged = roundGate(f.threads, comparedSince(repo, f.pushed, pr.headRefOid));
    for (const { thread, start } of judged) log(`${repo}#${pr.number}: round gate shadow, follow-up ${f.n}: ${start ? "would-start" : "would-skip"} ${thread.url}`);
    const wouldSkip = judged.filter((j) => !j.start).length;
    return { wouldStart: judged.length - wouldSkip, wouldSkip };
  } catch (e) {
    log(`${repo}#${pr.number}: round gate shadow not read: ${message(e)}`, "warn");
    return void 0;
  }
}
function startFollowUp(repo, clone, pr, d, room, poll) {
  if (!BRANCH.test(pr.baseRefName) || !BRANCH.test(pr.headRefName)) throw new Error("a branch has no plain name");
  const git = hookFreeGit(clone);
  git("fetch", "--quiet", "origin", `+refs/heads/${pr.baseRefName}:refs/remotes/origin/${pr.baseRefName}`, `+refs/heads/${pr.headRefName}:refs/remotes/origin/${pr.headRefName}`);
  const tip = (branch) => git("rev-parse", "--verify", `refs/remotes/origin/${branch}^{commit}`).trim();
  const base = conflicted(d.reasons) ? tip(pr.baseRefName) : void 0;
  const merge2 = base === void 0 ? void 0 : { commit: base, conflicts: mergeConflicts(git, tip(pr.headRefName), base) };
  const prior = cappedRun(poll.jobs, repo, pr.number);
  const capped = prior?.waitedOut && syncCancelled(prior) ? null : prior;
  const requested = d.texts.length > 0 || !!d.resume || capped?.requested === true;
  const warn = (line) => log(`${repo}#${pr.number}: ${line}`, "warn");
  const red = d.failed.length ? redCiContext(d.redCi, { repo, pr: pr.number, head: pr.headRefOid, base: pr.baseRefName, failed: d.failed, logs: d.logs }, warn) : null;
  const job = startWorker(clone, brief({ repo, pr, ...d, labels: labelsOf(repo), ...merge2 ? { merge: merge2 } : {}, ...red?.texts.length ? { context: red.texts } : {} }), { repo, pr: pr.number, followUp: true, ...conflicted(d.reasons) ? { conflict: true } : {}, ...requested ? { requested: true } : {}, branch: pr.headRefName, count: countLine(d), head: pr.headRefOid }, void 0, room, poll, capped, base === void 0 ? void 0 : { base: pr.baseRefName, commit: base });
  if (red) recordRedCi(job.job, kindOf(job), red.outputs, warn);
  try {
    countJob(job, poll.jobs);
  } catch (e) {
    log(`${repo}#${pr.number}: count comment not posted yet: ${message(e)}`, "warn");
  }
  const gate = shadowGate(repo, pr, d);
  if (gate) {
    job.roundGate = gate;
    writeJobs(poll.jobs);
  }
}
const REGENERATING = ["plain", "terminal"];
const SANDBOX = /(^|\/)(\.devcontainer(\/|\.json$|$)|\.env(\.[^/]*)?$|[^/]*compose[^/]*\.ya?ml$|Dockerfile[^/]*$|Containerfile[^/]*$)/i;
function startRegenerate(repo, clone, pr, f, cfg, poll, defaultBranch, signed, fence) {
  const conflict = cfg.flow.points.followUp.conflict;
  if (!conflict || !REGENERATING.includes(sessionOf(poll.cfg.watch, repo, poll.cfg.session)) || signed || pr.baseRefName !== defaultBranch) return null;
  if (f.reasons.length !== 1 || !conflicted(f.reasons) || f.resume || cappedRun(poll.jobs, repo, pr.number)) return null;
  if (!BRANCH.test(pr.baseRefName) || !BRANCH.test(pr.headRefName)) throw new Error("a branch has no plain name");
  const git = hookFreeGit(clone);
  git("fetch", "--quiet", "origin", `+refs/heads/${pr.baseRefName}:refs/remotes/origin/${pr.baseRefName}`, `+refs/heads/${pr.headRefName}:refs/remotes/origin/${pr.headRefName}`);
  const tip = (branch) => git("rev-parse", "--verify", `refs/remotes/origin/${branch}^{commit}`).trim();
  const head = tip(pr.headRefName), base = tip(pr.baseRefName);
  if (head !== pr.headRefOid) return null;
  if (poll.jobs.some((j) => j.regenerate?.base === base && j.head === head && j.pr === pr.number && j.repo.toLowerCase() === repo.toLowerCase())) return null;
  const config = DEV_CONFIGS.find((path) => {
    try {
      git("cat-file", "-e", `${base}:${path}`);
      return true;
    } catch {
      return false;
    }
  });
  if (config === void 0) return null;
  const fork = git("merge-base", head, base).trim();
  if (git("diff", "--no-renames", "--name-only", "-z", fork, head).split("\0").some((path) => SANDBOX.test(path))) return null;
  const conflicts = mergeConflicts(git, head, base);
  if (!generatedOnly(conflicts, cfg.generated)) return null;
  const files = conflicts.map((c) => c.file);
  mkdirSync(join(DIR, "briefs"), { recursive: true, mode: 448 });
  const file = join(DIR, "briefs", `${repo.replace("/", "-")}-${pr.headRefName.replaceAll("/", "-")}.regenerate.json`);
  writeFileSync(file, JSON.stringify({ files, commands: conflict.steps.map((s) => s.container), gate: conflict.gate.container, base: pr.baseRefName, head, config, engine: cfg.containerEngine }), { mode: 384 });
  try {
    fence();
    const started = provider("plain", "regenerate", "--repo", clone, "--branch", pr.headRefName, "--merge", base, "--spec-file", file, ...cfg.worktreesBesideClone ? ["--worktrees-beside-clone"] : []);
    const record2 = { job: started.job, sessionProvider: "plain", repo, pr: pr.number, branch: pr.headRefName, head, started: (/* @__PURE__ */ new Date()).toISOString(), version: VERSION, regenerate: { base, files, count: countLine(f, [], { regenerated: files }) }, ...typeof started.worktree === "string" && started.worktree ? { worktree: started.worktree } : {} };
    poll.jobs.push(record2);
    writeJobs(poll.jobs);
    return record2;
  } finally {
    rmSync(file, { force: true });
  }
}
function holdsTip(clone, pr, tip) {
  if (!BRANCH.test(pr.baseRefName) || !BRANCH.test(pr.headRefName)) throw new Error("a branch has no plain name");
  const git = hookFreeGit(clone);
  git("fetch", "--quiet", "origin", `+refs/heads/${pr.baseRefName}:refs/remotes/origin/${pr.baseRefName}`, `+refs/heads/${pr.headRefName}:refs/remotes/origin/${pr.headRefName}`);
  try {
    git("merge-base", "--is-ancestor", tip, pr.headRefOid);
  } catch (e) {
    if (e.status === 1) return false;
    throw e;
  }
  return true;
}
function gitSigns(git) {
  try {
    return git("config", "--type=bool", "--get", "commit.gpgsign").trim() === "true";
  } catch (e) {
    if (e.status === 1) return false;
    throw e;
  }
}
function mergeBase(clone, pr, signed, fence, git = hookFreeGit(clone)) {
  if (!BRANCH.test(pr.baseRefName) || !BRANCH.test(pr.headRefName)) throw new Error("a branch has no plain name");
  git("fetch", "--quiet", "origin", `+refs/heads/${pr.baseRefName}:refs/remotes/origin/${pr.baseRefName}`, `+refs/heads/${pr.headRefName}:refs/remotes/origin/${pr.headRefName}`);
  const tip = (branch) => git("rev-parse", "--verify", `refs/remotes/origin/${branch}^{commit}`).trim();
  const head = tip(pr.headRefName), base = tip(pr.baseRefName);
  if (head !== pr.headRefOid) throw new Error(`the head moved to ${head}`);
  let tree;
  try {
    tree = git("merge-tree", "--write-tree", "--name-only", "--no-messages", head, base).split("\n")[0] ?? "";
  } catch (e) {
    if (e.status === 1) return conflictedFiles(String(e.stdout ?? ""));
    throw e;
  }
  const sign = signed || gitSigns(git);
  const commit = git("commit-tree", ...sign ? ["-S"] : [], "-p", head, "-p", base, "-m", `Merge branch '${pr.baseRefName}' into ${pr.headRefName}`, tree).trim();
  fence();
  git("push", "--quiet", "origin", `${commit}:refs/heads/${pr.headRefName}`);
  return commit;
}
function pollAlerts(repo, clone, base, open, cfg, poll, paused) {
  const { fix } = cfg.alerts, build = cfg.models.build;
  const read = {};
  for (const kind of ALERT_KINDS) {
    try {
      read[kind] = repositoryOf(repo).alerts(repo, kind);
      note(poll, `${repo} ${kind} alerts`, "read");
    } catch (e) {
      note(poll, `${repo} ${kind} alerts`, `not read: ${message(e)}`, "warn");
    }
  }
  const handled = readJson(ALERTS, {});
  let since = structuredClone(handled);
  const write = () => {
    const now = readJson(ALERTS, {});
    for (const k of /* @__PURE__ */ new Set([...Object.keys(since), ...Object.keys(handled)])) {
      if (JSON.stringify(since[k]) === JSON.stringify(handled[k])) continue;
      if (handled[k] === void 0) delete now[k];
      else now[k] = handled[k];
    }
    writeJson(ALERTS, now);
    since = structuredClone(handled);
  };
  const save = () => edited(ALERTS, write);
  const alerts = triage(repo, read, repositoryOf(repo));
  const closed = (n) => {
    let state;
    try {
      state = issueState(repo, n);
    } catch (e) {
      note(poll, `${repo} owner issue #${n}`, `state not read: ${message(e)}`, "warn");
      return false;
    }
    if (state !== null) return state === "CLOSED";
    for (const [k, h] of Object.entries(handled)) if (h.job !== void 0 && h.issue === n) handled[k] = { job: h.job };
    save();
    note(poll, `${repo} owner issue #${n}`, "gone: its alerts no longer retry");
    return false;
  };
  const again = retry(alerts, handled, closed);
  if (again.length) {
    save();
    note(poll, `${repo} alerts`, `owner issue closed: ${again.map((a) => `#${a.number}`).join(", ")} get ${fix ? "a new fix" : "an owner issue, as alerts.fix is off"}`);
  }
  const unreadJournal = listedOf(poll).unreadable.find((u) => isFlowRun(u.runId));
  let unread = unreadJournal ? `flow run ${unreadJournal.runId}'s journal not read: ${unreadJournal.error}` : void 0;
  const unsettledRuns = readJson(UNSETTLED, {});
  const inRuns = new Set(runsOf(poll).filter((r) => r.repo?.toLowerCase() === repo.toLowerCase() && isFlowRun(r.runId) && (r.status === "open" || Object.hasOwn(unsettledRuns, r.runId))).flatMap((r) => {
    try {
      return alertsOf(r).alerts;
    } catch (e) {
      unread ??= `flow run ${r.runId}'s start not read: ${message(e)}`;
      return [];
    }
  }));
  const holders = /* @__PURE__ */ new Set([...runsOf(poll).map((r) => r.runId), ...poll.jobs.filter((j) => !(j.handled && j.pr === void 0)).map((j) => j.job)]);
  const holds = (e) => e !== void 0 && e.retry === void 0 && (e.issue !== void 0 || e.job === void 0 || holders.has(e.job));
  const { fixes, covered, reports } = todo(alerts, (k) => holds(handled[k]) || inRuns.has(k), open, fix);
  for (const { group, pr } of covered) note(poll, `${repo} ${group[0]?.kind} alert #${group[0]?.number}`, `fix skipped: Dependabot's open pull request #${pr} bumps ${group[0]?.fix?.package}`);
  const done = (alerts2, value) => {
    for (const a of alerts2) handled[a.key] = value;
    save();
  };
  for (const group of fixes) {
    const first = group[0];
    if (!first) continue;
    const at = `${repo} ${first.kind} alert #${first.number}`;
    if (paused) {
      noteHeld(poll, at, `fix held: ${PAUSED}`);
      continue;
    }
    if (unread !== void 0) {
      noteHeld(poll, at, `fix held: ${unread}`);
      continue;
    }
    const issue = group.map((a) => handled[a.key]?.retry).find((n) => n !== void 0);
    queue(poll, { repo, work: "alert", at, number: first.number, title: `${first.kind} alert${first.fix ? ` in ${first.fix.package}` : ""}` }, (hold) => {
      try {
        const room = admitted(poll, { build });
        if (!room.fits) return hold(`fix held: ${room.line}`);
        const limit = scopeHeld(poll, repo, false);
        if (limit) return hold(`fix held: ${limit}`);
        const branch = `cedarloom/${first.kind}-${first.number}`, alerts2 = group.map((a) => a.key), files = first.fix ? [first.fix.manifest] : [];
        let picked;
        try {
          picked = pickTemplate(cfg.flow, { risk: ALERT_RISK, repo, paths: files, labels: [] }, pickAt(clone(), base, repo));
        } catch (e) {
          if (e instanceof FlowValidationError) return hold(`fix held: ${e.message}`);
          throw e;
        }
        const runId = startFlowRun({ repo, clone: clone(), base, branch, issue: null, alerts: alerts2, ...issue === void 0 ? {} : { retries: issue }, body: alertTask(group), risk: ALERT_RISK, labels: [], taskKeys: issue === void 0 ? [] : [key(repo, issue)], template: picked.template, step: picked.step, sandbox: poll.cfg.sandbox, files, config: cfg }, flowHooks);
        const ended2 = edited(ALERTS, () => {
          const run = reduceRun(runId, readJournal(runId).events);
          if (run.status === "ended") return run;
          const before = group.map((a) => [a.key, handled[a.key]]);
          for (const a of group) handled[a.key] = { job: runId };
          try {
            write();
          } catch (e) {
            for (const [k, v] of before) {
              if (v === void 0) delete handled[k];
              else handled[k] = v;
            }
            throw e;
          }
          return null;
        });
        if (ended2) return hold(`fix not started: flow run ${runId} ended ${ended2.outcome ?? ""} before it held its alerts: ${ended2.reason ?? ""}`, null);
        poll.running.add(branchKey(repo, branch));
        poll.runFiles.set(branchKey(repo, branch), files);
        return note(poll, at, `fix flow run ${runId} of ${picked.template} started for ${group.map((a) => `#${a.number}`).join(", ")} on ${branch}${issue === void 0 ? "" : `, again after owner issue #${issue} was closed`}`);
      } catch (e) {
        hold(`fix not started: ${message(e)}`, null);
      }
    });
  }
  let closings;
  const closedAt = (n) => {
    closings ??= new Map(trackerOf(repo).list(repo, { state: "closed", search: 'in:title "Security alert" author:@me', limit: 1e3 }).flatMap((i) => i.state === "CLOSED" && i.closedAt !== null ? [[i.number, i.closedAt]] : []));
    return closings.get(n) ?? null;
  };
  let issuesLeft = ISSUES_PER_POLL;
  let due = [];
  try {
    due = reopen(alerts, handled, closedAt, Date.now());
  } catch (e) {
    note(poll, `${repo} alerts`, `closed owner issues not read: ${message(e)}`, "warn");
  }
  for (const { issue, alert } of due) {
    const at = `${repo} ${alert.kind} alert #${alert.number}`;
    if (issuesLeft <= 0) {
      note(poll, `${repo} alerts`, "owner issues to reopen wait for the next alert poll");
      break;
    }
    issuesLeft--;
    try {
      trackerOf(repo).reopen(repo, issue);
      trackerOf(repo).comment(repo, issue, agentPost(reopenText(repo, alert.key, repositoryOf(repo))));
      note(poll, at, `still open ${REOPEN_DAYS} days after owner issue #${issue} closed: reopened`);
    } catch (e) {
      note(poll, at, `owner issue #${issue} not reopened: ${message(e)}`, "warn");
    }
  }
  for (const [i, a] of reports.entries()) {
    const at = `${repo} ${a.kind} alert #${a.number}`;
    if (i >= issuesLeft) {
      note(poll, `${repo} alerts`, `${reports.length - i} owner issues wait for the next alert poll`);
      break;
    }
    try {
      const issue = ownerIssue(repo, issueText(repo, a.key, repositoryOf(repo)));
      done([a], { issue });
      note(poll, at, `owner issue #${issue}`);
    } catch (e) {
      note(poll, at, `owner issue not opened: ${message(e)}`, "warn");
    }
  }
}
function countJob(job, jobs) {
  if (job.count === void 0 || job.pr === void 0) return;
  counted(job.repo, job.pr, job.count);
  job.counted = job.count;
  delete job.count;
  writeJobs(jobs);
}
const FORCED = [["session", "A session works on this pull request"], ["needsHuman", "Waits for the owner"], ["fromBacklog", "A backlog run's plan: nothing changed. The owner accepts its items or closes it."], ["fromMaintain", "A maintain run's plan: nothing changed. The owner accepts its items or closes it."], ["planAccepted", "The owner accepts the plan: its accepted items are filed as issues."]];
const KEPT = [["plan", "CedarLoom may read and plan the issue and ask on it; it does not start work."], ["uncapped", "Lifts the usage caps of this task when a writer adds it"]];
function ownersOf(repo, found, poll) {
  if (!found) return [];
  const { file } = found;
  const { logins, teams } = codeOwners(found.text);
  for (const [org, team] of teams) {
    try {
      logins.push(...repositoryOf(repo).teamMembers(org, team));
    } catch (e) {
      note(poll, `${repo} ${file}`, `team @${org}/${team} left out: ${message(e)}`, "warn");
    }
  }
  return logins;
}
function requestReviews(repo, pr, codeowners, poll) {
  const at = `${repo}#${pr.number}`;
  if (!wantsReview(pr, labelsOf(repo).needsHuman) || poll.reviewsAsked.get(at) === pr.headRefOid) return;
  if (!COMMIT.test(pr.headRefOid)) throw new Error("no head commit");
  poll.reviewsAsked.set(at, pr.headRefOid);
  const owner = (repo.split("/")[0] ?? "").toLowerCase();
  const files = repositoryOf(repo).pullRequestFiles(repo, pr.number);
  const coded = changedOwners(codeowners?.text ?? "", files);
  let account;
  const ownerAccount = () => account ??= repositoryOf(repo).ownerAccount(repo);
  let required = [];
  try {
    required = keptBranchRules(repositoryOf(repo), repositoryOf(repo).login(), repo, pr.baseRefName).requiredReviewers;
  } catch (e) {
    note(poll, `${at} rules`, `not read, taken as no required reviewers: ${message(e)}`, "warn");
  }
  const ruled = rulesetTeams(required, files).flatMap((id) => {
    try {
      return [repositoryOf(repo).teamSlug(ownerAccount().id, id)];
    } catch (e) {
      note(poll, `${at} team ${id}`, `left out: ${message(e)}`, "warn");
      return [];
    }
  });
  const teams = [...coded.teams.filter(([org]) => org.toLowerCase() === owner).map(([, team]) => team), ...ruled];
  const requested = repositoryOf(repo).requestedReviewers(repo, pr.number);
  const reviewed = repositoryOf(repo).reviewersAt(repo, pr.number, pr.headRefOid);
  const fallback = () => ownerAccount().type === "User" ? [owner] : repositoryOf(repo).admins(repo);
  const r = reviewers(pr, { owners: { logins: coded.logins, teams }, fallback, requested, reviewed });
  const asks = [...r.users.map((u) => [u, { users: [u], teams: [] }]), ...r.teams.map((t) => [`@${owner}/${t}`, { users: [], teams: [t] }])];
  if (asks.length) {
    const ask = (who) => repositoryOf(repo).requestReviewers(repo, pr.number, who);
    let asked = asks.map(([name]) => name);
    const refused = [];
    try {
      ask({ users: r.users, teams: r.teams });
    } catch {
      asked = [];
      for (const [name, who] of asks) try {
        ask(who);
        asked.push(name);
      } catch (e) {
        refused.push(`${name} (${message(e)})`);
      }
    }
    note(poll, `${at} reviews`, `at ${pr.headRefOid.slice(0, 7)}${asked.length ? ` review requested from ${asked.join(", ")}` : ""}${refused.length ? `; refused: ${refused.join(", ")}` : ""}`);
    if (!asked.length && refused.length) {
      const instead = reviewers(pr, { owners: { logins: coded.logins, teams: [] }, fallback, requested, reviewed }).users.filter((u) => !r.users.includes(u));
      if (instead.length) {
        try {
          ask({ users: instead, teams: [] });
          note(poll, `${at} reviews`, `review requested from ${instead.join(", ")} instead`);
        } catch (e) {
          note(poll, `${at} reviews`, `refused: ${message(e)}`, "warn");
        }
      }
    }
  } else if (r.none) {
    note(poll, `${at} reviews`, `no review requested at ${pr.headRefOid.slice(0, 7)}: nobody but the author to ask`);
  }
}
const experimentalLogged = /* @__PURE__ */ new Set();
function pollRepo(repo, path, poll) {
  const names = labelsOf(repo);
  const list = (limit2) => repositoryOf(repo).openPullRequestList(repo, limit2);
  const count = poll.open?.get(repo.toLowerCase());
  const limit = count === void 0 ? 200 : Math.min(200, count + 10);
  const listed = poll.lists?.get(repo.toLowerCase());
  let prs = count === 0 ? [] : listed && listed.prs.length < listed.asked ? listed.prs : list(limit);
  if (count && limit < 200 && prs.length === limit) prs = list(200);
  if (prs.length === 200) note(poll, `${repo} pull requests`, "only the newest 200 open pull requests are watched", "warn");
  prs.sort((a, b) => a.number - b.number);
  const worker = (pr) => !pr.isCrossRepository && (poll.jobs.some((j) => j.repo.toLowerCase() === repo.toLowerCase() && !j.followUp && (j.pr === void 0 ? j.branch === pr.headRefName : j.pr === pr.number)) || poll.running.has(branchKey(repo, pr.headRefName)));
  const earlyAppBot = namesOf(repo).repository === "github" ? poll.appBot ?? null : null;
  const appSlug = earlyAppBot?.endsWith("[bot]") ? earlyAppBot.slice(0, -5) : null;
  const ownOpen = () => {
    const by = [
      ...prs,
      ...repositoryOf(repo).pullRequests(repo, { state: "open", author: "@me", limit: 1e3 }),
      ...appSlug ? repositoryOf(repo).pullRequests(repo, { state: "open", author: `app/${appSlug}`, limit: 1e3 }) : []
    ];
    const seen = /* @__PURE__ */ new Set();
    return by.filter((o) => !seen.has(o.number) && (seen.add(o.number), true)).map((o) => prs.find((pr) => pr.number === o.number) ?? o);
  };
  const listedMine = (prs.length < 200 ? prs : ownOpen()).filter(worker);
  const last = poll.scoped.get(repo.toLowerCase())?.mine ?? [];
  const kept = prs.length === 200 && namesOf(repo).repository === "github" && poll.appBot === void 0 ? [...new Set(poll.jobs.flatMap((j) => j.repo.toLowerCase() === repo.toLowerCase() && !j.followUp && !j.closed && j.pr !== void 0 ? [j.pr] : []))].filter((n) => !listedMine.some((c) => c.number === n)).map((n) => last.find((pr) => pr.number === n) ?? { number: n, labels: [] }) : [];
  const mine = [...listedMine, ...kept];
  const scoped = {
    repo,
    mine,
    heads: prs.filter((pr) => !pr.isCrossRepository).map((pr) => pr.headRefName),
    limits: poll.scoped.get(repo.toLowerCase())?.limits ?? limitsOf(poll.cfg.watch, repo, poll.committed.get(repo.toLowerCase())).repo
  };
  poll.scoped.set(repo.toLowerCase(), scoped);
  retireClosed(repo, prs, poll);
  const alertsDue = Date.now() - (poll.alerted.get(repo.toLowerCase()) ?? 0) >= ALERT_POLL;
  const issuesDue = poll.asked || Date.now() - (poll.issuesRead.get(repo.toLowerCase()) ?? 0) >= ALERT_POLL;
  if (alertsDue) poll.alerted.set(repo.toLowerCase(), Date.now());
  if (issuesDue) poll.issuesRead.set(repo.toLowerCase(), Date.now());
  const queued = poll.queued.get(repo.toLowerCase()) ?? [];
  const configRead = prs.length > 0 || alertsDue || issuesDue || poll.red.has(repo.toLowerCase()) || queued.length > 0;
  const read = configRead ? repoConfig(repo) : { base: "", defaultHead: null, pushOnly: [], codeowners: void 0, providers: [], cfg: { ...poll.cfg, alerts: { enabled: false, fix: false } } };
  if (!read) {
    if (!poll.empty.has(repo.toLowerCase())) log(`${repo}: no commits yet, skipped`);
    poll.empty.add(repo.toLowerCase());
    poll.pulls.set(repo.toLowerCase(), { repo, polled: (/* @__PURE__ */ new Date()).toISOString(), prs: [] });
    return;
  }
  const { base, defaultHead, pushOnly, codeowners, providers, cfg } = read;
  if (configRead) poll.configs.set(repo.toLowerCase(), cfg);
  poll.committed.set(repo.toLowerCase(), cfg.priority);
  if (configRead) poll.unguarded.set(repo.toLowerCase(), unguarded(cfg.providers));
  const marked = `${repo}: experimental providers, untested against a live account: ${cfg.experimental.map((c) => `${c} ${cfg.providers[c]}`).join(", ")}`;
  if (configRead && cfg.experimental.length && !experimentalLogged.has(marked)) {
    log(marked, "warn");
    experimentalLogged.add(marked);
  }
  if (cfg.limits) scoped.limits = cfg.limits;
  let dir;
  const clone = () => dir ??= cloneOf(repo, path);
  if (!poll.labelled.has(repo.toLowerCase())) {
    for (const [role, description] of FORCED) trackerOf(repo).createLabel(repo, { name: names[role], description, color: "ededed" }, true);
    for (const [role, description] of KEPT) {
      try {
        trackerOf(repo).createLabel(repo, { name: names[role], description, color: "ededed" });
      } catch (e) {
        if (!/already exists/.test(String(e.stderr ?? ""))) throw e;
      }
    }
    poll.labelled.add(repo.toLowerCase());
  }
  const writes = writers((login) => repositoryOf(repo).permission(repo, login));
  const owners = prs.length ? ownersOf(repo, codeowners, poll) : [];
  const repoBot = cfg.providers.repository === "github" ? poll.appBot ?? null : null;
  const appUnread = (pr) => cfg.providers.repository === "github" && poll.appBot === void 0 && authorLogin(pr.author?.login).endsWith("[bot]");
  const mergers = [poll.self ?? "", ...repoBot ? [repoBot] : [], ...cfg.trustedAuthors, ...owners];
  const paused = isPaused(cfg, repo);
  const red = defaultHead && isRed(defaultHead) ? defaultHead.oid : null;
  if (configRead) markRed(poll.red, repo, defaultHead);
  const pushAt = `${repo} ${base} push-only`;
  const checksPage = defaultHead && repositoryOf(repo).webUrl(repo, { kind: "checks", sha: defaultHead.oid });
  if (configRead && pushOnly?.length) note(poll, pushAt, `failed at ${defaultHead?.oid.slice(0, 7)}, merges go on: ${pushOnly.map((p) => `${p.workflow} ${p.url || checksPage}`).join(", ")}`, "warn", "owner");
  else if (configRead && pushOnly && poll.seen.has(pushAt)) {
    note(poll, pushAt, `none failed at ${defaultHead?.oid.slice(0, 7)}`);
    poll.seen.delete(pushAt);
  }
  if (configRead && red === null && defaultHead && notes.get(`${repo} ${base}`.toLowerCase())?.hold === "merges") note(poll, `${repo} ${base}`, `not red at ${defaultHead.oid.slice(0, 7)}, merges go on`);
  const ofRepo = (j) => j.repo.toLowerCase() === repo.toLowerCase();
  let adoptedRed = null;
  const unreadJournal = listedOf(poll).unreadable.find((u) => isFlowRun(u.runId));
  let redUnread = unreadJournal ? `flow run ${unreadJournal.runId}'s journal not read: ${unreadJournal.error}` : void 0;
  const redFixRuns = runsOf(poll).filter((r) => isFlowRun(r.runId) && r.issue === null && r.repo?.toLowerCase() === repo.toLowerCase()).flatMap((run) => {
    try {
      const fixed = redOf(run);
      return fixed ? [{ run, red: fixed }] : [];
    } catch (e) {
      redUnread ??= `flow run ${run.runId}'s start not read: ${message(e)}`;
      return [];
    }
  }).sort((a, b) => (a.run.startedAt ?? "").localeCompare(b.run.startedAt ?? ""));
  if (red !== null && !poll.red.get(repo.toLowerCase())?.fixed && !redFixRuns.some((f) => f.red.oid === red)) {
    if (redUnread !== void 0) noteHeld(poll, `${repo} ${base}`, `${redLine(red, defaultHead?.failed)}, fix not started: ${redUnread}`, "merges", "error");
    else try {
      adoptedRed = fixRed(repo, base, red, defaultHead?.failed, clone, cfg, paused, prs, owners, redFixRuns, poll, flowHooks);
    } catch (e) {
      noteHeld(poll, `${repo} ${base}`, `${redLine(red, defaultHead?.failed)}, fix not started: ${message(e)}`, "merges", "error");
    }
  } else if (configRead) redRun(repo, base, defaultHead, redFixRuns, prs, poll);
  const redOpen = red === null ? [] : redFixRuns.map((f) => f.run);
  const redFixes = redOpen.flatMap((r) => r.branch === null ? [] : [r.branch]);
  const redHeads = (branch, head) => {
    const left = redOpen.filter((r) => r.branch === branch).flatMap((r) => mergeHead(r) ?? []);
    if (!left.length || left.includes(head) || defaultHead === null) return left;
    try {
      return ownSince(hookFreeGit(clone()), repo, branch, head, left, defaultHead.oid, [...cfg.sensitivePaths, ...blockedPaths(cfg.ownerPaths)]) ? [...left, head] : left;
    } catch (e) {
      note(poll, `${repo} ${branch}`, `head ${head.slice(0, 7)} not compared with the heads its red fix left: ${message(e)}`, "warn");
      return left;
    }
  };
  const ruleReads = /* @__PURE__ */ new Map();
  let actor;
  const rulesOf = (branch) => {
    if (!ruleReads.has(branch)) {
      try {
        ruleReads.set(branch, keptBranchRules(repositoryOf(repo), actor ??= repositoryOf(repo).login(), repo, branch));
      } catch (e) {
        ruleReads.set(branch, { failed: e });
      }
    }
    const read2 = ruleReads.get(branch);
    if ("failed" in read2) throw read2.failed;
    return read2;
  };
  const signed = /* @__PURE__ */ new Map();
  const signs = (branch) => {
    if (!signed.has(branch)) {
      try {
        const rules = rulesOf(branch);
        signed.set(branch, rules.signedCommits);
        if (!rules.signedCommits && rules.unread.length) note(poll, `${repo} ${branch} rules`, `${rules.unread.join(", ")} not read, taken as no signature rule there`, "warn");
      } catch (e) {
        signed.set(branch, false);
        note(poll, `${repo} ${branch} rules`, `not read, taken as no signature rule: ${message(e)}`, "warn");
      }
    }
    return signed.get(branch) === true;
  };
  const ownerTakes = (pr, reason, step = "needs-human") => {
    ownerLabel(repo, pr.number, "pull request", reason, null, step);
    pr.labels = [...pr.labels, { name: names.needsHuman }];
  };
  let worktrees;
  let folders;
  let unread = false;
  const owner = (all, f) => all.filter((w) => f === w.dir || f.startsWith(w.dir + sep)).reduce((a, w) => w.dir.length > a.length ? w.dir : a, "");
  const leadAt = (pr) => {
    const k = `lead ${key(repo, pr.number)}`;
    if (hasLabel(pr, names.session) || pr.isCrossRepository || unread) return null;
    try {
      const all = worktrees ??= worktreesOf(repo, path);
      const workers = new Set(poll.jobs.flatMap((j) => j.worktree ? [j.worktree] : []));
      const dir2 = all.find((w) => w.branch === pr.headRefName && MATCHABLE.test(w.dir) && !workers.has(w.dir))?.dir;
      if (dir2 === void 0) {
        poll.sessionSeen.delete(k);
        return null;
      }
      folders ??= cwds();
      if (folders.some((f) => owner(all, f) === dir2)) poll.sessionSeen.set(k, Date.now());
      return Date.now() - (poll.sessionSeen.get(k) ?? 0) < WORKTREE_MINUTES * 6e4 ? dir2 : null;
    } catch (e) {
      unread = true;
      note(poll, `${repo} session worktrees`, `not read: ${message(e)}`, "warn");
      return null;
    }
  };
  const seenAt = (pr) => {
    const k = key(repo, pr.number);
    if (!hasLabel(pr, names.session) || pr.isCrossRepository) {
      poll.sessionSeen.delete(k);
      return void 0;
    }
    if (unread) return poll.sessionSeen.has(k) ? Date.now() : void 0;
    try {
      const all = worktrees ??= worktreesOf(repo, path);
      const dir2 = all.find((w) => w.branch === pr.headRefName && MATCHABLE.test(w.dir))?.dir;
      if (dir2 === void 0) {
        poll.sessionSeen.delete(k);
        return void 0;
      }
      folders ??= cwds();
      if (!poll.sessionSeen.has(k) || folders.some((f) => owner(all, f) === dir2)) poll.sessionSeen.set(k, Date.now());
      poll.seen.delete(`${repo} session worktrees`);
      return poll.sessionSeen.get(k);
    } catch (e) {
      unread = true;
      note(poll, `${repo} session worktrees`, `not read: ${message(e)}`, "warn");
      return poll.sessionSeen.has(k) ? Date.now() : void 0;
    }
  };
  let merged = false;
  const mergedNumbers = /* @__PURE__ */ new Set();
  const releaseAt = (n) => `${repo}#${n} release`;
  for (const n of notes.values()) {
    if (n.hold !== "owner" || !n.key.toLowerCase().startsWith(`${repo}#`.toLowerCase()) || !n.key.endsWith(" release")) continue;
    const number = Number(n.key.slice(repo.length + 1, -" release".length));
    if (prs.some((pr) => pr.number === number)) continue;
    try {
      if (repositoryOf(repo).pullRequest(repo, number).state !== "OPEN") note(poll, n.key, "closed");
    } catch (e) {
      note(poll, `${repo}#${number} release state`, `not read, its note stays: ${message(e)}`, "warn");
    }
  }
  for (const pr of prs) {
    if (budget.paused()) throw new Error(`GitHub calls paused ${budget.why()}, the rest of this repository waits for the next poll`);
    const at = `${repo}#${pr.number}`;
    if (releaseOf(pr)) {
      try {
        const all = () => headChecks(repo, pr.headRefOid, repositoryOf(repo).commitChecks(repo, pr.headRefOid));
        const checks = withoutBots(pr.checks.length < 100 ? pr.checks : all(), () => cfg.reviewBots.logins, all).checks;
        const release = releaseCause({ ...pr, checks }, Date.now());
        if (release) note(poll, releaseAt(pr.number), release, "warn", "owner");
        else if (notes.get(releaseAt(pr.number).toLowerCase())?.hold === "owner" && checkStates(checks).every((c) => c.state === "green")) note(poll, releaseAt(pr.number), "green and recent");
      } catch (e) {
        note(poll, `${releaseAt(pr.number)} checks`, `not read, its note stays: ${message(e)}`, "warn");
      }
    }
    try {
      const aside = poll.aside.get(key(repo, pr.number)) ?? poll.aside.get(branchKey(repo, pr.headRefName));
      const flowRuns = flowRunsOf(poll, repo, pr), flowIssue = flowRuns.findLast((r) => r.issue !== null);
      const labelledCritical = pr.labels.some((l) => sameLabel(l.name, `${labelsOf(repo).risk}:critical`));
      let risk;
      const riskOf = () => risk ??= prRisk(repo, pr, poll.jobs, flowRuns, poll);
      const holder = () => {
        const run = openFlowRuns(runsOf(poll)).find((r) => r.repo?.toLowerCase() === repo.toLowerCase() && r.pr === pr.number);
        return run ? { runId: run.runId, since: run.startedAt ?? "", waits: Object.values(run.gates).some((g) => g.status === "open" && g.step !== void 0) } : null;
      };
      const approved = (head) => {
        const held2 = holder();
        if (!held2 || unsandboxed(poll.jobs, held2.since) !== null) return false;
        try {
          return gateDecision(held2.runId, head) === "approved";
        } catch (e) {
          note(poll, `${at} owner gate`, `not read: ${message(e)}`, "warn");
          return false;
        }
      };
      const ours = isOwnAuthor(pr.author?.login, poll.self ?? "", repoBot);
      for (const j of movedReviews(poll.jobs, repo, pr)) {
        if (takeMoved(poll.takes, prKeys(poll, repo, pr.number, pr.headRefName))) break;
        try {
          const out = provider(j.sessionProvider, "stop", j.job);
          if (markStopped(j, out)) {
            j.moved = pr.headRefOid;
            if (j.counted) noTried(repo, pr.number, j.job, j.counted);
            writeJobs(poll.jobs);
            note(poll, at, `review follow-up ${j.job} stopped: its head moved to ${pr.headRefOid}`);
          } else note(poll, `${at} review follow-up ${j.job}`, `not stopped: its session provider did not stop it, tried again next poll`, "warn");
        } catch (e) {
          note(poll, `${at} review follow-up ${j.job}`, `not stopped: ${message(e)}`, "warn");
        }
      }
      const taken = prTaken(poll, repo, pr.number, pr.headRefName);
      const running = taken || poll.running.has(key(repo, pr.number)) || poll.running.has(branchKey(repo, pr.headRefName)) || aside !== void 0;
      const waiting = poll.waiting.get(key(repo, pr.number));
      const waits = waiting !== void 0 || aside !== void 0 && !aside.limited;
      const releaseKind = releaseOf(pr);
      const releaseFor = (now) => releaseKind && { provider: releaseKind, passes: providers.includes(releaseKind) && levelFor(cfg.answers, "release") === "never" && inScope(cfg.scopes.release, releaseThing(now, releaseKind)) };
      const release = releaseFor(pr);
      const seen = seenAt(pr);
      if (staleSession(pr, { running, waiting: waits, mergers, hours: cfg.sessionHours, now: Date.now(), seen, labels: names, release })) {
        comment(repo, pr.number, releaseComment(cfg.sessionHours, seen !== void 0, names.session, names.needsHuman));
        dropLabel(repo, pr.number, "pull request", names.session);
        pr.labels = pr.labels.filter((l) => !sameLabel(l.name, names.session));
        poll.sessionSeen.delete(key(repo, pr.number));
        log(`${at}: ${names.session} removed, no worker on it and quiet for ${seen === void 0 ? `${cfg.sessionHours} hours` : `${WORKTREE_MINUTES} minutes, no process in its worktree`}`);
      }
      const quiet = poll.unanswered.get(at);
      const newest = poll.jobs.findLast((j) => ofRepo(j) && j.pr === pr.number);
      const stage = newest?.handled && newest.stage !== "build" ? newest.stage : void 0;
      const owner2 = newest?.handled && newest.capped !== void 0 ? capOf(poll.caps, newest, poll.jobs) : null;
      const capRaised = owner2 !== null && newest?.capped !== void 0 && applied(owner2, newest.caps ?? {}, onOf(cfg.caps))[newest.capped.metric] !== newest.capped.cap;
      const redo = levelFor(cfg.answers, "cappedStop") === "never" && newest?.head !== void 0 && newest?.handled === true && newest.outOfTime === true && newest.requested === true && !hasLabel(pr, names.needsHuman);
      let threads;
      const openThreads = () => threads ??= reviewThreads(repo, pr.number);
      const approvedHead = hasLabel(pr, names.needsHuman) && approved(pr.headRefOid);
      const lead = running ? null : leadAt(pr);
      const heldBy = (taken ? `taken: \`cedarloom handback ${at}\` hands it back` : null) ?? (lead ? `a session works on its branch in ${lead}; no follow-up or merge until no process has worked there for ${WORKTREE_MINUTES} minutes` : null) ?? held(pr, running, waits, cfg.resumeOnReply, mergers, names, release);
      const state = JSON.stringify([capRaised, redo, approvedHead, ...approvedHead && !heldBy ? [openThreads().map((t) => t.id).sort()] : [], pr.updatedAt, pr.mergeable, pr.mergeStateStatus, pr.reviewDecision, pr.checks, defaultHead?.oid, cfg.resumeOnReply, cfg.trustedAuthors, cfg.reviewBots, cfg.flow.followUps, running, waits, repoBot, release && [release.provider.name, release.passes]]);
      const skipped = heldBy ?? (quiet?.state === state ? quiet.reason : null);
      let d;
      let runHeld = false;
      let all = [];
      if (skipped) {
        d = { action: "skip", reason: skipped };
        if (!pr.isCrossRepository && !hasLabel(pr, names.session) && (!pr.isDraft || hasLabel(pr, names.needsHuman))) own(repo, pr.checks);
      } else {
        if (!COMMIT.test(pr.headRefOid)) throw new Error("no head commit");
        const judged = { ...pr, checks: headChecks(repo, pr.headRefOid, pr.checks.length < 100 ? pr.checks : repositoryOf(repo).commitChecks(repo, pr.headRefOid)) };
        all = texts(repo, pr.number);
        const trust = { writes, trustedAuthors: cfg.trustedAuthors, reviewBots: cfg.reviewBots.logins };
        const headDate = commitDate(repo, pr.headRefOid);
        const started = redo && newest?.head !== void 0 ? commitDate(repo, newest.head) : void 0;
        const last2 = labelTimes(repo, pr.number);
        const needsOwner = { labelled: last2("labeled", names.needsHuman), unlabelled: last2("unlabeled", names.needsHuman) };
        let answered;
        const ownerAnswered = () => answered ??= ownerAnswer(repo, pr.number, names.needsHuman, cfg.trustedAuthors, poll.self ?? "");
        const unsigned = () => signs(pr.baseRefName) && unverified(repo, pr.number);
        const job = poll.jobs.find((j) => ofRepo(j) && j.pr === pr.number && j.issue !== void 0 && j.tracker === void 0 && !j.closesIssue);
        if (job?.issue !== void 0) {
          if (appUnread(pr)) throw new NextPoll("closing reference not checked: the GitHub App bot login was not read this poll");
          const added = closeLine(repo, pr.number, job.issue, poll.self ?? "", repoBot);
          job.closesIssue = true;
          if (added) log(`${at}: ${added}`);
        }
        const built = poll.jobs.find((j) => ofRepo(j) && j.pr === pr.number && j.issue !== void 0 && !j.followUp);
        const review = stage === "review" ? () => ({ standing: { valid: false, failed: false, recheck: null }, fixRounds: cfg.flow.gates[riskOf()].fixRounds }) : ours ? () => reviewGate(repo, clone, pr, cfg, poll, riskOf(), ownerAnswered) : void 0;
        d = decide(judged, { threads: openThreads, fixBots: () => fixesBots(cfg.reviewBots.fix, flowRuns.critical || labelledCritical, () => built?.issue !== void 0 ? trackerOf(homeOf(built)).issue(homeOf(built), built.issue)?.body ?? null : flowIssue?.issue != null ? trackerOf(issueHome(flowIssue)).issue(issueHome(flowIssue), flowIssue.issue)?.body ?? null : null, () => repositoryOf(repo).pullRequest(repo, pr.number).body), unsigned, texts: all, trust, headDate, sessionEnd: sessionEnd(all, poll.self ?? "", last2("labeled", names.session), last2("unlabeled", names.session), last2("unlabeled", names.session, last2("labeled", names.session))), running, waiting: waits, needsOwner, labels: names, resume: cfg.resumeOnReply, merge: cfg.merge, paused, defaultBranch: base, defaultHead, redFixes, adoptedRed, self: poll.self ?? "", appBot: repoBot, codeOwners: owners, capRaised, redo: started, needsHuman: levelAt(levelFor(cfg.answers, "questions"), riskOf()), release, followUps: cfg.flow.followUps, redHeads: () => redHeads(pr.headRefName, pr.headRefOid), contains: (p) => red !== null && holdsRed(repo, red, p, poll) === true, restarts: restartsOf(repo, pr.number), noTries: noTriesOf(repo, pr.number), approved, authored: () => repositoryOf(repo).commitChecks(repo, pr.headRefOid), requiredChecks: () => rulesOf(pr.baseRefName).requiredChecks, ...review ? { review } : {}, ...newest?.takenAt !== void 0 && newest.released !== void 0 ? { taken: { from: newest.takenAt, to: newest.released } } : {} });
        if (stage === "merge" && (d.action === "follow-up" || d.action === "review")) {
          const why = `handed back at merge, it needs ${d.action === "review" ? `a review follow-up: ${d.reason}` : `a follow-up for ${d.reasons.join("; ")}`}`;
          d = { action: "needs-human", reason: why, comment: `CedarLoom leaves this pull request to you: it was ${why}, and \`--stage merge\` starts none. Push a fix or remove \`${names.needsHuman}\`, and its follow-ups go on by the usual rules.` };
        }
        const holder2 = flowRuns.find((r) => r.status === "open");
        runHeld = holder2 !== void 0 && mergeHead(holder2) !== pr.headRefOid && (d.action === "merge" || d.action === "review" || d.action === "follow-up" && "review" in d && d.review);
        if (runHeld) d = { action: "skip", reason: `its flow run ${holder2.runId} judges ${pr.headRefOid}` };
        const left = flowRuns.at(-1);
        if (d.action !== "skip" && left?.status === "ended" && left.prHead === pr.headRefOid && (left.outcome === "escalated" || left.outcome === "failed" && (left.verdicts.at(-1)?.verdict === "fail" || holdsHuman(ownerCleared(left.verdicts.filter((v) => v.headSha === left.prHead), ownerAnswered().labelled, ownerAnswered().unlabelled)))) && askOf(repo, "questions") === "never") d = { action: "skip", reason: `its flow run ${left.runId} ended ${left.outcome} at this head, left open by needsHuman never` };
        if (d.action !== "skip" && takeMoved(poll.takes, prKeys(poll, repo, pr.number, pr.headRefName))) d = { action: "skip", reason: "taken" };
      }
      const takenNow = () => takeMoved(poll.takes, prKeys(poll, repo, pr.number, pr.headRefName));
      const fence = () => {
        if (takenNow()) throw new NextPoll("skip: taken");
      };
      let line = `${d.action}: ${"reason" in d ? d.reason : d.reasons.join("; ")}`;
      const wait = greenWait(poll.green.get(at), pr.headRefOid, Date.now());
      let pushed = null;
      let conflicts = [];
      if (d.action === "follow-up" && "conflict" in d) {
        try {
          const merged2 = mergeBase(clone(), pr, signs(pr.baseRefName), fence);
          if (typeof merged2 === "string") pushed = merged2;
          else conflicts = merged2;
        } catch (e) {
          if (e instanceof NextPoll) throw e;
          note(poll, `${at} merge`, `${pr.baseRefName} not merged in code: ${message(e)}`, "warn");
        }
      }
      if (pushed !== null && d.action === "follow-up") {
        fence();
        counted(repo, pr.number, countLine(d, [], pushed), true);
        line = `conflict follow-up: merged ${pr.baseRefName} in code and pushed ${pushed}, no worker`;
      } else if (d.action === "follow-up") {
        const f = d;
        let runs = [];
        if (f.failed.length) try {
          runs = failedRuns(repo, newestRuns(repo, pr.headRefOid));
          if (f.reasons.length === 1) runs = rerunLogs(repo, runs);
        } catch (e) {
          note(poll, `${at} runs`, `not read: ${message(e)}`, "warn");
        }
        fence();
        const reran = rerunAll(repo, reruns(f, runs), poll, at);
        if (reran.length) {
          fence();
          counted(repo, pr.number, countLine(f, reran.map((r) => r.name)));
          line = `follow-up${"n" in f ? ` ${f.n}` : ""}: reran ${reran.map((r) => `${r.name} (${r.id})`).join(", ")}, no worker`;
        } else {
          line = null;
          queue(poll, { repo, work: "follow-up", at, number: pr.number, title: pr.title, age: pr.createdAt }, (hold) => {
            if (takenNow()) return hold("skip: taken");
            const isCritical = !f.resume && hasLabel(pr, names.needsHuman) || flowRuns.critical || labelledCritical;
            const builtJob = poll.jobs.findLast((j) => !j.followUp && !j.closed && j.repo.toLowerCase() === repo.toLowerCase() && (j.pr === void 0 ? j.branch === pr.headRefName : j.pr === pr.number));
            const prRisk2 = isCritical ? "critical" : builtJob?.role?.risk ?? "elevated";
            const prBuild = cfg.models.levels?.build[prRisk2] ?? cfg.models.build;
            const hasCapped = cappedRun(poll.jobs, repo, pr.number) !== null;
            const prRole = { build: prBuild, risk: prRisk2, session: sessionOf(cfg.watch, repo, cfg.session), ...isCritical ? { critical: true } : {}, ...redFixes.includes(pr.headRefName) ? { fix: true } : {}, ...hasCapped ? { disallowColab: true } : {} };
            const room = admitted(poll, prRole);
            const merges = conflicted(f.reasons);
            if (merges && poll.merging.has(repo.toLowerCase())) return hold(`follow-up held: a conflict follow-up runs in ${repo}`);
            const why = !room.fits ? room.line : f.resume && waiting ? null : scopeHeld(poll, repo, false);
            if (takenNow()) return hold("skip: taken");
            if (why) {
              const said = heldThreads(f, pr.headRefOid, all, poll.self ?? "");
              if (said) comment(repo, pr.number, said);
              return hold(`follow-up held: ${why}`);
            }
            let regenerating = null;
            if (merges) {
              try {
                regenerating = startRegenerate(repo, clone(), pr, f, cfg, poll, base, signs(pr.baseRefName), fence);
              } catch (e) {
                if (e instanceof NextPoll) return hold(e.message);
                note(poll, `${at} regenerate`, `not started, a worker resolves the conflict: ${message(e)}`, "warn");
              }
            }
            const resolvedRoom = regenerating ? null : resolveRoomBeforeStart(poll, room, prRole);
            if (!regenerating && takenNow()) return hold("skip: taken");
            if (!regenerating && (!resolvedRoom || !resolvedRoom.fits)) {
              const said = heldThreads(f, pr.headRefOid, all, poll.self ?? "");
              if (said) comment(repo, pr.number, said);
              return hold(`follow-up held: ${resolvedRoom?.line ?? room.line}`);
            }
            if (f.resume) {
              if (waiting) {
                provider(waiting.sessionProvider, "stop", waiting.job);
                endWaits(waiting, Date.now(), "owner");
              }
              if (takenNow()) return hold("skip: taken");
              ownerLift(repo, pr.number, "pull request");
              pr.labels = pr.labels.filter((l) => !sameLabel(l.name, names.needsHuman));
            }
            if (!regenerating && resolvedRoom) startFollowUp(repo, clone(), pr, { ...f, signed: signs(pr.baseRefName), logs: failedLogs(withLogs(repo, runs)), facts: factsOf(cfg, resolvedRoom), redCi: cfg.flow.points.followUp.redCi, reviewAfter: ours ? reviewAfterOf(riskOf(), cfg) : null }, resolvedRoom, poll);
            poll.running.add(key(repo, pr.number));
            if (merges) poll.merging.add(repo.toLowerCase());
            note(poll, at, regenerating ? `conflict follow-up: regenerate job ${regenerating.job} started for ${regenerating.regenerate?.files.join(", ")}, no worker` : startedLine(f, conflicts));
          });
        }
      } else if (d.action === "review") {
        const r = d;
        line = null;
        queue(poll, { repo, work: "follow-up", at, number: pr.number, title: pr.title, age: pr.createdAt }, (hold) => {
          const risk2 = riskOf();
          const role = { build: cfg.models.levels?.build[risk2] ?? cfg.models.build, risk: risk2, ...risk2 === "critical" ? { critical: true } : {}, ...redFixes.includes(pr.headRefName) ? { fix: true } : {} };
          const admit = admitted(poll, role);
          const why = !admit.fits ? admit.line : scopeHeld(poll, repo, false);
          if (why) return hold(`wait: ${r.reason}, review follow-up held: ${why}`);
          const room = resolveRoomBeforeStart(poll, admit, role);
          if (!room.fits) return hold(`wait: ${r.reason}, review follow-up held: ${room.line}`);
          let job;
          try {
            job = startWorker(clone(), reviewBrief({ repo, pr, risk: risk2, facts: factsOf(cfg, room), head: r.head, recheck: r.recheck, findings: r.findings }), { repo, pr: pr.number, followUp: true, review: true, branch: pr.headRefName, count: reviewLine(r), head: pr.headRefOid }, void 0, room, poll);
          } catch (e) {
            throw new Error(`wait: ${r.reason}, review follow-up not started: ${message(e)}`);
          }
          try {
            countJob(job, poll.jobs);
          } catch (e) {
            log(`${at}: review follow-up comment not posted yet: ${message(e)}`, "warn");
          }
          poll.running.add(key(repo, pr.number));
          note(poll, at, `wait: ${r.reason}, review follow-up started`);
        });
      } else if (d.action === "needs-human") {
        if (d.comment) comment(repo, pr.number, d.comment);
        fence();
        ownerTakes(pr, `${d.action}: ${d.reason}`);
        if (stage === "merge" && newest) {
          delete newest.stage;
          writeJobs(poll.jobs);
        }
      } else if ("took" in d && d.comment) {
        const said = d.comment;
        defaulted({ repo, n: pr.number, ask: "never", ...d.took }, () => comment(repo, pr.number, said));
      } else if (d.action === "lift") {
        ownerLift(repo, pr.number, "pull request");
        pr.labels = pr.labels.filter((l) => !sameLabel(l.name, names.needsHuman));
      } else if (d.action === "merge" && !wait.merges) {
        line = "wait: green, merges once its head was first seen 3 minutes ago";
      } else if (d.action === "merge" && merged) {
        line = "wait: green, a merge of this repository ran this poll, judged against its base on the next poll";
      } else if (d.action === "merge") {
        const tip = baseTipOf(repo, base);
        if (tip !== defaultHead?.oid) throw new NextPoll(`not merged: ${base} moved to ${tip.slice(0, 7)} since this poll read it, judged on the next poll`);
        const { required: queue2, queued: queued2, entries } = repositoryOf(repo).mergeQueue(repo, pr.number);
        const enqueued = poll.enqueued ??= /* @__PURE__ */ new Map();
        const again = queue2 && enqueued.get(at) === pr.headRefOid;
        const ahead = queue2 && !queued2 && entries > 0;
        const merges = !(queued2 || ahead || again || holdsTip(clone(), pr, tip));
        if (again) fence();
        const pushed2 = merges ? mergeBase(clone(), pr, signs(pr.baseRefName), fence) : void 0;
        if (queued2) line = `wait: in the merge queue of ${base}`;
        else if (ahead) line = `wait: ${entries} pull request(s) in the merge queue of ${base}, enqueued once it is empty`;
        else if (again) {
          line = `not queued again, labelled ${names.needsHuman}: ${pr.headRefOid.slice(0, 7)} left the merge queue of ${base} unmerged`;
          ownerTakes(pr, line);
        } else if (pushed2 !== void 0) {
          line = Array.isArray(pushed2) ? `wait: ${base} moved to ${tip.slice(0, 7)}, and merging it in conflicts in ${pushed2.join(", ")}: the conflict follow-up takes it once GitHub reports it` : `wait: ${base} moved to ${tip.slice(0, 7)}, merged it in as ${pushed2.slice(0, 7)}, merges once that head is green`;
        } else {
          const landed = landedFiles(repo, pr, tip);
          const links = typeof landed === "string" ? landed : baseLinks(repo, tip);
          const files = typeof landed === "string" ? landed : typeof links === "string" ? links : landed.files;
          const manifests = typeof landed === "string" || typeof files === "string" ? { changes: [], added: [] } : manifestHolds(repo, landed.files, tip, landed.merge);
          const mergeAt = levelFor(cfg.answers, "merge");
          const hold = mergeHold(files, typeof links === "string" ? [] : links, manifests.changes, cfg.sensitivePaths, { sensitive: levelFor(cfg.answers, "sensitivePaths"), owned: ownerListsOf(cfg), merge: mergeAt, dependencies: levelFor(cfg.answers, "dependencies"), dependencyScope: cfg.scopes.dependencies }, d.pass === true, manifests.added, release);
          if (appUnread(pr) && (hold.owner === null && d.fix !== "own" || redFixes.includes(pr.headRefName))) throw new NextPoll("not graded: the GitHub App bot login was not read this poll");
          const graded = hold.owner === null && d.fix !== "own" ? mergeGrade(repo, pr, poll.jobs, flowRuns, labelledCritical, poll.self ?? "", repoBot) : null;
          const why = graded ? `merge grade ${graded.grade}${graded.reasons.length ? ` (${graded.reasons.join("; ")})` : ""}` : "";
          fence();
          const approvedHigh = graded?.grade === "high" && approved(pr.headRefOid);
          let holds = [];
          if (hold.owner !== null) {
            line = `not merged, labelled ${names.needsHuman}: ${d.fix ? `the fix of red ${base}, ` : ""}${hold.owner}`;
            ownerTakes(pr, line, d.fix ? "red default branch" : "owner merge");
          } else if (graded?.grade === "high" && mergeAt !== "never" && !approvedHigh) {
            if (!lastPost(all, poll.self ?? "", `${GRADE_HIGH} ${pr.headRefOid}:`)) comment(repo, pr.number, gradeComment(pr.headRefOid, graded, names.needsHuman));
            fence();
            line = `not merged, labelled ${names.needsHuman}: ${why}`;
            const held2 = holder();
            if (held2 && !held2.waits) ownerGate(held2, repo, pr.number, pr.headRefOid, why);
            ownerTakes(pr, line, "owner merge");
          } else if (graded?.grade === "medium" && !inHours(cfg.mergeHours, /* @__PURE__ */ new Date())) {
            line = `wait: ${why}, merges within mergeHours ${cfg.mergeHours}`;
          } else if ((holds = mergeHolds(cfg.flow.points.merge.before, { repo, pr: pr.number, head: pr.headRefOid, tree: () => verifiedTree(clone(), pr.headRefOid), base: { ref: base, sha: tip }, files: files.map((f) => f.path) }, (text) => note(poll, `${at} merge.before`, text, "warn"))).length && (mergeAt !== "never" || holds.some((h) => h.step.atNever === "hold"))) {
            fence();
            const named = (mergeAt === "never" ? holds.filter((h) => h.step.atNever === "hold") : holds).map(holdLine).join("; ");
            if (mergeAt === "never") {
              if (!lastPost(all, poll.self ?? "", `${MERGE_HELD} ${pr.headRefOid}:`)) comment(repo, pr.number, `${MERGE_HELD} ${pr.headRefOid}: ${named}. It stays open while these steps hold, also where nobody is asked.`);
              line = `not merged: merge.before held by ${named}`;
            } else {
              line = `not merged, labelled ${names.needsHuman}: merge.before held by ${named}`;
              ownerTakes(pr, line, "owner merge");
            }
          } else {
            const taken2 = [hold.taken, graded?.grade === "high" && !approvedHigh ? why : null, holds.length ? `merge.before ${holds.map(holdLine).join("; ")}` : null].filter((s) => s !== null).join("; ") || null;
            merged = true;
            line = merge(repo, pr.number, pr.headRefOid, base, queue2, takenNow, (now) => releaseFor({ ...now, title: pr.title }), () => cfg.reviewBots.logins);
            if (line === "skip: taken") merged = false;
            const entered = line.startsWith("queued ");
            if (entered) enqueued.set(at, pr.headRefOid);
            if (line.startsWith("merged ")) {
              mergedNumbers.add(pr.number);
              scoped.mine = scoped.mine.filter((p) => p !== pr);
            }
            if (line.startsWith("merged ") || entered) {
              if (graded?.grade === "medium") line += `; ${why}`;
              if (approvedHigh) line += `; the owner approved its gate at ${pr.headRefOid} past ${why}`;
              if (taken2 !== null) {
                line += `; ${cfg.needsHuman === "never" ? "needsHuman never" : "actions"} took the merge past ${taken2}`;
                mergedAtNever({ repo, n: pr.number, kind: taken2 === hold.taken && hold.took.every((a) => a === "sensitivePaths") ? "sensitive merge" : taken2 === hold.taken && hold.took.every(isOwnerKind) ? "owner-path merge" : taken2 === hold.taken && hold.took.every((a) => a === "dependencies") ? "dependency merge" : "merge", ask: "never", reason: taken2, ...taken2 === hold.taken && hold.took.some(isOwnerKind) ? { action: hold.took.find((a) => cfg.answers[a].critical === "notify") ?? hold.took.find(isOwnerKind) ?? hold.took[0] } : {} }, `${TOOK} the merge instead of asking: ${taken2}. Review it yourself.`, (e) => note(poll, `${at} needsHuman never comment`, `not posted: ${message(e)}`, "warn"), cfg.answers);
              }
              if (release?.passes) {
                line += "; actions.release took the merge of a release pull request";
                mergedAtNever({ repo, n: pr.number, kind: "release merge", ask: "never", reason: "a release pull request" }, `${TOOK} the merge of this release pull request instead of asking (actions.release). Review the release yourself.`, (e) => note(poll, `${at} release merge comment`, `not posted: ${message(e)}`, "warn"));
              }
              if (hold.passed !== null) {
                line += `; the fix of red ${base} merged past ${hold.passed}`;
                try {
                  comment(repo, pr.number, `This fix of red \`${base}\` merged past ${hold.passed}: the watcher's own fix flow run's, ${reviewAfterOf("critical", cfg) ? "reviewed as critical work and " : ""}green at ${pr.headRefOid} with every check that fails on \`${base}\`. Review it yourself.`);
                } catch (e) {
                  note(poll, `${at} red fix comment`, `not posted: ${message(e)}`, "warn");
                }
              }
            }
          }
        }
      }
      keep(poll.green, at, wait.green);
      if (d.action !== "skip" && !line?.startsWith("merged ")) poll.handled.push({ repo, number: pr.number });
      if (d.action === "skip" && d.reason !== "taken" && !runHeld && hasLabel(pr, names.needsHuman)) poll.unanswered.set(at, { state, reason: d.reason });
      else poll.unanswered.delete(at);
      if (line !== null) note(poll, at, line);
    } catch (e) {
      poll.handled.push({ repo, number: pr.number });
      note(poll, at, message(e), "error");
      if (!(e instanceof NextPoll) && !budget.paused()) ownerStep("step failed", repo, pr.number, "pull request");
    }
    if (!paused) try {
      requestReviews(repo, pr, codeowners, poll);
    } catch (e) {
      note(poll, `${at} reviews`, message(e), "warn");
    }
  }
  poll.pulls.set(repo.toLowerCase(), {
    repo,
    polled: (/* @__PURE__ */ new Date()).toISOString(),
    // The sensitive paths that hold a merge: none where the sensitivePaths row does not ask; ownerPaths, each kind of the built-in list with its level and paths.
    ...configRead ? { merge: cfg.merge, sensitivePaths: levelFor(cfg.answers, "sensitivePaths") === "never" ? [] : cfg.sensitivePaths, ownerPaths: ownerListsOf(cfg), reviewBots: cfg.reviewBots.logins } : {},
    prs: prs.filter((pr) => !mergedNumbers.has(pr.number))
  });
  if (issuesDue && !paused) try {
    followChains(repo, clone, base, cfg, writes, poll);
  } catch (e) {
    note(poll, `${repo} flow chains`, message(e), "error");
  }
  const shape = cfg.flow.triggers["shape"];
  if (issuesDue && shape.enabled && inActiveHours(shape, /* @__PURE__ */ new Date())) {
    if (paused) noteHeld(poll, `${repo} shape issues`, `held: ${PAUSED}`);
    else try {
      pollShape(repo, clone, base, cfg, writes, poll);
    } catch (e) {
      note(poll, `${repo} shape issues`, message(e), "error");
    }
  }
  const ready = cfg.flow.triggers["build"];
  const readyOn = ready.enabled && inActiveHours(ready, /* @__PURE__ */ new Date());
  const labelled = readyOn && issuesDue;
  if ((labelled || queued.length) && paused) noteHeld(poll, `${repo} ready issues`, `held: ${PAUSED}`);
  else if (labelled || queued.length) {
    try {
      pollIssues(repo, clone, base, defaultHead?.oid, prs, cfg, writes, poll, queued, labelled);
    } catch (e) {
      note(poll, `${repo} ready issues`, message(e), "error");
    }
  } else if (configRead && !readyOn) poll.readyWaits.delete(repo.toLowerCase());
  if (issuesDue && paused) noteHeld(poll, `${repo} triggers`, `held: ${PAUSED}`);
  else if (issuesDue) try {
    fireTriggers(repo, clone, base, cfg, writes, poll);
  } catch (e) {
    note(poll, `${repo} triggers`, message(e), "error");
  }
  if (issuesDue && !paused) try {
    releaseStaleClaims(repo, cfg, poll);
  } catch (e) {
    note(poll, `${repo} issue claims`, message(e), "error");
  }
  if (issuesDue && paused) note(poll, `${repo} plans`, `held: ${PAUSED}`);
  else if (issuesDue) try {
    pollPlans(repo, cfg, poll);
  } catch (e) {
    note(poll, `${repo} plans`, message(e), "error");
  }
  if (issuesDue) try {
    pollAfterMerge(repo, clone, base);
  } catch (e) {
    note(poll, `${repo} reverts and fixes after merge`, message(e), "warn");
  }
  if (configRead) try {
    pollAnalyze(repo, clone, base, cfg, poll);
  } catch (e) {
    note(poll, `${repo} analyze run`, message(e), "error");
  }
  if (alertsDue) try {
    pollWorkflows(repo, base, poll);
  } catch (e) {
    note(poll, `${repo} workflow runs`, message(e), "error");
  }
  if (cfg.alerts.enabled && alertsDue) pollAlerts(repo, clone, base, prs, cfg, poll, paused);
}
function pollPlans(repo, cfg, poll) {
  const handled = /* @__PURE__ */ new Set();
  for (const n of acceptedPlans(repo, budget)) {
    handled.add(n);
    try {
      const r = acceptPlan({ repo, n, gh: budget, ready: cfg.flow.triggers["build"].enabled, trustedAuthors: cfg.trustedAuthors });
      if ("refused" in r) {
        log(`${repo}#${n}: plan not run, told on the plan: ${r.refused}`, "warn");
        continue;
      }
      log(`${repo}#${n}: plan accepted: ${r.filed.length ? `filed ${r.filed.map((f) => `item ${f.n} as #${f.issue}`).join(", ")}` : "no item accepted"}${r.dropped.length ? `; dropped ${r.dropped.join(", ")}` : ""}`);
    } catch (e) {
      log(`${repo}#${n}: plan not run: ${message(e)}`, "error");
    }
  }
  if (cfg.answers.plans.elevated === "ask") return;
  const trustedAuthors = withBot(cfg.trustedAuthors, cfg.providers.issues === "github" ? poll.appBot ?? null : null);
  for (const { n, kind } of ownPlans(repo, budget, (k) => inScope(cfg.scopes.plans, k))) {
    if (handled.has(n)) continue;
    try {
      const r = acceptOwn({ repo, n, gh: budget, trustedAuthors });
      if (!r) continue;
      log(`${repo}#${n}: plan accepted by actions.plans: filed ${r.filed.map((f) => `item ${f.n} as #${f.issue}`).join(", ")}`);
      chose({ repo, n, kind: "plan accepted", ask: "never", reason: `a ${kind} plan` }, null, cfg.answers);
    } catch (e) {
      log(`${repo}#${n}: plan not accepted: ${message(e)}`, "error");
    }
  }
}
function pollAfterMerge(repo, clone, base) {
  if (!BRANCH.test(base)) return;
  const events = readTasks(TASKS).filter((e) => e.repo.toLowerCase() === repo.toLowerCase());
  const waiting = (event, days) => {
    const since = new Date(Date.now() - days * 24 * HOUR).toISOString();
    const marked = new Set(events.flatMap((e) => e.event === event ? [e.merge] : []));
    return events.filter((e) => e.event === "closed" && e.state === "merged" && typeof e.mergeCommit === "string" && e.at >= since && !marked.has(e.mergeCommit));
  };
  const merged = waiting("reverted", REVERT_DAYS);
  const unfixed = waiting("fixed-after", FIX_DAYS);
  if (!merged.length && !unfixed.length) return;
  const git = hookFreeGit(clone());
  git("fetch", "--quiet", "origin", `+refs/heads/${base}:refs/remotes/origin/${base}`);
  const oldest = [...merged, ...unfixed].map((e) => e.at).sort()[0];
  const commits = git("log", "-z", "--format=%H%x1f%cI%x1f%s%x1f%b", `--since=${oldest}`, `refs/remotes/origin/${base}`).split("\0").filter(Boolean).map((c) => {
    const [oid = "", at = "", subject2 = "", body = ""] = c.split("");
    return { oid: oid.trim(), at, subject: subject2, body };
  });
  const subject = (oid) => {
    try {
      return git("log", "-1", "--format=%s", oid).trim();
    } catch {
      return "";
    }
  };
  for (const e of reverts(merged.map((closed) => ({ closed, subject: subject(closed.mergeCommit) })), commits)) {
    record(e, `${repo}#${e.pr}`);
    log(`${repo}#${e.pr}: reverted by ${e.commit.slice(0, 7)}`);
  }
  if (!unfixed.length) return;
  const from = new Date(Date.parse(oldest) - 24 * HOUR).toISOString();
  const changed = git("log", "--first-parent", "--diff-merges=first-parent", "--no-renames", "--name-only", "--format=%x1e%H%x1f%cI", `--since=${from}`, `refs/remotes/origin/${base}`).split("").filter(Boolean).map((c) => {
    const [head = "", ...files] = c.split("\n");
    const [oid = "", at = ""] = head.split("");
    return { oid, at, files: files.filter(Boolean).map((f) => f.startsWith('"') ? f.slice(1, -1) : f) };
  });
  for (const e of fixesAfter(unfixed, changed)) {
    record(e, `${repo}#${e.pr}`);
    log(`${repo}#${e.pr}: changed again within ${FIX_DAYS} days of its merge by ${e.commit.slice(0, 7)}`);
  }
}
const COMPARE_CAP = 300;
function comparedSince(repo, commit, head) {
  if (repositoryOf(repo).compareStatus(repo, commit, head, true) !== "ahead") return null;
  const files = repositoryOf(repo).comparedFiles(repo, commit, head);
  return files && files.length < COMPARE_CAP ? files : null;
}
function closeTask(repo, n, issue) {
  const pr = repositoryOf(repo).pullRequest(repo, n);
  const oids = new Set(repositoryOf(repo).pullRequestCommits(repo, n));
  let runs = [];
  if (BRANCH.test(pr.headRefName)) {
    try {
      runs = repositoryOf(repo).branchRuns(repo, pr.headRefName).filter((r) => oids.has(r.headSha));
    } catch (e) {
      log(`${repo}#${n}: runs not read, its task has no CI rounds: ${message(e)}`, "warn");
    }
  }
  let bots;
  if (pr.mergedAt) {
    try {
      const compared = /* @__PURE__ */ new Map();
      const files = (commit) => compared.has(commit) ? compared.get(commit) : compared.set(commit, comparedSince(repo, commit, pr.headRefOid)).get(commit);
      bots = botThreads(repositoryOf(repo).reviewComments(repo, n, true), pr.headRefOid, files);
    } catch (e) {
      log(`${repo}#${n}: review bot threads not read: ${message(e)}`, "warn");
    }
  }
  return closing({ repo, issue, pr: n, state: pr.mergedAt ? "merged" : "closed", mergeCommit: pr.mergedAt ? pr.mergeCommit : null, opened: pr.createdAt, at: pr.mergedAt ?? pr.closedAt ?? "", runs, texts: texts(repo, n), labels: labelEvents(repo, n), needsHuman: labelsOf(repo).needsHuman, ...bots ? { bots } : {} });
}
function retireClosed(repo, prs, poll) {
  const ofRepo = (j) => j.repo.toLowerCase() === repo.toLowerCase();
  const drop = (job) => {
    poll.jobs.splice(poll.jobs.indexOf(job), 1);
    writeJobs(poll.jobs);
  };
  const open = new Set(prs.map((pr) => pr.number));
  const heads = new Set(prs.filter((pr) => !pr.isCrossRepository).map((pr) => pr.headRefName));
  for (const at of poll.reviewsAsked.keys()) if (at.startsWith(`${repo}#`) && !open.has(Number(at.slice(repo.length + 1)))) poll.reviewsAsked.delete(at);
  for (const at of poll.enqueued?.keys() ?? []) if (at.startsWith(`${repo}#`) && !open.has(Number(at.slice(repo.length + 1)))) poll.enqueued?.delete(at);
  const linked = /* @__PURE__ */ new Set();
  for (const job of poll.jobs.filter((j) => ofRepo(j) && !j.handled && j.limited && j.pr === void 0 && !heads.has(j.branch))) {
    try {
      if (prOf(job)) linked.add(job);
    } catch (e) {
      note(poll, `${repo} ${job.branch} worker ${job.job}`, `pull request not read: ${message(e)}`, "warn");
    }
  }
  for (const job of poll.jobs.filter((j) => j.pr !== void 0 && ofRepo(j) && !open.has(j.pr))) {
    if (prTaken(poll, repo, job.pr, job.branch)) continue;
    try {
      const { state } = repositoryOf(repo).pullRequest(repo, job.pr);
      if (state === "OPEN") continue;
      const same = poll.jobs.filter((j) => ofRepo(j) && j.pr === job.pr);
      if (!same.some((j) => j.closed)) {
        task(closeTask(repo, job.pr, same.find((j) => j.issue !== void 0 && j.tracker === void 0)?.issue ?? flowRunsOf(poll, repo, { number: job.pr, headRefName: job.branch }).findLast((r) => r.issue !== null && r.tracker === null)?.issue ?? null));
        for (const j of same) j.closed = true;
      }
      const taken = job.handled ? [] : [key(repo, job.pr), ...linked.has(job) ? [branchKey(repo, job.branch)] : []].filter((k) => poll.running.has(k));
      if (taken.length) {
        provider(job.sessionProvider, "stop", job.job);
        delete job.paused;
        endWaits(job, Date.now());
        for (const k of taken) poll.running.delete(k);
      }
      if (state === "MERGED" && job.tracker !== void 0) closeOutside(job, repositoryOf(repo).webUrl(repo, { kind: "pullRequest", number: job.pr }));
      ended(job, job.handled ? null : "stopped", { status: "stopped", result: null, reason: `its pull request ${state.toLowerCase()} while it ran` }, true);
      const out = provider(job.sessionProvider, "cleanup", job.job);
      if (out.removed) drop(job);
      note(poll, `${repo}#${job.pr} worker ${job.job}`, `${state.toLowerCase()}, ${cleaned(out)}`);
    } catch (e) {
      if (job.handled && job.count === void 0 && missingJob(e)) {
        drop(job);
        note(poll, `${repo}#${job.pr} worker ${job.job}`, "state gone, removed from jobs.json");
      } else {
        note(poll, `${repo}#${job.pr} worker ${job.job}`, `cleanup failed: ${message(e)}`, "warn");
      }
    }
  }
  const held2 = new Set(poll.jobs.filter(ofRepo).flatMap((j) => j.pr === void 0 ? [] : [j.pr]));
  const seen = (n) => `${repo}#${n}`.toLowerCase();
  const event = (r) => !held2.has(r.pr) && !closedSeen.has(seen(r.pr));
  let settled = null;
  try {
    const list = readJson(OUTSIDE_CLOSED, []);
    if (!Array.isArray(list) || !list.every((x) => typeof x === "string")) throw new Error("not a list of run IDs");
    settled = new Set(list);
  } catch (e) {
    note(poll, `${repo} flow run outside issues`, `none closed: ${OUTSIDE_CLOSED} not read: ${message(e)}`, "warn");
  }
  const outside = (r) => settled !== null && r.tracker !== null && r.issue !== null && !settled.has(r.runId);
  const due = runsOf(poll).filter((r) => isFlowRun(r.runId) && r.repo?.toLowerCase() === repo.toLowerCase() && r.pr !== null && !open.has(r.pr) && (event(r) || outside(r)));
  if (!due.length) return;
  if (due.some(event)) {
    try {
      for (const e of readTasks(TASKS)) if (e.event === "closed" && e.repo.toLowerCase() === repo.toLowerCase() && e.pr !== null) closedSeen.add(seen(e.pr));
    } catch (e) {
      return note(poll, `${repo} flow run pull requests`, `closed events not read: ${message(e)}`, "warn");
    }
  }
  for (const r of due) {
    const n = r.pr;
    if (!event(r) && !outside(r)) continue;
    try {
      const { state, closedAt, mergedAt } = repositoryOf(repo).pullRequest(repo, n);
      if (state === "OPEN") continue;
      if (outside(r) && state === "MERGED") {
        closeOutside({ tracker: r.tracker, issue: r.issue }, repositoryOf(repo).webUrl(repo, { kind: "pullRequest", number: n }));
        settled.add(r.runId);
        const kept = new Set(runsOf(poll).map((x) => x.runId));
        writeJson(OUTSIDE_CLOSED, [...settled].filter((id) => kept.has(id)));
      }
      if (!event(r)) continue;
      const at = Date.parse(mergedAt ?? closedAt ?? "");
      if (at < Date.now() - poll.cfg.watch.logDays * 24 * HOUR) {
        closedSeen.add(seen(n));
        continue;
      }
      task(closeTask(repo, n, r.tracker === null ? r.issue : null));
      closedSeen.add(seen(n));
      note(poll, `${repo}#${n} flow run ${r.runId}`, "closed event recorded");
    } catch (e) {
      note(poll, `${repo}#${n} flow run ${r.runId}`, `closed event or outside close not recorded: ${message(e)}`, "warn");
    }
  }
}
const closedSeen = /* @__PURE__ */ new Set();
const OUTSIDE_CLOSED = join(DIR, "outside-closed.json");
function closeLine(repo, n, issue, self, appBot) {
  const pr = repositoryOf(repo).pullRequest(repo, n);
  if (pr.state !== "OPEN" || !isOwnAuthor(pr.author?.login, self, appBot) || repositoryOf(repo).closingIssues(repo, n).some((i) => i.number === issue && i.repo.toLowerCase() === repo.toLowerCase())) return null;
  repositoryOf(repo).editPullRequestBody(repo, n, `${pr.body.trimEnd()}

Closes ${repo}#${issue}
`);
  return `no closing reference to #${issue}, Closes ${repo}#${issue} added to the body`;
}
const MATCHABLE = /^[\x20-\x5b\x5d-\x7e]+$/;
function worktreesOf(repo, path) {
  const clone = cloneOf(repo, path, false);
  if (clone === void 0) return [];
  return hookFreeGit(clone)("worktree", "list", "--porcelain", "-z").split("\0\0").map((record2) => record2.split("\0")).flatMap((lines) => {
    const listed = lines.find((l) => l.startsWith("worktree "))?.slice("worktree ".length);
    if (!listed || lines.some((l) => l.startsWith("prunable"))) return [];
    const branch = lines.find((l) => l.startsWith("branch refs/heads/"))?.slice("branch refs/heads/".length) ?? null;
    try {
      return [{ dir: realpathSync.native(listed), branch }];
    } catch {
      return [];
    }
  });
}
export {
  ALERT_POLL,
  cappedRun,
  closeLine,
  countJob,
  counted,
  gitSigns,
  merge,
  mergeBase,
  mergedAtNever,
  pollRepo,
  retireClosed
};
