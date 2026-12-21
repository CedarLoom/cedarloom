import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, chmodSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { resolveConfig } from "../core/config.mjs";
import { gitProgram } from "../core/git.mjs";
import { help } from "../core/help.mjs";
import { hosted, REPO_NAME, runner } from "../core/registry.mjs";
import { childEnv, RATE_LIMIT } from "../core/policy.mjs";
import { checkProposal, ProposalBadInput, recordProposals } from "./proposals.mjs";
import { ownImages } from "../core/images.mjs";
const BASE = ".cedarloom/backlog";
const ID = /^[\w.-]+$/;
const KINDS = ["comment", "edit", "labels", "defer", "milestone", "close", "reopen", "blocked-by"];
const deferredOf = (repo) => resolveConfig({ project: null, repo }).labels.deferred;
const REF = /^((?!\.\.?\/)[A-Za-z0-9_][A-Za-z0-9._-]*\/(?!\.\.?#)[A-Za-z0-9._-]+)#([1-9]\d*)$/;
const REASONS = ["completed", "not planned", "duplicate"];
const STATE_REASON = { completed: "COMPLETED", "not planned": "NOT_PLANNED", duplicate: "DUPLICATE" };
const WRITERS = ["TRIAGE", "WRITE", "MAINTAIN", "ADMIN"];
const MAX_PROPOSALS = 10;
const APPLIES = "plan-and-apply";
const NO_FSMONITOR = ["-c", "core.fsmonitor=false"];
class Refused extends Error {
}
class BadInput extends Error {
}
class RateLimited extends Error {
}
const fail = (why) => {
  throw new Error(why);
};
const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const firstLine = (e) => {
  const x = e;
  return String(x.stderr || x.message || e).trim().split("\n")[0] ?? "";
};
const same = (x, y) => x.toLowerCase() === y.toLowerCase();
const trimmed = (s) => s.replace(/\r\n/g, "\n").trimEnd();
function call(gh, args, input) {
  try {
    return gh(args, input);
  } catch (e) {
    if (RATE_LIMIT.test(firstLine(e))) throw new RateLimited(`rate limit, stopped without a retry: ${firstLine(e)}`);
    throw e;
  }
}
const wrapGh = (gh) => Object.assign((args, input) => call(gh, args, input), gh.of ? { of: (tool) => wrapGh(gh.of(tool)) } : {});
const hostsOf = (repo, gh) => {
  const providers = resolveConfig({ project: null, repo }).providers;
  const wrapped = wrapGh(gh);
  return hosted(providers, { repository: wrapped, ...providers.issues === "github" ? { issues: wrapped } : {} });
};
function fetchIssues(repo, state, gh, now) {
  return { repo, state, fetchedAt: now().toISOString(), ...hostsOf(repo, gh).issues.inventory(repo, state) };
}
function trustedOnly(issues, writes) {
  const trusted = (node) => {
    const login = isObject(node) && isObject(node["author"]) ? node["author"]["login"] : null;
    return typeof login === "string" && writes(login);
  };
  return issues.map((issue) => {
    const comments = isObject(issue["comments"]) && Array.isArray(issue["comments"]["nodes"]) ? issue["comments"] : { nodes: [] };
    const nodes = trusted(issue) ? comments["nodes"].map((c) => trusted(c) ? c : { ...isObject(c) ? c : {}, body: null }) : [];
    return { ...issue, ...trusted(issue) ? {} : { title: null, body: null }, comments: { ...comments, nodes } };
  });
}
function blockerOf(repo, blocker) {
  if (Number.isSafeInteger(blocker)) return blocker >= 1 ? { repo, number: blocker } : null;
  const m = typeof blocker === "string" ? REF.exec(blocker) : null;
  return m && Number.isSafeInteger(Number(m[2])) ? { repo: m[1] ?? "", number: Number(m[2]) } : null;
}
const refOf = (plan, a) => {
  const b = blockerOf(plan.repo, a.blocker) ?? fail(`action ${a.id}: no blocker`);
  return `${b.repo}#${b.number}`;
};
const blockerId = (issues, plan, a) => {
  const b = blockerOf(plan.repo, a.blocker) ?? fail(`action ${a.id}: no blocker`);
  return issues.id(b.repo, b.number);
};
function parsePlan(value) {
  if (!isObject(value) || typeof value["id"] !== "string" || !ID.test(value["id"])) throw new BadInput("the plan needs an id of letters, digits, dot, dash or underscore");
  if (typeof value["repo"] !== "string" || !REPO_NAME.test(value["repo"])) throw new BadInput("the plan needs repo as owner/name");
  if (!Array.isArray(value["actions"])) throw new BadInput("the plan needs an actions list");
  const ids = /* @__PURE__ */ new Set();
  const actions = value["actions"].map((a) => {
    const where = isObject(a) && typeof a["id"] === "string" ? `action ${a["id"]}` : "an action";
    const bad = (why) => new BadInput(`${where}: ${why}`);
    if (!isObject(a) || typeof a["id"] !== "string" || !ID.test(a["id"])) throw bad("needs an id of letters, digits, dot, dash or underscore");
    if (ids.has(a["id"])) throw bad("the id is used twice");
    ids.add(a["id"]);
    const issue = a["issue"];
    if (!Number.isSafeInteger(issue) || issue < 1) throw bad("needs the issue number");
    if (!KINDS.includes(a["kind"])) throw bad(`kind must be one of ${KINDS.join(", ")}`);
    if (typeof a["updatedAt"] !== "string" || Number.isNaN(Date.parse(a["updatedAt"]))) throw bad("needs the updatedAt the issue had when planned");
    if (a["approved"] !== void 0 && typeof a["approved"] !== "boolean") throw bad("approved must be true or false");
    const text = (key) => a[key] === void 0 || typeof a[key] === "string" && a[key] !== "";
    const names = (key) => a[key] === void 0 || Array.isArray(a[key]) && a[key].every((n) => typeof n === "string" && n !== "" && !n.includes(","));
    if (!["body", "title", "note"].every(text) || !["add", "remove"].every(names)) throw bad("body, title and note must be text, add and remove lists of label names without commas");
    const kind = a["kind"];
    if (a["note"] !== void 0 && kind !== "close" && kind !== "reopen") throw bad("only a close or reopen carries a note");
    if (kind === "reopen" && a["note"] === void 0) throw bad("a reopen needs note, its justification");
    if (kind === "comment" && a["body"] === void 0) throw bad("a comment needs body");
    if (kind === "edit" && a["body"] === void 0 && a["title"] === void 0) throw bad("an edit needs title or body");
    if (kind === "labels" && !(a["add"]?.length || a["remove"]?.length)) throw bad("labels needs add or remove");
    if (kind === "milestone" && !(a["milestone"] === null || typeof a["milestone"] === "string" && a["milestone"] !== "")) throw bad("milestone needs a title or null");
    if (kind === "close" && !REASONS.includes(a["reason"])) throw bad(`a close needs reason ${REASONS.join(", ")}`);
    if (kind === "close" && a["reason"] === "duplicate" && (!Number.isSafeInteger(a["duplicateOf"]) || a["duplicateOf"] === issue || a["duplicateOf"] < 1)) throw bad("a duplicate close needs duplicateOf, another issue number");
    const blocker = kind === "blocked-by" ? blockerOf(value["repo"], a["blocker"]) : null;
    if (kind === "blocked-by" && (!blocker || same(blocker.repo, value["repo"]) && blocker.number === issue)) throw bad("blocked-by needs blocker, another issue number or owner/repo#n");
    if (a["unblock"] !== void 0 && (kind !== "blocked-by" || typeof a["unblock"] !== "boolean")) throw bad("only a blocked-by carries unblock, true or false");
    return a;
  });
  return { id: value["id"], repo: value["repo"], actions };
}
function checkLog(plan, log) {
  for (const e of log.filter((x) => x.plan === plan.id)) {
    const a = plan.actions.find((x) => x.id === e.action);
    if (e.repo !== plan.repo || a && (a.issue !== e.issue || a.kind !== e.kind)) {
      throw new BadInput(`the log holds action ${e.action} of plan ${plan.id} for ${e.repo} #${e.issue} (${e.kind}); give a changed action a new id, or the plan a new id`);
    }
  }
}
const markerOf = (plan, a) => `<!-- backlog:${plan.id}/${a.id} -->`;
const marked = (view, plan, a, me) => view.comments.find((c) => c.author === me && c.body.includes(markerOf(plan, a)));
const posted = (view, plan, a, me) => marked(view, plan, a, me) !== void 0;
const markedText = (plan, a, text) => `${ownImages(text).text}

${markerOf(plan, a)}`;
function act(issues, plan, a, id) {
  const { repo } = plan, n = a.issue;
  switch (a.kind) {
    case "comment":
      return void issues.comment(repo, n, markedText(plan, a, a.body ?? ""));
    case "edit":
      return issues.edit(repo, n, { ...a.title !== void 0 ? { title: a.title } : {}, ...a.body !== void 0 ? { body: ownImages(a.body).text } : {} });
    case "labels":
      return issues.edit(repo, n, { addLabels: a.add ?? [], removeLabels: a.remove ?? [] });
    case "defer":
      return issues.edit(repo, n, { addLabels: [deferredOf(repo)] });
    case "milestone":
      return issues.edit(repo, n, { milestone: a.milestone ?? null });
    case "close":
      return issues.close(repo, n, a.reason === "duplicate" ? { duplicateOf: a.duplicateOf } : { reason: a.reason ?? "" });
    case "reopen":
      return issues.reopen(repo, n);
    case "blocked-by":
      return a.unblock === true ? issues.removeBlocker(repo, n, id) : issues.addBlocker(repo, n, id);
  }
}
function shows(view, plan, a, me, issueProvider) {
  const labels = view.labels.map((l) => l.name);
  switch (a.kind) {
    case "comment":
      return posted(view, plan, a, me);
    case "edit":
      return (a.title === void 0 || view.title === a.title) && (a.body === void 0 || trimmed(view.body) === trimmed(ownImages(a.body).text));
    case "labels":
      return (a.add ?? []).every((l) => labels.some((n) => same(n, l))) && !(a.remove ?? []).some((l) => labels.some((n) => same(n, l)));
    case "defer":
      return labels.some((n) => same(n, deferredOf(plan.repo)));
    case "milestone":
      return a.milestone === null || a.milestone === void 0 ? view.milestone === null : view.milestone === a.milestone;
    case "close":
      return view.state === "CLOSED" && (issueProvider !== "github" || view.stateReason === STATE_REASON[a.reason ?? "completed"]);
    case "reopen":
      return view.state === "OPEN";
    case "blocked-by":
      return (view.blockedBy ?? []).some((r) => same(r, refOf(plan, a))) !== (a.unblock === true);
  }
}
const runOrder = (actions) => [...actions.filter((a) => a.kind !== "close"), ...actions.filter((a) => a.kind === "close")];
const shell = (args) => `gh ${args.map((x) => /^[\w:./=-]+$/.test(x) ? x : `'${x.replace(/'/g, `'\\''`)}'`).join(" ")}`;
function recorded(repo, fn, answer = "") {
  const providers = resolveConfig({ project: null, repo }).providers;
  const calls = [];
  fn(hosted(providers, { issues: (args, input) => {
    calls.push({ args, input });
    return answer;
  } }).issues);
  return calls;
}
function preview(plan, log) {
  checkLog(plan, log);
  const providers = resolveConfig({ project: null, repo: plan.repo }).providers;
  return runOrder(plan.actions).map((a) => {
    const status = a.approved !== true ? "not approved" : log.some((e) => e.plan === plan.id && e.action === a.id && e.result === "done") ? "done before" : "would run";
    if (providers.issues !== "github") return { id: a.id, issue: a.issue, kind: a.kind, provider: providers.issues, status };
    const id = a.kind === "blocked-by" ? `<id of ${refOf(plan, a)}>` : "";
    const { args, input } = recorded(plan.repo, (issues) => act(issues, plan, a, id))[0];
    const text = a.note;
    const note = text !== void 0 ? recorded(plan.repo, (issues) => issues.comment(plan.repo, a.issue, markedText(plan, a, text)))[0] : void 0;
    const lookup = a.kind === "blocked-by" ? recorded(plan.repo, (issues) => blockerId(issues, plan, a), id)[0] : void 0;
    return {
      id: a.id,
      issue: a.issue,
      status,
      ...note ? { note: { command: shell(note.args), stdin: note.input } } : {},
      ...lookup ? { lookup: shell(lookup.args) } : {},
      command: shell(args),
      ...input !== void 0 ? { stdin: input } : {}
    };
  });
}
function applyPlan(plan, log, { gh, now, record }) {
  checkLog(plan, log);
  const entries = [...log];
  const doneIds = () => new Set(entries.filter((e) => e.plan === plan.id && e.result === "done").map((e) => e.action));
  const note = (a, result, extra = {}) => {
    const entry = { plan: plan.id, repo: plan.repo, action: a.id, kind: a.kind, issue: a.issue, result, ...extra, at: now().toISOString() };
    entries.push(entry);
    record(entry);
  };
  const issueProvider = resolveConfig({ project: null, repo: plan.repo }).providers.issues;
  const { repository: host, issues } = hostsOf(plan.repo, gh);
  const view = (a) => {
    const v = { ...issues.view(plan.repo, a.issue), comments: issues.comments(plan.repo, a.issue, false) };
    if (a.kind === "blocked-by") v.blockedBy = issues.blockers(plan.repo, a.issue, false).map((b) => `${b.repo}#${b.number}`);
    return v;
  };
  const notApproved = plan.actions.filter((a) => a.approved !== true).map((a) => a.id);
  const pending = runOrder(plan.actions).filter((a) => a.approved === true && !doneIds().has(a.id));
  const me = pending.length ? host.login() : "";
  const access = pending.length ? host.viewerPermission(plan.repo) : "";
  if (pending.length && !WRITERS.includes(access)) throw new Error(`the gh user has ${access || "no"} access to ${plan.repo}; applying needs triage or higher`);
  if (pending.some((a) => a.reason === "duplicate") && !issues.canCloseAsDuplicate()) throw new Error("this gh cannot close as duplicate (no --duplicate-of); update gh and rerun");
  let stopped = null;
  for (const a of pending) {
    if (stopped) break;
    try {
      if (a.kind === "close" && a.reason === "duplicate") {
        const open = plan.actions.filter((c) => c.issue === a.duplicateOf && !doneIds().has(c.id));
        if (open.length) {
          note(a, "skipped", { why: `actions on #${a.duplicateOf} not done: ${open.map((c) => c.id).join(", ")}` });
          continue;
        }
      }
      const before = view(a);
      if (shows(before, plan, a, me, issueProvider)) {
        note(a, "done", { why: "found in place" });
        continue;
      }
      if (a.kind === "close" && before.state === "CLOSED") {
        note(a, "skipped", { why: `already closed as ${String(before.stateReason)}` });
        continue;
      }
      const expected = entries.toReversed().find((e) => e.plan === plan.id && e.issue === a.issue && e.updatedAt)?.updatedAt ?? a.updatedAt;
      const own = a.note !== void 0 ? marked(before, plan, a, me)?.at : void 0;
      const limit = own === void 0 ? Date.parse(expected) : Math.max(Date.parse(expected), Date.parse(own));
      if (!(Date.parse(before.updatedAt) <= limit)) {
        note(a, "skipped", { why: `changed since the plan (updatedAt ${before.updatedAt})` });
        continue;
      }
      if (a.note !== void 0 && !posted(before, plan, a, me)) issues.comment(plan.repo, a.issue, markedText(plan, a, a.note));
      const id = a.kind === "blocked-by" ? blockerId(issues, plan, a) : "";
      if (a.kind === "blocked-by" && !id.trim()) throw new Error(`no issue id for ${refOf(plan, a)}`);
      act(issues, plan, a, id);
      const after = view(a);
      if (shows(after, plan, a, me, issueProvider)) note(a, "done", { updatedAt: after.updatedAt });
      else note(a, "failed", { why: "a fresh read does not show the change" });
    } catch (e) {
      note(a, "failed", { why: firstLine(e) });
      if (e instanceof RateLimited || RATE_LIMIT.test(firstLine(e))) stopped = firstLine(e);
    }
  }
  const done = doneIds();
  const remaining = pending.filter((a) => !done.has(a.id)).map((a) => a.id);
  const ran = entries.slice(log.length);
  return {
    done: ran.filter((e) => e.result === "done").map((e) => e.action),
    skipped: ran.filter((e) => e.result === "skipped").map((e) => ({ id: e.action, why: e.why })),
    failed: ran.filter((e) => e.result === "failed").map((e) => ({ id: e.action, why: e.why })),
    notApproved,
    remaining,
    stopped
  };
}
function parseProposals(value) {
  if (!isObject(value) || typeof value["repo"] !== "string" || !REPO_NAME.test(value["repo"])) throw new BadInput("the proposals file needs repo as owner/name");
  const list = value["proposals"];
  if (!Array.isArray(list) || list.length === 0 || list.length > MAX_PROPOSALS) {
    throw new BadInput(`the proposals file needs a proposals list of 1 to ${MAX_PROPOSALS}: one per decision card or cluster`);
  }
  const proposals = list.map((p, i) => {
    const at = `proposal ${i + 1}`;
    const issues = isObject(p) ? p["issues"] : void 0;
    if (!Array.isArray(issues) || issues.length === 0 || !issues.every((n) => Number.isSafeInteger(n) && n >= 1) || new Set(issues).size !== issues.length) {
      throw new BadInput(`${at}: needs issues, a list of distinct issue numbers`);
    }
    const sorted = [...issues].sort((a, b) => a - b);
    try {
      return checkProposal({ ...p, key: `issues ${sorted.join(",")}`, issues: sorted }, at);
    } catch (e) {
      throw new BadInput(firstLine(e));
    }
  });
  return { repo: value["repo"], proposals };
}
function checkExecution(dir) {
  let execution;
  try {
    execution = JSON.parse(readFileSync(join(dir, "ledger.json"), "utf8")).settings?.execution;
  } catch {
    execution = void 0;
  }
  if (execution !== APPLIES) {
    throw new Refused(`the ledger's settings.execution is ${typeof execution === "string" ? execution : "not set"}: only ${APPLIES} applies a plan; an autonomous or recurring run records proposals with \`propose\``);
  }
}
const gitOpts = () => ({ env: childEnv(), windowsHide: true, timeout: 6e4, killSignal: "SIGKILL" });
const gitCmd = () => gitProgram() ?? fail("git is in no absolute folder of PATH");
const git = (root, ...args) => execFileSync(gitCmd(), [...NO_FSMONITOR, "-C", root, ...args], { ...gitOpts(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
function ignored(root, path) {
  const r = spawnSync(gitCmd(), [...NO_FSMONITOR, "-C", root, "check-ignore", "-q", "--", path], gitOpts());
  if (r.status !== 0 && r.status !== 1) throw new Error(`git check-ignore failed: ${r.error?.message ?? String(r.stderr).trim()}`);
  return r.status === 0;
}
function trackedAt(root, base) {
  const real = realpathSync.native(root);
  const names = (rel) => {
    try {
      return [rel, relative(real, realpathSync.native(join(root, rel))).split(sep).join("/")];
    } catch (e) {
      const { code } = e;
      if (code === "ENOENT" || code === "ENOTDIR") return [rel];
      throw e;
    }
  };
  const parts = base.split("/");
  const above = parts.slice(0, -1).flatMap((_, i) => names(parts.slice(0, i + 1).join("/"))).map((p) => p.toLowerCase());
  const bases = names(base).map((p) => p.toLowerCase());
  const tracked = execFileSync(gitCmd(), [...NO_FSMONITOR, "-C", root, "--no-literal-pathspecs", "--icase-pathspecs", "ls-files", "-z", "--", .../* @__PURE__ */ new Set([...above, ...bases])], { ...gitOpts(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1 << 26 }).split("\0");
  return tracked.find((p) => p && (above.includes(p.toLowerCase()) || bases.some((b) => p.toLowerCase() === b || p.toLowerCase().startsWith(`${b}/`))));
}
const isLink = (path) => {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch (e) {
    if (e.code === "ENOENT") return false;
    throw e;
  }
};
function ledgerDir(root) {
  for (const rel of [".cedarloom", BASE, `${BASE}/inventory.json`, `${BASE}/inventory.partial.json`, `${BASE}/ledger.json`, `${BASE}/applied.json`]) {
    if (isLink(join(root, rel))) throw new Refused(`${rel} is a link`);
  }
  const hit = trackedAt(root, BASE);
  if (hit) throw new Refused(`${hit} is tracked`);
  const allIgnored = () => ["inventory.json", "inventory.partial.json", "ledger.json", "plan.json", "proposals.json", "applied.json", `inventory.json.${process.pid}.tmp`, `inventory.partial.json.${process.pid}.tmp`, `applied.json.${process.pid}.tmp`].every((name) => ignored(root, `${BASE}/${name}`));
  if (!allIgnored()) {
    const exclude = resolve(root, git(root, "rev-parse", "--git-path", "info/exclude"));
    mkdirSync(dirname(exclude), { recursive: true });
    let text = "";
    try {
      text = readFileSync(exclude, "utf8");
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
    }
    if (!text.split(/\r?\n/).includes(`${BASE}/`)) appendFileSync(exclude, `${text && !text.endsWith("\n") ? "\n" : ""}${BASE}/
`);
    if (!allIgnored()) throw new Refused(`git does not ignore ${BASE}/ even with the line in info/exclude: a .gitignore rule keeps it`);
  }
  const dir = join(root, BASE);
  mkdirSync(dir, { recursive: true });
  chmodSync(dir, 448);
  return dir;
}
const writeJson = (dir, name, value) => {
  const temp = join(dir, `${name}.${process.pid}.tmp`);
  rmSync(temp, { force: true });
  try {
    writeFileSync(temp, `${JSON.stringify(value, null, 2)}
`, { mode: 384, flag: "wx" });
    renameSync(temp, join(dir, name));
  } catch (e) {
    rmSync(temp, { force: true });
    throw e;
  }
};
function readLog(dir) {
  let text;
  try {
    text = readFileSync(join(dir, "applied.json"), "utf8");
  } catch (e) {
    if (e.code === "ENOENT") return [];
    throw e;
  }
  const doc = JSON.parse(text);
  if (!isObject(doc) || !Array.isArray(doc["entries"])) throw new BadInput(`${BASE}/applied.json has no entries list`);
  return doc["entries"];
}
const realGh = runner({ stderr: "echo", maxBuffer: 1 << 28 });
const writers = (repo) => {
  const known = /* @__PURE__ */ new Map();
  return (login) => {
    if (!known.has(login)) {
      let write = false;
      if (/^(?!-)(?!.*\.\.)[A-Za-z0-9._-]+$/.test(login)) {
        try {
          write = ["admin", "write"].includes(hostsOf(repo, realGh).repository.permission(repo, login));
        } catch (e) {
          if (e instanceof RateLimited) throw e;
        }
      }
      known.set(login, write);
    }
    return known.get(login) === true;
  };
};
const printable = (value) => JSON.stringify(value, null, 2).replace(/[\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
function run(argv, cwd, print) {
  const usage = "usage: node watcher/backlog.mjs fetch <owner/repo> [--state open|closed|all] [--trusted-only] | apply --plan <file> [--apply] | propose <file> [--dry-run]";
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      strict: true,
      options: {
        state: { type: "string" },
        plan: { type: "string" },
        apply: { type: "boolean" },
        "trusted-only": { type: "boolean" },
        "dry-run": { type: "boolean" }
      }
    });
  } catch (e) {
    throw new BadInput(`${firstLine(e)}; ${usage}`);
  }
  const { values, positionals } = parsed;
  const [command, ...rest] = positionals;
  const now = () => /* @__PURE__ */ new Date();
  const state = values.state ?? "open";
  if (command === "fetch" && rest.length === 1 && REPO_NAME.test(rest[0] ?? "") && !values.plan && !values.apply && !values["dry-run"] && (state === "open" || state === "closed" || state === "all")) {
    const repo = rest[0] ?? "";
    const root = git(cwd, "rev-parse", "--show-toplevel");
    const dir = ledgerDir(root);
    const fetched = fetchIssues(repo, state, realGh, now);
    const only = values["trusted-only"] === true;
    const inventory = {
      ...fetched,
      trustedOnly: only,
      issues: only ? trustedOnly(fetched.issues, writers(repo)) : fetched.issues,
      baseline: { commit: git(root, "rev-parse", "HEAD"), branch: git(root, "rev-parse", "--abbrev-ref", "HEAD") }
    };
    const name = inventory.complete ? "inventory.json" : "inventory.partial.json";
    writeJson(dir, name, inventory);
    if (inventory.complete) rmSync(join(dir, "inventory.partial.json"), { force: true });
    print(printable({ file: `${BASE}/${name}`, issues: inventory.issues.length, viewerPermission: inventory.viewerPermission, trustedOnly: only, complete: inventory.complete, failures: inventory.failures }));
    return inventory.complete ? 0 : 1;
  }
  if (command === "apply" && rest.length === 0 && values.plan && !values.state && !values["trusted-only"] && !values["dry-run"]) {
    let raw;
    try {
      raw = JSON.parse(readFileSync(values.plan, "utf8"));
    } catch (e) {
      throw new BadInput(`the plan file: ${firstLine(e)}`);
    }
    const plan = parsePlan(raw);
    const dir = ledgerDir(git(cwd, "rev-parse", "--show-toplevel"));
    const log = readLog(dir);
    if (!values.apply) {
      print(printable({ dryRun: true, actions: preview(plan, log) }));
      return 0;
    }
    checkExecution(dir);
    const all = [...log];
    const result = applyPlan(plan, log, { gh: realGh, now, record: (e) => {
      all.push(e);
      writeJson(dir, "applied.json", { entries: all });
    } });
    print(printable(result));
    return result.failed.length || result.skipped.length || result.remaining.length ? 1 : 0;
  }
  if (command === "propose" && rest.length === 1 && !values.state && !values.plan && !values.apply && !values["trusted-only"]) {
    const file = rest[0] ?? "";
    let raw;
    try {
      raw = JSON.parse(readFileSync(file, "utf8"));
    } catch (e) {
      throw new BadInput(`${file}: ${firstLine(e)}`);
    }
    const { repo, proposals } = parseProposals(raw);
    const result = recordProposals({ origin: "backlog", repo, items: proposals, now: now(), dryRun: values["dry-run"] === true });
    print(printable(result));
    return 0;
  }
  throw new BadInput(usage);
}
const isMain = () => {
  try {
    return realpathSync(process.argv[1] ?? "") === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
};
if (isMain() && !help(import.meta.url, process.argv.slice(2))) {
  try {
    process.exitCode = run(process.argv.slice(2), process.cwd(), console.log);
  } catch (e) {
    console.error(printable(firstLine(e)));
    process.exitCode = e instanceof Refused || e instanceof RateLimited ? 1 : e instanceof BadInput || e instanceof ProposalBadInput ? 2 : 3;
  }
}
export {
  applyPlan,
  fetchIssues,
  parsePlan,
  parseProposals,
  preview,
  trustedOnly
};
