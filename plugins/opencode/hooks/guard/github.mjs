import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { ownerOnlyLabel, removalOkFor, riskLabel } from "../../core/config.mjs";
import { issueRisk, RISKS } from "../../core/flow.mjs";
import { gitProgram, program as onPath } from "../../core/git.mjs";
import { fold } from "../../shared/fold.mjs";
import { ADMIN, BODY, DISPATCH, FILLED, filledWrite, headerMethods, LABEL, withOverride, MERGE, PATH_UNREAD, READY, RELEASE, REMOVAL, TOKEN, UNREAD, held } from "./categories.mjs";
const MUTATION = /\bmutation\b/;
const CLOSE_MUTATION = /\bcloseIssue\b/;
const CLOSE_REASONS = /\b(NOT_PLANNED|DUPLICATE|duplicateIssueId)\b/;
const DELETE_MUTATION = /\bdeleteIssue\b/;
const BODY_MUTATION = /\bupdateIssue\b/;
const BODY_FIELD = /\bbody\b/;
const MERGE_MUTATIONS = /\b(mergePullRequest|mergeBranch|enablePullRequestAutoMerge|enqueuePullRequest|dismissPullRequestReview)\b/;
const ADMIN_MUTATIONS = /\b((create|update|delete)BranchProtectionRule|(create|update|delete)RepositoryRuleset|updateRepository|(un)?archiveRepository)\b/;
const LABEL_MUTATIONS = /\b(addLabelsToLabelable|updateLabel|labelIds|removeLabelsFromLabelable|clearLabelsFromLabelable|deleteLabel)\b/;
const REF_MUTATIONS = /\b(create|update|delete)Refs?\b/;
const REF_BY_ID = /\b(update|delete)Refs?\b/;
const mutations = (text) => ({
  mutation: MUTATION.test(text),
  merge: MERGE_MUTATIONS.test(text),
  admin: ADMIN_MUTATIONS.test(text),
  label: LABEL_MUTATIONS.test(text),
  removal: CLOSE_MUTATION.test(text) && CLOSE_REASONS.test(text) || DELETE_MUTATION.test(text),
  body: BODY_MUTATION.test(text) && BODY_FIELD.test(text),
  release: REF_MUTATIONS.test(text) && (REF_BY_ID.test(text) || /refs\/tags\//i.test(text) || !/refs\/heads\//i.test(text))
});
const ADMIN_PARTS = /* @__PURE__ */ new Set(["transfer", "rulesets", "collaborators", "invitations", "hooks", "keys", "environments", "pages", "vulnerability-alerts", "automated-security-fixes", "private-vulnerability-reporting"]);
const ORG_PARTS = /* @__PURE__ */ new Set(["secrets", "variables", "rulesets", "hooks", "members", "memberships", "outside_collaborators", "invitations", "teams", "actions"]);
const API_VALUES = /* @__PURE__ */ new Set(["-H", "--header", "-q", "--jq", "-t", "--template", "--cache", "-p", "--preview", "--hostname"]);
function positionals(args, values) {
  const words = [];
  const help = /* @__PURE__ */ new Set();
  let options = true;
  let before = "";
  let first = -1;
  for (let i = 0; i < args.length; i++) {
    const a = args[i] ?? "";
    if (a === "--") options = false;
    if (options && (a === "-h" || a === "--help") && !/^[-@]|[$`{*?[<>]/.test(before)) help.add(a);
    if (options && a.startsWith("--help=")) help.add("--help=");
    before = a;
    if (values ? /^(-[^-=]|--[^=]+)$/.test(a) : a === "-R" || a === "--repo") before = args[++i] ?? "";
    else if (a && !a.startsWith("-")) {
      if (first < 0) first = i;
      words.push(a);
    }
  }
  return { words, help: help.has("--help=") ? /* @__PURE__ */ new Set() : help, rest: args.filter((_, k) => k !== first) };
}
function ghRequest(args) {
  let method = "";
  let body = false;
  let unread = false;
  let input = false;
  let labelsUnread = false;
  let endpoint = "";
  const fields = [];
  for (let i = 0; i < args.length; i++) {
    const a = (args[i] ?? "").replace(/^-i+(?=[A-Za-z])/, "-");
    const m = /^(?:-X|--method)(?:=?(.+))?$/.exec(a);
    const field = /^(-f|-F|--field|--raw-field|--input)(?:=?(.+))?$/.exec(a);
    if (m) method = (m[1] ?? args[++i] ?? "").toUpperCase();
    else if (field) {
      body = true;
      const value = field[2] ?? args[++i] ?? "";
      if (field[1] === "--input") input = labelsUnread = true;
      else fields.push(value);
      if ((field[1] === "-F" || field[1] === "--field") && (/^[^=]*=@/.test(value) || !value.includes("=") || /[$`\0]/.test(value.slice(0, value.indexOf("="))))) {
        input = true;
        if (/^labels(\[|=)/.test(value) || !value.includes("=") || /[$`\0]/.test(value.slice(0, value.indexOf("=")))) labelsUnread = true;
      }
      if (/^labels(\[|=)/.test(value) && /[$`\0]/.test(value.slice(value.indexOf("=") + 1))) labelsUnread = true;
      if (field[1] === "--input" || value === "query=" || value.startsWith("query=") && value.includes(FILLED) || (field[1] === "-F" || field[1] === "--field") && /^query=(@|[\s\S]*(:(owner|repo|branch)\b|\{(owner|repo|branch)\}))/.test(value)) unread = true;
    } else if (API_VALUES.has(a)) i++;
    else if (!a.startsWith("-") && !endpoint) endpoint = a;
  }
  return { method: method || (body ? "POST" : "GET"), endpoint, fields, input, unread, own: args.join(" "), labelsUnread };
}
function operandsOf(args, values, bools) {
  const out = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--") return [...out, ...args.slice(i + 1)];
    if (!a.startsWith("-") || a === "-") {
      out.push(a);
      continue;
    }
    const name = a.startsWith("--") ? a.split("=", 1)[0] : a.slice(0, 2);
    if (values.includes(name)) {
      if (a === name) i++;
      continue;
    }
    if (!bools.includes(name) || a !== name) return null;
  }
  return out;
}
const plainTag = (name) => name && !name.includes(FILLED) && !/[$`*?[\\]/.test(name) ? name : void 0;
const fieldValue = (fields, key) => {
  const values = fields.filter((f) => f.startsWith(`${key}=`)).map((f) => f.slice(key.length + 1));
  return values.length === 1 ? values[0] : void 0;
};
const RELEASE_OPTIONS = {
  values: ["-R", "--repo", "--discussion-category", "-n", "--notes", "-F", "--notes-file", "--target", "-t", "--title", "--notes-start-tag"],
  bools: ["-d", "--draft", "-p", "--prerelease", "--verify-tag", "--generate-notes", "--fail-on-no-commits", "--notes-from-tag", "--latest", "-y", "--yes", "--cleanup-tag", "--clobber"]
};
const releaseTag = (sub, rest) => {
  const [first, tag] = operandsOf(rest, RELEASE_OPTIONS.values, RELEASE_OPTIONS.bools) ?? [];
  return first === sub ? plainTag(tag) : void 0;
};
function tagWrite(parts, raw, fields, input, filled) {
  if (parts[4] === "tags") return { write: true, tag: input || filled ? void 0 : plainTag(fieldValue(fields, "tag")) };
  if (parts.length === 5) {
    const ref = input || filled ? void 0 : fieldValue(fields, "ref");
    if (/^refs\/tags\//i.test(ref ?? "")) return { write: true, tag: plainTag(ref.slice("refs/tags/".length)) };
    return { write: !/^refs\/heads\/[^$`\0]*$/i.test(ref ?? "") };
  }
  if (parts[5] === "tags") return { write: true, tag: filled ? void 0 : plainTag(raw.slice(6).join("/")) };
  return { write: parts[5] !== "heads" || filled };
}
function apiCategory(request, command, allow) {
  const found = routeCategory(request, command, allow);
  return found === READY || found === null ? filledWrite(request.method, request.endpoint) ? PATH_UNREAD : found : found;
}
function pathParts(endpoint, fold2 = true) {
  const parts = (fold2 ? endpoint.replaceAll(FILLED, "").toLowerCase() : endpoint.replaceAll(FILLED, "")).replace(/^https?:\/\/[^/]+/, "").split(/[?#]/)[0]?.split("/").filter(Boolean).map(decoded) ?? [];
  if (parts[0] === "api" && (parts[1] === "v3" || parts[1] === "uploads")) parts.splice(0, 2);
  if (parts[0] === "repositories" && parts.length > 1) parts.splice(0, 2, "repos", "", "");
  return parts;
}
function routeCategory({ method, endpoint, fields, input, unread, own: text, labelsUnread = input }, command, allow) {
  const parts = pathParts(endpoint);
  const item = (part) => part !== void 0 && (!/^[a-z_-]+$/.test(part) || endpoint.includes(FILLED));
  if (parts[0] === "api" && parts[1] === "graphql") parts.splice(0, 1);
  if (parts.join("/") === "graphql") {
    const own = mutations(text);
    const whole = mutations(command);
    const mutation = whole.mutation || own.mutation;
    if (mutation && (whole.merge || own.merge)) return MERGE;
    if (mutation && (whole.admin || own.admin)) return ADMIN;
    if (mutation && (whole.label || own.label)) return LABEL;
    if (!allow && mutation && (whole.removal || own.removal)) return REMOVAL;
    if (!allow && mutation && (whole.body || own.body)) return BODY;
    if (mutation && (whole.release || own.release) && held(RELEASE)) return RELEASE;
    return unread ? UNREAD : null;
  }
  if (method === "GET" || method === "HEAD") return null;
  const nameFrom = (n) => endpoint.includes(FILLED) ? FILLED : parts.slice(n).join("/");
  if (parts[0] === "repos" && parts[3] === "issues" && item(parts[4])) {
    if (parts[5] === "labels" && (method === "PUT" || method === "DELETE" && (parts.length === 6 || riskLabelIn([nameFrom(6)])))) return LABEL;
    if (parts.length === 5 && fields.some((f) => /^labels(\[|=|$)/.test(f))) return LABEL;
  }
  if (parts[0] === "repos" && parts[3] === "labels" && parts.length > 4 && riskLabelIn([nameFrom(4)])) return LABEL;
  if (parts[0] === "repos" && parts[3] === "issues" && parts.length <= 6) {
    const sent = fields.map((f) => {
      const at = f.indexOf("=");
      return at < 0 ? { key: f, value: "" } : { key: f.slice(0, at), value: f.slice(at + 1) };
    });
    const issue = parts.length === 5 && item(parts[4]);
    if (!allow && issue && sent.some((f) => f.key === "state_reason" && !["completed", "reopened"].includes(f.value))) return REMOVAL;
    if (!allow && issue && (input || sent.some((f) => f.key === "body"))) return BODY;
    if ((parts.length === 4 || issue || parts[5] === "labels") && (input && parts.length > 4 || parts.length === 4 && !["GET", "HEAD"].includes(method) && labelsUnread || ownerLabel(sent.map((f) => f.value)))) return LABEL;
    if ((parts.length === 4 || issue || parts[5] === "labels") && readyLabel(sent.map((f) => f.value))) return READY;
  }
  if (parts[0] === "user") return ADMIN;
  if (parts[0] === "orgs") return parts.length === 2 || parts.some((p) => ORG_PARTS.has(p)) ? ADMIN : null;
  if (parts[0] !== "repos") return null;
  const [first, second, third] = parts.slice(3);
  if (first === "labels" && second !== void 0 && (input || ownerLabel(fields.filter((f) => f.startsWith("new_name=")).map((f) => f.slice("new_name=".length))))) return LABEL;
  if (first === "labels" && second !== void 0 && readyLabel(fields.filter((f) => f.startsWith("new_name=")).map((f) => f.slice("new_name=".length)))) return READY;
  if (first === "pulls" && (third === "merge" || third === "merge-async") || first === "merges" || first === "pulls" && parts.includes("dismissals")) return MERGE;
  if (first === "releases" && second !== "generate-notes" && held(RELEASE, parts.length === 4 && method === "POST" && !input ? plainTag(fieldValue(fields, "tag_name")) : void 0)) return RELEASE;
  if (first === "git" && (second === "refs" || second === "tags")) {
    const { write, tag } = tagWrite(parts, pathParts(endpoint, false), fields, input, endpoint.includes(FILLED));
    if (write && held(RELEASE, tag)) return RELEASE;
  }
  if ((first === "dispatches" || first === "actions" && second === "workflows" && parts.at(-1) === "dispatches") && held(DISPATCH)) return DISPATCH;
  const secrets = ["actions", "dependabot", "codespaces"].includes(first ?? "") && ["secrets", "variables", "permissions"].includes(second ?? "");
  return first === void 0 || ADMIN_PARTS.has(first) || secrets || first === "branches" && parts.includes("protection") ? ADMIN : null;
}
function githubEndpoint(host, written) {
  const gh = (process.env["GH_HOST"] || "github.com").toLowerCase();
  let path = written;
  try {
    path = decodeURIComponent(written);
  } catch {
  }
  if (["github.com", gh].some((name) => host === `api.${name}` || host === `uploads.${name}`)) return path;
  return host === gh && /^\/api\//i.test(path) ? path : null;
}
function decoded(part) {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}
const token = (flag) => flag === "--show-token" || /^-[a-z]+$/.test(flag) && flag.includes("t");
function optionValues(args, short, long, bools = "") {
  const out = [];
  const bundled = short ? new RegExp(`^-[${bools}]*${short}`) : null;
  const take = (i) => {
    const next = args[i + 1] ?? "";
    out.push(next);
    return next.startsWith("-") ? i : i + 1;
  };
  for (let i = 0; i < args.length; i++) {
    const a = args[i] ?? "";
    const at = a.startsWith("--") ? null : bundled?.exec(a);
    if (a === `--${long}`) i = take(i);
    else if (a.startsWith(`--${long}=`)) out.push(a.slice(long.length + 3));
    else if (at) {
      if (at[0].length === a.length) i = take(i);
      else out.push(a.slice(at[0].length).replace(/^=/, ""));
    }
  }
  return out;
}
let owners = null;
const ownerLabels = (names) => {
  owners = names;
};
const ownersRead = () => owners !== null;
const ownerLabel = (values) => values.some((v) => fold(v.replaceAll(FILLED, "")).split(",").some((name) => {
  const n = name.trim();
  return /[$`]/.test(n) || (owners === null ? n !== "" : ownerOnlyLabel(owners, n));
}));
const readyLabel = (values) => owners !== null && values.some((v) => fold(v).split(",").some((name) => owners.ready.includes(name.trim())));
const riskLabelIn = (values) => values.some((v) => fold(v).split(",").some((name) => {
  const n = name.trim();
  return /[$`]/.test(n) || n.includes(FILLED) || (owners === null ? n !== "" : riskLabel(owners, n));
}));
const holdsOwnerLabel = (text) => {
  if (owners === null) return true;
  const lower = fold(text);
  return [...owners.removalOk, ...owners.planAccepted, ...owners.uncapped, ...[...owners.model, ...owners.effort, ...owners.vendor].map((p) => `${p}:`)].some((name) => lower.includes(name)) || owners.risk.some((p) => lower.split(`${p}:`).slice(1).some((after) => !after.startsWith("critical")));
};
const addsOwnerLabel = (sub, rest) => sub === "edit" && (ownerLabel(optionValues(rest, "", "add-label")) || riskLabelIn(optionValues(rest, "", "remove-label"))) || sub === "create" && (rest.some((a) => /^--recover(=|$)/.test(a)) || ownerLabel(optionValues(rest, "l", "label")));
const addedLabels = (sub, rest) => sub === "edit" ? optionValues(rest, "", "add-label") : sub === "create" ? optionValues(rest, "l", "label") : [];
function issueCategory(sub, rest, allow) {
  if (addsOwnerLabel(sub, rest)) return LABEL;
  if (!allow) {
    const removal = removalCategory(sub, rest);
    if (removal) return removal;
  }
  return readyLabel(addedLabels(sub, rest)) ? READY : null;
}
function removalCategory(sub, rest) {
  if (sub === "close" && (optionValues(rest, "r", "reason").some((r) => r.toLowerCase().replace(/[_-]/g, " ") !== "completed") || optionValues(rest, "", "duplicate-of").length)) return REMOVAL;
  if (sub === "delete") return REMOVAL;
  if (sub === "edit" && (optionValues(rest, "b", "body").length || optionValues(rest, "F", "body-file").length)) return BODY;
  return null;
}
function judge({ words, help, rest }, command, allow) {
  const [group, sub, third] = words;
  if (help.has("--help") || help.has("-h") && group !== "auth" && !(group === "repo" && sub === "edit")) return null;
  if (group === "api") return firstRefused(withOverride([ghRequest(rest)], headerMethods(rest)).map((request) => apiCategory(request, command, allow)));
  if (group === "issue") return issueCategory(sub, rest, allow);
  if ((group === "pr" || group === "stack") && sub === "merge") return MERGE;
  if (group === "pr" && addsOwnerLabel(sub, rest)) return LABEL;
  if (group === "label" && sub === "edit" && ownerLabel(optionValues(rest, "n", "name"))) return LABEL;
  if (group === "label" && ["edit", "delete"].includes(sub ?? "") && riskLabelIn([third ?? FILLED])) return LABEL;
  if (group === "label" && sub === "edit" && readyLabel(optionValues(rest, "n", "name"))) return READY;
  if (group === "release" && ["create", "new", "edit", "delete", "upload", "delete-asset"].includes(sub ?? "") && held(RELEASE, releaseTag(sub, rest))) return RELEASE;
  if (group === "workflow" && sub === "run" && held(DISPATCH, WORKFLOW_NAME.test(third ?? "") ? third : void 0)) return DISPATCH;
  if (group === "repo" && (["edit", "delete", "archive", "unarchive", "rename"].includes(sub ?? "") || sub === "deploy-key" && ["add", "delete"].includes(third ?? ""))) return ADMIN;
  if ((group === "ssh-key" || group === "gpg-key") && ["add", "delete"].includes(sub ?? "")) return ADMIN;
  if ((group === "secret" || group === "variable") && ["set", "delete", "remove"].includes(sub ?? "")) return ADMIN;
  if (group === "auth" && (["token", "login", "refresh", "logout", "switch", "git-credential"].includes(sub ?? "") || sub === "status" && rest.some((a) => token(a.split("=", 1)[0] ?? "") && !/^(-t|--show-token)=(0|f|false)$/i.test(a)))) return TOKEN;
  return null;
}
function ghCategory(args, command, allow) {
  return firstRefused([judge(positionals(args, false), command, allow), judge(positionals(args, true), command, allow)]);
}
const firstRefused = (found) => found.find((c) => c !== null && c !== READY) ?? found.find((c) => c === READY) ?? null;
const WORKFLOW_NAME = /^[a-z0-9._-]+\.ya?ml$/;
const LISTED_RUN = /^gh +workflow +run +([A-Za-z0-9_][A-Za-z0-9._-]*) +--ref(?: +|=)([A-Za-z0-9_][A-Za-z0-9._/-]*)$/;
const ELSEWHERE = ["GH_REPO", "GH_HOST", "GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_CONFIG_COUNT", "GIT_CONFIG_PARAMETERS"];
function dispatchAllowed(command, folders, allowed, runGit, cwd = ".", env = process.env) {
  try {
    const [, file = "", ref = ""] = LISTED_RUN.exec(command.trim()) ?? [];
    if (!allowed.includes(file) || /^(head|refs|heads|tags|remotes)(\/|$)/i.test(ref) || ELSEWHERE.some((name) => env[name] !== void 0)) return false;
    if (!folders.every((folder) => folder === void 0 || typeof folder === "string" && realpathSync(resolve(cwd, folder)) === realpathSync(cwd))) return false;
    const program = gitProgram();
    if (!program) return false;
    const git = (...args) => runGit(program, cwd, args);
    if (git("remote") !== "origin") return false;
    try {
      if (git("config", "--get-regexp", "^remote\\..*\\.gh-resolved$").split("\n").some((line) => line.split(" ").slice(1).join(" ") !== "base")) return false;
    } catch (error) {
      if (error.status !== 1) return false;
    }
    const target = git("symbolic-ref", "refs/remotes/origin/HEAD");
    const head = target.replace(/^refs\/remotes\/origin\//, "");
    if (head === target || !head || ref.toLowerCase() === head.toLowerCase()) return false;
    git("show-ref", "--verify", "--quiet", target);
    git("show-ref", "--verify", "--quiet", `refs/remotes/origin/${ref}`);
    return git("for-each-ref", "--format=%(refname)", `refs/tags/${ref}`) === "";
  } catch {
    return false;
  }
}
const PLAIN = /^gh +issue +(close|edit) +[A-Za-z0-9 ._/:=+"'-]+$/;
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const NUMBER = /^[1-9]\d*$/;
const PLAIN_OPTIONS = {
  close: { "-R": "repo", "--repo": "repo", "-r": "reason", "--reason": "reason", "--duplicate-of": "duplicate", "-c": "comment", "--comment": "comment" },
  edit: { "-R": "repo", "--repo": "repo", "-F": "file", "--body-file": "file", "-t": "title", "--title": "title" }
};
const flat = (text) => text.replace(/\s+/g, " ").trim();
async function consented(command, calls, gh) {
  try {
    return await consentShown(command, calls, gh);
  } catch {
    return false;
  }
}
async function consentShown(command, calls, gh) {
  const [, form = ""] = PLAIN.exec(command.trim()) ?? [];
  const unique = [...new Set(calls.map((c) => JSON.stringify(c)))];
  if (!form || unique.length !== 1) return false;
  const words = JSON.parse(unique[0]).slice(3);
  const given = {};
  const numbers = [];
  for (let i = 0; i < words.length; i++) {
    const [flag = "", inline] = (words[i] ?? "").startsWith("--") ? (words[i] ?? "").split(/=(.*)/s) : [words[i] ?? ""];
    const name = PLAIN_OPTIONS[form]?.[flag];
    if (name && given[name] === void 0) given[name] = inline ?? words[++i] ?? "";
    else if (NUMBER.test(flag) && inline === void 0) numbers.push(flag);
    else return false;
  }
  const [n] = numbers;
  if (numbers.length !== 1 || !n || !REPO.test(given["repo"] ?? "")) return false;
  const view = (number) => JSON.parse(gh(["issue", "view", number, "-R", given["repo"], "--json", "labels,body,title"]));
  const issue = view(n);
  const consent = owners === null ? null : removalOkFor(given["repo"]);
  if (consent !== null && issue.labels.some((l) => l.name.toLowerCase() === consent)) return true;
  const { doneItems } = await import("../../skills/workflow/scripts/text.mjs");
  const items = (body2) => doneItems(body2).map((item) => flat(item.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, "")));
  if (form === "close") {
    const canonical = given["duplicate"];
    if (!canonical || !NUMBER.test(canonical) || canonical === n || !["duplicate", void 0].includes(given["reason"]?.toLowerCase())) return false;
    const target = flat(view(canonical).body);
    const needed = items(issue.body);
    return (needed.length ? needed : [flat(issue.body) || flat(issue.title)]).every((item) => item !== "" && target.includes(item));
  }
  const file = given["file"] ?? "";
  if (!isAbsolute(file)) return false;
  const body = readFileSync(file, "utf8");
  return items(body).length >= items(issue.body).length && RISKS.indexOf(issueRisk(body)) >= RISKS.indexOf(issueRisk(issue.body));
}
function runGh(args) {
  const gh = onPath("gh");
  if (!gh) throw new Error("gh is in no absolute folder of PATH");
  return execFileSync(gh, args, { encoding: "utf8", timeout: 1e4, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
}
export {
  apiCategory,
  consented,
  dispatchAllowed,
  firstRefused,
  ghCategory,
  ghRequest,
  githubEndpoint,
  holdsOwnerLabel,
  operandsOf,
  optionValues,
  ownerLabel,
  ownerLabels,
  ownersRead,
  pathParts,
  plainTag,
  positionals,
  readyLabel,
  riskLabelIn,
  runGh,
  token
};
