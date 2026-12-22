import { executable } from "../../../core/git.mjs";
import { validLogin } from "../../../core/precheck.mjs";
import { AGENT_LINE } from "../../../core/thread.mjs";
import { mayBeNamed, noRules } from "../contract.mjs";
import { PER_POLL, repositoryEvents } from "../repository-events.mjs";
import { httpError } from "../http.mjs";
const CAR_ACTIVE = ["idle", "fresh", "stale", "merging"];
const PROJECT_NAME = /^(?!.*\.(git|atom)(\/|$))[A-Za-z0-9_][A-Za-z0-9_.-]*\/[A-Za-z0-9_][A-Za-z0-9_.-]*$/;
const MR_NUMBER = /^[1-9]\d*$/;
const CODEOWNERS_FILES = ["CODEOWNERS", "docs/CODEOWNERS", ".gitlab/CODEOWNERS"];
const codeOwnerEntries = (text) => {
  let section = { optional: false, owners: [] };
  return text.split(/\r?\n/).map((l) => l.replace(/(^|\s)#.*$/, "").trim()).filter(Boolean).flatMap((line) => {
    const header = /^(\^?)\[[^\]]+\](?:\[\d+\])?(.*)$/.exec(line);
    if (header) {
      section = { optional: header[1] === "^", owners: ownersIn(header[2]) };
      return [];
    }
    if (section.optional || line.startsWith("!")) return [];
    const [pattern = "", ...rest] = line.split(/\s+/);
    const own = ownersIn(rest.join(" "));
    const p = `${pattern.startsWith("/") ? "" : "**/"}${pattern.replace(/^\//, "")}`;
    return [{ patterns: p.endsWith("/") ? [`${p}**`] : [p, `${p}/**`], owners: own.length ? own : section.owners }];
  });
};
const ownersIn = (text) => [...text.matchAll(/(?:^|\s)@([\w./-]+)/g)].map((m) => m[1]);
const noteEvents = (mr, n, event) => {
  const item = { number: mr.iid, title: mr.title, url: `${mr.web_url}#note_${n.id}`, base: mr.target_branch, labels: mr.labels, at: n.created_at };
  switch (event) {
    case "pr.ready":
      return n.body.startsWith("marked this merge request as **ready**") ? [{ ...item, key: `ready:${n.id}`, reviewer: null, state: null }] : [];
    case "pr.review-requested":
      return /^requested review from /.test(n.body) ? [...n.body.split(" and removed ")[0].matchAll(/@([\w.-]+)/g)].map((m) => ({ ...item, key: `review-requested:${n.id}:${m[1]}`, reviewer: m[1], state: null })) : [];
    default: {
      const state = n.body === "approved this merge request" ? "approved" : n.body === "requested changes" ? "changes-requested" : null;
      return state ? [{ ...item, key: `review:${n.id}`, reviewer: null, state }] : [];
    }
  }
};
const DISCUSSION_ID = /^projects\/(?:[A-Za-z0-9_.~%-]+|:fullpath)\/merge_requests\/[1-9]\d*\/discussions\/[A-Za-z0-9]+$/;
const glabProgram = () => executable("glab");
const baseUrl = () => {
  const named = process.env["GITLAB_HOST"] || "gitlab.com";
  const url = new URL((/^https?:\/\//i.test(named) ? named : `https://${named}`).replace(/\/+$/, ""));
  const sub = (process.env["GITLAB_SUBFOLDER"] ?? "").replace(/^\/+|\/+$/g, "");
  const pathname = url.pathname.replace(/\/+$/, "") || (sub ? `/${sub}` : "");
  url.pathname = pathname || "/";
  return { url, base: `${url.origin}${pathname}` };
};
const base = () => baseUrl().base;
const host = () => baseUrl().url.host;
const inert = (text) => text.replace(/^(\s*)\/(?=[a-z])/gim, "$1\\/");
const path = (page) => {
  switch (page.kind) {
    case "issue":
      return `issues/${page.number}`;
    case "pullRequest":
      return `merge_requests/${page.number}`;
    case "run":
      return `pipelines/${page.number}`;
    case "commit":
      return `commit/${page.sha}`;
    case "checks":
      return `commit/${page.sha}/pipelines`;
    case "alert":
      return `security/vulnerabilities/${page.number}`;
  }
};
const gitlabLinks = {
  webUrl: (repo, page) => `${base()}/${repo}/-/${path(page)}`,
  cloneUrl: (repo) => `${base()}/${repo}.git`,
  origin: () => baseUrl().url.origin,
  // GitLab closes an issue of another project by its full path too.
  closingLine: (repo, n) => `Closes ${repo}#${n}`,
  // A URL with a scheme or the scp form [user@]host:path on GitLab's host, whose path below the base URL's is group/project.
  parseRepository: (url) => {
    let own;
    try {
      own = baseUrl().url;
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
    return PROJECT_NAME.test(name) ? name : void 0;
  },
  parseWebUrl: (url) => {
    let parsed;
    let own;
    try {
      parsed = new URL(url);
      own = baseUrl().url;
    } catch {
      return void 0;
    }
    if (parsed.origin.toLowerCase() !== own.origin.toLowerCase()) return void 0;
    const prefix = `${own.pathname.replace(/\/+$/, "")}/`;
    if (!parsed.pathname.startsWith(prefix)) return void 0;
    const rest = parsed.pathname.slice(prefix.length);
    const [, repo = "", kind, n, run] = /^([^/?#]+\/[^/?#]+)\/-\/(?:(issues|work_items|merge_requests)\/([1-9][0-9]{0,15})$|pipelines\/([1-9][0-9]{0,15})(?:\/|$))/.exec(rest) ?? [];
    if (!run && (parsed.search || parsed.hash)) return void 0;
    const number = Number(n ?? run);
    if (!PROJECT_NAME.test(repo) || !Number.isSafeInteger(number)) return void 0;
    return { repo, kind: run ? "run" : kind === "merge_requests" ? "pullRequest" : "issue", number };
  }
};
const OWNER = 50;
const MAINTAINER = 40;
const DEVELOPER = 30;
const level = (p) => Math.max(p.permissions?.project_access?.access_level ?? 0, p.permissions?.group_access?.access_level ?? 0);
const permissionOf = (n) => n >= OWNER ? "ADMIN" : n >= MAINTAINER ? "MAINTAIN" : n >= DEVELOPER ? "WRITE" : n >= 20 ? "TRIAGE" : n >= 10 ? "READ" : null;
const ended = (status, allowFailure) => {
  switch (status) {
    case "success":
      return "SUCCESS";
    case "failed":
      return allowFailure ? "NEUTRAL" : "FAILURE";
    case "canceled":
      return "CANCELLED";
    case "skipped":
      return "SKIPPED";
    case "manual":
      return allowFailure ? "SKIPPED" : "ACTION_REQUIRED";
    default:
      return null;
  }
};
const checkOf = (c, workflow, runId, url) => {
  const conclusion = ended(c.status, c.allow_failure);
  return { name: c.name, workflow, state: conclusion === null ? "pending" : "completed", conclusion, runId, startedAt: c.started_at ?? "", completedAt: c.finished_at ?? "", url, by: null };
};
const stateOf = (status) => !status ? null : ["success", "skipped"].includes(status) ? "SUCCESS" : ["failed", "canceled", "manual"].includes(status) ? "FAILURE" : "PENDING";
const WORKFLOW = 1;
const workflowOf = (p) => p.name || "pipeline";
const EVENTS = { merge_request_event: "pull_request", web: "workflow_dispatch" };
const CONCLUSIONS = { success: "success", failed: "failure", canceled: "cancelled", skipped: "skipped", manual: "action_required" };
const MERGE_STATES = { mergeable: "CLEAN", conflict: "DIRTY", need_rebase: "BEHIND", draft_status: "DRAFT", unchecked: "UNKNOWN", checking: "UNKNOWN", preparing: "UNKNOWN", approvals_syncing: "UNKNOWN" };
const mergeState = (mr) => MERGE_STATES[mr.detailed_merge_status] ?? "BLOCKED";
const cross = (mr) => mr.source_project_id !== mr.target_project_id;
const labelled = (mr) => mr.labels.map((name) => ({ name }));
const author = (mr) => mr.author && { login: mr.author.username };
const refOf = (mr) => ({ number: mr.iid, title: mr.title, url: mr.web_url, headRefName: mr.source_branch, headRefOid: mr.sha ?? "", isCrossRepository: cross(mr), labels: labelled(mr), createdAt: mr.created_at, closedAt: mr.closed_at ?? mr.merged_at });
const reviewOf = (mr) => mr.detailed_merge_status === "not_approved" ? "REVIEW_REQUIRED" : mr.detailed_merge_status === "requested_changes" ? "CHANGES_REQUESTED" : "";
const openOf = (mr, checks) => ({
  number: mr.iid,
  url: mr.web_url,
  title: mr.title,
  headRefName: mr.source_branch,
  headRefOid: mr.sha ?? "",
  baseRefName: mr.target_branch,
  isDraft: mr.draft,
  isCrossRepository: cross(mr),
  labels: labelled(mr),
  mergeable: mr.has_conflicts || mr.detailed_merge_status === "conflict" ? "CONFLICTING" : mergeState(mr) === "UNKNOWN" ? "UNKNOWN" : "MERGEABLE",
  mergeStateStatus: mergeState(mr),
  checks,
  createdAt: mr.created_at,
  updatedAt: mr.updated_at,
  reviewDecision: reviewOf(mr),
  author: author(mr)
});
const isBot = (user) => user?.bot === true || /^(project|group)_\d+_bot/.test(user?.username ?? "");
const REPORTS = { dependabot: ["dependency_scanning", "container_scanning"], "code-scanning": ["sast", "dast"], "secret-scanning": ["secret_detection"] };
const SEVERITIES = /* @__PURE__ */ new Set(["low", "medium", "high", "critical"]);
const answered = (error, ...statuses) => statuses.some((s) => String(error.stderr ?? "").includes(`HTTP ${s}`));
const covers = (pattern, name) => new RegExp(`^${pattern.split("*").map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`).test(name);
const TEXT_MS = 1e4;
const gitlab = (run) => {
  const glab = (endpoint, args = [], input) => {
    if (!endpoint || endpoint.startsWith("-") || /[\0\r\n]/.test(endpoint)) throw new Error(`invalid GitLab API endpoint: ${endpoint}`);
    return run(["api", ...endpoint.includes(":fullpath") ? [] : ["--hostname", host()], ...args, endpoint], input);
  };
  const get = (endpoint) => JSON.parse(glab(endpoint));
  const all = (endpoint, limit = Infinity) => {
    const perPage = Math.min(100, limit);
    const at2 = (page) => `${endpoint}${endpoint.includes("?") ? "&" : "?"}per_page=${perPage}${page}`;
    if (limit === Infinity) return glab(at2(""), ["--paginate", "--output", "ndjson"]).split("\n").filter(Boolean).map((line) => JSON.parse(line));
    const out = [];
    for (let page = 1; out.length < limit; page++) {
      const items = get(at2(`&page=${page}`));
      out.push(...items);
      if (items.length < perPage) break;
    }
    return out.slice(0, limit);
  };
  const send = (method, endpoint, body) => JSON.parse(glab(endpoint, ["-X", method, "--input", "-"], JSON.stringify(body)));
  const unless = (statuses, other, read) => {
    try {
      return read();
    } catch (e) {
      if (answered(e, ...statuses)) return other;
      throw e;
    }
  };
  const at = (repo) => `projects/${repo === null ? ":fullpath" : encodeURIComponent(repo)}`;
  const mrNumber = (n) => {
    const num = String(n);
    if (!MR_NUMBER.test(num)) throw new Error(`invalid merge request number: ${num}`);
    return num;
  };
  const mrAt = (repo, n) => {
    return `${at(repo)}/merge_requests/${mrNumber(n)}`;
  };
  const commitAt = (repo, ref) => `${at(repo)}/repository/commits/${encodeURIComponent(ref)}`;
  const project = (repo) => get(at(repo));
  const mergeRequest = (repo, n) => get(mrAt(repo, n));
  const commit = (repo, ref) => get(commitAt(repo, ref));
  const userId = (login) => validLogin(login) ? get(`users?username=${encodeURIComponent(login)}`)[0]?.id : void 0;
  const treeOf = (repo, sha) => all(`${at(repo)}/repository/tree?recursive=true&pagination=keyset&ref=${encodeURIComponent(sha)}`);
  const fileText = (repo, name, ref) => glab(`${at(repo)}/repository/files/${encodeURIComponent(name)}/raw?ref=${encodeURIComponent(ref)}`);
  const protectedBranches = (repo) => all(`${at(repo)}/protected_branches`);
  const rulesOf = (b) => [...b.push_access_levels.every((l) => l.access_level === 0) ? ["pull_request"] : [], ...b.allow_force_push ? [] : ["non_fast_forward"], "deletion"];
  const commitChecks = (repo, sha) => {
    const newest = /* @__PURE__ */ new Map();
    for (const p of all(`${at(repo)}/pipelines?sha=${encodeURIComponent(sha)}`)) {
      const key = `${p.source} ${p.ref}`;
      if ((newest.get(key)?.id ?? 0) < p.id) newest.set(key, p);
    }
    const checks = [...newest.values()].flatMap((p) => all(`${at(repo)}/pipelines/${p.id}/jobs?include_retried=false`).map((j) => checkOf(j, workflowOf(p), p.id, j.web_url)));
    const ownJobs = `${base()}/${repo}/-/jobs/`.toLowerCase();
    const ownBuilds = `${base()}/${repo}/builds/`.toLowerCase();
    for (const s of all(`${commitAt(repo, sha)}/statuses?all=true`)) {
      const target = (s.target_url ?? "").toLowerCase();
      if (!target.startsWith(ownJobs) && !target.startsWith(ownBuilds)) checks.push(checkOf(s, null, null, s.target_url ?? ""));
    }
    return checks;
  };
  const opened = (repo, limit) => all(`${at(repo)}/merge_requests?state=opened&order_by=created_at&sort=desc&with_merge_status_recheck=true`, limit);
  const diffs = (repo, n, limit) => all(`${mrAt(repo, n)}/diffs`, limit);
  const headRepository = (repo, p) => {
    const n = /^refs\/merge-requests\/(\d+)\//.exec(p.ref)?.[1];
    if (n === void 0) return repo;
    const mr = mergeRequest(repo, n);
    if (!cross(mr)) return repo;
    return mr.source_project_id === null ? null : unless([404], null, () => get(`projects/${mr.source_project_id}`).path_with_namespace);
  };
  const runOf = (repo, p, attempt) => {
    const conclusion = CONCLUSIONS[p.status] ?? null;
    return {
      id: p.id,
      name: workflowOf(p),
      path: ".gitlab-ci.yml",
      workflowId: WORKFLOW,
      event: EVENTS[p.source] ?? p.source,
      status: conclusion ? "completed" : p.status === "running" || p.status === "canceling" ? "in_progress" : "queued",
      conclusion,
      attempt,
      headSha: p.sha,
      headRepository: headRepository(repo, p),
      createdAt: p.created_at,
      updatedAt: p.updated_at,
      url: p.web_url
    };
  };
  const attemptOf = (repo, p) => {
    const names = /* @__PURE__ */ new Map();
    for (const j of all(`${at(repo)}/pipelines/${p.id}/jobs?include_retried=true`)) names.set(j.name, (names.get(j.name) ?? 0) + 1);
    return Math.max(1, ...names.values());
  };
  const associations = (repo) => {
    const levels = /* @__PURE__ */ new Map();
    for (const m of all(`${at(repo)}/members/all`)) if (m.state === "active") levels.set(m.username, Math.max(levels.get(m.username) ?? 0, m.access_level));
    return (login) => {
      const n = levels.get(login ?? "") ?? 0;
      return n >= OWNER ? "OWNER" : n >= 10 ? "MEMBER" : "NONE";
    };
  };
  const discussions = (repo, n) => all(`${mrAt(repo, n)}/discussions`);
  const kept = /* @__PURE__ */ new Map();
  const recent = (key, read) => {
    const now = Date.now();
    for (const [k, v] of kept) if (now - v.at >= TEXT_MS) kept.delete(k);
    const hit = kept.get(key);
    if (hit) return hit.value;
    const value = read();
    kept.set(key, { at: now, value });
    return value;
  };
  const textsOf = (repo, n, cached) => cached ? { notes: recent(`${mrAt(repo, n)} discussions`, () => discussions(repo, n)), of: recent(`${repo} members`, () => associations(repo)) } : { notes: discussions(repo, n), of: associations(repo) };
  const provider = {
    ...gitlabLinks,
    login: () => get("user").username,
    viewerPermission: (repo) => permissionOf(level(project(repo))) ?? "",
    permission: (repo, login) => {
      const id = userId(login);
      const n = id === void 0 ? 0 : unless([404], null, () => get(`${at(repo)}/members/all/${id}`));
      const granted = n && n.state === "active" ? n.access_level : 0;
      return granted >= OWNER ? "admin" : granted >= DEVELOPER ? "write" : granted >= 10 ? "read" : "none";
    },
    admins: (repo) => [...new Set(all(`${at(repo)}/members/all`).filter((m) => m.state === "active" && m.access_level >= OWNER).map((m) => m.username))],
    teamMembers: (org, team) => all(`groups/${encodeURIComponent(team.includes("/") ? team : `${org}/${team}`)}/members/all`).filter((m) => m.state === "active").map((m) => m.username),
    teamSlug: (_orgId, team) => get(`groups/${encodeURIComponent(String(team))}`).full_path,
    ownerAccount: (repo) => {
      const { kind, id } = project(repo).namespace;
      return { type: kind === "user" ? "User" : "Organization", id };
    },
    // GitLab gives its limits in response headers alone and answers 429 past them, which holds the calls: a limit whose reset has passed paces nothing.
    rateLimits: () => ({ core: { limit: 0, remaining: 0, reset: 0 }, graphql: { limit: 0, remaining: 0, reset: 0 } }),
    // A Maintainer changes a project's protection, as a GitHub admin does.
    repository: (repo) => {
      const p = project(repo);
      return { admin: level(p) >= MAINTAINER, defaultBranch: p.default_branch ?? "" };
    },
    // Protected branches and tags, which no one bypasses; one that lets a role push is no pull_request rule. A protected tag's create
    // levels name who may still create it.
    rulesets: (repo) => [
      ...protectedBranches(repo).map((b) => ({ target: "branch", active: true, bypassed: false, include: [`refs/heads/${b.name}`], exclude: [], rules: rulesOf(b) })),
      ...all(`${at(repo)}/protected_tags`).map((t) => ({ target: "tag", active: true, bypassed: false, include: [`refs/tags/${t.name}`], exclude: [], rules: ["update", "deletion", ...t.create_access_levels.every((l) => l.access_level === 0) ? ["creation"] : []] }))
    ],
    // The protected branches that cover branch, the project's merge settings, its approval rules (a tier without them answers 403 or
    // 404: none) and its push rule (Premium). Approvals are required by rule, not by the files changed, so no
    // reviewer is required by file pattern, but for the CODEOWNERS groups of a branch that requires code owner approval; a required pipeline is one, not a named check, and shows in the merge state.
    branchRules: (repo, branch) => {
      const r = noRules();
      const p = project(repo);
      for (const b of protectedBranches(repo).filter((b2) => covers(b2.name, branch))) {
        r.noDeletion = true;
        r.noForcePush ||= !b.allow_force_push;
        r.codeOwners ||= b.code_owner_approval_required === true;
      }
      if (r.codeOwners) try {
        const owners = CODEOWNERS_FILES.reduce((found, f) => found ?? unless([404], null, () => fileText(repo, f, branch)), null);
        const groups = /* @__PURE__ */ new Map();
        const groupId = (path2) => groups.has(path2) ? groups.get(path2) : groups.set(path2, unless([403, 404], null, () => get(`groups/${encodeURIComponent(path2)}`)?.id ?? null)).get(path2);
        r.requiredReviewers = codeOwnerEntries(owners ?? "").flatMap((e) => e.owners.flatMap((o) => {
          const team = groupId(o);
          return team === null ? [] : [{ patterns: e.patterns, team }];
        }));
      } catch {
        r.unread.push("code owner reviewers");
      }
      r.linearHistory = p.merge_method === "ff";
      if (p.merge_trains_enabled === true) r.queue = { kind: "train", method: null, groupSize: null, timeoutMinutes: null };
      r.resolvedThreads = p.only_allow_merge_if_all_discussions_are_resolved === true;
      r.approvals = Math.max(0, ...unless([403, 404], [], () => all(`${at(repo)}/approval_rules`)).map((a) => a.approvals_required));
      const push = unless([404], null, () => unless([403], void 0, () => get(`${at(repo)}/push_rule`)));
      if (push === void 0) r.unread.push("push rule");
      r.signedCommits = push?.reject_unsigned_commits === true;
      if (push?.commit_message_regex) r.commitPattern.push({ operator: "regex", pattern: push.commit_message_regex, negate: false });
      if (push?.commit_message_negative_regex) r.commitPattern.push({ operator: "regex", pattern: push.commit_message_negative_regex, negate: true });
      if (push?.branch_name_regex) r.branchPattern.push({ operator: "regex", pattern: push.branch_name_regex, negate: false });
      return r;
    },
    latestRelease: (repo) => all(`${at(repo)}/releases?order_by=released_at&sort=desc`, 1)[0]?.tag_name ?? null,
    branchTip: (repo, branch) => get(`${at(repo)}/repository/branches/${encodeURIComponent(branch)}`).commit.id,
    branchHead: (repo, branch) => unless([404], null, () => get(`${at(repo)}/repository/branches/${encodeURIComponent(branch)}`).commit.id),
    commit: (repo, sha) => {
      const c = commit(repo, sha);
      return { message: c.message, date: c.committed_date };
    },
    commitDate: (repo, sha) => commit(repo, sha).committed_date ?? "",
    commitParents: (repo, sha) => commit(repo, sha).parent_ids,
    compareStatus: (repo, from, to) => {
      const [a, b] = [commit(repo, from).id, commit(repo, to).id];
      if (a === b) return "identical";
      const shared = unless([404], null, () => get(`${at(repo)}/repository/merge_base?refs[]=${encodeURIComponent(a)}&refs[]=${encodeURIComponent(b)}`).id);
      return shared === a ? "ahead" : shared === b ? "behind" : "diverged";
    },
    // null where GitLab cut the comparison short: the files it leaves out would go unjudged.
    comparedFiles: (repo, from, to) => {
      const { diffs: files, compare_timeout: cut } = get(`${at(repo)}/repository/compare?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
      if (cut !== false || !Array.isArray(files)) return null;
      return files.map((d) => {
        const patch = !d.collapsed && !d.too_large && d.diff.startsWith("@@") ? d.diff : null;
        return { path: d.new_path, previousPath: d.renamed_file ? d.old_path : null, status: d.new_file ? "added" : d.deleted_file ? "removed" : d.renamed_file ? "renamed" : "modified", additions: (patch ?? "").split("\n").filter((line) => line.startsWith("+")).length, patch };
      });
    },
    treeFiles: (repo, ref) => all(`${at(repo)}/repository/tree?recursive=true&pagination=keyset&ref=${encodeURIComponent(ref)}`).filter((f) => f.type === "blob").map((f) => f.path),
    treeLinks: (repo, sha) => ({ truncated: false, links: treeOf(repo, sha).filter((f) => f.mode === "120000").map((f) => [f.path, f.id]) }),
    treeBlobs: (repo, sha, name) => ({ truncated: false, blobs: treeOf(repo, sha).filter((f) => f.type === "blob" && f.mode !== "120000" && mayBeNamed(f.path, name)).map((f) => [f.path, f.id]) }),
    blobText: (repo, sha) => glab(`${at(repo)}/repository/blobs/${encodeURIComponent(sha)}/raw`),
    folderFiles: (repo, folder) => all(`${at(repo)}/repository/tree?pagination=keyset&path=${encodeURIComponent(folder)}`).filter((f) => f.type === "blob").map((f) => f.name),
    rawFile: (repo, name) => fileText(repo, name, "HEAD"),
    triggerEvents: (...ask) => repositoryEvents(() => provider, {
      pulls: (repo, since) => all(`${at(repo)}/merge_requests?state=all&order_by=updated_at&sort=desc&updated_after=${encodeURIComponent(since)}`, 100).map((mr) => ({
        number: mr.iid,
        title: mr.title,
        url: mr.web_url,
        base: mr.target_branch,
        author: mr.author?.username ?? null,
        labels: mr.labels,
        created: mr.created_at,
        closed: mr.closed_at,
        merged: mr.merged_at
      })),
      // The open merge requests, newest first, with whether each conflicts and, where checked is set, the checks of the head pipeline of the PER_POLL newest updated.
      open: (repo, _since, checked) => all(`${at(repo)}/merge_requests?state=opened&order_by=updated_at&sort=desc`, 100).map((mr, i) => ({
        number: mr.iid,
        title: mr.title,
        url: mr.web_url,
        base: mr.target_branch,
        labels: mr.labels,
        head: mr.sha ?? "",
        updated: mr.updated_at,
        conflicted: mr.has_conflicts,
        checks: checked && mr.sha && i < PER_POLL ? commitChecks(repo, mr.sha) : null
      })),
      // Each recently updated merge request's system notes: a draft marked ready, a review requested and an approval.
      pullEvents: (repo, since, event) => all(`${at(repo)}/merge_requests?state=all&order_by=updated_at&sort=desc&updated_after=${encodeURIComponent(since)}`, PER_POLL).flatMap((mr) => all(`${at(repo)}/merge_requests/${mr.iid}/notes?sort=desc&order_by=created_at`, 100).filter((n) => n.system).flatMap((n) => noteEvents(mr, n, event))),
      releases: (repo) => all(`${at(repo)}/releases?order_by=released_at&sort=desc`, 100).map((r) => ({
        id: r.tag_name,
        title: r.name || r.tag_name,
        url: r["_links"]?.self ?? "",
        at: r.upcoming_release ? null : r.released_at
      })),
      runs: (repo, since) => {
        const mrs = /* @__PURE__ */ new Map();
        return all(`${at(repo)}/pipelines?scope=finished&order_by=updated_at&sort=desc&updated_after=${encodeURIComponent(since)}`, 100).map((p) => {
          const n = /^refs\/merge-requests\/(\d+)\//.exec(p.ref)?.[1];
          const mr = n === void 0 ? void 0 : mrs.has(n) ? mrs.get(n) : mrs.set(n, unless([403, 404], null, () => mergeRequest(repo, n))).get(n);
          return {
            id: p.id,
            attempt: 1,
            workflow: workflowOf(p),
            branch: mr?.source_branch ?? p.ref,
            conclusion: CONCLUSIONS[p.status]?.replaceAll("_", "-") ?? null,
            at: p.updated_at,
            url: p.web_url,
            number: p.iid ?? p.id,
            fork: mr === null || mr !== void 0 && cross(mr)
          };
        });
      }
    }, "GitLab")(...ask),
    pullRequests: (repo, { state, head, author: by, limit = 30 }) => all(`${at(repo)}/merge_requests?state=${state === "open" ? "opened" : state}&order_by=created_at&sort=desc${head === void 0 ? "" : `&source_branch=${encodeURIComponent(head)}`}${by === void 0 ? "" : `&author_username=${encodeURIComponent(by)}`}`, limit).map(refOf),
    openPullRequestList: (repo, limit) => opened(repo, limit).map((mr) => {
      const files = diffs(repo, mr.iid, 100).map((d) => ({ path: d.new_path }));
      return { ...openOf(mr, mr.sha ? commitChecks(repo, mr.sha) : []), files, changedFiles: files.length < 100 ? files.length : parseInt(mergeRequest(repo, mr.iid).changes_count ?? "", 10) || files.length };
    }),
    pullRequest: (repo, n) => {
      const mr = mergeRequest(repo, n);
      return {
        number: mr.iid,
        url: mr.web_url,
        title: mr.title,
        state: mr.state === "merged" ? "MERGED" : mr.state === "closed" ? "CLOSED" : "OPEN",
        author: author(mr),
        body: mr.description ?? "",
        headRefName: mr.source_branch,
        headRefOid: mr.sha ?? "",
        baseRefName: mr.target_branch,
        isDraft: mr.draft,
        isCrossRepository: cross(mr),
        labels: labelled(mr),
        mergeStateStatus: mergeState(mr),
        reviewDecision: reviewOf(mr),
        autoMerge: Boolean(mr.auto_merge || mr.merge_when_pipeline_succeeds),
        createdAt: mr.created_at,
        closedAt: mr.closed_at ?? mr.merged_at,
        mergedAt: mr.merged_at,
        // A fast-forward merge makes no commit of its own: the head is the branch's.
        mergeCommit: mr.state === "merged" ? mr.merge_commit_sha ?? mr.squash_commit_sha ?? mr.sha : null
      };
    },
    // GitLab lists a merge request's commits newest first.
    pullRequestCommits: (repo, n) => all(`${mrAt(repo, n)}/commits`).map((c) => c.id).toReversed(),
    // By its link: an issue of another tracker, or of a project this provider does not read, is left out.
    closingIssues: (repo, n) => all(`${mrAt(repo, n)}/closes_issues`).flatMap((i) => {
      const found = gitlabLinks.parseWebUrl(i.web_url ?? "");
      return found?.kind === "issue" ? [{ repo: found.repo, number: found.number }] : [];
    }),
    pullRequestState: (repo, n) => {
      const { state } = mergeRequest(repo, n);
      return { state: state === "merged" || state === "closed" ? "closed" : "open", merged: state === "merged" };
    },
    // The merge of the head into the target's tip, which GitLab makes on this read; it answers 400 for a merge request it cannot merge.
    testMerge: (repo, n) => ({ merge: unless([400], "", () => get(`${mrAt(repo, n)}/merge_ref`).commit_id), head: mergeRequest(repo, n).sha ?? "" }),
    pullRequestFiles: (repo, n) => diffs(repo, n).flatMap((d) => d.old_path === d.new_path ? [d.new_path] : [d.new_path, d.old_path]),
    // GitLab answers 404 for an unsigned commit.
    commitVerifications: (repo, n) => all(`${mrAt(repo, n)}/commits`).map((c) => String(unless([404], "", () => get(`${commitAt(repo, c.id)}/signature`).verification_status).startsWith("verified"))),
    createPullRequest: (repo, head, base2, title, body) => send("POST", `${at(repo)}/merge_requests`, { source_branch: head, target_branch: base2, title, description: inert(body) }).web_url,
    editPullRequestBody: (repo, n, body) => {
      send("PUT", mrAt(repo, n), { description: inert(body) });
    },
    stackPullRequest: () => {
      throw new Error("the GitLab provider builds no stacked merge requests");
    },
    mergeStack: () => {
      throw new Error("the GitLab provider merges no stacked merge requests");
    },
    // sha pins the head; auto_merge is never sent, so GitLab merges now or refuses.
    mergePullRequest: (repo, n, head) => {
      send("PUT", `${mrAt(repo, n)}/merge`, { sha: head, squash: true });
    },
    // A merge train (GitLab's merge queue, Premium: https://docs.gitlab.com/api/merge_trains/): the project has one, the merge request is
    // in its active cars (a 404 for one that never was). Why a car left: the text of the newest system note
    // that says the merge request was removed from the train (the host's words; unverified).
    mergeQueue: (repo, n) => {
      if (project(repo).merge_trains_enabled !== true) return { required: false, queued: false, removed: null };
      const car = unless([404], null, () => get(`${at(repo)}/merge_trains/merge_requests/${mrNumber(n)}`));
      const queued = car !== null && CAR_ACTIVE.includes(car.status);
      if (queued) return { required: true, queued, removed: null };
      const left = all(`${mrAt(repo, n)}/notes?sort=desc&order_by=created_at`, 100).find((x) => x.system && /removed this merge request from the merge train/i.test(x.body));
      return { required: true, queued, removed: left?.body ?? null };
    },
    // The head pinned by sha, and no auto_merge: GitLab adds the merge request at once or refuses, as a merge does.
    // The car is read after the add, as GitLab's response shape is not relied on: no active car gives no entry.
    enqueuePullRequest: (repo, n, head) => {
      const car = `${at(repo)}/merge_trains/merge_requests/${mrNumber(n)}`;
      glab(car, ["-X", "POST", "--input", "-"], JSON.stringify({ sha: head, squash: true }));
      const now = unless([404], null, () => get(car));
      return now !== null && CAR_ACTIVE.includes(now.status) ? mergeRequest(repo, n).sha ?? null : null;
    },
    // The merge trains API has no removal: cancelling the merge request's auto merge takes it out.
    dequeuePullRequest: (repo, n) => {
      glab(`${mrAt(repo, n)}/cancel_auto_merge`, ["-X", "POST"]);
    },
    disableAutoMerge: (repo, n) => {
      glab(`${mrAt(repo, n)}/cancel_auto_merge`, ["-X", "POST"]);
    },
    // A merge request's iid is no issue's number: its labels and notes are its own.
    addPullRequestLabel: (repo, n, name) => {
      send("PUT", mrAt(repo, n), { add_labels: name });
    },
    removePullRequestLabel: (repo, n, name) => {
      const label = mergeRequest(repo, n).labels.find((l) => l.toLowerCase() === name.toLowerCase());
      if (label === void 0) throw httpError(404, `Label ${name} is not on ${repo}!${n}`);
      send("PUT", mrAt(repo, n), { remove_labels: label });
    },
    commentPullRequest: (repo, n, body) => `${mergeRequest(repo, n).web_url}#note_${send("POST", `${mrAt(repo, n)}/notes`, { body: inert(body) }).id}`,
    pullRequestChecks: (n, repo) => {
      const mr = mergeRequest(repo ?? null, n);
      const own = repo ?? gitlabLinks.parseWebUrl(mr.web_url)?.repo;
      if (own === void 0) throw new Error(`merge request ${n} is in no project this provider reads`);
      return mr.sha ? commitChecks(own, mr.sha) : [];
    },
    requestedReviewers: (repo, n) => ({ users: get(`${mrAt(repo, n)}/reviewers`).filter((r) => ["unreviewed", "review_started"].includes(r.state)).map((r) => r.user.username), teams: [] }),
    // An approval stands for head when it came after GitLab saw that head; a change request stands until its reviewer reviews again.
    reviewersAt: (repo, n, head) => {
      const since = all(`${mrAt(repo, n)}/versions`).find((v) => v.head_commit_sha === head)?.created_at;
      const approved = since === void 0 ? [] : get(`${mrAt(repo, n)}/approvals`).approved_by.filter((a) => Date.parse(a.approved_at ?? "") >= Date.parse(since)).map((a) => a.user.username);
      return [...approved, ...get(`${mrAt(repo, n)}/reviewers`).filter((r) => r.state === "requested_changes").map((r) => r.user.username)];
    },
    // reviewer_ids replaces the list, so the reviewers there stay in it. GitLab asks no group for a review.
    requestReviewers: (repo, n, { users, teams }) => {
      if (teams.length) throw new Error(`GitLab requests a review of users, not of groups: ${teams.join(", ")}`);
      const ids = users.map((u) => {
        const id = userId(u);
        if (id === void 0) throw new Error(`GitLab has no user ${u}`);
        return id;
      });
      send("PUT", mrAt(repo, n), { reviewer_ids: [.../* @__PURE__ */ new Set([...get(`${mrAt(repo, n)}/reviewers`).map((r) => r.user.id), ...ids])] });
    },
    // GitLab keeps no review texts: an approval and a change request are each a review without one.
    reviews: (repo, n) => {
      const of = associations(repo);
      const url = gitlabLinks.webUrl(repo, { kind: "pullRequest", number: n });
      const post = (user, when, state) => ({ author: user.username, association: of(user.username), body: "", at: when, url, state });
      return [
        ...get(`${mrAt(repo, n)}/approvals`).approved_by.map((a) => post(a.user, a.approved_at ?? "", "APPROVED")),
        ...get(`${mrAt(repo, n)}/reviewers`).filter((r) => r.state === "requested_changes").map((r) => post(r.user, r.created_at, "CHANGES_REQUESTED"))
      ];
    },
    reviewComments: (repo, n, cached) => {
      const { notes, of } = textsOf(repo, n, cached);
      const url = gitlabLinks.webUrl(repo, { kind: "pullRequest", number: n });
      return notes.flatMap((d) => d.notes.filter((c) => c.type === "DiffNote" && !c.system).map((c) => ({ author: c.author?.username ?? null, association: of(c.author?.username), body: c.body, at: c.created_at, url: `${url}#note_${c.id}`, thread: String(d.notes[0].id), bot: isBot(c.author), path: c.position?.new_path ?? c.position?.old_path ?? null, line: c.position?.new_line ?? c.position?.old_line ?? null, commit: c.position?.head_sha ?? null })));
    },
    // Its notes outside a diff, which GitLab keeps beside the issues' under the merge request's own iid.
    pullRequestComments: (repo, n, cached) => {
      const { notes, of } = textsOf(repo, n, cached);
      const url = gitlabLinks.webUrl(repo, { kind: "pullRequest", number: n });
      return notes.flatMap((d) => d.notes.filter((c) => c.type !== "DiffNote" && !c.system).map((c) => ({ author: c.author?.username ?? null, association: of(c.author?.username), body: c.body, at: c.created_at, url: `${url}#note_${c.id}` }))).sort((a, b) => a.at.localeCompare(b.at));
    },
    pullRequestLabelEvents: (repo, n) => all(`${mrAt(repo, n)}/resource_label_events`).flatMap((e) => e.label?.name && (e.action === "add" || e.action === "remove") ? [{ event: e.action === "add" ? "labeled" : "unlabeled", label: e.label.name, at: e.created_at, by: e.user?.username ?? null }] : []).sort((a, b) => a.at.localeCompare(b.at)),
    unresolvedThreads: (repo, n) => {
      const open = discussions(repo, n).filter((d) => d.notes.some((c) => c.resolvable && !c.resolved));
      if (!open.length) return [];
      const mr = mergeRequest(repo, n);
      return open.map((d) => {
        const first = d.notes[0];
        const last = d.notes.at(-1);
        return {
          // resolveThread takes the id alone, so it names the merge request too.
          id: `${mrAt(repo, n)}/discussions/${d.id}`,
          comment: String(first.id),
          bot: isBot(first.author),
          author: first.author?.username ?? null,
          path: first.position?.new_path ?? first.position?.old_path ?? "",
          line: first.position?.new_line ?? first.position?.old_line ?? null,
          ...first.position?.new_line == null && first.position?.old_line != null ? { left: true } : {},
          outdated: first.position != null && first.position.head_sha !== mr.sha,
          url: `${mr.web_url}#note_${first.id}`,
          body: first.body,
          answeredBy: d.notes.length > 1 && last.body.split("\n").some((l) => l.trim() === AGENT_LINE) ? last.author?.username ?? null : null
        };
      });
    },
    replyInThread: (repo, n, comment, body) => {
      const thread = discussions(repo, n).find((d) => d.notes.some((c) => String(c.id) === String(comment)));
      if (!thread) throw new Error(`merge request ${n} has no thread with comment ${comment}`);
      return `${mergeRequest(repo, n).web_url}#note_${send("POST", `${mrAt(repo, n)}/discussions/${encodeURIComponent(thread.id)}/notes`, { body: inert(body) }).id}`;
    },
    resolveThread: (id) => {
      if (!DISCUSSION_ID.test(id) || id.includes("..") || /%2e/i.test(id)) throw new Error(`invalid GitLab discussion thread id: ${id}`);
      send("PUT", id, { resolved: true });
    },
    runHeadRepository: (repo, id) => headRepository(repo, get(`${at(repo)}/pipelines/${encodeURIComponent(String(id))}`)) ?? "",
    headRuns: (repo, head) => all(`${at(repo)}/pipelines?sha=${encodeURIComponent(head)}`).map((p) => runOf(repo, p, attemptOf(repo, p))),
    branchRuns: (repo, branch) => all(`${at(repo)}/pipelines?ref=${encodeURIComponent(branch)}`).map((p) => runOf(repo, p, 1)),
    completedRuns: (repo, branch) => all(`${at(repo)}/pipelines?ref=${encodeURIComponent(branch)}&scope=finished`, 100).map((p) => runOf(repo, p, 1)),
    activeWorkflows: () => [WORKFLOW],
    runJobs: (repo, id) => all(`${at(repo)}/pipelines/${encodeURIComponent(String(id))}/jobs`).map((j) => ({ id: j.id, name: j.name, conclusion: ended(j.status, j.allow_failure)?.toLowerCase() ?? null, startedAt: j.started_at, completedAt: j.finished_at, steps: [] })),
    jobLog: (repo, id) => glab(`${at(repo)}/jobs/${encodeURIComponent(String(id))}/trace`),
    rerunFailed: (repo, id) => {
      glab(`${at(repo)}/pipelines/${encodeURIComponent(String(id))}/retry`, ["-X", "POST"]);
    },
    // Below Ultimate GitLab answers 403 or 404. A finding without an id has no page.
    // shortcut: vulnerability_findings REST is deprecated in favor of GraphQL project.vulnerabilities; move with the polled reads before GitLab leaves experimental.
    alerts: (repo, kind) => unless([403, 404], [], () => all(`${at(repo)}/vulnerability_findings`)).filter((f) => f.id !== null && (f.state === void 0 || ["detected", "confirmed"].includes(f.state)) && REPORTS[kind].includes(f.report_type)).map((f) => ({ number: f.id, severity: SEVERITIES.has(f.severity) ? f.severity : null, ecosystem: null, package: f.location?.dependency?.package?.name ?? null, manifest: kind === "dependabot" ? f.location?.file ?? null : null, patched: null })),
    // The projects the authenticated user is a member of, directly below owner.
    ownerRepositories: (owner) => all("projects?membership=true").filter((p) => p.namespace.full_path.toLowerCase() === owner.toLowerCase()).map((p) => ({ nameWithOwner: p.path_with_namespace, isArchived: p.archived, isFork: Boolean(p.forked_from_project), viewerPermission: permissionOf(level(p)) })),
    defaultBranch: (repo, paths) => {
      const name = project(repo).default_branch;
      if (!name) return null;
      const commits = all(`${at(repo)}/repository/commits?ref_name=${encodeURIComponent(name)}`, 100);
      const oid = commits[0]?.id;
      if (oid === void 0) return null;
      const files = paths.map((file) => {
        const text = unless([404], null, () => fileText(repo, file, oid));
        return text !== null && /[\0�]/.test(text) ? false : text;
      });
      return { name, head: { oid, state: stateOf(commit(repo, oid).status), history: commits.map((c) => ({ oid: c.id, bot: /^(project|group)_\d+_bot/.test(c.author_email ?? "") })) }, files };
    },
    defaultBranchHead: (repo) => {
      const name = project(repo).default_branch;
      return name ? get(`${at(repo)}/repository/branches/${encodeURIComponent(name)}`).commit.id : null;
    },
    openPullRequests: (asks) => asks.map(({ repo, list }) => unless([404], null, () => {
      const name = project(repo).default_branch;
      const tip = name ? commit(repo, name) : null;
      const mrs = opened(repo);
      return { count: mrs.length, prs: list > 0 ? mrs.slice(0, list).map((mr) => openOf(mr, mr.sha ? commitChecks(repo, mr.sha) : [])) : null, head: tip && { oid: tip.id, state: stateOf(tip.status) } };
    })),
    commitChecks,
    recentPullRequestChecks: (repo) => all(`${at(repo)}/merge_requests?state=all&order_by=updated_at&sort=desc`, 20).filter((mr) => mr.sha && ["opened", "merged"].includes(mr.state)).flatMap((mr) => commitChecks(repo, mr.sha)),
    headFiles: (repo, numbers) => numbers.flatMap((number) => unless([404], [], () => [{ number, head: mergeRequest(repo, number).sha ?? "", files: diffs(repo, number, 100).map((d) => d.new_path) }])),
    pullRequestDigest: (repo, numbers) => JSON.stringify(numbers.map((n) => unless([404], null, () => {
      const mr = mergeRequest(repo, n);
      return [mr.sha, mr.state, mr.draft, mr.detailed_merge_status, mr.updated_at, mr.sha ? all(`${commitAt(repo, mr.sha)}/statuses?all=true`).map((s) => `${s.id} ${s.status}`) : []];
    })))
  };
  return provider;
};
export {
  gitlab,
  gitlabLinks,
  glabProgram,
  level,
  permissionOf
};
