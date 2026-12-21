import { DISPATCH, FILLED, filledWrite, GT_ADMIN, headerMethods, withOverride, GT_BODY, GT_REMOVAL, GT_TOKEN, LABEL, MERGE, PATH_UNREAD, RELEASE, held } from "./categories.mjs";
import { optionValues, ownerLabel, positionals, riskLabelIn } from "./github.mjs";
import { decode } from "./gitlab.mjs";
function labelsRefused(values) {
  const names = values.flatMap((v) => v.replace(/["[\]]/g, "").split(",")).map((n) => n.trim().replace(/^(repo|org):/i, ""));
  return values.some((v) => /[$`]/.test(v) || v.includes(FILLED)) || names.some((n) => /^\d+$/.test(n)) || ownerLabel(names);
}
const labelsRemoved = (values) => riskLabelIn(values.map((v) => v.replace(/["[\]]/g, "").replace(/(^|,)\s*(repo|org):/gi, "$1"))) || values.some((v) => v.split(",").some((n) => /^\s*\d+\s*$/.test(n)));
const REPO_ADMIN = /* @__PURE__ */ new Set(["branch_protections", "tag_protections", "collaborators", "teams", "hooks", "keys", "transfer", "push_mirrors", "push_mirrors-sync", "avatar", "flags", "convert"]);
const ORG_ADMIN = /* @__PURE__ */ new Set(["actions", "hooks", "members", "public_members", "teams", "blocks", "block", "unblock", "rename", "avatar"]);
const ACCOUNT = /* @__PURE__ */ new Set(["user", "admin", "teams", "packages"]);
function giteaApiCategory({ method, endpoint, fields, input }, _command, allow) {
  const written = endpoint.replaceAll(FILLED, "").replace(/^https?:\/\/[^/]+/i, "").split("#")[0] ?? "";
  const at = written.indexOf("?");
  const query = at < 0 ? [] : [...new URLSearchParams(written.slice(at))];
  const parts = (at < 0 ? written : written.slice(0, at)).split("/").filter(Boolean).map((p) => decode(p).toLowerCase());
  const api = parts.findIndex((p, k) => p === "api" && parts[k + 1] === "v1");
  if (api >= 0) parts.splice(0, api + 2);
  else if (parts[0] === "api") parts.splice(0, 1);
  const values = [...fields, ...query.map(([k, v]) => `${k}=${v}`)].map((f) => {
    const eq = f.indexOf("=");
    return eq < 0 ? { key: f.replace(/\[\]$/, ""), value: "" } : { key: f.slice(0, eq).replace(/\[\]$/, ""), value: f.slice(eq + 1) };
  });
  const named = (key) => values.filter((f) => f.key === key).map((f) => f.value);
  if (/^(repos\/[^/]+\/[^/]+|orgs\/[^/]+|user|admin)\/(actions\/)?runners\/registration-token$/.test(parts.join("/")) || parts[0] === "token") return GT_TOKEN;
  if (named("sudo").length) return GT_ADMIN;
  if (filledWrite(method, endpoint)) return PATH_UNREAD;
  if (method === "GET" || method === "HEAD") return null;
  if (parts[0] === "users" && parts[2] === "tokens" || parts[0] === "admin" && parts.includes("tokens")) return GT_TOKEN;
  const project = parts[0] === "repos" ? 3 : parts[0] === "orgs" ? 2 : parts[0] === "user" ? 1 : -1;
  if (project > 0 && parts[project] === "projects" && parts[project + 2] === "workflows") return LABEL;
  if (parts[0] === "orgs") {
    if (parts[2] === "labels" && (method === "DELETE" || method === "PATCH" && (input || named("name").length))) return LABEL;
    return parts.length === 2 || ORG_ADMIN.has(parts[2] ?? "") || parts[2] === "repos" && method === "DELETE" ? GT_ADMIN : null;
  }
  if (ACCOUNT.has(parts[0] ?? "")) return GT_ADMIN;
  if (parts[0] !== "repos") return null;
  const [first, second, third] = parts.slice(3);
  if (first === void 0) return GT_ADMIN;
  const number = second !== void 0 && !/^[a-z_-]+$/.test(second) || endpoint.includes(FILLED);
  if (first === "pulls" && number && (third === "merge" || third === "reviews" && ["dismissals", "undismissals"].includes(parts[7] ?? ""))) return MERGE;
  if ((first === "releases" || first === "tags" || first === "actions" && second === "runs" && parts.at(-1) === "approve") && held(RELEASE)) return RELEASE;
  if (first === "actions" && second === "workflows" && parts.at(-1) === "dispatches" && held(DISPATCH)) return DISPATCH;
  if (first === "issues" || first === "pulls") {
    const itself = number && parts.length === 5;
    if (!allow && first === "issues" && itself && method === "DELETE") return GT_REMOVAL;
    if (!allow && first === "issues" && itself && (input || named("body").length)) return GT_BODY;
    if ((parts.length === 4 || itself || number && third === "labels") && (input && parts.length > 4 || labelsRefused(named("labels")))) return LABEL;
    const label = parts[6] ?? "";
    if (number && third === "labels" && (method === "PUT" || method === "DELETE" && (parts.length !== 7 || endpoint.includes(FILLED) || /^\d+$/.test(label) || riskLabelIn([label])))) return LABEL;
    if (itself && method !== "DELETE" && named("labels").length) return LABEL;
  }
  if (first === "labels" && (method === "DELETE" || method === "PATCH" && (input || named("name").length))) return LABEL;
  return REPO_ADMIN.has(first) || first === "actions" && ["secrets", "variables", "runners"].includes(second ?? "") ? GT_ADMIN : null;
}
function giteaEndpoint(_host, path, query = "") {
  const written = path.split("/").filter(Boolean);
  const parts = written.map((p) => decode(p).toLowerCase());
  const at = parts.findIndex((p, k) => p === "api" && parts[k + 1] === "v1" && k + 2 < parts.length);
  return at < 0 ? null : `/${written.slice(at).join("/")}${query}`;
}
function apiRequests(args, o) {
  let method = "";
  let input = false;
  const endpoints = [];
  const fields = [];
  for (let i = 0; i < args.length; i++) {
    const a = (args[i] ?? "").replace(/^-i+(?=[A-Za-z])/, "-");
    const take = (m2) => m2[1] ?? args[++i] ?? "";
    let m;
    if (m = o.method.exec(a)) method = take(m).toUpperCase();
    else if (m = o.raw.exec(a)) fields.push(take(m));
    else if (m = o.typed.exec(a)) {
      const value = take(m);
      if (/^[^=]*=@/.test(value)) input = true;
      fields.push(value);
    } else if (o.body && (m = o.body.exec(a))) {
      const value = take(m);
      let parsed;
      try {
        parsed = value.startsWith("@") ? void 0 : JSON.parse(value);
      } catch {
        parsed = void 0;
      }
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) fields.push(...Object.entries(parsed).map(([k, v]) => `${k}=${typeof v === "string" ? v : JSON.stringify(v)}`));
      else input = true;
    } else if (o.input && (m = o.input.exec(a))) {
      take(m);
      input = true;
    } else if (o.values.has(a)) i++;
    else if (!a.startsWith("-")) endpoints.push(a);
  }
  const verb = method || (fields.length || input ? "POST" : "GET");
  return withOverride(endpoints.map((endpoint) => ({ method: verb, endpoint, fields, input, unread: input, own: args.join(" ") })), headerMethods(args));
}
const GT_API = { method: /^(?:-X|--method)(?:=?(.+))?$/, raw: /^(?:-f|--raw-field)(?:=?(.+))?$/, typed: /^(?:-F|--field)(?:=?(.+))?$/, body: null, input: /^--input(?:=(.+))?$/, values: /* @__PURE__ */ new Set(["-H", "--header", "--output-file", "--host", "--user", "--sudo", "-R", "--repo", "--cwd", "--remote", "--json", "-q", "--jq", "--template", "--csv", "--max-pages"]) };
const TEA_API = { method: /^(?:-X|--method)(?:=?(.+))?$/, raw: /^(?:-f|--field)(?:=?(.+))?$/, typed: /^(?:-F|--Field)(?:=?(.+))?$/, body: /^(?:-d|--data)(?:=?(.+))?$/, input: null, values: /* @__PURE__ */ new Set(["-H", "--header", "-o", "--output", "-l", "--login", "-r", "--repo", "-R", "--remote"]) };
function apiCategory(rest, options, command, allow) {
  for (const request of apiRequests(rest, options)) {
    const found = giteaApiCategory(request, command, allow);
    if (found) return found;
  }
  return null;
}
const GT_SUBS = { rm: "delete", add: "create", new: "create", public: "publicize", private: "conceal" };
const READS = ["list", "ls", "view"];
const GT_BOOLS = "defwy";
function gtJudge({ words, help, rest }, command, allow) {
  const [group = "", s = "", t = ""] = words;
  const sub = GT_SUBS[s] ?? s;
  const third = GT_SUBS[t] ?? t;
  if (help.size) return null;
  if (rest.some((a) => /^--sudo(=|$)/.test(a))) return GT_ADMIN;
  if (group === "api") return apiCategory(rest, GT_API, command, allow);
  if (group === "pr" && (sub === "merge" || sub === "review" && ["dismiss", "undismiss"].includes(third))) return MERGE;
  if ((group === "release" && (sub === "asset" ? ["upload", "edit", "delete"].includes(third) : !["", "list", "ls", "view", "download"].includes(sub)) || group === "tag" && ["create", "delete"].includes(sub)) && held(RELEASE)) return RELEASE;
  if (group === "workflow" && sub === "run" && held(DISPATCH)) return DISPATCH;
  if (group === "auth" && !["", "status"].includes(sub) || group === "runner" && sub === "token") return GT_TOKEN;
  if (!allow && ["issue", "pr"].includes(group) && sub === "delete") return GT_REMOVAL;
  if (["issue", "pr"].includes(group) && (sub === "create" && labelsRefused(optionValues(rest, "l", "label", GT_BOOLS)) || sub === "edit" && labelsRefused([...optionValues(rest, "", "add-label"), ...optionValues(rest, "", "set-labels")]))) return LABEL;
  if (["issue", "pr"].includes(group) && sub === "edit" && (optionValues(rest, "", "set-labels").length || labelsRemoved(optionValues(rest, "", "remove-label")))) return LABEL;
  if (group === "label" && ["edit", "delete"].includes(sub) && riskLabelIn([words[2] || FILLED])) return LABEL;
  if (group === "label" && sub === "edit" && labelsRefused(optionValues(rest, "n", "name", GT_BOOLS)) || group === "project" && sub === "workflow" && labelsRefused(optionValues(rest, "", "add-label"))) return LABEL;
  const editor = rest.some((a) => /^--editor(=(true|t|1))?$/i.test(a) || new RegExp(`^-[${GT_BOOLS}]*e[${GT_BOOLS}]*$`).test(a));
  if (!allow && group === "issue" && sub === "edit" && (editor || optionValues(rest, "b", "body", GT_BOOLS).length || optionValues(rest, "F", "body-file", GT_BOOLS).length)) return GT_BODY;
  const admin = group === "repo" && (["edit", "delete", "archive", "unarchive", "rename", "transfer"].includes(sub) || sub === "deploy-key" && ["create", "delete"].includes(third)) || ["ssh-key", "gpg-key"].includes(group) && ["create", "delete"].includes(sub) || ["secret", "variable"].includes(group) && ["set", "delete"].includes(sub) || ["branch", "tag"].includes(group) && ["protect", "unprotect"].includes(sub) || group === "webhook" && sub !== "" && !READS.includes(sub) || group === "runner" && ["delete", "enable", "disable"].includes(sub) || group === "org" && (["edit", "delete"].includes(sub) || sub === "member" && ["remove", "publicize", "conceal"].includes(third)) || group === "team" && sub !== "" && !READS.includes(sub) && !READS.includes(third) || group === "admin" && sub !== "" && !words.slice(1).some((w) => READS.includes(w)) || group === "package" && ["delete", "link", "unlink"].includes(sub);
  return admin ? GT_ADMIN : null;
}
function gtCategory(args, command, allow) {
  return gtJudge(positionals(args, false), command, allow) ?? gtJudge(positionals(args, true), command, allow);
}
function fjJudge({ words, help, rest }, _command, allow) {
  const [group = "", sub = ""] = words;
  const later = (...names) => words.slice(2).some((w) => names.includes(w));
  if (help.size) return null;
  if (group === "pr" && sub === "merge") return MERGE;
  if ((group === "release" && (["create", "edit", "delete"].includes(sub) || sub === "asset" && later("create", "delete")) || group === "tag" && ["create", "delete"].includes(sub)) && held(RELEASE)) return RELEASE;
  if (group === "actions" && sub === "dispatch" && held(DISPATCH)) return DISPATCH;
  if (group === "auth" && !["", "list"].includes(sub)) return GT_TOKEN;
  if (["issue", "pr"].includes(group) && sub === "edit" && later("labels") && (labelsRefused(optionValues(rest, "a", "add")) || labelsRemoved(optionValues(rest, "r", "rm")))) return LABEL;
  if (group === "repo" && ["labels", "label"].includes(sub) && (later("delete") || later("edit") && optionValues(rest, "n", "name").length)) return LABEL;
  if (group === "org" && sub === "label" && (later("delete") || later("edit") && optionValues(rest, "n", "new-name", "e").length)) return LABEL;
  if (!allow && group === "issue" && sub === "edit" && later("body")) return GT_BODY;
  const admin = group === "repo" && ["delete", "edit", "units", "unit"].includes(sub) || group === "actions" && ["secrets", "variables"].includes(sub) && later("create", "delete") || group === "user" && (["edit", "block", "unblock"].includes(sub) || ["key", "gpg"].includes(sub) && later("upload", "delete")) || group === "org" && (["edit", "visibility"].includes(sub) || sub === "team" && !later("list", "view"));
  return admin ? GT_ADMIN : null;
}
function fjCategory(args, command, allow) {
  return fjJudge(positionals(args, false), command, allow) ?? fjJudge(positionals(args, true), command, allow);
}
const TEA_GROUPS = { release: "releases", r: "releases", pull: "pulls", pr: "pulls", login: "logins", repo: "repos", branch: "branches", b: "branches", organization: "organizations", org: "organizations", "ssh-key": "ssh-keys", a: "admin", webhook: "webhooks", hooks: "webhooks", hook: "webhooks", action: "actions", issue: "issues", i: "issues", label: "labels" };
const TEA_SUBS = { c: "create", add: "create", new: "create", n: "create", e: "edit", update: "edit", u: "edit", rm: "delete", remove: "delete", m: "merge", asset: "assets", a: "assets", P: "protect", U: "unprotect", trigger: "dispatch", run: "dispatch", "git-credential": "helper", workflow: "workflows", secret: "secrets", variable: "variables", vars: "variables", var: "variables", user: "users" };
const teaArgs = (args) => args.map((a) => a.replace(/^--?([A-Za-z][\w-]*)(?==|$)/, (_, name) => name.length === 1 ? `-${name}` : `--${name}`));
function teaJudge({ words, help, rest }, command, allow) {
  const [g = "", s = "", t = ""] = words;
  const group = TEA_GROUPS[g] ?? g;
  const sub = group === "ssh-keys" && s === "t" ? "create" : TEA_SUBS[s] ?? s;
  const third = TEA_SUBS[t] ?? t;
  if (help.size) return null;
  if (group === "api") return apiCategory(rest, TEA_API, command, allow);
  if (group === "pulls" && sub === "merge") return MERGE;
  if (group === "releases" && (["create", "edit", "delete"].includes(sub) || sub === "assets" && ["create", "delete"].includes(third)) && held(RELEASE)) return RELEASE;
  if (group === "actions" && sub === "workflows" && third === "dispatch" && held(DISPATCH)) return DISPATCH;
  if (group === "logins" && ["create", "edit", "delete", "default", "oauth-refresh", "helper"].includes(sub) || group === "logout") return GT_TOKEN;
  if (["issues", "pulls"].includes(group) && (sub === "create" && labelsRefused(optionValues(rest, "L", "labels")) || sub === "edit" && (labelsRefused(optionValues(rest, "L", "add-labels")) || labelsRemoved(optionValues(rest, "", "remove-labels"))))) return LABEL;
  if (group === "labels" && (sub === "delete" || sub === "edit" && optionValues(rest, "", "name").length)) return LABEL;
  if (!allow && group === "issues" && sub === "edit" && (!rest.some((a) => a.startsWith("-")) || optionValues(rest, "d", "description").length || optionValues(rest, "", "description-file").length)) return GT_BODY;
  const admin = group === "repos" && ["edit", "delete"].includes(sub) || group === "branches" && ["protect", "unprotect"].includes(sub) || group === "actions" && ["secrets", "variables"].includes(sub) && ["create", "set", "edit", "delete"].includes(third) || group === "ssh-keys" && ["create", "delete"].includes(sub) || group === "organizations" && sub === "delete" || group === "admin" && sub !== "" && !words.slice(1).some((w) => ["list", "ls"].includes(w)) || group === "webhooks" && sub !== "" && !["list", "ls"].includes(sub);
  return admin ? GT_ADMIN : null;
}
function teaCategory(args, command, allow) {
  const read = teaArgs(args);
  return teaJudge(positionals(read, false), command, allow) ?? teaJudge(positionals(read, true), command, allow);
}
export {
  fjCategory,
  giteaApiCategory,
  giteaEndpoint,
  gtCategory,
  teaCategory
};
