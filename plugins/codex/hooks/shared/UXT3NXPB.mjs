import {
  AGENTS
} from "./VE5Y4UBT.mjs";

// node_modules/@cedarloom/shared/src/child.mjs
import { execFileSync } from "node:child_process";
var CONTROL = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;
var escaped = (text, to = "?") => typeof to === "string" ? text.replace(CONTROL, to) : text.replace(CONTROL, to);
var printableJson = (value, space) => JSON.stringify(value, null, space).replace(/[\u007f-\u009f\p{Cf}\p{Zl}\p{Zp}]/gu, (c) => [...Array(c.length).keys()].map((i) => `\\u${c.charCodeAt(i).toString(16).padStart(4, "0")}`).join(""));
var REPO_VARS = /^GIT_(DIR|WORK_TREE|COMMON_DIR|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|NAMESPACE|PREFIX)$/;
var CONFIG_VARS = /^GIT_CONFIG_(PARAMETERS|COUNT|KEY_\d+|VALUE_\d+)$/;
var REPOSITORY_VARS = { gh: "GH_REPO", glab: "GITLAB_REPO" };
var ELSEWHERE = new Set(Object.values(REPOSITORY_VARS));
var childEnv = () => {
  const fromHook = Object.keys(process.env).some((k) => REPO_VARS.test(k));
  return {
    ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !ELSEWHERE.has(k) && !REPO_VARS.test(k) && !(fromHook && CONFIG_VARS.test(k)))),
    GIT_TERMINAL_PROMPT: "0",
    // A worker shares the git directory: a replace ref it wrote must not swap one object for another.
    GIT_NO_REPLACE_OBJECTS: "1",
    // Nor a promisor remote it configured run its transport command to fetch a missing object. A git that ignores this variable (unpatched releases below 2.45) still fetches lazily; hookFreeGit refuses any promisor (partialClone).
    GIT_NO_LAZY_FETCH: "1"
  };
};
var watcherEnv = () => ({ ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !ELSEWHERE.has(k) && !REPO_VARS.test(k))), GIT_TERMINAL_PROMPT: "0" });
var IN_GROUP = `const [file, ...args] = process.argv.slice(1);
let c;
for (const s of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(s, () => { try { process.kill(-c.pid, 'SIGKILL'); } catch {} process.exit(1); });
c = require('node:child_process').spawn(file, args, { stdio: 'inherit', detached: true, windowsHide: true });
c.on('error', (e) => { console.error(e.message); process.exit(1); });
c.on('exit', (code) => process.exit(code ?? 1));`;
function sh(cwd, cmd, args, timeout = 12e4, env = {}, encoding = "utf8", input, group = false) {
  const run = () => execFileSync(group ? process.execPath : cmd, group ? ["-e", IN_GROUP, "--", cmd, ...args] : args, { cwd, env: { ...childEnv(), ...env }, encoding, ...input === void 0 ? { stdio: ["ignore", "pipe", "pipe"] } : { input: Buffer.from(input), stdio: ["pipe", "pipe", "pipe"] }, maxBuffer: encoding === "buffer" ? 128 << 20 : 64 << 20, timeout, killSignal: group ? "SIGTERM" : "SIGKILL" });
  if (!group) return run();
  try {
    return run();
  } catch (e) {
    const { code, stderr } = e;
    e.message = code === "ETIMEDOUT" ? `${cmd} ended at its time limit of ${timeout / 1e3} s` : `Command failed: ${[cmd, ...args].join(" ")}
${String(stderr ?? "")}`;
    throw e;
  }
}
var settings = (output) => output.split("\0").flatMap((entry, i, all) => i % 2 ? [[all[i - 1] ?? "", ...entry.split(/\n(.*)/s)]] : []);
var OWN = ["local", "worktree"];
var redacted = (key) => escaped(key.replace(/^([^.]+)\..+\.([^.]+)$/s, "$1.*.$2"));
var PROMISOR = /^(?:remote\.(.+)\.(?:promisor|partialclonefilter)|extensions\.partialclone)$/is;
var partialClone = (found) => found.some(([, key]) => PROMISOR.test(key));

// node_modules/@cedarloom/contracts/src/origins.mjs
var unslashed = (path) => {
  let from = 0, to = path.length;
  while (path[from] === "/") from++;
  while (to > from && path[to - 1] === "/") to--;
  return path.slice(from, to);
};
var GITHUB_NAME = /^[A-Za-z0-9][A-Za-z0-9-]*\/(?!\.\.?$)[A-Za-z0-9._-]+$/;
var normal = (name) => {
  const lower = name.toLowerCase();
  return lower.endsWith(".github.com") ? "github.com" : lower;
};
var githubHost = () => normal(process.env["GH_HOST"] || "github.com");
var onGithub = (name) => normal(name).replace(/^www\./, "") === githubHost().replace(/^www\./, "");
function githubOrigin(url) {
  const scheme = /^(?:https?|ssh|git|git\+ssh|git\+https):\/\/(?:[^@/?#\\\s]*@)?([a-z0-9._-]*)(?::\d*)?(\/.*)?$/i.exec(url);
  const scp = scheme || /^[a-z][a-z0-9+.-]*:\/\/|^[a-z]:[\\/]/i.test(url) ? null : /^(?:[^@/:\s]+@)?([^@/:\s]+):(.*)$/.exec(url);
  const named = (scheme?.[1] ?? scp?.[1])?.toLowerCase();
  const gh = githubHost();
  const alias = scp !== null && named !== void 0 && !(named.startsWith(`${gh}-`) ? named.slice(gh.length) : named).includes(".");
  if (!(named !== void 0 && onGithub(named)) && !alias) return void 0;
  const parts = unslashed((scheme ? scheme[2] : scp?.[2]) ?? "").split("/");
  if (parts.length !== 2) return void 0;
  const name = `${parts[0]}/${parts[1]?.replace(/\.git$/, "")}`;
  return GITHUB_NAME.test(name) ? name : void 0;
}
var below = (url, base, isName) => {
  let own;
  try {
    own = base();
  } catch {
    return void 0;
  }
  const scheme = /^(https?|ssh|git|git\+ssh|git\+https):\/\/(?:[^@/?#\\\s]*@)?([^@/:?#\\\s]+)(?::(\d+))?\/([^?#\s]*)$/i.exec(url);
  const scp = scheme ? null : /^(?:[^@/:\s]+@)?([^@/:\s]+):(?!\/\/)([^?#\s]*)$/.exec(url);
  const matchedHost = (scheme?.[2] ?? scp?.[1])?.toLowerCase();
  if (!matchedHost || matchedHost !== own.hostname.toLowerCase()) return void 0;
  const proto = scheme?.[1]?.toLowerCase() ?? "";
  const isHttp = proto === "http" || proto === "https" || proto === "git+https";
  if (isHttp) {
    const port = scheme?.[3] ?? "";
    const norm = proto === "http" && port === "80" || (proto === "https" || proto === "git+https") && port === "443" ? "" : port;
    if (norm !== own.port) return void 0;
  }
  const root = unslashed(own.pathname);
  const path = unslashed(scheme?.[4] ?? scp?.[2] ?? "");
  if (isHttp && root && !path.startsWith(`${root}/`)) return void 0;
  const name = (isHttp && root ? path.slice(root.length + 1) : path).replace(/\.git$/, "");
  return isName(name) ? name : void 0;
};
var GITLAB_NAME = /^(?!.*\.(git|atom)(\/|$))[A-Za-z0-9_][A-Za-z0-9_.-]*\/[A-Za-z0-9_][A-Za-z0-9_.-]*$/;
var gitlabBase = () => {
  const named = process.env["GITLAB_HOST"] || "gitlab.com";
  const url = new URL((/^https?:\/\//i.test(named) ? named : `https://${named}`).replace(/\/+$/, ""));
  const sub = unslashed(process.env["GITLAB_SUBFOLDER"] ?? "");
  const pathname = url.pathname.replace(/\/+$/, "") || (sub ? `/${sub}` : "");
  url.pathname = pathname || "/";
  return { url, base: `${url.origin}${pathname}` };
};
var gitlabOrigin = (url) => below(url, () => gitlabBase().url, (name) => GITLAB_NAME.test(name));
var GITEA_PART = /^(?!\.\.?$)[A-Za-z0-9._-]+$/;
var giteaVars = (flavor) => ({
  hostVar: flavor === "forgejo" ? "FORGEJO_HOST" : "GITEA_HOST",
  tokenVar: flavor === "forgejo" ? "FORGEJO_TOKEN" : "GITEA_TOKEN",
  defaultHost: flavor === "forgejo" ? "https://codeberg.org" : "https://gitea.com"
});
function giteaBase(flavor) {
  const { hostVar, defaultHost } = giteaVars(flavor);
  const raw = (process.env[hostVar] || defaultHost).trim().replace(/\/+$/, "");
  const url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  const pathname = url.pathname.replace(/\/+$/, "");
  url.pathname = pathname || "/";
  return { url, base: `${url.origin}${pathname}` };
}
var isGiteaName = (name) => {
  const parts = name.split("/");
  return parts.length === 2 && GITEA_PART.test(parts[0] ?? "") && GITEA_PART.test(parts[1] ?? "");
};
var giteaOrigin = (url, flavor) => below(url, () => giteaBase(flavor).url, isGiteaName);
var AZURE_SEGMENT = /^(?! |\.\.?$)(?!.*[^\P{Z} ])[^\p{C}\\/:*?"<>;#${},+=[\]|]+(?<! )$/u;
var AZURE_FIRST = new RegExp(`^(?![-.])${AZURE_SEGMENT.source.slice(1)}`, "u");
function azureConfig() {
  const raw = process.env["AZURE_DEVOPS_ORG_URL"]?.trim().replace(/\/+$/, "");
  if (!raw) return { kind: "services-default", origin: "https://dev.azure.com", host: "dev.azure.com", hasOrg: false };
  const parsed = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  const rawSegs = parsed.pathname.split("/").filter(Boolean);
  const segs = rawSegs.map((s) => {
    const decoded = decodeSegment(s);
    if (decoded === void 0) throw new Error(`Invalid AZURE_DEVOPS_ORG_URL path encoding: ${s}`);
    return decoded;
  });
  const hostLower = parsed.host.toLowerCase();
  const hostnameLower = parsed.hostname.toLowerCase();
  if (hostnameLower === "dev.azure.com") {
    if (segs.length === 0) return { kind: "services-default", origin: parsed.origin, host: hostLower, hasOrg: false };
    const org = segs[0];
    return { kind: "services-org", origin: parsed.origin, host: hostLower, org, baseUrl: `${parsed.origin}/${encodeURIComponent(org)}`, hasOrg: true };
  }
  const vs = /^([a-z0-9-]+)\.visualstudio\.com$/i.exec(hostnameLower);
  if (vs?.[1]) {
    const baseUrl2 = segs.length ? `${parsed.origin}/${segs.map(encodeURIComponent).join("/")}` : parsed.origin;
    return { kind: "services-vs", origin: parsed.origin, host: hostLower, org: vs[1], baseUrl: baseUrl2, hasOrg: true };
  }
  const baseUrl = segs.length ? `${parsed.origin}/${segs.map(encodeURIComponent).join("/")}` : parsed.origin;
  return { kind: "server", origin: parsed.origin, host: hostLower, hostname: hostnameLower, baseUrl, collectionSegs: segs, hasOrg: true };
}
function azureSegments(parts) {
  if (parts.length < 2 || parts.length > 3) return false;
  if (!AZURE_FIRST.test(parts[0])) return false;
  for (let i = 1; i < parts.length; i++) if (!AZURE_SEGMENT.test(parts[i])) return false;
  if (/\.git$/i.test(parts.at(-1))) return false;
  return true;
}
function stripGitSuffix(name) {
  return name.replace(/\.git$/i, "");
}
function azurePair(a, b) {
  const cleanB = stripGitSuffix(b);
  if (!cleanB || !azureSegments([a, cleanB])) return void 0;
  return `${a}/${cleanB}`;
}
function azureTriple(a, b, c) {
  const cleanC = stripGitSuffix(c);
  if (!cleanC || !azureSegments([a, b, cleanC])) return void 0;
  return `${a}/${b}/${cleanC}`;
}
function matchPrefix(segs, prefix) {
  if (segs.length < prefix.length) return void 0;
  for (let i = 0; i < prefix.length; i++) {
    if (segs[i].toLowerCase() !== prefix[i].toLowerCase()) return void 0;
  }
  return segs.slice(prefix.length);
}
function parseSshServices(path, cfg) {
  const segs = path.replace(/^\/+/, "").split("/").filter(Boolean).map(decodeSegment);
  if (segs.some((s) => s === void 0)) return void 0;
  const parts = segs;
  if (parts.length !== 4 || parts[0].toLowerCase() !== "v3") return void 0;
  const [, org, project, repo] = parts;
  if (cfg.kind === "services-default") return azureTriple(org, project, repo);
  if ((cfg.kind === "services-org" || cfg.kind === "services-vs") && org.toLowerCase() === cfg.org.toLowerCase()) {
    return azurePair(project, repo);
  }
  return void 0;
}
function parseSshServer(host, path, cfg) {
  if (cfg.kind !== "server" || host.toLowerCase() !== cfg.hostname) return void 0;
  const raw = path.replace(/^\/+/, "").split("/").filter(Boolean).map(decodeSegment);
  if (raw.some((s) => s === void 0)) return void 0;
  const rest = matchPrefix(raw, cfg.collectionSegs);
  if (!rest || rest.length !== 3 || rest[1].toLowerCase() !== "_git") return void 0;
  return azurePair(rest[0], rest[2]);
}
function decodeSegment(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    return void 0;
  }
}
function azureRest(u, cfg) {
  if (u.protocol !== "https:" && u.protocol !== "http:") return void 0;
  const raw = u.pathname.split("/").filter(Boolean).map(decodeSegment);
  if (raw.some((s) => s === void 0)) return void 0;
  const segs = raw;
  const hostnameLower = u.hostname.toLowerCase();
  const vs = /^([a-z0-9-]+)\.visualstudio\.com$/i.exec(hostnameLower);
  if (cfg.kind === "services-default") {
    if (hostnameLower === "dev.azure.com" && segs.length >= 2) {
      return { org: segs[0], rest: segs.slice(1) };
    }
    if (vs?.[1]) {
      const rest2 = segs[0]?.toLowerCase() === "defaultcollection" ? segs.slice(1) : segs;
      return { org: vs[1], rest: rest2 };
    }
    return void 0;
  }
  if (cfg.kind === "services-org" || cfg.kind === "services-vs") {
    if (hostnameLower === "dev.azure.com" && segs[0]?.toLowerCase() === cfg.org.toLowerCase()) {
      return { rest: segs.slice(1) };
    }
    if (vs?.[1]?.toLowerCase() === cfg.org.toLowerCase()) {
      const rest2 = segs[0]?.toLowerCase() === "defaultcollection" ? segs.slice(1) : segs;
      return { rest: rest2 };
    }
    return void 0;
  }
  if (u.host.toLowerCase() !== cfg.host) return void 0;
  const rest = matchPrefix(segs, cfg.collectionSegs);
  return rest ? { rest } : void 0;
}
function azureOrigin(url) {
  const trimmed = url.trim();
  if (!trimmed || /[\p{Cc}\p{Cf}]/u.test(trimmed)) return void 0;
  let cfg;
  try {
    cfg = azureConfig();
  } catch {
    return void 0;
  }
  const scp = /^(?:[^@/\s]+@)?([^:/\s]+):(.+)$/.exec(trimmed);
  if (scp && !/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) {
    const [, host = "", path = ""] = scp;
    if (host.toLowerCase() === "ssh.dev.azure.com") return parseSshServices(path, cfg);
    return parseSshServer(host, path, cfg);
  }
  let u;
  try {
    u = new URL(trimmed);
  } catch {
    return void 0;
  }
  if (u.protocol === "ssh:") {
    if (u.hostname.toLowerCase() === "ssh.dev.azure.com") return parseSshServices(u.pathname, cfg);
    return parseSshServer(u.hostname, u.pathname, cfg);
  }
  const matched = azureRest(u, cfg);
  if (!matched) return void 0;
  const { org, rest } = matched;
  if (rest.length === 3 && rest[1].toLowerCase() === "_git") {
    return org !== void 0 ? azureTriple(org, rest[0], rest[2]) : azurePair(rest[0], rest[2]);
  }
  if (rest.length === 2 && rest[0].toLowerCase() === "_git") {
    return org !== void 0 ? azureTriple(org, rest[1], rest[1]) : azurePair(rest[1], rest[1]);
  }
  return void 0;
}
var HOST_NAME = /^(?=.{1,253}$)(?:\*\.)?(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

// node_modules/@cedarloom/contracts/src/accounts.mjs
var ACCOUNTS_PROVIDERS = ["signed-in"];
var pickAccountsProvider = (agent, configured = {}) => (Object.hasOwn(configured, agent) ? configured[agent] : void 0) ?? "signed-in";

// node_modules/@cedarloom/contracts/src/sandbox.mjs
var NETWORK = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;
var RUNTIME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;
var SANDBOXES = ["none", "srt", "podman", "docker"];
var CONTAINER_SANDBOXES = ["podman", "docker"];

// node_modules/@cedarloom/contracts/src/session.mjs
var PROVIDERS = ["plain", "terminal", "orca"];

// node_modules/@cedarloom/contracts/src/env.mjs
var GH_ENV = {
  token: (host) => !host || /^(github\.com|[^:]+\.ghe\.com)(:\d+)?$/i.test(host) ? "GH_TOKEN" : "GH_ENTERPRISE_TOKEN",
  host: "GH_HOST",
  config: ["GH_CONFIG_DIR"],
  repo: [REPOSITORY_VARS.gh]
};
var GL_ENV = { token: () => "GITLAB_TOKEN", host: "GITLAB_HOST", extra: ["GITLAB_SUBFOLDER"], config: ["GLAB_CONFIG_DIR"], repo: [REPOSITORY_VARS.glab] };
var GITEA_ENV = { token: () => "GITEA_TOKEN", host: "GITEA_HOST", config: [], repo: [] };
var FORGEJO_ENV = { token: () => "FORGEJO_TOKEN", host: "FORGEJO_HOST", config: [], repo: [] };
var AZURE_ENV = { token: () => "AZURE_DEVOPS_EXT_PAT", host: "AZURE_DEVOPS_ORG_URL", config: ["AZURE_CONFIG_DIR"], repo: [] };
var LINEAR_ENV = { token: () => "LINEAR_API_KEY", host: "LINEAR_HOST", config: [], repo: [] };
var JIRA_ENV = { token: () => "JIRA_API_TOKEN", host: "JIRA_URL", extra: ["JIRA_EMAIL"], config: [], repo: [] };

// node_modules/@cedarloom/contracts/src/tracker.mjs
var REPOSITORY_EVENTS = [
  "pr.opened",
  "pr.ready",
  "pr.review-requested",
  "pr.reviewed",
  "pr.checks-failed",
  "pr.checks-passed",
  "pr.conflicted",
  "pr.merged",
  "pr.closed",
  "release.published",
  "workflow.completed",
  "branch.pushed"
];
var PULL_EVENTS = ["pr.opened", "pr.ready", "pr.review-requested", "pr.reviewed", "pr.checks-failed", "pr.checks-passed", "pr.merged", "pr.closed", "branch.pushed"];
var AZURE_EVENTS = [...PULL_EVENTS, "pr.conflicted", "workflow.completed"];
var GITEA_API = "https://gitea.com/swagger.v1.json";
var FORGEJO_API = "https://codeberg.org/swagger.v1.json";
var GITEA_RETARGET = "https://github.com/go-gitea/gitea/blob/main/services/pull/pull.go";
var FORGEJO_RETARGET = "https://forgejo.org/docs/latest/admin/config-cheat-sheet/";
var AZURE_GIT = "https://learn.microsoft.com/en-us/rest/api/azure/devops/git/";
var COMMENT_SECOND = { level: "emulated", note: "no editor is named: a text changed after its creation counts as edited by an unknown account, and an edit in the second of its creation is not seen" };
var STACKS = { level: "emulated", note: "sequential pull requests: the next part starts once the one below merged" };
var RULES_LATER = (note) => ({ level: "unbuilt", note, issue: 3248 });
var NO_IDENTITY = RULES_LATER("the token's rights and the account's signing keys");
var NO_SETTINGS = { level: "host", note: "none of the settings doctor compares is read here" };
var NO_STACK_OP = (note, source) => ({ level: "host", note, source });
var NO_PAGE_READS = {
  pageReads: { level: "none", note: "the commands that show its data make each call alone" },
  projectFacts: { level: "none", note: "the Projects page shows them of GitHub alone" }
};
var NO_ALERT_TOOL = { level: "host", note: "its alerts, as read, name no patched version, so no fix run waits for a tool that opens one" };
var GITEA_REPOSITORY_SUPPORT = (api) => ({
  repositorySettings: NO_SETTINGS,
  ruleOffer: { level: "emulated", note: "the rules of the default branch alone; who may push a protected tag is left to the owner", source: api },
  identity: NO_IDENTITY,
  requiredReviewers: { level: "host", note: "CODEOWNERS requests reviews and requires none", source: "https://docs.gitea.com/usage/code-owners" },
  codeOwners: { level: "host", note: "CODEOWNERS requests reviews and requires none", source: "https://docs.gitea.com/usage/code-owners" },
  linearHistory: { level: "host", note: "no linear history rule (unverified)", source: api },
  mergeMethods: RULES_LATER("the repository's allowed merge styles"),
  staleApprovals: RULES_LATER("the setting that dismisses stale approvals"),
  ...NO_APPROVAL,
  lastPushApproval: { level: "host", note: "stale approvals can be dismissed on a push, which is no approval after the last push (unverified)", source: api },
  resolvedThreads: { level: "host", note: "no rule requires resolved review threads (unverified)", source: api },
  commitPattern: { level: "host", note: "no commit message rule (unverified)", source: api },
  branchPattern: { level: "host", note: "no branch name rule (unverified)", source: api },
  pathLimits: RULES_LATER("protected file patterns"),
  queue: { level: "host", note: "no merge queue or train; auto-merge when checks pass is chosen per pull request, and the watcher never requests it", source: api },
  bypass: { level: "emulated", note: "the push allowlist of a branch protection and an administrator's merge past it; an allowlist of teams counts where the login may read their members", source: api },
  testMerge: { level: "host", note: "no test merge commit of an open pull request; a merge is judged by the comparison of the base with a head that holds its tip" },
  rateLimits: { level: "host", note: "no rate limit endpoint; a 429 answer holds the calls" },
  stoppedJobs: { level: "host", note: "a job no runner took ends cancelled, as one a person cancelled does, and the API gives no reason", source: api },
  alerts: { level: "host", note: "no security alert API", source: api },
  alertTool: { level: "host", note: "no security alert API", source: api },
  alertUpdates: { level: "host", note: "no security alert API", source: api },
  stacks: STACKS
});
var WIP_TITLE = { level: "emulated", note: "the title prefix `WIP:`; a server whose own prefixes lack it refuses" };
var APPROVES_ON_GITHUB = { level: "none", note: "the watcher approves on GitHub alone, where a GitHub App opens the pull request" };
var NO_APPROVAL = { approvePullRequest: APPROVES_ON_GITHUB, dismissApprovals: APPROVES_ON_GITHUB };
var ONE_COMMENT = { level: "emulated", note: "one comment holds the review's text and its line comments" };
var REPOSITORY_PROVIDERS = {
  github: { experimental: false, guarded: true, env: GH_ENV, supportedEvents: REPOSITORY_EVENTS, support: {
    ruleOffer: { level: "emulated", note: "an environment's branches, the organization's issue deletion and a ruleset's bypass list are left to the owner" },
    identity: { level: "emulated", note: "GitHub does not say whether a fine-grained or app token may push" },
    bypass: { level: "emulated", note: "a ruleset's bypass list; classic branch protection's admin exemption is not named" },
    mergeMethods: { level: "emulated", note: "a ruleset's allowed merge methods; the repository's merge settings are not read" }
  } },
  gitlab: { experimental: true, guarded: true, env: GL_ENV, supportedEvents: REPOSITORY_EVENTS, support: {
    reviewPullRequest: ONE_COMMENT,
    setPullRequestDraft: { level: "emulated", note: "the title prefix `Draft:`", source: "https://docs.gitlab.com/user/project/merge_requests/drafts/" },
    requiredChecks: { level: "emulated", note: "a required pipeline shows in the merge state, not as named checks" },
    repositorySettings: { level: "emulated", note: "Pipelines must succeed alone" },
    ruleOffer: { level: "emulated", note: "protection of an unprotected default branch and of the release tags, no force push, and Pipelines must succeed", source: "https://docs.gitlab.com/api/protected_branches/" },
    identity: NO_IDENTITY,
    linearHistory: { level: "emulated", note: "the project's fast-forward merge method" },
    upToDate: { level: "emulated", note: "the project's fast-forward and semi-linear merge methods" },
    mergeMethods: RULES_LATER("the project's merge method and squash option"),
    lastPushApproval: RULES_LATER("the approval setting that removes approvals on a push"),
    staleApprovals: RULES_LATER("the approval setting that removes approvals on a push"),
    ...NO_APPROVAL,
    pathLimits: RULES_LATER("the push rule's file name pattern and largest file"),
    bypass: { level: "host", note: "protected branches name who may push and merge; no rule has a bypass list" },
    rateLimits: { level: "host", note: "limits come in response headers alone; a 429 answer holds the calls" },
    alertTool: NO_ALERT_TOOL,
    alertUpdates: NO_ALERT_TOOL,
    stoppedJobs: { level: "emulated", note: "a job's failure_reason; each cancelled job counts as a person's, as the API names nobody", source: "https://docs.gitlab.com/api/jobs/" },
    activeWorkflows: { level: "emulated", note: "a project's pipeline counts as its one workflow" },
    ...NO_PAGE_READS
  } },
  gitea: { experimental: true, guarded: true, env: GITEA_ENV, supportedEvents: REPOSITORY_EVENTS, support: {
    ...GITEA_REPOSITORY_SUPPORT(GITEA_API),
    comparedFiles: { level: "emulated", note: "read from the raw diff of the comparison", source: GITEA_API },
    pullRequestComments: COMMENT_SECOND,
    reviewComments: COMMENT_SECOND,
    reviews: COMMENT_SECOND,
    reviewPullRequest: ONE_COMMENT,
    setPullRequestDraft: WIP_TITLE,
    enqueuePullRequest: { level: "unbuilt", note: "Gitea 29.0 (unreleased) adds a merge queue API", source: GITEA_API, issue: 2519 },
    dequeuePullRequest: { level: "unbuilt", note: "Gitea 29.0 (unreleased) adds a merge queue API", source: GITEA_API, issue: 2519 },
    mergeQueue: { level: "unbuilt", note: "Gitea 29.0 (unreleased) adds a merge queue API", source: GITEA_API, issue: 2519 },
    ...NO_PAGE_READS,
    stackPullRequest: NO_STACK_OP("no stack feature: once a branch is deleted, the server retargets the pull requests on it to the default branch or closes them, by its setting `RETARGET_CHILDREN_ON_MERGE`, which the API does not show", GITEA_RETARGET),
    mergeStack: NO_STACK_OP("no stack feature", GITEA_API)
  } },
  forgejo: { experimental: true, guarded: true, env: FORGEJO_ENV, supportedEvents: REPOSITORY_EVENTS, support: {
    ...GITEA_REPOSITORY_SUPPORT(FORGEJO_API),
    comparedFiles: { level: "emulated", note: "read from the raw diff of its one commit, or of the open pull request from base to head; any other comparison gives no files, as no API serves its diff", source: FORGEJO_API },
    pullRequestComments: COMMENT_SECOND,
    reviewComments: COMMENT_SECOND,
    reviews: COMMENT_SECOND,
    replyInThread: { level: "emulated", note: "a comment of the same review on the same line", source: FORGEJO_API },
    resolveThread: { level: "host", note: "no API that resolves a review thread", source: FORGEJO_API },
    reviewPullRequest: ONE_COMMENT,
    setPullRequestDraft: WIP_TITLE,
    activeWorkflows: { level: "emulated", note: "the workflow files of the default branch; a disabled one counts too", source: FORGEJO_API },
    runJobs: { level: "host", note: "Forgejo 15 has no API that lists a run's jobs; 16 lists them without steps, so a failed one is one failed step, and 17 gives each failed job's steps", source: FORGEJO_API },
    jobLog: { level: "host", note: "Forgejo 15 has no API that reads a job log; 16 and later have one", source: FORGEJO_API },
    mergeQueue: { level: "host", note: "no merge queue", source: FORGEJO_API },
    enqueuePullRequest: { level: "host", note: "no merge queue", source: FORGEJO_API },
    dequeuePullRequest: { level: "host", note: "no merge queue", source: FORGEJO_API },
    ...NO_PAGE_READS,
    stackPullRequest: NO_STACK_OP("no stack feature: a merge that deletes its branch retargets the pull requests on it only where the server sets `RETARGET_CHILDREN_ON_MERGE`, which the API does not show", FORGEJO_RETARGET),
    mergeStack: NO_STACK_OP("no stack feature", FORGEJO_API)
  } },
  azure: { experimental: true, guarded: true, env: AZURE_ENV, supportedEvents: AZURE_EVENTS, support: {
    reviewPullRequest: ONE_COMMENT,
    pullRequestDraftedAt: { level: "emulated", note: "the text of the pull request's system thread (unverified)" },
    "release.published": { level: "host", note: "Azure Repos has no releases" },
    alertTool: NO_ALERT_TOOL,
    alertUpdates: NO_ALERT_TOOL,
    repositorySettings: NO_SETTINGS,
    ruleOffer: { level: "emulated", note: "a new branch policy each for comment resolution, one reviewer and the build of a pipeline the owner picks; the branch permissions are left to the owner", source: "https://learn.microsoft.com/en-us/rest/api/azure/devops/policy/configurations/create?view=azure-devops-rest-7.1" },
    staleApprovals: RULES_LATER("the policy setting that resets votes on a push"),
    ...NO_APPROVAL,
    identity: NO_IDENTITY,
    latestRelease: { level: "host", note: "Azure Repos has no releases" },
    mergeQueue: { level: "host", note: "no merge queue" },
    enqueuePullRequest: { level: "host", note: "no merge queue" },
    dequeuePullRequest: { level: "host", note: "no merge queue" },
    codeOwners: { level: "host", note: "no CODEOWNERS file; the automatically included reviewers policy is requiredReviewers", source: "https://learn.microsoft.com/en-us/azure/devops/repos/git/branch-policies?view=azure-devops" },
    queue: { level: "host", note: "no merge queue; auto-complete when the policies pass is chosen per pull request, and the watcher never requests it", source: "https://learn.microsoft.com/en-us/azure/devops/repos/git/branch-policies?view=azure-devops" },
    signedCommits: { level: "host", note: "no commit signature verification (unverified)" },
    upToDate: { level: "host", note: "no policy asks for it; a build policy can expire a build once the target branch moves (unverified)" },
    linearHistory: { level: "emulated", note: "a merge type policy without basic merge or semi-linear merge" },
    commitPattern: { level: "host", note: "no commit message policy (unverified)" },
    branchPattern: { level: "host", note: "no branch name policy (unverified)" },
    pathLimits: RULES_LATER("the repository policies for file size and path length"),
    noDeletion: RULES_LATER("branch security permissions"),
    noForcePush: RULES_LATER("branch security permissions"),
    bypass: { level: "emulated", note: "the permission to bypass policies when completing pull requests, which covers every policy", source: `${AZURE_GIT.replace("/git/", "/security/")}permissions/has-permissions?view=azure-devops-rest-7.1` },
    commitVerifications: { level: "host", note: "no commit signature verification; each commit reads unverified (unverified)" },
    pullRequestLabelEvents: { level: "host", note: "a pull request label keeps no history, as far as the labels API shows (names alone; unverified), so a cap stop is not lifted by its label and a reply resumes no question", source: `${AZURE_GIT}pull-request-labels/list?view=azure-devops-rest-7.1` },
    rateLimits: { level: "emulated", note: "from the rate limit headers of earlier answers" },
    stoppedJobs: { level: "emulated", note: "a job's errors that name no parallel job or no matching agent (unverified); no wait for an agent that ran out, nor who cancelled a job", source: "https://learn.microsoft.com/en-us/azure/devops/pipelines/troubleshooting/troubleshoot-start?view=azure-devops" },
    teamSlug: { level: "emulated", note: "a team's id stands for its slug" },
    stacks: STACKS,
    ...NO_PAGE_READS,
    stackPullRequest: NO_STACK_OP("no stack feature: the target branch of a pull request changes by hand or by the API", "https://learn.microsoft.com/en-us/azure/devops/repos/git/pull-requests?view=azure-devops"),
    mergeStack: NO_STACK_OP("no stack feature", "https://learn.microsoft.com/en-us/azure/devops/repos/git/complete-pull-requests?view=azure-devops")
  } }
};
var noRules = () => ({
  signedCommits: false,
  linearHistory: false,
  mergeMethods: null,
  requiredChecks: [],
  upToDate: false,
  approvals: 0,
  codeOwners: false,
  lastPushApproval: false,
  staleApprovals: false,
  resolvedThreads: false,
  requiredReviewers: [],
  commitPattern: [],
  branchPattern: [],
  pathLimits: { paths: [], extensions: [], maxPathLength: null, maxFileSize: null },
  queue: null,
  noDeletion: false,
  noForcePush: false,
  bypassed: [],
  bypassable: [],
  other: [],
  unread: [],
  bound: []
});
var GITHUB_ISSUE_EVENTS = ["issue.opened", "issue.labeled", "issue.unlabeled", "issue.assigned", "issue.commented", "issue.closed", "issue.reopened", "issue.matched"];
var FORGE_EVENTS = ["issue.opened", "issue.labeled", "issue.unlabeled", "issue.assigned", "issue.commented", "issue.closed", "issue.reopened", "issue.matched"];
var BOARD_EVENTS = [...FORGE_EVENTS, "issue.status-changed"];
var NO_STATUS = { level: "host", note: "issues have no workflow status" };
var GITEA_ISSUE_SUPPORT = {
  "issue.status-changed": NO_STATUS,
  close: { level: "emulated", note: "a duplicate gets the duplicate label and is closed" },
  origins: { level: "emulated", note: "one request per issue" },
  authorBot: { level: "emulated", note: "by the login: one that ends in [bot] and the Actions user" },
  comments: COMMENT_SECOND
};
var ISSUE_PROVIDERS = {
  github: { experimental: false, guarded: true, env: GH_ENV, supportedEvents: GITHUB_ISSUE_EVENTS, support: {
    "issue.status-changed": { ...NO_STATUS, source: "https://docs.github.com/en/rest/issues/issues" }
  } },
  linear: { experimental: true, guarded: true, env: LINEAR_ENV, supportedEvents: BOARD_EVENTS, support: {
    selfHosted: { level: "host", note: "Linear is a cloud service; LINEAR_HOST only moves the API host" },
    authorAccess: { level: "host", note: "its accounts are no repository logins, so an author counts as Team by trustedAuthors alone" }
  } },
  jira: { experimental: true, guarded: true, env: JIRA_ENV, supportedEvents: BOARD_EVENTS, support: {
    createLabel: { level: "emulated", note: "a label exists once an issue carries it" },
    authorAccess: { level: "host", note: "its accounts are no repository logins, so an author counts as Team by trustedAuthors alone" }
  } },
  gitlab: { experimental: true, guarded: true, env: GL_ENV, supportedEvents: BOARD_EVENTS, support: {
    authorBot: { level: "emulated", note: "by the login GitLab gives the bot user of an access token" }
  } },
  gitea: { experimental: true, guarded: true, env: GITEA_ENV, supportedEvents: FORGE_EVENTS, support: GITEA_ISSUE_SUPPORT },
  forgejo: { experimental: true, guarded: true, env: FORGEJO_ENV, supportedEvents: FORGE_EVENTS, support: { ...GITEA_ISSUE_SUPPORT, read: { level: "emulated", note: "no editor is named: an issue changed after its creation, by a label or comment too, counts as edited by an unnamed account with write access to the issues" } } },
  azure: { experimental: true, guarded: true, env: AZURE_ENV, supportedEvents: BOARD_EVENTS, support: {
    createLabel: { level: "emulated", note: "a tag exists once a work item carries it" },
    authorBot: { level: "emulated", note: "by a login that ends in [bot]; a service account reads as a person" }
  } }
};
var UNKNOWN_EDITOR = { author: null, association: "NONE" };

// node_modules/@cedarloom/contracts/src/names.mjs
var ID = /^(?!(?:con|nul|aux|prn|com[1-9]|lpt[1-9])$)[a-z][a-z0-9-]{0,62}[a-z0-9]$/;
var NAME = /^(?:[a-z][a-z0-9-]{0,62}[a-z0-9]|[a-z])$/;
var EXTENSION_PROVIDER = /^(?!(?:con|nul|aux|prn|com[1-9]|lpt[1-9])\/)[a-z][a-z0-9-]{0,62}[a-z0-9]\/(?:[a-z][a-z0-9-]{0,62}[a-z0-9]|[a-z])$/;
function parseExtensionProvider(value) {
  const slash = value.indexOf("/");
  if (slash <= 0 || value.indexOf("/", slash + 1) !== -1) return null;
  const id = value.slice(0, slash);
  const provider = value.slice(slash + 1);
  return ID.test(id) && NAME.test(provider) ? { id, provider } : null;
}
var isExtensionProvider = (value) => typeof value === "string" && parseExtensionProvider(value) !== null;
var UNSAFE_URL = /[\s\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
var SCP_URL = /^[A-Za-z0-9._][A-Za-z0-9._-]*@[A-Za-z0-9][A-Za-z0-9.-]*:[^\s]+$/;
function parseUrl(raw) {
  if (!raw || raw.includes("\\") || UNSAFE_URL.test(raw)) return null;
  if (/^(?:https|ssh|file):\/\//.test(raw)) {
    let parsed;
    try {
      parsed = new URL(raw);
    } catch {
      return null;
    }
    if (parsed.protocol === "https:") {
      if (raw.includes("?") || raw.includes("#") || (raw.slice("https://".length).split("/")[0] ?? "").includes("%")) return null;
      if (!parsed.hostname || parsed.hostname.startsWith("-") || parsed.username || parsed.password) return null;
      return { url: raw, scheme: "https" };
    }
    if (parsed.protocol === "ssh:") {
      if (raw.includes("?") || raw.includes("#") || parsed.search || parsed.hash || parsed.pathname.length <= 1) return null;
      if (!parsed.hostname || parsed.hostname.startsWith("-") || parsed.hostname.includes("%") || parsed.password || parsed.username.startsWith("-") || parsed.username.includes("%")) return null;
      return { url: raw, scheme: "ssh" };
    }
    if (parsed.protocol === "file:") {
      if (parsed.hostname !== "" && parsed.hostname !== "localhost" || parsed.username || parsed.password || parsed.pathname.length <= 1) return null;
      return { url: raw, scheme: "file" };
    }
    return null;
  }
  if (SCP_URL.test(raw) && !raw.includes("::")) return { url: raw, scheme: "ssh" };
  return null;
}
var STATUSES = { repository: REPOSITORY_PROVIDERS, issues: ISSUE_PROVIDERS };
var HOSTED = Object.keys(STATUSES);
var NAMES = { session: PROVIDERS, agent: AGENTS, accounts: ACCOUNTS_PROVIDERS, sandbox: SANDBOXES, repository: Object.keys(REPOSITORY_PROVIDERS), issues: Object.keys(ISSUE_PROVIDERS) };
var names = (capability) => NAMES[capability];
var refusal = (capability, name) => typeof name === "string" && (NAMES[capability].includes(name) || capability === "session" && isExtensionProvider(name)) ? null : `${capability}: must be one of ${NAMES[capability].join(", ")}${capability === "session" ? " or <extension id>/<provider>" : ""}`;
var status = (capability, name) => {
  const found = Object.hasOwn(STATUSES[capability], name) ? STATUSES[capability][name] : void 0;
  if (!found) throw new Error(refusal(capability, name) ?? `${capability}: ${name} is unknown`);
  return found;
};
var originRepository = (url) => gitlabOrigin(url) ?? giteaOrigin(url, "gitea") ?? giteaOrigin(url, "forgejo") ?? azureOrigin(url) ?? githubOrigin(url);
var REPO_NAME = /^(?!.*\.[Gg][Ii][Tt](?:#|$))[A-Za-z0-9_][A-Za-z0-9._-]*(?:\/(?!\.\.?(?:[/#]|$))[A-Za-z0-9._-]+){1,2}$/;
var TRACKER_KEY = new RegExp(`^(?:[A-Za-z0-9][A-Za-z0-9_-]{0,99}|${REPO_NAME.source.slice(1, -1)})$`);

// node_modules/@cedarloom/shared/src/git.mjs
import { accessSync, closeSync, constants, openSync, statSync } from "node:fs";
import { devNull } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
var program = (name, path = process.env["PATH"]) => (path ?? "").split(delimiter).filter((folder) => isAbsolute(folder)).map((folder) => join(folder, process.platform === "win32" ? `${name}.exe` : name)).find((file) => {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
});
var executable = (name) => (process.env["PATH"] ?? "").split(delimiter).filter((folder) => isAbsolute(folder)).map((folder) => join(folder, process.platform === "win32" ? `${name}.exe` : name)).find((path) => {
  try {
    accessSync(path, constants.X_OK);
    return statSync(path).isFile();
  } catch {
    return false;
  }
});
var gitProgram = () => program("git");
var hasTerminal = () => {
  try {
    closeSync(openSync("/dev/tty", "r"));
    return true;
  } catch {
    return false;
  }
};
var RUNS = /^(?:filter\..*|lfs\.(?:extension|customtransfer)\..*|merge\..*\.driver|diff\.external|diff\..*\.(?:textconv|command)|gpg(?:\..*)?\.program|gpg\.ssh\.defaultkeycommand|url\..*\.(?:insteadof|pushinsteadof)|remote\..*\.(?:uploadpack|receivepack|proxy|vcs)|protocol\.(?:.*\.)?allow|http\.(?:.*\.)?(?:proxy|sslverify|sslcainfo|sslcapath|curloptresolve)|(?:fetch|transfer)\.bundleuri|core\.(?:sshcommand|alternaterefscommand|gitproxy|askpass|pager|editor)|sequence\.editor|credential\..*|include(?:if)?\..*)$/is;
function hookFreeGit(project, program2 = gitProgram(), timeout, env = {}) {
  const git = guardedGit(project, program2, timeout, env);
  return (...args) => git("utf8", args, void 0);
}
function guardedGit(project, program2, timeout, env) {
  if (!program2) throw new Error("git is in no absolute folder of PATH");
  const raw = (encoding, args, input, group = false) => sh(project, program2, ["--no-replace-objects", "--no-optional-locks", "-C", project, "-c", `core.hooksPath=${devNull}`, "-c", "core.fsmonitor=false", "-c", "core.commitGraph=false", "-c", "protocol.ext.allow=never", "-c", "submodule.recurse=false", ...args], timeout, { ...env, LC_ALL: "C" }, encoding, input, group);
  const run = (...args) => raw("utf8", args);
  return (encoding, args, input) => {
    let at = 0;
    while (args[at] === "-c") at += 2;
    const command = args[at] ?? "";
    const listed = settings(run("config", "--show-scope", "-z", "--list"));
    if (partialClone(listed)) throw new Error("git config names a promisor remote or a partial clone filter, whose lazy fetch can run a command");
    const runs = [...new Set(listed.filter(([scope, key]) => OWN.includes(scope) && RUNS.test(key)).map(([, key]) => redacted(key)))];
    if (runs.length) throw new Error(`the git config of ${project} sets ${runs.join(", ")}, which can make git run a command or fetch from elsewhere; remove it to go on`);
    const hooks = [...new Set(listed.map(([, key]) => /^hook\.(.+)\.[^.]+$/is.exec(key)?.[1]).filter((name) => name !== void 0))];
    if (hooks.some((name) => name.includes("="))) throw new Error("git config defines a hook whose name holds =, which -c cannot turn off");
    if (command === "status" && run("ls-files", "--stage", "-z").split("\0").some((entry) => entry.startsWith("160000 "))) throw new Error(`${project} holds a submodule, whose own git config git status would use`);
    const call = command === "fetch" ? [...args.slice(0, at + 1), "--no-recurse-submodules", ...args.slice(at + 1)] : args;
    const remote = ["fetch", "ls-remote", "push"].includes(command) && process.platform !== "win32" && !hasTerminal();
    return raw(encoding, [...hooks.flatMap((name) => ["-c", `hook.${name}.enabled=false`]), ...call], input, remote);
  };
}

// node_modules/@cedarloom/contracts/src/trigger-events.mjs
var TERMINAL_OUTCOMES = ["done", "merged", "stopped", "failed", "escalated", "proposals-only", "not-ready"];
var CHAINED_OUTCOMES = TERMINAL_OUTCOMES.filter((o) => o !== "stopped");
var LABELS = { key: "labels", required: false, values: "labels" };
var BRANCHES = { key: "branches", required: false, values: "branches" };
var AUTHORS = { key: "authors", required: false, values: "logins" };
var REVIEW_STATES = ["approved", "changes-requested", "commented"];
var CONCLUSIONS = ["success", "failure", "cancelled", "timed-out", "action-required", "neutral", "skipped", "stale", "startup-failure"];
var TRIGGER_EVENTS = {
  "issue.opened": {
    category: "issues",
    capability: "issues",
    state: false,
    description: "An issue is opened, carrying one of the labels and by one of the authors where they are set.",
    filter: [LABELS, AUTHORS]
  },
  "issue.labeled": {
    category: "issues",
    capability: "issues",
    state: true,
    description: "An issue carries one of the labels: when the label is added, or already when the trigger is switched on.",
    filter: [{ ...LABELS, required: true }]
  },
  "issue.unlabeled": {
    category: "issues",
    capability: "issues",
    state: false,
    description: "One of the labels is removed from an issue.",
    filter: [{ ...LABELS, required: true }]
  },
  "issue.assigned": {
    category: "issues",
    capability: "issues",
    state: false,
    description: "An issue is assigned, to one of the assignees and carrying one of the labels where they are set.",
    filter: [{ key: "assignees", required: false, values: "logins" }, LABELS]
  },
  "issue.commented": {
    category: "issues",
    capability: "issues",
    state: false,
    description: "Someone comments on an issue, one of the authors where they are set.",
    filter: [AUTHORS]
  },
  "issue.closed": {
    category: "issues",
    capability: "issues",
    state: false,
    description: "An issue is closed, carrying one of the labels where they are set.",
    filter: [LABELS]
  },
  "issue.reopened": {
    category: "issues",
    capability: "issues",
    state: false,
    description: "An issue is reopened, carrying one of the labels where they are set.",
    filter: [LABELS]
  },
  "issue.status-changed": {
    category: "issues",
    capability: "issues",
    state: false,
    description: "An issue moves to another status of the tracker's workflow, to one of the statuses where they are set.",
    filter: [{ key: "statuses", required: false, values: "names" }, LABELS]
  },
  "issue.matched": {
    category: "issues",
    capability: "issues",
    state: true,
    description: "An open issue matches the query, in the issue provider's language (GitHub's search syntax, a GitLab filter as JSON, Gitea's search text, Azure Boards' WIQL, Jira's JQL, a Linear IssueFilter as JSON): when it comes to match, or already when the trigger is switched on.",
    filter: [{ key: "query", required: true, values: "query" }]
  },
  "pr.opened": {
    category: "pull-requests",
    capability: "repository",
    state: false,
    description: "A pull request is opened, into one of the branches, carrying one of the labels and by one of the authors where they are set.",
    filter: [BRANCHES, LABELS, AUTHORS]
  },
  "pr.ready": {
    category: "pull-requests",
    capability: "repository",
    state: false,
    description: "A draft pull request is marked ready for review, carrying one of the labels where they are set.",
    filter: [LABELS]
  },
  "pr.review-requested": {
    category: "pull-requests",
    capability: "repository",
    state: false,
    description: "A review is requested on a pull request, from one of the reviewers and carrying one of the labels where they are set.",
    filter: [{ key: "reviewers", required: false, values: "logins" }, LABELS]
  },
  "pr.reviewed": {
    category: "pull-requests",
    capability: "repository",
    state: false,
    description: "A pull request gets a review, into one of the branches and in one of the states where they are set.",
    filter: [BRANCHES, { key: "states", required: false, values: "names", options: REVIEW_STATES }]
  },
  "pr.checks-failed": {
    category: "pull-requests",
    capability: "repository",
    state: true,
    description: "A check of an open pull request's head fails, into one of the branches and carrying one of the labels where they are set.",
    filter: [BRANCHES, LABELS]
  },
  "pr.checks-passed": {
    category: "pull-requests",
    capability: "repository",
    state: true,
    description: "Every check of an open pull request's head passes, into one of the branches and carrying one of the labels where they are set.",
    filter: [BRANCHES, LABELS]
  },
  "pr.conflicted": {
    category: "pull-requests",
    capability: "repository",
    state: true,
    description: "An open pull request's head conflicts with its base, into one of the branches and carrying one of the labels where they are set.",
    filter: [BRANCHES, LABELS]
  },
  "pr.needs-care": {
    category: "pull-requests",
    capability: "watcher",
    state: true,
    shipped: "pull-requests",
    description: "An open pull request the watcher takes care of needs work: a failed check, a merge conflict, commits that break a branch rule, a review text asking for changes or a review bot's open thread.",
    filter: []
  },
  "pr.merged": {
    category: "pull-requests",
    capability: "repository",
    state: false,
    description: "A pull request is merged, into one of the branches and carrying one of the labels where they are set.",
    filter: [BRANCHES, LABELS]
  },
  "pr.closed": {
    category: "pull-requests",
    capability: "repository",
    state: false,
    description: "A pull request is closed without a merge, into one of the branches and carrying one of the labels where they are set.",
    filter: [BRANCHES, LABELS]
  },
  "release.published": {
    category: "releases",
    capability: "repository",
    state: false,
    description: "A release is published.",
    filter: []
  },
  "workflow.completed": {
    category: "ci",
    capability: "repository",
    state: false,
    description: "A CI workflow run completes, of one of the workflows, on one of the branches and with one of the conclusions where they are set.",
    filter: [{ key: "workflows", required: false, values: "names" }, BRANCHES, { key: "conclusions", required: false, values: "names", options: CONCLUSIONS }]
  },
  "branch.pushed": {
    category: "code",
    capability: "repository",
    state: true,
    description: "One of the branches gets a new head commit.",
    filter: [{ ...BRANCHES, required: true }]
  },
  "branch.red": {
    category: "ci",
    capability: "watcher",
    state: true,
    shipped: "red-main",
    description: "A check fails on the default branch's newest commit, and neither a rerun nor an open pull request repairs it.",
    filter: []
  },
  "alert.opened": {
    category: "code",
    capability: "watcher",
    state: true,
    shipped: "alerts",
    description: "A security alert with a patched version is open.",
    filter: []
  },
  "run.ended": {
    category: "runs",
    capability: "watcher",
    state: false,
    description: "A flow run of the repository ends, of one of the templates and with one of the outcomes where they are set: the run it starts follows it, at most 3 runs after the run that started the chain. A stopped run starts none.",
    filter: [{ key: "templates", required: false, values: "names" }, { key: "outcomes", required: false, values: "names", options: CHAINED_OUTCOMES }]
  },
  merges: {
    category: "code",
    capability: "watcher",
    state: false,
    description: "Its count of merges to the default branch comes since the watcher last fired it, bots' merges left out: it fires once, and counts again from there.",
    filter: []
  },
  schedule: {
    category: "schedule",
    capability: "clock",
    state: false,
    description: "A time comes, as at names it: every few hours, every day, on weekdays, on a weekday, every 2 weeks or on a day of the month.",
    filter: []
  }
};
var TRIGGER_KINDS = Object.keys(TRIGGER_EVENTS);
var FILTER_KEYS = [...new Set(Object.values(TRIGGER_EVENTS).flatMap((e) => e.filter).map((f) => f.key))];
var after = (at, since) => Date.parse(at) > Date.parse(since);
var anyOf = (list, names2) => list === void 0 || names2.some((n) => n !== null && list.some((l) => l.toLowerCase() === n.toLowerCase()));

export {
  ACCOUNTS_PROVIDERS,
  pickAccountsProvider,
  NETWORK,
  RUNTIME,
  SANDBOXES,
  CONTAINER_SANDBOXES,
  PROVIDERS,
  escaped,
  printableJson,
  watcherEnv,
  sh,
  REPOSITORY_PROVIDERS,
  noRules,
  ISSUE_PROVIDERS,
  UNKNOWN_EDITOR,
  GITHUB_NAME,
  githubHost,
  onGithub,
  githubOrigin,
  gitlabOrigin,
  giteaOrigin,
  azureOrigin,
  HOST_NAME,
  ID,
  NAME,
  EXTENSION_PROVIDER,
  parseExtensionProvider,
  isExtensionProvider,
  parseUrl,
  HOSTED,
  names,
  refusal,
  status,
  originRepository,
  REPO_NAME,
  TRACKER_KEY,
  program,
  executable,
  gitProgram,
  hookFreeGit,
  TERMINAL_OUTCOMES,
  TRIGGER_EVENTS,
  TRIGGER_KINDS,
  FILTER_KEYS,
  after,
  anyOf
};
