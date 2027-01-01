import {
  commandIn,
  commands,
  pathOf,
  routeIn,
  routes
} from "./7RY5A7YC.mjs";
import {
  decode,
  holdsOwnerLabel,
  optionValues,
  ownerLabel,
  positionals,
  riskLabelIn
} from "./SDWIKO6L.mjs";
import {
  FILLED,
  SHARED,
  held
} from "./AWV64T5C.mjs";
import "./4OY62NYT.mjs";
import "./XJBSLQNR.mjs";
import "./AOCDY5XQ.mjs";
import "./Y3U454SA.mjs";
import "./GWAHV7Q7.mjs";
import "./PKOLFQXU.mjs";

// node_modules/@cedarloom/tracker-jira/src/guard.mjs
var TEXTS = {
  "jira-admin": { description: "a Jira admin operation", reason: SHARED.ownerDoes, match: "Changes of projects, fields, filters, users and other settings", examples: { refused: ["acli jira project delete --key P"], passes: ["acli jira project list"] } },
  "jira-token": { description: "a command that changes an Atlassian sign-in", reason: SHARED.ownerDoes, match: "acli auth, but its status", examples: { refused: ["acli jira auth login"], passes: ["acli jira auth status"] } },
  "jira-removal": { description: "a removal of a Jira work item without the owner's consent (a delete, an archive, a transition that may close it as Won't Do, or a Duplicate link)", reason: "Ask the owner: they do it on Jira, or the owner sets autonomy.actions.removals to notify or allow in the user config.", match: "A delete, an archive, a transition that may close the item as Won't Do, and a Duplicate link", examples: { refused: ["acli jira workitem delete --key KEY-1"], passes: ["acli jira workitem transition --key KEY-1 --status Done"] } },
  "jira-body": { description: "a Jira work item description edit that may drop Done when items", reason: "Ask the owner: they edit it on Jira, or the owner sets autonomy.actions.removals to notify or allow in the user config.", match: "A write of a work item's description", examples: { refused: ['acli jira workitem edit --key KEY-1 --description "New text"'], passes: ['acli jira workitem edit --key KEY-1 --summary "New title"'] } },
  "jira-owner-label": { ...SHARED.ownerLabel, reason: `${SHARED.ownerLabel.reason} \`cedarloom issue edit <KEY-n> --add-label <name>\` adds a label and keeps the others.`, match: "A label change that names an owner's label, may name one, or may take a risk label away", examples: { refused: ["acli jira workitem edit --key KEY-1 --labels bug"], passes: ["acli jira workitem create --project P --type Bug --summary x --label bug"] } }
};
var PATTERNS = {
  "jira-admin": [
    ...commands(
      "acli admin user",
      "acli jira project create",
      "acli jira project update",
      "acli jira project delete",
      "acli jira project archive",
      "acli jira project restore",
      "acli jira field create",
      "acli jira field delete",
      "acli jira field cancel-delete",
      "acli jira filter change-owner"
    ),
    // Projects, schemes, workflows, roles, groups, users, fields, webhooks and the site's settings.
    ...routes(
      "rest/api/*/project/**",
      "rest/api/*/projectcategory/**",
      "rest/api/*/permissionscheme/**",
      "rest/api/*/notificationscheme/**",
      "rest/api/*/issuesecurityschemes/**",
      "rest/api/*/workflow/**",
      "rest/api/*/workflows/**",
      "rest/api/*/workflowscheme/**",
      "rest/api/*/role/**",
      "rest/api/*/group/**",
      "rest/api/*/user/**",
      "rest/api/*/webhook/**",
      "rest/api/*/field/**",
      "rest/api/*/fieldconfiguration/**",
      "rest/api/*/screens/**",
      "rest/api/*/issuetype/**",
      "rest/api/*/issuetypescheme/**",
      "rest/api/*/status/**",
      "rest/api/*/statuses/**",
      "rest/api/*/resolution/**",
      "rest/api/*/priority/**",
      "rest/api/*/application-properties/**",
      "rest/api/*/settings/**"
    )
  ]
};
var unread = (value) => /[$`]/.test(value) || value.includes(FILLED);
var closing = (values) => values.some((v) => unread(v) || ["wontdo", "duplicate", "duplicates", "isduplicatedby"].includes(v.toLowerCase().replace(/[^a-z]/g, "")));
var setsLabels = (text, parsed) => !parsed || /"labels"\s*:|"labelsfields"\s*:|"fieldid"\s*:\s*"labels"|\blabels\s*[=:]/.test(text);
function keepsRisk(body) {
  if (!body || typeof body !== "object") return false;
  const { fields, update } = body;
  const ops = update?.labels;
  return fields?.labels === void 0 && (ops === void 0 || Array.isArray(ops) && ops.every((op) => op !== null && typeof op === "object" && Object.entries(op).every(([k, v]) => k === "add" || k === "remove" && typeof v === "string" && !riskLabelIn([v]))));
}
var bulkAdds = (text) => {
  const options = [...text.matchAll(/"bulkeditmultiselectfieldoption"\s*:\s*"([^"]*)"/g)].map((m) => m[1]);
  return options.length > 0 && options.every((o) => o === "add");
};
var strings = (value) => typeof value === "string" ? [value] : Array.isArray(value) ? value.flatMap(strings) : value !== null && typeof value === "object" ? Object.values(value).flatMap(strings) : [];
var labelsRefused = (values) => values.some(unread) || ownerLabel(values);
function jiraApiCategory({ method, endpoint, fields, input, own }, _command, allow) {
  if (method === "GET" || method === "HEAD") return null;
  const parts = (endpoint.replaceAll(FILLED, "").split(/[?#]/)[0] ?? "").split("/").filter(Boolean).map((p) => decode(p).toLowerCase()).slice(3);
  const [resource = "", key = "", sub = ""] = parts;
  let body;
  try {
    body = JSON.parse(own);
  } catch {
    body = void 0;
  }
  const text = `${body === void 0 ? own : JSON.stringify(body)} ${fields.join(" ")}`.toLowerCase();
  const decoded = `${text} ${strings(body).join(" ")}`.toLowerCase();
  if (resource === "issue") {
    const itself = key !== "" && !["bulk", "archive", "unarchive"].includes(key) && parts.length === 2;
    const existing = (itself || sub === "transitions") && method !== "DELETE";
    if ((existing || key === "" || key === "bulk") && method !== "DELETE" && (input || setsLabels(text, body !== void 0) && holdsOwnerLabel(decoded)) && held("jira-owner-label")) return "jira-owner-label";
    if (existing && setsLabels(text, body !== void 0) && !keepsRisk(body) && held("jira-owner-label")) return "jira-owner-label";
    if (allow) return null;
    if ((itself && method === "DELETE" || key === "archive" || sub === "transitions") && held("jira-removal")) return "jira-removal";
    if (existing && (input || /"description"\s*:/.test(text)) && held("jira-body")) return "jira-body";
    return null;
  }
  if (resource === "bulk" && key === "issues") {
    if (["fields", "move"].includes(sub) && (input || setsLabels(text, body !== void 0) && (holdsOwnerLabel(decoded) || !bulkAdds(text))) && held("jira-owner-label")) return "jira-owner-label";
    if (allow || ["watch", "unwatch"].includes(sub)) return null;
    if (["fields", "move"].includes(sub)) return (input || /"description"\s*:|"fieldid"\s*:\s*"description"/.test(text)) && held("jira-body") ? "jira-body" : null;
    return held("jira-removal") ? "jira-removal" : null;
  }
  if (resource === "issuelink" && !allow) {
    const types = fields.filter((f) => f.startsWith("type="));
    const typed = types.length === 1 ? types[0].slice("type=".length) : void 0;
    let type;
    try {
      type = typed === void 0 ? void 0 : JSON.parse(typed)?.name;
    } catch {
      type = void 0;
    }
    if ((input || typeof type !== "string" || closing([type])) && held("jira-removal")) return "jira-removal";
  }
  return routeIn(PATTERNS["jira-admin"], method, pathOf(["rest", "api", "latest", ...parts])) && held("jira-admin") ? "jira-admin" : null;
}
function jiraEndpoint(_host, path, query = "") {
  const written = path.split("/").filter(Boolean);
  const parts = written.map((p) => decode(p).toLowerCase());
  const at = parts.findIndex((p, k) => p === "rest" && parts[k + 1] === "api" && ["2", "3", "latest"].includes(parts[k + 2] ?? ""));
  return at < 0 ? null : `/${written.slice(at).join("/")}${query}`;
}
var BOOLS = "ey";
function acliJudge({ words, help, rest }, _command, allow) {
  const [product = "", group = "", sub = "", fourth = ""] = words;
  const values = (short, long) => optionValues(rest, short, long, BOOLS);
  if (help.size) return null;
  if (group === "auth" && sub !== "status" && held("jira-token")) return "jira-token";
  if (commandIn(PATTERNS["jira-admin"], ["acli", ...words]) && held("jira-admin")) return "jira-admin";
  if (product !== "jira") return null;
  if (group === "workitem") {
    if (sub === "create" && (labelsRefused(values("l", "label")) || values("", "from-json").length) && held("jira-owner-label")) return "jira-owner-label";
    if (sub === "create-bulk" && (values("", "from-json").length || values("", "from-csv").length) && held("jira-owner-label")) return "jira-owner-label";
    const set = values("l", "labels").flatMap((v) => v.split(","));
    const critical = (v) => v.trim().toLowerCase().endsWith(":critical") && riskLabelIn([v]);
    if (sub === "edit" && set.length && (!set.some(critical) || riskLabelIn(set.filter((v) => !critical(v)))) && held("jira-owner-label")) return "jira-owner-label";
    if (sub === "edit" && (labelsRefused(values("l", "labels")) || riskLabelIn(values("", "remove-labels")) || values("", "from-json").length) && held("jira-owner-label")) return "jira-owner-label";
    if (allow) return null;
    if ((["delete", "archive"].includes(sub) || sub === "transition" && closing(values("s", "status"))) && held("jira-removal")) return "jira-removal";
    if (sub === "link" && fourth === "create" && (closing(values("", "type")) || values("", "from-json").length || values("", "from-csv").length) && held("jira-removal")) return "jira-removal";
    if (sub === "edit" && (values("d", "description").length || values("", "description-file").length || values("", "from-json").length) && held("jira-body")) return "jira-body";
  }
  return null;
}
function acliCategory(args, command, allow) {
  return acliJudge(positionals(args, false), command, allow) ?? acliJudge(positionals(args, true), command, allow);
}
export {
  PATTERNS,
  TEXTS,
  acliCategory,
  jiraApiCategory,
  jiraEndpoint
};
