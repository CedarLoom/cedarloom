import { gitProgram, hookFreeGit } from "../../../core/git.mjs";
import { AGENT_LINE } from "../../../core/thread.mjs";
import { after } from "../../../core/trigger-events.mjs";
import { httpError, httpRunner, isNotFound, json, nextLink, text as httpText } from "../http.mjs";
import { mayBeNamed, noRules } from "../contract.mjs";
import { PER_POLL, repositoryEvents } from "../repository-events.mjs";
const threadKey = (c) => `${c.path ?? ""}\0${c.original_position ?? c.position ?? 0}\0${c.diff_hunk ?? ""}`;
const REPO_PART = /^(?!\.\.?$)[A-Za-z0-9._-]+$/;
const POSITIVE_INT = /^[1-9]\d*$/;
const COMMIT_SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i;
const THREAD_ID = /^(gitea|forgejo):([A-Za-z0-9._-]+\/[A-Za-z0-9._-]+)#([1-9]\d*)$/;
function safeSegment(value, kind) {
  if (!value || value === "." || value === ".." || value.includes("/") || /[\0\r\n]/.test(value)) {
    throw new Error(`Invalid ${kind}: ${value}`);
  }
  return encodeURIComponent(value);
}
function safePath(value, kind, allowEmpty = false) {
  const parts = value.split("/").filter((p, i, arr) => !(p === "" && (i === 0 || i === arr.length - 1)));
  if (!parts.length) {
    if (allowEmpty) return "";
    throw new Error(`Invalid ${kind}: ${value}`);
  }
  return parts.map((p) => safeSegment(p, kind)).join("/");
}
function safeCompareRef(value, kind) {
  if (value.includes("...")) throw new Error(`Invalid ${kind}: ${value}`);
  return safePath(value, kind);
}
function safeTreeRef(value, kind) {
  safePath(value, kind);
  return encodeURIComponent(value);
}
const hostConfig = (flavor) => ({
  hostVar: flavor === "forgejo" ? "FORGEJO_HOST" : "GITEA_HOST",
  tokenVar: flavor === "forgejo" ? "FORGEJO_TOKEN" : "GITEA_TOKEN",
  defaultHost: flavor === "forgejo" ? "https://codeberg.org" : "https://gitea.com"
});
function baseUrl(flavor) {
  const { hostVar, defaultHost } = hostConfig(flavor);
  const raw = (process.env[hostVar] || defaultHost).trim().replace(/\/+$/, "");
  const url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  const pathname = url.pathname.replace(/\/+$/, "");
  url.pathname = pathname || "/";
  return { url, base: `${url.origin}${pathname}` };
}
function repoPath(repo) {
  const parts = repo.split("/");
  if (parts.length !== 2 || !REPO_PART.test(parts[0] ?? "") || !REPO_PART.test(parts[1] ?? "")) {
    throw new Error(`Invalid Gitea/Forgejo repository: ${repo}`);
  }
  return `${encodeURIComponent(parts[0])}/${encodeURIComponent(parts[1])}`;
}
function positiveId(value, kind) {
  const s = String(value);
  if (!POSITIVE_INT.test(s)) throw new Error(`Invalid ${kind}: ${s}`);
  return s;
}
const isRepoName = (name) => {
  const parts = name.split("/");
  return parts.length === 2 && REPO_PART.test(parts[0] ?? "") && REPO_PART.test(parts[1] ?? "");
};
const pagePath = (page) => {
  switch (page.kind) {
    case "issue":
      return `issues/${page.number}`;
    case "pullRequest":
      return `pulls/${page.number}`;
    case "run":
      return `actions/runs/${page.number}`;
    case "commit":
      return `commit/${page.sha}`;
    case "checks":
      return `commit/${page.sha}`;
    case "alert":
      return `security/advisories/${page.number}`;
  }
};
function makeLinks(flavor) {
  return {
    webUrl: (repo, page) => `${baseUrl(flavor).base}/${repo}/${pagePath(page)}`,
    cloneUrl: (repo) => `${baseUrl(flavor).base}/${repo}.git`,
    origin: () => baseUrl(flavor).url.origin,
    closingLine: (repo, n) => `Closes ${repo}#${n}`,
    parseRepository: (url) => {
      let own;
      try {
        own = baseUrl(flavor).url;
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
      const root = own.pathname.replace(/^\/+|\/+$/g, "");
      const below = (scheme?.[4] ?? scp?.[2] ?? "").replace(/^\/+|\/+$/g, "");
      if (isHttp && root && !below.startsWith(`${root}/`)) return void 0;
      const name = (isHttp && root ? below.slice(root.length + 1) : below).replace(/\.git$/, "");
      return isRepoName(name) ? name : void 0;
    },
    parseWebUrl: (url) => {
      let parsed;
      let own;
      try {
        parsed = new URL(url);
        own = baseUrl(flavor).url;
      } catch {
        return void 0;
      }
      if (parsed.origin.toLowerCase() !== own.origin.toLowerCase()) return void 0;
      const prefix = `${own.pathname.replace(/\/+$/, "")}/`;
      if (!parsed.pathname.startsWith(prefix)) return void 0;
      const rest = parsed.pathname.slice(prefix.length);
      const [, repo = "", kind, n, run] = /^([^/?#]+\/[^/?#]+)\/(?:(issues|pulls)\/([1-9][0-9]{0,15})$|actions\/runs\/([1-9][0-9]{0,15})(?:\/|$))/.exec(rest) ?? [];
      if (!run && (parsed.search || parsed.hash)) return void 0;
      const number = Number(n ?? run);
      if (!isRepoName(repo) || !Number.isSafeInteger(number)) return void 0;
      return { repo, kind: run ? "run" : kind === "pulls" ? "pullRequest" : "issue", number };
    }
  };
}
const giteaLinks = makeLinks("gitea");
const forgejoLinks = makeLinks("forgejo");
const isConflictStatus = (e) => {
  const status = e.status;
  return status === 409 || /\bHTTP 409\b/.test(String(e.stderr ?? e.message ?? ""));
};
const isUnsupportedStatus = (e) => {
  const status = e.status;
  if (status === 404 || status === 405 || status === 501) return true;
  return /\bHTTP (?:404|405|501)\b/.test(String(e.stderr ?? e.message ?? ""));
};
const normalizeStatus = (raw) => {
  switch ((raw ?? "").toLowerCase()) {
    case "success":
      return { state: "completed", conclusion: "SUCCESS" };
    case "failure":
      return { state: "completed", conclusion: "FAILURE" };
    case "error":
      return { state: "completed", conclusion: "ERROR" };
    case "warning":
      return { state: "completed", conclusion: "NEUTRAL" };
    default:
      return { state: "pending", conclusion: null };
  }
};
const combinedStateOf = (raw) => {
  switch ((raw ?? "").toLowerCase()) {
    case "success":
      return "SUCCESS";
    case "failure":
      return "FAILURE";
    case "error":
      return "ERROR";
    case "warning":
      return "FAILURE";
    case "pending":
      return "PENDING";
    default:
      return null;
  }
};
const reviewStateOf = (r) => {
  if (r.dismissed) return "DISMISSED";
  switch (r.state.toUpperCase()) {
    case "APPROVED":
      return "APPROVED";
    case "REQUEST_CHANGES":
    case "CHANGES_REQUESTED":
      return "CHANGES_REQUESTED";
    case "COMMENT":
    case "COMMENTED":
      return "COMMENTED";
    case "PENDING":
      return "PENDING";
    default:
      return r.state.toUpperCase();
  }
};
const reviewDecisionOf = (reviews) => {
  const latest = /* @__PURE__ */ new Map();
  for (const r of reviews) {
    const login = r.user?.login;
    if (!login) continue;
    const st = reviewStateOf(r);
    if (st === "APPROVED" || st === "CHANGES_REQUESTED" || st === "DISMISSED") latest.set(login.toLowerCase(), st);
  }
  const states = [...latest.values()];
  if (states.includes("CHANGES_REQUESTED")) return "CHANGES_REQUESTED";
  if (states.includes("APPROVED")) return "APPROVED";
  return "";
};
const isCrossRepo = (pr) => {
  const head = pr.head?.repo?.full_name?.toLowerCase();
  const base = pr.base?.repo?.full_name?.toLowerCase();
  return Boolean(head && base && head !== base);
};
const permOf = (p) => p?.admin ? "ADMIN" : p?.push ? "WRITE" : p?.pull ? "READ" : null;
const covers = (pattern, name) => new RegExp(`^${pattern.split("*").map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`).test(name);
const rulesOfProtection = (bp) => {
  const rules = [];
  if (bp.enable_push === false || bp.enable_push_whitelist || (bp.required_approvals ?? 0) > 0 || bp.block_on_rejected_reviews) rules.push("pull_request");
  if (bp.enable_status_check) rules.push("required_status_checks");
  if (bp.require_signed_commits) rules.push("required_signatures");
  if (!bp.enable_force_push) rules.push("non_fast_forward");
  rules.push("deletion");
  return rules;
};
const runStatusOf = (status, conclusion) => {
  if (conclusion) return "completed";
  switch ((status ?? "").toLowerCase()) {
    case "completed":
    case "success":
    case "failure":
    case "cancelled":
    case "skipped":
      return "completed";
    case "in_progress":
    case "running":
      return "in_progress";
    default:
      return "queued";
  }
};
const runConclusionOf = (status, conclusion) => {
  if (conclusion) return conclusion.toLowerCase();
  switch ((status ?? "").toLowerCase()) {
    case "success":
      return "success";
    case "failure":
      return "failure";
    case "cancelled":
      return "cancelled";
    case "skipped":
      return "skipped";
    default:
      return null;
  }
};
const workflowIdOf = (raw) => {
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  const s = String(raw ?? "0");
  if (/^\d+$/.test(s)) return Number(s);
  let hash = 0;
  for (let i = 0; i < s.length; i++) hash = hash * 31 + s.charCodeAt(i) | 0;
  return Math.abs(hash) || 1;
};
const decodeBase64 = (content) => Buffer.from((content ?? "").replace(/\s+/g, ""), "base64").toString("utf8");
const isBotLogin = (login) => Boolean(login && /\[bot\]$|^gitea-actions$|^forgejo-actions$/i.test(login));
function originFromCwd(links) {
  const git = gitProgram();
  if (!git) throw new Error("git is not on PATH to resolve the current repository");
  const url = hookFreeGit(process.cwd(), git, 1e4)("remote", "get-url", "origin").trim();
  const repo = links.parseRepository(url);
  if (!repo) throw new Error("origin URL names no repository on the configured Gitea/Forgejo host");
  return repo;
}
const giteaRepository = (run = httpRunner(), flavor = "gitea") => {
  const links = flavor === "forgejo" ? forgejoLinks : giteaLinks;
  const { tokenVar } = hostConfig(flavor);
  const apiConfig = () => {
    const { base } = baseUrl(flavor);
    const token = process.env[tokenVar];
    const headers = token ? { Authorization: `token ${token}` } : {};
    return { api: `${base}/api/v1`, headers };
  };
  const get = (path, ok) => {
    const { api, headers } = apiConfig();
    const res = json(run, "GET", `${api}${path}`, { headers, ...ok ? { ok } : {} });
    return { status: res.status, data: res.data };
  };
  const send = (method, path, body, ok) => {
    const { api, headers } = apiConfig();
    const res = json(run, method, `${api}${path}`, { headers, ...body !== void 0 ? { body } : {}, ...ok ? { ok } : {} });
    return { status: res.status, data: res.data };
  };
  const treeOf = (repo, sha) => get(`/repos/${repoPath(repo)}/git/trees/${safeSegment(sha, "commit ref")}?recursive=1`).data;
  const getRaw = (path) => {
    const { api, headers } = apiConfig();
    return httpText(run, "GET", `${api}${path}`, { headers }).body;
  };
  const all = (path, limit = Infinity) => {
    const { api, headers } = apiConfig();
    const perPage = Math.min(50, limit);
    let url = `${api}${path}${path.includes("?") ? "&" : "?"}limit=${perPage}&page=1`;
    const out = [];
    const seen = /* @__PURE__ */ new Set();
    for (let page = 1; url && out.length < limit && !seen.has(url); page++) {
      seen.add(url);
      const res = json(run, "GET", url, { headers });
      const items = Array.isArray(res.data) ? res.data : [];
      out.push(...items);
      if (out.length >= limit) break;
      const next = nextLink(res.headers["link"], url, api);
      if (next) {
        url = next;
        continue;
      }
      if (items.length < perPage) break;
      url = `${api}${path}${path.includes("?") ? "&" : "?"}limit=${perPage}&page=${page + 1}`;
    }
    return out.slice(0, limit);
  };
  const unlessNotFound = (other, read) => {
    try {
      return read();
    } catch (e) {
      if (isNotFound(e)) return other;
      throw e;
    }
  };
  const unlessUnsupported = (other, read) => {
    try {
      return read();
    } catch (e) {
      if (isUnsupportedStatus(e)) return other;
      throw e;
    }
  };
  const getRepo = (repo) => get(`/repos/${repoPath(repo)}`).data;
  const getPr = (repo, n) => get(`/repos/${repoPath(repo)}/pulls/${positiveId(n, "pull request number")}`).data;
  const getCommit = (repo, sha) => get(`/repos/${repoPath(repo)}/git/commits/${safeSegment(sha, "commit ref")}`).data;
  const getReviews = (repo, n) => all(`/repos/${repoPath(repo)}/pulls/${positiveId(n, "pull request number")}/reviews`);
  const getProtections = (repo) => all(`/repos/${repoPath(repo)}/branch_protections`);
  const commitChecks = (repo, sha) => {
    const statuses = all(`/repos/${repoPath(repo)}/commits/${safeSegment(sha, "commit ref")}/statuses`);
    const newest = /* @__PURE__ */ new Map();
    for (const s of statuses) {
      const key = s.context || "status";
      const prev = newest.get(key);
      if (!prev || (s.id ?? 0) > (prev.id ?? 0)) newest.set(key, s);
    }
    return [...newest.values()].map((s) => {
      const { state, conclusion } = normalizeStatus(s.status ?? s.state);
      return {
        name: s.context || "status",
        workflow: null,
        state,
        conclusion,
        runId: null,
        startedAt: s.created_at ?? "",
        completedAt: state === "completed" ? s.updated_at ?? s.created_at ?? "" : "",
        url: s.target_url ?? "",
        by: null
      };
    });
  };
  const combinedStatus = (repo, sha) => combinedStateOf(unlessNotFound({}, () => get(`/repos/${repoPath(repo)}/commits/${safeSegment(sha, "commit ref")}/status`).data).state);
  const openPrShape = (repo, pr) => {
    const reviews = getReviews(repo, pr.number);
    const decision = reviewDecisionOf(reviews);
    const headSha = pr.head?.sha ?? "";
    const checks = headSha ? commitChecks(repo, headSha) : [];
    const mergeable = pr.mergeable === true ? "MERGEABLE" : pr.mergeable === false ? "CONFLICTING" : "UNKNOWN";
    const mergeStateStatus = pr.draft ? "DRAFT" : pr.mergeable === false ? "DIRTY" : pr.mergeable !== true ? "UNKNOWN" : decision === "CHANGES_REQUESTED" ? "BLOCKED" : "CLEAN";
    return {
      number: pr.number,
      url: pr.html_url || links.webUrl(repo, { kind: "pullRequest", number: pr.number }),
      title: pr.title,
      headRefName: pr.head?.ref ?? "",
      headRefOid: headSha,
      baseRefName: pr.base?.ref ?? "",
      isDraft: Boolean(pr.draft),
      isCrossRepository: isCrossRepo(pr),
      labels: (pr.labels ?? []).map((l) => ({ name: l.name })),
      mergeable,
      mergeStateStatus,
      checks,
      createdAt: pr.created_at,
      updatedAt: pr.updated_at,
      reviewDecision: decision,
      author: pr.user?.login ? { login: pr.user.login } : null
    };
  };
  const refOf = (repo) => (pr) => ({
    number: pr.number,
    title: pr.title,
    url: pr.html_url || links.webUrl(repo, { kind: "pullRequest", number: pr.number }),
    headRefName: pr.head?.ref ?? "",
    headRefOid: pr.head?.sha ?? "",
    isCrossRepository: isCrossRepo(pr),
    labels: (pr.labels ?? []).map((l) => ({ name: l.name })),
    createdAt: pr.created_at,
    closedAt: pr.closed_at ?? pr.merged_at ?? null
  });
  const associationOf = (repo, login) => {
    if (!login) return "NONE";
    const [owner = ""] = repo.split("/");
    return owner && login.toLowerCase() === owner.toLowerCase() ? "OWNER" : "NONE";
  };
  const toRun = (repo, r) => {
    const conclusion = runConclusionOf(r.status, r.conclusion);
    return {
      id: r.id,
      name: r.name || r.display_title || "workflow",
      path: r.path ?? "",
      workflowId: workflowIdOf(r.workflow_id),
      event: r.event ?? "push",
      status: runStatusOf(r.status, conclusion),
      conclusion,
      attempt: r.run_attempt ?? 1,
      headSha: r.head_sha ?? "",
      headRepository: r.head_repository?.full_name ?? r.repository?.full_name ?? repo,
      createdAt: r.created_at ?? "",
      updatedAt: r.updated_at ?? r.created_at ?? "",
      url: r.html_url || links.webUrl(repo, { kind: "run", number: r.id })
    };
  };
  const rawRuns = (repo, query, limit = Infinity) => unlessUnsupported([], () => {
    const { api, headers } = apiConfig();
    const res = json(run, "GET", `${api}/repos/${repoPath(repo)}/actions/runs${query}`, { headers });
    return (Array.isArray(res.data) ? res.data : res.data?.workflow_runs ?? []).slice(0, limit);
  });
  const listRuns = (repo, query, limit = Infinity) => rawRuns(repo, query, limit).map((r) => toRun(repo, r));
  const updatedPulls = (repo, since) => all(`/repos/${repoPath(repo)}/pulls?state=all&sort=recentupdate`, 50).filter((pr) => after(pr.updated_at, since)).slice(0, PER_POLL);
  const drafted = (title) => /^\s*(?:\[wip\]|wip:)/i.test(title ?? "");
  const resolveRepo = (repo) => repo ?? originFromCwd(links);
  const permissionOf = (repo, login) => {
    const p = unlessNotFound("none", () => get(`/repos/${repoPath(repo)}/collaborators/${safeSegment(login, "login")}/permission`).data.permission ?? "none");
    return p === "owner" ? "admin" : ["admin", "write", "read"].includes(p) ? p : "none";
  };
  const provider = {
    ...links,
    login: () => get("/user").data?.login ?? "",
    viewerPermission: (repo) => permOf(getRepo(repo).permissions) ?? "",
    permission: permissionOf,
    admins: (repo) => {
      const collaborators = all(`/repos/${repoPath(repo)}/collaborators`);
      const out = [];
      for (const u of collaborators) {
        if (u?.login && permissionOf(repo, u.login) === "admin") out.push(u.login);
      }
      return out;
    },
    teamMembers: (org, team) => {
      const found = all(`/orgs/${safeSegment(org, "organization")}/teams`).find((t) => t.name.toLowerCase() === team.toLowerCase());
      if (!found) return [];
      return all(`/teams/${found.id}/members`).flatMap((u) => u?.login ? [u.login] : []);
    },
    teamSlug: (_orgId, team) => get(`/teams/${positiveId(team, "team id")}`).data.name,
    ownerAccount: (repo) => {
      const owner = getRepo(repo).owner;
      const login = owner?.login ?? repo.split("/")[0] ?? "";
      const isOrg = owner?.type === "Organization" || unlessNotFound(false, () => Boolean(get(`/orgs/${safeSegment(login, "owner")}`).data.id));
      return { type: isOrg ? "Organization" : "User", id: owner?.id ?? 0 };
    },
    // Gitea and Forgejo expose no rate-limit endpoint; HTTP 429 is propagated directly.
    rateLimits: () => ({ core: { limit: 0, remaining: 0, reset: 0 }, graphql: { limit: 0, remaining: 0, reset: 0 } }),
    repository: (repo) => {
      const r = getRepo(repo);
      return { admin: Boolean(r.permissions?.admin), defaultBranch: r.default_branch ?? "" };
    },
    rulesets: (repo) => getProtections(repo).map((bp) => ({
      target: "branch",
      active: true,
      bypassed: false,
      include: [`refs/heads/${bp.rule_name || bp.branch_name || "*"}`],
      exclude: [],
      rules: rulesOfProtection(bp)
    })),
    // The branch protections that cover branch; a protected branch is never deleted.
    branchRules: (repo, branch) => {
      const r = noRules();
      for (const bp of getProtections(repo).filter((bp2) => covers(bp2.rule_name || bp2.branch_name || "", branch))) {
        r.noDeletion = true;
        r.noForcePush ||= !bp.enable_force_push;
        r.signedCommits ||= bp.require_signed_commits === true;
        r.approvals = Math.max(r.approvals, bp.required_approvals ?? 0);
        if (bp.enable_status_check) r.requiredChecks.push(...bp.status_check_contexts ?? []);
      }
      r.requiredChecks = [...new Set(r.requiredChecks)];
      return r;
    },
    latestRelease: (repo) => unlessNotFound(null, () => get(`/repos/${repoPath(repo)}/releases/latest`).data.tag_name),
    branchTip: (repo, branch) => get(`/repos/${repoPath(repo)}/branches/${safePath(branch, "branch")}`).data.commit.id,
    branchHead: (repo, branch) => unlessNotFound(null, () => get(`/repos/${repoPath(repo)}/branches/${safePath(branch, "branch")}`).data.commit.id),
    commit: (repo, sha) => {
      const c = getCommit(repo, sha);
      return { message: c.commit.message, date: c.commit.committer?.date ?? c.commit.author?.date ?? null };
    },
    commitDate: (repo, sha) => {
      const c = getCommit(repo, sha);
      return c.commit.committer?.date ?? c.commit.author?.date ?? "";
    },
    commitParents: (repo, sha) => (getCommit(repo, sha).parents ?? []).map((p) => p.sha),
    compareStatus: (repo, base, head) => {
      if (base === head) return "identical";
      const rp = repoPath(repo);
      const b = safeCompareRef(base, "base ref");
      const h = safeCompareRef(head, "head ref");
      const fwd = get(`/repos/${rp}/compare/${b}...${h}`).data.total_commits ?? 0;
      const rev = get(`/repos/${rp}/compare/${h}...${b}`).data.total_commits ?? 0;
      return fwd === 0 && rev === 0 ? "identical" : fwd > 0 && rev === 0 ? "ahead" : fwd === 0 && rev > 0 ? "behind" : "diverged";
    },
    comparedFiles: (repo, base, head) => {
      const cmp = get(`/repos/${repoPath(repo)}/compare/${safeCompareRef(base, "base ref")}...${safeCompareRef(head, "head ref")}`).data;
      if (!Array.isArray(cmp.files)) return null;
      return cmp.files.map((f) => ({
        path: f.filename,
        previousPath: f.previous_filename ?? null,
        status: f.status ?? "modified",
        additions: f.additions ?? (f.patch ? f.patch.split("\n").filter((l) => l.startsWith("+") && !l.startsWith("+++")).length : 0),
        patch: f.patch ?? null
      }));
    },
    treeFiles: (repo, ref) => get(`/repos/${repoPath(repo)}/git/trees/${safeTreeRef(ref, "tree ref")}?recursive=1`).data.tree.filter((t) => t.type === "blob").map((t) => t.path),
    treeLinks: (repo, sha) => {
      const t = treeOf(repo, sha);
      return { truncated: Boolean(t.truncated), links: t.tree.filter((e) => e.mode === "120000").map((e) => [e.path, e.sha]) };
    },
    treeBlobs: (repo, sha, name) => {
      const t = treeOf(repo, sha);
      return { truncated: Boolean(t.truncated), blobs: t.tree.filter((e) => e.type === "blob" && e.mode !== "120000" && mayBeNamed(e.path, name)).map((e) => [e.path, e.sha]) };
    },
    blobText: (repo, sha) => decodeBase64(get(`/repos/${repoPath(repo)}/git/blobs/${safeSegment(sha, "blob sha")}`).data.content),
    folderFiles: (repo, folder) => {
      const encoded = safePath(folder, "folder path", true);
      const items = get(`/repos/${repoPath(repo)}/contents${encoded ? `/${encoded}` : ""}`).data;
      return (Array.isArray(items) ? items : []).filter((e) => e.type === "file").map((e) => e.name);
    },
    rawFile: (repo, name) => getRaw(`/repos/${repoPath(repo)}/raw/${safePath(name, "file path")}`),
    triggerEvents: (...ask) => repositoryEvents(() => provider, {
      pulls: (repo) => all(`/repos/${repoPath(repo)}/pulls?state=all&sort=recentupdate`, 100).map((pr) => ({
        number: pr.number,
        title: pr.title,
        url: pr.html_url,
        base: pr.base?.ref ?? "",
        author: pr.user?.login ?? null,
        labels: (pr.labels ?? []).map((l) => l.name),
        created: pr.created_at,
        closed: pr.closed_at ?? null,
        merged: pr.merged ? pr.merged_at ?? pr.closed_at ?? null : null
      })),
      // The open pull requests, newest first, with the checks of the PER_POLL newest updated. The list gives no conflict: its mergeable is
      // false for a draft and while Gitea tests the merge too, so pr.conflicted is not reported.
      open: (repo) => all(`/repos/${repoPath(repo)}/pulls?state=open&sort=recentupdate`, 100).map((pr, i) => ({
        number: pr.number,
        title: pr.title,
        url: pr.html_url,
        base: pr.base?.ref ?? "",
        labels: (pr.labels ?? []).map((l) => l.name),
        head: pr.head?.sha ?? "",
        updated: pr.updated_at,
        conflicted: false,
        checks: pr.head?.sha && i < PER_POLL ? commitChecks(repo, pr.head.sha) : null
      })),
      // Each recently updated pull request's timeline (a draft's title made ready, a review request) and reviews.
      pullEvents: (repo, since, event) => updatedPulls(repo, since).flatMap((pr) => {
        const item = { number: pr.number, title: pr.title, url: pr.html_url, base: pr.base?.ref ?? "", labels: (pr.labels ?? []).map((l) => l.name) };
        if (event === "pr.reviewed") {
          return getReviews(repo, pr.number).flatMap((r) => {
            const state = reviewStateOf(r);
            return r.submitted_at && ["APPROVED", "CHANGES_REQUESTED", "COMMENTED"].includes(state) ? [{ ...item, key: `review:${r.id}`, at: r.submitted_at, url: r.html_url || pr.html_url, reviewer: null, state: state.toLowerCase().replace("_", "-") }] : [];
          });
        }
        return unlessNotFound([], () => all(`/repos/${repoPath(repo)}/issues/${pr.number}/timeline?since=${encodeURIComponent(since)}`, 50)).flatMap((e) => {
          const at = e.created_at ?? "";
          if (event === "pr.ready") return e.type === "change_title" && drafted(e.old_title) && !drafted(e.new_title) ? [{ ...item, key: `ready:${e.id}`, at, reviewer: null, state: null }] : [];
          const reviewer = e.assignee?.login ?? e.assignee_team?.name;
          return e.type === "review_request" && !e.removed_assignee && reviewer ? [{ ...item, key: `review-requested:${e.id}`, at, reviewer, state: null }] : [];
        });
      }),
      releases: (repo) => all(`/repos/${repoPath(repo)}/releases?draft=false`, 100).map((r) => ({
        id: r.id,
        title: r.name || r.tag_name,
        url: r.html_url,
        at: r.draft ? null : r.published_at ?? null
      })),
      ...flavor === "forgejo" ? {} : { runs: (repo) => rawRuns(repo, "?status=completed", 100).map((r) => ({
        id: r.id,
        attempt: r.run_attempt ?? 1,
        workflow: r.name || r.display_title || "workflow",
        branch: r.head_branch ?? null,
        conclusion: runConclusionOf(r.status, r.conclusion)?.replaceAll("_", "-") ?? null,
        at: r.updated_at ?? r.created_at ?? "",
        url: r.html_url || links.webUrl(repo, { kind: "run", number: r.id }),
        number: r.run_number ?? r.id,
        fork: (r.head_repository?.full_name ?? repo) !== (r.repository?.full_name ?? repo)
      })) }
    }, flavor === "forgejo" ? "Forgejo" : "Gitea")(...ask),
    pullRequests: (repo, { state, head, author, limit = 30 }) => {
      let targetAuthor = author;
      if (targetAuthor === "@me") {
        const self = get("/user").data?.login;
        if (!self) return [];
        targetAuthor = self;
      }
      const apiState = state === "merged" ? "closed" : state;
      const items = all(`/repos/${repoPath(repo)}/pulls?state=${apiState}&sort=recentupdate`, state === "merged" || head || targetAuthor ? Infinity : limit);
      return items.filter(
        (pr) => (state !== "merged" || Boolean(pr.merged)) && (head === void 0 || pr.head?.ref === head) && (targetAuthor === void 0 || pr.user?.login?.toLowerCase() === targetAuthor.toLowerCase())
      ).slice(0, limit).map(refOf(repo));
    },
    openPullRequestList: (repo, limit) => all(`/repos/${repoPath(repo)}/pulls?state=open&sort=recentupdate`, limit).map((pr) => {
      const files = all(`/repos/${repoPath(repo)}/pulls/${pr.number}/files`, 100).map((f) => ({ path: f.filename }));
      return { ...openPrShape(repo, pr), files, changedFiles: pr.changed_files ?? files.length };
    }),
    pullRequest: (repo, n) => {
      const pr = getPr(repo, n);
      const decision = pr.state === "open" ? reviewDecisionOf(getReviews(repo, n)) : "";
      const mergeStateStatus = pr.draft ? "DRAFT" : pr.mergeable === false ? "DIRTY" : pr.mergeable !== true ? "UNKNOWN" : decision === "CHANGES_REQUESTED" ? "BLOCKED" : "CLEAN";
      return {
        number: pr.number,
        title: pr.title,
        url: pr.html_url || links.webUrl(repo, { kind: "pullRequest", number: pr.number }),
        state: pr.merged ? "MERGED" : pr.state === "closed" ? "CLOSED" : "OPEN",
        author: pr.user?.login ? { login: pr.user.login } : null,
        body: pr.body ?? "",
        headRefName: pr.head?.ref ?? "",
        headRefOid: pr.head?.sha ?? "",
        baseRefName: pr.base?.ref ?? "",
        isDraft: Boolean(pr.draft),
        isCrossRepository: isCrossRepo(pr),
        labels: (pr.labels ?? []).map((l) => ({ name: l.name })),
        mergeStateStatus,
        reviewDecision: decision,
        autoMerge: false,
        createdAt: pr.created_at,
        closedAt: pr.closed_at ?? pr.merged_at ?? null,
        mergedAt: pr.merged_at ?? null,
        mergeCommit: pr.merged ? pr.merge_commit_sha ?? null : null
      };
    },
    // Gitea lists PR commits newest first; contract requires oldest first.
    pullRequestCommits: (repo, n) => all(`/repos/${repoPath(repo)}/pulls/${positiveId(n, "pull request number")}/commits`).map((c) => c.sha).toReversed(),
    closingIssues: (repo, n) => {
      const num = positiveId(n, "pull request number");
      const found = /* @__PURE__ */ new Map();
      const timeline = unlessNotFound([], () => all(`/repos/${repoPath(repo)}/issues/${num}/timeline`));
      for (const e of timeline) {
        if (e.type === "issue_ref" && e.ref_action === "closes" && e.ref_issue?.number && !e.ref_issue.pull_request) {
          const targetRepo = e.ref_issue.repository?.full_name ?? repo;
          if (isRepoName(targetRepo) && Number.isSafeInteger(e.ref_issue.number) && e.ref_issue.number > 0) {
            found.set(`${targetRepo.toLowerCase()}#${e.ref_issue.number}`, { repo: targetRepo, number: e.ref_issue.number });
          }
        }
      }
      const body = getPr(repo, n).body ?? "";
      for (const m of body.matchAll(/\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s+(?:([A-Za-z0-9._-]+\/[A-Za-z0-9._-]+))?#([1-9]\d*)\b/gi)) {
        const targetRepo = m[1] || repo;
        const issueNum = Number(m[2]);
        if (isRepoName(targetRepo) && Number.isSafeInteger(issueNum) && issueNum > 0) {
          found.set(`${targetRepo.toLowerCase()}#${issueNum}`, { repo: targetRepo, number: issueNum });
        }
      }
      return [...found.values()];
    },
    pullRequestState: (repo, n) => {
      const pr = getPr(repo, n);
      return { state: pr.state === "closed" || pr.merged ? "closed" : "open", merged: Boolean(pr.merged) };
    },
    // Gitea and Forgejo create no speculative test merge commit on open PRs: merge stays empty until merged, failing closed in landedFiles.
    testMerge: (repo, n) => {
      const pr = getPr(repo, n);
      return { head: pr.head?.sha ?? "", merge: pr.merge_commit_sha ?? "" };
    },
    pullRequestFiles: (repo, n) => all(`/repos/${repoPath(repo)}/pulls/${positiveId(n, "pull request number")}/files`).flatMap((f) => f.previous_filename && f.previous_filename !== f.filename ? [f.filename, f.previous_filename] : [f.filename]),
    commitVerifications: (repo, n) => all(`/repos/${repoPath(repo)}/pulls/${positiveId(n, "pull request number")}/commits`).map((c) => String(Boolean(c.commit?.verification?.verified))),
    createPullRequest: (repo, head, base, title, body) => send("POST", `/repos/${repoPath(repo)}/pulls`, { head, base, title, body }).data.html_url,
    stackPullRequest: () => {
      throw new Error(`${flavor} has no stacked pull requests`);
    },
    mergeStack: () => {
      throw new Error(`${flavor} has no stacked pull requests`);
    },
    editPullRequestBody: (repo, n, body) => {
      send("PATCH", `/repos/${repoPath(repo)}/pulls/${positiveId(n, "pull request number")}`, { body });
    },
    // head_commit_id pins the checked head; merge_when_checks_succeed is never sent (auto-merge cannot be pinned).
    mergePullRequest: (repo, n, head) => {
      if (!COMMIT_SHA.test(head)) throw new Error(`Invalid commit sha for pinned merge: ${head}`);
      send("POST", `/repos/${repoPath(repo)}/pulls/${positiveId(n, "pull request number")}/merge`, { Do: "squash", head_commit_id: head });
    },
    mergeQueue: () => ({ required: false, queued: false, removed: null }),
    enqueuePullRequest: () => {
      throw new Error(`enqueuePullRequest is unsupported on ${flavor}`);
    },
    dequeuePullRequest: () => {
      throw new Error(`dequeuePullRequest is unsupported on ${flavor}`);
    },
    disableAutoMerge: (repo, n) => {
      send("DELETE", `/repos/${repoPath(repo)}/pulls/${positiveId(n, "pull request number")}/merge`, void 0, [404]);
    },
    // A pull request shares the issues' numbers, so its labels (by id, created where repo has none) and comments are the issue API's.
    addPullRequestLabel: (repo, n, name) => {
      const rp = repoPath(repo);
      const label = all(`/repos/${rp}/labels`).find((l) => l.name.toLowerCase() === name.toLowerCase()) ?? send("POST", `/repos/${rp}/labels`, { name, color: "#428bca" }).data;
      send("POST", `/repos/${rp}/issues/${positiveId(n, "pull request number")}/labels`, { labels: [label.id] });
    },
    removePullRequestLabel: (repo, n, name) => {
      const rp = repoPath(repo);
      const id = positiveId(n, "pull request number");
      const label = get(`/repos/${rp}/issues/${id}/labels`).data.find((l) => l.name.toLowerCase() === name.toLowerCase());
      if (!label) throw httpError(404, `Label ${name} is not on ${repo}#${id}`);
      send("DELETE", `/repos/${rp}/issues/${id}/labels/${label.id}`);
    },
    commentPullRequest: (repo, n, body) => send("POST", `/repos/${repoPath(repo)}/issues/${positiveId(n, "pull request number")}/comments`, { body }).data.html_url,
    pullRequestChecks: (n, repo) => {
      const own = resolveRepo(repo);
      const pr = getPr(own, n);
      return pr.head?.sha ? commitChecks(own, pr.head.sha) : [];
    },
    requestedReviewers: (repo, n) => {
      const pr = getPr(repo, n);
      return {
        users: (pr.requested_reviewers ?? []).flatMap((u) => u?.login ? [u.login] : []),
        teams: (pr.requested_reviewers_teams ?? []).flatMap((t) => t.slug || t.name ? [t.slug || t.name] : [])
      };
    },
    reviewersAt: (repo, n, head) => {
      const logins = /* @__PURE__ */ new Set();
      for (const r of getReviews(repo, n)) {
        const login = r.user?.login;
        if (!login) continue;
        const st = reviewStateOf(r);
        if ((st === "CHANGES_REQUESTED" || st === "APPROVED") && r.commit_id === head) logins.add(login);
      }
      return [...logins];
    },
    requestReviewers: (repo, n, { users, teams }) => {
      send("POST", `/repos/${repoPath(repo)}/pulls/${positiveId(n, "pull request number")}/requested_reviewers`, { reviewers: users, team_reviewers: teams });
    },
    reviews: (repo, n) => getReviews(repo, n).map((r) => ({
      author: r.user?.login ?? null,
      association: associationOf(repo, r.user?.login),
      body: r.body ?? "",
      at: r.submitted_at ?? "",
      url: r.html_url || links.webUrl(repo, { kind: "pullRequest", number: n }),
      state: reviewStateOf(r)
    })),
    // Gitea and Forgejo number a pull request as an issue, so its comments and timeline are the issue's of its number.
    pullRequestComments: (repo, n) => all(`/repos/${repoPath(repo)}/issues/${positiveId(n, "pull request number")}/comments`).map((c) => ({ author: c.user?.login ?? null, association: associationOf(repo, c.user?.login), body: c.body, at: c.created_at, url: c.html_url })).sort((a, b) => a.at.localeCompare(b.at)),
    // A label event's body is 1 for an addition.
    pullRequestLabelEvents: (repo, n) => all(`/repos/${repoPath(repo)}/issues/${positiveId(n, "pull request number")}/timeline`).flatMap((e) => e.type === "label" && e.label?.name ? [{ event: e.body === "1" ? "labeled" : "unlabeled", label: e.label.name, at: e.created_at, by: e.user?.login ?? null }] : []).sort((a, b) => a.at.localeCompare(b.at)),
    reviewComments: (repo, n) => {
      const num = positiveId(n, "pull request number");
      const rp = repoPath(repo);
      const comments = getReviews(repo, n).flatMap((r) => all(`/repos/${rp}/pulls/${num}/reviews/${r.id}/comments`));
      const opening = /* @__PURE__ */ new Map();
      for (const c of comments) opening.set(threadKey(c), Math.min(opening.get(threadKey(c)) ?? c.id, c.id));
      return comments.map((c) => ({
        author: c.user?.login ?? null,
        association: associationOf(repo, c.user?.login),
        body: c.body,
        at: c.created_at,
        url: c.html_url || links.webUrl(repo, { kind: "pullRequest", number: n }),
        thread: String(opening.get(threadKey(c))),
        bot: isBotLogin(c.user?.login),
        path: c.path ?? null,
        line: c.position || c.original_position || null,
        commit: c.commit_id || null
      }));
    },
    unresolvedThreads: (repo, n) => {
      const own = resolveRepo(repo);
      const num = positiveId(n, "pull request number");
      const rp = repoPath(own);
      const pr = getPr(own, n);
      const prHead = pr.head?.sha ?? "";
      const comments = getReviews(own, n).flatMap((r) => all(`/repos/${rp}/pulls/${num}/reviews/${r.id}/comments`));
      const groups = /* @__PURE__ */ new Map();
      for (const c of comments) {
        const key = threadKey(c);
        const list = groups.get(key) ?? [];
        list.push(c);
        groups.set(key, list);
      }
      const threads = [];
      for (const group of groups.values()) {
        group.sort((a, b) => a.id - b.id);
        if (group.some((c) => c.resolver != null)) continue;
        const first = group[0];
        const last = group.at(-1);
        const answered = group.length > 1 && last.body.split("\n").some((line) => line.trim() === AGENT_LINE);
        threads.push({
          id: `${flavor}:${own}#${first.id}`,
          comment: String(first.id),
          bot: isBotLogin(first.user?.login),
          author: first.user?.login ?? null,
          path: first.path ?? "",
          line: first.position || first.original_position || null,
          ...!first.position && first.original_position ? { left: true } : {},
          outdated: first.position === 0 || Boolean(first.commit_id) && Boolean(prHead) && first.commit_id !== prHead,
          url: first.html_url || links.webUrl(own, { kind: "pullRequest", number: Number(num) }),
          body: first.body,
          answeredBy: answered ? last.user?.login ?? null : null
        });
      }
      return threads;
    },
    replyInThread: (repo, _n, comment, body) => {
      const own = resolveRepo(repo);
      const id = positiveId(comment, "review comment id");
      try {
        const created = send("POST", `/repos/${repoPath(own)}/pulls/comments/${id}/replies`, { body }).data;
        return created?.html_url ?? "";
      } catch (e) {
        if (isUnsupportedStatus(e)) throw new Error(`replyInThread is unsupported on this ${flavor} server`);
        throw e;
      }
    },
    resolveThread: (id) => {
      const match = THREAD_ID.exec(id);
      if (!match || match[1] !== flavor || !isRepoName(match[2])) throw new Error(`Invalid ${flavor} thread id: ${id}`);
      const [, , repo, commentId] = match;
      try {
        send("POST", `/repos/${repoPath(repo)}/pulls/comments/${commentId}/resolve`);
      } catch (e) {
        if (isUnsupportedStatus(e)) throw new Error(`resolveThread is unsupported on this ${flavor} server`);
        throw e;
      }
    },
    runHeadRepository: (repo, id) => unlessUnsupported("", () => {
      const r = get(`/repos/${repoPath(repo)}/actions/runs/${positiveId(id, "run id")}`).data;
      return r.head_repository?.full_name ?? r.repository?.full_name ?? repo;
    }),
    headRuns: (repo, head) => listRuns(repo, `?head_sha=${encodeURIComponent(head)}`),
    branchRuns: (repo, branch) => listRuns(repo, `?branch=${encodeURIComponent(branch)}`),
    completedRuns: (repo, branch) => listRuns(repo, `?branch=${encodeURIComponent(branch)}&status=completed`, 100),
    activeWorkflows: (repo) => unlessUnsupported([], () => {
      const data = get(`/repos/${repoPath(repo)}/actions/workflows`).data;
      const list = Array.isArray(data) ? data : data?.workflows ?? [];
      return list.filter((w) => w.state === void 0 || w.state === "active").map((w) => w.id);
    }),
    runJobs: (repo, id) => unlessUnsupported([], () => {
      const data = get(`/repos/${repoPath(repo)}/actions/runs/${positiveId(id, "run id")}/jobs`).data;
      const jobs = Array.isArray(data) ? data : data?.jobs ?? [];
      return jobs.map((j) => ({
        id: j.id,
        name: j.name,
        conclusion: runConclusionOf(j.status, j.conclusion),
        startedAt: j.started_at ?? null,
        completedAt: j.completed_at ?? null,
        steps: (j.steps ?? []).map((s) => ({ name: s.name, conclusion: s.conclusion ?? null, startedAt: s.started_at ?? null, completedAt: s.completed_at ?? null }))
      }));
    }),
    jobLog: (repo, id) => getRaw(`/repos/${repoPath(repo)}/actions/jobs/${positiveId(id, "job id")}/logs`),
    rerunFailed: (repo, id) => {
      const rp = repoPath(repo);
      const rid = positiveId(id, "run id");
      try {
        send("POST", `/repos/${rp}/actions/runs/${rid}/rerun-failed-jobs`);
      } catch (e) {
        if (!isUnsupportedStatus(e)) throw e;
        try {
          send("POST", `/repos/${rp}/actions/runs/${rid}/rerun`);
        } catch (e2) {
          if (isUnsupportedStatus(e2)) throw new Error(`rerunFailed is unsupported on this ${flavor} server`);
          throw e2;
        }
      }
    },
    // Neither Gitea nor Forgejo exposes a security-alerts API.
    alerts: (_repo, _kind) => [],
    ownerRepositories: (owner) => {
      const orgRepos = unlessNotFound(null, () => all(`/orgs/${safeSegment(owner, "owner")}/repos`));
      const repos = orgRepos ?? all(`/users/${safeSegment(owner, "owner")}/repos`);
      return repos.map((r) => ({
        nameWithOwner: r.full_name,
        isArchived: Boolean(r.archived),
        isFork: Boolean(r.fork),
        viewerPermission: permOf(r.permissions)
      }));
    },
    defaultBranch: (repo, paths) => {
      const r = getRepo(repo);
      const name = r.default_branch;
      if (r.empty || !name) return null;
      let commits;
      try {
        commits = all(`/repos/${repoPath(repo)}/commits?sha=${encodeURIComponent(name)}`, 100);
      } catch (e) {
        if (isConflictStatus(e) || isNotFound(e)) return null;
        throw e;
      }
      const oid = commits[0]?.sha;
      if (!oid) return null;
      const files = paths.map((file) => {
        const encoded = safePath(file, "file path");
        const entry = unlessNotFound(null, () => get(`/repos/${repoPath(repo)}/contents/${encoded}?ref=${encodeURIComponent(oid)}`).data);
        if (!entry) return null;
        if (entry.encoding !== "base64" || typeof entry.content !== "string") return false;
        const decoded = decodeBase64(entry.content);
        return /[\0\uFFFD]/.test(decoded) ? false : decoded;
      });
      return {
        name,
        head: { oid, state: combinedStatus(repo, oid), history: commits.map((c) => ({ oid: c.sha, bot: isBotLogin(c.author?.login) })) },
        files
      };
    },
    defaultBranchHead: (repo) => {
      const r = getRepo(repo);
      const name = r.default_branch;
      return !r.empty && name ? unlessNotFound(null, () => get(`/repos/${repoPath(repo)}/branches/${safePath(name, "branch")}`).data.commit.id) : null;
    },
    openPullRequests: (asks) => asks.map(({ repo, list }) => unlessNotFound(null, () => {
      const r = getRepo(repo);
      const tip = !r.empty && r.default_branch ? unlessNotFound(null, () => get(`/repos/${repoPath(repo)}/branches/${safePath(r.default_branch, "branch")}`).data.commit.id) : null;
      const prs = all(`/repos/${repoPath(repo)}/pulls?state=open&sort=recentupdate`);
      return {
        count: prs.length,
        prs: list > 0 ? prs.slice(0, list).map((pr) => openPrShape(repo, pr)) : null,
        head: tip ? { oid: tip, state: combinedStatus(repo, tip) } : null
      };
    })),
    commitChecks,
    recentPullRequestChecks: (repo) => all(`/repos/${repoPath(repo)}/pulls?state=all&sort=recentupdate`, 20).filter((pr) => (pr.state === "open" || pr.merged) && pr.head?.sha).flatMap((pr) => commitChecks(repo, pr.head.sha)),
    headFiles: (repo, numbers) => numbers.flatMap((number) => unlessNotFound([], () => [{
      number,
      head: getPr(repo, number).head?.sha ?? "",
      files: all(`/repos/${repoPath(repo)}/pulls/${positiveId(number, "pull request number")}/files`, 100).map((f) => f.filename)
    }])),
    pullRequestDigest: (repo, numbers) => JSON.stringify(numbers.map((n) => unlessNotFound(null, () => {
      const pr = getPr(repo, n);
      const head = pr.head?.sha ?? "";
      return [head, pr.state, Boolean(pr.draft), pr.mergeable ?? null, pr.updated_at, head ? commitChecks(repo, head).map((c) => `${c.name}:${c.state}:${c.conclusion ?? ""}`) : []];
    })))
  };
  return provider;
};
const forgejoRepository = (run = httpRunner()) => giteaRepository(run, "forgejo");
export {
  forgejoLinks,
  forgejoRepository,
  giteaLinks,
  giteaRepository,
  permOf
};
