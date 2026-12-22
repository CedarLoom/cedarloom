import { DISPATCH, FILLED, filledWrite, GL_ADMIN, headerMethods, withOverride, GL_BODY, GL_REMOVAL, GL_TOKEN, GL_UNREAD, LABEL, MERGE, PATH_UNREAD, RELEASE, UNREAD, held } from "./categories.mjs";
import { optionValues, ownerLabel, positionals, riskLabelIn, token } from "./github.mjs";
const MUTATION = /\bmutation\b/;
const MERGE_MUTATIONS = /\b(mergeRequestAccept|mergeRequestBypassSecurityPolicy|mergeRequestUpdateApprovalRule|mergeTrainsDeleteCar|approvalProjectRule(Update|Delete)|branchRuleApprovalProjectRuleCreate|DismissPolicyViolations)\b/;
const RELEASE_MUTATIONS = /\b(release(Create|Update|Delete)|releaseAssetLink\w*|tagCreate|tagDelete)\b/;
const DISPATCH_MUTATIONS = /\b(pipelineCreate|mergeRequestPipelineCreate|pipelineSchedule\w*|pipelineTriggerCreate|jobPlay)\b/;
const ADMIN_MUTATIONS = /\b(projectSettingsUpdate|projectCiCdSettingsUpdate|namespaceCiCdSettingsUpdate|projectMemberBulkUpdate|groupMemberBulkUpdate|projectSetLocked|projectTransfer|groupTransfer|groupUpdate|projectBlobsRemove|projectTextReplace|projectSecret\w*|groupSecret\w*|branchRule\w*|runner(Create|Update|Delete|BulkPause|AssignToProject|UnassignFromProject)|bulkRunnerDelete|ciJobTokenScope\w*|environment(Delete|Stop))\b/;
const TOKEN_MUTATIONS = /\b(personalAccessToken\w*|pipelineTrigger(Update|Delete)|runnersRegistrationTokenReset|clusterAgentToken\w*|\w*ResetToken|dastSiteToken\w*)\b/;
const REMOVAL_MUTATIONS = /\b(workItemDelete|issueMove|workItemBulkMove|workItemConvert|promoteToEpic)\b/;
const STATUS_MUTATIONS = /\b(workItemUpdate|workItemBulkUpdate)\b/;
const STATUS_WIDGET = /\bstatusWidget\b/;
const SECRET_FIELDS = /\b(ciVariables|inheritedCiVariables|manualVariables|pipelineTriggers|ephemeralAuthenticationToken|runnersToken|registrationToken)\b/;
const SCHEDULES = /\bpipelineSchedules?\b/;
const VARIABLES = /(?<!")\bvariables\b(?!"\s*:)/;
const BODY_MUTATIONS = /\b(updateIssue|workItemUpdate)\b/;
const BODY_FIELDS = /\b(description|descriptionWidget)\b/;
const LABEL_MUTATIONS = /\b(mergeRequestSetLabels|issueSetLabels|labelIds|addLabelIds|addedLabelIds|removeLabelIds|removeLabels|labelsWidget|issueMoveList|labelUpdate|labelDelete)\b|\blabels\s*:/;
const QUICK = /(?:^|\n|\r|\\n|\\r)[ \t]*\/([A-Za-z_]+)([^\n\r]*)/g;
const QUOTED = /(?:^|\n|\r|\\n|\\r|")[ \t]*\/([A-Za-z_]+)([^\n\r"\\]*)/g;
const QUICK_MERGE = /* @__PURE__ */ new Set(["merge", "approve", "unapprove"]);
const QUICK_RELEASE = /* @__PURE__ */ new Set(["tag"]);
const QUICK_DISPATCH = /* @__PURE__ */ new Set(["run_pipeline"]);
const QUICK_REMOVAL = /* @__PURE__ */ new Set(["duplicate", "move", "promote", "promote_to", "promote_to_incident", "status", "type"]);
const QUICK_LABEL = /* @__PURE__ */ new Set(["label", "labels", "relabel", "board_move"]);
const QUICK_UNLABEL = /* @__PURE__ */ new Set(["unlabel", "remove_label"]);
const QUICK_NAMES = /"([^"]*)"|([^\s,()~"]+)/g;
function quickCategory(text, allow, quoted = false) {
  for (const [, raw = "", args = ""] of text.matchAll(quoted ? QUOTED : QUICK)) {
    const name = raw.toLowerCase();
    if (QUICK_MERGE.has(name) || name === "submit_review" && /\bapprove\b/i.test(args)) return MERGE;
    if (QUICK_RELEASE.has(name) && held(RELEASE)) return RELEASE;
    if (QUICK_DISPATCH.has(name) && held(DISPATCH)) return DISPATCH;
    if (!allow && QUICK_REMOVAL.has(name)) return GL_REMOVAL;
    if (name === "copy_metadata") return LABEL;
    const unlabel = QUICK_UNLABEL.has(name);
    if (!QUICK_LABEL.has(name) && !unlabel) continue;
    if (quoted || filled(args) || name === "relabel" || name === "board_move") return LABEL;
    const names = [...args.matchAll(QUICK_NAMES)].map(([, quoted2, bare]) => quoted2 ?? bare ?? "");
    if (names.some((n) => /^\d+$/.test(n)) || (unlabel ? !names.length || riskLabelIn(names) : ownerLabel(names))) return LABEL;
  }
  return null;
}
const filled = (value) => /[$`]/.test(value) || value.includes(FILLED);
const textCategory = (value, allow, editor) => filled(value) || editor && value === "-" ? GL_UNREAD : quickCategory(value, allow);
const ADMIN_PARTS = /* @__PURE__ */ new Set(["protected_branches", "protected_tags", "protected_environments", "members", "invitations", "hooks", "deploy_keys", "deploy_tokens", "access_tokens", "variables", "push_rule", "approval_rules", "approvals", "remote_mirrors", "mirror", "integrations", "services", "share", "transfer", "archive", "unarchive", "runners", "environments", "secure_files", "cluster_agents"]);
const RESOURCES = /* @__PURE__ */ new Set(["ci", "issues", "merge_requests", "notes", "discussions", "repository", "pipelines", "pipeline", "jobs", "labels", "milestones", "uploads", "wikis", "snippets", "boards", "fork", "forks", "star", "unstar", "statuses", "releases", "trigger", "triggers", "pipeline_schedules", "epics", "links", "merge_trains", "deployments", "packages", "badges", "todo", "events", "search", "languages", "users", "starrers"]);
const ACCOUNT = /* @__PURE__ */ new Set(["user", "users", "admin", "application", "applications", "features", "broadcast_messages", "service_accounts", "runners", "hooks", "deploy_keys", "deploy_tokens", "namespaces"]);
const TEXT_FIELDS = /* @__PURE__ */ new Set(["description", "body", "note"]);
const LABEL_FIELDS = /* @__PURE__ */ new Set(["labels", "add_labels"]);
const TEXT_PARTS = ["issues", "merge_requests", "epics", "notes", "draft_notes", "discussions", "comments"];
const decode = (part) => {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
};
function pathParts(path) {
  const parts = path.split("/").filter(Boolean).map((p) => decode(p).toLowerCase());
  const last = parts.length - 1;
  if (last >= 0) parts[last] = parts[last].replace(/^graphql\.\w+$/, "graphql").replace(/\.json$/, "");
  return parts;
}
function unescape(text) {
  for (let last = ""; last !== text; ) {
    last = text;
    text = text.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16))).replace(/\\u\{([0-9a-fA-F]+)\}/g, (all, hex) => {
      const code = parseInt(hex, 16);
      return code <= 1114111 ? String.fromCodePoint(code) : all;
    }).replace(/\\\//g, "/");
  }
  return text;
}
function gitlabApiCategory({ method: sent, endpoint, fields, input, unread, own }, command, allow) {
  const written = endpoint.replaceAll(FILLED, "").replace(/^https?:\/\/[^/]+/i, "").split("#")[0] ?? "";
  const at = written.indexOf("?");
  const query = at < 0 ? [] : [...new URLSearchParams(written.slice(at))];
  const parts = pathParts(at < 0 ? written : written.slice(0, at));
  const api = parts.findIndex((p, k) => p === "api" && (parts[k + 1] === "v4" || parts[k + 1] === "graphql"));
  if (api >= 0) parts.splice(0, api + (parts[api + 1] === "v4" ? 2 : 1));
  if (parts.join("/") === "graphql") {
    const texts = [own, command, ...query.map(([, v]) => v)].map(unescape);
    if (texts.some((t) => SECRET_FIELDS.test(t)) || texts.some((t) => SCHEDULES.test(t)) && texts.some((t) => VARIABLES.test(t))) return GL_TOKEN;
    if (texts.some((t) => MUTATION.test(t))) {
      if (texts.some((t) => MERGE_MUTATIONS.test(t))) return MERGE;
      if (texts.some((t) => RELEASE_MUTATIONS.test(t)) && held(RELEASE)) return RELEASE;
      if (texts.some((t) => DISPATCH_MUTATIONS.test(t)) && held(DISPATCH)) return DISPATCH;
      if (texts.some((t) => TOKEN_MUTATIONS.test(t))) return GL_TOKEN;
      if (texts.some((t) => ADMIN_MUTATIONS.test(t))) return GL_ADMIN;
      if (texts.some((t) => LABEL_MUTATIONS.test(t))) return LABEL;
      if (!allow && (texts.some((t) => REMOVAL_MUTATIONS.test(t)) || texts.some((t) => STATUS_MUTATIONS.test(t)) && texts.some((t) => STATUS_WIDGET.test(t)))) return GL_REMOVAL;
      if (!allow && texts.some((t) => BODY_MUTATIONS.test(t) && BODY_FIELDS.test(t))) return GL_BODY;
      for (const t of texts) {
        const found = quickCategory(t, allow, true);
        if (found) return found;
      }
    }
    return unread || endpoint.includes(FILLED) ? UNREAD : null;
  }
  const values = [...fields, ...query.map(([k, v]) => `${k}=${v}`)].map((f) => {
    const eq = f.indexOf("=");
    return eq < 0 ? { key: f.replace(/\[\]$/, ""), value: "" } : { key: f.slice(0, eq).replace(/\[\]$/, ""), value: f.slice(eq + 1) };
  });
  const override = values.find((f) => f.key === "_method")?.value.toUpperCase();
  const method = sent === "POST" && override ? override : sent;
  if (filledWrite(method, endpoint)) return PATH_UNREAD;
  const owner = parts[0] === "projects" || parts[0] === "groups";
  const from = owner ? 2 : 0;
  const find = (name) => parts.indexOf(name, from);
  const routes = parts.slice(from);
  const itself = owner && parts.length === 2;
  const unknown = owner && parts.length > 2 && !RESOURCES.has(parts[2]) && !ADMIN_PARTS.has(parts[2]);
  if (method === "GET" || method === "HEAD") {
    const files = find("secure_files");
    const schedules = find("pipeline_schedules");
    const variables = parts.some((p, k) => k >= from && p === "variables" && (k === 2 || parts[k - 2] === "pipelines" || parts[k - 1] === "ci"));
    const list = parts.length === 1 && parts[0] === "projects" || parts.length === 3 && (parts[0] === "projects" && parts[2] === "forks" || parts[0] === "groups" && parts[2] === "projects" || parts[0] === "users" && ["projects", "starred_projects", "contributed_projects"].includes(parts[2] ?? "")) || parts.length === 4 && parts[0] === "groups" && parts[2] === "projects" && parts[3] === "shared";
    const simple = /^(true|t|1|yes|y|on)$/i.test(values.filter((f) => f.key === "simple").at(-1)?.value ?? "");
    return variables || owner && parts[2] === "triggers" || schedules >= 0 && parts.length > schedules + 1 || files >= 0 && parts.at(-1) === "download" || itself || list && !simple ? GL_TOKEN : null;
  }
  const issue = find("issues");
  const mr = find("merge_requests");
  if (TEXT_PARTS.some((p) => routes.includes(p))) {
    if (input) return GL_UNREAD;
    for (const { key, value } of values) {
      const found = TEXT_FIELDS.has(key) ? textCategory(value, allow, false) : null;
      if (found) return found;
    }
    if (ownerLabel(values.filter((f) => LABEL_FIELDS.has(f.key)).map((f) => f.value))) return LABEL;
    if (values.some((f) => LABEL_FIELDS.has(f.key) && filled(f.value))) return GL_UNREAD;
  }
  const removed = values.filter((f) => f.key === "remove_labels").map((f) => f.value);
  if ([issue, mr, find("epics")].some((n) => n >= 0 && parts.length === n + 2 && !/^[a-z_-]+$/.test(parts[n + 1] ?? "")) && (riskLabelIn(removed) || values.some((f) => f.key === "labels"))) return LABEL;
  const renames = values.filter((f) => f.key === "new_name").map((f) => f.value);
  const labels = find("labels");
  if (labels >= 0 && method === "PUT" && (input || ownerLabel(renames) || renames.some(filled))) return LABEL;
  if (labels >= 0 && (method === "DELETE" || method === "PUT" && renames.length)) {
    const named = [parts[labels + 1] ?? "", ...values.filter((f) => f.key === "name").map((f) => f.value)].filter(Boolean);
    if (!named.length || endpoint.includes(FILLED) || named.some((n) => /^\d+$/.test(n)) || riskLabelIn(named)) return LABEL;
  }
  if (mr >= 0 && ["merge", "approve", "unapprove", "approvals", "approval_rules", "reset_approvals", "merge_when_pipeline_succeeds"].includes(parts[mr + 2] ?? "")) return MERGE;
  if (find("merge_trains") >= 0) return MERGE;
  for (const n of [issue, mr, find("epics")]) {
    if (allow || n < 0 || !/^\d+$/.test(parts[n + 1] ?? "")) continue;
    const below = parts.slice(n + 2);
    if (below.length === 0 && (method === "DELETE" || method === "POST") || n === issue && below[0] === "move") return GL_REMOVAL;
    if (n === issue && below.length === 0 && values.some((f) => f.key === "description")) return GL_BODY;
  }
  const repository = find("repository");
  const job = find("jobs");
  if ((find("releases") >= 0 || repository >= 0 && parts[repository + 1] === "tags") && held(RELEASE)) return RELEASE;
  if ((find("pipeline") >= 0 || find("pipeline_schedules") >= 0 || mr >= 0 && parts[mr + 2] === "pipelines" || job >= 0 && parts[job + 2] === "play") && held(DISPATCH)) return DISPATCH;
  if (parts[0] === "personal_access_tokens" || find("triggers") >= 0) return GL_TOKEN;
  if (find("draft_notes") >= 0 && ["publish", "bulk_publish"].includes(parts.at(-1) ?? "")) return GL_UNREAD;
  if (ACCOUNT.has(parts[0] ?? "")) return GL_ADMIN;
  return routes.some((p) => ADMIN_PARTS.has(p)) || itself || unknown ? GL_ADMIN : null;
}
function gitlabEndpoint(_host, path, query = "") {
  const written = path.split("/").filter(Boolean);
  const parts = written.map((p) => decode(p).toLowerCase());
  const at = parts.findIndex((p, k) => p === "api" && (parts[k + 1] === "v4" && k + 2 < parts.length || /^graphql(\.\w+)?$/.test(parts[k + 1] ?? "") && k + 2 === parts.length));
  if (at >= 0) return `/${written.slice(at).join("/")}${query}`;
  const decoded = decode(path);
  return decoded !== path && decoded.includes("/api/") ? gitlabEndpoint("", decoded, query) : null;
}
const API_VALUES = /* @__PURE__ */ new Set(["-H", "--header", "--hostname", "--output", "--jq"]);
function glabRequests(args) {
  let method = "";
  let input = false;
  let unread = false;
  const endpoints = [];
  const fields = [];
  for (let i = 0; i < args.length; i++) {
    const a = (args[i] ?? "").replace(/^-i+(?=[A-Za-z])/, "-");
    const m = /^(?:-X|--method)(?:=?(.+))?$/.exec(a);
    const field = /^(-f|-F|--field|--raw-field|--form|--input)(?:=?(.+))?$/.exec(a);
    if (/^--placeholder(=|$)/.test(a)) return null;
    if (m) method = (m[1] ?? args[++i] ?? "").toUpperCase();
    else if (field) {
      const value = field[2] ?? args[++i] ?? "";
      if (field[1] === "--input") input = true;
      else fields.push(value);
      const file = ["-F", "--field", "--form"].includes(field[1] ?? "") && /^[^=]*=@/.test(value);
      if (file) input = true;
      if (field[1] === "--input" || value.startsWith("query=") && (value === "query=" || value.includes(FILLED) || file)) unread = true;
    } else if (API_VALUES.has(a)) i++;
    else if (!a.startsWith("-")) endpoints.push(a);
  }
  const verb = method || (fields.length || input ? "POST" : "GET");
  return withOverride(endpoints.map((endpoint) => ({ method: verb, endpoint, fields, input, unread, own: args.join(" ") })), headerMethods(args));
}
const GROUPS = { pipe: "ci", pipeline: "ci", sched: "schedule", skd: "schedule", project: "repo", var: "variable", conf: "config", rc: "runner-controller" };
const COMMANDS = {
  ci: { create: "run", stats: "get" },
  mr: { accept: "merge", unapprove: "revoke", new: "create", del: "delete", comment: "note", "new-for": "for", "create-for": "for", "for-issue": "for" },
  issue: { new: "create", del: "delete", comment: "note" },
  incident: { comment: "note" },
  token: { new: "create", rot: "rotate", rm: "revoke" },
  variable: { ex: "export", new: "set", create: "set", remove: "delete", im: "import", ls: "list" },
  release: { ls: "list" }
};
const ADMIN_GROUPS = /* @__PURE__ */ new Set(["deploy-key", "deploy-token", "ssh-key", "gpg-key", "runner", "runner-controller", "service-account", "securefile", "cluster", "schedule"]);
const READS = ["list", "ls", "view"];
const SECRET_KEYS = /* @__PURE__ */ new Set(["token", "gitlab_token", "oauth_token", "job_token", "oauth2_refresh_token", "refresh_token", "client_cert_password", "custom_headers"]);
const NOTE_READS = ["list", "ls", "delete", "del", "resolve", "unresolve", "reopen"];
const BOOLS = "cfprwy";
function textsCategory(sub, leaf, rest, allow) {
  if (["create", "update", "for"].includes(sub) && ownerLabel(optionValues(rest, "l", "label", BOOLS))) return LABEL;
  if (sub === "update" && riskLabelIn(optionValues(rest, "u", "unlabel", BOOLS))) return LABEL;
  if (rest.some((a) => /^--(copy-issue-labels|with-labels)(=|$)/.test(a))) return LABEL;
  if (rest.some((a) => /^--(description-file|template|fill-description|fill-commit-body|recover)(=|$)/.test(a))) return GL_UNREAD;
  const descriptions = optionValues(rest, "d", "description", BOOLS);
  if (sub === "note" && leaf === "publish") return GL_UNREAD;
  const note = sub === "note" && !NOTE_READS.includes(leaf);
  const messages = note ? optionValues(rest, "m", "message", BOOLS) : [];
  if (note && !messages.length) return GL_UNREAD;
  const fill = (a) => /^--fill(=(true|t|1))?$/i.test(a) || new RegExp(`^-[${BOOLS}]*f`).test(a) && !/=(false|f|0)$/i.test(a);
  if (["create", "update"].includes(sub) && !descriptions.length && rest.some(fill)) return GL_UNREAD;
  for (const text of [...descriptions, ...messages]) {
    const found = textCategory(text, allow, true);
    if (found) return found;
  }
  return null;
}
function judge({ words, help, rest }, command, allow) {
  const group = GROUPS[words[0] ?? ""] ?? words[0] ?? "";
  const sub = COMMANDS[group]?.[words[1] ?? ""] ?? words[1] ?? "";
  const third = words[2];
  const leaf = (third && ["draft", "agent"].includes(third) ? words[3] : third) ?? "";
  if (help.size) return null;
  if (group === "api") {
    const requests = glabRequests(rest);
    if (!requests) return GL_UNREAD;
    for (const request of requests) {
      const found = gitlabApiCategory(request, command, allow);
      if (found) return found;
    }
    return null;
  }
  if (group === "mr" && (["merge", "approve", "revoke"].includes(sub) || sub === "create" && rest.some((a) => /^--auto-merge(=(true|1|t))?$/i.test(a)))) return MERGE;
  if (["mr", "issue", "incident", "work-items"].includes(group)) {
    const found = textsCategory(sub, leaf, rest, allow);
    if (found) return found;
  }
  if (!allow && ["issue", "mr", "work-items"].includes(group) && sub === "delete") return GL_REMOVAL;
  if (!allow && group === "work-items" && sub === "update" && optionValues(rest, "", "status").some((s) => ["wont-do", "duplicate"].includes(s.toLowerCase()))) return GL_REMOVAL;
  if (!allow && (group === "issue" || group === "work-items") && sub === "update" && optionValues(rest, "d", "description", BOOLS).length) return GL_BODY;
  if (group === "label" && sub === "edit" && optionValues(rest, "n", "new-name").length) return LABEL;
  if (group === "label" && sub === "delete" && riskLabelIn([third || FILLED])) return LABEL;
  if ((group === "release" && !["list", "view", "download"].includes(sub) || group === "repo" && sub === "publish") && held(RELEASE)) return RELEASE;
  if ((group === "ci" && ["run", "run-trig", "trigger"].includes(sub) || group === "schedule" && sub === "run") && held(DISPATCH)) return DISPATCH;
  if (group === "auth" && !(sub === "status" && !rest.some((a) => token(a.split("=", 1)[0] ?? "") && !/^(-t|--show-token)=(0|f|false)$/i.test(a)))) return GL_TOKEN;
  if (group === "config" && ["get", "set"].includes(sub) && SECRET_KEYS.has((third ?? "").toLowerCase())) return GL_TOKEN;
  if (group === "token" && ["create", "rotate", "revoke"].includes(sub)) return GL_TOKEN;
  if (group === "ci" && sub === "get" && rest.some((a) => /^--with-variables(=(true|1|t))?$/i.test(a))) return GL_TOKEN;
  if (group === "variable") return ["get", "export", "list"].includes(sub) ? GL_TOKEN : ["set", "update", "delete", "import"].includes(sub) ? GL_ADMIN : null;
  if (group === "repo" && (["delete", "transfer", "update", "edit", "mirror"].includes(sub) || sub === "members" && ["add", "remove"].includes(third ?? ""))) return GL_ADMIN;
  if (ADMIN_GROUPS.has(group) && sub !== "" && !READS.includes(sub) && !(sub === "agent" && READS.includes(leaf))) return GL_ADMIN;
  return null;
}
function glabCategory(args, command, allow) {
  return judge(positionals(args, false), command, allow) ?? judge(positionals(args, true), command, allow);
}
export {
  decode,
  gitlabApiCategory,
  gitlabEndpoint,
  glabCategory,
  quickCategory,
  unescape
};
