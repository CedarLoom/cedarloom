import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { hookFreeGit } from "../core/git.mjs";
import { formatQuestion, quote } from "../core/question.mjs";
import { unguarded } from "../core/registry.mjs";
import { ownerAnswerOf } from "../core/verdict.mjs";
import { accountName, resetOf } from "../shared/account-usage.mjs";
import { measure, readings as hostReadings, reserved } from "./capacity.mjs";
import { authorLogin, trusts, writers } from "../core/precheck.mjs";
import { agentPost, byAgent } from "../core/thread.mjs";
import { accountsMap, levelFor } from "../core/config.mjs";
import { choiceOf, rowOfTaken } from "./choices.mjs";
import {} from "../shared/order.mjs";
import { ENTRY, entryOf } from "./queue.mjs";
import { capOf, keysOf, parse as parseCaps } from "./caps.mjs";
import { read as readTasks } from "./tasks.mjs";
import { TOOK, capStopped } from "./watch.mjs";
import { addLabel, append, CAPS, CHOICES, QUEUE, DIR, dropLabel, edited, HOUR, label, labelsOf, LIMITS, live, loader, log, message, namesOf, note, ownerStep, ownRepository, readJson, remember, replaceJobIfNotCancelled, repoConfig, repositoryOf, sameLabel, syncCancelled, TASKS, trackerOf, unlabel, VERSION, writeJobs, writeJson } from "./common.mjs";
import { hostedCandidates } from "./model-servers.mjs";
import { runStarted, takeMoved } from "./run-journal.mjs";
import { accountArgs, activeOf, admitted, capabilitiesOf, ended, endWaits, hoursOf, kindOf, leftOf, pickedAccountOf, pluginArgs, provider, quietOf, sandboxArgs, sandboxOf, workerArgs } from "./starts.mjs";
import { sameRepo } from "../shared/repository.mjs";
const isTaken = (job) => job.takenAt !== void 0 && job.released === void 0;
const answerOf = (c, answers) => {
  const [action, risk] = rowOfTaken(c);
  try {
    return (answers ?? repoConfig(c.repo)?.cfg.answers)?.[action][risk] ?? "notify";
  } catch {
    return "notify";
  }
};
function defaulted(c, post, answers) {
  chose(c, /^https:\/\/\S+$/m.exec(post(answerOf(c, answers) === "allow"))?.[0] ?? null, answers);
}
function chose(c, url, answers) {
  const [action] = rowOfTaken(c);
  if (answerOf(c, answers) === "allow") {
    log(`${c.repo}#${c.n}: default taken by actions.${action} allow: ${c.reason}`);
    return;
  }
  try {
    append(CHOICES, choiceOf(c, url));
  } catch (e) {
    log(`${c.repo}#${c.n}: default taken not recorded: ${message(e)}`, "error");
  }
}
const labelEvents = (repo, n) => repositoryOf(repo).pullRequestLabelEvents(repo, n, true).map((e) => ({ ...e, label: e.label.toLowerCase() }));
const issueLabelEvents = (repo, n) => trackerOf(repo).events(repo, n, true).flatMap(({ event, label: label2, at }) => (event === "labeled" || event === "unlabeled") && label2 !== null ? [{ event, label: label2.toLowerCase(), at, by: null }] : []);
function labelTimes(repo, n, issue = false) {
  const events = issue ? issueLabelEvents(repo, n) : labelEvents(repo, n);
  return (event, name, before) => events.filter((e) => e.event === event && e.label === name.toLowerCase() && (!before || Date.parse(e.at) < Date.parse(before))).at(-1)?.at ?? null;
}
const ownerAnswer = (repo, n, name, owners, self) => ownerAnswerOf(labelEvents(repo, n), [repo.split("/")[0] ?? "", ...owners], name, self);
function texts(repo, n) {
  const of = (kind) => (t) => ({ ...t, kind, body: t.body ?? "" });
  const repository = repositoryOf(repo);
  return [
    ...repository.pullRequestComments(repo, n, true).map(of("comment")),
    ...repository.reviews(repo, n, true).map(of("review")),
    ...repository.reviewComments(repo, n, true).map(of("review comment"))
  ];
}
function issueState(repo, n) {
  try {
    return trackerOf(repo).view(repo, n).state;
  } catch (e) {
    if (/Could not resolve to an issue/.test(String(e.stderr ?? ""))) return null;
    throw e;
  }
}
const headOf = (job) => repositoryOf(job.repo).branchHead(job.repo, job.branch);
function ownerIssue(repo, { title, body }, reopen = false, known, step = "needs-human") {
  const state = known === void 0 ? null : issueState(repo, known);
  const found = known !== void 0 && state !== null ? { number: known, state } : trackerOf(repo).list(repo, { state: "all", search: `in:title "${title}" author:@me`, limit: 100 }).find((i) => i.title === title);
  const again = found !== void 0 && found.state !== "OPEN" && (typeof reopen === "function" ? reopen(found.number) : reopen);
  if (found && again) trackerOf(repo).reopen(repo, found.number);
  if (found && (found.state === "OPEN" || again)) {
    trackerOf(repo).edit(repo, found.number, { title, addLabels: [labelsOf(repo).needsHuman], body: agentPost(body) });
    ownerStep(step, repo, found.number, "issue");
  }
  if (found) return found.number;
  const url = trackerOf(repo).create(repo, title, [labelsOf(repo).needsHuman], agentPost(body));
  const created = repositoryOf(repo).parseWebUrl(url);
  if (created?.kind !== "issue") throw new Error(`gh issue create printed no issue: ${url}`);
  const n = created.number;
  ownerStep(step, repo, n, "issue");
  return n;
}
function unfinished(repo, n) {
  const issue = trackerOf(repo).closing(repo, n);
  return issue !== null && issue.state === "OPEN" && !issue.labels.some((l) => sameLabel(l, labelsOf(repo).needsHuman)) && !issue.closedBy.some((pr) => pr.state !== "CLOSED" && !pr.isCrossRepository);
}
function toOwner(repo, n, why, ready, queued, detail, atNever) {
  if (!unfinished(repo, n)) return;
  const quoted = detail ? `

${typeof detail === "string" ? quote(detail) : formatQuestion(detail)}` : "";
  if (atNever) {
    if (queued) edited(QUEUE, () => writeJson(QUEUE, readJson(QUEUE, []).filter((e) => {
      const q = entryOf(e);
      return !(q && sameRepo(q.tracker, repo) && q.n === n);
    })));
    const posts = trackerOf(repo).comments(repo, n, false);
    const said = posts.some((p) => (atNever.self === null || p.author?.toLowerCase() === atNever.self.toLowerCase()) && byAgent(p.body ?? "") && p.body?.startsWith(TOOK) && Date.parse(p.at) >= Date.parse(atNever.since));
    const retry2 = queued ? "queue it again with `cedarloom queue add`" : `add \`${ready}\` again`;
    if (!said && why !== null) defaulted({ repo, n, kind: "issue open", ask: "never", reason: why }, () => trackerOf(repo).comment(repo, n, agentPost(`${TOOK} leaving the issue open instead of asking: ${why}. No worker starts it again on its own: to retry, ${retry2}; to take it yourself, add \`${labelsOf(repo).needsHuman}\`.${quoted}`)));
    return;
  }
  const retry = queued ? ": it stays queued" : ` and add \`${ready}\` again`;
  if (why !== null) trackerOf(repo).comment(repo, n, agentPost(`${why}, so it waits for you. To retry, remove \`${labelsOf(repo).needsHuman}\`${retry}.${quoted}`));
  label(repo, n, "issue");
}
function closeOutside(job, url) {
  const { tracker, issue } = job;
  if (tracker === void 0 || issue === void 0) return;
  if (trackerOf(tracker).view(tracker, issue).state === "OPEN") trackerOf(tracker).close(tracker, issue, { reason: "completed", comment: agentPost(`Its CedarLoom worker's pull request merged: ${url}`) });
  dropLabel(tracker, issue, "issue", labelsOf(tracker).session);
}
const withBot = (trusted, bot) => bot ? [...trusted, bot] : trusted;
function closeDone(job, sha, appBot) {
  if (job.issue === void 0 || job.queued) return null;
  const found = repoConfig(job.repo);
  if (!found || levelFor(found.cfg.answers, "closes") !== "never" || !unfinished(job.repo, job.issue)) return null;
  const item = trackerOf(job.repo).read(job.repo, job.issue);
  if (!trusts({ trustedAuthors: withBot(found.cfg.trustedAuthors, found.cfg.providers.issues === "github" ? appBot : null) }, writers((login) => repositoryOf(job.repo).permission(job.repo, login)))(item)) {
    return found.cfg.providers.issues === "github" && appBot === void 0 && authorLogin(item.author).endsWith("[bot]") ? void 0 : null;
  }
  let status = "";
  try {
    status = repositoryOf(job.repo).compareStatus(job.repo, sha, found.base, false);
  } catch {
    return null;
  }
  if (status !== "ahead" && status !== "identical") return null;
  dropLabel(job.repo, job.issue, "issue", labelsOf(job.repo).session);
  dropLabel(job.repo, job.issue, "issue", job.ready);
  const n = job.issue;
  defaulted({ repo: job.repo, n, kind: "close", ask: "never", reason: `its worker reports every done check passing on ${found.base} at ${sha.slice(0, 7)}` }, (allow) => {
    trackerOf(job.repo).close(job.repo, n, allow ? { reason: "completed" } : { reason: "completed", comment: agentPost(`${TOOK} closing the issue instead of asking: its CedarLoom worker reports that every done check already passes on \`${found.base}\` at ${sha}, so it built nothing. If one does not, reopen the issue.`) });
    return item.url;
  });
  return `closed as completed at ${sha.slice(0, 7)} by actions.closes`;
}
const RETRY = "CedarLoom retries this issue once:";
const RETRY_BRANCH = "which continues the branch";
const retryPost = (author, body, self) => self !== "" && author?.toLowerCase() === self.toLowerCase() && byAgent(body) && body?.startsWith(RETRY) === true;
function retryOnce(job, why, ask, self) {
  if (job.tracker !== void 0 || job.issue === void 0 || !unfinished(job.repo, job.issue)) return false;
  const posts = trackerOf(job.repo).comments(job.repo, job.issue, false);
  if (posts.some((p) => retryPost(p.author, p.body, self))) return false;
  dropLabel(job.repo, job.issue, "issue", labelsOf(job.repo).session);
  if (!job.queued) addLabel(job.repo, job.issue, "issue", job.ready);
  const n = job.issue;
  defaulted({ repo: job.repo, n, kind: "retry", ask, reason: `its worker ${why} without a pull request`, ...job.risk ? { risk: job.risk } : {} }, () => trackerOf(job.repo).comment(job.repo, n, agentPost(`${RETRY} its CedarLoom worker ${why} without a pull request. By \`needsHuman\` ${ask}, CedarLoom takes the default in place of asking you: one more worker, ${headOf(job) ? `${RETRY_BRANCH} \`${job.branch}\` where this one pushed it` : "from the default branch, as this one pushed nothing"}. If that one fails too, the issue ${ask === "never" ? "stays open with no worker on it" : "waits for you"}. To stop the retry, add \`${labelsOf(job.repo).needsHuman}\`.`)));
  return true;
}
function prOf(job) {
  const prs = repositoryOf(job.repo).pullRequests(job.repo, { state: "all", head: job.branch });
  const opened = prs.find((pr) => pr.headRefName === job.branch && !pr.isCrossRepository && Date.parse(pr.createdAt) >= Date.parse(job.started) - 10 * 6e4 && !(pr.closedAt && Date.parse(pr.closedAt) < Date.parse(job.started)));
  if (opened) job.pr = opened.number;
  return opened !== void 0;
}
const waitsOn = (job, cause) => job.waited?.some((w) => w.cause === cause && w.to === void 0) ?? false;
function wait(job, cause, at) {
  if (!waitsOn(job, cause)) (job.waited ??= []).push({ cause, from: new Date(at).toISOString() });
}
function setAside(job, jobs, hours) {
  if (syncCancelled(job)) return;
  const at = `${job.repo}${job.pr === void 0 ? ` ${job.branch}` : `#${job.pr}`}`;
  if (!job.limited) {
    try {
      provider(job.sessionProvider, "stop", job.job);
    } catch (e) {
      log(`${at}: worker ${job.job} not stopped: ${message(e)}`, "warn");
    }
  }
  if (syncCancelled(job)) return;
  job.waitedOut = true;
  ended(job, null, null);
  writeJobs(jobs);
  log(`${at}: worker ${job.job} set aside after ${hours} hours of waits (caps.waits); its worktree and branch stay, its slots are free`);
}
function late(job, now, scheduleHours) {
  if (job.handled || job.stopped) return false;
  if (job.outOfTime) return true;
  const hours = hoursOf(job, scheduleHours);
  if (job.ended || hours === null) return false;
  return activeOf(job, now) >= hours * HOUR;
}
const unreadGit = /* @__PURE__ */ new Set();
function stalled(job, now) {
  if (job.stall === void 0 || !job.worktree || job.schedule !== void 0 || job.handled || job.stopped || job.outOfTime || job.ended || waitsOn(job, "owner")) return false;
  progressed(job, progressOf(job.worktree, (e) => {
    if (!unreadGit.has(job.job)) log(`${job.repo}${job.pr === void 0 ? ` ${job.branch}` : `#${job.pr}`}: worker ${job.job}: progress read without git, its files' change times alone: ${message(e)}`, "warn");
    unreadGit.add(job.job);
  }), now);
  return quietOf(job, now) >= job.stall * 6e4;
}
function progressed(job, state, now) {
  if (job.state === state) return;
  if (job.state !== void 0) {
    job.maxGap = Math.max(job.maxGap ?? 0, Math.round(quietOf(job, now) / 6e4));
    job.lastProgress = new Date(now).toISOString();
  }
  job.state = state;
}
const PROGRESS_READ = 15e3;
function progressOf(worktree, unread) {
  const hash = (text) => createHash("sha256").update(text).digest("hex");
  let head, listed;
  try {
    const git = hookFreeGit(worktree, void 0, PROGRESS_READ);
    head = git("rev-parse", "HEAD");
    if (git("ls-files", "--stage", "-z").split("\0").some((entry) => entry.startsWith("160000 "))) return hash(`${head}\0${newestFile(worktree)}`);
    listed = git("status", "--porcelain", "-z", "--untracked-files=all");
  } catch (e) {
    if (e instanceof Error && "status" in e) throw e;
    unread(e);
    return hash(`\0${newestFile(worktree)}`);
  }
  const entries = listed.split("\0");
  let newest = 0;
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    if (entry.length < 4) continue;
    newest = Math.max(newest, lstatSync(join(worktree, entry.slice(3)), { throwIfNoEntry: false })?.mtimeMs ?? 0);
    if (/[RC]/.test(entry.slice(0, 2))) i++;
  }
  return hash(`${head}\0${listed}\0${newest}`);
}
const UNWALKED = /* @__PURE__ */ new Set([".git", "node_modules", ".pnpm-store", ".venv", "venv", "__pycache__", "target", "dist", "build", ".next", ".cache"]);
const WALK_LIMIT = 5e4;
function newestFile(root) {
  let newest = 0, seen = 0;
  const folders = [root];
  while (folders.length && seen < WALK_LIMIT) {
    const folder = folders.pop();
    let entries;
    try {
      entries = readdirSync(folder, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (++seen > WALK_LIMIT) break;
      if (UNWALKED.has(entry.name)) continue;
      const path = join(folder, entry.name);
      newest = Math.max(newest, lstatSync(path, { throwIfNoEntry: false })?.mtimeMs ?? 0);
      if (entry.isDirectory()) folders.push(path);
    }
  }
  return newest;
}
function limitEnd(job, limit, jobs, accounts) {
  const now = Date.now();
  const kept = readJson(LIMITS, {});
  const { usage } = measure(DIR, [limit.agent], () => hostReadings(accountsMap(accounts)));
  const reading = usage.state === "on" ? usage.agents.find((h) => h.agent === limit.agent) : void 0;
  const read = reading?.state === "read" ? reading.accounts : [];
  const id = job.account ?? read.find((a) => a.active)?.id;
  const key = id === void 0 ? limit.agent : `${limit.agent}@${id}`;
  const reset = resetOf(limit.resetsAt === null ? null : Date.parse(limit.resetsAt), usage, limit.agent, now, id);
  const until = new Date(Math.max(reset, Date.parse(kept[key] ?? "") || 0)).toISOString();
  writeJson(LIMITS, { ...kept, [key]: until });
  ended(job, "limit", null);
  job.limited = true;
  wait(job, "limit", now);
  writeJobs(jobs);
  try {
    if (capabilitiesOf(job.sessionProvider, limit.agent).needsYou) {
      provider(job.sessionProvider, "stop", job.job);
      delete job.session;
      writeJobs(jobs);
    }
  } catch (e) {
    log(`${job.repo}${job.pr === void 0 ? ` ${job.branch}` : `#${job.pr}`}: worker ${job.job} session not closed after usage limit: ${message(e)}`, "warn");
  }
  log(`${job.repo}${job.pr === void 0 ? ` ${job.branch}` : `#${job.pr}`}: worker ${job.job} stopped at the ${limit.agent} usage limit; no start on ${limit.agent}${id === void 0 ? "" : ` account ${accountName(read, id)}`} until ${until}`);
}
function continueLimited(poll) {
  const waiting = poll.jobs.filter((j) => j.limited && !j.handled && !j.stopped && !j.closed && !j.stuck && !isTaken(j));
  const taken = waiting.filter((j) => !j.waitedOut).map(live);
  for (const k of taken) poll.running.delete(k);
  for (const job of waiting) {
    const at = `${job.repo}${job.pr === void 0 ? ` ${job.branch}` : `#${job.pr}`}`;
    let c = null;
    const role = job.role ?? { build: poll.cfg.models.build };
    try {
      const hosted = hostedCandidates(role.build.candidates, poll.cfg.modelServers);
      if (hosted.every((x) => poll.refused.has(x.agent))) {
        if (hosted.some((x) => poll.refused.get(x.agent)?.at !== null)) {
          note(poll, at, `worker ${job.job} waits to continue: every candidate's agent refused a worker, a start of the last hour among them`);
          continue;
        }
        throw new Error(`every candidate's agent refused a worker's work, until the watcher restarts: ${[...new Set(hosted.map((x) => x.agent))].join(", ")}`);
      }
      let open = poll.unguarded.get(job.repo.toLowerCase());
      if (open === void 0) {
        try {
          const cfg = loader(["--repo", job.repo]);
          remember(job.repo, cfg);
          open = unguarded(cfg.providers);
        } catch (e) {
          note(poll, at, `worker ${job.job} waits to continue after ${job.stage === "build" ? "its handback" : "its usage limit"}: its providers were not read: ${message(e)}`, "warn");
          continue;
        }
      }
      if (open !== null) {
        note(poll, at, `worker ${job.job} waits to continue after ${job.stage === "build" ? "its handback" : "its usage limit"}: ${open}`);
        continue;
      }
      if (job.waitedOut && job.conflict && poll.merging.has(job.repo.toLowerCase())) {
        note(poll, at, `worker ${job.job} waits to continue after ${job.stage === "build" ? "its handback" : "its usage limit"}: a conflict follow-up runs in ${job.repo}`);
        continue;
      }
      const room = admitted(poll, { ...role, noModelServer: true });
      if (!room.fits || !room.candidate) {
        note(poll, at, `worker ${job.job} waits to continue after ${job.stage === "build" ? "its handback" : "its usage limit"}: ${room.line}`);
        continue;
      }
      if (syncCancelled(job)) continue;
      c = room.candidate;
      const begun = Date.now();
      const caps = capabilitiesOf(job.sessionProvider, c.agent);
      if (takeMoved(poll.takes, keysOf(job, poll.jobs))) {
        note(poll, at, "skip: taken");
        continue;
      }
      const roomUsage = "usage" in room ? room.usage : void 0;
      const picked = pickedAccountOf(poll, c, roomUsage, caps);
      const out = provider(job.sessionProvider, "continue", job.job, ...workerArgs(c, poll.cfg.workerPermissionMode, caps), ...pluginArgs(caps), ...accountArgs(picked), ...sandboxArgs(job.sessionProvider, poll.cfg.sandbox));
      const now = Date.now();
      const next = { ...job, job: out.job, first: job.first ?? job.job, sandbox: (job.sandbox ?? "none") === "none" ? "none" : sandboxOf(job.sessionProvider, poll.cfg.sandbox), agent: c.agent, model: c.model, begun: new Date(now).toISOString(), waited: (job.waited ?? []).map((w) => ({ ...w })), version: VERSION };
      endWaits(next, now);
      for (const k of ["limited", "waitedOut", "outcome", "worktree", "ended", "asked", "effort", "used", "session", "account", "stage", "outOfTime", "capped", "hours", "stalled", "roundGate", "pauseSpent"]) delete next[k];
      if (c.effort !== void 0) next.effort = c.effort;
      if (picked) next.account = picked.id;
      if (typeof out.worktree === "string" && out.worktree) next.worktree = out.worktree;
      if (!replaceJobIfNotCancelled(poll.jobs, job, next)) {
        try {
          provider(job.sessionProvider, "stop", out.job);
        } catch (e) {
          log(`${at}: cancelled continuation ${out.job} not stopped, kept for retry: ${message(e)}`, "warn");
          poll.jobs.push({ ...next, stopped: true, cancelled: true, outcome: true });
          writeJobs(poll.jobs);
        }
        continue;
      }
      poll.running.add(live(next));
      if (next.conflict) poll.merging.add(next.repo.toLowerCase());
      poll.started[c.agent] = (poll.started[c.agent] ?? 0) + 1;
      runStarted(next, kindOf(next), poll.jobs, poll.takes);
      note(poll, at, `worker ${job.job} continues as ${out.job} on ${c.agent} ${c.model}${leftOf(out)}`);
      try {
        reserved(DIR, begun, out.job);
      } catch (e) {
        note(poll, at, `worker ${out.job}: after its continue: ${message(e)}`, "warn");
      }
    } catch (e) {
      if (e.status === 3 && c) {
        poll.refused.set(c.agent, { why: message(e), at: Date.now() });
        note(poll, at, `worker ${job.job} waits to continue after ${job.stage === "build" ? "its handback" : "its usage limit"}: ${c.agent} refused it: ${message(e)}`);
        continue;
      }
      job.stuck = true;
      delete job.outcome;
      writeJobs(poll.jobs);
      note(poll, at, `worker ${job.job} not continued, it ends as failed: ${message(e)}`, "error");
    }
  }
  for (const k of taken) poll.running.add(k);
}
function uncapped(memory, jobs, caps) {
  const open = jobs.filter((j) => !j.closed);
  const tasks = [...new Set(open.flatMap((j) => keysOf(j, jobs)))].filter((k) => ENTRY.test(k));
  const items = /* @__PURE__ */ new Map();
  const byProvider = /* @__PURE__ */ new Map();
  for (const task of tasks) {
    const [, repo = "", n = ""] = ENTRY.exec(task) ?? [];
    let name;
    try {
      name = namesOf(repo).issues;
    } catch (e) {
      note(memory, `${task} uncapped`, `not read, its providers were not read: ${message(e)}`, "warn");
      continue;
    }
    byProvider.set(name, [...byProvider.get(name) ?? [], { task, repo, number: Number(n) }]);
  }
  try {
    for (const group of byProvider.values()) for (let i = 0; i < group.length; i += 50) {
      const chunk = group.slice(i, i + 50);
      const found = trackerOf(chunk[0]?.repo ?? "").labelled(chunk);
      chunk.forEach(({ task }, j) => items.set(task, found[j] ?? null));
    }
  } catch (e) {
    return note(memory, "uncapped", `not read: ${message(e)}`, "warn");
  }
  memory.seen.delete("uncapped");
  const writes = /* @__PURE__ */ new Map();
  let ends;
  for (const [task, item] of items) {
    const uncap = labelsOf(ENTRY.exec(task)?.[1] ?? "").uncapped;
    if (!item?.labels.some((l) => sameLabel(l, uncap))) continue;
    const at = `${task} ${uncap}`;
    const mine = open.filter((j) => keysOf(j, jobs).includes(task));
    const job = mine.findLast((j) => !j.handled) ?? mine.at(-1);
    if (!job) continue;
    try {
      const added = item.added.filter((e) => sameLabel(e.label, uncap)).at(-1);
      const login = added?.actor ?? null;
      const repo = job.repo.toLowerCase();
      if (!writes.has(repo)) writes.set(repo, writers((login2) => repositoryOf(job.repo).permission(job.repo, login2)));
      if (!added) {
        note(memory, at, "ignored: its addition is not among the last 50 label events", "warn");
        continue;
      }
      if (Date.parse(added.labelUpdatedAt) > Date.parse(added.at)) {
        note(memory, at, "ignored: the label was changed after its addition, as a rename to it would", "warn");
        continue;
      }
      if (login === null || !writes.get(repo)?.(login)) {
        note(memory, at, `ignored: added by ${login ?? "no actor"}, who has no write access`, "warn");
        continue;
      }
      const time = Date.parse(added.at);
      const owner = capOf(caps, job, jobs);
      if (!owner || Date.parse(owner.at) < time) {
        const keys = keysOf(job, jobs);
        ends ??= readTasks(TASKS);
        const ran = [...ends.flatMap((e) => e.event === "ended" && [e.issue, e.pr].some((n) => n !== null && keys.includes(`${e.repo.toLowerCase()}#${n}`)) ? [[Date.parse(e.start), Date.parse(e.at)]] : []), ...mine.filter((j) => !j.handled).map((j) => [Date.parse(j.started), Infinity])];
        if (ran.some(([from = 0, to = 0]) => time >= from && time <= to)) {
          note(memory, at, `ignored: added while a job of its task ran, as a worker could have`, "warn");
          continue;
        }
        const set = { at: new Date(Math.max(time, Date.now())).toISOString(), unlimited: true };
        edited(CAPS, () => {
          let file = {};
          try {
            file = parseCaps(readFileSync(CAPS, "utf8"));
          } catch (e) {
            if (e.code !== "ENOENT") throw e;
          }
          writeJson(CAPS, { ...file, [task]: set });
        });
        caps[task] = set;
        log(`${at}: added by ${login}, the usage caps of its task are lifted`);
      } else if (!owner.unlimited) continue;
      if (job.capped === void 0 || job.pr === void 0 || !job.handled) continue;
      memory.self ||= ownRepository().login();
      const last = labelTimes(job.repo, job.pr);
      const { needsHuman } = labelsOf(job.repo);
      if (capStopped(texts(job.repo, job.pr), memory.self, { labelled: last("labeled", needsHuman), unlabelled: last("unlabeled", needsHuman) }, job.started)) {
        unlabel(job.repo, job.pr, "pull request");
        log(`${job.repo}#${job.pr}: ${needsHuman} of its cap stop removed for ${uncap}`);
      }
    } catch (e) {
      note(memory, at, `not applied: ${message(e)}`, "warn");
    }
  }
}
export {
  RETRY,
  RETRY_BRANCH,
  chose,
  closeDone,
  closeOutside,
  continueLimited,
  defaulted,
  headOf,
  isTaken,
  issueState,
  labelEvents,
  labelTimes,
  late,
  limitEnd,
  ownerAnswer,
  ownerIssue,
  prOf,
  retryOnce,
  retryPost,
  setAside,
  stalled,
  texts,
  toOwner,
  uncapped,
  wait,
  waitsOn,
  withBot
};
