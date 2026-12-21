import { AZ_ADMIN, AZ_BODY, AZ_REMOVAL, AZ_TOKEN, AZ_UNREAD, DISPATCH, FILLED, LABEL, MERGE, RELEASE, held } from "./categories.mjs";
import { ownerLabel, positionals, riskLabelIn } from "./github.mjs";
import { decode } from "./gitlab.mjs";
function azOption(args, long, short = "") {
  const out = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i] ?? "";
    if (a === "--") break;
    const named = /^--([A-Za-z][\w-]*)(?:=([\s\S]*))?$/.exec(a);
    let inline;
    if (named) {
      if (!long.startsWith((named[1] ?? "").toLowerCase())) continue;
      inline = named[2];
    } else if (short && a.startsWith(`-${short}`)) inline = a.length > 2 ? a.slice(2).replace(/^=/, "") : void 0;
    else continue;
    if (inline !== void 0) {
      out.push([inline]);
      continue;
    }
    const values = [];
    while (i + 1 < args.length && !/^-[A-Za-z-]/.test(args[i + 1] ?? "")) values.push(args[++i] ?? "");
    out.push(values);
  }
  return out;
}
const unread = (value) => value.startsWith("@") || /[$`]/.test(value) || value.includes(FILLED);
const set = (uses) => uses.some((v) => !v.length || v.some((x) => x.toLowerCase() !== "false"));
const tagsRefused = (values) => values.some(unread) || ownerLabel(values.map((v) => v.replaceAll(";", ",")));
const namedRisk = (endpoint, name) => name === void 0 || endpoint.includes(FILLED) || /^[0-9a-f]{8}-?([0-9a-f]{4}-?){3}[0-9a-f]{12}$/.test(name.replace(/[{}()\s]|%7b|%7d|%28|%29|%20/gi, "")) || riskLabelIn([name]);
const fieldName = (name) => name.trim().toLowerCase().replace(/^\/?fields\//, "").replace(/^system\./, "");
function fieldsCategory(fields, update, allow) {
  const named = (name) => fields.filter((f) => fieldName(f.name) === name).map((f) => f.value);
  if (fields.some((f) => unread(f.name)) || named("state").some(unread)) return AZ_UNREAD;
  if (tagsRefused(named("tags")) || update && named("tags").length) return LABEL;
  if (allow) return null;
  if (update && named("state").some((v) => v.trim().toLowerCase() === "removed")) return AZ_REMOVAL;
  return update && fields.some((f) => fieldName(f.name) === "description") ? AZ_BODY : null;
}
function patches(value) {
  if (Array.isArray(value)) return value.flatMap(patches);
  if (!value || typeof value !== "object") return [];
  const { path, from, value: set2 } = value;
  const own = [path, from].flatMap((name) => typeof name === "string" ? [{ name, value: typeof set2 === "string" ? set2 : JSON.stringify(set2 ?? "") }] : []);
  return [...own, ...Object.values(value).flatMap(patches)];
}
const OPEN_STATUSES = /* @__PURE__ */ new Set(["active", "abandoned", "notset", "0", "1", "2"]);
const ADMIN_AREAS = /* @__PURE__ */ new Set(["policy", "securitynamespaces", "accesscontrolentries", "accesscontrollists", "securityroles", "graph", "projects", "distributedtask", "serviceendpoint", "extensionmanagement", "userentitlements", "groupentitlements", "hooks", "settings"]);
const TOKEN_AREAS = /* @__PURE__ */ new Set(["tokens", "tokenadmin", "token"]);
function azureApiCategory({ method, endpoint, fields, input, own }, _command, allow) {
  const path = endpoint.replaceAll(FILLED, "").split(/[?#]/)[0] ?? "";
  const parts = path.split("/").filter(Boolean).map((p) => decode(p).toLowerCase());
  parts.splice(0, parts.indexOf("_apis") + 1);
  const [area = "", resource = ""] = parts;
  if (TOKEN_AREAS.has(area)) return AZ_TOKEN;
  if (method === "GET" || method === "HEAD") return null;
  const values = fields.map((f) => ({ key: f.slice(0, Math.max(0, f.indexOf("="))).toLowerCase(), value: f.slice(f.indexOf("=") + 1) }));
  const named = (key) => values.filter((f) => f.key === key).map((f) => f.value);
  const repository = area === "git" && resource === "repositories";
  if (repository && parts[3] === "pullrequests" && parts.length <= 5) {
    if (input || named("status").some((s) => !OPEN_STATUSES.has(s.toLowerCase())) || named("autocompletesetby").length || named("completionoptions").length) return MERGE;
    if (tagsRefused(named("labels"))) return LABEL;
  }
  if (repository && parts[3] === "pullrequests" && parts[5] === "labels" && (input || tagsRefused(named("name")))) return LABEL;
  if (repository && parts[3] === "pullrequests" && parts[5] === "labels" && method === "DELETE" && namedRisk(endpoint, parts[6])) return LABEL;
  if (area === "wit" && ["workitems", "recyclebin"].includes(resource) && method === "DELETE") return allow ? null : AZ_REMOVAL;
  if (area === "wit" && (resource === "workitems" || resource === "$batch")) {
    let body;
    try {
      body = input ? void 0 : JSON.parse(own.trim());
    } catch {
      body = void 0;
    }
    if (body === void 0) return AZ_UNREAD;
    return fieldsCategory(patches(body), resource === "$batch" || !(parts[2] ?? "").startsWith("$") || method === "PATCH", allow);
  }
  if (area === "wit" && resource === "tags" && tagsRefused(named("name"))) return LABEL;
  if (area === "wit" && resource === "tags" && (method === "DELETE" || input || named("name").length) && namedRisk(endpoint, parts[2])) return LABEL;
  if ((area === "pipelines" && resource === "approvals" || area === "release" || area === "packaging") && held(RELEASE)) return RELEASE;
  if ((area === "pipelines" && parts[2] === "runs" || area === "build" && resource === "builds" && method === "POST") && held(DISPATCH)) return DISPATCH;
  if (repository && (parts.length <= 3 || parts[3] === "refs" && method === "PATCH")) return AZ_ADMIN;
  return ADMIN_AREAS.has(area) || area === "git" && resource === "recyclebin" || area === "pipelines" && ["pipelinepermissions", "checks"].includes(resource) ? AZ_ADMIN : null;
}
function azureEndpoint(_host, path, query = "") {
  const written = path.split("/").filter(Boolean);
  const at = written.findIndex((p) => decode(p).toLowerCase() === "_apis");
  return at < 0 ? null : `/${written.slice(at).join("/")}${query}`;
}
const INVOKE_ADMIN = /* @__PURE__ */ new Set(["policy", "security", "graph", "core", "distributedtask", "serviceendpoint", "extensionmanagement", "memberentitlementmanagement", "hooks", "settings"]);
function invokeCategory(rest, allow) {
  const value = (long, fallback = "") => (azOption(rest, long).flat().at(-1) ?? fallback).toLowerCase();
  const area = value("area");
  const resource = value("resource");
  const method = value("http-method", "get").toUpperCase();
  if (TOKEN_AREAS.has(area)) return AZ_TOKEN;
  if (method === "GET" || method === "HEAD") return null;
  if (area === "wit" && ["workitems", "recyclebin"].includes(resource) && method === "DELETE") return allow ? null : AZ_REMOVAL;
  if (area === "wit" && ["workitems", "$batch", "workitemsbatchupdate"].includes(resource)) return AZ_UNREAD;
  if (area === "git" && resource === "pullrequests") return MERGE;
  if (area === "git" && resource === "pullrequestlabels" || area === "wit" && resource === "tags") return LABEL;
  if ((["release", "packaging"].includes(area) || area === "pipelines" && resource === "approvals") && held(RELEASE)) return RELEASE;
  if ((area === "pipelines" && resource === "runs" || area === "build" && resource === "builds" && method === "POST") && held(DISPATCH)) return DISPATCH;
  return INVOKE_ADMIN.has(area) || area === "git" && (resource === "repositories" || resource === "refs" && method === "PATCH") ? AZ_ADMIN : null;
}
const COMMANDS = [
  [AZ_TOKEN, ["login", "logout", "account (get-access-token|set|clear)", "devops (login|logout)"]],
  [RELEASE, ["pipelines release create", "artifacts universal publish"]],
  [DISPATCH, ["pipelines (run|build queue)"]],
  [AZ_ADMIN, [
    "repos (create|delete|update|import create)",
    "repos policy (\\S+ )?(create|update|delete)",
    "repos ref (lock|unlock)",
    "devops security group (create|update|delete|membership (add|remove))",
    "devops security permission (update|reset|reset-all)",
    "devops (project|team) (create|delete|update)",
    "devops user (add|remove|update)",
    "devops extension (install|uninstall|enable|disable)",
    "devops service-endpoint ((azurerm |github )?create|update|delete|convert)",
    "devops admin banner (add|update|remove)",
    "devops migrations (create|pause|resume|abandon|cutover (now|approve|set|cancel)|pipelines (submit|update|retry|delete))",
    "pipelines (variable-group (variable )?|variable )(create|update|delete)"
  ]]
];
function azJudge({ words, help, rest }, _command, allow) {
  const path = words.join(" ").toLowerCase();
  const at = (command) => new RegExp(`^(${command})( |$)`).test(path);
  if (help.size) return null;
  if (at("devops invoke")) return invokeCategory(rest, allow);
  const pr = (sub) => at(`repos pr ${sub}`);
  const values = (long, short = "") => azOption(rest, long, short).flat();
  if ((pr("create") || pr("update")) && (set(azOption(rest, "auto-complete")) || set(azOption(rest, "bypass-policy")))) return MERGE;
  if (pr("update") && values("status").some((s) => !OPEN_STATUSES.has(s.toLowerCase()))) return MERGE;
  if (pr("create") && tagsRefused(values("labels").flatMap((v) => v.split(/\s+/)))) return LABEL;
  if (at("boards work-item delete")) return allow ? null : AZ_REMOVAL;
  const update = at("boards work-item update");
  if (update || at("boards work-item create")) {
    const fields = values("fields", "f").map((f) => ({ name: f.includes("=") ? f.slice(0, f.indexOf("=")) : f, value: f.slice(f.indexOf("=") + 1) }));
    const state = values("state").map((value) => ({ name: "State", value }));
    const description = update ? values("description", "d").map((value) => ({ name: "Description", value })) : [];
    const found = fieldsCategory([...fields, ...state, ...description], update, allow);
    if (found) return found;
  }
  return COMMANDS.find(([category, commands]) => held(category) && commands.some(at))?.[0] ?? null;
}
function azCategory(args, command, allow) {
  return azJudge(positionals(args, false), command, allow) ?? azJudge(positionals(args, true), command, allow);
}
export {
  azCategory,
  azOption,
  azureApiCategory,
  azureEndpoint
};
