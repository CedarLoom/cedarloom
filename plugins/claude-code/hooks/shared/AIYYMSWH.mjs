import {
  REPOSITORY_VARS
} from "./I3IHVGOD.mjs";
import {
  AGENTS
} from "./P563DZFK.mjs";
import {
  PLUGIN
} from "./M6JZVRGM.mjs";

// node_modules/@cedarloom/shared/src/ranks.mjs
var RISKS = ["low", "medium", "high", "critical"];
var belowHigh = (risk) => RISKS.indexOf(risk) < RISKS.indexOf("high");
var RECHECKS = ["never", "blocking", "always"];
var ANSWERS = ["allow", "notify", "ask"];
var EFFORT_ORDER = ["low", "medium", "high", "xhigh", "max"];
var SIZES = ["S", "M", "L"];
var AUTONOMY = ["none", "low", "medium", "high", "full"];
var ASKS_FROM = { none: "low", low: "medium", medium: "high", high: "critical", full: null };
var PROJECT_LEVELS = AUTONOMY.filter((l) => l !== "full");
var rankOf = (value, list) => list.indexOf(value);

// node_modules/@cedarloom/shared/src/repository.mjs
var sameRepo = (a, b) => a?.toLowerCase() === b?.toLowerCase();

// node_modules/@cedarloom/shared/src/run-files.mjs
var POINT_FILES = ".cedarloom/points";
var GATE_LOG = ".cedarloom/gate.log";
var GATE_RUN = ".cedarloom/gate.run";
var TRIGGER_NAME = /^[a-z][a-z0-9-]{0,62}[a-z0-9]$/;
var isPosInt = (v) => typeof v === "number" && Number.isSafeInteger(v) && v >= 1;
var MAX_FILED = 10;
function checkFiled(value) {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_FILED || !value.every(isPosInt) || new Set(value).size !== value.length) throw new Error(`filed must list 1 to ${MAX_FILED} different issue numbers`);
}

// node_modules/@cedarloom/contracts/src/accounts.mjs
var ACCOUNTS_PROVIDERS = ["signed-in"];
var pickAccountsProvider = (agent, configured = {}) => (Object.hasOwn(configured, agent) ? configured[agent] : void 0) ?? "signed-in";

// node_modules/@cedarloom/contracts/src/sandbox.mjs
var NETWORK = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;
var RUNTIME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;
var SANDBOXES = ["none", "srt", "podman", "docker"];
var CONTAINER_SANDBOXES = ["podman", "docker"];
var experimentalRuntime = (sandbox, runtime) => !(sandbox === "docker" && runtime === "runsc");

// node_modules/@cedarloom/contracts/src/session.mjs
var PROVIDERS = ["plain", "terminal", "orca"];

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
var GITLAB_NAME = /^(?!.*\.(git|atom)(\/|$))[A-Za-z0-9_][A-Za-z0-9_.-]*(?:\/[A-Za-z0-9_][A-Za-z0-9_.-]*){1,20}$/;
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
var RULES_LATER = (note) => ({ level: "unbuilt", note });
var NO_IDENTITY = RULES_LATER("the token's rights and the account's signing keys");
var NO_SETTINGS = { level: "host", note: "none of the settings doctor compares is read here" };
var STATUS_ALONE = { level: "emulated", note: "a commit status' description and link: the host has no check with a summary, text or annotations" };
var NO_STACK_OP = (note, source) => ({ level: "host", note, source });
var NO_STACKS = (source) => ({
  stacks: { level: "emulated", note: "sequential pull requests: the next part starts once the one below merged" },
  mergeStack: NO_STACK_OP("no stack feature", source),
  stackBelow: NO_STACK_OP("no stack feature", source)
});
var NO_PAGE_READS = {
  pageReads: { level: "none", note: "the commands that show its data make each call alone" },
  projectFacts: { level: "none", note: "the Projects page shows them of GitHub alone" }
};
var NO_ALERT_TOOL = { level: "host", note: "its alerts, as read, name no patched version, so no fix run waits for a tool that opens one" };
var GITEA_REPOSITORY_SUPPORT = (api) => ({
  checkDetails: STATUS_ALONE,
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
  rateLimits: { level: "host", note: "no rate limit endpoint; after a 429 each call to the host fails at once until its `Retry-After` has passed, a minute without one" },
  stoppedJobs: { level: "host", note: "a job no runner took ends cancelled, as one a person cancelled does, and the API gives no reason", source: api },
  previewUrl: { level: "host", note: "no deployment API", source: api },
  alerts: { level: "host", note: "no security alert API", source: api },
  alertTool: { level: "host", note: "no security alert API", source: api },
  alertUpdates: { level: "host", note: "no security alert API", source: api },
  ...NO_STACKS(api)
});
var WIP_TITLE = { level: "emulated", note: "the title prefix `WIP:`; a server whose own prefixes lack it refuses" };
var APPROVES_ON_GITHUB = { level: "none", note: "the watcher approves on GitHub alone, where a GitHub App opens the pull request" };
var NO_APPROVAL = { approvePullRequest: APPROVES_ON_GITHUB, dismissApprovals: APPROVES_ON_GITHUB };
var ONE_COMMENT = { level: "emulated", note: "one comment holds the review's text and its line comments" };
var PAID = { level: "native", note: "paid plans, not tested" };
var REPOSITORY_PROVIDERS = {
  github: { experimental: false, guarded: true, env: GH_ENV, supportedEvents: REPOSITORY_EVENTS, support: {
    ruleOffer: { level: "emulated", note: "an environment's branches, the organization's issue deletion and a ruleset's bypass list are left to the owner" },
    identity: { level: "emulated", note: "GitHub does not say whether a fine-grained or app token may push" },
    bypass: { level: "emulated", note: "a ruleset's bypass list; classic branch protection's admin exemption is not named" },
    mergeMethods: { level: "emulated", note: "a ruleset's allowed merge methods; the repository's merge settings are not read" }
  } },
  gitlab: { experimental: false, guarded: true, env: GL_ENV, supportedEvents: REPOSITORY_EVENTS, support: {
    enqueuePullRequest: PAID,
    dequeuePullRequest: PAID,
    queue: PAID,
    alerts: PAID,
    signedCommits: PAID,
    approvals: PAID,
    codeOwners: PAID,
    requiredReviewers: PAID,
    commitPattern: PAID,
    branchPattern: PAID,
    checkDetails: STATUS_ALONE,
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
  gitea: { experimental: false, guarded: true, env: GITEA_ENV, supportedEvents: REPOSITORY_EVENTS, support: {
    ...GITEA_REPOSITORY_SUPPORT(GITEA_API),
    comparedFiles: { level: "emulated", note: "read from the raw diff of the comparison", source: GITEA_API },
    pullRequestComments: COMMENT_SECOND,
    reviewComments: COMMENT_SECOND,
    reviews: COMMENT_SECOND,
    reviewPullRequest: ONE_COMMENT,
    setPullRequestDraft: WIP_TITLE,
    enqueuePullRequest: { level: "unbuilt", note: "Gitea 29.0 adds a merge queue API", source: GITEA_API },
    dequeuePullRequest: { level: "unbuilt", note: "Gitea 29.0 adds a merge queue API", source: GITEA_API },
    mergeQueue: { level: "unbuilt", note: "Gitea 29.0 adds a merge queue API", source: GITEA_API },
    ...NO_PAGE_READS,
    stackPullRequest: NO_STACK_OP("no stack feature: once a branch is deleted, the server retargets the pull requests on it to the default branch or closes them, by its setting `RETARGET_CHILDREN_ON_MERGE`, which the API does not show", GITEA_RETARGET)
  } },
  forgejo: { experimental: false, guarded: true, env: FORGEJO_ENV, supportedEvents: REPOSITORY_EVENTS, support: {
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
    stackPullRequest: NO_STACK_OP("no stack feature: a merge that deletes its branch retargets the pull requests on it only where the server sets `RETARGET_CHILDREN_ON_MERGE`, which the API does not show", FORGEJO_RETARGET)
  } },
  azure: { experimental: true, guarded: true, env: AZURE_ENV, supportedEvents: AZURE_EVENTS, support: {
    checkDetails: { level: "emulated", note: "a commit status' description and link; a status set on the pull request alone gives none" },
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
    previewUrl: { level: "host", note: "a deployment record of an environment names no address (unverified)" },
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
    ...NO_STACKS("https://learn.microsoft.com/en-us/azure/devops/repos/git/complete-pull-requests?view=azure-devops"),
    ...NO_PAGE_READS,
    stackPullRequest: NO_STACK_OP("no stack feature: the target branch of a pull request changes by hand or by the API", "https://learn.microsoft.com/en-us/azure/devops/repos/git/pull-requests?view=azure-devops")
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
    "issue.status-changed": { ...NO_STATUS, source: "https://docs.github.com/en/rest/issues/issues" },
    picture: { level: "emulated", note: "by the signed link GitHub renders for an upload, where it gives one: Enterprise Server may not (unverified)", source: "https://docs.github.com/en/rest/markdown/markdown" }
  } },
  linear: { experimental: true, guarded: true, env: LINEAR_ENV, supportedEvents: BOARD_EVENTS, support: {
    selfHosted: { level: "host", note: "Linear is a cloud service; LINEAR_HOST only moves the API host" },
    authorAccess: { level: "host", note: "its accounts are no repository logins, so an author counts as Team by trustedAuthors alone" }
  } },
  jira: { experimental: true, guarded: true, env: JIRA_ENV, supportedEvents: BOARD_EVENTS, support: {
    createLabel: { level: "emulated", note: "a label exists once an issue carries it" },
    picture: { level: "unbuilt", note: "the text CedarLoom reads leaves a file of the issue out, so the worker's brief does not name it" },
    authorAccess: { level: "host", note: "its accounts are no repository logins, so an author counts as Team by trustedAuthors alone" }
  } },
  gitlab: { experimental: false, guarded: true, env: GL_ENV, supportedEvents: BOARD_EVENTS, support: {
    blockers: PAID,
    blocking: PAID,
    addBlocker: PAID,
    removeBlocker: PAID,
    authorBot: { level: "emulated", note: "by the login GitLab gives the bot user of an access token" }
  } },
  gitea: { experimental: false, guarded: true, env: GITEA_ENV, supportedEvents: FORGE_EVENTS, support: GITEA_ISSUE_SUPPORT },
  forgejo: { experimental: false, guarded: true, env: FORGEJO_ENV, supportedEvents: FORGE_EVENTS, support: { ...GITEA_ISSUE_SUPPORT, read: { level: "emulated", note: "no editor is named: an issue changed after its creation, by a label or comment too, counts as edited by an unnamed account with write access to the issues" } } },
  azure: { experimental: true, guarded: true, env: AZURE_ENV, supportedEvents: BOARD_EVENTS, support: {
    createLabel: { level: "emulated", note: "a tag exists once a work item carries it" },
    authorBot: { level: "emulated", note: "by a login that ends in [bot]; a service account reads as a person" }
  } }
};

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
function sourceKey(url) {
  let end = url.length;
  while (url[end - 1] === "/") end--;
  const s = url.slice(0, end).replace(/\.git$/, "");
  const github = /^(?:https:\/\/|ssh:\/\/git@|git@)github\.com[/:]([^/]+\/[^/]+)$/i.exec(s);
  if (github) return `github:${github[1].toLowerCase()}`;
  return s.replace(/^(?:[a-z]+:\/\/[^/]*|[^/:@]+@[^/:]+:)/i, (host) => host.toLowerCase());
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
var ORIGINS = {
  gitlab: gitlabOrigin,
  gitea: (url) => giteaOrigin(url, "gitea"),
  forgejo: (url) => giteaOrigin(url, "forgejo"),
  azure: azureOrigin,
  github: githubOrigin
};
function originOf(url) {
  for (const [provider, rule] of Object.entries(ORIGINS)) {
    const repo = rule(url);
    if (repo) return { provider, repo };
  }
  return void 0;
}
var originRepository = (url) => originOf(url)?.repo;
var REPO_NAME = /^(?!.*\.[Gg][Ii][Tt](?:#|$))[A-Za-z0-9_][A-Za-z0-9._-]*(?:\/(?!\.\.?(?:[/#]|$))[A-Za-z0-9._-]+){1,20}$/;
var TRACKER_KEY = new RegExp(`^(?:[A-Za-z0-9][A-Za-z0-9_-]{0,99}|${REPO_NAME.source.slice(1, -1)})$`);

// node_modules/@cedarloom/shared/src/fold.mjs
var fold = (text) => text.normalize("NFKC").toLowerCase().toUpperCase().toLowerCase();
var diskFold = (path) => process.platform === "linux" ? path : fold(path);

// node_modules/@cedarloom/config/src/gates.mjs
var GATE_FIELDS = ["review", "fixRounds", "recheck", "spec", "securityReview"];
var STARTS = [...RISKS, "never"];
var BELOW = RECHECKS.filter((r) => r !== "always");
var GATE_KEYS = ["review", "recheck", "spec", "securityReview", "fixRounds", "criticalFixRounds"];
var startsAt = (start, risk) => rankOf(risk, STARTS) >= rankOf(start, STARTS);
var gateOf = ({ review, recheck, spec, securityReview, fixRounds, criticalFixRounds }, risk) => ({
  review: startsAt(review, risk) ? 1 : 0,
  fixRounds: risk === "critical" ? criticalFixRounds : fixRounds,
  recheck: startsAt(recheck.from, risk) ? "always" : recheck.below,
  spec: startsAt(spec, risk),
  securityReview: startsAt(securityReview, risk)
});
var gatesByRisk = (gates) => Object.fromEntries(RISKS.map((risk) => [risk, gateOf(gates, risk)]));
var GATES = { review: "low", recheck: { from: "critical", below: "blocking" }, spec: "critical", securityReview: "critical", fixRounds: 1, criticalFixRounds: 2 };

// node_modules/@cedarloom/config/src/review-choice.mjs
var REVIEW_CHOICES = [...RISKS, "never"];
var DEFAULT_FLOW = "builtin/implement";

// node_modules/@cedarloom/config/src/flow-gates.mjs
function labelRisk(labels, prefixes) {
  const named = (name) => labels.some((label) => prefixes.some((prefix) => fold(label) === fold(`${prefix}:${name}`)));
  return RISKS.findLast(named) ?? null;
}
var BATCH_RISKS = ["low", "medium", "high"];
var FLOW = {
  followUps: 2,
  recheckShare: 0.25,
  reviewCommand: false,
  growth: { percent: 50, lines: 100 },
  conflictFollowUps: 3,
  gates: gatesByRisk(GATES),
  points: { ready: { before: [] }, gate: { before: [] }, followUp: { conflict: null, redCi: [], redCiFix: [], conflictFix: [] }, merge: { before: [] }, review: { before: [], findings: [] }, pr: { before: [] } },
  default: DEFAULT_FLOW,
  select: [],
  triggers: {},
  batch: { enabled: false, flow: { low: DEFAULT_FLOW, medium: DEFAULT_FLOW, high: DEFAULT_FLOW }, issues: 5, softFiles: 80, hardFiles: 100 }
};
var FLOW_RANGES = {
  review: [0, 1],
  fixRounds: [0, 5],
  followUps: [0, 10],
  growthPercent: [0, 1e3],
  growthLines: [0, 1e4],
  batchIssues: [2, 20],
  batchFiles: [1, 1e3],
  loopRounds: [1, 10]
};

// node_modules/@cedarloom/config/src/flow-steps.mjs
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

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

// node_modules/@cedarloom/config/src/flow-steps.mjs
var ownUrl = import.meta.url.slice(0, import.meta.url.lastIndexOf("/hooks/") + 1) + "node_modules/@cedarloom/config/src/flow-steps.mjs";
var MONITOR_ROLES = ["judge", "improve", "analyze", "triage"];
var MODEL_ROLES = ["build", "review", "verify", "light", ...MONITOR_ROLES];
var BRANCH_OUTCOMES = [...TERMINAL_OUTCOMES, "findings"];
var NO_ARGS = (args) => args.length === 0 ? null : "does not accept custom args";
var PROPOSALS_LIST_STATUSES = /* @__PURE__ */ new Set(["open", "filed", "dismissed", "all"]);
var PROPOSALS_LIST_ORIGINS = /* @__PURE__ */ new Set(["backlog", "kaizen"]);
function validateProposalsListArgs(args) {
  let values;
  try {
    ({ values } = parseArgs({ args: [...args], options: { json: { type: "boolean" }, status: { type: "string" }, origin: { type: "string" } } }));
  } catch (e) {
    return `disallowed args: ${e.message}`;
  }
  if (values.status !== void 0 && !PROPOSALS_LIST_STATUSES.has(values.status)) return "invalid --status value";
  if (values.origin !== void 0 && !PROPOSALS_LIST_ORIGINS.has(values.origin)) return "invalid --origin value";
  return null;
}
var BACKLOG = fileURLToPath(new URL("../../watcher/src/backlog.mjs", ownUrl));
var PROPOSALS = fileURLToPath(new URL("../../watcher/src/proposals.mjs", ownUrl));
var MISHAP_DATA = fileURLToPath(new URL("../../watcher/src/mishap-data.mjs", ownUrl));
var STATIC_SCRIPTS = Object.freeze({
  "risk-classes": Object.freeze({ scriptPath: join(PLUGIN, "skills/workflow/scripts/risk-classes.mjs"), fixedArgs: Object.freeze([]), requiredWriteAccess: "read-only", watcherSafe: true, validateArgs: NO_ARGS, context: null, exits: Object.freeze({ 0: "ok" }) }),
  "ready-check": Object.freeze({ scriptPath: join(PLUGIN, "skills/workflow/scripts/text.mjs"), fixedArgs: Object.freeze(["ready"]), requiredWriteAccess: "read-only", watcherSafe: false, validateArgs: NO_ARGS, context: "issue-body", exits: Object.freeze({ 0: "ok", 1: "rejected" }) }),
  "stale-check": Object.freeze({ scriptPath: join(PLUGIN, "skills/workflow/scripts/stale.mjs"), fixedArgs: Object.freeze([]), requiredWriteAccess: "read-only", watcherSafe: false, validateArgs: NO_ARGS, context: "issue", exits: Object.freeze({ 0: "ok", 1: "rejected" }) }),
  "behavior-free": Object.freeze({ scriptPath: join(PLUGIN, "skills/workflow/scripts/behavior-free.mjs"), fixedArgs: Object.freeze([]), requiredWriteAccess: "read-only", watcherSafe: false, validateArgs: NO_ARGS, context: "base", exits: Object.freeze({ 0: "approved", 1: "ok" }) }),
  "wait-checks": Object.freeze({ scriptPath: join(PLUGIN, "skills/workflow/scripts/wait-checks.mjs"), fixedArgs: Object.freeze([]), requiredWriteAccess: "read-only", watcherSafe: true, validateArgs: NO_ARGS, context: "pr", exits: Object.freeze({ 0: "approved", 1: "rejected" }) }),
  "threads-list": Object.freeze({ scriptPath: join(PLUGIN, "skills/workflow/scripts/threads.mjs"), fixedArgs: Object.freeze(["list"]), requiredWriteAccess: "read-only", watcherSafe: true, validateArgs: NO_ARGS, context: "pr", exits: Object.freeze({ 0: "ok" }) }),
  "review-prep": Object.freeze({ scriptPath: join(PLUGIN, "skills/workflow/scripts/review.mjs"), fixedArgs: Object.freeze(["run"]), requiredWriteAccess: "read-only", watcherSafe: false, validateArgs: NO_ARGS, context: "agent-output", exits: Object.freeze({ 0: "ok" }) }),
  "backlog-fetch": Object.freeze({ scriptPath: BACKLOG, fixedArgs: Object.freeze(["fetch"]), requiredWriteAccess: "workspace", watcherSafe: false, validateArgs: NO_ARGS, context: "repo", exits: Object.freeze({ 0: "ok" }) }),
  "backlog-propose": Object.freeze({ scriptPath: BACKLOG, fixedArgs: Object.freeze(["propose"]), requiredWriteAccess: "read-only", watcherSafe: false, validateArgs: NO_ARGS, context: "agent-output", exits: Object.freeze({ 0: "ok" }) }),
  // Sets the risk and priority labels the run's ticket lacks, and asks its owner where the text is too thin to build from; in a run of no
  // ticket, those of the repository's open tickets, asking nothing.
  triage: Object.freeze({ scriptPath: null, fixedArgs: Object.freeze([]), requiredWriteAccess: "read-only", watcherSafe: false, validateArgs: NO_ARGS, context: null, exits: Object.freeze({ 0: "ok" }) }),
  // Writes the ticket of the run's shared draft to the tracker: rejected where someone changed the ticket since the run read it.
  "write-ticket": Object.freeze({ scriptPath: null, fixedArgs: Object.freeze([]), requiredWriteAccess: "read-only", watcherSafe: false, validateArgs: NO_ARGS, context: "issue", exits: Object.freeze({ 0: "ok", 1: "rejected" }) }),
  // This machine's mishap causes no decision or open issue of the repository covers, with its measures: rejected where none is left.
  "mishap-data": Object.freeze({ scriptPath: MISHAP_DATA, fixedArgs: Object.freeze([]), requiredWriteAccess: "read-only", watcherSafe: false, validateArgs: NO_ARGS, context: "repo", exits: Object.freeze({ 0: "ok", 3: "rejected" }) }),
  "proposals-list": Object.freeze({ scriptPath: PROPOSALS, fixedArgs: Object.freeze(["list"]), requiredWriteAccess: "read-only", watcherSafe: true, validateArgs: validateProposalsListArgs, context: null, exits: Object.freeze({ 0: "ok" }) })
});
var STATIC_SCRIPT_IDS = Object.freeze(Object.keys(STATIC_SCRIPTS));
var PROGRAM = /^[A-Za-z0-9_][A-Za-z0-9._+-]{0,99}$/;
var BUILTIN_TEMPLATES = ["builtin/implement-review", "builtin/implement", "builtin/refine", "builtin/shape"];
var TEMPLATE_ID = /^(?:[a-z][a-z0-9-]{0,62}[a-z0-9]\/)?[a-z][a-z0-9-]{0,62}[a-z0-9]$/;
var extensionOf = (name) => name.includes("/") && !name.startsWith("builtin/") ? name.slice(0, name.indexOf("/")) : null;
var STEP_ID = /^[a-z][a-z0-9-]{0,63}$/;

// node_modules/@cedarloom/config/src/flow-points.mjs
var POINT_STEP_KINDS = ["run", "container", "ext"];
var MAX_STEPS = 5;
var EVERY = ["user", "owner", "local", "project"];
var OWNERS = ["user", "owner", "local"];
var POINTS = {
  "ready.before": { runner: "the watcher, before a ready issue's worker starts", kinds: { run: OWNERS, ext: EVERY }, effects: "a hold", timeout: 30, fails: "closed" },
  "gate.before": { runner: "gate.mjs, before the gate command", kinds: { run: EVERY }, effects: "a failed gate; files it rewrites are named to be committed", timeout: 300, fails: "closed" },
  "review.before": { runner: "review.mjs, before the reviewers", kinds: { run: EVERY, ext: EVERY }, effects: "context for the reviewers", timeout: 300, fails: "open, closed at critical" },
  "review.findings": { runner: "review.mjs findings, after the reviewers", kinds: { run: EVERY, ext: EVERY }, effects: "raised finding severities", timeout: 300, fails: "open, closed at critical" },
  "pr.before": { runner: "gate.mjs, after the gate passed", kinds: { run: EVERY, ext: EVERY }, effects: "a failed gate, so the session opens no pull request", timeout: 300, fails: "closed" },
  "followUp.redCi": { runner: "the watcher, before a follow-up on red checks starts", kinds: { run: OWNERS, ext: EVERY }, effects: "context for the follow-up", timeout: 30, fails: "open" },
  "followUp.redCiFix": { runner: "the watcher, in place of a follow-up on red checks alone", kinds: { run: OWNERS }, effects: "changed files, committed and pushed once each step passed", timeout: 600, fails: "open" },
  "followUp.conflictFix": { runner: "the watcher, in place of a follow-up on a conflict in generated files only", kinds: { run: OWNERS }, effects: "regenerated generated files, pushed once each step passed", timeout: 600, fails: "open" },
  "followUp.conflict": { runner: "the watcher, in the dev container of a conflict in generated files only", kinds: { container: ["project"] }, effects: "regenerated generated files, pushed once its gate passes", timeout: 1800, fails: "open" },
  "merge.before": { runner: "the watcher, after the built-in merge checks", kinds: { run: OWNERS, ext: EVERY }, effects: "a hold", timeout: 30, fails: "closed, atNever per step" }
};
var POINT_NAMES = Object.keys(POINTS);
var AT_NEVER = ["hold", "merge"];

// node_modules/@cedarloom/config/src/flow-outcomes.mjs
var TRANSITION_OUTCOMES = ["ok", "fail", "findings", "approved", "rejected", "escalated", "retry"];

// node_modules/@cedarloom/config/src/flow-schema.mjs
var RISK_KEY_SET = new Set(RISKS);
var TRANSITION_SET = new Set(TRANSITION_OUTCOMES);

// node_modules/@cedarloom/config/src/flow-templates.mjs
import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readSync, realpathSync, unlinkSync } from "node:fs";
import { basename, dirname, isAbsolute, join as join2, relative, resolve, sep } from "node:path";
var MAX_FLOW_BYTES = 256 * 1024;
var MAX_INSTRUCTION_BYTES = 64 * 1024;
var MAX_INSTRUCTIONS_BYTES = 512 * 1024;
var NOFOLLOW = constants.O_NOFOLLOW ?? 0;
var NONBLOCK = constants.O_NONBLOCK ?? 0;
var UTF8_DECODER = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

// node_modules/@cedarloom/contracts/src/owner-paths.mjs
var OWNER_KIND_NAMES = ["ciPaths", "hookPaths", "gatePaths", "trustPaths", "providerPaths", "supplyChainPaths"];
var OWNER_KINDS = {
  // What runs in CI with its secrets: the workflows and actions of every host, Copilot's custom agents (whose MCP servers run there) and the pipeline files.
  ciPaths: { paths: [".github/workflows", ".github/actions", ".github/agents", ".gitlab-ci.yml", ".gitlab", ".gitea/workflows", ".gitea/actions", ".forgejo/workflows", ".forgejo/actions", "azure-pipelines.yml", "azure-pipelines.yaml", ".azuredevops"], names: [], containers: false },
  // What runs commands on the host or steers a session: orca.yaml, agent settings, skills and subagents (hooks and shell lines in their front matter), OpenCode's plugins and config, Copilot CLI's hooks, settings, MCP and language servers, extensions and skills, Gemini CLI's settings, Antigravity's hooks, MCP servers, editor tasks, git hooks, dev containers and container files, at any depth.
  hookPaths: { paths: ["orca.yaml", ".github/hooks", ".github/copilot", ".github/mcp.json", ".github/lsp.json", ".github/extensions", ".github/skills"], names: [".claude", ".copilot", ".opencode", "opencode.json", "opencode.jsonc", ".gemini", ".agents", ".mcp.json", ".codex", ".cursor", ".vscode", ".husky", ".githooks", ".pre-commit-config.yaml", ".devcontainer", ".devcontainer.json"], containers: true },
  // The code of a merge gate and a guard, which a repository that holds one lists itself: CedarLoom's own files are in its cedarloom.json, as those of the kinds below are.
  gatePaths: { paths: [], names: [], containers: false },
  // What decides access and the config: rulesets, the settings, CODEOWNERS in every place the hosts read it, cedarloom.json, and .cedarloom, which holds a worker's result file.
  trustPaths: { paths: [".github/rulesets", ".github/settings.yml", ".github/CODEOWNERS", ".gitlab/CODEOWNERS", ".gitea/CODEOWNERS", ".forgejo/CODEOWNERS", "CODEOWNERS", "docs/CODEOWNERS", "cedarloom.json"], names: [".cedarloom"], containers: false },
  // The providers that decide trust: which code reads a merge's checks and reviews, runs the merge or routes API keys. A repository lists its own.
  providerPaths: { paths: [], names: [], containers: false },
  // What changes what is installed or merged without a person: update and merge bots, and release-please's manifest (which every release pull request changes).
  supplyChainPaths: { paths: [".github/renovate.json", ".github/renovate.json5", ".github/renovate.jsonc", ".github/mergify.yml", ".github/mergify.yaml", ".github/.kodiak.toml", "renovate.json", "renovate.jsonc", "renovate.json5", ".renovaterc", ".renovaterc.json", ".renovaterc.jsonc", ".renovaterc.json5", ".mergify.yml", ".mergify.yaml", ".mergify", ".kodiak.toml", ".release-please-manifest.json"], names: [], containers: false }
};

// node_modules/@cedarloom/contracts/src/tracker-rules.mjs
var BRANCH_RULE_NAMES = ["signedCommits", "linearHistory", "mergeMethods", "requiredChecks", "upToDate", "approvals", "codeOwners", "lastPushApproval", "resolvedThreads", "requiredReviewers", "commitPattern", "branchPattern", "pathLimits"];
var either = (a, b) => a || b;
var least = (a, b) => a === null ? b : b === null ? a : Math.min(a, b);
var union = (a, b) => [...new Map([...a, ...b].map((item) => [JSON.stringify(item), item])).values()];
var JOIN = {
  signedCommits: either,
  linearHistory: either,
  upToDate: either,
  codeOwners: either,
  lastPushApproval: either,
  resolvedThreads: either,
  mergeMethods: (a, b) => a === null ? b : b === null ? a : a.filter((m) => b.includes(m)),
  approvals: Math.max,
  requiredChecks: union,
  requiredReviewers: union,
  commitPattern: union,
  branchPattern: union,
  pathLimits: (a, b) => ({ paths: union(a.paths, b.paths), extensions: union(a.extensions, b.extensions), maxPathLength: least(a.maxPathLength, b.maxPathLength), maxFileSize: least(a.maxFileSize, b.maxFileSize) })
};
var joinedAt = (name, a, b) => {
  const x = a[name], y = b[name];
  return x === void 0 && y === void 0 ? {} : { [name]: x === void 0 ? y : y === void 0 ? x : JOIN[name](x, y) };
};
var joined = (a, b) => Object.assign({}, ...BRANCH_RULE_NAMES.map((name) => joinedAt(name, a, b)));
var SPACES = "\\t\\n\\f\\r\\x20";
function rulePattern(pattern) {
  const flags = /^\(\?([ims]+)\)/.exec(pattern)?.[1] ?? "";
  const body = pattern.slice(flags ? flags.length + 3 : 0);
  if (/\(\?[a-zA-Z-]+:/.test(body)) return null;
  let open = -1, differs = false;
  const source = body.replace(/\\[^]|[^]/g, (t, at) => {
    if (/^\\[!-/:-@[-`{-~]$/.test(t)) return `\\x${t.charCodeAt(1).toString(16)}`;
    if (open >= 0) {
      if (t === "]") {
        if (at === open + 1 || at === open + 2 && body[open + 1] === "^") differs = true;
        open = -1;
      }
      if (t !== "\\s" && t !== "\\S") return t;
      if (t === "\\S" || body[at - 1] === "-" || body[at + 2] === "-") differs = true;
      return SPACES;
    }
    switch (t) {
      case "[":
        open = at;
        return t;
      case "\\s":
        return `[${SPACES}]`;
      case "\\S":
        return `[^${SPACES}]`;
      case ".":
        return flags.includes("s") ? "[^]" : "[^\\n]";
      case "^":
        return flags.includes("m") ? "(?<![^\\n])" : t;
      case "$":
        return flags.includes("m") ? "(?![^\\n])" : t;
      default:
        return t;
    }
  });
  if (differs) return null;
  try {
    return new RegExp(source, flags.includes("i") ? "iu" : "u");
  } catch {
    return null;
  }
}

export {
  RISKS,
  belowHigh,
  ANSWERS,
  EFFORT_ORDER,
  SIZES,
  AUTONOMY,
  ASKS_FROM,
  PROJECT_LEVELS,
  rankOf,
  sameRepo,
  ACCOUNTS_PROVIDERS,
  pickAccountsProvider,
  NETWORK,
  RUNTIME,
  SANDBOXES,
  CONTAINER_SANDBOXES,
  experimentalRuntime,
  PROVIDERS,
  REPOSITORY_PROVIDERS,
  noRules,
  ISSUE_PROVIDERS,
  GITHUB_NAME,
  githubHost,
  onGithub,
  githubOrigin,
  HOST_NAME,
  ID,
  NAME,
  EXTENSION_PROVIDER,
  isExtensionProvider,
  parseUrl,
  sourceKey,
  HOSTED,
  names,
  refusal,
  status,
  originOf,
  originRepository,
  REPO_NAME,
  TRACKER_KEY,
  fold,
  diskFold,
  GATE_FIELDS,
  STARTS,
  BELOW,
  GATE_KEYS,
  gatesByRisk,
  GATES,
  labelRisk,
  BATCH_RISKS,
  FLOW,
  FLOW_RANGES,
  TRIGGER_EVENTS,
  TRIGGER_KINDS,
  FILTER_KEYS,
  MONITOR_ROLES,
  MODEL_ROLES,
  PROGRAM,
  BUILTIN_TEMPLATES,
  TEMPLATE_ID,
  extensionOf,
  STEP_ID,
  POINT_STEP_KINDS,
  MAX_STEPS,
  POINTS,
  POINT_NAMES,
  AT_NEVER,
  OWNER_KIND_NAMES,
  OWNER_KINDS,
  BRANCH_RULE_NAMES,
  joined,
  rulePattern,
  POINT_FILES,
  GATE_LOG,
  GATE_RUN,
  TRIGGER_NAME,
  checkFiled
};
