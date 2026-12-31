import {
  commandIn,
  commands,
  pathOf,
  routeIn,
  routes
} from "./CBZUZZI7.mjs";
import {
  decode,
  ownerLabel,
  positionals,
  riskLabelIn
} from "./KUIA3UM6.mjs";
import {
  FILLED,
  SHARED,
  held
} from "./N5BPJCPL.mjs";
import "./UZPAP6V3.mjs";
import "./XJBSLQNR.mjs";
import "./752B7RBQ.mjs";
import "./ZYOAPLXK.mjs";
import "./GWAHV7Q7.mjs";
import "./PKOLFQXU.mjs";

// node_modules/@cedarloom/tracker-azure/src/guard.mjs
var TEXTS = {
  "azure-merge": { ...SHARED.merge, match: "A pull request completed or set to complete by itself", examples: { refused: ["az repos pr update --id 5 --status completed"], passes: ["az repos pr update --id 5 --status abandoned"] } },
  "azure-release": { ...SHARED.release, match: "az pipelines release create, artifacts universal publish, and the release, packaging and approval routes", examples: { refused: ["az pipelines release create --definition-name r"], passes: ["az pipelines release list"] } },
  "azure-dispatch": { ...SHARED.dispatch, match: "az pipelines run and build queue, and the routes that start a run", examples: { refused: ["az pipelines run --name ci"], passes: ["az pipelines runs list"] } },
  "azure-admin": { description: "an Azure DevOps admin operation", reason: SHARED.ownerDoes, match: "Changes of projects, repositories, policies, permissions, service connections, variables and other settings", examples: { refused: ["az repos delete --id r"], passes: ["az repos list"] } },
  "azure-token": { description: "a command that prints or changes an Azure or Azure DevOps token or sign-in", reason: SHARED.ownerDoes, match: "az login, logout, account get-access-token, set and clear, devops login and logout, and the token routes", examples: { refused: ["az account get-access-token"], passes: ["az account show"] } },
  "azure-removal": { description: "a removal of an Azure DevOps work item without the owner's consent (a delete or the state Removed)", reason: "Ask the owner: they do it on Azure DevOps, or the owner sets autonomy.actions.removals to notify or allow in the user config.", match: "A delete of a work item, and the state Removed", examples: { refused: ["az boards work-item delete --id 3"], passes: ["az boards work-item update --id 3 --state Closed"] } },
  "azure-body": { description: "an Azure DevOps work item description edit that may drop Done when items", reason: "Ask the owner: they edit it on Azure DevOps, or the owner sets autonomy.actions.removals to notify or allow in the user config.", match: "A write of a work item's description", examples: { refused: ['az boards work-item update --id 3 --description "New text"'], passes: ['az boards work-item update --id 3 --title "New title"'] } },
  "azure-owner-label": { ...SHARED.ownerLabel, match: "A tag or label change that names an owner's label, may name one, or may take a risk label away", examples: { refused: ['az boards work-item create --type Bug --title x --fields "System.Tags=cl:uncapped"'], passes: ['az boards work-item create --type Bug --title x --fields "System.Tags=bug"'] } },
  "azure-unread": { description: "an Azure DevOps value or request body the guard cannot read (a file, stdin or a word the shell fills in)", reason: "Give the values literally, without @file, $ or a backtick.", match: "A value or a request body of a work item the guard cannot read", examples: { refused: ['az boards work-item update --id 3 --state "$STATE"'], passes: ["az boards work-item update --id 3 --state Active"] } }
};
var PATTERNS = {
  "azure-token": [
    ...commands("az login", "az logout", "az account get-access-token", "az account set", "az account clear", "az devops login", "az devops logout"),
    { route: "_apis/tokens/**", method: "**" },
    { route: "_apis/tokenadmin/**", method: "**" },
    { route: "_apis/token/**", method: "**" }
  ],
  "azure-release": [
    ...commands("az pipelines release create", "az artifacts universal publish"),
    ...routes("_apis/release/**", "_apis/packaging/**", "_apis/pipelines/approvals/**")
  ],
  "azure-dispatch": [
    ...commands("az pipelines run", "az pipelines build queue"),
    ...routes("_apis/pipelines/*/runs/**"),
    { route: "_apis/build/builds/**", method: "POST" }
  ],
  "azure-admin": [
    ...commands(
      "az repos create",
      "az repos delete",
      "az repos update",
      "az repos import create",
      "az repos ref lock",
      "az repos ref unlock",
      // Of a policy, and of a policy of one type.
      "az repos policy create",
      "az repos policy update",
      "az repos policy delete",
      "az repos policy ** create",
      "az repos policy ** update",
      "az repos policy ** delete",
      "az devops security group create",
      "az devops security group update",
      "az devops security group delete",
      "az devops security group membership add",
      "az devops security group membership remove",
      "az devops security permission update",
      "az devops security permission reset",
      "az devops security permission reset-all",
      "az devops project create",
      "az devops project delete",
      "az devops project update",
      "az devops team create",
      "az devops team delete",
      "az devops team update",
      "az devops user add",
      "az devops user remove",
      "az devops user update",
      "az devops extension install",
      "az devops extension uninstall",
      "az devops extension enable",
      "az devops extension disable",
      "az devops service-endpoint create",
      "az devops service-endpoint azurerm create",
      "az devops service-endpoint github create",
      "az devops service-endpoint update",
      "az devops service-endpoint delete",
      "az devops service-endpoint convert",
      "az devops admin banner add",
      "az devops admin banner update",
      "az devops admin banner remove",
      "az devops migrations create",
      "az devops migrations pause",
      "az devops migrations resume",
      "az devops migrations abandon",
      "az devops migrations cutover now",
      "az devops migrations cutover approve",
      "az devops migrations cutover set",
      "az devops migrations cutover cancel",
      "az devops migrations pipelines submit",
      "az devops migrations pipelines update",
      "az devops migrations pipelines retry",
      "az devops migrations pipelines delete",
      "az pipelines variable create",
      "az pipelines variable update",
      "az pipelines variable delete",
      "az pipelines variable-group create",
      "az pipelines variable-group update",
      "az pipelines variable-group delete",
      "az pipelines variable-group variable create",
      "az pipelines variable-group variable update",
      "az pipelines variable-group variable delete"
    ),
    ...routes(
      "_apis/git/repositories",
      "_apis/git/repositories/*",
      "_apis/git/recyclebin/**",
      "_apis/pipelines/pipelinepermissions/**",
      "_apis/pipelines/checks/**",
      // Settings, permissions, members, service connections, agents and secrets.
      "_apis/policy/**",
      "_apis/securitynamespaces/**",
      "_apis/accesscontrolentries/**",
      "_apis/accesscontrollists/**",
      "_apis/securityroles/**",
      "_apis/graph/**",
      "_apis/projects/**",
      "_apis/distributedtask/**",
      "_apis/serviceendpoint/**",
      "_apis/extensionmanagement/**",
      "_apis/userentitlements/**",
      "_apis/groupentitlements/**",
      "_apis/hooks/**",
      "_apis/settings/**"
    ),
    { route: "_apis/git/repositories/*/refs/**", method: "PATCH" }
  ]
};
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
var unread = (value) => value.startsWith("@") || /[$`]/.test(value) || value.includes(FILLED);
var set = (uses) => uses.some((v) => !v.length || v.some((x) => x.toLowerCase() !== "false"));
var tagsRefused = (values) => values.some(unread) || ownerLabel(values.map((v) => v.replaceAll(";", ",")));
var namedRisk = (endpoint, name) => name === void 0 || endpoint.includes(FILLED) || /^[0-9a-f]{8}-?([0-9a-f]{4}-?){3}[0-9a-f]{12}$/.test(name.replace(/[{}()\s]|%7b|%7d|%28|%29|%20/gi, "")) || riskLabelIn([name]);
var fieldName = (name) => name.trim().toLowerCase().replace(/^\/?fields\//, "").replace(/^system\./, "");
function fieldsCategory(fields, update, allow) {
  const named = (name) => fields.filter((f) => fieldName(f.name) === name).map((f) => f.value);
  if ((fields.some((f) => unread(f.name)) || named("state").some(unread)) && held("azure-unread")) return "azure-unread";
  if ((tagsRefused(named("tags")) || update && named("tags").length) && held("azure-owner-label")) return "azure-owner-label";
  if (allow) return null;
  if (update && named("state").some((v) => v.trim().toLowerCase() === "removed") && held("azure-removal")) return "azure-removal";
  return update && fields.some((f) => fieldName(f.name) === "description") && held("azure-body") ? "azure-body" : null;
}
function patches(value) {
  if (Array.isArray(value)) return value.flatMap(patches);
  if (!value || typeof value !== "object") return [];
  const { path, from, value: set2 } = value;
  const own = [path, from].flatMap((name) => typeof name === "string" ? [{ name, value: typeof set2 === "string" ? set2 : JSON.stringify(set2 ?? "") }] : []);
  return [...own, ...Object.values(value).flatMap(patches)];
}
var OPEN_STATUSES = /* @__PURE__ */ new Set(["active", "abandoned", "notset", "0", "1", "2"]);
function azureApiCategory({ method, endpoint, fields, input, own }, _command, allow) {
  const path = endpoint.replaceAll(FILLED, "").split(/[?#]/)[0] ?? "";
  const parts = path.split("/").filter(Boolean).map((p) => decode(p).toLowerCase());
  parts.splice(0, parts.indexOf("_apis") + 1);
  const [area = "", resource = ""] = parts;
  const route = pathOf(["_apis", ...parts]);
  const matches = (id) => routeIn(PATTERNS[id], method, route);
  if (matches("azure-token") && held("azure-token")) return "azure-token";
  if (method === "GET" || method === "HEAD") return null;
  const values = fields.map((f) => ({ key: f.slice(0, Math.max(0, f.indexOf("="))).toLowerCase(), value: f.slice(f.indexOf("=") + 1) }));
  const named = (key) => values.filter((f) => f.key === key).map((f) => f.value);
  const repository = area === "git" && resource === "repositories";
  if (repository && parts[3] === "pullrequests" && parts.length <= 5) {
    if ((input || named("status").some((s) => !OPEN_STATUSES.has(s.toLowerCase())) || named("autocompletesetby").length || named("completionoptions").length) && held("azure-merge")) return "azure-merge";
    if ((input || tagsRefused(named("labels"))) && held("azure-owner-label")) return "azure-owner-label";
  }
  if (repository && parts[3] === "pullrequests" && parts[5] === "labels" && (input || tagsRefused(named("name"))) && held("azure-owner-label")) return "azure-owner-label";
  if (repository && parts[3] === "pullrequests" && parts[5] === "labels" && method === "DELETE" && namedRisk(endpoint, parts[6]) && held("azure-owner-label")) return "azure-owner-label";
  if (area === "wit" && ["workitems", "recyclebin"].includes(resource) && method === "DELETE") return !allow && held("azure-removal") ? "azure-removal" : null;
  if (area === "wit" && (resource === "workitems" || resource === "$batch")) {
    let body;
    try {
      body = input ? void 0 : JSON.parse(own.trim());
    } catch {
      body = void 0;
    }
    if (body === void 0 && held("azure-unread")) return "azure-unread";
    return fieldsCategory(patches(body), resource === "$batch" || !(parts[2] ?? "").startsWith("$") || method === "PATCH", allow);
  }
  if (area === "wit" && resource === "tags" && tagsRefused(named("name")) && held("azure-owner-label")) return "azure-owner-label";
  if (area === "wit" && resource === "tags" && (method === "DELETE" || input || named("name").length) && namedRisk(endpoint, parts[2]) && held("azure-owner-label")) return "azure-owner-label";
  if (matches("azure-release") && held("azure-release")) return "azure-release";
  if (matches("azure-dispatch") && held("azure-dispatch")) return "azure-dispatch";
  return matches("azure-admin") && held("azure-admin") ? "azure-admin" : null;
}
function azureEndpoint(_host, path, query = "") {
  const written = path.split("/").filter(Boolean);
  const at = written.findIndex((p) => decode(p).toLowerCase() === "_apis");
  return at < 0 ? null : `/${written.slice(at).join("/")}${query}`;
}
var INVOKE_TOKEN = /* @__PURE__ */ new Set(["tokens", "tokenadmin", "token"]);
var INVOKE_ADMIN = /* @__PURE__ */ new Set(["policy", "security", "graph", "core", "distributedtask", "serviceendpoint", "extensionmanagement", "memberentitlementmanagement", "hooks", "settings"]);
function invokeCategory(rest, allow) {
  const value = (long, fallback = "") => (azOption(rest, long).flat().at(-1) ?? fallback).toLowerCase();
  const area = value("area");
  const resource = value("resource");
  const method = value("http-method", "get").toUpperCase();
  if (INVOKE_TOKEN.has(area) && held("azure-token")) return "azure-token";
  if (method === "GET" || method === "HEAD") return null;
  if (area === "wit" && ["workitems", "recyclebin"].includes(resource) && method === "DELETE") return !allow && held("azure-removal") ? "azure-removal" : null;
  if (area === "wit" && ["workitems", "$batch", "workitemsbatchupdate"].includes(resource) && held("azure-unread")) return "azure-unread";
  if (area === "git" && resource === "pullrequests" && held("azure-merge")) return "azure-merge";
  if ((area === "git" && ["pullrequests", "pullrequestlabels"].includes(resource) || area === "wit" && resource === "tags") && held("azure-owner-label")) return "azure-owner-label";
  if ((["release", "packaging"].includes(area) || area === "pipelines" && resource === "approvals") && held("azure-release")) return "azure-release";
  if ((area === "pipelines" && resource === "runs" || area === "build" && resource === "builds" && method === "POST") && held("azure-dispatch")) return "azure-dispatch";
  return (INVOKE_ADMIN.has(area) || area === "git" && (resource === "repositories" || resource === "refs" && method === "PATCH")) && held("azure-admin") ? "azure-admin" : null;
}
function azJudge({ words, help, rest }, _command, allow) {
  const path = words.join(" ").toLowerCase().split(" ").map((word) => /\s/.test(word) ? "" : word);
  const at = (command) => commandIn([{ command }], path);
  if (help.size) return null;
  if (at("devops invoke")) return invokeCategory(rest, allow);
  const pr = (sub) => at(`repos pr ${sub}`);
  const values = (long, short = "") => azOption(rest, long, short).flat();
  if ((pr("create") || pr("update")) && (set(azOption(rest, "auto-complete")) || set(azOption(rest, "bypass-policy"))) && held("azure-merge")) return "azure-merge";
  if (pr("update") && values("status").some((s) => !OPEN_STATUSES.has(s.toLowerCase())) && held("azure-merge")) return "azure-merge";
  if (pr("create") && tagsRefused(values("labels").flatMap((v) => v.split(/\s+/))) && held("azure-owner-label")) return "azure-owner-label";
  if (at("boards work-item delete")) return !allow && held("azure-removal") ? "azure-removal" : null;
  const update = at("boards work-item update");
  if (update || at("boards work-item create")) {
    const fields = values("fields", "f").map((f) => ({ name: f.includes("=") ? f.slice(0, f.indexOf("=")) : f, value: f.slice(f.indexOf("=") + 1) }));
    const state = values("state").map((value) => ({ name: "State", value }));
    const description = update ? values("description", "d").map((value) => ({ name: "Description", value })) : [];
    const found = fieldsCategory([...fields, ...state, ...description], update, allow);
    if (found) return found;
  }
  return ["azure-token", "azure-release", "azure-dispatch", "azure-admin"].find((id) => held(id) && commandIn(PATTERNS[id], ["az", ...path])) ?? null;
}
function azCategory(args, command, allow) {
  return azJudge(positionals(args, false), command, allow) ?? azJudge(positionals(args, true), command, allow);
}
export {
  PATTERNS,
  TEXTS,
  azCategory,
  azOption,
  azureApiCategory,
  azureEndpoint
};
