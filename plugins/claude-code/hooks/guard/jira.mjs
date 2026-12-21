import { FILLED, JR_ADMIN, JR_BODY, JR_REMOVAL, JR_TOKEN, LABEL } from "./categories.mjs";
import { holdsOwnerLabel, optionValues, ownerLabel, positionals, riskLabelIn } from "./github.mjs";
import { decode } from "./gitlab.mjs";
const unread = (value) => /[$`]/.test(value) || value.includes(FILLED);
const closing = (values) => values.some((v) => unread(v) || ["wontdo", "duplicate", "duplicates", "isduplicatedby"].includes(v.toLowerCase().replace(/[^a-z]/g, "")));
const setsLabels = (text, parsed) => !parsed || /"labels"\s*:|"labelsfields"\s*:|"fieldid"\s*:\s*"labels"|\blabels\s*[=:]/.test(text);
function keepsRisk(body) {
  if (!body || typeof body !== "object") return false;
  const { fields, update } = body;
  const ops = update?.labels;
  return fields?.labels === void 0 && (ops === void 0 || Array.isArray(ops) && ops.every((op) => op !== null && typeof op === "object" && Object.entries(op).every(([k, v]) => k === "add" || k === "remove" && typeof v === "string" && !riskLabelIn([v]))));
}
const bulkAdds = (text) => {
  const options = [...text.matchAll(/"bulkeditmultiselectfieldoption"\s*:\s*"([^"]*)"/g)].map((m) => m[1]);
  return options.length > 0 && options.every((o) => o === "add");
};
const strings = (value) => typeof value === "string" ? [value] : Array.isArray(value) ? value.flatMap(strings) : value !== null && typeof value === "object" ? Object.values(value).flatMap(strings) : [];
const labelsRefused = (values) => values.some(unread) || ownerLabel(values);
const ADMIN = /* @__PURE__ */ new Set(["project", "projectcategory", "permissionscheme", "notificationscheme", "issuesecurityschemes", "workflow", "workflows", "workflowscheme", "role", "group", "user", "webhook", "field", "fieldconfiguration", "screens", "issuetype", "issuetypescheme", "status", "statuses", "resolution", "priority", "application-properties", "settings"]);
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
    if ((existing || key === "" || key === "bulk") && method !== "DELETE" && (input || setsLabels(text, body !== void 0) && holdsOwnerLabel(decoded))) return LABEL;
    if (existing && setsLabels(text, body !== void 0) && !keepsRisk(body)) return LABEL;
    if (allow) return null;
    if (itself && method === "DELETE" || key === "archive" || sub === "transitions") return JR_REMOVAL;
    if (itself && /"description"\s*:/.test(text)) return JR_BODY;
    return null;
  }
  if (resource === "bulk" && key === "issues") {
    if (["fields", "move"].includes(sub) && (input || setsLabels(text, body !== void 0) && (holdsOwnerLabel(decoded) || !bulkAdds(text)))) return LABEL;
    if (allow || ["watch", "unwatch"].includes(sub)) return null;
    return ["fields", "move"].includes(sub) ? /"description"\s*:|"fieldid"\s*:\s*"description"/.test(text) ? JR_BODY : null : JR_REMOVAL;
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
    if (input || typeof type !== "string" || closing([type])) return JR_REMOVAL;
  }
  return ADMIN.has(resource) ? JR_ADMIN : null;
}
function jiraEndpoint(_host, path, query = "") {
  const written = path.split("/").filter(Boolean);
  const parts = written.map((p) => decode(p).toLowerCase());
  const at = parts.findIndex((p, k) => p === "rest" && parts[k + 1] === "api" && ["2", "3", "latest"].includes(parts[k + 2] ?? ""));
  return at < 0 ? null : `/${written.slice(at).join("/")}${query}`;
}
const BOOLS = "ey";
function acliJudge({ words, help, rest }, _command, allow) {
  const [product = "", group = "", sub = "", fourth = ""] = words;
  const values = (short, long) => optionValues(rest, short, long, BOOLS);
  if (help.size) return null;
  if (group === "auth" && sub !== "status") return JR_TOKEN;
  if (product === "admin" && group === "user") return JR_ADMIN;
  if (product !== "jira") return null;
  if (group === "workitem") {
    if (sub === "create" && (labelsRefused(values("l", "label")) || values("", "from-json").length)) return LABEL;
    if (sub === "create-bulk" && (values("", "from-json").length || values("", "from-csv").length)) return LABEL;
    if (sub === "edit" && (labelsRefused(values("l", "labels")) || riskLabelIn(values("", "remove-labels")) || values("", "from-json").length)) return LABEL;
    if (allow) return null;
    if (["delete", "archive"].includes(sub) || sub === "transition" && closing(values("s", "status"))) return JR_REMOVAL;
    if (sub === "link" && fourth === "create" && (closing(values("", "type")) || values("", "from-json").length || values("", "from-csv").length)) return JR_REMOVAL;
    if (sub === "edit" && (values("d", "description").length || values("", "description-file").length)) return JR_BODY;
    return null;
  }
  return group === "project" && ["create", "update", "delete", "archive", "restore"].includes(sub) || group === "field" && ["create", "delete", "cancel-delete"].includes(sub) || group === "filter" && sub === "change-owner" ? JR_ADMIN : null;
}
function acliCategory(args, command, allow) {
  return acliJudge(positionals(args, false), command, allow) ?? acliJudge(positionals(args, true), command, allow);
}
export {
  acliCategory,
  jiraApiCategory,
  jiraEndpoint
};
