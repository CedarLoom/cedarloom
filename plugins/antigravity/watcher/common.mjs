import {} from "../core/journal.mjs";
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { startTime } from "../core/lock.mjs";
import {} from "../providers/accounts/contract.mjs";
import {} from "../providers/agent/contract.mjs";
import {} from "../providers/tracker/contract.mjs";
import { hookFreeGit } from "../core/git.mjs";
import {} from "../core/flow.mjs";
import { hosted, REPO_NAME } from "../core/registry.mjs";
import { withLock } from "../core/lock.mjs";
import { stateFolder } from "../core/state.mjs";
import {} from "./capacity.mjs";
import { checkKey, ownChecks, superseded } from "../core/merge.mjs";
import { BRANCH, escaped, keep, watcherEnv } from "../core/policy.mjs";
import { logger, parsed as parsedLine } from "../shared/log.mjs";
import { agentPost } from "../core/thread.mjs";
import { levelFor } from "../core/config.mjs";
import {} from "./events.mjs";
import {} from "./machine.mjs";
import { enabledOf } from "../shared/order.mjs";
import {} from "./caps.mjs";
import {} from "./model-servers.mjs";
import {} from "../shared/model-pick.mjs";
import {} from "../shared/metrics.mjs";
import {} from "./tasks.mjs";
import { headState, isRed, RELEASE_PROVIDERS, RESTART_SLACK, watchable } from "./watch.mjs";
import { processCwds } from "./resources.mjs";
import { writeFileAtomic } from "../shared/atomic-write.mjs";
import { sameRepo } from "../shared/repository.mjs";
const isPaused = (cfg, repo) => cfg.watch.paused.some((r) => sameRepo(r, repo));
const HOUR = 60 * 6e4;
const WORKER = fileURLToPath(new URL("../instructions/worker.md", import.meta.url));
const LOADER = fileURLToPath(new URL("../core/config.mjs", import.meta.url));
const MISHAP = fileURLToPath(new URL("../monitor/mishap.mjs", import.meta.url));
const KAIZEN = fileURLToPath(new URL("../monitor/kaizen.mjs", import.meta.url));
const HEALTH = fileURLToPath(new URL("../monitor/health.mjs", import.meta.url));
const COMMIT = /^[0-9a-f]{40}$/;
const DIR = join(stateFolder(), "watcher");
const QUEUE = join(DIR, "queue.json");
const ORDER = join(DIR, "order.json");
const READY = join(DIR, "ready.json");
const READY_COMMENTS = join(DIR, "ready-comments.json");
const LIMITS = join(DIR, "limits.json");
const LEFTOVER = join(DIR, "leftover.json"), LEFTOVER_LOG = join(DIR, "leftover.log"), LEFTOVER_SUITE = join(DIR, "leftover-suite.json");
const CAPS = join(DIR, "caps.json");
const NOTES = join(DIR, "notes.json"), HEARTBEAT = join(DIR, "heartbeat.json"), RESOURCES = join(DIR, "resources.jsonl");
const OWNED = join(DIR, "owner.json"), NOTICES = join(DIR, "notices.json");
const RESTARTS = join(DIR, "restarts.json");
const UNSETTLED = join(DIR, "unsettled.json");
const NO_TRIES = join(DIR, "no-tries.json");
const PULLS = join(DIR, "pulls.json");
const RUN_HEADS = join(DIR, "run-heads.json");
const SALVAGE = join(DIR, "..", "salvage"), CLEAN_NOW = join(DIR, "clean-now");
const UNSANDBOXED = join(DIR, "unsandboxed.json");
const ATTENTION = join(DIR, "attention.json");
const outsideSandbox = (job) => !job.regenerate && (job.sandbox ?? "none") === "none";
const JOBS = join(DIR, "jobs.json"), WATCHER = join(DIR, "watcher.json"), STOP_REASON = join(DIR, "stop-reason.json"), ALERTS = join(DIR, "alerts.json"), SCHEDULES = join(DIR, "schedules.json"), TASKS = join(DIR, "tasks.jsonl"), POLL_STATE = join(DIR, "poll.json"), CHOICES = join(DIR, "choices.jsonl"), ACTIONS = join(DIR, "actions.jsonl");
const DATA = process.env["XDG_DATA_HOME"];
const CLONES = join(DATA && isAbsolute(DATA) ? DATA : join(homedir(), ".local", "share"), "cedarloom", "clones");
let logLine = logger("info", (line) => console.log(line));
const logAt = (level) => {
  logLine = logger(level, (line) => console.log(line));
};
const notes = /* @__PURE__ */ new Map();
const log = (line, level = "info", hold = null) => {
  const out = logLine(level, escaped(line));
  const p = parsedLine(out);
  if (p?.key) notes.set(p.key.toLowerCase(), { at: p.at, key: p.key, text: p.said, hold });
  return out;
};
const message = (e) => escaped(String(e.stderr || e.message).trim().split("\n")[0] ?? "");
const missingJob = (e) => /\bENOENT\b.*job\.json/.test(message(e));
const exec = (file, args, input) => execFileSync(file, args, { input, encoding: "utf8", env: watcherEnv(), stdio: [input === void 0 ? "ignore" : "pipe", "pipe", "pipe"], maxBuffer: 64 << 20, timeout: 12e4, killSignal: "SIGKILL", windowsHide: true });
const providerNames = /* @__PURE__ */ new Map();
let user;
const setUserConfig = (cfg) => {
  user = { providers: cfg.providers, issueMap: cfg.issueMap };
};
const userConfig = () => user ??= loader([]);
const userNames = () => userConfig().providers;
function mappedOf(name) {
  const map = userConfig().issueMap;
  const key2 = Object.keys(map).find((k) => k.toLowerCase() === name.toLowerCase());
  return key2 === void 0 ? void 0 : map[key2];
}
const trackersOf = (repo) => Object.entries(userConfig().issueMap).filter(([, t]) => t.repo.toLowerCase() === repo.toLowerCase());
const labelNames = /* @__PURE__ */ new Map();
const remember = (repo, cfg) => {
  providerNames.set(repo.toLowerCase(), cfg.providers);
  labelNames.set(repo.toLowerCase(), cfg.labels);
};
function namesOf(repo) {
  const known = providerNames.get(repo.toLowerCase());
  if (known) return known;
  const mapped = mappedOf(repo);
  if (mapped) return { ...namesOf(mapped.repo), issues: mapped.issues };
  const cfg = loader(["--repo", repo]);
  remember(repo, cfg);
  return cfg.providers;
}
const homeOf = (job) => job.tracker ?? job.repo;
function rememberAll(repos) {
  const unread = repos.filter((repo) => !providerNames.has(repo.toLowerCase()));
  if (!unread.length) return;
  const read = JSON.parse(exec(process.execPath, [LOADER, "--repos"], JSON.stringify(Object.fromEntries(unread.map((repo) => [repo, null])))));
  for (const [repo, cfg] of Object.entries(read)) if (!("error" in cfg)) remember(repo, cfg);
}
const sameLabel = (name, label2) => name.toLowerCase() === label2.toLowerCase();
function labelsOf(repo) {
  const known = labelNames.get(repo.toLowerCase());
  if (known) return known;
  const mapped = mappedOf(repo);
  if (mapped) return labelsOf(mapped.repo);
  const cfg = loader(["--repo", repo]);
  remember(repo, cfg);
  return cfg.labels;
}
const repositoryOf = (repo) => hosted(namesOf(repo)).repository;
const trackerOf = (repo) => hosted(namesOf(repo)).issues;
const ownRepository = () => hosted(userNames()).repository;
const dates = /* @__PURE__ */ new Map();
const commitDate = (repo, sha) => dates.get(`${repo.toLowerCase()} ${sha}`) ?? keep(dates, `${repo.toLowerCase()} ${sha}`, repositoryOf(repo).commitDate(repo, sha));
const edited = (file, fn) => withLock(`${file}.lock`, fn, 1e4);
const writeJson = (file, value) => writeFileAtomic(file, `${JSON.stringify(value, null, 2)}
`);
const readJson = (file, empty) => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    if (e.code === "ENOENT") return empty;
    throw e;
  }
};
const readJobs = () => {
  const all = readJson(JOBS, []);
  return { all, jobs: all.filter((j) => typeof j.sessionProvider === "string") };
};
function applyCancellation(job, c) {
  job.stopped = true;
  job.cancelled = true;
  if (c.outcome) job.outcome = true;
  if (c.waited) job.waited = c.waited;
  if (c.released !== void 0) job.released = c.released;
  delete job.limited;
  delete job.waitedOut;
  delete job.paused;
  delete job.stage;
}
function syncCancelled(job) {
  if (job.cancelled && job.stopped) return true;
  return edited(JOBS, () => {
    const disk = readJson(JOBS, []);
    const c = disk.find((j) => j.job === job.job && j.cancelled && j.stopped);
    if (!c) return false;
    applyCancellation(job, c);
    return true;
  });
}
function replaceJobIfNotCancelled(jobs, oldJob, nextJob) {
  return edited(JOBS, () => {
    const disk = readJson(JOBS, []);
    const cancelled = new Map(disk.filter((j) => j.cancelled && j.stopped).map((j) => [j.job, j]));
    const c = cancelled.get(oldJob.job) ?? (oldJob.first === void 0 ? void 0 : cancelled.get(oldJob.first));
    for (const job of jobs) {
      const m = cancelled.get(job.job) ?? (job.first === void 0 ? void 0 : cancelled.get(job.first));
      if (!m || job.cancelled) continue;
      applyCancellation(job, m);
    }
    if (c) return false;
    const idx = jobs.indexOf(oldJob);
    if (idx !== -1) jobs[idx] = nextJob;
    writeJson(JOBS, jobs);
    return true;
  });
}
function commitWaitedOutContinuation(jobs, waitedOutJob, nextJob, onCommit) {
  return edited(JOBS, () => {
    const disk = readJson(JOBS, []);
    const cancelled = new Map(disk.filter((j) => j.cancelled && j.stopped).map((j) => [j.job, j]));
    const c = cancelled.get(waitedOutJob.job) ?? (waitedOutJob.first === void 0 ? void 0 : cancelled.get(waitedOutJob.first));
    for (const job of jobs) {
      const m = cancelled.get(job.job) ?? (job.first === void 0 ? void 0 : cancelled.get(job.first));
      if (!m || job.cancelled) continue;
      applyCancellation(job, m);
    }
    if (c) return false;
    onCommit();
    jobs.push(nextJob);
    writeJson(JOBS, jobs);
    return true;
  });
}
function writeJobs(jobs) {
  edited(JOBS, () => {
    const disk = readJson(JOBS, []);
    const kept = new Set(jobs.map((j) => j.job));
    const left = disk.findLast((j) => outsideSandbox(j) && !kept.has(j.job));
    if (left) writeJson(UNSANDBOXED, { job: left.job, until: (/* @__PURE__ */ new Date()).toISOString() });
    const cancelled = new Map(disk.filter((j) => j.cancelled && j.stopped).map((j) => [j.job, j]));
    if (cancelled.size) {
      for (const job of jobs) {
        const c = cancelled.get(job.job) ?? (job.first === void 0 ? void 0 : cancelled.get(job.first));
        if (!c || job.cancelled) continue;
        applyCancellation(job, c);
      }
    }
    writeJson(JOBS, jobs);
  });
}
const append = (file, row) => appendFileSync(file, `
${JSON.stringify(row)}`);
const task = (event) => append(TASKS, event);
function record(event, at) {
  try {
    task(event);
  } catch (e) {
    log(`${at}: task event ${event.event} not written: ${message(e)}`, "error");
  }
}
const SCAN = fileURLToPath(new URL("../monitor/scan.mjs", import.meta.url));
const configFileOf = (error) => /^(\/[^:\n]+\.json): /.exec(error)?.[1] ?? null;
const loader = (args, input) => JSON.parse(exec(process.execPath, [LOADER, ...args, "--json"], input));
const comment = (repo, n, body) => repositoryOf(repo).commentPullRequest(repo, n, agentPost(body));
const labels = (repo, on) => on === "issue" ? { add: (n, name) => trackerOf(repo).addLabel(repo, n, name), remove: (n, name) => trackerOf(repo).removeLabel(repo, n, name) } : { add: (n, name) => repositoryOf(repo).addPullRequestLabel(repo, n, name), remove: (n, name) => repositoryOf(repo).removePullRequestLabel(repo, n, name) };
const pending = [];
function ownerStep(step, repo, n, on) {
  const id = `${step} ${key(repo, n)}`;
  let all;
  try {
    all = readJson(NOTICES, {});
  } catch (e) {
    log(`notices.json not read, ${id} not noticed: ${message(e)}`, "error");
    return;
  }
  if (all[id] !== void 0) return;
  const since = new Date(Date.now() - 90 * 24 * HOUR).toISOString();
  all = Object.fromEntries(Object.entries(all).filter(([, at]) => at >= since));
  all[id] = (/* @__PURE__ */ new Date()).toISOString();
  try {
    writeJson(NOTICES, all);
  } catch (e) {
    log(`notices.json not written, ${id} not noticed: ${message(e)}`, "error");
    return;
  }
  pending.push(`CedarLoom owner step, ${step}: ${repo}#${n}${mappedOf(repo) ? "" : ` ${repositoryOf(repo).webUrl(repo, { kind: on === "issue" ? "issue" : "pullRequest", number: n })}`}`);
}
const label = (repo, n, on, step = "needs-human") => {
  labels(repo, on).add(n, labelsOf(repo).needsHuman);
  ownerStep(step, repo, n, on);
};
const owned = (change) => {
  let all;
  try {
    all = readJson(OWNED, {});
  } catch (e) {
    log(`owner.json not read, not changed: ${message(e)}`, "error");
    return;
  }
  change(all);
  try {
    writeJson(OWNED, all);
  } catch (e) {
    log(`owner.json not written: ${message(e)}`, "error");
  }
};
const ownerLabel = (repo, n, on, reason, cap = null, step = "needs-human") => {
  label(repo, n, on, step);
  owned((all) => {
    all[key(repo, n)] = { reason, cap };
  });
};
const unlabel = (repo, n, on) => labels(repo, on).remove(n, labelsOf(repo).needsHuman);
const ownerLift = (repo, n, on) => {
  unlabel(repo, n, on);
  owned((all) => {
    delete all[key(repo, n)];
  });
};
const addLabel = (repo, n, on, name) => labels(repo, on).add(n, name);
function dropLabel(repo, n, on, name) {
  try {
    labels(repo, on).remove(n, name);
  } catch (e) {
    if (!/HTTP 404|HTTP 410/.test(String(e.stderr ?? ""))) throw e;
  }
}
const RUN_HEADS_KEPT = 30 * 24 * HOUR;
const runHeads = /* @__PURE__ */ new Map();
function readRunHeads() {
  let doc = {};
  try {
    doc = JSON.parse(readFileSync(RUN_HEADS, "utf8"));
  } catch {
  }
  const since = Date.now() - RUN_HEADS_KEPT;
  const entries = doc && typeof doc === "object" && !Array.isArray(doc) ? Object.entries(doc) : [];
  return new Map(entries.flatMap(([id, e]) => {
    if (!(Number(id) > 0) || !e || typeof e !== "object" || Array.isArray(e)) return [];
    const { repo, at } = e;
    return typeof repo === "string" && (repo === "" || REPO_NAME.test(repo)) && typeof at === "string" && Date.parse(at) > since ? [[Number(id), { repo, at }]] : [];
  }));
}
const own = (repo, checks) => ownChecks(checks, repo, (id) => runHead(repo, id));
function headChecks(repo, head, checks) {
  const mine = own(repo, checks);
  const notPassed = (c) => c.runId !== null && c.state === "completed" && !["SUCCESS", "SKIPPED", "NEUTRAL"].includes(c.conclusion ?? "");
  return mine.some(notPassed) ? superseded(mine, repositoryOf(repo).headRuns(repo, head), repo) : mine;
}
function runHead(repo, id) {
  const known = runHeads.get(id);
  if (known !== void 0) return known;
  const stored = readRunHeads();
  const kept = stored.get(id)?.repo;
  if (kept !== void 0) {
    runHeads.set(id, kept);
    return kept;
  }
  try {
    const head = repositoryOf(repo).runHeadRepository(repo, id);
    runHeads.set(id, head);
    stored.set(id, { repo: head, at: (/* @__PURE__ */ new Date()).toISOString() });
    try {
      writeJson(RUN_HEADS, Object.fromEntries(stored));
    } catch (e) {
      log(`run-heads.json not written: ${message(e)}`, "warn");
    }
    return head;
  } catch {
    return null;
  }
}
const prCheckKeys = /* @__PURE__ */ new Map();
function prChecks(repo) {
  try {
    const keys = new Set(repositoryOf(repo).recentPullRequestChecks(repo).filter((c) => c.conclusion !== "SKIPPED").map(checkKey));
    prCheckKeys.set(repo.toLowerCase(), keys);
    return keys;
  } catch (e) {
    const known = prCheckKeys.get(repo.toLowerCase());
    if (known) return known;
    throw e;
  }
}
function ownState(repo, oid, state) {
  if (!isRed({ oid, state })) return { state, pushOnly: [], failed: [] };
  try {
    const unread = () => {
      throw new Error("a run not read");
    };
    const checks = ownChecks(repositoryOf(repo).commitChecks(repo, oid), repo, (id) => runHead(repo, id) ?? unread());
    return headState(checks, prChecks(repo), repo, repositoryOf(repo));
  } catch {
    return { state, pushOnly: null, failed: null };
  }
}
const CODEOWNERS_BY_PROVIDER = {
  gitlab: ["CODEOWNERS", "docs/CODEOWNERS", ".gitlab/CODEOWNERS"],
  gitea: ["CODEOWNERS", "docs/CODEOWNERS", ".gitea/CODEOWNERS"],
  forgejo: ["CODEOWNERS", "docs/CODEOWNERS", ".forgejo/CODEOWNERS", ".gitea/CODEOWNERS"]
};
const CODEOWNERS = [".github/CODEOWNERS", "CODEOWNERS", "docs/CODEOWNERS"];
const note = (poll, at, line, level = "info", hold = null) => {
  if (poll.seen.get(at) !== line) log(`${at}: ${line}`, level, hold);
  poll.seen.set(at, line);
};
const noteHeld = (poll, at, line, hold = "start", level = "info") => note(poll, at, line, level, hold);
const key = (repo, n) => `${repo.toLowerCase()}#${n}`;
function restartsOf(repo, n) {
  try {
    return readJson(RESTARTS, {})[key(repo, n)] ?? [];
  } catch (e) {
    log(`restarts.json not read: ${message(e)}`, "warn");
    return null;
  }
}
function restarted(repo, n, named) {
  const k = key(repo, n);
  const since = new Date(Date.now() - 90 * 24 * HOUR).toISOString();
  const record2 = { ...named, at: new Date(Date.now() - RESTART_SLACK).toISOString() };
  try {
    edited(RESTARTS, () => {
      const all = readJson(RESTARTS, {});
      all[k] = [...all[k] ?? [], record2];
      const kept = Object.fromEntries(Object.entries(all).map(([id, list]) => [id, list.filter((r) => r.at >= since)]).filter(([, list]) => list.length));
      writeJson(RESTARTS, kept);
    });
  } catch (e) {
    log(`restarts.json not written, ${k} lost a restart record: ${message(e)}`, "error");
  }
}
function noTriesOf(repo, n) {
  try {
    return (readJson(NO_TRIES, {})[key(repo, n)] ?? []).map((r) => r.count);
  } catch (e) {
    log(`no-tries.json not read: ${message(e)}`, "warn");
    return null;
  }
}
function noTried(repo, n, job, count) {
  const k = key(repo, n);
  const since = new Date(Date.now() - 90 * 24 * HOUR).toISOString();
  edited(NO_TRIES, () => {
    const all = readJson(NO_TRIES, {});
    if ((all[k] ?? []).some((r) => r.job === job)) return;
    all[k] = [...all[k] ?? [], { job, count, at: (/* @__PURE__ */ new Date()).toISOString() }];
    writeJson(NO_TRIES, Object.fromEntries(Object.entries(all).filter(([, list]) => list.some((r) => r.at >= since))));
  });
}
const branchKey = (repo, branch) => `${repo.toLowerCase()}@${branch}`;
const live = (job) => job.pr === void 0 ? branchKey(job.repo, job.branch) : key(job.repo, job.pr);
function defaultBranch(ref) {
  if (!ref) return null;
  if (!BRANCH.test(ref.name)) throw new Error("the default branch has no plain name");
  return ref.name;
}
const ignoredLogged = /* @__PURE__ */ new Set();
const VERSION = JSON.parse(readFileSync(fileURLToPath(new URL("../core/release.json", import.meta.url)), "utf8")).version;
function askOf(repo, action) {
  try {
    const cfg = repoConfig(repo)?.cfg;
    return cfg ? levelFor(cfg.answers, action) : "always";
  } catch (e) {
    log(`${repo}: needsHuman not read, always: ${message(e)}`, "warn");
    return "always";
  }
}
function repoConfig(repo) {
  const codeownersPaths = CODEOWNERS_BY_PROVIDER[namesOf(repo).repository] ?? CODEOWNERS;
  const files = ["cedarloom.json", ...codeownersPaths, ...RELEASE_PROVIDERS.flatMap((p) => p.config)];
  const found = repositoryOf(repo).defaultBranch(repo, files);
  const base = defaultBranch(found);
  if (found === null || base === null) return null;
  const target = found.head;
  const head = target === null ? null : { oid: target.oid, ...ownState(repo, target.oid, target.state) };
  const defaultHead = head && { oid: head.oid, state: head.state, failed: head.failed };
  if (defaultHead && !COMMIT.test(defaultHead.oid)) throw new Error(`the head of ${base} has no commit id`);
  const text = (i) => {
    const file = found.files[i];
    if (file === null || file === void 0) return void 0;
    if (file === false) throw new Error(`${files[i]} on ${base} cannot be read as text`);
    return file;
  };
  const committed = text(0);
  let codeowners;
  for (const [i, file] of codeownersPaths.entries()) {
    const found2 = text(i + 1);
    if (found2 !== void 0) {
      codeowners = { file, text: found2 };
      break;
    }
  }
  const providers = RELEASE_PROVIDERS.filter((p) => p.config.some((file) => (found.files[files.indexOf(file)] ?? null) !== null));
  const cfg = loader(committed === void 0 ? ["--repo", repo] : ["--repository", "-", "--repo", repo], committed);
  remember(repo, cfg);
  const keys = cfg.ignored.join(", ");
  const line = `${repo}: cedarloom.json on ${base} has keys plugin ${VERSION} does not know, ignored: ${keys.length > 300 ? `${keys.slice(0, 300)}...` : keys}; a newer version's setting needs a plugin update, a stale key its removal`;
  if (cfg.ignored.length && !ignoredLogged.has(line)) {
    log(line, "warn");
    ignoredLogged.add(line);
  }
  for (const error of cfg.errors) {
    const said = `${repo}: ${error}`;
    if (!ignoredLogged.has(said)) {
      log(said, "warn");
      ignoredLogged.add(said);
    }
  }
  return { base, defaultHead, pushOnly: head ? head.pushOnly : [], codeowners, providers, cfg };
}
function committedConfig(poll, repo) {
  const kept = poll.configs.get(repo.toLowerCase());
  if (kept) return kept;
  const read = repoConfig(repo);
  if (!read) throw new Error(`${repo} has no commits to read its config from`);
  poll.configs.set(repo.toLowerCase(), read.cfg);
  return read.cfg;
}
const cloneDir = (repo, path) => path ?? join(CLONES, ...repo.toLowerCase().split("/"));
function cloneOf(repo, path, make = true) {
  const dir = cloneDir(repo, path);
  const git = () => hookFreeGit(dir);
  if (path === void 0 && make) {
    try {
      const fresh = !existsSync(join(dir, ".git"));
      if (fresh) mkdirSync(dir, { recursive: true, mode: 448 });
      git()("init", "--quiet");
      if (fresh) log(`${repo}: clone made at ${dir}`);
      if (!git()("remote").split("\n").includes("origin")) git()("remote", "add", "origin", repositoryOf(repo).cloneUrl(repo));
    } catch (e) {
      throw new Error(`no clone made at ${dir}, tried again next poll: ${message(e)}`);
    }
  } else if (path === void 0 && !existsSync(join(dir, ".git"))) return void 0;
  const origin = repositoryOf(repo).parseRepository(git()("remote", "get-url", "origin").trim());
  if (origin === void 0) throw new Error(`the clone's origin names no repository on the host gh asks: set GH_HOST for an origin on another host`);
  if (!sameRepo(origin, repo)) throw new Error(`the clone's origin is ${origin}, not ${repo}`);
  return dir;
}
function isClone(repo, path) {
  const clone = cloneDir(repo, path);
  try {
    return cloneOf(repo, path, false) !== void 0 && realpathSync.native(hookFreeGit(clone)("rev-parse", "--show-toplevel").trim()) === realpathSync.native(clone);
  } catch {
    return false;
  }
}
function watchedClones() {
  const { watch } = loader([]);
  const entries = watchEntries(watch);
  const polled = readJson(PULLS, null)?.repos;
  const owners = new Set(Object.keys(watch.owners).filter((owner) => watch.owners[owner]?.enabled !== false).map((owner) => owner.toLowerCase()));
  const all = new Map(Object.keys(polled !== null && typeof polled === "object" ? polled : {}).filter((repo) => REPO_NAME.test(repo) && owners.has((repo.split("/")[0] ?? "").toLowerCase())).map((repo) => [repo.toLowerCase(), repo]));
  for (const [lower, [repo]] of entries) all.set(lower, repo);
  const repos = [...all.values()].filter((repo) => enabledOf(watch, repo)).sort();
  rememberAll(repos);
  return repos.flatMap((repo) => {
    const path = entries.get(repo.toLowerCase())?.[1];
    return isClone(repo, path) ? [{ repo, clone: cloneDir(repo, path) }] : [];
  });
}
const isUp = (p) => p?.pid !== void 0 && startTime(p.pid) === p.started;
const lead = (w) => isUp(w?.supervisor) ? w.supervisor : isUp(w) ? w : null;
const DISCOVERY = 60 * 6e4;
const MANY = 50;
const watchEntries = (watch) => new Map([...Object.values(watch.owners).flatMap((o) => Object.entries(o.repos ?? {})), ...Object.entries(watch.repos)].map(([repo, entry]) => [repo.toLowerCase(), [repo, entry.path]]));
function watched(cfg, memory) {
  let listed = false;
  const owners = Object.keys(cfg.watch.owners).filter((o) => cfg.watch.owners[o]?.enabled !== false);
  for (const owner of owners) {
    const known = memory.discovered.get(owner.toLowerCase());
    if (known && Date.now() - known.at < DISCOVERY) continue;
    try {
      memory.discovered.set(owner.toLowerCase(), { at: Date.now(), listed: ownRepository().ownerRepositories(owner) });
      memory.seen.delete(`${owner} listing`);
      listed = true;
    } catch (e) {
      note(memory, `${owner} listing`, `repositories not listed, tried again each poll: ${message(e)}`, "warn");
    }
  }
  const all = /* @__PURE__ */ new Map();
  for (const owner of owners) for (const repo of watchable(owner, memory.discovered.get(owner.toLowerCase())?.listed ?? [])) if (enabledOf(cfg.watch, repo)) all.set(repo.toLowerCase(), [repo, void 0]);
  if (listed) log(`watching ${all.size} repositories of ${owners.join(", ")}${all.size > MANY ? `: more than ${MANY}, each costs GitHub API calls every poll (docs/watcher/config.md#limits)` : ""}`);
  for (const [lower, [repo, path]] of watchEntries(cfg.watch)) if (enabledOf(cfg.watch, repo)) all.set(lower, [repo, path]);
  return [...all.values()];
}
const removals = (c) => [
  ...c.stopped?.length ? [`${c.stopped.length} running containers stopped: ${c.stopped.join(", ")}`] : [],
  ...c.removed.length ? [`${c.removed.length} containers removed: ${c.removed.join(", ")}`] : [],
  ...c.images?.length ? [`${c.images.length} images removed: ${c.images.join(", ")}`] : [],
  ...c.volumes?.length ? [`${c.volumes.length} volumes removed: ${c.volumes.join(", ")}`] : [],
  ...c.kept
];
const cleaned = (out) => out.removed ? [...out.salvaged ? [`its work saved in ${out.salvaged}`] : [], "removed", ...out.containers ? removals(out.containers) : []].join("; ") : `kept: ${out.reason}`;
const cwds = () => [...processCwds().values()];
export {
  ACTIONS,
  ALERTS,
  ATTENTION,
  CAPS,
  CHOICES,
  CLEAN_NOW,
  CLONES,
  COMMIT,
  DIR,
  HEALTH,
  HEARTBEAT,
  HOUR,
  JOBS,
  KAIZEN,
  LEFTOVER,
  LEFTOVER_LOG,
  LEFTOVER_SUITE,
  LIMITS,
  MISHAP,
  NOTES,
  ORDER,
  POLL_STATE,
  PULLS,
  QUEUE,
  READY,
  READY_COMMENTS,
  RESOURCES,
  SALVAGE,
  SCAN,
  SCHEDULES,
  STOP_REASON,
  TASKS,
  UNSANDBOXED,
  UNSETTLED,
  VERSION,
  WATCHER,
  WORKER,
  addLabel,
  append,
  askOf,
  branchKey,
  cleaned,
  cloneDir,
  cloneOf,
  comment,
  commitDate,
  commitWaitedOutContinuation,
  committedConfig,
  configFileOf,
  cwds,
  defaultBranch,
  dropLabel,
  edited,
  exec,
  headChecks,
  homeOf,
  isClone,
  isPaused,
  isUp,
  key,
  label,
  labelsOf,
  lead,
  live,
  loader,
  log,
  logAt,
  mappedOf,
  message,
  missingJob,
  namesOf,
  noTried,
  noTriesOf,
  note,
  noteHeld,
  notes,
  outsideSandbox,
  own,
  ownRepository,
  ownState,
  ownerLabel,
  ownerLift,
  ownerStep,
  pending,
  readJobs,
  readJson,
  record,
  remember,
  rememberAll,
  removals,
  replaceJobIfNotCancelled,
  repoConfig,
  repositoryOf,
  restarted,
  restartsOf,
  sameLabel,
  setUserConfig,
  syncCancelled,
  task,
  trackerOf,
  trackersOf,
  unlabel,
  watchEntries,
  watched,
  watchedClones,
  writeJobs,
  writeJson
};
