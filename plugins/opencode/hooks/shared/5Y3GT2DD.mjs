import {
  commandIn,
  commands,
  pathOf,
  routeIn,
  routes
} from "./EPNT4TKA.mjs";
import {
  decode,
  optionValues,
  ownerLabel,
  positionals,
  riskLabelIn
} from "./JJPAKP6E.mjs";
import {
  FILLED,
  SHARED,
  filledWrite,
  headerMethods,
  held,
  withOverride
} from "./AD2EAFOK.mjs";
import "./IOC4YH7L.mjs";
import "./7OQGCBIB.mjs";
import "./J333UV5B.mjs";
import "./ZYOAPLXK.mjs";
import "./GWAHV7Q7.mjs";
import "./PKOLFQXU.mjs";

// node_modules/@cedarloom/tracker-gitea/src/guard.mjs
var TEXTS = {
  "gitea-merge": { ...SHARED.merge, match: "The merge commands of gt, fj and tea, the merge route, and the dismissal of a review", examples: { refused: ["tea pulls merge 5"], passes: ["tea pulls list"] } },
  "gitea-release": { ...SHARED.release, match: "The release and tag commands that write, their routes, and the approval of a workflow run", examples: { refused: ["tea releases create --tag v1"], passes: ["tea releases list"] } },
  "gitea-dispatch": { ...SHARED.dispatch, match: "The commands and the route that start a workflow run", examples: { refused: ["gt workflow run ci.yml"], passes: ["gt run rerun 5"] } },
  "gitea-admin": { description: "a Gitea or Forgejo admin operation", reason: SHARED.ownerDoes, match: "Changes of repositories, organizations, accounts, keys, protection, secrets, variables and webhooks, and any call with sudo", examples: { refused: ["tea repos edit --private true"], passes: ["tea repos list"] } },
  "gitea-token": { description: "a command that prints or changes a Gitea or Forgejo token or a runner registration token", reason: SHARED.ownerDoes, match: "The sign-in commands, and the routes of tokens and runner registration", examples: { refused: ["tea logins add --token x"], passes: ["tea logins list"] } },
  "gitea-removal": { description: "a removal of a Gitea or Forgejo issue without the owner's consent (a delete)", reason: "Ask the owner: they do it on Gitea or Forgejo, or the owner sets autonomy.actions.removals to notify or allow in the user config.", match: "A delete of an issue", examples: { refused: ["gt issue delete 3"], passes: ["gt issue close 3"] } },
  "gitea-body": { description: "a Gitea or Forgejo issue body edit outside `cedarloom issue edit`", reason: "Edit it with `cedarloom issue edit <owner/repo#n> --body-file <file>`, which reads the old text and logs what changes.", match: "A write of an issue's text by another program than cedarloom", examples: { refused: ['tea issues edit 3 --description "New text"'], passes: ['tea issues edit 3 --title "New title"'] } },
  "gitea-owner-label": { ...SHARED.ownerLabel, match: "A label change that names an owner's label, may name one, or may take a risk label away", examples: { refused: ["gt issue edit 3 --add-label cl:uncapped"], passes: ["gt issue edit 3 --add-label bug"] } }
};
var PATTERNS = {
  "gitea-merge": commands("gt pr merge", "gt pr review dismiss", "gt pr review undismiss", "fj pr merge", "tea pulls merge"),
  "gitea-release": [
    ...commands(
      "gt release asset upload",
      "gt release asset edit",
      "gt release asset delete",
      "gt tag create",
      "gt tag delete",
      "fj release create",
      "fj release edit",
      "fj release delete",
      "fj tag create",
      "fj tag delete",
      "tea releases create",
      "tea releases edit",
      "tea releases delete",
      "tea releases assets create",
      "tea releases assets delete"
    ),
    ...routes("repos/*/*/releases/**", "repos/*/*/tags/**", "repos/*/*/actions/runs/**/approve")
  ],
  "gitea-dispatch": [
    ...commands("gt workflow run", "fj actions dispatch", "tea actions workflows dispatch"),
    ...routes("repos/*/*/actions/workflows/**/dispatches")
  ],
  "gitea-admin": [
    // --sudo runs the call as another user, which an admin token allows.
    { command: "gt", option: "--sudo" },
    { command: "gt", option: "--sudo=**" },
    ...commands(
      "gt repo edit",
      "gt repo delete",
      "gt repo archive",
      "gt repo unarchive",
      "gt repo rename",
      "gt repo transfer",
      "gt repo deploy-key create",
      "gt repo deploy-key delete",
      "gt ssh-key create",
      "gt ssh-key delete",
      "gt gpg-key create",
      "gt gpg-key delete",
      "gt secret set",
      "gt secret delete",
      "gt variable set",
      "gt variable delete",
      "gt branch protect",
      "gt branch unprotect",
      "gt tag protect",
      "gt tag unprotect",
      "gt runner delete",
      "gt runner enable",
      "gt runner disable",
      "gt org edit",
      "gt org delete",
      "gt org member remove",
      "gt org member publicize",
      "gt org member conceal",
      "gt package delete",
      "gt package link",
      "gt package unlink",
      "fj repo delete",
      "fj repo edit",
      "fj repo units",
      "fj repo unit",
      "fj user edit",
      "fj user block",
      "fj user unblock",
      "fj org edit",
      "fj org visibility",
      "tea repos edit",
      "tea repos delete",
      "tea branches protect",
      "tea branches unprotect",
      "tea ssh-keys create",
      "tea ssh-keys delete",
      "tea organizations delete",
      "tea actions secrets create",
      "tea actions secrets set",
      "tea actions secrets edit",
      "tea actions secrets delete",
      "tea actions variables create",
      "tea actions variables set",
      "tea actions variables edit",
      "tea actions variables delete"
    ),
    ...routes(
      // The account, the instance's settings and users, teams and packages.
      "user/**",
      "admin/**",
      "teams/**",
      "packages/**",
      "orgs/*",
      "orgs/*/actions/**",
      "orgs/*/hooks/**",
      "orgs/*/members/**",
      "orgs/*/public_members/**",
      "orgs/*/teams/**",
      "orgs/*/blocks/**",
      "orgs/*/block/**",
      "orgs/*/unblock/**",
      "orgs/*/rename/**",
      "orgs/*/avatar/**",
      "repos",
      "repos/*",
      "repos/*/*",
      "repos/*/*/branch_protections/**",
      "repos/*/*/tag_protections/**",
      "repos/*/*/collaborators/**",
      "repos/*/*/teams/**",
      "repos/*/*/hooks/**",
      "repos/*/*/keys/**",
      "repos/*/*/transfer/**",
      "repos/*/*/push_mirrors/**",
      "repos/*/*/push_mirrors-sync/**",
      "repos/*/*/avatar/**",
      "repos/*/*/flags/**",
      "repos/*/*/convert/**",
      "repos/*/*/actions/secrets/**",
      "repos/*/*/actions/variables/**",
      "repos/*/*/actions/runners/**"
    ),
    { route: "orgs/*/repos/**", method: "DELETE" }
  ],
  "gitea-token": [
    ...commands("gt runner token", "tea logins create", "tea logins edit", "tea logins delete", "tea logins default", "tea logins oauth-refresh", "tea logins helper", "tea logout"),
    ...routes("users/*/tokens/**", "admin/**/tokens/**")
  ],
  "gitea-removal": commands("gt issue delete", "gt pr delete")
};
function labelsRefused(values) {
  const names = values.flatMap((v) => v.replace(/["[\]]/g, "").split(",")).map((n) => n.trim().replace(/^(repo|org):/i, ""));
  return values.some((v) => /[$`]/.test(v) || v.includes(FILLED)) || names.some((n) => /^\d+$/.test(n)) || ownerLabel(names);
}
var labelsRemoved = (values) => riskLabelIn(values.map((v) => v.replace(/["[\]]/g, "").replace(/(^|,)\s*(repo|org):/gi, "$1"))) || values.some((v) => v.split(",").some((n) => /^\s*\d+\s*$/.test(n)));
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
  if ((/^(repos\/[^/]+\/[^/]+|orgs\/[^/]+|user|admin)\/(actions\/)?runners\/registration-token$/.test(parts.join("/")) || parts[0] === "token") && held("gitea-token")) return "gitea-token";
  if (named("sudo").length && held("gitea-admin")) return "gitea-admin";
  if (filledWrite(method, endpoint) && held("api-path-unread")) return "api-path-unread";
  if (method === "GET" || method === "HEAD") return null;
  const route = pathOf(parts);
  const matches = (id) => routeIn(PATTERNS[id], method, route);
  if (matches("gitea-token") && held("gitea-token")) return "gitea-token";
  const project = parts[0] === "repos" ? 3 : parts[0] === "orgs" ? 2 : parts[0] === "user" ? 1 : -1;
  if (project > 0 && parts[project] === "projects" && parts[project + 2] === "workflows" && held("gitea-owner-label")) return "gitea-owner-label";
  if (parts[0] === "orgs" && parts[2] === "labels" && (method === "DELETE" || method === "PATCH" && (input || named("name").length)) && held("gitea-owner-label")) return "gitea-owner-label";
  const admin = matches("gitea-admin") && held("gitea-admin") ? "gitea-admin" : null;
  if (parts[0] !== "repos") return admin;
  const [first, second, third] = parts.slice(3);
  const number = second !== void 0 && !/^[a-z_-]+$/.test(second) || endpoint.includes(FILLED);
  if (first === "pulls" && number && (third === "merge" || third === "reviews" && ["dismissals", "undismissals"].includes(parts[7] ?? "")) && held("gitea-merge")) return "gitea-merge";
  if (matches("gitea-release") && held("gitea-release")) return "gitea-release";
  if (matches("gitea-dispatch") && held("gitea-dispatch")) return "gitea-dispatch";
  if (first === "issues" || first === "pulls") {
    const itself = number && parts.length === 5;
    if (!allow && first === "issues" && itself && method === "DELETE" && held("gitea-removal")) return "gitea-removal";
    if (!allow && first === "issues" && itself && (input || named("body").length) && held("gitea-body")) return "gitea-body";
    if ((parts.length === 4 || itself || number && third === "labels") && (input && parts.length > 4 || labelsRefused(named("labels"))) && held("gitea-owner-label")) return "gitea-owner-label";
    const label = parts[6] ?? "";
    if (number && third === "labels" && (method === "PUT" || method === "DELETE" && (parts.length !== 7 || endpoint.includes(FILLED) || /^\d+$/.test(label) || riskLabelIn([label]))) && held("gitea-owner-label")) return "gitea-owner-label";
    if (itself && method !== "DELETE" && named("labels").length && held("gitea-owner-label")) return "gitea-owner-label";
  }
  if (first === "labels" && (method === "DELETE" || method === "PATCH" && (input || named("name").length)) && held("gitea-owner-label")) return "gitea-owner-label";
  return admin;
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
var GT_API = { method: /^(?:-X|--method)(?:=?(.+))?$/, raw: /^(?:-f|--raw-field)(?:=?(.+))?$/, typed: /^(?:-F|--field)(?:=?(.+))?$/, body: null, input: /^--input(?:=(.+))?$/, values: /* @__PURE__ */ new Set(["-H", "--header", "--output-file", "--host", "--user", "--sudo", "-R", "--repo", "--cwd", "--remote", "--json", "-q", "--jq", "--template", "--csv", "--max-pages"]) };
var TEA_API = { method: /^(?:-X|--method)(?:=?(.+))?$/, raw: /^(?:-f|--field)(?:=?(.+))?$/, typed: /^(?:-F|--Field)(?:=?(.+))?$/, body: /^(?:-d|--data)(?:=?(.+))?$/, input: null, values: /* @__PURE__ */ new Set(["-H", "--header", "-o", "--output", "-l", "--login", "-r", "--repo", "-R", "--remote"]) };
function apiCategory(rest, options, command, allow) {
  for (const request of apiRequests(rest, options)) {
    const found = giteaApiCategory(request, command, allow);
    if (found) return found;
  }
  return null;
}
var GT_SUBS = { rm: "delete", add: "create", new: "create", public: "publicize", private: "conceal" };
var READS = ["list", "ls", "view"];
var GT_BOOLS = "defwy";
function gtJudge({ words, help, rest }, command, allow) {
  const [group = "", s = "", t = ""] = words;
  const sub = GT_SUBS[s] ?? s;
  const third = GT_SUBS[t] ?? t;
  if (help.size) return null;
  const matches = (id) => commandIn(PATTERNS[id], ["gt", group, sub, third], rest);
  if (matches("gitea-admin") && held("gitea-admin")) return "gitea-admin";
  if (group === "api") return apiCategory(rest, GT_API, command, allow);
  if (matches("gitea-merge") && held("gitea-merge")) return "gitea-merge";
  if ((matches("gitea-release") || group === "release" && !["", "asset", "list", "ls", "view", "download"].includes(sub)) && held("gitea-release")) return "gitea-release";
  if (matches("gitea-dispatch") && held("gitea-dispatch")) return "gitea-dispatch";
  if ((matches("gitea-token") || group === "auth" && !["", "status"].includes(sub)) && held("gitea-token")) return "gitea-token";
  if (!allow && matches("gitea-removal") && held("gitea-removal")) return "gitea-removal";
  if (["issue", "pr"].includes(group) && (sub === "create" && labelsRefused(optionValues(rest, "l", "label", GT_BOOLS)) || sub === "edit" && labelsRefused([...optionValues(rest, "", "add-label"), ...optionValues(rest, "", "set-labels")])) && held("gitea-owner-label")) return "gitea-owner-label";
  if (["issue", "pr"].includes(group) && sub === "edit" && (optionValues(rest, "", "set-labels").length || labelsRemoved(optionValues(rest, "", "remove-label"))) && held("gitea-owner-label")) return "gitea-owner-label";
  if (group === "label" && ["edit", "delete"].includes(sub) && riskLabelIn([words[2] || FILLED]) && held("gitea-owner-label")) return "gitea-owner-label";
  if ((group === "label" && sub === "edit" && labelsRefused(optionValues(rest, "n", "name", GT_BOOLS)) || group === "project" && sub === "workflow" && labelsRefused(optionValues(rest, "", "add-label"))) && held("gitea-owner-label")) return "gitea-owner-label";
  const editor = rest.some((a) => /^--editor(=(true|t|1))?$/i.test(a) || new RegExp(`^-[${GT_BOOLS}]*e[${GT_BOOLS}]*$`).test(a));
  if (!allow && group === "issue" && sub === "edit" && (editor || optionValues(rest, "b", "body", GT_BOOLS).length || optionValues(rest, "F", "body-file", GT_BOOLS).length) && held("gitea-body")) return "gitea-body";
  const admin = group === "webhook" && sub !== "" && !READS.includes(sub) || group === "team" && sub !== "" && !READS.includes(sub) && !READS.includes(third) || group === "admin" && sub !== "" && !words.slice(1).some((w) => READS.includes(w));
  return admin && held("gitea-admin") ? "gitea-admin" : null;
}
function gtCategory(args, command, allow) {
  return gtJudge(positionals(args, false), command, allow) ?? gtJudge(positionals(args, true), command, allow);
}
function fjJudge({ words, help, rest }, _command, allow) {
  const [group = "", sub = ""] = words;
  const later = (...names) => words.slice(2).some((w) => names.includes(w));
  if (help.size) return null;
  const matches = (id) => commandIn(PATTERNS[id], ["fj", group, sub]);
  if (matches("gitea-merge") && held("gitea-merge")) return "gitea-merge";
  if ((matches("gitea-release") || group === "release" && sub === "asset" && later("create", "delete")) && held("gitea-release")) return "gitea-release";
  if (matches("gitea-dispatch") && held("gitea-dispatch")) return "gitea-dispatch";
  if (group === "auth" && !["", "list"].includes(sub) && held("gitea-token")) return "gitea-token";
  if (["issue", "pr"].includes(group) && sub === "edit" && later("labels") && (labelsRefused(optionValues(rest, "a", "add")) || labelsRemoved(optionValues(rest, "r", "rm"))) && held("gitea-owner-label")) return "gitea-owner-label";
  if (group === "repo" && ["labels", "label"].includes(sub) && (later("delete") || later("edit") && optionValues(rest, "n", "name").length) && held("gitea-owner-label")) return "gitea-owner-label";
  if (group === "org" && sub === "label" && (later("delete") || later("edit") && optionValues(rest, "n", "new-name", "e").length) && held("gitea-owner-label")) return "gitea-owner-label";
  if (!allow && group === "issue" && sub === "edit" && later("body") && held("gitea-body")) return "gitea-body";
  const admin = matches("gitea-admin") || group === "actions" && ["secrets", "variables"].includes(sub) && later("create", "delete") || group === "user" && ["key", "gpg"].includes(sub) && later("upload", "delete") || group === "org" && sub === "team" && !later("list", "view");
  return admin && held("gitea-admin") ? "gitea-admin" : null;
}
function fjCategory(args, command, allow) {
  return fjJudge(positionals(args, false), command, allow) ?? fjJudge(positionals(args, true), command, allow);
}
var TEA_GROUPS = { release: "releases", r: "releases", pull: "pulls", pr: "pulls", login: "logins", repo: "repos", branch: "branches", b: "branches", organization: "organizations", org: "organizations", "ssh-key": "ssh-keys", a: "admin", webhook: "webhooks", hooks: "webhooks", hook: "webhooks", action: "actions", issue: "issues", i: "issues", label: "labels" };
var TEA_SUBS = { c: "create", add: "create", new: "create", n: "create", e: "edit", update: "edit", u: "edit", rm: "delete", remove: "delete", m: "merge", asset: "assets", a: "assets", P: "protect", U: "unprotect", trigger: "dispatch", run: "dispatch", "git-credential": "helper", workflow: "workflows", secret: "secrets", variable: "variables", vars: "variables", var: "variables", user: "users" };
var teaArgs = (args) => args.map((a) => a.replace(/^--?([A-Za-z][\w-]*)(?==|$)/, (_, name) => name.length === 1 ? `-${name}` : `--${name}`));
function teaJudge({ words, help, rest }, command, allow) {
  const [g = "", s = "", t = ""] = words;
  const group = TEA_GROUPS[g] ?? g;
  const sub = group === "ssh-keys" && s === "t" ? "create" : TEA_SUBS[s] ?? s;
  const third = TEA_SUBS[t] ?? t;
  if (help.size) return null;
  if (group === "api") return apiCategory(rest, TEA_API, command, allow);
  const matches = (id) => commandIn(PATTERNS[id], ["tea", group, sub, third]);
  if (matches("gitea-merge") && held("gitea-merge")) return "gitea-merge";
  if (matches("gitea-release") && held("gitea-release")) return "gitea-release";
  if (matches("gitea-dispatch") && held("gitea-dispatch")) return "gitea-dispatch";
  if (matches("gitea-token") && held("gitea-token")) return "gitea-token";
  if (["issues", "pulls"].includes(group) && (sub === "create" && labelsRefused(optionValues(rest, "L", "labels")) || sub === "edit" && (labelsRefused(optionValues(rest, "L", "add-labels")) || labelsRemoved(optionValues(rest, "", "remove-labels")))) && held("gitea-owner-label")) return "gitea-owner-label";
  if (group === "labels" && (sub === "delete" || sub === "edit" && optionValues(rest, "", "name").length) && held("gitea-owner-label")) return "gitea-owner-label";
  if (!allow && group === "issues" && sub === "edit" && (!rest.some((a) => a.startsWith("-")) || optionValues(rest, "d", "description").length || optionValues(rest, "", "description-file").length) && held("gitea-body")) return "gitea-body";
  const admin = matches("gitea-admin") || group === "admin" && sub !== "" && !words.slice(1).some((w) => ["list", "ls"].includes(w)) || group === "webhooks" && sub !== "" && !["list", "ls"].includes(sub);
  return admin && held("gitea-admin") ? "gitea-admin" : null;
}
function teaCategory(args, command, allow) {
  const read = teaArgs(args);
  return teaJudge(positionals(read, false), command, allow) ?? teaJudge(positionals(read, true), command, allow);
}
export {
  PATTERNS,
  TEXTS,
  fjCategory,
  giteaApiCategory,
  giteaEndpoint,
  gtCategory,
  teaCategory
};
