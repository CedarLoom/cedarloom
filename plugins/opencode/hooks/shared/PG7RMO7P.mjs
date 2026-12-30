import {
  commandIn,
  commands,
  mutationIn,
  mutations,
  pathOf,
  routeIn,
  routes
} from "./YHGVWP5Q.mjs";
import {
  decode,
  filled,
  optionValues,
  ownerLabel,
  positionals,
  quickCategory,
  riskLabelIn,
  token,
  unescape
} from "./WZQTQPWR.mjs";
import {
  FILLED,
  SHARED,
  filledWrite,
  headerMethods,
  held,
  withOverride
} from "./KSJEOB6M.mjs";
import "./2VLNNIKA.mjs";
import "./OYJU7INH.mjs";
import "./RLAW52KZ.mjs";
import "./ZYOAPLXK.mjs";
import "./GWAHV7Q7.mjs";
import "./PKOLFQXU.mjs";

// node_modules/@cedarloom/tracker-gitlab/src/guard.mjs
var TEXTS = {
  "gitlab-merge": { ...SHARED.merge, match: "glab mr merge, approve and revoke, the merge and approval routes and mutations, and the quick actions that do the same", examples: { refused: ["glab mr merge 5"], passes: ["glab mr view 5"] } },
  "gitlab-release": { ...SHARED.release, match: "glab release and repo publish, the API writes of a release or a tag, and the quick action tag", examples: { refused: ["glab release create v1"], passes: ["glab release list"] } },
  "gitlab-dispatch": { ...SHARED.dispatch, match: "glab ci run and trigger, schedule run, the pipeline routes and mutations, and the quick action run_pipeline", examples: { refused: ["glab ci run -b main"], passes: ["glab ci retry 55"] } },
  "gitlab-admin": { description: "a GitLab admin operation", reason: SHARED.ownerDoes, match: "Changes of projects, groups, members, runners, protection, variables and other settings", examples: { refused: ["glab repo delete g/p"], passes: ["glab repo view g/p"] } },
  "gitlab-token": { description: "a command that prints or changes a GitLab token or CI secret", reason: "List projects with simple=true; the owner reads and changes tokens and CI secrets themselves.", match: "Reads and changes of tokens, CI variables and other secrets", examples: { refused: ["glab auth status --show-token"], passes: ["glab auth status"] } },
  "gitlab-removal": { description: "a removal of a GitLab issue or merge request without the owner's consent (a delete, a move, a promotion, a close as a duplicate or a status that closes it)", reason: "Ask the owner: they do it on GitLab, or the owner sets autonomy.actions.removals to notify or allow in the user config.", match: "A delete, a move, a promotion, a close as a duplicate and a status that closes the item", examples: { refused: ["glab issue delete 3"], passes: ["glab issue close 3"] } },
  "gitlab-body": { description: "a GitLab issue description edit that may drop Done when items", reason: "Ask the owner: they edit it on GitLab, or the owner sets autonomy.actions.removals to notify or allow in the user config.", match: "A write of an issue's description", examples: { refused: ['glab issue update 3 --description "New text"'], passes: ['glab issue update 3 --title "New title"'] } },
  "gitlab-owner-label": { ...SHARED.ownerLabel, match: "A label change that names an owner's label, may name one, or may take a risk label away, also as a quick action", examples: { refused: ["glab issue update 3 --label cl:uncapped"], passes: ["glab issue update 3 --label bug"] } },
  "gitlab-unread": { description: "a GitLab text or request body the guard cannot read for quick actions and labels (a file, stdin, an editor, a form body or a word the shell fills in)", reason: "Give the text as a literal -d or -m value or a JSON body, without $ or a backtick.", match: "A description, a note or a request body the guard cannot read", examples: { refused: ['glab mr create --title x --description "$TEXT"'], passes: ['glab mr create --title x --description "Closes #3"'] } }
};
var PATTERNS = {
  "gitlab-merge": [
    ...commands("glab mr merge", "glab mr approve", "glab mr revoke"),
    ...["--auto-merge", "--auto-merge=true", "--auto-merge=1", "--auto-merge=t"].map((option) => ({ command: "glab mr create", option })),
    ...routes("**/merge_trains/**"),
    ...mutations("mergeRequestAccept", "mergeRequestBypassSecurityPolicy", "mergeRequestUpdateApprovalRule", "mergeTrainsDeleteCar", "approvalProjectRuleUpdate", "approvalProjectRuleDelete", "branchRuleApprovalProjectRuleCreate", "DismissPolicyViolations")
  ],
  "gitlab-release": [
    ...commands("glab repo publish"),
    ...routes("**/releases/**"),
    ...mutations("releaseCreate", "releaseUpdate", "releaseDelete", "releaseAssetLink*", "tagCreate", "tagDelete")
  ],
  "gitlab-dispatch": [
    ...commands("glab ci run", "glab ci run-trig", "glab ci trigger", "glab schedule run"),
    ...routes("**/pipeline/**", "**/pipeline_schedules/**"),
    ...mutations("pipelineCreate", "mergeRequestPipelineCreate", "pipelineSchedule*", "pipelineTriggerCreate", "jobPlay")
  ],
  "gitlab-admin": [
    ...commands(
      "glab variable set",
      "glab variable update",
      "glab variable delete",
      "glab variable import",
      "glab repo delete",
      "glab repo transfer",
      "glab repo update",
      "glab repo edit",
      "glab repo mirror",
      "glab repo members add",
      "glab repo members remove"
    ),
    ...routes(
      "projects/*",
      "groups/*",
      // The account, users, instance settings, runners and system hooks.
      "user/**",
      "users/**",
      "admin/**",
      "application/**",
      "applications/**",
      "features/**",
      "broadcast_messages/**",
      "service_accounts/**",
      "runners/**",
      "hooks/**",
      "deploy_keys/**",
      "deploy_tokens/**",
      "namespaces/**",
      // The settings, members, protection, secrets and tokens of a project or group.
      "**/protected_branches/**",
      "**/protected_tags/**",
      "**/protected_environments/**",
      "**/members/**",
      "**/invitations/**",
      "**/hooks/**",
      "**/deploy_keys/**",
      "**/deploy_tokens/**",
      "**/access_tokens/**",
      "**/variables/**",
      "**/push_rule/**",
      "**/approval_rules/**",
      "**/approvals/**",
      "**/remote_mirrors/**",
      "**/mirror/**",
      "**/integrations/**",
      "**/services/**",
      "**/share/**",
      "**/transfer/**",
      "**/archive/**",
      "**/unarchive/**",
      "**/runners/**",
      "**/environments/**",
      "**/secure_files/**",
      "**/cluster_agents/**"
    ),
    ...mutations(
      "projectSettingsUpdate",
      "projectCiCdSettingsUpdate",
      "namespaceCiCdSettingsUpdate",
      "projectMemberBulkUpdate",
      "groupMemberBulkUpdate",
      "projectSetLocked",
      "projectTransfer",
      "groupTransfer",
      "groupUpdate",
      "projectBlobsRemove",
      "projectTextReplace",
      "projectSecret*",
      "groupSecret*",
      "branchRule*",
      "runnerCreate",
      "runnerUpdate",
      "runnerDelete",
      "runnerBulkPause",
      "runnerAssignToProject",
      "runnerUnassignFromProject",
      "bulkRunnerDelete",
      "ciJobTokenScope*",
      "environmentDelete",
      "environmentStop"
    )
  ],
  "gitlab-token": [
    ...commands("glab token create", "glab token rotate", "glab token revoke", "glab variable get", "glab variable export", "glab variable list"),
    ...["--with-variables", "--with-variables=true", "--with-variables=1", "--with-variables=t"].map((option) => ({ command: "glab ci get", option })),
    ...routes("personal_access_tokens/**", "**/triggers/**"),
    // The reads that print a secret: a project or group itself (its runner registration token), CI variables, trigger tokens, a schedule
    // (its variables) and secure files.
    ...["projects/*", "groups/*", "*/*/variables/**", "**/ci/variables/**", "projects/*/triggers/**", "groups/*/triggers/**", "**/pipeline_schedules/*/**", "**/secure_files/**/download"].map((route) => ({ route, method: "GET" })),
    ...mutations("personalAccessToken*", "pipelineTriggerUpdate", "pipelineTriggerDelete", "runnersRegistrationTokenReset", "clusterAgentToken*", "*ResetToken", "dastSiteToken*")
  ]
};
var MUTATION = /\bmutation\b/;
var REMOVAL_MUTATIONS = /\b(workItemDelete|issueMove|workItemBulkMove|workItemConvert|promoteToEpic)\b/;
var STATUS_MUTATIONS = /\b(workItemUpdate|workItemBulkUpdate)\b/;
var STATUS_WIDGET = /\bstatusWidget\b/;
var SECRET_FIELDS = /\b(ciVariables|inheritedCiVariables|manualVariables|pipelineTriggers|ephemeralAuthenticationToken|runnersToken|registrationToken)\b/;
var SCHEDULES = /\bpipelineSchedules?\b/;
var VARIABLES = /(?<!")\bvariables\b(?!"\s*:)/;
var BODY_MUTATIONS = /\b(updateIssue|workItemUpdate)\b/;
var BODY_FIELDS = /\b(description|descriptionWidget)\b/;
var LABEL_MUTATIONS = /\b(mergeRequestSetLabels|issueSetLabels|labelIds|addLabelIds|addedLabelIds|removeLabelIds|removeLabels|labelsWidget|issueMoveList|labelUpdate|labelDelete)\b|\blabels\s*:/;
var textCategory = (value, allow, editor) => (filled(value) || editor && value === "-") && held("gitlab-unread") ? "gitlab-unread" : quickCategory(value, allow);
var RESOURCES = /* @__PURE__ */ new Set(["ci", "issues", "merge_requests", "notes", "discussions", "repository", "pipelines", "pipeline", "jobs", "labels", "milestones", "uploads", "wikis", "snippets", "boards", "fork", "forks", "star", "unstar", "statuses", "releases", "trigger", "triggers", "pipeline_schedules", "epics", "links", "merge_trains", "deployments", "packages", "badges", "todo", "events", "search", "languages", "users", "starrers"]);
var TEXT_FIELDS = /* @__PURE__ */ new Set(["description", "body", "note"]);
var LABEL_FIELDS = /* @__PURE__ */ new Set(["labels", "add_labels"]);
var TEXT_PARTS = ["issues", "merge_requests", "epics", "notes", "draft_notes", "discussions", "comments"];
function pathParts(path) {
  const parts = path.split("/").filter(Boolean).map((p) => decode(p).toLowerCase());
  const last = parts.length - 1;
  if (last >= 0) parts[last] = parts[last].replace(/^graphql\.\w+$/, "graphql").replace(/\.json$/, "");
  return parts;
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
    if ((texts.some((t) => SECRET_FIELDS.test(t)) || texts.some((t) => SCHEDULES.test(t)) && texts.some((t) => VARIABLES.test(t))) && held("gitlab-token")) return "gitlab-token";
    if (texts.some((t) => MUTATION.test(t))) {
      if (mutationIn(PATTERNS["gitlab-merge"], texts) && held("gitlab-merge")) return "gitlab-merge";
      if (mutationIn(PATTERNS["gitlab-release"], texts) && held("gitlab-release")) return "gitlab-release";
      if (mutationIn(PATTERNS["gitlab-dispatch"], texts) && held("gitlab-dispatch")) return "gitlab-dispatch";
      if (mutationIn(PATTERNS["gitlab-token"], texts) && held("gitlab-token")) return "gitlab-token";
      if (mutationIn(PATTERNS["gitlab-admin"], texts) && held("gitlab-admin")) return "gitlab-admin";
      if (texts.some((t) => LABEL_MUTATIONS.test(t)) && held("gitlab-owner-label")) return "gitlab-owner-label";
      if (!allow && (texts.some((t) => REMOVAL_MUTATIONS.test(t)) || texts.some((t) => STATUS_MUTATIONS.test(t)) && texts.some((t) => STATUS_WIDGET.test(t))) && held("gitlab-removal")) return "gitlab-removal";
      if (!allow && texts.some((t) => BODY_MUTATIONS.test(t) && BODY_FIELDS.test(t)) && held("gitlab-body")) return "gitlab-body";
      for (const t of texts) {
        const found = quickCategory(t, allow, true);
        if (found) return found;
      }
    }
    return (unread || endpoint.includes(FILLED)) && held("graphql-unread") ? "graphql-unread" : null;
  }
  const values = [...fields, ...query.map(([k, v]) => `${k}=${v}`)].map((f) => {
    const eq = f.indexOf("=");
    return eq < 0 ? { key: f.replace(/\[\]$/, ""), value: "" } : { key: f.slice(0, eq).replace(/\[\]$/, ""), value: f.slice(eq + 1) };
  });
  const override = values.find((f) => f.key === "_method")?.value.toUpperCase();
  const method = sent === "POST" && override ? override : sent;
  if (filledWrite(method, endpoint) && held("api-path-unread")) return "api-path-unread";
  const owner = parts[0] === "projects" || parts[0] === "groups";
  const from = owner ? 2 : 0;
  const find = (name) => parts.indexOf(name, from);
  const route = pathOf(owner ? parts.map((p, k) => k === 1 ? ":id" : p) : parts);
  const matches = (id) => routeIn(PATTERNS[id], method, route);
  if (method === "GET" || method === "HEAD") {
    const variables = parts.some((p, k) => k >= from && p === "variables" && parts[k - 2] === "pipelines");
    const list = parts.length === 1 && parts[0] === "projects" || parts.length === 3 && (parts[0] === "projects" && parts[2] === "forks" || parts[0] === "groups" && parts[2] === "projects" || parts[0] === "users" && ["projects", "starred_projects", "contributed_projects"].includes(parts[2] ?? "")) || parts.length === 4 && parts[0] === "groups" && parts[2] === "projects" && parts[3] === "shared";
    const simple = /^(true|t|1|yes|y|on)$/i.test(values.filter((f) => f.key === "simple").at(-1)?.value ?? "");
    return (matches("gitlab-token") || variables || list && !simple) && held("gitlab-token") ? "gitlab-token" : null;
  }
  const issue = find("issues");
  const mr = find("merge_requests");
  if (TEXT_PARTS.some((p) => find(p) >= 0)) {
    if (input && held("gitlab-unread")) return "gitlab-unread";
    for (const { key, value } of values) {
      const found = TEXT_FIELDS.has(key) ? textCategory(value, allow, false) : null;
      if (found) return found;
    }
    if (ownerLabel(values.filter((f) => LABEL_FIELDS.has(f.key)).map((f) => f.value)) && held("gitlab-owner-label")) return "gitlab-owner-label";
    if (values.some((f) => LABEL_FIELDS.has(f.key) && filled(f.value)) && held("gitlab-unread")) return "gitlab-unread";
  }
  const removed = values.filter((f) => f.key === "remove_labels").map((f) => f.value);
  if ([issue, mr, find("epics")].some((n) => n >= 0 && parts.length === n + 2 && !/^[a-z_-]+$/.test(parts[n + 1] ?? "")) && (riskLabelIn(removed) || values.some((f) => f.key === "labels")) && held("gitlab-owner-label")) return "gitlab-owner-label";
  const renames = values.filter((f) => f.key === "new_name").map((f) => f.value);
  const labels = find("labels");
  if (labels >= 0 && method === "PUT" && (input || ownerLabel(renames) || renames.some(filled)) && held("gitlab-owner-label")) return "gitlab-owner-label";
  if (labels >= 0 && (method === "DELETE" || method === "PUT" && renames.length)) {
    const named = [parts[labels + 1] ?? "", ...values.filter((f) => f.key === "name").map((f) => f.value)].filter(Boolean);
    if ((!named.length || endpoint.includes(FILLED) || named.some((n) => /^\d+$/.test(n)) || riskLabelIn(named)) && held("gitlab-owner-label")) return "gitlab-owner-label";
  }
  if (mr >= 0 && ["merge", "approve", "unapprove", "approvals", "approval_rules", "reset_approvals", "merge_when_pipeline_succeeds"].includes(parts[mr + 2] ?? "") && held("gitlab-merge")) return "gitlab-merge";
  if (matches("gitlab-merge") && held("gitlab-merge")) return "gitlab-merge";
  for (const n of [issue, mr, find("epics")]) {
    if (allow || n < 0 || !/^\d+$/.test(parts[n + 1] ?? "")) continue;
    const below = parts.slice(n + 2);
    if ((below.length === 0 && (method === "DELETE" || method === "POST") || n === issue && below[0] === "move") && held("gitlab-removal")) return "gitlab-removal";
    if (n === issue && below.length === 0 && values.some((f) => f.key === "description") && held("gitlab-body")) return "gitlab-body";
  }
  const repository = find("repository");
  const job = find("jobs");
  if ((matches("gitlab-release") || repository >= 0 && parts[repository + 1] === "tags") && held("gitlab-release")) return "gitlab-release";
  if ((matches("gitlab-dispatch") || mr >= 0 && parts[mr + 2] === "pipelines" || job >= 0 && parts[job + 2] === "play") && held("gitlab-dispatch")) return "gitlab-dispatch";
  if (matches("gitlab-token") && held("gitlab-token")) return "gitlab-token";
  if (find("draft_notes") >= 0 && ["publish", "bulk_publish"].includes(parts.at(-1) ?? "") && held("gitlab-unread")) return "gitlab-unread";
  return (matches("gitlab-admin") || owner && parts.length > 2 && !RESOURCES.has(parts[2])) && held("gitlab-admin") ? "gitlab-admin" : null;
}
function gitlabEndpoint(_host, path, query = "") {
  const written = path.split("/").filter(Boolean);
  const parts = written.map((p) => decode(p).toLowerCase());
  const at = parts.findIndex((p, k) => p === "api" && (parts[k + 1] === "v4" && k + 2 < parts.length || /^graphql(\.\w+)?$/.test(parts[k + 1] ?? "") && k + 2 === parts.length));
  if (at >= 0) return `/${written.slice(at).join("/")}${query}`;
  const decoded = decode(path);
  return decoded !== path && decoded.includes("/api/") ? gitlabEndpoint("", decoded, query) : null;
}
var API_VALUES = /* @__PURE__ */ new Set(["-H", "--header", "--hostname", "--output", "--jq"]);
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
    if (/^--placeholder(=|$)/.test(a) && held("gitlab-unread")) return null;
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
var GROUPS = { pipe: "ci", pipeline: "ci", sched: "schedule", skd: "schedule", project: "repo", var: "variable", conf: "config", rc: "runner-controller" };
var COMMANDS = {
  ci: { create: "run", stats: "get" },
  mr: { accept: "merge", unapprove: "revoke", new: "create", del: "delete", comment: "note", "new-for": "for", "create-for": "for", "for-issue": "for" },
  issue: { new: "create", del: "delete", comment: "note" },
  incident: { comment: "note" },
  token: { new: "create", rot: "rotate", rm: "revoke" },
  variable: { ex: "export", new: "set", create: "set", remove: "delete", im: "import", ls: "list" },
  release: { ls: "list" }
};
var ADMIN_GROUPS = /* @__PURE__ */ new Set(["deploy-key", "deploy-token", "ssh-key", "gpg-key", "runner", "runner-controller", "service-account", "securefile", "cluster", "schedule"]);
var READS = ["list", "ls", "view"];
var SECRET_KEYS = /* @__PURE__ */ new Set(["token", "gitlab_token", "oauth_token", "job_token", "oauth2_refresh_token", "refresh_token", "client_cert_password", "custom_headers"]);
var NOTE_READS = ["list", "ls", "delete", "del", "resolve", "unresolve", "reopen"];
var BOOLS = "cfprwy";
function textsCategory(sub, leaf, rest, allow) {
  if (["create", "update", "for"].includes(sub) && ownerLabel(optionValues(rest, "l", "label", BOOLS)) && held("gitlab-owner-label")) return "gitlab-owner-label";
  if (sub === "update" && riskLabelIn(optionValues(rest, "u", "unlabel", BOOLS)) && held("gitlab-owner-label")) return "gitlab-owner-label";
  if (rest.some((a) => /^--(copy-issue-labels|with-labels)(=|$)/.test(a)) && held("gitlab-owner-label")) return "gitlab-owner-label";
  if (rest.some((a) => /^--(description-file|template|fill-description|fill-commit-body|recover)(=|$)/.test(a)) && held("gitlab-unread")) return "gitlab-unread";
  const descriptions = optionValues(rest, "d", "description", BOOLS);
  if (sub === "note" && leaf === "publish" && held("gitlab-unread")) return "gitlab-unread";
  const note = sub === "note" && !NOTE_READS.includes(leaf);
  const messages = note ? optionValues(rest, "m", "message", BOOLS) : [];
  if (note && !messages.length && held("gitlab-unread")) return "gitlab-unread";
  const fill = (a) => /^--fill(=(true|t|1))?$/i.test(a) || new RegExp(`^-[${BOOLS}]*f`).test(a) && !/=(false|f|0)$/i.test(a);
  if (["create", "update"].includes(sub) && !descriptions.length && rest.some(fill) && held("gitlab-unread")) return "gitlab-unread";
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
    if (!requests) return "gitlab-unread";
    for (const request of requests) {
      const found = gitlabApiCategory(request, command, allow);
      if (found) return found;
    }
    return null;
  }
  const options = rest.map((a) => a.toLowerCase());
  const matches = (id) => commandIn(PATTERNS[id], ["glab", group, sub, ...words.slice(2)], options);
  if (matches("gitlab-merge") && held("gitlab-merge")) return "gitlab-merge";
  if (["mr", "issue", "incident", "work-items"].includes(group)) {
    const found = textsCategory(sub, leaf, rest, allow);
    if (found) return found;
  }
  if (!allow && ["issue", "mr", "work-items"].includes(group) && sub === "delete" && held("gitlab-removal")) return "gitlab-removal";
  if (!allow && group === "work-items" && sub === "update" && optionValues(rest, "", "status").some((s) => ["wont-do", "duplicate"].includes(s.toLowerCase())) && held("gitlab-removal")) return "gitlab-removal";
  if (!allow && (group === "issue" || group === "work-items") && sub === "update" && (optionValues(rest, "d", "description", BOOLS).length || optionValues(rest, "", "description-file").length) && held("gitlab-body")) return "gitlab-body";
  if (group === "label" && sub === "edit" && optionValues(rest, "n", "new-name").length && held("gitlab-owner-label")) return "gitlab-owner-label";
  if (group === "label" && sub === "delete" && riskLabelIn([third || FILLED]) && held("gitlab-owner-label")) return "gitlab-owner-label";
  if ((matches("gitlab-release") || group === "release" && !["list", "view", "download"].includes(sub)) && held("gitlab-release")) return "gitlab-release";
  if (matches("gitlab-dispatch") && held("gitlab-dispatch")) return "gitlab-dispatch";
  if (group === "auth" && !(sub === "status" && !rest.some((a) => token(a.split("=", 1)[0] ?? "") && !/^(-t|--show-token)=(0|f|false)$/i.test(a))) && held("gitlab-token")) return "gitlab-token";
  if (group === "config" && ["get", "set"].includes(sub) && SECRET_KEYS.has((third ?? "").toLowerCase()) && held("gitlab-token")) return "gitlab-token";
  if (matches("gitlab-token") && held("gitlab-token")) return "gitlab-token";
  if (matches("gitlab-admin") && held("gitlab-admin")) return "gitlab-admin";
  if (ADMIN_GROUPS.has(group) && sub !== "" && !READS.includes(sub) && !(sub === "agent" && READS.includes(leaf)) && held("gitlab-admin")) return "gitlab-admin";
  return null;
}
function glabCategory(args, command, allow) {
  return judge(positionals(args, false), command, allow) ?? judge(positionals(args, true), command, allow);
}
export {
  PATTERNS,
  TEXTS,
  gitlabApiCategory,
  gitlabEndpoint,
  glabCategory
};
