import { execFileSync } from "node:child_process";
import { executable } from "../../../core/git.mjs";
import { escaped, keep, RATE_LIMIT, watcherEnv } from "../../../core/policy.mjs";
import { validLogin } from "../../../core/precheck.mjs";
import { AGENT_LINE } from "../../../core/thread.mjs";
import { githubRepositoryEvents } from "./repository-events.mjs";
import { noRules } from "../contract.mjs";
const ghProgram = () => executable("gh");
const plain = (env) => ({ ...env ? env() : process.env, GH_FORCE_TTY: void 0, CLICOLOR_FORCE: void 0 });
const runner = (options = {}) => {
  const { tool = "gh", program: file, env, stderr = "pipe", ...limits } = options;
  const call = (args, input) => {
    const gh = file ?? executable(tool);
    if (!gh) throw new Error(`${tool} is in no absolute folder of PATH`);
    const stdio = stderr === "echo" ? { input: input ?? "" } : { input, stdio: [input === void 0 ? "ignore" : "pipe", "pipe", stderr] };
    return execFileSync(gh, args, { ...stdio, encoding: "utf8", env: plain(env), maxBuffer: 64 << 20, timeout: 12e4, killSignal: "SIGKILL", windowsHide: true, ...limits });
  };
  return file ? call : Object.assign(call, { of: (other) => runner({ ...options, tool: other }) });
};
const RATE_WAIT = 6e4;
const RATE_WAIT_MAX = 60 * 6e4;
function rateGate(run, log, now = Date.now, host2 = "GitHub") {
  let until = 0;
  let wait = RATE_WAIT;
  let reason = "after a rate limit";
  const paused = () => now() < until;
  const why = () => reason;
  const hold = (at) => {
    if (at <= until) return false;
    until = at;
    reason = `to keep the ${host2} budget`;
    return true;
  };
  const call = (...args) => {
    if (paused()) throw new Error(`${host2} calls paused until ${new Date(until).toISOString()} ${reason}`);
    try {
      const out = run(...args);
      wait = RATE_WAIT;
      return out;
    } catch (e) {
      const first = String(e.stderr || e.message).trim().split("\n")[0] ?? "";
      if (RATE_LIMIT.test(first)) {
        until = Math.max(until, now() + wait);
        reason = "after a rate limit";
        wait = Math.min(wait * 2, RATE_WAIT_MAX);
        log(`${host2} rate limit (${first}): no ${host2} call until ${new Date(until).toISOString()}`);
      }
      throw e;
    }
  };
  return Object.assign(call, { paused, why, hold });
}
const standalone = () => runner({ stderr: "echo" });
const free = runner({ env: watcherEnv });
const calls = { rest: 0, graphql: 0, unchanged: 0 };
let warn = (line) => {
  console.error(line);
};
const onRateLimit = (say) => {
  warn = say;
};
const gate = rateGate((args, input) => {
  calls[args[0] === "pr" || args[0] === "issue" || args[1] === "graphql" ? "graphql" : "rest"]++;
  return free(args, input);
}, (line) => warn(line));
const gates = /* @__PURE__ */ new Map();
const of = (tool) => {
  const known = gates.get(tool) ?? rateGate(runner({ tool, env: watcherEnv }), (line) => warn(line), Date.now, tool);
  gates.set(tool, known);
  return known;
};
const budget = Object.assign((args, input) => args[1] === "rate_limit" ? free(args, input) : gate(args, input), { paused: gate.paused, why: gate.why, hold: gate.hold, of });
const parsed = (out) => out.split("\n").filter(Boolean).map((line) => JSON.parse(line));
const listed = (out) => out.split("\n").filter(Boolean);
const PAGE = 100;
const answers = /* @__PURE__ */ new Map();
function conditional(run, path2, jq, newest = false) {
  const url = `${path2}${path2.includes("?") ? "&" : "?"}per_page=${PAGE}`;
  const key = `${url} ${jq}`;
  const known = answers.get(key);
  let out;
  try {
    out = run(["api", "-i", ...known ? ["-H", `If-None-Match: ${known.etag}`] : [], url, "--jq", `length, (${jq})`]);
  } catch (e) {
    if (!known || !/^HTTP\/\S+ 304\b/.test(String(e.stdout ?? ""))) throw e;
    calls.unchanged++;
    return parsed(keep(answers, key, known).out);
  }
  const split = /\r?\n\r?\n/.exec(out);
  const head = split ? out.slice(0, split.index) : out;
  const [length = "", ...items] = (split ? out.slice(split.index + split[0].length) : "").split("\n");
  if (!newest && Number(length) >= PAGE) {
    answers.delete(key);
    return parsed(run(["api", "--paginate", url, "--jq", jq]));
  }
  const body = items.join("\n");
  const etag = /^etag:[ \t]*(\S.*?)[ \t]*$/im.exec(head)?.[1];
  if (etag) keep(answers, key, { etag, out: body });
  else answers.delete(key);
  return parsed(body);
}
const mergeMethodOf = (m) => ["merge", "squash", "rebase"].find((x) => x === String(m).toLowerCase()) ?? null;
const status = (e) => String(e.stderr ?? e.message ?? "");
const MB = 1024 * 1024;
function githubBranchRules(read, repo, branch) {
  const at = `repos/${repo}/branches/${encodeURIComponent(branch)}`;
  const r = noRules();
  const all = read(`repos/${repo}/rules/branches/${encodeURIComponent(branch)}`, ".[]");
  const exempt = /* @__PURE__ */ new Set();
  for (const id of new Set(all.flatMap((x) => x.ruleset_id ?? []))) {
    let set;
    try {
      [set] = read(`repos/${repo}/rulesets/${id}`, "{name, bypass: .current_user_can_bypass}");
    } catch (e) {
      if (!/HTTP 40[34]/.test(status(e)) || RATE_LIMIT.test(status(e))) throw e;
    }
    if (set?.bypass === "exempt") exempt.add(id);
    if (set?.bypass === "always") r.bypassed.push(set.name);
  }
  const methods = (list) => {
    r.mergeMethods = (r.mergeMethods ?? ["merge", "squash", "rebase"]).filter((m) => list.includes(m));
  };
  const reviews = (approvals = 0, codeOwners = false, lastPush = false, threads = false) => {
    r.approvals = Math.max(r.approvals, approvals);
    r.codeOwners ||= codeOwners;
    r.lastPushApproval ||= lastPush;
    r.resolvedThreads ||= threads;
  };
  const bind = (check, app) => {
    if (app != null && app > 0 && !r.bound.some((b) => b.check === check && b.app === app)) r.bound.push({ check, app });
  };
  const least = (a, b) => a === null ? b : Math.min(a, b);
  for (const { type, ruleset_id, parameters: p = {} } of all) {
    if (ruleset_id !== void 0 && exempt.has(ruleset_id)) continue;
    const pattern = () => ({ operator: p["operator"], pattern: String(p["pattern"]), negate: p["negate"] === true });
    switch (type) {
      case "required_signatures":
        r.signedCommits = true;
        break;
      case "required_linear_history":
        r.linearHistory = true;
        break;
      case "non_fast_forward":
        r.noForcePush = true;
        break;
      case "deletion":
        r.noDeletion = true;
        break;
      case "merge_queue":
        r.queue = { kind: "queue", method: mergeMethodOf(p["merge_method"]), groupSize: Number(p["max_entries_to_merge"]) || null, timeoutMinutes: Number(p["check_response_timeout_minutes"]) || null };
        break;
      case "required_status_checks":
        for (const c of p["required_status_checks"] ?? []) {
          r.requiredChecks.push(c.context);
          bind(c.context, c.integration_id);
        }
        break;
      case "commit_message_pattern":
        r.commitPattern.push(pattern());
        break;
      case "branch_name_pattern":
        r.branchPattern.push(pattern());
        break;
      case "file_path_restriction":
        r.pathLimits.paths.push(...p["restricted_file_paths"] ?? []);
        break;
      case "file_extension_restriction":
        r.pathLimits.extensions.push(...p["restricted_file_extensions"] ?? []);
        break;
      case "max_file_path_length":
        r.pathLimits.maxPathLength = least(r.pathLimits.maxPathLength, Number(p["max_file_path_length"]));
        break;
      case "max_file_size":
        r.pathLimits.maxFileSize = least(r.pathLimits.maxFileSize, Number(p["max_file_size"]) * MB);
        break;
      case "pull_request": {
        for (const x of p["required_reviewers"] ?? []) if (x.reviewer.type === "Team") r.requiredReviewers.push({ patterns: x.file_patterns, team: x.reviewer.id });
        reviews(Number(p["required_approving_review_count"] ?? 0), p["require_code_owner_review"] === true, p["require_last_push_approval"] === true, p["required_review_thread_resolution"] === true);
        if (Array.isArray(p["allowed_merge_methods"])) methods(p["allowed_merge_methods"]);
        break;
      }
      default:
        r.other.push(type);
    }
  }
  const [branchRead] = read(at, "{protected, checks: (.protection.required_status_checks // {})}");
  const { protected: guarded = false, checks = {} } = branchRead ?? {};
  if (checks.enforcement_level !== "off") {
    r.requiredChecks.push(...checks.contexts ?? []);
    for (const c of checks.checks ?? []) bind(c.context, c.app_id);
  }
  if (guarded) {
    let c;
    try {
      [c] = read(`${at}/protection`, ".");
    } catch (e) {
      if (/HTTP 403|HTTP 404/.test(status(e)) && !/Branch not protected/.test(status(e)) && !RATE_LIMIT.test(status(e))) r.unread.push("classic branch protection");
      else if (!/Branch not protected/.test(status(e))) throw e;
    }
    if (c) {
      r.signedCommits ||= c.required_signatures?.enabled === true;
      r.linearHistory ||= c.required_linear_history?.enabled === true;
      r.noForcePush ||= c.allow_force_pushes?.enabled === false;
      r.noDeletion ||= c.allow_deletions?.enabled === false;
      const v = c.required_pull_request_reviews;
      reviews(v?.required_approving_review_count ?? 0, v?.require_code_owner_reviews === true, v?.require_last_push_approval === true, c.required_conversation_resolution?.enabled === true);
    }
  }
  r.requiredChecks = [...new Set(r.requiredChecks)];
  r.other = [...new Set(r.other)];
  return r;
}
const THREADS = "query($owner: String!, $name: String!, $n: Int!, $endCursor: String) { repository(owner: $owner, name: $name) { pullRequest(number: $n) { reviewThreads(first: 100, after: $endCursor) { nodes { id isResolved isOutdated path line diffSide comments(first: 1) { nodes { fullDatabaseId author { __typename login } url body } } newest: comments(last: 1) { totalCount nodes { author { __typename login } body } } } pageInfo { hasNextPage endCursor } } } } }";
const UNRESOLVED = `.data.repository.pullRequest.reviewThreads.nodes[] | select(.isResolved | not) | .comments.nodes[0] as $c | .newest as $r | {id, comment: ($c.fullDatabaseId // null), path: (.path // ""), line} + (if .diffSide == "LEFT" then {left: true} else {} end) + {outdated: .isOutdated, author: (if $c.author.__typename == "Bot" then "\\($c.author.login)[bot]" else $c.author.login end), bot: ($c.author.__typename == "Bot"), url: ($c.url // ""), body: ($c.body // ""), answeredBy: (if $r.totalCount > 1 and (($r.nodes[0].body // "") | split("\\n") | any(.[]; gsub("^\\\\s+|\\\\s+$"; "") == ${JSON.stringify(AGENT_LINE)})) then (if $r.nodes[0].author.__typename == "Bot" then "\\($r.nodes[0].author.login)[bot]" else ($r.nodes[0].author.login // null) end) else null end)}`;
const RESOLVE = "mutation($id: ID!) { resolveReviewThread(input: { threadId: $id }) { thread { id } } }";
const CONTEXT = "... on CheckRun { name status conclusion startedAt completedAt detailsUrl checkSuite { app { slug databaseId } workflowRun { databaseId workflow { name } } } } ... on StatusContext { context state createdAt targetUrl creator { kind: __typename login } }";
const checkOf = (c) => {
  if (c.context !== void 0) {
    const pending = ["PENDING", "EXPECTED"].includes(c.state ?? "");
    return { name: c.context, workflow: null, state: pending ? "pending" : "completed", conclusion: pending ? null : c.state ?? null, runId: null, startedAt: c.createdAt ?? "", completedAt: "", url: c.targetUrl ?? "", by: !c.creator ? null : c.creator.kind === "Bot" ? `app/${c.creator.login}` : c.creator.login };
  }
  const done = c.status === "COMPLETED";
  const run = c.checkSuite?.workflowRun;
  const link = githubLinks.parseWebUrl(c.detailsUrl ?? "");
  return { name: c.name ?? "", workflow: run?.workflow.name ?? "", state: done ? "completed" : "pending", conclusion: done ? c.conclusion ?? null : null, runId: run?.databaseId ?? (link?.kind === "run" ? link.number : null), startedAt: c.startedAt ?? "", completedAt: c.completedAt ?? "", url: c.detailsUrl ?? "", by: c.checkSuite?.app ? `app/${c.checkSuite.app.slug}` : null, ...c.checkSuite?.app?.databaseId ? { appId: c.checkSuite.app.databaseId } : {} };
};
const CONTEXTS = `query($owner: String!, $name: String!, $oid: GitObjectID!, $endCursor: String) { repository(owner: $owner, name: $name) { object(oid: $oid) { ... on Commit { statusCheckRollup { contexts(first: 100, after: $endCursor) { nodes { ${CONTEXT} } pageInfo { hasNextPage endCursor } } } } } } }`;
const PR_CHECKS = `query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { pullRequests(states: [OPEN, MERGED], first: 20, orderBy: { field: UPDATED_AT, direction: DESC }) { nodes { commits(last: 1) { nodes { commit { statusCheckRollup { contexts(first: 100) { nodes { ${CONTEXT} } } } } } } } } } }`;
const HEAD_QUERY = "query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { defaultBranchRef { target { oid } } } }";
const DISCOVER = "query($owner: String!, $endCursor: String) { repositoryOwner(login: $owner) { repositories(first: 100, after: $endCursor, ownerAffiliations: [OWNER]) { nodes { nameWithOwner isArchived isFork viewerPermission } pageInfo { hasNextPage endCursor } } } }";
const BRANCH_QUERY = (paths) => `query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { defaultBranchRef { name target { ... on Commit { oid statusCheckRollup { state } history(first: 100) { nodes { oid author { email } } } } } } ${paths.map((path2, i) => `f${i}: object(expression: ${JSON.stringify(`HEAD:${path2}`)}) { ... on Blob { text isTruncated } }`).join(" ")} } }`;
const PR_NODE = `number url title author { kind: __typename login } headRefName headRefOid baseRefName isDraft isCrossRepository labels(first: 100) { nodes { name } } mergeable mergeStateStatus reviewDecision createdAt updatedAt commits(last: 1) { nodes { commit { statusCheckRollup { contexts(first: 100) { nodes { ${CONTEXT} } } } } } }`;
const listedPr = ({ author, labels, reviewDecision, commits, ...pr }) => ({
  ...pr,
  author: author && { login: author.kind === "Bot" ? `app/${author.login}` : author.login },
  labels: labels.nodes,
  reviewDecision: reviewDecision ?? "",
  checks: (commits.nodes[0]?.commit.statusCheckRollup?.contexts.nodes ?? []).map(checkOf)
});
const DIGEST = "headRefOid state isDraft mergeable updatedAt reviews { totalCount } commits(last: 1) { nodes { commit { statusCheckRollup { state contexts(first: 1) { checkRunCountsByState { state count } statusContextCountsByState { state count } } } } } }";
const PR_LIST = "number,url,title,author,headRefName,headRefOid,baseRefName,isDraft,isCrossRepository,labels,mergeable,mergeStateStatus,reviewDecision,statusCheckRollup,createdAt,updatedAt,files,changedFiles";
const rolledUp = (c) => {
  if (c.context !== void 0) return checkOf({ context: c.context, state: c.state ?? "", createdAt: c.startedAt ?? "", targetUrl: c.targetUrl ?? "" });
  const run = githubLinks.parseWebUrl(c.detailsUrl ?? "");
  return { ...checkOf({ name: c.name ?? "", status: c.status ?? "", conclusion: c.conclusion ?? null, startedAt: c.startedAt ?? "", completedAt: c.completedAt ?? "", detailsUrl: c.detailsUrl ?? "" }), workflow: c.workflowName ?? "", runId: run?.kind === "run" ? run.number : null };
};
const ENDED = /* @__PURE__ */ new Set(["STARTUP_FAILURE", "STALE"]);
const BUCKETS = { pass: "SUCCESS", skipping: "SKIPPED", cancel: "CANCELLED", fail: "FAILURE" };
const PR_VIEW = "number,url,state,title,author,body,headRefName,headRefOid,baseRefName,isDraft,isCrossRepository,labels,mergeStateStatus,reviewDecision,autoMergeRequest,createdAt,closedAt,mergedAt,mergeCommit";
const HERE = "{owner}/{repo}";
const ownerName = (repo) => {
  const [owner = "", name = ""] = repo.split("/");
  return { owner, name };
};
const RULESET = '{target: (.target // "branch"), active: (.enforcement == "active"), bypassed: (.current_user_can_bypass == "always" or .current_user_can_bypass == "exempt"), include: (.conditions.ref_name.include // []), exclude: (.conditions.ref_name.exclude // []), rules: [.rules[]?.type]}';
const RUN = "{id, name, path, workflowId: .workflow_id, event, status, conclusion, attempt: .run_attempt, headSha: .head_sha, headRepository: (.head_repository.full_name // null), createdAt: .created_at, updatedAt: .updated_at, url: .html_url}";
const ALERTS = { dependabot: "dependabot/alerts?state=open", "code-scanning": "code-scanning/alerts?state=open", "secret-scanning": "secret-scanning/alerts?state=open&hide_secret=true" };
const POST = (at) => `{author: .user.login, association: .author_association, body: (.body // ""), at: ${at}, url: .html_url}`;
const TEXTS = (repo, n, list) => `repos/${repo}/pulls/${n}/${list}`;
const ISSUE_TEXTS = (repo, n, list) => `repos/${repo}/issues/${n}/${list}`;
const REPO_NAME = /^[A-Za-z0-9][A-Za-z0-9-]*\/(?!\.\.?$)[A-Za-z0-9._-]+$/;
const normal = (name) => {
  const lower = name.toLowerCase();
  return lower.endsWith(".github.com") ? "github.com" : lower;
};
const host = () => normal(process.env["GH_HOST"] || "github.com");
const ours = (name) => normal(name).replace(/^www\./, "") === host().replace(/^www\./, "");
const path = (page) => {
  switch (page.kind) {
    case "issue":
      return `issues/${page.number}`;
    case "pullRequest":
      return `pull/${page.number}`;
    case "run":
      return `actions/runs/${page.number}`;
    case "commit":
      return `commit/${page.sha}`;
    case "checks":
      return `commit/${page.sha}/checks`;
    case "alert":
      return `security/${page.alert}/${page.number}`;
  }
};
const githubLinks = {
  webUrl: (repo, page) => `https://${host()}/${repo}/${path(page)}`,
  cloneUrl: (repo) => `https://${host()}/${repo}.git`,
  origin: () => `https://${host()}`,
  closingLine: (repo, n) => `Closes ${repo}#${n}`,
  // As gh reads a remote: a URL with a scheme, or the scp form [user@]host:path, whose path is exactly owner/repo once the slashes
  // around it and a .git suffix are dropped. An scp host without a dot, or gh's host with a -suffix, is an ssh alias of it.
  // ssh.github.com, github.com's ssh endpoint on port 443, is github.com.
  parseRepository: (url) => {
    const scheme = /^(?:https?|ssh|git|git\+ssh|git\+https):\/\/(?:[^@/?#\\\s]*@)?([a-z0-9._-]*)(?::\d*)?(\/.*)?$/i.exec(url);
    const scp = scheme || /^[a-z][a-z0-9+.-]*:\/\/|^[a-z]:[\\/]/i.test(url) ? null : /^(?:[^@/:\s]+@)?([^@/:\s]+):(.*)$/.exec(url);
    const named = (scheme?.[1] ?? scp?.[1])?.toLowerCase();
    const gh = host();
    const alias = scp !== null && named !== void 0 && !(named.startsWith(`${gh}-`) ? named.slice(gh.length) : named).includes(".");
    if (!(named !== void 0 && ours(named)) && !alias) return void 0;
    const parts = (scheme ? scheme[2] ?? "" : scp?.[2])?.replace(/^\/+|\/+$/g, "").split("/");
    if (parts?.length !== 2) return void 0;
    const name = `${parts[0]}/${parts[1]?.replace(/\.git$/, "")}`;
    return REPO_NAME.test(name) ? name : void 0;
  },
  parseWebUrl: (url) => {
    const [, at = "", repo = "", path2, n, run] = /^https:\/\/([^/?#\\@]+)\/([^/?#]+\/[^/?#]+)\/(?:(issues|pull)\/([1-9][0-9]{0,15})$|actions\/runs\/([1-9][0-9]{0,15})(?:[/?#]|$))/.exec(url) ?? [];
    if (!ours(at) || !REPO_NAME.test(repo)) return void 0;
    const found = Number(n ?? run);
    if (!Number.isSafeInteger(found)) return void 0;
    return { repo, kind: path2 === "pull" ? "pullRequest" : path2 === "issues" ? "issue" : "run", number: found };
  }
};
const QUEUE = "query($owner: String!, $name: String!, $n: Int!) { repository(owner: $owner, name: $name) { pullRequest(number: $n) { isMergeQueueEnabled isInMergeQueue timelineItems(last: 1, itemTypes: [REMOVED_FROM_MERGE_QUEUE_EVENT]) { nodes { ... on RemovedFromMergeQueueEvent { reason } } } } } }";
const ENQUEUE = "mutation($id: ID!, $head: GitObjectID!) { enqueuePullRequest(input: { pullRequestId: $id, expectedHeadOid: $head }) { mergeQueueEntry { pullRequest { headRefOid } } } }";
const STACKS_API = "X-GitHub-Api-Version: 2026-03-10";
const DEQUEUE = "mutation($id: ID!) { dequeuePullRequest(input: { id: $id }) { clientMutationId } }";
const github = (run) => {
  const gh = (...args) => run(args);
  const graphql = (query, variables = {}, read = {}) => gh(
    "api",
    "graphql",
    ...read.paginate ? ["--paginate"] : [],
    "-f",
    `query=${query}`,
    ...Object.entries(variables).flatMap(([k, v]) => [typeof v === "number" ? "-F" : "-f", `${k}=${v}`]),
    ...read.jq === void 0 ? [] : ["--jq", read.jq]
  );
  const nodeId = (repo, n) => gh("pr", "view", String(n), "-R", repo, "--json", "id", "--jq", ".id").trim();
  const texts = (path2, jq, cached) => cached ? conditional(run, path2, jq) : parsed(gh("api", path2, "--paginate", "--jq", jq));
  const provider = {
    ...githubLinks,
    login: () => gh("api", "user", "--jq", ".login").trim(),
    viewerPermission: (repo) => gh("repo", "view", repo, "--json", "viewerPermission", "--jq", ".viewerPermission").trim(),
    permission: (repo, login) => {
      if (!validLogin(login)) return "none";
      try {
        return JSON.parse(gh("api", `repos/${repo}/collaborators/${encodeURIComponent(login)}/permission`)).permission;
      } catch (error) {
        if (/is not a user \(HTTP 404\)/.test(String(error.stderr ?? ""))) return "none";
        throw error;
      }
    },
    admins: (repo) => listed(gh("api", "--paginate", `repos/${repo}/collaborators?permission=admin&per_page=100`, "--jq", ".[].login")),
    teamMembers: (org, team) => listed(gh("api", `orgs/${org}/teams/${team}/members`, "--paginate", "--jq", ".[].login")),
    teamSlug: (orgId, team) => gh("api", `organizations/${orgId}/team/${team}`, "--jq", ".slug").trim(),
    ownerAccount: (repo) => JSON.parse(gh("api", `repos/${repo}`, "--jq", "{type: .owner.type, id: .owner.id}")),
    rateLimits: () => JSON.parse(gh("api", "rate_limit", "--jq", ".resources | {core, graphql}")),
    repository: (repo) => JSON.parse(gh("api", `repos/${repo}`, "--jq", '{admin: (.permissions.admin == true), defaultBranch: (.default_branch // "")}')),
    // The list names each ruleset; its conditions and rules come with the ruleset alone.
    // A ruleset deleted between the list and its read answers 404 and protects nothing; any other failed read throws.
    rulesets: (repo) => listed(gh("api", "--paginate", `repos/${repo}/rulesets`, "--jq", ".[].id")).flatMap((id) => {
      try {
        return [JSON.parse(gh("api", `repos/${repo}/rulesets/${id}`, "--jq", RULESET))];
      } catch (error) {
        if (/HTTP 404/.test(error.stderr ?? "")) return [];
        throw error;
      }
    }),
    branchRules: (repo, branch) => githubBranchRules((path2, jq) => conditional(run, path2, jq), repo, branch),
    // GitHub answers 404 for a repository without a release.
    latestRelease: (repo) => {
      try {
        return gh("api", `repos/${repo}/releases/latest`, "--jq", ".tag_name").trim() || null;
      } catch (error) {
        if (/HTTP 404/.test(error.stderr ?? "")) return null;
        throw error;
      }
    },
    branchTip: (repo, branch) => gh("api", `repos/${repo}/git/ref/heads/${branch.split("/").map(encodeURIComponent).join("/")}`, "--jq", ".object.sha").trim(),
    branchHead: (repo, branch) => JSON.parse(gh("api", `repos/${repo}/git/matching-refs/heads/${branch}`)).find((r) => r.ref === `refs/heads/${branch}`)?.object.sha ?? null,
    commit: (repo, sha) => JSON.parse(gh("api", `repos/${repo}/commits/${sha}`, "--jq", "{message: .commit.message, date: (.commit.committer.date // null)}")),
    commitDate: (repo, sha) => gh("api", `repos/${repo}/commits/${sha}`, "--jq", ".commit.committer.date").trim(),
    commitParents: (repo, sha) => listed(gh("api", `repos/${repo}/commits/${sha}`, "--jq", ".parents[].sha")),
    compareStatus: (repo, base, head, onePage) => gh("api", `repos/${repo}/compare/${base}...${head}${onePage ? "?per_page=1" : ""}`, "--jq", ".status").trim(),
    comparedFiles: (repo, base, head) => JSON.parse(gh("api", `repos/${repo}/compare/${base}...${head}`, "--jq", ".files | if . == null then null else map({path: .filename, previousPath: .previous_filename, status, additions, patch}) end")),
    treeFiles: (repo, ref) => listed(gh("api", `repos/${repo}/git/trees/${encodeURIComponent(ref)}?recursive=1`, "--jq", '.tree[] | select(.type == "blob") | .path')),
    treeLinks: (repo, sha) => JSON.parse(gh("api", `repos/${repo}/git/trees/${sha}?recursive=1`, "--jq", '{truncated, links: [.tree[] | select(.mode == "120000") | [.path, .sha]]}')),
    treeBlobs: (repo, sha, name) => JSON.parse(gh("api", `repos/${repo}/git/trees/${sha}?recursive=1`, "--jq", `{truncated, blobs: [.tree[] | select(.type == "blob" and .mode != "120000" and ((.path | split("/") | last) as $s | ($s | ascii_downcase) == ${JSON.stringify(name.toLowerCase())} or ($s | test("[^\\\\x00-\\\\x7f]")))) | [.path, .sha]]}`)),
    blobText: (repo, sha) => Buffer.from(gh("api", `repos/${repo}/git/blobs/${sha}`, "--jq", ".content"), "base64").toString(),
    folderFiles: (repo, path2) => listed(gh("api", `repos/${repo}/contents/${path2}`, "--jq", 'if type == "array" then .[] | select(.type == "file") | .name else empty end')),
    rawFile: (repo, path2) => gh("api", "-H", "Accept: application/vnd.github.raw+json", `repos/${repo}/contents/${path2}`),
    triggerEvents: (...ask) => githubRepositoryEvents((path2, jq, newest) => conditional(run, path2, jq, newest), () => provider)(...ask),
    pullRequests: (repo, { state, head, author, limit }) => {
      const by = author === void 0 ? [] : author.startsWith("app/") ? ["--app", author.slice(4)] : ["--author", author];
      return JSON.parse(gh("pr", "list", "-R", repo, ...head === void 0 ? [] : ["--head", head], "--state", state, ...by, ...limit === void 0 ? [] : ["--limit", String(limit)], "--json", "number,title,url,headRefName,headRefOid,isCrossRepository,labels,createdAt,closedAt")).map((pr) => ({ ...pr, labels: pr.labels.map((l) => ({ name: l.name })), closedAt: pr.closedAt && !pr.closedAt.startsWith("0001-") ? pr.closedAt : null }));
    },
    openPullRequestList: (repo, limit) => JSON.parse(gh("pr", "list", "-R", repo, "--state", "open", "--limit", String(limit), "--json", PR_LIST)).map(({ statusCheckRollup, labels, author, ...pr }) => ({ ...pr, author: author && { login: author.login }, labels: labels.map((l) => ({ name: l.name })), checks: (statusCheckRollup ?? []).map(rolledUp) })),
    pullRequest: (repo, n) => {
      const pr = JSON.parse(gh("pr", "view", String(n), "-R", repo, "--json", PR_VIEW));
      const { autoMergeRequest, mergeCommit, author, labels, ...rest } = pr;
      const time = (at) => at && !at.startsWith("0001-") ? at : null;
      return { ...rest, author: author && { login: author.login }, labels: labels.map((l) => ({ name: l.name })), closedAt: time(rest.closedAt), mergedAt: time(rest.mergedAt), autoMerge: Boolean(autoMergeRequest), mergeCommit: mergeCommit?.oid ?? null };
    },
    pullRequestCommits: (repo, n) => listed(gh("pr", "view", String(n), "-R", repo, "--json", "commits", "--jq", ".commits[].oid")),
    closingIssues: (repo, n) => JSON.parse(gh("pr", "view", String(n), "-R", repo, "--json", "closingIssuesReferences", "--jq", '[.closingIssuesReferences[] | {repo: (.repository.owner.login + "/" + .repository.name), number}]')),
    pullRequestState: (repo, n) => {
      const [state = "", merged] = gh("api", `repos/${repo}/pulls/${n}`, "--jq", '.state + " " + (.merged | tostring)').trim().split(" ");
      return { state, merged: merged === "true" };
    },
    testMerge: (repo, n) => {
      const [head = "", merge = ""] = gh("api", `repos/${repo}/pulls/${n}`, "--jq", '.head.sha, .merge_commit_sha // ""').split("\n");
      return { head, merge };
    },
    pullRequestFiles: (repo, n) => listed(gh("api", "--paginate", `repos/${repo}/pulls/${n}/files?per_page=100`, "--jq", ".[] | .filename, (.previous_filename // empty)")),
    commitVerifications: (repo, n) => listed(gh("api", "--paginate", `repos/${repo}/pulls/${n}/commits?per_page=100`, "--jq", ".[].commit.verification.verified")),
    createPullRequest: (repo, head, base, title, body) => run(["pr", "create", "-R", repo, "--head", head, "--base", base, "--title", title, "--body-file", "-"], body),
    editPullRequestBody: (repo, n, body) => {
      run(["pr", "edit", String(n), "-R", repo, "--body-file", "-"], body);
    },
    mergePullRequest: (repo, n, head) => {
      gh("pr", "merge", String(n), "-R", repo, "--squash", "--match-head-commit", head);
    },
    disableAutoMerge: (repo, n) => {
      gh("pr", "merge", String(n), "-R", repo, "--disable-auto");
    },
    // The REST calls of GitHub's stacked pull requests (https://docs.github.com/en/rest/pulls/stacks), which the gh stack extension makes
    // too, but from a clone: n joins the stack that holds `below`, or the two make one. Its parts are ready: createPullRequest opens none as a draft.
    stackPullRequest: (repo, below, n) => {
      const stacks = JSON.parse(gh("api", `repos/${repo}/stacks?pull_request=${below}`, "-H", STACKS_API));
      const open = stacks.find((s) => s.open);
      if (open?.pull_requests.some((p) => p.number === n)) return;
      run(["api", "-X", "POST", open ? `repos/${repo}/stacks/${open.number}/add` : `repos/${repo}/stacks`, "-H", STACKS_API, "--input", "-"], JSON.stringify({ pull_requests: open ? [n] : [below, n] }));
    },
    // The asynchronous merge is the only call that merges a stacked pull request, with the open ones below it, or queues them where the base has
    // a queue (merge_action default). Its result comes while pending, so it is read for a moment; one still pending is read again by the next poll
    // (a second request answers 409 with the first one's id).
    mergeStack: (repo, n, head) => {
      const at = `repos/${repo}/pulls/${n}/merge-async`;
      const read = (path2, ...more) => JSON.parse(gh("api", path2, "-H", STACKS_API, ...more));
      let result;
      try {
        result = read(at, "-X", "PUT", "-f", `sha=${head}`, "-f", "merge_method=squash", "-f", "merge_action=default");
      } catch (e) {
        if (/HTTP 409/.test(String(e.stderr ?? e))) return "pending";
        throw e;
      }
      for (let tries = 0; result.status === "pending" && result.details?.uuid && tries < 5; tries++) {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1e3);
        result = read(`${at}/${result.details.uuid}`);
      }
      if (result.status === "failed") throw new Error(`merge of #${n} failed: ${result.details?.message ?? "no reason given"}`);
      return result.status === "merged" ? "merged" : result.status === "enqueued" ? "queued" : "pending";
    },
    // A pull request is an issue to the labels API, which creates a label repo lacks.
    addPullRequestLabel: (repo, n, name) => {
      gh("api", "-X", "POST", `repos/${repo}/issues/${n}/labels`, "-f", `labels[]=${name}`);
    },
    removePullRequestLabel: (repo, n, name) => {
      gh("api", "-X", "DELETE", `repos/${repo}/issues/${n}/labels/${encodeURIComponent(name)}`);
    },
    commentPullRequest: (repo, n, body) => run(["pr", "comment", String(n), "-R", repo, "--body-file", "-"], body).trim(),
    mergeQueue: (repo, n) => {
      const [required, queued, removed] = graphql(QUEUE, { ...ownerName(repo), n }, { jq: ".data.repository.pullRequest | .isMergeQueueEnabled, .isInMergeQueue, (.timelineItems.nodes[0].reason // null | tojson)" }).split("\n");
      return { required: required === "true", queued: queued === "true", removed: removed ? JSON.parse(removed) : null };
    },
    // enqueuePullRequest adds it only when it can be added at once, never by turning auto-merge on, and fails otherwise.
    enqueuePullRequest: (repo, n, head) => graphql(ENQUEUE, { id: nodeId(repo, n), head }, { jq: '.data.enqueuePullRequest.mergeQueueEntry.pullRequest.headRefOid // ""' }).trim() || null,
    dequeuePullRequest: (repo, n) => {
      graphql(DEQUEUE, { id: nodeId(repo, n) });
    },
    pullRequestChecks: (n, repo) => {
      const args = ["pr", "checks", n, ...repo ? ["-R", repo] : [], "--json", "name,bucket,state,link,workflow"];
      let out;
      try {
        out = { status: 0, stdout: run(args), stderr: "" };
      } catch (e) {
        const failed = e;
        if (typeof failed.code === "string") throw new Error(`gh pr checks: ${failed.message}`);
        out = { status: failed.status ?? failed.signal ?? null, stdout: failed.stdout ?? "", stderr: failed.stderr ?? "" };
      }
      let checks;
      try {
        checks = JSON.parse(out.stdout);
      } catch {
        if (/no checks reported/.test(out.stderr)) return [];
        throw new Error(`gh pr checks exited ${out.status}: ${escaped(out.stderr.trim())}`);
      }
      return checks.map((c) => {
        const pending = c.bucket === "pending" && !ENDED.has(c.state);
        const run2 = githubLinks.parseWebUrl(c.link);
        return { name: c.name, workflow: c.workflow, state: pending ? "pending" : "completed", conclusion: pending ? null : c.state || (BUCKETS[c.bucket] ?? "FAILURE"), runId: run2?.kind === "run" ? run2.number : null, startedAt: "", completedAt: "", url: c.link, by: null };
      });
    },
    requestedReviewers: (repo, n) => JSON.parse(gh("api", `repos/${repo}/pulls/${n}/requested_reviewers`, "--jq", "{users: [.users[].login], teams: [.teams[].slug]}")),
    reviewersAt: (repo, n, head) => listed(gh("api", "--paginate", `repos/${repo}/pulls/${n}/reviews?per_page=100`, "--jq", `.[] | select(.commit_id == "${head}" and (.state == "APPROVED" or .state == "CHANGES_REQUESTED")) | .user.login // empty`)),
    requestReviewers: (repo, n, { users, teams }) => {
      gh("api", "-X", "POST", `repos/${repo}/pulls/${n}/requested_reviewers`, ...users.flatMap((u) => ["-f", `reviewers[]=${u}`]), ...teams.flatMap((t) => ["-f", `team_reviewers[]=${t}`]));
    },
    reviews: (repo, n, cached) => texts(TEXTS(repo, n, "reviews"), `.[] | ${POST(".submitted_at")} + {state}`, cached),
    // A reply names its thread's opening comment as in_reply_to_id.
    reviewComments: (repo, n, cached) => texts(TEXTS(repo, n, "comments"), `.[] | ${POST(".created_at")} + {thread: ((.in_reply_to_id // .id) | tostring), bot: (.user.type == "Bot"), path: (.path // null), line: (.original_line // .line // null), commit: (.original_commit_id // null)}`, cached),
    pullRequestComments: (repo, n, cached) => texts(ISSUE_TEXTS(repo, n, "comments"), `.[] | ${POST(".created_at")}`, cached),
    pullRequestLabelEvents: (repo, n, cached) => texts(ISSUE_TEXTS(repo, n, "events"), '.[] | select((.event == "labeled" or .event == "unlabeled") and .label.name != null) | {event, label: .label.name, at: .created_at, by: (.actor.login // null)}', cached),
    unresolvedThreads: (repo, n) => {
      const { owner, name } = ownerName(repo ?? HERE);
      return parsed(gh("api", "graphql", "--paginate", "-f", `query=${THREADS}`, ...repo ? ["-f", `owner=${owner}`, "-f", `name=${name}`] : ["-F", `owner=${owner}`, "-F", `name=${name}`], "-F", `n=${n}`, "--jq", UNRESOLVED));
    },
    replyInThread: (repo, n, comment, body) => run(["api", "-X", "POST", `repos/${repo ?? HERE}/pulls/${n}/comments/${comment}/replies`, "--input", "-", "--jq", ".html_url"], JSON.stringify({ body })).trim(),
    resolveThread: (id) => {
      graphql(RESOLVE, { id });
    },
    runHeadRepository: (repo, id) => gh("api", `repos/${repo}/actions/runs/${id}`, "--jq", '.head_repository.full_name // ""').trim(),
    headRuns: (repo, head) => parsed(gh("api", "--paginate", `repos/${repo}/actions/runs?head_sha=${head}&per_page=100`, "--jq", `.workflow_runs[] | ${RUN}`)),
    branchRuns: (repo, branch) => parsed(gh("api", "--paginate", `repos/${repo}/actions/runs?branch=${encodeURIComponent(branch)}&per_page=100`, "--jq", `.workflow_runs[] | ${RUN}`)),
    completedRuns: (repo, branch) => conditional(run, `repos/${repo}/actions/runs?branch=${encodeURIComponent(branch)}&status=completed`, `.workflow_runs[] | ${RUN}`),
    activeWorkflows: (repo) => conditional(run, `repos/${repo}/actions/workflows`, '.workflows[] | select(.state == "active") | .id'),
    runJobs: (repo, id) => parsed(gh("api", "--paginate", `repos/${repo}/actions/runs/${id}/jobs?per_page=100`, "--jq", `.jobs[] | {id, name, conclusion, startedAt: .started_at, completedAt: .completed_at, steps: [.steps[]? | {name, conclusion, startedAt: .started_at, completedAt: .completed_at}]}`)),
    jobLog: (repo, id) => gh("api", "--allow-escape-sequences", `repos/${repo}/actions/jobs/${id}/logs`),
    rerunFailed: (repo, id) => {
      gh("run", "rerun", String(id), "--failed", "-R", repo);
    },
    alerts: (repo, kind) => conditional(run, `repos/${repo}/${ALERTS[kind]}`, `.[] | {number, severity: ${kind === "dependabot" ? ".security_advisory.severity" : ".rule.security_severity_level"}, ecosystem: .dependency.package.ecosystem, package: .dependency.package.name, manifest: .dependency.manifest_path, patched: .security_vulnerability.first_patched_version.identifier}`),
    ownerRepositories: (owner) => parsed(graphql(DISCOVER, { owner }, { paginate: true, jq: ".data.repositoryOwner.repositories.nodes[]" })),
    defaultBranch: (repo, paths) => {
      const found = JSON.parse(graphql(BRANCH_QUERY(paths), ownerName(repo))).data.repository;
      const ref = found.defaultBranchRef;
      if (!ref) return null;
      const target = ref.target;
      const head = target?.oid === void 0 ? null : { oid: target.oid, state: target.statusCheckRollup?.state ?? null, history: (target.history?.nodes ?? []).map((c) => ({ oid: c.oid, bot: /\[bot\]@/i.test(c.author?.email ?? "") })) };
      const files = paths.map((_, i) => {
        const blob = found[`f${i}`];
        if (!blob || !("text" in blob)) return null;
        return typeof blob.text !== "string" || blob.isTruncated ? false : blob.text;
      });
      return { name: ref.name, head, files };
    },
    defaultBranchHead: (repo) => JSON.parse(graphql(HEAD_QUERY, ownerName(repo))).data.repository.defaultBranchRef?.target?.oid ?? null,
    openPullRequests: (asks) => {
      const query = `query { ${asks.map(({ repo, list }, j) => {
        const { owner, name } = ownerName(repo);
        const prs = list > 0 ? `pullRequests(states: OPEN, first: ${list}, orderBy: { field: CREATED_AT, direction: DESC }) { totalCount nodes { ${PR_NODE} } }` : "pullRequests(states: OPEN) { totalCount }";
        return `r${j}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)}) { ${prs} defaultBranchRef { target { ... on Commit { oid statusCheckRollup { state } } } } }`;
      }).join(" ")} }`;
      const found = JSON.parse(graphql(query)).data;
      return asks.map(({ list }, j) => {
        const r = found[`r${j}`];
        if (!r) return null;
        const target = r.defaultBranchRef?.target;
        return { count: typeof r.pullRequests?.totalCount === "number" ? r.pullRequests.totalCount : null, prs: list > 0 && r.pullRequests?.nodes ? r.pullRequests.nodes.map(listedPr) : null, head: target?.oid === void 0 ? null : { oid: target.oid, state: target.statusCheckRollup?.state ?? null } };
      });
    },
    commitChecks: (repo, sha) => parsed(graphql(CONTEXTS, { ...ownerName(repo), oid: sha }, { paginate: true, jq: ".data.repository.object.statusCheckRollup // empty | .contexts.nodes[]" })).map(checkOf),
    recentPullRequestChecks: (repo) => parsed(graphql(PR_CHECKS, ownerName(repo), { jq: ".data.repository.pullRequests.nodes[].commits.nodes[].commit.statusCheckRollup // empty | .contexts.nodes[]" })).map(checkOf),
    headFiles: (repo, numbers) => {
      const query = `query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { ${numbers.map((n) => `p${n}: pullRequest(number: ${n}) { headRefOid files(first: 100) { nodes { path } } }`).join(" ")} } }`;
      const found = JSON.parse(graphql(query, ownerName(repo))).data.repository;
      return numbers.flatMap((number) => {
        const got = found[`p${number}`];
        return got ? [{ number, head: got.headRefOid, files: (got.files?.nodes ?? []).map((f) => f.path) }] : [];
      });
    },
    pullRequestDigest: (repo, numbers) => graphql(`query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { ${numbers.map((n) => `p${n}: pullRequest(number: ${n}) { ${DIGEST} }`).join(" ")} } }`, ownerName(repo))
  };
  return provider;
};
export {
  budget,
  calls,
  conditional,
  ghProgram,
  github,
  githubLinks,
  host,
  onRateLimit,
  parsed,
  rateGate,
  runner,
  standalone
};
