import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, isAbsolute, join, resolve, sep } from "node:path";
import { foldRunToIndexes, listRuns, runDir } from "../core/journal.mjs";
import { workerTools } from "../providers/session/registry.mjs";
import { dropParts } from "../shared/log.mjs";
import { BRANCH } from "../core/policy.mjs";
import { claimRun } from "./run-journal.mjs";
import { isFlowRun } from "./flow-runner.mjs";
import { grouped, read, rows } from "./tasks.mjs";
const { hiddenFiles, operations } = workerTools;
const DAY = 864e5;
const HOUR = 36e5;
const stderr = (e) => String(e.stderr || e.message).trim().split("\n")[0];
const failure = (e) => `not checked: ${stderr(e)}`;
const DEPENDENCIES = /* @__PURE__ */ new Set(["node_modules", ".venv", "dist", "build", ".turbo"]);
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const finished = (job, status) => ["done", "failed", "stopped"].includes(status) && job.handled === true && job.count === void 0;
const inside = (path, dir) => path === dir || path.startsWith(dir + sep);
const reason = (e) => String(e.message).split("\n")[0] ?? "";
const names = (dir) => {
  try {
    return readdirSync(dir);
  } catch (e) {
    if (["ENOENT", "ENOTDIR"].includes(e.code ?? "")) return [];
    throw e;
  }
};
function heldPaths(output) {
  const paths = output.split("\n").filter((line) => line.startsWith("n")).map((line) => line.slice(1));
  return paths.flatMap((path) => [path, Buffer.concat(path.split(/\\x([0-9a-fA-F]{2})/).map((part, i) => i % 2 ? Buffer.from([parseInt(part, 16)]) : Buffer.from(part))).toString()]);
}
function walk(path) {
  const st = lstatSync(path);
  const out = { newest: Math.max(st.mtimeMs, st.ctimeMs), bytes: st.blocks * 512, git: false };
  if (!st.isDirectory()) return out;
  for (const name of readdirSync(path)) {
    const inner = walk(join(path, name));
    out.newest = Math.max(out.newest, inner.newest);
    out.bytes += inner.bytes;
    out.git ||= name === ".git" || inner.git;
  }
  return out;
}
function retire(job, status, state, now, daysKept) {
  if (!finished(job, status)) return null;
  if (state === "MERGED" || state === "CLOSED") return `its pull request is ${state.toLowerCase()}`;
  const age = now - Date.parse(job.started);
  return age >= daysKept * DAY ? `ended, started ${Math.floor(age / DAY)} days ago` : null;
}
function salvageDue(job, state, closedAt, now, daysKept) {
  const closed = Date.parse(closedAt ?? "");
  return job.pr !== void 0 && (state === "MERGED" || state === "CLOSED") && !Number.isNaN(closed) && now - closed >= daysKept * DAY;
}
function cleanBranches(git, base, mergedOf) {
  const held = new Set(git("worktree", "list", "--porcelain", "-z").split("\0").filter((l) => l.startsWith("branch refs/heads/")).map((l) => l.slice("branch refs/heads/".length)));
  const deleted = [], kept = [];
  for (const line of git("for-each-ref", "--format=%(refname:lstrip=2)%00%(objectname)%00%(symref)", "refs/heads").split("\n").filter(Boolean)) {
    const [branch = "", oid = "", symref = ""] = line.split("\0");
    if (branch === base || symref || !BRANCH.test(branch)) continue;
    try {
      const prs = mergedOf(branch);
      if (!prs.length) continue;
      if (held.has(branch)) {
        kept.push({ branch, why: "a worktree has it checked out" });
        continue;
      }
      const contained = prs.some((pr) => {
        try {
          git("merge-base", "--is-ancestor", oid, pr.headRefOid);
          return true;
        } catch {
          return false;
        }
      });
      if (!contained) {
        kept.push({ branch, why: "it holds commits that its merged pull request's head does not, or this clone lacks that head" });
        continue;
      }
      const out = git("branch", "-D", "--", branch);
      const was = /(\S+)\)\.?$/m.exec(out)?.[1] ?? "";
      deleted.push(/^[0-9a-f]{4,}$/.test(was) && oid.startsWith(was) ? branch : `${branch}, which held ${was} when deleted, not the checked ${oid}: restore it with git branch ${branch} ${was}`);
    } catch (e) {
      kept.push({ branch, why: failure(e) });
    }
  }
  return { deleted, kept };
}
function cleanAgentWorktrees(gitAt, clone, mergedOf, cwds) {
  const git = gitAt(clone);
  const agents = join(realpathSync.native(clone), ".claude", "worktrees") + sep;
  const removed = [], kept = [];
  for (const lines of git("worktree", "list", "--porcelain", "-z").split("\0\0").map((record) => record.split("\0"))) {
    let worktree;
    try {
      worktree = realpathSync.native(lines.find((l) => l.startsWith("worktree "))?.slice("worktree ".length) ?? "");
    } catch {
      continue;
    }
    if (!worktree.startsWith(agents)) continue;
    const keep = (why) => kept.push({ worktree, why });
    try {
      if (!/^[\x20-\x5b\x5d-\x7e]+$/.test(worktree)) {
        keep("its path holds a character the process check cannot match");
        continue;
      }
      const at = gitAt(worktree);
      const state = () => {
        const [head2 = "", ref2 = ""] = at("rev-parse", "HEAD", "--symbolic-full-name", "HEAD").split("\n");
        const entries = at("status", "--porcelain", "--untracked-files=normal", "--ignored=matching").split("\n").filter(Boolean);
        const dependency = (line) => line.startsWith("!! ") && line.endsWith("/") && DEPENDENCIES.has(basename(line.slice(3, -1)));
        const changed = entries.filter((line) => !dependency(line)).join("\n");
        const dependencies = entries.filter(dependency).map((line) => line.slice(3, -1));
        return { head: head2, ref: ref2, changed, dependencies, hidden: hiddenFiles(at), operations: operations(worktree, at) };
      };
      const checked = state();
      const { head, ref } = checked;
      if (checked.changed) {
        keep(`changed, untracked or ignored files in ${checked.changed.split("\n").length} paths`);
        continue;
      }
      if (checked.hidden) {
        keep(`${checked.hidden} tracked files marked assume-unchanged or skip-worktree, whose edits git status hides`);
        continue;
      }
      if (checked.operations.length) {
        keep(`an unfinished operation: ${checked.operations.join(", ")}`);
        continue;
      }
      if (ref.startsWith("refs/heads/")) {
        const branch = ref.slice("refs/heads/".length);
        if (!BRANCH.test(branch)) {
          keep(`its branch name ${branch} is not checked`);
          continue;
        }
        if (!mergedOf(branch).some((pr) => {
          try {
            git("merge-base", "--is-ancestor", head, pr.headRefOid);
            return true;
          } catch {
            return false;
          }
        })) {
          keep(`its branch ${branch} is in the head of no merged pull request`);
          continue;
        }
      } else if (ref === "HEAD") {
        const unpushed = git("rev-list", "--count", head, "--not", "--remotes=origin").trim();
        if (unpushed !== "0") {
          keep(`detached with ${unpushed} commits that no origin branch holds`);
          continue;
        }
      } else {
        keep("neither on a branch nor detached");
        continue;
      }
      if (cwds().some((dir) => dir === worktree || dir.startsWith(worktree + sep))) {
        keep("a process works in it");
        continue;
      }
      if (checked.dependencies.some((path) => walk(join(worktree, path)).git)) {
        keep("a dependency folder holds a .git");
        continue;
      }
      if (JSON.stringify(state()) !== JSON.stringify(checked)) {
        keep("it changed during the check");
        continue;
      }
      try {
        git("worktree", "remove", worktree);
      } catch (e) {
        keep(`its removal failed (a refusal deletes nothing, a partial delete leaves files without a worktree record): ${stderr(e)}`);
        continue;
      }
      removed.push(worktree);
    } catch (e) {
      keep(failure(e));
    }
  }
  return { removed, kept };
}
function pruneDependencies(job, status, worktree, sandbox, repo, git, held, apply = true) {
  const removed = [], failed = [];
  if (!finished(job, status)) return { removed, failed };
  if (!isAbsolute(worktree)) throw new Error(`${worktree} is no absolute path`);
  const dir = resolve(worktree);
  if (!existsSync(dir)) return { removed, failed };
  if (!lstatSync(dir).isDirectory()) throw new Error(`${worktree} is no folder`);
  const top = realpathSync(dir);
  const [gitDir = "", commonDir = ""] = git("rev-parse", "--git-dir", "--git-common-dir").split("\n");
  const linked = resolve(top, gitDir) !== resolve(top, commonDir);
  const real = (path) => {
    try {
      return realpathSync(path);
    } catch {
      return resolve(path);
    }
  };
  const from = repo === void 0 ? void 0 : real(repo);
  const ownClone = !linked && sandbox !== void 0 && sandbox !== "none" && from !== void 0 && !inside(from, top) && !inside(top, from) && resolve(top, gitDir) === join(top, ".git") && lstatSync(join(top, ".git")).isDirectory();
  if (git("rev-parse", "--show-toplevel").trim() !== top || !(linked || ownClone)) throw new Error(`${worktree} is no linked worktree's top, nor a job's own clone`);
  if (held.some((path) => inside(path, top))) return { removed, failed };
  for (const entry of git("ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--directory").split("\0")) {
    if (!entry.endsWith("/") || !DEPENDENCIES.has(basename(entry))) continue;
    const path = join(top, entry.slice(0, -1));
    try {
      if (!lstatSync(path).isDirectory() || realpathSync(path) !== path) continue;
      try {
        git("check-ignore", "-q", "--", entry);
      } catch {
        continue;
      }
      const { bytes, git: repository } = walk(path);
      if (repository) continue;
      if (apply) rmSync(path, { recursive: true });
      removed.push({ path, bytes });
    } catch (e) {
      failed.push({ path, why: reason(e) });
    }
  }
  return { removed, failed };
}
function sweepSessions(root, configDirs, held, now) {
  const removed = [], failed = [];
  const dir = resolve(root);
  if (!existsSync(dir)) return { removed, failed };
  const st = lstatSync(dir);
  if (!st.isDirectory() || st.uid !== process.getuid?.()) throw new Error(`${root} is no folder of this user`);
  const top = realpathSync(dir);
  const changed = (file) => {
    try {
      const s = statSync(file);
      return Math.max(s.mtimeMs, s.ctimeMs);
    } catch (e) {
      if (e.code === "ENOENT") return 0;
      throw e;
    }
  };
  const transcripts = /* @__PURE__ */ new Map();
  for (const config of configDirs) for (const project of names(join(config, "projects"))) {
    for (const name of names(join(config, "projects", project))) {
      const id = name.slice(0, -".jsonl".length);
      if (name.endsWith(".jsonl") && ID.test(id)) transcripts.set(id, Math.max(transcripts.get(id) ?? 0, changed(join(config, "projects", project, name))));
    }
  }
  const alive = (pid) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch (e) {
      return e.code === "EPERM";
    }
  };
  const live = new Set(configDirs.flatMap((config) => names(join(config, "sessions")).filter((name) => name.endsWith(".json")).map((name) => {
    let text;
    try {
      text = readFileSync(join(config, "sessions", name), "utf8");
    } catch (e) {
      if (e.code === "ENOENT") return "";
      throw e;
    }
    const record = JSON.parse(text);
    return Number.isInteger(record.pid) && record.pid > 0 && typeof record.sessionId === "string" && alive(record.pid) ? record.sessionId : "";
  })));
  for (const project of readdirSync(top, { withFileTypes: true }).filter((d) => d.isDirectory())) {
    for (const session of names(join(top, project.name)).filter((name) => ID.test(name))) {
      const path = join(top, project.name, session);
      try {
        if (!lstatSync(path).isDirectory() || live.has(session) || held.some((p) => inside(p, path))) continue;
        const transcript = transcripts.get(session);
        if (transcript !== void 0 && now - transcript < 3 * DAY) continue;
        const { newest, bytes } = walk(path);
        if (now - newest < (transcript === void 0 ? 30 : 3) * DAY) continue;
        rmSync(path, { recursive: true });
        removed.push({ path, bytes });
      } catch (e) {
        failed.push({ path, why: reason(e) });
      }
    }
  }
  return { removed, failed };
}
const unlistedKept = (daysKept) => Math.max(daysKept * DAY, HOUR);
function unlisted(root, listed) {
  let entries;
  try {
    entries = readdirSync(root, { withFileTypes: true });
  } catch (e) {
    if (e.code === "ENOENT") return [];
    throw e;
  }
  return entries.filter((entry) => entry.isDirectory() && ID.test(entry.name) && !listed.has(entry.name)).map((entry) => {
    const dir = join(root, entry.name);
    return { job: entry.name, dir, changed: () => Math.max(lstatSync(dir).mtimeMs, ...readdirSync(dir).map((name) => lstatSync(join(dir, name)).mtimeMs)) };
  });
}
function cleanUnlisted(root, listed, now, daysKept, remove) {
  const removed = [], kept = [];
  for (const { job, changed } of unlisted(root, listed)) {
    try {
      if (now - changed() < unlistedKept(daysKept)) continue;
      const out = remove(job);
      if (out.removed) removed.push(job);
      else kept.push({ job, why: out.reason ?? "refused" });
    } catch (e) {
      kept.push({ job, why: String(e.stderr || e.message).trim().split("\n")[0] ?? "" });
    }
  }
  return { removed, kept };
}
function jobsAt(roots) {
  const real = (path) => {
    try {
      return realpathSync(path);
    } catch {
      return resolve(path);
    }
  };
  const held = [], unread = [];
  for (const root of roots) {
    let ids;
    try {
      ids = readdirSync(root).filter((name) => ID.test(name));
    } catch (e) {
      if (e.code === "ENOENT") continue;
      throw e;
    }
    for (const id of ids) {
      try {
        const { worktree } = JSON.parse(readFileSync(join(root, id, "job.json"), "utf8"));
        if (typeof worktree === "string" && isAbsolute(worktree)) for (const path of /* @__PURE__ */ new Set([resolve(worktree), real(worktree)])) held.push({ worktree: path, root, id });
      } catch {
        unread.push(join(root, id));
      }
    }
  }
  return {
    jobsOf: (folder) => {
      const paths = [resolve(folder), real(folder)];
      const found = held.filter((h) => paths.some((path) => path === h.worktree || path.startsWith(h.worktree + sep)));
      return found.filter((h, i) => found.findIndex((o) => o.root === h.root && o.id === h.id) === i);
    },
    unread
  };
}
function staleContainers(found, now, plain, jobs, runs) {
  const real = (path) => {
    try {
      return realpathSync(path);
    } catch {
      return resolve(path);
    }
  };
  const slots = [.../* @__PURE__ */ new Set([resolve(plain, "slots"), join(real(plain), "slots")])];
  const unread = jobs.unread.filter((dir) => real(join(dir, "..")) === real(plain));
  const why = (c) => {
    const held = jobs.jobsOf(c.folder);
    const other = held.find((job) => real(job.root) !== real(plain));
    if (other) return `its job ${other.id} holds its folder`;
    for (const job of held) {
      try {
        if (runs(job.id)) return `its job ${job.id} runs`;
      } catch (e) {
        return `its job ${job.id} not read: ${reason(e)}`;
      }
    }
    if (held.length) return "";
    if ([resolve(c.folder), real(c.folder)].some((path) => slots.some((root) => path.startsWith(root + sep)))) {
      return unread.length ? `its slot's job is unknown: ${unread.join(", ")} not read` : "";
    }
    if (c.running) return "runs";
    if (existsSync(c.folder)) return `its folder ${c.folder} still exists`;
    if (Number.isNaN(c.ended)) return "stopped at an unknown time";
    return now - c.ended > DAY ? "" : "stopped less than a day ago";
  };
  const judged = found.containers.map((c) => ({ c, why: why(c) }));
  return { containers: judged.filter((j) => !j.why).map((j) => j.c), kept: [...found.kept, ...judged.filter((j) => j.why).map((j) => `${j.c.name} ${j.why}, kept`)] };
}
function nextCleanup(last, time) {
  const [hours = 0, minutes = 0] = time.split(":").map(Number);
  const next = new Date(last);
  next.setHours(hours, minutes, 0, 0);
  if (next.getTime() <= last) next.setDate(next.getDate() + 1);
  return next.getTime();
}
function retain(dir, state, cutoff) {
  const done = [];
  const parts = dropParts(dir, cutoff);
  if (parts.length) done.push(`${parts.length} log parts`);
  const old = (at) => typeof at === "string" && Date.parse(at) < Date.parse(cutoff);
  const rewrite = (file, lines2) => {
    writeFileSync(`${file}.tmp`, lines2.map((l) => `${JSON.stringify(l)}
`).join(""), { mode: 384 });
    renameSync(`${file}.tmp`, file);
  };
  const tasks = join(dir, "tasks.jsonl");
  const events = read(tasks);
  const stale = new Set(grouped(events.toSorted((a, b) => Date.parse(a.at) - Date.parse(b.at))).filter((es) => old(es.at(-1)?.at)).flat());
  if (stale.size) {
    rewrite(tasks, events.filter((e) => !stale.has(e)));
    done.push(`${stale.size} task events`);
  }
  const sessions = join(state, "sessions.jsonl");
  const lines = rows(sessions);
  const kept = lines.filter((l) => !old(l.at));
  if (kept.length < lines.length) {
    rewrite(sessions, kept);
    done.push(`${lines.length - kept.length} session lines`);
  }
  const recorded = join(dir, "actions.jsonl");
  const acted = rows(recorded);
  const fresh = acted.filter((l) => !old(l.at));
  if (fresh.length < acted.length) {
    rewrite(recorded, fresh);
    done.push(`${acted.length - fresh.length} recorded actions`);
  }
  const actions = names(dir).filter((name) => (/^actions-(\d{4}-\d{2}-\d{2})\.jsonl$/.exec(name)?.[1] ?? "\uFFFF") < cutoff.slice(0, 10));
  for (const name of actions) rmSync(join(dir, name), { force: true });
  if (actions.length) done.push(`${actions.length} action logs`);
  const salvaged = join(state, "salvage");
  const gone = names(salvaged).filter((name) => lstatSync(join(salvaged, name)).mtimeMs < Date.parse(cutoff));
  for (const name of gone) rmSync(join(salvaged, name), { recursive: true, force: true });
  if (gone.length) done.push(`${gone.length} salvaged jobs`);
  return done;
}
function expiredRuns(jobs, now, keptMs) {
  const listed = new Set(jobs.flatMap((j) => [j.job, claimRun(j.job)]));
  const { runs, unreadable } = listRuns();
  return {
    runs: runs.filter((r) => {
      const since = r.status === "ended" ? r.endedAt : r.claim.active || listed.has(r.runId) || isFlowRun(r.runId) ? null : r.runId.endsWith(".take") ? r.claim.releasedAt : r.startedAt;
      return since !== null && now - Date.parse(since) >= keptMs;
    }).map((r) => r.runId),
    unreadable
  };
}
function sweepRuns(runs) {
  const removed = [], kept = [];
  for (const run of runs) {
    try {
      foldRunToIndexes(run);
      rmSync(runDir(run), { recursive: true, force: true });
      removed.push(run);
    } catch (e) {
      kept.push({ run, why: e.message });
    }
  }
  return { removed, kept };
}
export {
  cleanAgentWorktrees,
  cleanBranches,
  cleanUnlisted,
  expiredRuns,
  finished,
  heldPaths,
  jobsAt,
  nextCleanup,
  pruneDependencies,
  retain,
  retire,
  salvageDue,
  staleContainers,
  sweepRuns,
  sweepSessions,
  unlisted,
  unlistedKept,
  walk
};
