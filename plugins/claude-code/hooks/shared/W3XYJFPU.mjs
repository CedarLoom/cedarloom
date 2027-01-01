import {
  bodyChange,
  logBodyEdit,
  logReady,
  logRemoval,
  readyDecision
} from "./5BW4V2OT.mjs";
import {
  AGENT_LINE,
  byAgent,
  fromOutside,
  redact
} from "./AADOYIYQ.mjs";
import {
  PROBE
} from "./PWVZ5O5Z.mjs";
import {
  ACTIONS,
  BUILT_IN_EXTENSIONS,
  builtInFolder,
  guardOn,
  hookConfig,
  isObject,
  json,
  openCodePlugin,
  removalOkFor,
  resolveConfig
} from "./FUPTZQHL.mjs";
import "./4MRRK6OZ.mjs";
import "./3WGFYQCQ.mjs";
import "./VWTQFB77.mjs";
import {
  commandIn,
  commands,
  mutationIn,
  mutations,
  pathOf,
  routeIn,
  routes
} from "./7RY5A7YC.mjs";
import {
  filledLabel,
  optionValues,
  ownerLabel,
  ownerLabels,
  ownersRead,
  positionals,
  quickCategory,
  readyLabel,
  riskLabelIn,
  risksNamed,
  token
} from "./SDWIKO6L.mjs";
import {
  ASSIGNMENT,
  CALL_FILES,
  CLI_FILES,
  CLI_PACKAGE,
  DEEP_ALIAS,
  FILLED,
  GIT_START,
  GIT_VALUES,
  IN_FOLDER,
  NAMED,
  OVER,
  PROVIDER_RULES,
  RULES,
  RUNNERS,
  RUN_FILL,
  SHARED,
  SHELLS,
  SPLIT,
  above,
  approvalsHeld,
  beside,
  cdTarget,
  charge,
  collectingEdits,
  commandFolders,
  disk,
  diskFold,
  enters,
  everyHeld,
  expand,
  fill,
  filled,
  filledWrite,
  freshBudget,
  from,
  guardSetting,
  headerMethods,
  held,
  heldEdit,
  holding,
  home,
  identity,
  isFolder,
  isOwn,
  isWatched,
  keepsFolder,
  known,
  lostFolder,
  methodOverride,
  namesOwnerFile,
  onlyHeld,
  onlyReads,
  ownHits,
  ownerSetting,
  passedBy,
  passingFor,
  patchFiles,
  places,
  program as program2,
  pushedIn,
  readCalls,
  readShell,
  readings,
  reads,
  readyClass,
  ruleHolds,
  scriptCommand,
  shown2 as shown,
  toolPath,
  unwrap,
  watchedBy,
  watcherApproves,
  whole2 as whole,
  withOverride,
  withoutReads,
  writeTargets,
  writesOwnerFile
} from "./AWV64T5C.mjs";
import {
  ID,
  NAME,
  originOf,
  originRepository
} from "./4OY62NYT.mjs";
import {
  escaped,
  gitProgram,
  githubHost,
  hookFreeGit,
  program,
  sh
} from "./XJBSLQNR.mjs";
import {
  AGENTS,
  DEFAULT_AGENT,
  HOSTS,
  SESSION_MARKS,
  isAgent
} from "./AOCDY5XQ.mjs";
import {
  ownerFiles,
  ownerFolders,
  stateFolder
} from "./Y3U454SA.mjs";
import "./GWAHV7Q7.mjs";
import "./PKOLFQXU.mjs";

// node_modules/@cedarloom/guard/src/guard-core.mjs
import { resolve as resolve8 } from "node:path";
import { parseArgs } from "node:util";

// node_modules/@cedarloom/guard/src/action-log.mjs
import { appendFileSync, closeSync, constants, fstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, realpathSync as realpathSync2, statSync } from "node:fs";
import { join, sep } from "node:path";

// node_modules/@cedarloom/guard/src/forges.mjs
var LOAD = {
  gitlab: () => import("./GEAORZYT.mjs"),
  gitea: () => import("./3DF5JCHJ.mjs"),
  azure: () => import("./WAWW32UY.mjs"),
  linear: () => import("./U2K6JNW7.mjs"),
  jira: () => import("./BV5CEU2X.mjs")
};
var FORGES = Object.keys(LOAD);
var loaded = {};
var loadOne = async (name) => {
  loaded[name] ??= await LOAD[name]();
};
var load = async (names2) => {
  await Promise.all(names2.map((name) => loadOne(name)));
};
function forge(name) {
  const found = loaded[name];
  if (!found) throw new Error(`the guard module of ${name} is not loaded`);
  return found;
}

// node_modules/@cedarloom/guard/src/github.mjs
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { resolve } from "node:path";

// node_modules/@cedarloom/guard/src/lookups.mjs
var unasked = null;
var suppose;
function lookup(what, ask2) {
  if (!unasked) return ask2();
  if (!unasked.includes(what)) unasked.push(what);
  if (suppose) return suppose(what);
  throw new Error(`not asked: ${what}`);
}

// node_modules/@cedarloom/guard/src/github.mjs
var TEXTS = {
  "github-merge": { ...SHARED.merge, match: "gh pr merge, the merge and dismissal routes of the API and their GraphQL mutations; with workers.tokens.github.app.approve on, also an approving review", examples: { refused: ["gh pr merge 5 --squash"], passes: ["gh pr view 5"] } },
  "github-release": { ...SHARED.release, match: "gh release create, edit, delete and upload, and the API writes of a release or a tag", examples: { refused: ["gh release create v1"], passes: ["gh release view v1"] } },
  "github-dispatch": { ...SHARED.dispatch, match: "gh workflow run and the dispatches routes, but a run dispatchWorkflows lists", examples: { refused: ["gh workflow run ci.yml"], passes: ["gh run rerun 5"], when: "dispatchWorkflows does not list the workflow" } },
  "github-admin": { description: "a GitHub admin operation", reason: SHARED.ownerDoes, match: "Changes of repositories, organizations, secrets, variables, rulesets, branch protection, webhooks, keys and access", examples: { refused: ["gh repo archive o/r --yes"], passes: ["gh repo view o/r"] } },
  "github-token": { description: "a command that prints or changes the gh token", reason: SHARED.ownerDoes, match: "gh auth token, login, refresh, logout, switch and git-credential, and auth status that shows the token", examples: { refused: ["gh auth token"], passes: ["gh auth status"] } },
  "github-removal": { description: "a removal of an issue without the owner's consent (a close as not planned or as a duplicate, or a delete)", reason: `Ask the owner: they close it on GitHub, or add their consent label (the removalOk label of the CedarLoom config) to the issue; then \`gh issue close <n> -R <owner/repo> --reason "not planned"\` (or \`--duplicate-of <m>\`) alone passes. A duplicate passes once its canonical issue holds each of its Done when items, else its body, else its title.`, match: "A close of an issue as not planned or as a duplicate, and a delete", examples: { refused: ['gh issue close 5 -R o/r --reason "not planned"'], passes: ["gh issue close 5 -R o/r --reason completed"], when: "the issue lacks the owner's consent label" } },
  "github-body": { description: "an issue body edit the guard cannot read", reason: `Name the issue and the text so the guard reads both: \`gh issue edit <n> -R <owner/repo> --body-file <absolute path>\`, the file written in an earlier call. Any other edit needs the owner's consent label (removalOk) on the issue.`, match: "An edit of an issue's text whose old or new text the guard cannot read", logs: "Any other edit of an issue's or a pull request's text passes, with what it changes", examples: { refused: ['gh issue edit 5 -R o/r --body "$TEXT"'], passes: ['gh issue edit 5 -R o/r --title "New title"'] } },
  "github-owner-label": { ...SHARED.ownerLabel, match: "A label change that names an owner's label, may name one, or may take a risk label away", examples: { refused: ["gh issue edit 5 -R o/r --add-label cl:uncapped"], passes: ["gh issue edit 5 -R o/r --add-label bug"] } },
  "github-ready": { ...SHARED.ready, match: "A label change or a new issue that adds the ready label", examples: { refused: ["gh issue edit 5 -R o/r --add-label cl:ready-for-agent"], passes: ["gh issue edit 5 -R o/r --remove-label cl:ready-for-agent"] } }
};
var PATTERNS = {
  "github-merge": [
    ...commands("gh pr merge", "gh stack merge"),
    ...routes("repos/*/*/pulls/*/merge/**", "repos/*/*/pulls/*/merge-async/**", "repos/*/*/merges/**"),
    ...mutations("mergePullRequest", "mergeBranch", "enablePullRequestAutoMerge", "enqueuePullRequest", "dismissPullRequestReview")
  ],
  "github-release": commands("gh release create", "gh release new", "gh release edit", "gh release delete", "gh release upload", "gh release delete-asset"),
  "github-admin": [
    ...commands(
      "gh repo edit",
      "gh repo delete",
      "gh repo archive",
      "gh repo unarchive",
      "gh repo rename",
      "gh repo deploy-key add",
      "gh repo deploy-key delete",
      "gh ssh-key add",
      "gh ssh-key delete",
      "gh gpg-key add",
      "gh gpg-key delete",
      "gh secret set",
      "gh secret delete",
      "gh secret remove",
      "gh variable set",
      "gh variable delete",
      "gh variable remove"
    ),
    ...routes(
      "user/**",
      "orgs/*",
      "repos",
      "repos/*",
      "repos/*/*",
      // The parts of an organization, at any depth.
      "orgs/**/secrets/**",
      "orgs/**/variables/**",
      "orgs/**/rulesets/**",
      "orgs/**/hooks/**",
      "orgs/**/members/**",
      "orgs/**/memberships/**",
      "orgs/**/outside_collaborators/**",
      "orgs/**/invitations/**",
      "orgs/**/teams/**",
      "orgs/**/actions/**",
      "orgs/**/code-security/**",
      "orgs/**/code-scanning/**",
      "orgs/**/secret-scanning/**",
      "orgs/**/security-managers/**",
      "orgs/**/settings/**",
      // The settings directly below a repository.
      "repos/*/*/transfer/**",
      "repos/*/*/rulesets/**",
      "repos/*/*/collaborators/**",
      "repos/*/*/invitations/**",
      "repos/*/*/hooks/**",
      "repos/*/*/keys/**",
      "repos/*/*/environments/**",
      "repos/*/*/pages/**",
      "repos/*/*/vulnerability-alerts/**",
      "repos/*/*/automated-security-fixes/**",
      "repos/*/*/private-vulnerability-reporting/**",
      "repos/*/*/immutable-releases/**",
      "repos/*/*/code-quality/**",
      "repos/*/*/actions/secrets/**",
      "repos/*/*/actions/variables/**",
      "repos/*/*/actions/permissions/**",
      "repos/*/*/dependabot/secrets/**",
      "repos/*/*/dependabot/variables/**",
      "repos/*/*/dependabot/permissions/**",
      "repos/*/*/codespaces/secrets/**",
      "repos/*/*/codespaces/variables/**",
      "repos/*/*/codespaces/permissions/**",
      // The settings below a part whose other paths are none, such as a code scanning alert.
      "repos/*/*/code-scanning/default-setup/**",
      "repos/*/*/code-scanning/ai-scan/**",
      "repos/*/*/code-scanning/custom-patterns/**",
      "repos/*/*/code-scanning/push-protection-bypasses/**",
      "repos/*/*/code-scanning/runner-settings/**",
      "repos/*/*/secret-scanning/default-setup/**",
      "repos/*/*/secret-scanning/ai-scan/**",
      "repos/*/*/secret-scanning/custom-patterns/**",
      "repos/*/*/secret-scanning/push-protection-bypasses/**",
      "repos/*/*/secret-scanning/runner-settings/**",
      "repos/*/*/dependabot/default-setup/**",
      "repos/*/*/dependabot/ai-scan/**",
      "repos/*/*/dependabot/custom-patterns/**",
      "repos/*/*/dependabot/push-protection-bypasses/**",
      "repos/*/*/dependabot/runner-settings/**"
    ),
    ...mutations(
      "createBranchProtectionRule",
      "updateBranchProtectionRule",
      "deleteBranchProtectionRule",
      "createRepositoryRuleset",
      "updateRepositoryRuleset",
      "deleteRepositoryRuleset",
      "updateRepository",
      "archiveRepository",
      "unarchiveRepository"
    )
  ],
  "github-token": commands("gh auth token", "gh auth login", "gh auth refresh", "gh auth logout", "gh auth switch", "gh auth git-credential")
};
var REVIEWS = routes("repos/*/*/pulls/*/reviews", "repos/*/*/pulls/*/reviews/*/events");
var MUTATION = /\bmutation\b/;
var CLOSE_MUTATION = /\bcloseIssue\b/;
var CLOSE_REASONS = /\b(NOT_PLANNED|DUPLICATE|duplicateIssueId)\b/;
var DELETE_MUTATION = /\bdeleteIssue\b/;
var BODY_MUTATION = /\bupdateIssue\b/;
var BODY_FIELD = /\bbody\b/;
var LABEL_MUTATIONS = /\b(addLabelsToLabelable|updateLabel|labelIds|removeLabelsFromLabelable|clearLabelsFromLabelable|deleteLabel)\b/;
var REF_MUTATIONS = /\b(create|update|delete)Refs?\b/;
var REF_BY_ID = /\b(update|delete)Refs?\b/;
var REVIEW_MUTATION = /\b(add|submit)PullRequestReview\b/;
var approvesIn = (text) => REVIEW_MUTATION.test(text) && (/\bAPPROVE\b/.test(text) || /\bevent\b/.test(text) && !/\bevent["']?\s*[:=]\s*["']?(COMMENT|REQUEST_CHANGES)\b/.test(text));
var mutationsOf = (text) => ({
  mutation: MUTATION.test(text),
  approval: approvesIn(text),
  label: LABEL_MUTATIONS.test(text),
  removal: CLOSE_MUTATION.test(text) && CLOSE_REASONS.test(text) || DELETE_MUTATION.test(text),
  body: BODY_MUTATION.test(text) && BODY_FIELD.test(text),
  release: REF_MUTATIONS.test(text) && (REF_BY_ID.test(text) || /refs\/tags\//i.test(text) || !/refs\/heads\//i.test(text))
});
var API_VALUES = /* @__PURE__ */ new Set(["-H", "--header", "-q", "--jq", "-t", "--template", "--cache", "-p", "--preview", "--hostname"]);
var THREAD_WRITES = /* @__PURE__ */ new Set(["resolveReviewThread", "unresolveReviewThread", "addPullRequestReviewThreadReply"]);
function unstrung(text) {
  let read3 = !text.includes('"""');
  const bare3 = text.replace(/"(?:\\.|[^"\\\n])*"|#[^\n]*/g, (part) => {
    if (!part.startsWith("#")) return "0";
    read3 &&= !part.includes("$");
    return " ";
  });
  return read3 ? bare3 : null;
}
function writesThreads(text) {
  const bare3 = (unstrung(text) ?? "").replaceAll(",", " ");
  const [, fields] = /^query=\s*mutation\b\s*\w*\s*(?:\([^(){}]*\)\s*)?(\{[\s\S]*)$/.exec(bare3) ?? [];
  const called = [...(fields ?? "").matchAll(/(\w+)\s*\(/g)].map((m) => m[1]);
  return fields !== void 0 && !/"|\.\.\.|@|\b(?:mutation|fragment)\b/i.test(fields) && called.length > 0 && called.every((name) => THREAD_WRITES.has(name));
}
function valuesOnly(text) {
  const bare3 = unstrung(text);
  if (bare3 === null || /`|\$\(|\$\{(?!\w+\})/.test(text)) return false;
  const inArguments = (at) => {
    const before = bare3.slice(0, at);
    return before.split("(").length > before.split(")").length && (/:\s*$/.test(before) || /[(,]\s*$/.test(before) && /^\$\w+\s*:/.test(bare3.slice(at)));
  };
  return [...bare3.matchAll(/\$/g)].every((m) => inArguments(m.index)) && (MUTATION.test(text) ? writesThreads(text) : /^query=\s*(?:query\b|\{)/.test(text));
}
function ghRequest(args) {
  let method = "";
  let body2 = false;
  let unread = false;
  let input = false;
  let labelsUnread = false;
  let endpoint = "";
  const fields = [];
  const bodyFiles = [];
  for (let i = 0; i < args.length; i++) {
    const a = (args[i] ?? "").replace(/^-i+(?=[A-Za-z])/, "-");
    const m = /^(?:-X|--method)(?:=?(.+))?$/.exec(a);
    const field = /^(-f|-F|--field|--raw-field|--input)(?:=?(.+))?$/.exec(a);
    if (m) method = (m[1] ?? args[++i] ?? "").toUpperCase();
    else if (field) {
      body2 = true;
      const value = field[2] ?? args[++i] ?? "";
      if (field[1] === "--input") input = labelsUnread = true;
      else if (/^(?:-F|--field)$/.test(field[1]) && value.startsWith("body=@")) bodyFiles.push(value.slice("body=@".length));
      else fields.push(value);
      if ((field[1] === "-F" || field[1] === "--field") && (/^[^=]*=@/.test(value) || !value.includes("=") || /[$`\0]/.test(value.slice(0, value.indexOf("="))))) {
        input = true;
        if (/^labels(\[|=)/.test(value) || !value.includes("=") || /[$`\0]/.test(value.slice(0, value.indexOf("=")))) labelsUnread = true;
      }
      if (/^labels(\[|=)/.test(value) && /[$`\0]/.test(value.slice(value.indexOf("=") + 1))) labelsUnread = true;
      if (field[1] === "--input" || value === "query=" || value.startsWith("query=") && value.includes(FILLED) && !valuesOnly(value) || (field[1] === "-F" || field[1] === "--field") && /^query=(@|[\s\S]*(:(owner|repo|branch)\b|\{(owner|repo|branch)\}))/.test(value)) unread = true;
    } else if (API_VALUES.has(a)) i++;
    else if (!a.startsWith("-") && !endpoint) endpoint = a;
  }
  return { method: method || (body2 ? "POST" : "GET"), endpoint, fields, input, unread, own: args.join(" "), labelsUnread, bodyFiles };
}
function operandsOf(args, values2, bools) {
  const out = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--") return [...out, ...args.slice(i + 1)];
    if (!a.startsWith("-") || a === "-") {
      out.push(a);
      continue;
    }
    const name = a.startsWith("--") ? a.split("=", 1)[0] : a.slice(0, 2);
    if (values2.includes(name)) {
      if (a === name) i++;
      continue;
    }
    if (!bools.includes(name) || a !== name) return null;
  }
  return out;
}
var plainTag = (name) => name && !name.includes(FILLED) && !/[$`*?[\\]/.test(name) ? name : void 0;
var fieldValue = (fields, key2) => {
  const values2 = fields.filter((f) => f.startsWith(`${key2}=`)).map((f) => f.slice(key2.length + 1));
  return values2.length === 1 ? values2[0] : void 0;
};
var RELEASE_OPTIONS = {
  values: ["-R", "--repo", "--discussion-category", "-n", "--notes", "-F", "--notes-file", "--target", "-t", "--title", "--notes-start-tag"],
  bools: ["-d", "--draft", "-p", "--prerelease", "--verify-tag", "--generate-notes", "--fail-on-no-commits", "--notes-from-tag", "--latest", "-y", "--yes", "--cleanup-tag", "--clobber"]
};
var releaseTag = (sub, rest) => {
  const [first, tag] = operandsOf(rest, RELEASE_OPTIONS.values, RELEASE_OPTIONS.bools) ?? [];
  return first === sub ? plainTag(tag) : void 0;
};
function tagWrite(parts, raw, fields, input, filled2) {
  if (parts[4] === "tags") return { write: true, tag: input || filled2 ? void 0 : plainTag(fieldValue(fields, "tag")) };
  if (parts.length === 5) {
    const ref = input || filled2 ? void 0 : fieldValue(fields, "ref");
    if (/^refs\/tags\//i.test(ref ?? "")) return { write: true, tag: plainTag(ref.slice("refs/tags/".length)) };
    return { write: !/^refs\/heads\/[^$`\0]*$/i.test(ref ?? "") };
  }
  if (parts[5] === "tags") return { write: true, tag: filled2 ? void 0 : plainTag(raw.slice(6).join("/")) };
  return { write: parts[5] !== "heads" || filled2 };
}
function apiCategory(request, command, allow) {
  const found = routeCategory(request, command, allow);
  return (found === "github-ready" || found === null) && filledWrite(request.method, request.endpoint) && !(request.method === "POST" && REPLY.test(request.endpoint)) && held("api-path-unread") ? "api-path-unread" : found;
}
var REPLY = /^\/?repos\/[\w.-]+\/[\w.-]+\/pulls\/\d+\/comments\/\$(?:\w+|\{\w+\})\/replies$/;
function pathParts(endpoint, fold = true) {
  const parts = (fold ? endpoint.replaceAll(FILLED, "").toLowerCase() : endpoint.replaceAll(FILLED, "")).replace(/^https?:\/\/[^/]+/, "").split(/[?#]/)[0]?.split("/").filter(Boolean).map(decoded) ?? [];
  if (parts[0] === "api" && (parts[1] === "v3" || parts[1] === "uploads")) parts.splice(0, 2);
  if (parts[0] === "repositories" && parts.length > 1) parts.splice(0, 2, "repos", "", "");
  return parts;
}
function routeCategory({ method, endpoint, fields, input, unread, own: sentText2, labelsUnread = input, bodyFiles = [] }, command, allow) {
  const parts = pathParts(endpoint);
  const item = (part) => part !== void 0 && (!/^[a-z_-]+$/.test(part) || endpoint.includes(FILLED));
  if (parts[0] === "api" && parts[1] === "graphql") parts.splice(0, 1);
  if (parts.join("/") === "graphql") {
    const own = mutationsOf(sentText2);
    const whole2 = mutationsOf(command);
    const mutation = whole2.mutation || own.mutation;
    if (mutationIn(PATTERNS["github-merge"], [sentText2, command]) && held("github-merge")) return "github-merge";
    if (approvalsHeld() && mutation && (whole2.approval || own.approval) && held("github-merge")) return "github-merge";
    if (mutationIn(PATTERNS["github-admin"], [sentText2, command]) && held("github-admin")) return "github-admin";
    const label = mutation && (whole2.label || own.label);
    if (label && held("github-owner-label")) return "github-owner-label";
    if (!allow && mutation && (whole2.removal || own.removal) && held("github-removal")) return "github-removal";
    if (!allow && mutation && (whole2.body || own.body) && held("github-body")) return "github-body";
    if (mutation && (whole2.release || own.release) && held("github-release")) return "github-release";
    if (unread && held("graphql-unread")) return "graphql-unread";
    return label && held("github-ready") ? "github-ready" : null;
  }
  if (method === "GET" || method === "HEAD") return null;
  const nameFrom = (n) => endpoint.includes(FILLED) ? FILLED : parts.slice(n).join("/");
  if (parts[0] === "repos" && parts[3] === "issues" && item(parts[4])) {
    if (parts[5] === "labels" && (method === "PUT" || method === "DELETE" && (parts.length === 6 || riskLabelIn([nameFrom(6)]))) && held("github-owner-label")) return "github-owner-label";
    if (parts.length === 5 && fields.some((f) => /^labels(\[|=|$)/.test(f)) && held("github-owner-label")) return "github-owner-label";
  }
  if (parts[0] === "repos" && parts[3] === "labels" && parts.length > 4 && riskLabelIn([nameFrom(4)]) && held("github-owner-label")) return "github-owner-label";
  const itemRef = [{ repo: `${parts[1]}/${parts[2]}`, n: /^[1-9]\d*$/.test(parts[4]) && !endpoint.includes(FILLED) ? parts[4] : null }];
  const bodyUnread = input && labelsUnread;
  const text = (body2) => bodyUnread ? {} : { texts: body2, files: bodyFiles };
  if (parts[0] === "repos" && parts[3] === "pulls" && parts.length === 5 && item(parts[4])) {
    const body2 = fields.filter((f) => f.startsWith("body=")).map((f) => f.slice("body=".length));
    if (bodyUnread || body2.length || bodyFiles.length) heldEdit({ pull: true, refs: itemRef, ...text(body2) });
  }
  if (parts[0] === "repos" && parts[3] === "issues" && parts.length <= 6) {
    const sent = fields.map((f) => {
      const at = f.indexOf("=");
      return at < 0 ? { key: f, value: "" } : { key: f.slice(0, at), value: f.slice(at + 1) };
    });
    const issue = parts.length === 5 && item(parts[4]);
    if (!allow && issue && sent.some((f) => f.key === "state_reason" && !["completed", "reopened"].includes(f.value)) && held("github-removal")) return "github-removal";
    const body2 = sent.filter((f) => f.key === "body").map((f) => f.value);
    if (issue && (bodyUnread || body2.length || bodyFiles.length) && heldEdit({ refs: itemRef, ...text(body2) }) && !allow && held("github-body")) return "github-body";
    const labels = parts.length === 4 || issue || parts[5] === "labels";
    if (labels && (labelsUnread || ownerLabel(sent.map((f) => f.value))) && held("github-owner-label")) return "github-owner-label";
    if (!allow && issue && bodyUnread && held("github-removal")) return "github-removal";
    if (labels && (labelsUnread || readyLabel(sent.map((f) => f.value))) && held("github-ready")) return "github-ready";
  }
  const path = pathOf(parts);
  const admin = routeIn(PATTERNS["github-admin"], method, path) && held("github-admin") ? "github-admin" : null;
  if (parts[0] !== "repos") return admin;
  const [first, second] = parts.slice(3);
  const renames = fields.filter((f) => f.startsWith("new_name=")).map((f) => f.slice("new_name=".length));
  if (first === "labels" && second !== void 0 && (input || ownerLabel(renames)) && held("github-owner-label")) return "github-owner-label";
  if (first === "labels" && second !== void 0 && (input || readyLabel(renames)) && held("github-ready")) return "github-ready";
  if ((routeIn(PATTERNS["github-merge"], method, path) || first === "pulls" && parts.includes("dismissals")) && held("github-merge")) return "github-merge";
  if (approvalsHeld() && routeIn(REVIEWS, method, path) && (input || fields.some((f) => /^event=/.test(f) && !/^event=(comment|request_changes)$/i.test(f))) && held("github-merge")) return "github-merge";
  if (first === "releases" && second !== "generate-notes" && held("github-release", parts.length === 4 && method === "POST" && !input ? plainTag(fieldValue(fields, "tag_name")) : void 0)) return "github-release";
  if (first === "git" && (second === "refs" || second === "tags")) {
    const { write, tag } = tagWrite(parts, pathParts(endpoint, false), fields, input, endpoint.includes(FILLED));
    if (write && held("github-release", tag)) return "github-release";
  }
  if ((first === "dispatches" || first === "actions" && second === "workflows" && parts.at(-1) === "dispatches") && held("github-dispatch")) return "github-dispatch";
  return first === "branches" && parts.includes("protection") && held("github-admin") ? "github-admin" : admin;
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
var recovers = (rest) => rest.some((a) => /^--recover(=|$)/.test(a));
var addsOwnerLabel = (sub, rest) => sub === "edit" && (ownerLabel(optionValues(rest, "", "add-label")) || riskLabelIn(optionValues(rest, "", "remove-label"))) || sub === "create" && (recovers(rest) || ownerLabel(optionValues(rest, "l", "label")));
var addedLabels = (sub, rest) => sub === "edit" ? optionValues(rest, "", "add-label") : sub === "create" ? optionValues(rest, "l", "label") : [];
var addsUnread = (sub, rest) => addedLabels(sub, rest).some(filledLabel) || sub === "create" && recovers(rest);
function issueCategory(sub, rest, allow) {
  if (addsOwnerLabel(sub, rest) && held("github-owner-label")) return "github-owner-label";
  if (!allow && held("github-removal")) {
    const removal = removalCategory(sub, rest);
    if (removal) return removal;
  }
  if (editHeld(sub, rest) && !allow && held("github-body")) return "github-body";
  return (readyLabel(addedLabels(sub, rest)) || sub === "create" && recovers(rest)) && held("github-ready") ? "github-ready" : null;
}
function removalCategory(sub, rest) {
  if (sub === "close" && (optionValues(rest, "r", "reason").some((r) => r.toLowerCase().replace(/[_-]/g, " ") !== "completed") || optionValues(rest, "", "duplicate-of").length)) return "github-removal";
  if (sub === "delete") return "github-removal";
  return null;
}
function editHeld(sub, rest, pull = false) {
  const texts = optionValues(rest, "b", "body"), files2 = optionValues(rest, "F", "body-file");
  return sub === "edit" && texts.length + files2.length > 0 && heldEdit({ pull, refs: rest, texts, files: files2 });
}
var approvesReview = (rest) => rest.some((a) => /^(--approve(=|$)|-[cr]*a)/.test(a)) || !rest.some((a) => /^(--(comment|request-changes)(=|$)|-[cr])/.test(a));
function judge({ words: words2, help: help2, rest }, command, allow) {
  const [group, sub, third] = words2;
  if (help2.has("--help") || help2.has("-h") && group !== "auth" && !(group === "repo" && sub === "edit")) return null;
  if (group === "api") return firstRefused(withOverride([ghRequest(rest)], headerMethods(rest)).map((request) => apiCategory(request, command, allow)));
  if (group === "issue") return issueCategory(sub, rest, allow);
  const matches = (id) => commandIn(PATTERNS[id], ["gh", ...words2]);
  if (matches("github-merge") && held("github-merge")) return "github-merge";
  if (group === "pr" && sub === "review" && approvalsHeld() && approvesReview(rest) && held("github-merge")) return "github-merge";
  if (group === "pr" && addsOwnerLabel(sub, rest) && held("github-owner-label")) return "github-owner-label";
  if (group === "pr") editHeld(sub, rest, true);
  if (group === "label" && sub === "edit" && ownerLabel(optionValues(rest, "n", "name")) && held("github-owner-label")) return "github-owner-label";
  if (group === "label" && ["edit", "delete"].includes(sub ?? "") && riskLabelIn([third ?? FILLED]) && held("github-owner-label")) return "github-owner-label";
  if (group === "label" && sub === "edit" && readyLabel(optionValues(rest, "n", "name")) && held("github-ready")) return "github-ready";
  if (matches("github-release") && held("github-release", releaseTag(sub, rest))) return "github-release";
  if (group === "workflow" && sub === "run" && held("github-dispatch", WORKFLOW_NAME.test(third ?? "") ? third : void 0)) return "github-dispatch";
  if (matches("github-admin") && held("github-admin")) return "github-admin";
  if ((matches("github-token") || group === "auth" && sub === "status" && rest.some((a) => token(a.split("=", 1)[0] ?? "") && !/^(-t|--show-token)=(0|f|false)$/i.test(a))) && held("github-token")) return "github-token";
  return null;
}
function ghCategory(args, command, allow) {
  return firstRefused([judge(positionals(args, false), command, allow), judge(positionals(args, true), command, allow)]);
}
var firstRefused = (found) => found.find((id) => id !== null && RULES[id].action !== "ready") ?? found.find((id) => id !== null) ?? null;
var WORKFLOW_NAME = /^[a-z0-9._-]+\.ya?ml$/;
var LISTED_RUN = /^gh +workflow +run +([A-Za-z0-9_][A-Za-z0-9._-]*) +--ref(?: +|=)([A-Za-z0-9_][A-Za-z0-9._/-]*)$/;
var ELSEWHERE = ["GH_REPO", "GH_HOST", "GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_CONFIG_COUNT", "GIT_CONFIG_PARAMETERS"];
function dispatchAllowed(command, folders, allowed, runGit, cwd = ".", env = process.env) {
  try {
    const [, file = "", ref = ""] = LISTED_RUN.exec(command.trim()) ?? [];
    if (!allowed.includes(file) || /^(head|refs|heads|tags|remotes)(\/|$)/i.test(ref) || ELSEWHERE.some((name) => env[name])) return false;
    if (!folders.every((folder2) => folder2 === void 0 || typeof folder2 === "string" && realpathSync(resolve(cwd, folder2)) === realpathSync(cwd))) return false;
    const program3 = gitProgram();
    if (!program3) return false;
    const git = (...args) => runGit(program3, cwd, args);
    if (git("remote") !== "origin") return false;
    try {
      if (git("config", "--get-regexp", "^remote\\..*\\.gh-resolved$").split("\n").some((line) => line.split(" ").slice(1).join(" ") !== "base")) return false;
    } catch (error) {
      if (error.status !== 1) return false;
    }
    const target2 = git("symbolic-ref", "refs/remotes/origin/HEAD");
    const head = target2.replace(/^refs\/remotes\/origin\//, "");
    if (head === target2 || !head || ref.toLowerCase() === head.toLowerCase()) return false;
    git("show-ref", "--verify", "--quiet", target2);
    git("show-ref", "--verify", "--quiet", `refs/remotes/origin/${ref}`);
    return git("for-each-ref", "--format=%(refname)", `refs/tags/${ref}`) === "";
  } catch {
    return false;
  }
}
var PLAIN = /^gh +issue +close [A-Za-z0-9 ._/:=+"'-]+$/;
var REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
var NUMBER = /^[1-9]\d*$/;
var PLAIN_OPTIONS = { "-R": "repo", "--repo": "repo", "-r": "reason", "--reason": "reason", "--duplicate-of": "duplicate", "-c": "comment", "--comment": "comment" };
var flat = (text) => text.replace(/\s+/g, " ").trim();
async function consented(command, calls, gh) {
  try {
    return await consentShown(command, calls, gh);
  } catch {
    return false;
  }
}
async function consentShown(command, calls, gh) {
  const unique = [...new Set(calls.map((c) => JSON.stringify(c)))];
  if (!PLAIN.test(command.trim()) || unique.length !== 1) return false;
  const words2 = JSON.parse(unique[0]).slice(3);
  const given = {};
  const numbers = [];
  for (let i = 0; i < words2.length; i++) {
    const [flag = "", inline] = (words2[i] ?? "").startsWith("--") ? (words2[i] ?? "").split(/=(.*)/s) : [words2[i] ?? ""];
    const name = PLAIN_OPTIONS[flag];
    if (name && given[name] === void 0) given[name] = inline ?? words2[++i] ?? "";
    else if (NUMBER.test(flag) && inline === void 0) numbers.push(flag);
    else return false;
  }
  const [n] = numbers;
  if (numbers.length !== 1 || !n || !REPO.test(given["repo"] ?? "")) return false;
  const view = (number) => JSON.parse(gh(["issue", "view", number, "-R", given["repo"], "--json", "labels,body,title"]));
  const issue = view(n);
  const consent = ownersRead() ? removalOkFor(given["repo"]) : null;
  if (consent !== null && issue.labels.some((l) => l.name.toLowerCase() === consent)) return true;
  const { doneItems } = await import("./JWQ275LR.mjs");
  const items = (body2) => doneItems(body2).map((item) => flat(item.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, "")));
  const canonical = given["duplicate"];
  if (!canonical || !NUMBER.test(canonical) || canonical === n || !["duplicate", void 0].includes(given["reason"]?.toLowerCase())) return false;
  const target2 = flat(view(canonical).body);
  const needed = items(issue.body);
  return (needed.length ? needed : [flat(issue.body) || flat(issue.title)]).every((item) => item !== "" && target2.includes(item));
}
var runGh = (args) => lookup(`gh ${args.join(" ")}`, () => {
  const gh = program("gh");
  if (!gh) throw new Error("gh is in no absolute folder of PATH");
  return execFileSync(gh, args, { encoding: "utf8", timeout: 1e4, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
});

// node_modules/@cedarloom/guard/src/http.mjs
var APIS = [
  { name: "gitlab", may: (_, path) => /\/api\/(?:v4|graphql)|%/i.test(path), judge: () => {
    const m = forge("gitlab");
    return { endpoint: m.gitlabEndpoint, category: m.gitlabApiCategory };
  } },
  { name: "gitea", may: (_, path) => /\/api\/v1|%/i.test(path), judge: () => {
    const m = forge("gitea");
    return { endpoint: m.giteaEndpoint, category: m.giteaApiCategory };
  } },
  { name: "azure", may: (_, path) => /\/_apis|%/i.test(path), judge: () => {
    const m = forge("azure");
    return { endpoint: m.azureEndpoint, category: m.azureApiCategory };
  } },
  { name: "linear", may: (host) => host === "api.linear.app", judge: () => {
    const m = forge("linear");
    return { endpoint: m.linearEndpoint, category: m.linearApiCategory };
  } },
  { name: "jira", may: (_, path) => /\/rest\/api|%/i.test(path), judge: () => {
    const m = forge("jira");
    return { endpoint: m.jiraEndpoint, category: m.jiraApiCategory };
  } }
];
var fieldText = (value) => typeof value === "string" ? value : Array.isArray(value) ? value.map((item) => typeof item?.name === "string" ? item.name : fieldText(item)).join(",") : JSON.stringify(value);
function body(values2) {
  const raw = values2.map((v) => v.text);
  const unread = { fields: [], input: values2.length > 0, query: null, raw };
  const [only] = values2;
  if (values2.length !== 1 || !only || only.unread || only.text.includes(FILLED)) return unread;
  let parsed;
  try {
    parsed = JSON.parse(only.text);
  } catch {
    return unread;
  }
  if (Array.isArray(parsed)) return { fields: [`labels=${fieldText(parsed)}`], input: false, query: null, raw };
  if (!parsed || typeof parsed !== "object") return unread;
  const members = Object.entries(parsed);
  const query = members.find(([key2]) => key2 === "query")?.[1];
  return { fields: members.map(([key2, value]) => `${key2}=${fieldText(value)}`), input: false, query: typeof query === "string" ? query : null, raw };
}
function withQuery(url, params) {
  if (!params.length) return url;
  const hash = url.indexOf("#");
  const [base, fragment] = hash < 0 ? [url, ""] : [url.slice(0, hash), url.slice(hash)];
  return `${base}${base.includes("?") ? "&" : "?"}${params.join("&")}${fragment}`;
}
var CURL_SHORT = new Set("AbcCdDeEFHKmoPQrtTuUwxXyYz");
var CURL_LONG = /* @__PURE__ */ new Set(["abstract-unix-socket", "alt-svc", "aws-sigv4", "cacert", "capath", "cert", "cert-type", "ciphers", "config", "connect-timeout", "connect-to", "continue-at", "cookie", "cookie-jar", "create-file-mode", "crlfile", "curves", "data", "data-ascii", "data-binary", "data-raw", "data-urlencode", "delegation", "dns-interface", "dns-ipv4-addr", "dns-ipv6-addr", "dns-servers", "doh-url", "dump-header", "egd-file", "engine", "etag-compare", "etag-save", "expect100-timeout", "form", "form-string", "ftp-account", "ftp-alternative-to-user", "ftp-method", "ftp-port", "ftp-ssl-ccc-mode", "happy-eyeballs-timeout-ms", "haproxy-clientip", "header", "hostpubmd5", "hostpubsha256", "hsts", "interface", "ipfs-gateway", "json", "keepalive-time", "key", "key-type", "krb", "libcurl", "limit-rate", "local-port", "login-options", "mail-auth", "mail-from", "mail-rcpt", "max-filesize", "max-redirs", "max-time", "netrc-file", "noproxy", "oauth2-bearer", "output", "output-dir", "parallel-max", "pass", "pinnedpubkey", "preproxy", "proto", "proto-default", "proto-redir", "proxy", "proxy-cacert", "proxy-capath", "proxy-cert", "proxy-cert-type", "proxy-ciphers", "proxy-crlfile", "proxy-header", "proxy-key", "proxy-key-type", "proxy-pass", "proxy-pinnedpubkey", "proxy-service-name", "proxy-tls13-ciphers", "proxy-tlsauthtype", "proxy-tlspassword", "proxy-tlsuser", "proxy-user", "proxy1.0", "pubkey", "quote", "random-file", "range", "rate", "referer", "request", "request-target", "resolve", "retry", "retry-delay", "retry-max-time", "sasl-authzid", "service-name", "socks4", "socks4a", "socks5", "socks5-gssapi-service", "socks5-hostname", "speed-limit", "speed-time", "stderr", "telnet-option", "tftp-blksize", "time-cond", "tls-max", "tls13-ciphers", "tlsauthtype", "tlspassword", "tlsuser", "trace", "trace-ascii", "trace-config", "unix-socket", "upload-file", "url", "url-query", "user", "user-agent", "variable", "write-out"]);
var CURL_SHORT_LONG = { X: "request", d: "data", F: "form", T: "upload-file", G: "get", I: "head", H: "header", K: "config", ":": "next" };
var CURL_FILE_DATA = /* @__PURE__ */ new Set(["data", "data-ascii", "data-binary", "json"]);
var CURL_RAW_DATA = /* @__PURE__ */ new Set(["data-raw"]);
var CURL_UNREAD_DATA = /* @__PURE__ */ new Set(["data-urlencode", "form", "form-string"]);
var NEW_SET = () => ({ method: "", overrides: [], urls: [], data: [], files: [], query: [], unreadQuery: false, target: "", head: false, get: false });
function curl(args) {
  const out = [];
  let config = false;
  let set = NEW_SET();
  const finish = () => {
    const { method, overrides, urls, data, files: files2, query, unreadQuery, target: target2, head, get } = set;
    const verb = method || (files2.length ? "PUT" : head ? "HEAD" : get ? "GET" : data.length ? "POST" : "GET");
    const read3 = get && !method ? body([]) : files2.length ? { ...body(data), input: true } : body(data);
    const sent = unreadQuery ? { ...read3, input: true } : read3;
    for (const url of urls) {
      const origin = /^(?:[A-Za-z][A-Za-z0-9+.-]*:\/\/)?[^/?#]*/.exec(url)?.[0] ?? "";
      const named3 = url.endsWith("/") ? files2.filter((f) => f !== "-").map((f) => url + (f.split("/").pop() ?? "")) : [];
      for (const each of [url, ...named3]) out.push(...withOverride([{ method: verb, url: withQuery(each, query), ...sent }], overrides));
      if (target2) out.push(...withOverride([{ method: verb, url: origin + (target2.startsWith("/") ? target2 : `/${target2}`), ...read3 }], overrides));
    }
    set = NEW_SET();
  };
  const take = (name, value, expanded = false) => {
    if (name === "request") set.method = value.toUpperCase();
    else if (name === "config") config = true;
    else if (name === "header") set.overrides.push(...value.startsWith("@") ? ["$"] : [methodOverride(value) ?? []].flat());
    else if (name === "url") set.urls.push(value);
    else if (name === "request-target") set.target = value;
    else if (name === "upload-file") set.files.push(value);
    else if (name === "url-query") {
      const at = value.indexOf("=");
      if (expanded || value.includes(FILLED) || /^\+?[^=]*@/.test(value)) set.unreadQuery = true;
      else if (value.startsWith("+")) set.query.push(value.slice(1));
      else set.query.push(at < 0 ? encodeURIComponent(value) : at === 0 ? encodeURIComponent(value.slice(1)) : `${value.slice(0, at)}=${encodeURIComponent(value.slice(at + 1))}`);
    } else if (CURL_FILE_DATA.has(name)) set.data.push({ text: value, unread: expanded || value.startsWith("@") });
    else if (CURL_RAW_DATA.has(name)) set.data.push({ text: value, unread: expanded });
    else if (CURL_UNREAD_DATA.has(name)) set.data.push({ text: value, unread: true });
  };
  const flag = (name) => {
    if (name === "next") finish();
    else if (name === "head") set.head = true;
    else if (name === "get") set.get = true;
  };
  let options = true;
  for (let i = 0; i < args.length; i++) {
    const a = args[i] ?? "";
    if (options && a === "--") options = false;
    else if (options && a.startsWith("--")) {
      const eq = a.indexOf("=");
      const written = (eq < 0 ? a : a.slice(0, eq)).slice(2);
      const expanded = written.startsWith("expand-");
      const name = expanded ? written.slice(7) : written;
      if (CURL_LONG.has(name) || expanded) take(name, eq < 0 ? args[++i] ?? "" : a.slice(eq + 1), expanded);
      else flag(name);
    } else if (options && a.startsWith("-") && a.length > 1) {
      for (let k = 1; k < a.length; k++) {
        const letter = a[k];
        const name = CURL_SHORT_LONG[letter] ?? letter;
        if (CURL_SHORT.has(letter)) {
          take(name, k + 1 < a.length ? a.slice(k + 1) : args[++i] ?? "");
          break;
        }
        flag(name);
      }
    } else set.urls.push(a);
  }
  finish();
  return { requests: out, config };
}
var WGET_SHORT = new Set("oaeiBtOTwQPlARDIXU");
var WGET_LONG = /* @__PURE__ */ new Set(["output-file", "append-output", "execute", "input-file", "base", "config", "bind-address", "bind-dns-address", "dns-servers", "tries", "output-document", "backups", "wait", "waitretry", "timeout", "dns-timeout", "connect-timeout", "read-timeout", "limit-rate", "quota", "directory-prefix", "cut-dirs", "default-page", "http-user", "http-password", "user", "password", "header", "max-redirect", "proxy-user", "proxy-password", "referer", "save-cookies", "load-cookies", "post-data", "post-file", "method", "body-data", "body-file", "user-agent", "secure-protocol", "certificate", "certificate-type", "private-key", "private-key-type", "ca-certificate", "ca-directory", "crl-file", "pinnedpubkey", "random-file", "egd-file", "ciphers", "hsts-file", "ftp-user", "ftp-password", "level", "accept", "reject", "accept-regex", "reject-regex", "regex-type", "domains", "exclude-domains", "follow-tags", "ignore-tags", "include-directories", "exclude-directories", "local-encoding", "remote-encoding", "restrict-file-names", "prefer-family", "report-speed", "progress", "compression", "start-pos", "retry-on-http-error", "warc-file", "warc-header", "warc-max-size", "warc-dedup", "warc-tempdir"]);
var REQUEST_OPTIONS = ["method", "post-data", "post-file", "body-data", "body-file", "execute", "header", "config"];
var wgetName = (name) => WGET_LONG.has(name) ? name : REQUEST_OPTIONS.find((o) => o.startsWith(name)) ?? name;
function wget(args) {
  let method = "";
  const overrides = [];
  let config = false;
  const urls = [];
  const data = [];
  const take = (name, value) => {
    if (name === "method") method = value.toUpperCase();
    else if (name === "config") config = true;
    else if (name === "header") overrides.push(...[methodOverride(value) ?? []].flat());
    else if (name === "post-data" || name === "body-data") data.push({ text: value, unread: false });
    else if (name === "post-file" || name === "body-file") data.push({ text: value, unread: true });
    else if (name === "execute") {
      const at = value.indexOf("=");
      const command = value.slice(0, at < 0 ? value.length : at).trim().toLowerCase().replace(/[_-]/g, "");
      const named3 = { method: "method", postdata: "post-data", postfile: "post-file", bodydata: "body-data", bodyfile: "body-file", header: "header" }[command];
      if (named3 && at >= 0) take(named3, value.slice(at + 1).trim());
    }
  };
  let options = true;
  for (let i = 0; i < args.length; i++) {
    const a = args[i] ?? "";
    if (options && a === "--") options = false;
    else if (options && a.startsWith("--")) {
      const eq = a.indexOf("=");
      const name = wgetName((eq < 0 ? a : a.slice(0, eq)).slice(2));
      if (eq >= 0) take(name, a.slice(eq + 1));
      else if (WGET_LONG.has(name)) take(name, args[++i] ?? "");
    } else if (options && a.startsWith("-") && a.length > 1) {
      for (let k = 1; k < a.length; k++) {
        if (!WGET_SHORT.has(a[k])) continue;
        const value = k + 1 < a.length ? a.slice(k + 1) : args[++i] ?? "";
        if (a[k] === "e") take("execute", value);
        break;
      }
    } else urls.push(a);
  }
  const verb = method || (data.length ? "POST" : "GET");
  return { requests: withOverride(urls.map((url) => ({ method: verb, url, ...body(data) })), overrides), config };
}
var HTTPIE_SHORT = new Set("aAopPs");
var HTTPIE_LONG = /* @__PURE__ */ new Set(["auth", "auth-type", "output", "print", "history-print", "style", "session", "session-read-only", "verify", "cert", "cert-key", "cert-key-pass", "timeout", "max-redirects", "max-headers", "proxy", "pretty", "format-options", "response-charset", "response-mime", "raw", "boundary", "ssl", "ciphers", "default-scheme"]);
var SEPARATORS = [":=@", "=@", ":=", "==", "=", "@", ":", ";"];
function httpie(args) {
  const words2 = [];
  const raw = [];
  let ignoreStdin = false;
  let options = true;
  for (let i = 0; i < args.length; i++) {
    const a = args[i] ?? "";
    if (options && a === "--") options = false;
    else if (options && a.startsWith("--")) {
      const eq = a.indexOf("=");
      const name = (eq < 0 ? a : a.slice(0, eq)).slice(2);
      const value = eq >= 0 ? a.slice(eq + 1) : HTTPIE_LONG.has(name) ? args[++i] ?? "" : void 0;
      if (name === "raw" && value !== void 0) raw.push({ text: value, unread: false });
      if (name === "ignore-stdin") ignoreStdin = true;
    } else if (options && a.startsWith("-") && a.length > 1) {
      for (let k = 1; k < a.length; k++) {
        if (a[k] === "I") ignoreStdin = true;
        if (HTTPIE_SHORT.has(a[k])) {
          if (k + 1 === a.length) i++;
          break;
        }
      }
    } else words2.push(a);
  }
  const named3 = words2.length > 1 && /^[A-Za-z]+$/.test(words2[0] ?? "");
  const [url, ...items] = named3 ? words2.slice(1) : words2;
  if (url === void 0) return { requests: [], config: false };
  const fields = [];
  const params = new URLSearchParams();
  const sentItems = [];
  let query = null;
  let data = raw.length > 0;
  let input = false;
  let unreadQuery = false;
  const overrides = [];
  for (const item of items) {
    const at = Math.min(...[":", "=", "@", ";"].map((c) => item.indexOf(c)).filter((n) => n >= 0));
    const separator = SEPARATORS.find((s) => item.startsWith(s, at));
    if (separator === ":") overrides.push(...[methodOverride(item) ?? []].flat());
    if (!Number.isFinite(at) || !separator || [":", ";"].includes(separator)) continue;
    const key2 = item.slice(0, at);
    const value = item.slice(at + separator.length);
    if (separator === "==") {
      if (value.includes(FILLED)) unreadQuery = true;
      params.append(key2, value);
      continue;
    }
    data = true;
    sentItems.push(item);
    if (separator === "=") {
      fields.push(`${key2}=${value}`);
      if (key2 === "query" && !value.includes(FILLED)) query = value;
    } else if (separator === ":=") {
      try {
        const parsed = JSON.parse(value);
        fields.push(`${key2}=${fieldText(parsed)}`);
        if (key2 === "query" && typeof parsed === "string" && !value.includes(FILLED)) query = parsed;
      } catch {
        input = true;
      }
    } else input = true;
  }
  const stdin = !data && !ignoreStdin;
  const method = named3 ? words2[0].toUpperCase() : data || stdin ? "POST" : "GET";
  const sent = raw.length ? body(raw) : { fields, input: input || stdin, query, raw: sentItems };
  const added = params.toString();
  return { requests: withOverride([{ method, url: withQuery(url, added ? [added] : []), ...sent, input: sent.input || unreadQuery }], overrides), config: false };
}
function azRest(args) {
  const { azOption } = forge("azure");
  const last = (long, short = "") => azOption(args, long, short).flat().at(-1);
  const url = last("url", "u") ?? last("uri");
  if (url === void 0) return [];
  const text = last("body", "b");
  const headers = azOption(args, "headers").flat().flatMap((h) => {
    if (h.startsWith("@")) return ["X-HTTP-Method-Override: $"];
    try {
      const parsed = JSON.parse(h);
      if (parsed && typeof parsed === "object") return Object.entries(parsed).map(([k, v]) => `${k}: ${String(v)}`);
    } catch {
    }
    return [h.replace("=", ": ")];
  });
  const overrides = headers.map(methodOverride).filter((m) => m !== null);
  const method = (last("method", "m") ?? (text === void 0 ? "GET" : "POST")).toUpperCase();
  const params = [...azOption(args, "uri-parameters"), ...azOption(args, "url-parameters")].flat();
  return withOverride([{ method, url: withQuery(url, params), ...body(text === void 0 ? [] : [{ text, unread: text.startsWith("@") }]) }], overrides);
}
var CLIENTS = { curl, wget, http: httpie, https: httpie };
var CONFIG_VARIABLES = { curl: /\bCURL_HOME\b|(?:^|[\s;&|(])(?:export\s+)?(?:XDG_CONFIG_HOME|HOME)\+?=/, wget: /\bWGETRC\b|(?:^|[\s;&|(])(?:export\s+)?HOME\+?=/ };
function target(url) {
  try {
    const parsed = new URL(/^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(url) ? url : `http://${url}`);
    return { host: parsed.hostname.toLowerCase().replace(/\.$/, ""), path: parsed.pathname.replace(/\/{2,}/g, "/"), query: parsed.search };
  } catch {
    return null;
  }
}
var parsedCall = (program3, args) => CLIENTS[program3]?.(args) ?? { requests: [], config: false };
function httpCategory(program3, args, command, allow) {
  const parsed = parsedCall(program3, args);
  if ((parsed.config || CONFIG_VARIABLES[program3]?.test(command)) && held("shell-unread")) return "shell-unread";
  return judged(parsed.requests, command, allow);
}
function azRestCategory(args, command, allow) {
  const { words: words2, rest } = positionals(args, false);
  return words2[0] === "rest" ? judged(azRest(rest), command, allow) : null;
}
function judged(requests, command, allow) {
  let ready = null;
  for (const request of requests) {
    const origin = /^(?:[A-Za-z][A-Za-z0-9+.-]*:\/\/)?[^/?#]*/.exec(request.url)?.[0] ?? "";
    if (/[$`]/.test(origin) || origin.includes(FILLED)) {
      if (filledWrite(request.method, request.url) && held("api-path-unread")) return "api-path-unread";
      continue;
    }
    const at = target(request.url);
    if (!at) continue;
    const github = githubEndpoint(at.host, at.path);
    const claims = github !== null ? [{ endpoint: github, category: apiCategory }] : APIS.filter((api2) => api2.may(at.host, at.path)).flatMap((api2) => {
      const { endpoint, category } = api2.judge();
      const found = endpoint(at.host, at.path, at.query);
      return found === null ? [] : [{ endpoint: found, category }];
    });
    for (const { endpoint, category } of claims) {
      if ((/[$`]/.test(request.method) || request.method.includes(FILLED)) && held("api-path-unread")) return "api-path-unread";
      const unread = request.input || request.url.includes(FILLED) || request.raw.length > 0 && request.query === null;
      const found = category({ method: request.method, endpoint, fields: request.fields, input: request.input, unread, own: [request.query ?? "", ...request.raw].join(" "), query: request.query }, command, allow);
      if (found && RULES[found].action === "ready") ready = found;
      else if (found) return found;
      if (filledWrite(request.method, request.url) && held("api-path-unread")) return "api-path-unread";
    }
  }
  return ready;
}
function forgesOf(program3, args) {
  const { words: words2, rest } = program3 === "az" ? positionals(args, false) : { words: [], rest: [] };
  const requests = words2[0] === "rest" ? azRest(rest) : parsedCall(program3, args).requests;
  const urls = requests.flatMap((request) => target(request.url) ?? []).filter((at) => githubEndpoint(at.host, at.path) === null);
  return APIS.filter(({ may }) => urls.some((at) => may(at.host, at.path))).map(({ name }) => name);
}

// node_modules/@cedarloom/guard/src/action-log.mjs
var SUB = /^[a-z][a-z0-9-]*$/;
var GIT_VALUES2 = /* @__PURE__ */ new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--config-env"]);
var CONTAINER_VALUES = /* @__PURE__ */ new Set(["-H", "--host", "--context", "-c", "--config", "-l", "--log-level", "-f", "--file", "-p", "--project-name", "--profile", "--env-file", "--project-directory"]);
var KUBE_VALUES = /* @__PURE__ */ new Set(["-n", "--namespace", "--context", "--kube-context", "--kubeconfig"]);
var TRACKER_VALUES = /* @__PURE__ */ new Set(["-R", "--repo", "--hostname", "-r", "--login", "-l", "--remote", "-H", "--host", "--org", "--organization", "--project", "-p", "--subscription"]);
var VALUES = { git: GIT_VALUES2, ...Object.fromEntries(["gh", "glab", "tea", "fj", "gt", "az", "acli"].map((n) => [n, TRACKER_VALUES])), kubectl: KUBE_VALUES, helm: KUBE_VALUES, ...Object.fromEntries(["docker", "podman", "colima", "limactl", "multipass", "vagrant"].map((n) => [n, CONTAINER_VALUES])) };
function lead(name, args) {
  const values2 = VALUES[name] ?? /* @__PURE__ */ new Set();
  const out = [];
  for (let i = 0; i < args.length; i++) {
    const word = args[i];
    if (word.startsWith("-")) {
      if (values2.has(word)) i++;
    } else if (SUB.test(word)) out.push(word);
    else break;
  }
  return out;
}
function operands(args, sub, values2 = /* @__PURE__ */ new Set()) {
  const out = [];
  for (let i = args.indexOf(sub) + 1; i < args.length; i++) {
    if (values2.has(args[i])) i++;
    else if (!args[i].startsWith("-")) out.push(args[i]);
  }
  return out;
}
var has = (args, ...options) => args.some((w) => options.some((o) => w === o || w.startsWith(`${o}=`)));
var valueOf = (args, ...options) => {
  for (let i = 0; i < args.length; i++) for (const o of options) {
    if (args[i] === o) return args[i + 1] ?? "";
    if (args[i].startsWith(`${o}=`)) return args[i].slice(o.length + 1);
  }
  return void 0;
};
var endpointAction = (url) => /\/merges?(\?|$)/.test(url) ? "merge" : /\/dispatches(\?|$)/.test(url) ? "dispatch" : /\/releases(\/|\?|$)|\/(git\/refs\/)?tags(\/|\?|$)/.test(url) ? "release" : "unclassified";
function api(args) {
  const method = (valueOf(args, "-X", "--method") ?? (has(args, "-f", "-F", "--field", "--raw-field", "--input") ? "POST" : "GET")).toUpperCase();
  const endpoint = args.find((w) => !w.startsWith("-") && w !== "api" && /\/|^graphql$/.test(w)) ?? "";
  if (endpoint === "graphql") return args.some((w) => /\bmutation\b/.test(w)) ? "unclassified" : null;
  return ["GET", "HEAD"].includes(method) ? null : endpointAction(endpoint);
}
var VERBS = /* @__PURE__ */ new Set(["trigger", "run-trig", "create", "new", "edit", "update", "comment", "note", "close", "reopen", "delete", "remove", "merge", "review", "approve", "ready", "lock", "unlock", "transfer", "pin", "unpin", "transition", "assign", "set", "rename", "archive", "unarchive", "fork", "upload", "run", "rerun", "cancel", "enable", "disable", "add", "sync", "develop"]);
var TRACKERS = /* @__PURE__ */ new Set(["gh", "glab", "tea", "fj", "gt", "az", "acli"]);
var CONTAINERS = /* @__PURE__ */ new Set(["docker", "podman", "colima", "limactl", "multipass", "vagrant"]);
var MANAGED = /* @__PURE__ */ new Set(["compose", "container", "image", "volume", "network", "system", "machine", "buildx", "context"]);
var READS = /* @__PURE__ */ new Set(["ps", "images", "inspect", "logs", "version", "info", "stats", "top", "events", "history", "port", "diff", "search", "ls", "list", "status", "config", "df", "help"]);
var INSTALLS = { npm: ["install", "i", "add"], pnpm: ["install", "i", "add"], yarn: ["add", "install"], bun: ["add", "install", "i"], pip: ["install"], pip3: ["install"], cargo: ["add", "install"], go: ["get", "install"], gem: ["install"], brew: ["install"] };
var PUBLISH = /* @__PURE__ */ new Set(["npm", "pnpm", "yarn", "bun", "cargo"]);
var PIP_FILES = /* @__PURE__ */ new Set(["-r", "--requirement", "-e", "--editable", "-c", "--constraint"]);
function table(name, args) {
  if (TRACKERS.has(name)) {
    const words2 = lead(name, args);
    if ((name === "gh" || name === "glab") && words2[0] === "api") {
      const found = api(args);
      return found === null ? null : [found, ["api"]];
    }
    const at = words2.findIndex((w, i) => i >= (name === "tea" ? 0 : 1) && i < (name === "az" || name === "acli" ? 3 : 2) && VERBS.has(w));
    if (at < 0) return null;
    const verb = words2[at], noun = words2[at - 1] ?? "", kind2 = words2.slice(0, at + 1);
    if (verb === "merge") return ["merge", kind2];
    if (/^releases?$/.test(noun)) return ["release", kind2];
    if (/^(workflow|ci|schedule|pipelines?)$/.test(noun) && ["run", "run-trig", "trigger"].includes(verb)) return ["dispatch", kind2];
    return ["unclassified", kind2];
  }
  if (name === "git") {
    const words2 = lead(name, args);
    const sub = words2[0] ?? "", rest = args.slice(args.indexOf(sub) + 1), kind2 = [sub];
    if (sub === "push") return [has(rest, "--tags", "--follow-tags") || rest.some((w) => /^[+:]?refs\/tags\//.test(w)) ? "release" : "unclassified", kind2];
    if (sub === "tag") return has(rest, "-d", "--delete") || !has(rest, "-l", "--list", "-n", "--contains", "--no-contains", "--points-at", "--merged", "--no-merged", "-v", "--verify") && rest.some((w) => !w.startsWith("-")) ? ["release", kind2] : null;
    if (sub === "branch") return has(rest, "-d", "-D", "--delete", "-m", "-M", "--move", "-c", "-C", "--copy") ? ["unclassified", kind2] : null;
    if (sub === "send-email") return ["unclassified", kind2];
    if (sub === "config" && has(rest, "--global", "--system")) {
      const reads3 = ["get", "list", "get-all", "get-regexp"].includes(words2[1] ?? "") || has(rest, "--get", "--get-all", "--get-regexp", "-l", "--list");
      const writes = ["set", "unset", "rename-section", "remove-section", "edit"].includes(words2[1] ?? "") || has(rest, "--unset", "--unset-all", "--add", "--replace-all", "--rename-section", "--remove-section", "-e", "--edit");
      return writes || !reads3 && rest.filter((w) => !w.startsWith("-")).length >= 2 ? ["configEdits", kind2] : null;
    }
    return null;
  }
  if (name === "cedarloom") {
    const words2 = lead(name, args);
    if (words2[0] === "config" && ["set", "migrate"].includes(words2[1] ?? "")) return ["configEdits", ["config", words2[1]]];
    if (words2[0] === "update" && has(args, "--migrate-config")) return ["configEdits", ["update"]];
    if (words2[0] === "merge") return [["on", "off"].includes(words2[1] ?? "") ? "configEdits" : "merge", ["merge"]];
    return null;
  }
  if (name === "python" || name === "python3") {
    const found = args[0] === "-m" && /^pip3?$/.test(args[1] ?? "") ? table("pip", args.slice(2)) : null;
    return found && [found[0], ["-m", "pip", ...found[1]]];
  }
  if (name === "uv") {
    const words2 = lead(name, args);
    if (words2[0] === "pip" && words2[1] === "install") return table("pip", args.slice(args.indexOf("pip") + 1)) && ["dependencies", ["pip", "install"]];
    return words2[0] === "add" ? ["dependencies", ["add"]] : null;
  }
  if (INSTALLS[name]) {
    const sub = lead(name, args)[0] ?? "";
    if (PUBLISH.has(name) && sub === "publish") return ["unclassified", [sub]];
    return INSTALLS[name].includes(sub) && operands(args, sub, PIP_FILES).length ? ["dependencies", [sub]] : null;
  }
  if (CONTAINERS.has(name)) {
    const words2 = lead(name, args);
    const kind2 = words2.slice(0, MANAGED.has(words2[0] ?? "") ? 2 : 1);
    const verb = kind2[kind2.length - 1];
    return verb === void 0 || READS.has(verb) || kind2.length === 1 && MANAGED.has(verb) ? null : ["unclassified", kind2];
  }
  if (name === "kubectl" || name === "helm") {
    const [sub = ""] = lead(name, args);
    return (name === "kubectl" ? ["apply", "delete", "run", "exec", "create", "patch", "replace", "scale"] : ["install", "upgrade", "uninstall", "delete", "rollback"]).includes(sub) ? ["unclassified", [sub]] : null;
  }
  if (name === "sendmail") return ["unclassified", []];
  if (name === "mail" || name === "mailx") return args.some((w) => !w.startsWith("-")) ? ["unclassified", []] : null;
  if (CLIENTS[name]) {
    const writes = CLIENTS[name](args).requests.filter((r) => !["GET", "HEAD", "OPTIONS"].includes(r.method));
    return writes.length ? [writes.map((r) => endpointAction(r.url)).find((a) => a !== "unclassified") ?? "unclassified", []] : null;
  }
  return null;
}
var covers = (id) => RULES[id].action ?? (id.endsWith("-merge") ? "merge" : id.endsWith("-owner-label") ? "ownerLabels" : id === "cedarloom-owner-settings" || id === "guard-settings" ? "configEdits" : void 0);
var refusalAction = (id) => (isOwn(id) ? void 0 : covers(id)) ?? "other";
function actionOf(words2, rule = null) {
  const name = program2(words2[0] ?? "");
  const args = words2.slice(1);
  const found = table(name, args);
  const action = found && found[0] !== "unclassified" ? found[0] : rule !== null && covers(rule) || found?.[0] || (rule === null ? null : "unclassified");
  return action === null ? null : { kind: [name, ...found?.[1] ?? lead(name, args).slice(0, 2)].join(" "), action };
}
var shapeOf = (command, kind2) => {
  const [program22 = "", ...rest] = kind2.split(" ");
  const subs = rest.filter((w) => !w.startsWith("-"));
  const option = (w) => w.startsWith("--") ? w.replace(/=.*/s, "=\u2026") : w.length > 2 ? `${w.slice(0, 2)}\u2026` : w;
  const words2 = command.split(" ").slice(1).map((w) => w.startsWith("-") ? option(w) : w === subs[0] ? subs.shift() : "\u2026");
  return [program22, ...words2].join(" ").replace(/…( …)+/g, "\u2026");
};
function callKind(words2) {
  const name = program2(words2[0] ?? ""), args = words2.slice(1), values2 = VALUES[name];
  const unknown = args.findIndex((w) => w.startsWith("-") && !values2?.has(w));
  return [/^[\w.-]+$/.test(name) ? name : "\u2026", ...values2 ? lead(name, unknown < 0 ? args : args.slice(0, unknown)).slice(0, 2) : []].join(" ");
}
var callShape = (words2) => shapeOf(words2.map((w) => w.split(/\s/, 1)[0]).join(" "), callKind(words2));
var SECRET_KINDS = /^(gh (secret|variable) set|glab variable (set|update)|(tea|fj|gt) (secrets?|variables?) (set|add|create)|az keyvault secret set|(docker|podman) login)$/;
var watcherDir = (env) => join(stateFolder(env), "watcher");
var privateDir = (env) => {
  const dir = watcherDir(env);
  mkdirSync(dir, { recursive: true, mode: 448 });
  return dir;
};
var lineOf = (at, e, caller) => `${JSON.stringify({ at, action: e.action, kind: e.kind, refused: e.refused, ...e.rule ? { rule: e.rule, answer: e.answer, layer: e.layer } : {}, ...caller, command: redact(SECRET_KINDS.test(e.kind) ? shapeOf(e.command, e.kind) : e.command).slice(0, 500) })}
`;
var append = (day, lines2, env) => appendFileSync(join(privateDir(env), `actions-${day}.jsonl`), lines2, { mode: 384 });
function logActions(entries, caller, env = process.env) {
  if (!entries.length) return;
  const at = (/* @__PURE__ */ new Date()).toISOString();
  try {
    append(at.slice(0, 10), entries.map((e) => lineOf(at, e, caller)).join(""), env);
  } catch {
  }
}
function workerNames({ agent, session: session2, repo, job, flow, tracker, key: key2, issue, pr }) {
  const task = issue !== void 0 ? `${tracker ?? repo}${key2 ? "-" : "#"}${issue}` : pr === void 0 ? void 0 : `${repo}#${pr}`;
  return Object.fromEntries(Object.entries({ agent, session: session2?.id, repo, job, run: flow?.run, step: flow?.step, task }).filter(([, name]) => name !== void 0));
}
var real = (path) => {
  try {
    return realpathSync2(path);
  } catch {
    return path;
  }
};
function workerAt(folder2, env) {
  try {
    const at = real(folder2) + sep;
    const job = JSON.parse(readFileSync(join(watcherDir(env), "jobs.json"), "utf8")).findLast((j) => !j.handled && [j.worktree, j.temp].some((own) => own && at.startsWith(real(own) + sep)));
    return job && workerNames(job);
  } catch {
    return void 0;
  }
}
var LOGGED = /* @__PURE__ */ new Set([...ACTIONS, "ownerLabels", "unclassified", "other"]);
var MOST = 16 << 20;

// node_modules/@cedarloom/providers/src/session/dispatched.mjs
var dispatchedWorker = (env) => env["ORCA_STRUCTURED_SESSION"] === "1" && Boolean(env["ORCA_TERMINAL_HANDLE"]?.startsWith("structworker_"));

// node_modules/@cedarloom/guard/src/window-file.mjs
import { readFileSync as readFileSync2 } from "node:fs";
import { join as join2 } from "node:path";
var SESSION = "session";
var windowDir = ({ process: process2 }, env) => {
  const data = process2 && env[process2.data];
  return data ? join2(data, "ask") : null;
};
var processId = (host, env) => (host.process && env[host.process.id]) ?? String(process.ppid);
var windowFile = (host, env) => {
  const dir = windowDir(host, env);
  return dir && join2(dir, `${processId(host, env)}.json`);
};
var startsAway = (value) => value === "away";
var read = (path) => {
  try {
    return { window: JSON.parse(readFileSync2(path ?? "", "utf8")) };
  } catch (error) {
    return { error };
  }
};
function awayEnd(path, now, start = "here") {
  const { window, error } = read(path);
  if (error) return error.code === "ENOENT" && !startsAway(start) ? null : Infinity;
  if (window?.here === true && Object.keys(window).length === 1) return null;
  const until = window?.awayUntil;
  if (until === SESSION) return Infinity;
  const end = typeof until === "string" ? Date.parse(until) : NaN;
  if (Number.isNaN(end) || new Date(end).toISOString() !== until) return Infinity;
  return end > now ? end : null;
}
var machineDir = (env) => join2(stateFolder(env), "away");
var machineFile = (env) => join2(machineDir(env), "all.json");
var machineEnd = (now, env) => awayEnd(machineFile(env), now);

// node_modules/@cedarloom/guard/src/attended.mjs
function unattendedStart(agent, env) {
  const { name, process: process2 } = HOSTS[agent];
  if (!process2) return null;
  const entrypoint = env[process2.entrypoint];
  if (!entrypoint) return `${process2.entrypoint} is unset, which no ${name} session leaves`;
  if (/^sdk-/i.test(entrypoint)) return `the session runs headless or under an Agent SDK (${process2.entrypoint} starts with sdk-)`;
  if (dispatchedWorker(env)) return "the session is a dispatched worker, which no person answers in";
  return null;
}
var PROMPTED = /* @__PURE__ */ new Set(["default", "acceptEdits"]);
function unasked2(agent, mode, env, { start, away }) {
  const [name, host] = Object.entries(HOSTS).find(([name2]) => name2 === agent) ?? [];
  if (!name || !host?.hooks.asks) return `${host?.name ?? "this agent"} puts no question of a hook to the user`;
  if (!PROMPTED.has(mode)) return "the session runs in another permission mode than default and acceptEdits";
  const why = env["CEDARLOOM_WORKER"] ? "the session is a worker of CedarLoom" : unattendedStart(name, env);
  if (why) return why;
  const now = Date.now();
  return away && (awayEnd(windowFile(host, env), now, start) !== null || machineEnd(now, env) !== null) ? "the user is away" : null;
}

// node_modules/@cedarloom/guard/src/comment.mjs
import { closeSync as closeSync2, constants as constants2, fstatSync as fstatSync2, openSync as openSync2, readFileSync as readFileSync3 } from "node:fs";
import { resolve as resolve2 } from "node:path";
var ENDPOINT = /\/(?:comments?|notes|discussions|threads|reviews)(?:\/[\w-]+)?(?:\/(?:replies|notes|comments|events))?\/?(?:\?|$)/i;
var MUTATIONS = /\b(?:add(?:Comment|DiscussionComment|PullRequestReview\w*)|submitPullRequestReview|update(?:IssueComment|PullRequestReview(?:Comment)?)|(?:comment|note)(?:Create|Update)|(?:create|update)Note|createDiffNote|createDiscussion)\b/;
var FIELD = /(?:^|[^\w-])(?:body|content|text)\\?["']?\s*:?[:=]|^--input\b|=?@/;
var TEXT = /^(?:-[acerw]*[bFm]|--(?:body|body-file|message)(?:=|$))/;
var CLOSING = /^(?:-d?[cw]|--(?:comment|with-msg)(?:=|$))/;
function posts(words2) {
  const kind2 = actionOf(words2)?.kind;
  if (kind2 === void 0) return false;
  const has2 = (option) => words2.some((w) => option.test(w));
  if (/^(?:tea|fj) .*\bcomment$/.test(kind2)) return true;
  if (/ (?:comment|note|review)$/.test(kind2)) return has2(TEXT);
  if (/ (?:close|reopen)$/.test(kind2)) return has2(CLOSING);
  if (/ update$/.test(kind2)) return has2(/^--discussion(?:=|$)/);
  if (/ (?:create|edit|new)$/.test(kind2)) return false;
  return has2(FIELD) && !has2(/^DELETE$/i) && (has2(ENDPOINT) || has2(MUTATIONS));
}
function carries(text) {
  if (byAgent(text)) return true;
  try {
    const strings = (v) => typeof v === "string" ? [v] : v !== null && typeof v === "object" ? Object.values(v).flatMap(strings) : [];
    return strings(JSON.parse(text)).some(byAgent);
  } catch {
    return false;
  }
}
var files = (words2) => words2.flatMap((w, i) => /^(?:-[acerw]*F|--(?:body-file|input))$/.test(words2[i - 1] ?? "") && !w.includes("=") ? [w] : [/^--(?:body-file|input)=(.+)$/s.exec(w)?.[1] ?? /^(?:-d|(?:--?[\w-]+=)?[\w.[\]-]+=)?@(.+)$/s.exec(w)?.[1] ?? /^-[acerw]*F([^=]+)$/s.exec(w)?.[1] ?? []].flat());
function fileText(name, folder2) {
  try {
    const fd = openSync2(resolve2(folder2, name), constants2.O_RDONLY | constants2.O_NONBLOCK);
    try {
      const file = fstatSync2(fd);
      return file.isFile() && file.size <= 1 << 20 ? readFileSync3(fd, "utf8") : "";
    } finally {
      closeSync2(fd);
    }
  } catch {
    return "";
  }
}
var LINES = new RegExp(`^[ \\t]*${AGENT_LINE}[ \\t]*(?=["'\\r\\n]|$)`, "gm");
var QUOTED = new RegExp(`(?:\\\\n|")${AGENT_LINE}(?:\\\\n|\\\\?")`, "g");
var lines = (text, request) => [...text.matchAll(LINES), ...request ? text.matchAll(QUOTED) : []].length;
var isRequest = (words2) => words2[1] === "api" || !/^(?:gh|glab|gt|tea|fj|az|acli)$/.test(program2(words2[0] ?? ""));
function named(repo) {
  const parts = /^(?:https:\/\/[^/]+\/)?([\w.-]+(?:\/[\w.-]+)+)$/.exec(repo ?? "")?.[1]?.replace(/\.git$/, "").split("/") ?? [];
  return parts.slice(1).map((_, i) => parts.slice(i).join("/"));
}
function repoOf(words2) {
  const flag = /^(?:tea|fj)$/.test(program2(words2[0] ?? "")) ? /^(?:-[rR]|--repo)$/ : /^(?:-R|--repo)$/;
  for (const [i, w] of words2.entries()) {
    const [, repo] = /^(?:https:\/\/[^/]+)?\/?(?:api\/v\d\/)?repos\/([\w.-]+\/[\w.-]+)\//.exec(w) ?? /^https:\/\/[^/]+\/([\w.-]+(?:\/[\w.-]+)+?)\/(?:-\/)?(?:issues|work_items|pull|pulls|merge_requests)\/\d/.exec(w) ?? /^(?:https:\/\/[^/]+\/)?\/?(?:api\/v4\/)?projects\/([\w.-]+(?:%2F[\w.-]+)+)\//i.exec(w) ?? [];
    const option = named(flag.test(w) ? words2[i + 1] : /^(?:-R|--repo=)(.+)$/.exec(w)?.[1]);
    const found = option.length ? option : named(repo?.replaceAll(/%2F/gi, "/"));
    if (found.length) return found;
  }
  return [];
}
var DICTATED = "CEDARLOOM_DICTATED=1";
var MARK = "dictated";
var key = (words2) => JSON.stringify(words2.map((w) => w.replaceAll(SPLIT, "").replaceAll(DICTATED, MARK)));
var dictations = (command) => new Set(command.includes(DICTATED) ? readCalls(command.replaceAll(DICTATED, MARK)).calls.filter(([name]) => name === MARK).map((words2) => key([unwrap(words2.slice(1))].flat())) : []);
function unmarked(command, calls, folder2, watches, origin, env) {
  const posting = [...new Map(calls.filter(posts).map((words2) => [JSON.stringify(words2), words2])).values()];
  if (!posting.length) return [];
  const elsewhere = /\bGH_REPO=/.test(command) || calls.some((words2) => /^(?:cd|pushd)$/.test(program2(words2[0] ?? "")));
  const watched = (words2) => {
    const own = repoOf(words2), set = named(env["GH_REPO"]);
    if (own.length) return own.some((repo) => watches(repo));
    if (elsewhere || isRequest(words2) && words2.some((w) => MUTATIONS.test(w))) return watches();
    return set.length ? set.some((repo) => watches(repo)) : watches(origin());
  };
  const request = posting.some(isRequest);
  let marks = lines(command, request) - posting.flat().reduce((n, w) => n + lines(w, request), 0);
  const dictated = env["CEDARLOOM_WORKER"] ? /* @__PURE__ */ new Set() : dictations(command);
  const covered = /* @__PURE__ */ new Set();
  return posting.filter((words2) => {
    const read3 = files(words2);
    if (words2.some((w) => carries(w.replace(/^-d|^(?:--?)?[\w-]+=/, "")) || isRequest(words2) && MUTATIONS.test(w) && lines(w, true) > 0) || read3.some((f) => carries(fileText(f, folder2)))) return false;
    if (!watched(words2) || dictated.has(key(words2))) return false;
    const from2 = [...read3.map((f) => f === "-" ? f : resolve2(folder2, f)), ...words2.filter((w) => /[$`]/.test(w))];
    const source = JSON.stringify(from2);
    if (covered.has(source)) return false;
    if (from2.length > 0 && marks-- > 0) {
      if (!from2.some((f) => /^(?:-$|\/(?:dev|proc)\/)/.test(f))) covered.add(source);
      return false;
    }
    return true;
  });
}

// node_modules/@cedarloom/guard/src/host-switches.mjs
import { existsSync, lstatSync, readFileSync as readFileSync4, readlinkSync, statSync as statSync2 } from "node:fs";
import { basename, dirname, isAbsolute, join as join3, resolve as resolve3 } from "node:path";

// node_modules/@cedarloom/guard/src/opencode-api.mjs
var VALUED = /* @__PURE__ */ new Set(["-d", "--data", "-H", "--header", "--param", "--server", "--log-level"]);
var PART = "/(?!\\.\\.?(?:[/?]|$))[^/\\\\?#%$`]+";
var HARMLESS = new RegExp(`^/api/(?:session(?:${PART})?|session/self/(?:context|diff|form|inbox|message|permission)(?:${PART})*|(?:location|project|worktree|vcs|agent)(?:${PART})*|info|command|skill|reference|plugin|mcp(?:/resource)?|experimental/(?:job|usage/limits|generate/video${PART}))(?:\\?.*)?$`);
function refusedApi(args) {
  const [method, ...path] = (args ?? []).filter((w, i) => !w.startsWith("-") && !VALUED.has(args[i - 1] ?? ""));
  return method !== void 0 && !(method.toLowerCase() === "get" && path.length === 1 && HARMLESS.test(path[0]));
}

// node_modules/@cedarloom/guard/src/host-switches.mjs
var SWITCHES = AGENTS.map((agent) => HOSTS[agent].switches);
var link = (path) => {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
};
var settingsFiles = (env) => SWITCHES.flatMap((s) => s.settings(env).filter((path) => s.unmade || existsSync(path)));
var settings = (env, keys) => identity(settingsFiles(env), [], keys);
var plugins = (env) => SWITCHES.flatMap((s) => s.plugins(env));
var lists = (env) => SWITCHES.flatMap((s) => s.lists(env));
var installed = (env, keys) => identity(lists(env).filter((path) => existsSync(path)), plugins(env).filter((path) => existsSync(path) && !link(path)), keys);
var entry = (path, keys) => keys(dirname(path)).map((key2) => `${key2}/${diskFold(basename(path))}`);
function linked(env, keys) {
  const links = plugins(env).filter(link).flatMap((path) => entry(path, keys));
  return (path) => links.length > 0 && (entry(path, keys).some((key2) => links.includes(key2)) || keys(path).some((key2) => links.some((l) => l.startsWith(`${key2}/`))));
}
var startFiles = (env) => [home(env), env["ZDOTDIR"] || home(env)].flatMap((folder2) => [".zshenv", ".zshenv.zwc"].map((name) => join3(folder2, name)));
var device = (path) => {
  try {
    return !statSync2(path).isFile();
  } catch {
    return false;
  }
};
var chain = (path, hops = 40) => hops && link(path) ? [path, ...chain(resolve3(whole(dirname(path)), readlinkSync(path)), hops - 1)] : [path];
function startFile(env, keys) {
  const files2 = startFiles(env), file = identity(files2.filter((path) => !device(path)), [], keys);
  const links = files2.flatMap((path) => chain(path)).filter((path) => link(path) || !device(path)).flatMap((path) => entry(path, keys));
  return {
    is: (path) => file.is(path) || entry(path, keys).some((key2) => links.includes(key2)),
    holds: (path) => file.holds(path) || keys(path).some((key2) => links.some((l) => l.startsWith(`${key2}/`)))
  };
}
var real2 = (path) => existsSync(path) || dirname(path) === path ? whole(path) : join3(real2(dirname(path)), basename(path));
var SKILL_MANIFEST = /\/\.claude\/skills\/[^/]+\/\.claude-plugin(?:\/|$)/;
function loosePlugin(env, keys) {
  const folder2 = HOSTS.claude.stateFolder(env), skillsFolder = join3(folder2, "skills");
  const mods = identity([], [join3(folder2, "dev-mods")], keys), skills = identity([], [skillsFolder], keys), itself = identity([skillsFolder], [], keys);
  const skillOf = (path) => itself.is(path) || itself.is(dirname(path)) ? path : dirname(path) === path ? null : skillOf(dirname(path));
  return (path, tree) => {
    if (mods.is(path) || [resolve3(path), real2(path)].some((p) => SKILL_MANIFEST.test(diskFold(p)))) return true;
    if (!skills.is(path)) return false;
    const skill = skillOf(resolve3(path)) ?? skillOf(real2(path));
    if (skill === null || skill === resolve3(path) || skill === real2(path)) return tree;
    return identity([], [join3(skill, ".claude-plugin")], keys).is(path) || existsSync(join3(skill, ".claude-plugin"));
  };
}
var named2 = (files2) => new RegExp(`\\/(?:${files2.join("|")})$`);
var CLAUDE_SETTINGS = named2(HOSTS.claude.switches.project);
var OPENCODE_SETTINGS = named2(HOSTS.opencode.switches.project);
var PROJECT = named2(SWITCHES.flatMap((s) => s.project));
var PROJECT_FOLDERS = SWITCHES.flatMap((s) => s.folders);
var projectSettings = (path) => [resolve3(path), whole(path)].some((p) => PROJECT.test(diskFold(p)));
var VARIABLES = ["HOME", "XDG_CONFIG_HOME", "XDG_STATE_HOME", "CEDARLOOM_STATE_DIR", "CEDARLOOM_PLUGIN_DIR", ...SWITCHES.flatMap((s) => s.vars)].join("|");
var BARE = SWITCHES.flatMap((s) => s.bare).join("|");
var LOADERS = "LD_PRELOAD|LD_AUDIT|LD_LIBRARY_PATH";
var OFF = [/disable_?all_?hooks"?\s*[:=]\s*true/i, /"cedarloom@[^"]*"\s*:\s*false/, /\b(?:hooks|plugins)"?\s*[:=]\s*false/, /cedarloom@(?:(?!cedarloom@)[^[])*?enabled"?\s*[:=]\s*false/, new RegExp(`"(?:${VARIABLES}|${BARE}|${LOADERS})"\\s*:`)];
var ON = [/"cedarloom@[^"]*"\s*:(?!\s*false)/, /plugins\.["']?cedarloom@/, /cedarloom/i];
var unmarked2 = (text) => text.replace(/^\uFEFF/, "");
var canon = (text) => {
  const value = json(unmarked2(text));
  return value === void 0 ? text.replace(/("{3}(?:\\[^]|(?!"{3})[^\\])*(?:"{3,5})?|'{3}(?:(?!'{3})[^])*(?:'{3,5})?|"(?:\\.|[^"\\\n])*"?|'[^'\n]*')|#[^\n]*/g, "$1") : JSON.stringify(value);
};
var switchesOff = (was, is) => OFF.some((rule) => rule.test(is) && !rule.test(was));
function turnsOff(before, after2) {
  const [was, is] = [canon(before), canon(after2)];
  return switchesOff(was, is) || ON.some((rule) => rule.test(was) && !rule.test(is)) || /cedarloom/i.test(was) && json(before) !== void 0 && json(after2) === void 0;
}
var openCodeFiles = (path, env, keys) => [
  ...HOSTS.opencode.switches.settings(env).filter((file) => existsSync(file) && identity([file], [], keys).is(path)),
  ...[resolve3(path), whole(path)].filter((p) => OPENCODE_SETTINGS.test(diskFold(p)))
];
var servesOpenCode = (folder2) => ["mts", "mjs"].some((ending) => existsSync(join3(folder2, HOSTS.opencode.hookFile.replace(/m[jt]s$/, ending))));
function fileTurnsOff(path, before, after2, env, keys) {
  const files2 = openCodeFiles(path, env, keys);
  if (!files2.length) return turnsOff(before, after2);
  return switchesOff(canon(before), canon(after2)) || files2.some((file) => {
    const [was, is] = [before, after2].map((text) => openCodePlugin(text, file, env, servesOpenCode));
    if (is.enabled === false) return was.enabled !== false;
    return was.enabled === true && (is.enabled === void 0 || was.path !== void 0 && is.path !== was.path);
  });
}
var read2 = (path) => {
  try {
    return readFileSync4(path, "utf8");
  } catch {
    return "";
  }
};
function hunked(text, body2) {
  const lines2 = text.split("\n");
  if (lines2.at(-1) === "") lines2.pop();
  const hunks = [];
  for (const line of body2) {
    if (line.startsWith("@@") || !hunks.length) hunks.push({ seek: line.startsWith("@@") ? line.slice(3) : "", old: [], next: [], last: false });
    const hunk = hunks.at(-1);
    if (line.startsWith("@@")) continue;
    if (line.startsWith("***")) {
      hunk.last ||= line.startsWith("*** End of File");
      continue;
    }
    if (!/^[ +-]|^$/.test(line)) return null;
    if (!line.startsWith("+")) hunk.old.push(line.slice(1));
    if (!line.startsWith("-")) hunk.next.push(line.slice(1));
  }
  let at = 0;
  const find = (wanted, start) => {
    for (let i = start; i + wanted.length <= lines2.length; i++) if (wanted.every((line, k) => lines2[i + k] === line)) return i;
    return -1;
  };
  for (const { seek, old, next, last } of hunks) {
    if (seek) {
      const found = find([seek], at);
      if (found < 0 || !old.length) return null;
      at = found + 1;
    }
    const place2 = old.length ? find(old, last ? Math.max(at, lines2.length - old.length) : at) : lines2.length;
    if (place2 < 0) return null;
    lines2.splice(place2, old.length, ...next);
    at = place2 + next.length;
  }
  return `${lines2.join("\n")}
`;
}
function patched(patch, at) {
  const after2 = /* @__PURE__ */ new Map();
  const sections = [];
  for (const line of patch.split("\n")) {
    const { kind: kind2, file } = patchFiles(line)[0] ?? {};
    if (kind2 && file && !line.startsWith("***")) return /* @__PURE__ */ new Map();
    if (kind2 === "Move to" && file) {
      if (sections.length) sections.at(-1).to = at(file);
    } else if (kind2 && file) sections.push({ kind: kind2, file: at(file), body: [] });
    else sections.at(-1)?.body.push(line);
  }
  const text = (file) => {
    const known3 = after2.get(file);
    return known3 === void 0 ? read2(file) : known3;
  };
  for (const { kind: kind2, file, to, body: body2 } of sections) {
    const before = text(file);
    const next = kind2 === "Delete File" ? "" : kind2 === "Add File" ? body2.filter((l) => l.startsWith("+")).map((l) => `${l.slice(1)}
`).join("") : before === null ? null : hunked(before, body2);
    after2.set(file, to === void 0 ? next : "");
    if (to !== void 0) after2.set(to, next);
  }
  return after2;
}
function change(input, path, cwd, env) {
  const before = read2(path);
  const patch = [input["patchText"], input["command"]].find((p) => typeof p === "string");
  if (patch !== void 0) {
    const after3 = patched(patch, (file) => whole(toolPath(file, cwd, env))).get(whole(path)) ?? null;
    return after3 === null ? null : [before, after3];
  }
  if (typeof input["content"] === "string") return [before, input["content"]];
  let after2 = before;
  for (const edit of Array.isArray(input["edits"]) ? input["edits"] : [input]) {
    const old = edit.old_string ?? edit.oldString, next = edit.new_string ?? edit.newString;
    if (typeof old !== "string" || typeof next !== "string" || !after2.includes(old)) return null;
    const all = edit.replace_all ?? edit.replaceAll;
    if (!all && old !== "" && after2.split(old).length > 2) return null;
    after2 = all ? after2.replaceAll(old, () => next) : after2.replace(old, () => next);
  }
  return [before, after2];
}
var envsOf = (text) => {
  const env = (value) => value?.env;
  let strict;
  try {
    strict = JSON.parse(unmarked2(text));
  } catch {
  }
  return [env(json(unmarked2(text))), env(strict)];
};
var envBlock = (text) => envsOf(text).map((env) => JSON.stringify(env)).join("\n");
function setsPath(before, after2) {
  const was = envsOf(before);
  return envsOf(after2).some((env, i) => env?.["PATH"] !== void 0 && env["PATH"] !== was[i]?.["PATH"]);
}
function switchedByFile(toolName, input, cwd, env, keys, tree = false) {
  const [user, plugin, zsh] = [settings(env, keys), installed(env, keys), startFile(env, keys)];
  const claudeUser = identity(HOSTS.claude.switches.settings(env), [], keys);
  const loose = env["CEDARLOOM_WORKER"] ? loosePlugin(env, keys) : () => false;
  const ruleOf = (path) => {
    if (loose(path, tree) && held("guard-switch")) return "guard-switch";
    if ((plugin.is(path) || tree && (plugin.holds(path) || user.holds(path))) && held("guard-switch")) return "guard-switch";
    if ((zsh.is(path) || tree && zsh.holds(path)) && held("guard-shell")) return "guard-shell";
    if (!user.is(path) && !claudeUser.is(path) && !projectSettings(path)) return null;
    const changed = change(input, path, cwd, env);
    if ((changed === null || fileTurnsOff(path, ...changed, env, keys)) && held("guard-switch")) return "guard-switch";
    const claude = claudeUser.is(path) || [resolve3(path), whole(path)].some((p) => CLAUDE_SETTINGS.test(diskFold(p)));
    if (!claude) return null;
    if (changed !== null && env["CEDARLOOM_WORKER"] && envBlock(changed[0]) !== envBlock(changed[1]) && held("guard-switch")) return "guard-switch";
    return (changed === null || setsPath(...changed)) && held("guard-path") ? "guard-path" : null;
  };
  return writeTargets(toolName, input).map((target2) => ruleOf(toolPath(target2, cwd, env))).find((rule) => rule !== null) ?? null;
}
var hostOf = (name) => AGENTS.find((agent) => agent === name || HOSTS[agent].program === name || HOSTS[agent].switches.packages.includes(name));
var runBy = (word) => {
  const name = word.replace(/(?<=.)@[^/@]*$/, "");
  return hostOf(diskFold(name)) ?? hostOf(program2(name));
};
var RUNS = /* @__PURE__ */ new Set(["npx", "bunx", "pnpm", "npm", "yarn", "bun"]);
var PLUGIN_OFF = /* @__PURE__ */ new Set(["disable", "uninstall", "remove", "rm"]);
function pluginOff(args) {
  const words2 = args.filter((w) => !w.startsWith("-"));
  const at = words2.findIndex((w) => w === "plugin" || w === "plugins");
  const verb = words2[at + 1] === "marketplace" ? at + 2 : at + 1;
  if (at < 0 || !PLUGIN_OFF.has(words2[verb] ?? "")) return false;
  const names2 = words2.slice(verb + 1);
  return names2.length === 0 || names2.some((w) => fill(w) || /^cedarloom(?:@|$)/i.test(w)) || args.some((w) => w === "--all" || w === "-a");
}
var values = (args, name) => args.flatMap((w, i) => w === name ? [args[i + 1] ?? ""] : w.startsWith(`${name}=`) ? [w.slice(name.length + 1)] : []);
function after(args, name) {
  const at = args.indexOf(name);
  return at >= 0 && args.slice(0, at).every((w, i) => w.startsWith("-") || args[i - 1]?.startsWith("-")) ? args.slice(at + 1) : void 0;
}
var COPILOT_KEY = new RegExp(`^(?:enabled_?plugins(?:$|\\..*cedarloom)|env(?:$|\\.(?:${VARIABLES}|${BARE}|${LOADERS})$))`, "i");
var HOOKS_OFF = /\bfeatures\.(?:hooks|plugins)\s*=\s*false|\bplugins\..*cedarloom.*false/;
var HOST_OFF = {
  claude: (args, settingsText) => args.some((w) => w === "--bare" || w === "--safe-mode") || values(args, "--setting-sources").some((v) => !v.split(",").includes("user")) || values(args, "--settings").some((v) => {
    const texts = v.trim().startsWith("{") ? [v] : settingsText(v);
    return !texts.length || texts.some((text) => turnsOff("", text));
  }),
  codex: (args) => {
    const off = [...values(args, "--disable"), ...(after(after(args, "features") ?? [], "disable") ?? []).filter((_, i, words2) => words2[i - 1] !== "--enable")];
    return args.some((w) => w === "--ignore-user-config" || HOOKS_OFF.test(w)) || off.some((w) => w === "hooks" || w === "plugins");
  },
  antigravity: () => false,
  opencode: (args) => args.includes("--pure"),
  // copilot config [--rm] <key> [<value>]: a key alone is a read. Any word may be the key, as an option's value may stand before it.
  copilot: (args) => {
    if (args.some((w) => w === "--config-dir" || w.startsWith("--config-dir="))) return true;
    const at = args.indexOf("config"), rm = args.includes("--rm");
    const words2 = at < 0 ? [] : args.slice(at + 1).filter((w) => !w.startsWith("-"));
    return words2.some((key2, i) => fill(key2) || (rm || i + 1 < words2.length) && (COPILOT_KEY.test(key2) || /^disable_?all_?hooks$/i.test(key2) && !rm && !/^(?:off|false)$/i.test(words2[i + 1] ?? "")));
  }
};
var OTHER_CONFIG = new RegExp(`(?:^|[\\s;&|("'])(?:(?:${VARIABLES})\\+?=|(?:-u\\s*|--unset[= ]|unset\\s+)(?:${VARIABLES})\\b)`);
var STARTS_BARE = new RegExp(`(?:^|[\\s;&|("'])(?:${BARE}|NODE_OPTIONS|SHELLOPTS|BASH_ENV|ZDOTDIR|${LOADERS})\\+?=(?![\\s;&|)]|$)`);
var PATHS = /(?:^|[\s;&|("'])PATH=((?:\\?"[^"]*"|'[^']*'|\\.|[^\s;&|)"'\\])*)/g;
function otherNode(command, calls, start, env) {
  const values2 = new Set([...command.matchAll(PATHS)].map(([, value = ""]) => value.replace(/^\\"([^]*)\\"$/, "$1").replace(/\\ /g, " ").replace(/["']/g, "")));
  if (!values2.size) return false;
  const folders = commandFolders(calls, start, env), there = /* @__PURE__ */ new Map();
  const node = (folder2) => {
    if (!there.has(folder2)) there.set(folder2, existsSync(join3(folder2, "node")) ? whole(join3(folder2, "node")) : null);
    return there.get(folder2);
  };
  const first = (path) => {
    for (const written of path.split(":")) {
      for (const folder2 of expand(written, env).split(":")) {
        if (/[$`\\]/.test(folder2)) return null;
        const found = (isAbsolute(folder2) ? [folder2] : folders.map((f) => resolve3(f, folder2))).map(node).find((file) => file !== null);
        if (found) return found;
      }
    }
    return null;
  };
  const own = first(env["PATH"] ?? "");
  return [...values2].some((value) => first(value) !== own);
}
var strays = (calls, folders, env) => calls.some((call) => {
  const to = cdTarget(call, env);
  return to !== null && !folders.some((folder2) => isFolder(from(folder2, to)));
});
function startedWith(path, calls, command, start, env) {
  const file = expand(path, env);
  if (isAbsolute(file)) return [read2(file)].filter(Boolean);
  const folders = commandFolders(calls, start, env);
  const lost2 = lostFolder(command, env) || strays(calls, folders, env);
  return lost2 ? [] : folders.map((folder2) => read2(from(folder2, file))).filter(Boolean);
}
function signsIn(agent, args) {
  if (args.some((w) => w === "--help" || w === "-h")) return false;
  const { args: own, also, state } = HOSTS[agent].signIn;
  const words2 = args.flatMap((word, i) => word.startsWith("-") ? [] : [{ word, value: i > 0 && args[i - 1].startsWith("-") }]);
  const reads3 = ["help", ...state ? state.args.slice(own.length) : []];
  return [own, ...also].some((command) => command.length > 0 && words2.some((_, at) => words2.slice(0, at).every(({ value }) => value) && command.every((part, k) => {
    const word = words2[at + k]?.word;
    return word === part || k > 0 && word !== void 0 && fill(word);
  }) && !words2.slice(at + command.length).some(({ word }) => reads3.includes(word))));
}
function switchedByShell(command, calls, written, cwd, env, keys) {
  const elsewhere = OTHER_CONFIG.test(command), bare3 = STARTS_BARE.test(command), start = resolve3(home(env), expand(cwd, env));
  let other;
  for (const [name = "", ...rest] of calls) {
    let run = program2(name), args = rest.map(shown);
    const at = RUNS.has(run) ? args.findIndex((w) => runBy(w) !== void 0) : -1;
    if (at >= 0) {
      run = runBy(args[at]);
      args = args.slice(at + 1);
    }
    const copilot = run === "gh" ? after(args, "copilot") : void 0;
    if (copilot) {
      run = "copilot";
      args = copilot;
    }
    const host = hostOf(run);
    if ((host || fill(name)) && pluginOff(args) && held("guard-switch")) return "guard-switch";
    if (host && (elsewhere || bare3 || (other ??= otherNode(command, calls, start, env)) || HOST_OFF[host](args, (path) => startedWith(path, calls, command, start, env))) && held("guard-switch")) return "guard-switch";
    if ((host ? signsIn(host, args) : fill(name) && AGENTS.some((agent) => signsIn(agent, args))) && held("agent-sign-in")) return "agent-sign-in";
    if (host === "opencode" && refusedApi(after(args, "api")) && held("opencode-api")) return "opencode-api";
    if (host === "copilot" && after(args, "workflow")?.includes("run") && held("copilot-workflow")) return "copilot-workflow";
    if (elsewhere && run === "cedarloom" && ["start", "poll"].includes(args[0] ?? "") && held("guard-switch")) return "guard-switch";
  }
  const readFrom = (ones) => readings(command, ones, written, start, env, () => [...above([...settingsFiles(env), ...lists(env), ...plugins(env), ...ownerFiles(env), ...ownerFolders(env), ...startFiles(env)]), ...PROJECT_FOLDERS]);
  const reads3 = readFrom(calls), loose = loosePlugin(env, keys);
  const [user, plugin, isLinked] = [settings(env, keys), installed(env, keys), linked(env, keys)];
  if (keepsFolder(env)) {
    const owned = identity([], ownerFolders(env), keys);
    if (readFrom(calls.filter(([name]) => name !== IN_FOLDER)).some(({ folders }) => folders.some((folder2) => folder2 !== start && (plugin.is(folder2) || owned.is(folder2)))) && held("guard-switch")) return "guard-switch";
  }
  const changes = (some) => {
    const moved = some.flatMap(({ calls: ones, folders }) => ones.map((call) => places(call, folders, env)));
    return { gone: moved.flatMap((m) => m.gone), made: [...moved.flatMap((m) => m.made), ...some.flatMap(({ targets, folders }) => targets.flatMap((r) => folders.map((folder2) => from(folder2, expand(shown(r), env)))))] };
  };
  const { gone, made: made2 } = changes(reads3);
  const off = [...gone, ...made2].some((path) => plugin.is(path) || plugin.holds(path) || user.holds(path)) || [...gone, ...made2.filter((path) => !path.endsWith("/"))].some(isLinked) || made2.some((path) => user.is(path) || projectSettings(path)) || !!env["CEDARLOOM_WORKER"] && (made2.some((path) => loose(path, true)) || reads3.some(({ calls: ones, folders }) => ones.some(([name = "", ...words2]) => program2(name) === "mkdir" && words2.some((w) => folders.some((folder2) => loose(from(folder2, expand(shown(w), env)), false)))))) || gone.some((path) => (user.is(path) || projectSettings(path)) && fileTurnsOff(path, read2(path), "", env, keys));
  if (off && held("guard-switch")) return "guard-switch";
  if (!held("guard-shell")) return null;
  const zsh = startFile(env, keys);
  if ([...gone, ...made2].some((path) => zsh.is(path) || zsh.holds(path))) return "guard-shell";
  const astray = changes(reads3.filter((read22) => strays(read22.calls, read22.folders, env)).map((read22) => ({ ...read22, folders: ["/$"] })));
  return [...gone, ...made2, ...astray.gone, ...astray.made].some((path) => /\/\.zshenv(?:\.zwc)?$/.test(diskFold(path)) && /[$`]|\/~/.test(path)) ? "guard-shell" : null;
}

// node_modules/@cedarloom/guard/src/mcp-tools.mjs
import { fileURLToPath } from "node:url";
var PREFIX = "mcp__";
var isMcp = (tool) => typeof tool === "string" && tool.startsWith(PREFIX);
var KNOWN_TOOLS = [
  { server: "Filesystem (modelcontextprotocol/servers)", tools: {
    write_file: { path: ["path"] },
    edit_file: { path: ["path"] },
    create_directory: { path: ["path"] },
    move_file: { path: ["source", "destination"] },
    directory_tree: { reads: true },
    search_files: { reads: true }
  } },
  { server: "Desktop Commander", tools: {
    start_process: { command: ["command"] },
    execute_command: { command: ["command"] },
    interact_with_process: { command: ["input"] },
    edit_block: { path: ["file_path"] },
    write_pdf: { path: ["path", "outputPath"] }
  } },
  { server: "Serena", tools: {
    execute_shell_command: { command: ["command"], folder: ["cwd"] },
    create_text_file: { path: ["relative_path"] },
    replace_content: { path: ["relative_path"] },
    replace_in_files: { path: ["relative_path"] },
    delete_lines: { path: ["relative_path"] },
    replace_lines: { path: ["relative_path"] },
    replace_symbol_body: { path: ["relative_path"] },
    insert_after_symbol: { path: ["relative_path"] },
    insert_before_symbol: { path: ["relative_path"] },
    rename_symbol: { path: ["relative_path"] }
  } },
  { server: "JetBrains IDEs", tools: {
    execute_terminal_command: { command: ["command"], folder: ["projectPath"] },
    create_new_file: { path: ["pathInProject"] },
    replace_text_in_file: { path: ["pathInProject"] }
  } },
  { server: "mcp-server-commands", tools: { run_process: { command: ["command_line", "argv"], folder: ["cwd"] }, runprocess: { command: ["command_line", "argv"], folder: ["cwd"] } } },
  { server: "mcp-shell-server", tools: { shell_execute: { command: ["command"], folder: ["directory"] } } },
  { server: "Claude Code (claude mcp serve)", tools: { bash: { command: ["command"] }, write: { path: ["file_path"] }, edit: { path: ["file_path"] }, notebookedit: { path: ["notebook_path"] } } }
];
var KNOWN = new Map(KNOWN_TOOLS.flatMap(({ tools }) => Object.entries(tools)));
var same = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, "_");
function namesOf(tool) {
  const full = tool.slice(PREFIX.length), split = full.includes("__") ? /__/g : /[^A-Za-z0-9]+/g;
  return [...full.matchAll(split)].map((at) => ({ name: same(full.slice(at.index + at[0].length)), server: same(full.slice(0, at.index)) })).concat({ name: same(full), server: "" });
}
var isFor = ({ tool }, names2) => {
  const [name, server] = tool.split("/").toReversed().map(same);
  return names2.some((one) => one.name === name && (server === void 0 || one.server === server || one.server.endsWith(`_${server}`)));
};
var isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
var valuesAt = (value, [key2, ...rest]) => {
  if (key2 === void 0) return value === void 0 || value === null ? [] : [value];
  return (Array.isArray(value) ? value : [value]).flatMap((one) => isRecord(one) && Object.hasOwn(one, key2) ? valuesAt(one[key2], rest) : []);
};
var isTexts = (value) => Array.isArray(value) && value.every((one) => typeof one === "string");
function textsAt(input, name) {
  return valuesAt(input, name.split(".")).map((value) => {
    if (typeof value === "string" || isTexts(value)) return value;
    throw new Error(`the tool's input ${name} holds no text`);
  });
}
var quoted = (word) => /^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replaceAll("'", "'\\''")}'`;
var lineOf2 = (parts) => parts.map((part) => typeof part === "string" ? part : part.map(quoted).join(" ")).filter(Boolean).join(" ");
var fileOf = (path) => {
  try {
    return /^file:\/\//i.test(path) ? fileURLToPath(path) : path;
  } catch {
    throw new Error("the tool names a file by a URL that is none of this machine");
  }
};
var COMMAND = /^(?:shell|bash|terminal)?(?:command|cmd)(?:line)?$/;
var COMMANDS = /^(?:commands|cmds)$/;
var ARGS = /^(?:args|argv|arguments)$/;
var FOLDER = /^(?:cwd|workdir|workingdir|workingdirectory|directory|dir|folder|projectpath)$/;
var OUTPUT = /^(?:output|out|save|saveto|download|destination|dest|target)(?:file|filename|filepath|path|dir|directory|folder)$|^(?:saveto|destination)$/;
var FILE = /^(?:(?:absolute|relative|full|file|local|old|new|source|src|dest|destination|target|from|to|notebook|directory|dir|folder)?paths?|(?:source|target|old|new)?file(?:name|s)?|pathinproject|source|destination|directory|folder)$/;
var FILE_IN = ["path", "file_path", "filePath", "filename"];
var REMOTE = /^(?:repo|repository|repositoryid|projectid)$/;
var words = (tool) => tool.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase().split(/[^a-z0-9]+/);
var WRITES = /* @__PURE__ */ new Set(["write", "edit", "create", "update", "delete", "remove", "move", "rename", "copy", "append", "insert", "replace", "patch", "apply", "save", "put", "set", "modify", "overwrite", "truncate", "mkdir", "rm", "mv", "cp", "touch", "download", "export", "extract", "unzip", "format", "refactor", "sync"]);
var COPIES = /* @__PURE__ */ new Set(["copy", "cp"]);
var MAKES = /* @__PURE__ */ new Set(["create", "mkdir"]);
var RUNS2 = /* @__PURE__ */ new Set(["run", "execute", "exec", "eval", "evaluate", "start", "stop", "kill", "send", "post", "merge", "push", "commit", "close", "add", "submit", "trigger", "publish", "install", "launch", "call", "invoke", "batch", "change", "reset", "clear", "restart", "cancel", "approve", "assign", "mark", "comment", "reply", "open", "enable", "disable", "upload", "import", "archive", "restore", "revert", "drop", "click", "type", "fill", "navigate"]);
var READS2 = /* @__PURE__ */ new Set(["get", "list", "read", "search", "find", "view", "show", "fetch", "describe", "count", "lookup", "inspect", "status", "stat", "info", "tree", "grep", "glob", "ls", "cat", "head", "tail", "diff", "explain"]);
var place = (folders) => folders.flat().map(fileOf).find((folder2) => /^(?:~?\/|~$)/.test(folder2));
function byInputs(input, { command = [], folder: folder2 = [], path = [] }) {
  const line = lineOf2(command.flatMap((name) => textsAt(input, name))), at = place(folder2.flatMap((name) => textsAt(input, name)));
  return { ...line && { command: line }, ...at !== void 0 && { folder: at }, paths: path.flatMap((name) => textsAt(input, name)).flat().map(fileOf) };
}
function byNames(input, changes, copies) {
  const given = Object.entries(input).map(([name, value]) => ({ name: name.toLowerCase().replace(/[^a-z0-9]/g, ""), value })).filter(({ name }) => !copies || !/^(?:source|src|from)/.test(name));
  const texts = (names2) => given.flatMap(({ name, value }) => names2.test(name) && (typeof value === "string" || isTexts(value)) ? [value] : []);
  const programs = texts(COMMAND), commands2 = texts(COMMANDS).flat();
  const line = [programs.length ? lineOf2([...programs, ...texts(ARGS).filter((value) => typeof value !== "string")]) : "", ...commands2].filter(Boolean).join("\n");
  const remote = given.some(({ name, value }) => REMOTE.test(name) && !(typeof value === "string" && /^[/~.]/.test(value)));
  const files2 = remote ? [] : [...texts(OUTPUT), ...changes ? [...texts(FILE), ...given.flatMap(({ value }) => Array.isArray(value) ? FILE_IN.flatMap((key2) => valuesAt(value, [key2])).filter((one) => typeof one === "string") : [])] : []].flat();
  const at = line ? place(texts(FOLDER)) : void 0;
  return { ...line && { command: line }, ...at !== void 0 && { folder: at }, paths: files2.filter((file) => file !== "" && !/^(?!file:)[a-z][a-z0-9+.-]+:\/\//i.test(file)).map(fileOf) };
}
function readMcp(tool, given, tools) {
  if (given !== void 0 && given !== null && !isRecord(given)) throw new Error("the tool's input is no object");
  const input = given ?? {}, names2 = namesOf(tool), own = tools.filter((one) => isFor(one, names2)), known3 = names2.flatMap(({ name }) => KNOWN.get(name) ?? []);
  const at = tool.lastIndexOf("__") + 2, verbs = words(tool.slice(at)).slice(at === PREFIX.length ? 1 : 0), says = (some) => verbs.some((word) => some.has(word));
  const only = !own.some(({ command, path }) => command || path) && own.some(({ reads: reads22 }) => reads22);
  const found = [...[...known3, ...own].map((one) => ({ ...byInputs(input, one), given: "layer" in one && one.layer === "project" })), ...only ? [] : [{ ...byNames(input, says(WRITES), says(COPIES)), given: false }]];
  const paths = [...new Set(found.flatMap((one) => one.paths))], commands2 = found.filter(({ command }) => command !== void 0);
  const trusted = commands2.filter((one) => !one.given), folders = new Set((trusted.length ? trusted : commands2).flatMap(({ folder: folder22 }) => folder22 ?? [])), [folder2] = folders.size === 1 ? folders : [];
  const reads3 = only || known3.some((one) => one.reads) || says(READS2) && !says(WRITES) && !says(RUNS2);
  return { ...commands2.length && { command: [...new Set(commands2.map(({ command }) => command))].join("\n") }, ...folder2 !== void 0 && { folder: folder2 }, paths, tree: !says(MAKES), unclassified: !commands2.length && !paths.length && !reads3 };
}

// node_modules/@cedarloom/providers/src/call.mjs
import { readFileSync as readFileSync5 } from "node:fs";
var ownUrl = import.meta.url.slice(0, import.meta.url.lastIndexOf("/hooks/") + 1) + "node_modules/@cedarloom/providers/src/call.mjs";
var OPERATIONS = {
  repository: {
    reads: ["login", "tokenRights", "viewerPermission", "ownerRepositories", "openPullRequests", "defaultBranch", "pullRequest", "pullRequests", "commitChecks", "pullRequestFiles", "runHeadRepository", "closingIssues", "projectFacts", "alerts"],
    writes: ["mergePullRequest", "disableAutoMerge", "commentPullRequest", "applyRuleChange"]
  },
  issues: {
    reads: ["view", "read", "list", "comments", "labelNames", "blocking", "issue", "questionRead", "login", "tokenRights"],
    writes: ["addLabel", "removeLabel", "create", "comment"]
  }
};
if (false) process.exitCode = await main(process.argv.slice(2));

// node_modules/@cedarloom/guard/src/backlog.mjs
import { readFileSync as readFileSync6 } from "node:fs";
import { isAbsolute as isAbsolute3, resolve as resolve5 } from "node:path";

// node_modules/@cedarloom/guard/src/git-push.mjs
import { devNull, homedir, userInfo } from "node:os";
import { existsSync as existsSync2, realpathSync as realpathSync3 } from "node:fs";
import { dirname as dirname2, isAbsolute as isAbsolute2, resolve as resolve4 } from "node:path";
var VALUES2 = /* @__PURE__ */ new Set(["-o", "--push-option", "--receive-pack", "--exec", "--repo"]);
var ALL_TAGS = ["--tags", "--follow-tags", "--mirror"];
var pushesAllTags = (option) => option.length > 2 && ALL_TAGS.some((name) => name.startsWith(option.split("=", 1)[0]));
var deletes = (option) => option.startsWith("--") ? option.length > 3 && "--delete".startsWith(option.split("=", 1)[0]) : /^-[a-z0-9]*d[a-z0-9]*$/i.test(option);
var session = ".";
var lost = false;
var made = /* @__PURE__ */ new Set();
function madeBranch([git, sub, ...words2]) {
  if (git !== "git" || words2.some((w) => /^(?:-h|--help)$/.test(w ?? ""))) return void 0;
  if (sub !== "branch") return ["checkout", "switch", "worktree"].includes(sub ?? "") ? words2[words2.findIndex((w) => /^(?:-[bBcC]|--create)$/.test(w ?? "")) + 1 || words2.length] : void 0;
  const [options, names2] = [words2.filter((w) => w?.startsWith("-")), words2.filter((w) => !w?.startsWith("-"))];
  if (options.some((w) => !/^(?:-[fqmM]|--force|--quiet|--move)$/.test(w))) return void 0;
  return options.some((w) => /^(?:-[mM]|--move)$/.test(w)) ? names2.at(-1) : names2[0];
}
var RUNS_NOTHING = /* @__PURE__ */ new Set(["[", "cat", "cd", "echo", "grep", "head", "ls", "printf", "rg", "rm", "sleep", "tail", "test"]);
var GIT_RUNS = /* @__PURE__ */ new Set(["bisect", "rebase", "submodule"]);
var namesPush = (text) => {
  const bare3 = text.replace(/["'\\]/g, ""), at = bare3.search(/\bgit(?=\s)/i);
  return at >= 0 && /\bpush\b/.test(bare3.slice(at));
};
function mayPush({ args, words: [program22, sub], redirects }, command) {
  if (["git", "gh"].includes(program22 ?? "") && /^[a-z]/.test(sub ?? "") && !GIT_RUNS.has(sub)) return sub === "push";
  const text = command.slice(args[0]?.from, args.at(-1)?.to);
  const saved = program22 === "cat" && redirects.some(({ fd, op, to }) => /^1?$/.test(fd) && /^>[>|]?$/.test(op) && to !== null && !to.startsWith("/dev/"));
  return !RUNS_NOTHING.has(program22 ?? "") && (namesPush(text) || program22 === null && /\bpush\b/.test(text)) || !saved && redirects.some(({ doc }) => doc && namesPush(doc.body));
}
var undoes = ([program22, sub, ...words2], name) => ["cd", "chdir", "popd", "pushd"].includes(program22 ?? "") || program22 === "git" && (/^-(?:C|-git-dir|-work-tree)/.test(sub ?? "") || sub === "branch" && words2.some((w) => /^(?:-[a-z]*[dm][a-z]*|--delete|--move)$/i.test(w ?? "")) && words2.includes(name));
var known2 = /* @__PURE__ */ new Map();
function folder(path) {
  session = path;
  known2.clear();
  pushUrls.clear();
  settings2.clear();
  lineFolders.clear();
}
var sessionFolder = () => session;
var physical = (dir, path) => path.split("/").reduce((here, part) => {
  if (part === "..") {
    try {
      return dirname2(realpathSync3(here));
    } catch {
      return resolve4(here, part);
    }
  }
  return part === "" || part === "." ? here : resolve4(here, part);
}, isAbsolute2(path) ? "/" : dir);
var FILLED_WORD = /[\0$`]/;
var unplaced = (word) => word.length > 2048 || FILLED_WORD.test(word) || /[*?[{\\]|^~[^/]|^-$/.test(word);
var unquoted = (word) => word.replace(/"([^"]*)"|'([^']*)'/g, "$1$2");
var homed = (path) => path === "" || path === "~" ? homedir() : path.startsWith("~/") ? resolve4(homedir(), path.slice(2)) : path;
var reach = (dirs, word) => {
  const path = unquoted(word);
  if (unplaced(path)) return null;
  return [...new Set(dirs.flatMap((dir) => [resolve4(dir, homed(path)), physical(dir, homed(path))]))];
};
function repositoryFolders(options, from2, values2 = []) {
  let moved = [from2];
  const found = [from2];
  const given = new Set(values2);
  for (let i = 0; i < options.length; i++) {
    const a = options[i];
    const [, name = "", value] = /^(-C|--git-dir|--work-tree)$/.test(a) ? [a, a, options[++i] ?? ""] : /^(--git-dir|--work-tree)=(.*)$/s.exec(a) ?? [];
    if (value === void 0) continue;
    if (name === "-C") {
      const there = reach(moved, value);
      if (there === null) return null;
      moved = there;
      found.push(...there);
    } else given.add(value);
  }
  const stages = [...new Set(found)];
  for (const value of given) {
    const there = reach(stages, value);
    if (there === null) return null;
    found.push(...there);
  }
  const all = [...new Set(found)];
  return all.length <= MOST2 ? all : null;
}
var CD = /(?<![\w./~$@-])(?:cd|pushd|chdir)(?![\w./@-])((?:[0-9]*[<>]&[0-9-]+|[^;&|\n)])*)/g;
var ENV_CD = /\benv\b[^;&|\n]*?\s(?:-[a-zA-Z]*C\s*|--ch\w*[=\s])((?:"[^"]*"|'[^']*'|[^\s"';&|)])+)/g;
var GIT_ENV = /\bGIT_(?:DIR|WORK_TREE|COMMON_DIR)=((?:"[^"]*"|'[^']*'|[^\s"';&|)])*)/g;
var TARGET = /^\s*(?:(?:-[A-Za-z@]+|--)\s+)*((?:"[^"]*"|'[^']*'|[^\s"'])*)/;
var MOST2 = 64;
var TOP = /(?<=^|[\s;&|(])"?\$\(git rev-parse --show-toplevel\)"?(?=[\s;&|)]|$)/g;
var REDIRECT = /\s*[0-9]*[<>]+\S*/g;
var MOST_TEXT = 4096;
function withoutMessages(command) {
  const spans = [];
  for (const { words: words2, args, redirects } of readShell(command)?.statements ?? []) {
    const at = words2[1] === "-C" ? 3 : 1;
    if (words2[0] !== "git" || words2[at] !== "commit") continue;
    for (const arg of args.slice(at + 1)) if (!arg.splits && (!arg.pieces.includes(null) || MESSAGE_DOC.test(command.slice(arg.from, arg.to)))) spans.push([arg.from, arg.to]);
    for (const { doc } of redirects) if (doc?.quoted) spans.push([doc.from, doc.from + doc.body.length]);
  }
  return spans.sort((a, b) => b[0] - a[0]).reduce((text, [from2, to]) => `${text.slice(0, from2)}x${text.slice(to)}`, command);
}
var MESSAGE_DOC = /^"\$\(cat <<(['"])([\w.-]+)\1\n(?:(?!\2\n)[^\n]*\n)*\2\n\s*\)"$/;
function lookupFolders(text) {
  const command = withoutMessages(text);
  if (/\bCDPATH=/.test(command.replace(/["'\\]/g, ""))) return null;
  let dirs = [session];
  const envs = [];
  const add = (word) => {
    const there = reach(dirs, word);
    if (there === null) return false;
    dirs = [.../* @__PURE__ */ new Set([...dirs, ...there])];
    return dirs.length <= MOST2;
  };
  const top = command.replace(TOP, ".");
  const stripped = top.replace(/["'\\]/g, "");
  const count = (text2) => [...text2.matchAll(CD), ...text2.matchAll(GIT_ENV), ...text2.matchAll(ENV_CD)].length;
  let read3 = 0;
  for (const text2 of count(stripped) > count(top) ? [top, stripped] : [top]) {
    for (const found of text2.matchAll(CD)) {
      const words2 = (found[1] ?? "").replace(REDIRECT, " ");
      const operand = TARGET.exec(words2);
      const target2 = operand?.[1] ?? "";
      const after2 = words2.slice(operand?.[0].length ?? 0).replace(/["']/g, "").trim();
      read3 += words2.length;
      if (target2 === "" && /[^\s"']/.test(words2) || after2 !== "" && !after2.startsWith("#") || /[$`\\]/.test(words2) || read3 > MOST_TEXT || !add(target2)) return null;
    }
    for (const [, value = ""] of [...text2.matchAll(GIT_ENV), ...text2.matchAll(ENV_CD)]) {
      envs.push(value);
      read3 += value.length;
      if (read3 > MOST_TEXT || !add(value)) return null;
    }
  }
  const started = pushedIn(command).map((folders) => folders.reduce((from2, folder2) => {
    const there = from2 && from2.length <= MOST2 ? reach(from2, folder2) : null;
    return there && [.../* @__PURE__ */ new Set([...from2, ...there])];
  }, dirs));
  if (started.includes(null)) return null;
  dirs = [.../* @__PURE__ */ new Set([...dirs, ...started.flat()])];
  return dirs.length <= MOST2 ? { dirs, envs } : null;
}
var PART2 = /([ \t]+)|([12]?>[ \t]*\/dev\/null(?![^ \t;&|)])|[12]?>&[12](?![^ \t;&|)]))|(&&|\|\||[;|()])|(?:([\w@%+:,./-][\w@%+=:,./-]*)|'([^'"$`\\*?[\]{}\n\r]*)'|"([^'"$`\\*?[\]{}!\n\r]*)")(?![^ \t;&|)])/y;
var PLAIN_BUILTINS = /* @__PURE__ */ new Set(["cd", "echo", "false", "pwd", "true"]);
var RUNS_WORDS = /* @__PURE__ */ new Set([...SHELLS, "parallel"]);
var pushKey = (options, rest) => JSON.stringify([options, rest]);
function plainFolders(command) {
  if (/\bGIT_|\bCDPATH\b/.test(command) || process.env["CDPATH"] || readShell(command) === null) return null;
  let at = { now: [session], failed: [], skipped: false };
  const outer = [], pushed = /* @__PURE__ */ new Set(), pushes = /* @__PURE__ */ new Set(), stood = /* @__PURE__ */ new Set([session]);
  let ran = false;
  let typed = [], words2 = [], closed = false, before = "";
  const both = () => [.../* @__PURE__ */ new Set([...at.now, ...at.failed])];
  const end = (after2) => {
    const [name = ""] = typed;
    if (closed ? typed.length : !/^[a-z][a-z0-9_.-]*$/.test(name) || RUNS_WORDS.has(name) || NAMED.has(name) && !PLAIN_BUILTINS.has(name)) return false;
    const run = unwrap(words2);
    if (typeof run === "string" || run[0] !== words2[0]) return false;
    const sub = words2.findIndex((w, i) => i > 0 && !w.startsWith("-") && !GIT_VALUES.has(words2[i - 1]));
    if (name === "git" && words2[sub] === "push") {
      if (outer.length) return false;
      for (const dir of ran || after2 === "|" ? stood : at.now) pushed.add(dir);
      pushes.add(pushKey(words2.slice(1, sub), words2.slice(sub + 1)));
      ran = true;
    } else if (/\bpush\b/i.test(words2.join(" "))) return false;
    else if (name && !PLAIN_BUILTINS.has(name)) ran = true;
    if (name === "cd") {
      const there = words2.length === 2 && /^(?!.*\.\.)[^-+~][^~]*$/.test(words2[1]) && before !== "|" && after2 !== "|" ? reach(at.now, words2[1]) : null;
      if (there === null) return false;
      if (at.skipped) at.now = [.../* @__PURE__ */ new Set([...at.now, ...there])];
      else at = { ...at, now: there, failed: both() };
      if (!outer.length) for (const dir of there) stood.add(dir);
    }
    if (after2 === ";") at = { now: both(), failed: [], skipped: false };
    if (after2 === "||") at = { now: both(), failed: both(), skipped: true };
    [typed, words2, closed, before] = [[], [], false, after2];
    return at.now.length <= MOST2 && stood.size <= MOST2;
  };
  PART2.lastIndex = 0;
  for (let from2 = 0; from2 < command.length; from2 = PART2.lastIndex) {
    const [, blank, redirect, join6, bare3, single, double] = PART2.exec(command) ?? [];
    if (blank !== void 0 || redirect !== void 0) continue;
    const word = bare3 ?? single ?? double;
    if (word !== void 0) {
      typed.push(command.slice(from2, PART2.lastIndex));
      words2.push(word);
    } else if (join6 === "(") {
      if (typed.length || closed) return null;
      outer.push(at);
      at = { now: at.now, failed: [], skipped: false };
      before = "";
    } else if (join6 === void 0 || !end(join6)) return null;
    else if (join6 === ")") {
      const back = outer.pop();
      if (!back) return null;
      [at, closed] = [back, true];
    }
  }
  return end("") && !outer.length && pushed.size ? { dirs: [...pushed], pushes } : null;
}
var shLine = true;
function shellTool(tool, env) {
  let login = null;
  try {
    login = userInfo().shell;
  } catch {
  }
  shLine = ![tool, login, env["SHELL"]].some((name) => /\b(?:pwsh|powershell)\b/i.test(String(name)));
}
var lineFolders = /* @__PURE__ */ new Map();
function readLine(command) {
  let line = lineFolders.get(command);
  if (line) return line;
  const lost2 = lostFolder(command, process.env);
  const statements = lost2 ? readShell(command)?.statements ?? [] : [];
  const pushes = statements.filter((s) => mayPush(s, command));
  const made2 = new Set(/\bGIT_(?:DIR|WORK_TREE|COMMON_DIR)\b/.test(command) || !pushes.length ? [] : statements.flatMap(({ words: words2 }, n) => {
    const name = pushes.every((p) => p.passed.has(n)) ? madeBranch(words2) : void 0;
    return name && !statements.slice(n + 1, statements.lastIndexOf(pushes.at(-1)) + 1).some((s) => undoes(s.words, name)) ? [name] : [];
  }));
  line = { lost: lost2, made: made2, plain: lost2 || !shLine ? null : plainFolders(command), found: lookupFolders(command) };
  lineFolders.set(command, line);
  return line;
}
function pushFolders(command, options, rest) {
  const line = readLine(command), found = line.plain?.pushes.has(pushKey(options, rest)) ? { dirs: line.plain.dirs, envs: [] } : line.found;
  lost = line.lost && !options.some((a, i) => options[i - 1] === "-C" && isAbsolute2(homed(a)));
  made = lost ? line.made : /* @__PURE__ */ new Set();
  if (found === null) return null;
  const placed = found.dirs.map((dir) => repositoryFolders(options, dir, found.envs));
  if (placed.includes(null)) return null;
  const all = [...new Set(placed.flat())];
  return all.every((dir) => existsSync2(dir)) ? all : null;
}
var nothing = (error, no, repository = true) => {
  const { status } = error;
  return status === no || repository && status === 128;
};
var REMOTE_START = 25e3;
var reads2 = (dir, args, timeout = 5e3) => {
  const git = gitProgram();
  if (!git) throw new Error("git is in no absolute folder of PATH");
  return sh(dir, git, ["--no-optional-locks", "--no-replace-objects", "-c", `core.hooksPath=${devNull}`, "-c", "core.fsmonitor=false", ...args], timeout, { LC_ALL: "C" });
};
function ask(dir, args, no, env, repository = true) {
  const key2 = JSON.stringify([dir, args]);
  if (!known2.has(key2)) {
    charge(args[0] === "ls-remote" ? REMOTE_START : GIT_START);
    try {
      if (args[0] === "ls-remote") lookup(`whether the remote of the push has the tag ${args.at(-1).replace("refs/tags/", "")} (git ls-remote)`, () => hookFreeGit(dir, gitProgram(), 5e3, env)(...args));
      else reads2(dir, args);
      known2.set(key2, true);
    } catch (error) {
      known2.set(key2, nothing(error, no, repository) ? false : null);
    }
  }
  return known2.get(key2) ?? null;
}
var localTag = (name, dir) => FILLED_WORD.test(name) ? false : ask(dir, ["show-ref", "--verify", "--quiet", `refs/tags/${name}`], 1);
var pushUrls = /* @__PURE__ */ new Map();
function pushTargets(remote, dir) {
  const key2 = JSON.stringify([dir, remote]);
  if (!pushUrls.has(key2)) {
    charge(GIT_START);
    try {
      if (remote === "") {
        const names2 = reads2(dir, ["remote"]).split("\n").filter(Boolean);
        const each = names2.length > 8 ? null : names2.map((name) => pushTargets(name, dir));
        pushUrls.set(key2, each === null || each.includes(null) ? null : each.flat());
      } else pushUrls.set(key2, reads2(dir, ["remote", "get-url", "--push", "--all", "--", remote]).split("\n").filter(Boolean));
    } catch (error) {
      pushUrls.set(key2, remote !== "" && error.status === 2 ? [remote] : null);
    }
  }
  return pushUrls.get(key2) ?? null;
}
var isRepository = (dir) => ask(dir, ["rev-parse", "--git-dir"], 128, void 0, false);
function remoteTag(name, remote, dir) {
  if (FILLED_WORD.test(name + remote)) return false;
  const repository = isRepository(dir);
  if (repository !== true) return repository === false ? false : null;
  const urls = pushTargets(remote, dir);
  if (urls === null || urls.some((url) => url.startsWith("-"))) return null;
  const found = urls.map((url) => ask(dir, ["ls-remote", "--exit-code", "--tags", "--", url, `refs/tags/${name}`], 2, { GIT_TERMINAL_PROMPT: "0" }, false));
  return found.includes(true) ? true : found.includes(null) ? null : false;
}
var settings2 = /* @__PURE__ */ new Map();
function settingsOf(dir) {
  let listed = settings2.get(dir);
  if (listed !== void 0) return listed;
  charge(GIT_START);
  try {
    listed = reads2(dir, ["config", "--null", "--get-regexp", "^(push\\.followtags|remote\\..*\\.(push|mirror))$"]);
  } catch (error) {
    listed = nothing(error, 1, false) ? "" : null;
  }
  settings2.set(dir, listed);
  return listed;
}
var FALSE = /^(?:false|no|off|[+-]?0+[kmg]?)$/i;
function configured(dirs) {
  const specs = [];
  let all = false;
  let unsure = false;
  for (const dir of dirs) {
    const listed = settingsOf(dir);
    if (listed === null) {
      unsure = true;
      continue;
    }
    for (const record of listed.split("\0").filter(Boolean)) {
      const [key2 = "", ...rest] = record.split("\n");
      const value = rest.join("\n");
      if (/\.push$/i.test(key2)) specs.push(value);
      else if (rest.length === 0 || !FALSE.test(value.trim()) && value.trim() !== "") all = true;
    }
  }
  return { all, unsure, specs };
}
function pushesLocally(remote, dirs, command) {
  if (!isAbsolute2(remote) || remote.startsWith("//") || unplaced(remote) || /insteadof/i.test(command.replace(/["'\\]/g, ""))) return false;
  const path = whole(remote), there = existsSync2(path);
  if (!there && !readCalls(command).calls.some(([name = "", ...args]) => program2(name) === "git" && args.some((w) => /^(?:init|clone)$/.test(w)) && args.some((w) => `/${remote}`.endsWith(`/${shown(w)}`)))) return false;
  let around = dirname2(path);
  while (!existsSync2(around)) around = dirname2(around);
  try {
    return !(there ? [path, around] : [around]).some(watchedCheckout) && !(dirs ?? [session]).some((dir) => redirected(remote, dir));
  } catch {
    return false;
  }
}
function watchedCheckout(dir) {
  charge(GIT_START);
  try {
    const repo = originRepository(reads2(dir, ["remote", "get-url", "origin"]).trim());
    return repo !== void 0 && (!ownersRead() || isWatched(repo));
  } catch (error) {
    if (nothing(error, 2)) return false;
    throw error;
  }
}
function redirected(path, dir) {
  charge(GIT_START);
  try {
    return reads2(dir, ["config", "--null", "--get-regexp", "^(url\\..*\\.(push)?insteadof|remote\\..*\\.(push)?url)$"]).split("\0").filter(Boolean).some((record) => {
      const [key2 = "", value = ""] = record.split("\n");
      return key2.startsWith("url.") ? path.startsWith(value) : key2.startsWith(`remote.${path}.`);
    });
  } catch (error) {
    if (nothing(error, 1, false)) return false;
    throw error;
  }
}
function destination(rest) {
  let repo = "";
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === "--") return rest[i + 1] ?? repo;
    if (!a.startsWith("-") || a === "-") return a;
    if (a === "--repo") repo = rest[i + 1] ?? "";
    else if (a.startsWith("--repo=")) repo = a.slice(7);
    if (VALUES2.has(a)) i++;
  }
  return repo;
}
function defaultRemote(dir) {
  charge(GIT_START);
  try {
    return reads2(dir, ["for-each-ref", "--points-at=HEAD", "--format=%(HEAD)%(push:remotename)", "refs/heads"]).split("\n").find((line) => line.startsWith("*"))?.slice(1) ?? "";
  } catch {
    return "";
  }
}
function ownPlace(remote, dir) {
  const urls = dir === null ? [remote] : pushTargets(remote, dir);
  const every = dir === null ? [] : pushTargets("", dir) ?? [], origin = dir === null ? null : pushTargets("origin", dir)?.[0] ?? null;
  if (!urls?.length) return false;
  if (every.length && every.every((url) => urls.includes(url))) return true;
  const ownerOf = (url) => {
    const at = originOf(url);
    return at && `${at.provider}:${at.repo.split("/", 1)[0].toLowerCase()}`;
  };
  const owner = origin === null ? void 0 : ownerOf(origin);
  return urls.every((url) => {
    if (/^(?:file:\/\/|[/~]|\.\.?(?:\/|$))/.test(url) || dir !== null && !url.includes(":") && existsSync2(resolve4(dir, url))) return true;
    const repo = originRepository(url);
    return url === origin || repo !== void 0 && (owner !== void 0 && ownerOf(url) === owner || ownersRead() && isWatched(repo));
  });
}
function pushesElsewhere(rest, dirs) {
  const named3 = destination(rest);
  if (named3 === "origin") return false;
  const here = (dirs ?? []).filter((dir) => isRepository(dir));
  if (named3 !== "") return here.length ? here.some((dir) => !ownPlace(named3, dir)) : !ownPlace(named3, null);
  return here.some((dir) => {
    const remote = defaultRemote(dir);
    return remote !== "" && remote !== "origin" && !ownPlace(remote, dir);
  });
}
var TAGS = /^(?:refs\/)?tags\//;
function kind(word, name) {
  if (TAGS.test(word)) return { tag: word.replace(TAGS, "") };
  if (word.includes("*")) {
    const fixed = word.slice(0, word.indexOf("*"));
    return ["refs/tags/", "tags/"].some((tags) => tags.startsWith(fixed) || fixed.startsWith(tags)) ? "unread" : "other";
  }
  return word.startsWith("refs/") ? "other" : name(word);
}
function pushedTags(rest, dirs, fresh, set, maybeSet) {
  const words2 = [];
  let all = set;
  let remove = false;
  let force = false;
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === "--") {
      words2.push(...rest.slice(i + 1));
      break;
    }
    if (!a.startsWith("-") || a === "-") {
      words2.push(a);
      continue;
    }
    if (pushesAllTags(a)) all = true;
    if (!/^-o./.test(a)) {
      if (deletes(a)) remove = true;
      if (/^--force/.test(a) || /^-[a-z0-9]*f[a-z0-9]*$/i.test(a)) force = true;
    }
    if (VALUES2.has(a)) i++;
  }
  const tags = [];
  let unread = all;
  let unsure = maybeSet || dirs === null;
  const take = (ref) => {
    if (ref === "other") return;
    if (ref === "unsure") {
      unsure = true;
      return;
    }
    const name = ref === "unread" ? void 0 : plainTag(ref.tag);
    if (name === void 0) unread = true;
    else tags.push(name);
  };
  const local = (name) => {
    if (fresh || dirs === null) return "unsure";
    const found = dirs.map((dir) => localTag(name, dir));
    return found.includes(true) ? { tag: name } : found.includes(null) ? "unsure" : "other";
  };
  const branch = (word, name = word.replace(/[~^].*$/, "")) => /^(?:HEAD|@|[0-9a-f]{40})$/.test(name.replace(/@\{.*$/, "") || "@") || (dirs ?? []).some((dir) => [`refs/heads/${name}`, `refs/remotes/origin/${name}`].some((ref) => ask(dir, ["show-ref", "--verify", "--quiet", ref], 1) === true));
  const placed = (names2) => (name) => {
    const ref = names2(name);
    return lost && ref === "other" && !FILLED_WORD.test(name) && !(names2 === local && made.has(name.replace(/[~^].*$/, ""))) && !branch(name) ? "unsure" : ref;
  };
  const remote = words2[0] ?? "";
  const remoteOrLocal = (name) => {
    const here = local(name);
    if (dirs === null || here !== "other") return here;
    if (unread || unsure) return "other";
    const found = [];
    for (const dir of dirs) {
      found.push(remoteTag(name, remote, dir));
      if (found.at(-1) !== false) break;
    }
    return found.includes(true) ? { tag: name } : found.includes(null) ? "unsure" : "other";
  };
  const none = () => "other";
  const specs = words2.slice(1);
  const parse = (list, names2) => {
    for (let i = 0; i < list.length; i++) {
      const forced = force || list[i].startsWith("+");
      const spec = list[i].replace(/^\+/, "");
      if (spec === "tag" && i + 1 < list.length) {
        take({ tag: list[++i].replace(/^\+/, "") });
        continue;
      }
      const colon = spec.indexOf(":");
      if (colon < 0) {
        take(kind(spec, names2));
        continue;
      }
      const src = spec.slice(0, colon);
      const dst = spec.slice(colon + 1);
      if (src === "") take(kind(dst, placed(remoteOrLocal)));
      else {
        const to = kind(dst, none);
        if (to !== "other" || dst.startsWith("refs/") || dst.includes("*")) take(to);
        else {
          const from2 = kind(src, placed(local));
          take(from2 === "other" ? forced ? placed(remoteOrLocal)(dst) : local(dst) : typeof from2 === "string" ? from2 : { tag: dst });
        }
      }
    }
  };
  parse(specs, placed(remove ? remoteOrLocal : local));
  if (dirs !== null) {
    const found = configured(dirs);
    if (found.all) unread = true;
    if (found.unsure) unsure = true;
    if (!specs.length) parse(found.specs, local);
  }
  return tags.length || unread || unsure ? { tags, unread, unsure, remote } : null;
}

// node_modules/@cedarloom/guard/src/ready.mjs
var UNREAD_REF = { repo: null, n: null, created: false, unread: true };
var REPO2 = /^[\w.-]+\/[\w.-]+$/;
var plainRepo = (values2) => values2.length === 1 && REPO2.test(values2[0]) ? values2[0].toLowerCase() : null;
var EDIT = { values: ["-R", "--repo", "-b", "--body", "-F", "--body-file", "-m", "--milestone", "-t", "--title", "--add-label", "--remove-label", "--add-assignee", "--remove-assignee", "--add-project", "--remove-project"], bools: ["--remove-milestone"] };
function issueWord(word, repo) {
  const [, n] = /^#?([1-9]\d*)$/.exec(word) ?? [];
  if (n) return { repo, n, created: false, unread: false };
  const [, host, at, number] = /^https:\/\/([^/]+)\/([\w.-]+\/[\w.-]+)\/issues\/([1-9]\d*)$/.exec(word) ?? [];
  const gh = (process.env["GH_HOST"] || "github.com").toLowerCase();
  return host && at && number && host.toLowerCase() === gh ? { repo: at.toLowerCase(), n: number, created: false, unread: false } : { repo, n: null, created: false, unread: true };
}
function ghReadyRefs(args) {
  const found = [false, true].flatMap((values2) => {
    const { words: [group, sub], rest } = positionals(args, values2);
    const repo = plainRepo(optionValues(rest, "R", "repo"));
    if (group === "label") return [{ repo, n: null, created: false, unread: true }];
    if (group === "issue" && sub === "create") return [{ repo, n: null, created: true, unread: addsUnread(sub, rest) }];
    if (group === "issue" && sub === "edit") {
      const [first, ...issues] = operandsOf(rest, EDIT.values, EDIT.bools) ?? [];
      return first === sub && issues.length ? issues.map((w) => issueWord(w, repo)).map((ref) => ({ ...ref, unread: ref.unread || addsUnread(sub, rest) })) : [{ repo, n: null, created: false, unread: true }];
    }
    if (group !== "api") return [];
    const { endpoint, input, labelsUnread = input } = ghRequest(rest);
    const parts = pathParts(endpoint);
    const at = parts[0] === "repos" && REPO2.test(`${parts[1]}/${parts[2]}`) ? `${parts[1]}/${parts[2]}` : null;
    if (parts[3] !== "issues") return [{ repo: at, n: null, created: false, unread: true }];
    const n = /^[1-9]\d*$/.test(parts[4] ?? "") ? parts[4] : null;
    return [{ repo: at, n, created: parts.length === 4, unread: labelsUnread || (parts.length === 4 ? input : n === null) }];
  });
  return found.length ? found : [UNREAD_REF];
}
var HASH = /^([\w.-]+(?:\/[\w.-]+)+)#([1-9]\d*)$/;
var issueRef = (word) => {
  const [, repo, n] = HASH.exec(word ?? "") ?? [];
  return repo && n ? { repo: repo.toLowerCase(), n, created: false, unread: false } : UNREAD_REF;
};
function cedarloomReadyRefs(args) {
  const [group, sub] = args;
  if (group === "ready") return [issueRef(operandsOf(args.slice(1), [], [])?.[0])];
  if (group === "queue") return [sub === "add" ? issueRef(operandsOf(args.slice(2), [], [])?.[0]) : UNREAD_REF];
  if (group === "issue" && sub === "edit") {
    const operands2 = operandsOf(args.slice(2), ["--title", "--body", "--body-file", "--add-label", "--remove-label", "--milestone"], ["--clear-milestone", "--json"]);
    return [operands2?.length === 1 && !optionValues(args.slice(2), "", "add-label").some(filledLabel) ? issueRef(operands2[0]) : UNREAD_REF];
  }
  if (group === "issue" && sub === "split") {
    const parent = issueRef(operandsOf(args.slice(2), ["--label"], ["--chain", "--block-parent", "--json"])?.[0]);
    return [{ repo: parent.repo, n: null, created: true, unread: optionValues(args.slice(2), "", "label").some(filledLabel) }];
  }
  return [UNREAD_REF];
}

// node_modules/@cedarloom/guard/src/backlog.mjs
var spreads = (word) => word.includes(SPLIT) || /[*?[{]|\$@/.test(word);
var applies = (args) => args.some((a, i) => a === "--apply" || spreads(a) || fill(a) && args[i - 1] !== "--plan" && !a.startsWith("--plan="));
var runs = (word) => CLI_FILES.has(program2(word)) || CLI_PACKAGE.test(shown(word)) || /^(?:exec|dlx|x|--|--?[a-z][a-z-]*)$/i.test(word);
function unreadPlan(command, calls, reads3, writes) {
  const backlog = calls.filter((words2) => program2(words2[0] ?? "") === "cedarloom" && words2[1] === "backlog" && (words2[2] === "apply" || fill(words2[2] ?? "")));
  const applying = backlog.filter((words2) => words2[2] !== "apply" || applies(words2.slice(3)));
  if (!applying.length) return void 0;
  const own = new Set(backlog), said = new Set(backlog.map((words2) => words2.slice(2).join("\n")));
  const same2 = (words2) => {
    if (own.has(words2)) return true;
    const at = scriptCommand(words2[0] ?? "") ? 0 : RUNNERS.has(program2(words2[0] ?? "")) ? words2.findIndex((word, k) => k > 0 && !runs(word)) : -1;
    return at >= 0 && (words2[at] === "backlog" || scriptCommand(words2[at]) === "backlog") && said.has(words2.slice(at + 1).join("\n"));
  };
  const alone = !writes && calls.every((words2) => same2(words2) || reads3(words2) && program2(words2[0] ?? "") !== "cd");
  const moved = /\s-/.test(command.slice(0, command.indexOf("backlog")));
  return applying.find((words2) => !alone || words2[2] !== "apply" || words2.some(spreads) || /^[~=]/.test(planOf(words2)) || moved && !isAbsolute3(planOf(words2)));
}
var planOf = (args) => optionValues(args, "", "plan").at(-1) ?? "";
function approved(args) {
  const plan = JSON.parse(readFileSync6(resolve5(sessionFolder(), planOf(args)), "utf8"));
  return { repo: plan.repo, actions: plan.actions.filter((a) => a.approved === true) };
}
function labelled(args) {
  try {
    const { repo, actions: actions2 } = approved(args);
    return actions2.filter((a) => a.kind === "labels").map((a) => ({ ref: typeof a.issue === "number" ? issueRef(`${String(repo)}#${a.issue}`) : UNREAD_REF, add: a.add ?? [] }));
  } catch {
    return [];
  }
}
function backlogReadyRefs(args) {
  const refs = labelled(args).filter(({ add }) => readyLabel(add)).map(({ ref }) => ref);
  return refs.length ? refs : [UNREAD_REF];
}
var backlogRisks = (args) => labelled(args).flatMap(({ ref, add }) => risksNamed(add).map((label) => ({ ...ref, label })));
function backlogCategory(args, allow) {
  if (!applies(args)) return null;
  let repo;
  let actions2;
  try {
    ({ repo, actions: actions2 } = approved(args));
  } catch {
    return held("cedarloom-plan-unread") ? "cedarloom-plan-unread" : null;
  }
  const labels = actions2.filter((a) => a.kind === "labels");
  const added = labels.flatMap((a) => a.add ?? []);
  if ((ownerLabel(added) || riskLabelIn(labels.flatMap((a) => a.remove ?? []))) && held("cedarloom-owner-label")) return "cedarloom-owner-label";
  if (!allow && actions2.some((a) => a.kind === "close" && a.reason !== "completed") && held("github-removal")) return "github-removal";
  for (const a of actions2.filter((a2) => a2.kind === "edit" && a2.body !== void 0)) {
    if ((resolveConfig({ project: null, repo: String(repo) }).providers.issues !== "github" || heldEdit({ refs: [issueRef(`${String(repo)}#${String(a.issue)}`)], exact: [String(a.body)] })) && !allow && held("github-body")) return "github-body";
  }
  const texts = actions2.flatMap((a) => [a.body, a.note]).filter((t) => t !== void 0);
  if (texts.length && resolveConfig({ project: null, repo: String(repo) }).providers.issues === "gitlab") {
    for (const text of texts) {
      const quick = quickCategory(String(text), allow);
      if (quick) return quick;
    }
  }
  return readyLabel(added) && held("cedarloom-ready") ? "cedarloom-ready" : null;
}

// node_modules/@cedarloom/guard/src/cedarloom.mjs
var SETTINGS = "Ask the owner: give them that command in full, to run in a terminal in the same folder, or they change it in the app. A project config change (`--scope project`) goes in a pull request.";
var OWNER_GRANTS = "Where that refuses an action without a grant, ask the owner: they run it with --confirm, or grant it with `cedarloom ext grant <id> <action>`.";
var TEXTS2 = {
  "cedarloom-merge": { description: "cedarloom merge or a cedarloom gate decision, the owner's merge or approval of a pull request", reason: "The owner runs `cedarloom merge` or `cedarloom gate` in a terminal, or decides in the app: tell them which pull requests wait for it.", match: "cedarloom merge of a pull request, and cedarloom gate approve and reject", examples: { refused: ["cedarloom merge"], passes: ["cedarloom merge off o/r"] } },
  "guard-settings": { description: "a change of the owner's settings (cedarloom config set of guard, features.guard or a key above one, or cedarloom config import, which change the guard itself)", reason: SETTINGS, match: "cedarloom config set of guard, features.guard or a key above one outside the project scope, cedarloom config import, and a call whose key, scope or command the shell, xargs, find -exec or parallel fills in, which may name one", examples: { refused: ["cedarloom config set features.guard false"], passes: ["cedarloom config show"] } },
  "cedarloom-app": { description: "a way for a session to change the owner's settings through the app", reason: "The owner changes settings in the app: tell them what to change. To look at the app, start it with `cedarloom-app --no-open` alone: an app that a session starts only reads.", match: "A start of the app outside the session's environment, a write to the app's API and a read of its one-time link", examples: { refused: ['curl -X POST http://127.0.0.1:4000/api/settings -H "x-cedarloom-csrf: x"', "sudo cedarloom-app"], passes: ["cedarloom-app --no-open", "curl http://127.0.0.1:4000/api/config"] } },
  "cedarloom-owner-settings": { description: "a change of the owner's settings (cedarloom config set of an owner setting, ext set, merge on, config migrate, update --migrate-config, watch or hooks add or remove, watch restore, chat connect or disconnect, mode other than off, cap, setup --yes or --apply, flow save or delete of a user template, or scorer new, copy, edit or reset)", reason: SETTINGS, match: "cedarloom config set of an owner setting outside the project scope, ext set, merge on, config migrate, update --migrate-config, watch and hooks add and remove, watch restore, chat connect and disconnect, mode but to off, cap, setup with --yes or --apply, flow save and delete of a user template, and scorer new, copy, edit and reset", examples: { refused: ["cedarloom watch add o/r", "cedarloom update --migrate-config"], passes: ["cedarloom mode o/r off", "cedarloom update"] } },
  "cedarloom-config-edit": { description: "a change of a user or local config setting (cedarloom config set, with --scope host this machine's limits, or triggers enable, disable or remove, outside the project scope)", reason: "Give the owner the `cedarloom config set` command to run, or put a project setting in a pull request (`--scope project`); the owner sets autonomy.actions.configEdits to notify or allow in the user config to let sessions write it.", match: "cedarloom config set of any other setting, and triggers enable, disable and remove, outside the project scope", examples: { refused: ["cedarloom config set models.light standard"], passes: ["cedarloom config set --scope project models.light standard"] } },
  "cedarloom-model": { description: "cedarloom model, the owner's model override of a task, which may raise its spend", reason: "The owner sets a model override with `cedarloom model set` or in the app: tell them which task needs which model and why.", match: "cedarloom model, but its list and choices", examples: { refused: ["cedarloom model set o/r#5 model:frontier"], passes: ["cedarloom model"] } },
  "cedarloom-tell": { description: "cedarloom tell or a handback with a summary, the user's note to a worker", reason: 'The user sends a worker a note with `cedarloom tell <owner/repo#n> "<note>"` or in the app: tell them which task needs which note and why. A handback without --summary passes.', match: "cedarloom tell, and cedarloom handback with --summary or with words the shell fills in", examples: { refused: ['cedarloom tell o/r#5 "use the old parser"', "cedarloom handback o/r#5 --summary done"], passes: ["cedarloom handback o/r#5"] } },
  "cedarloom-retry": { description: "cedarloom retry, the user's restart of a failed ticket or of a pull request whose follow-ups stopped", reason: "The user retries with `cedarloom retry <owner/repo#n>` or in the app: tell them which task needs it and why.", match: "cedarloom retry", examples: { refused: ["cedarloom retry o/r#5"], passes: ["cedarloom retry --help"] } },
  "cedarloom-try": { description: "cedarloom try, which runs a pull request's code as the user, outside any sandbox", reason: "The user runs `cedarloom try <owner/repo#n>` in a terminal: tell them which pull request to try and what to look at.", match: "cedarloom try", examples: { refused: ["cedarloom try o/r#5"], passes: ["cedarloom try --help"] } },
  "cedarloom-ext-approve": { description: "cedarloom ext approve, ext grant or ext run --confirm, the owner's approval of outside extension code or of running an extension's action without asking", reason: "The owner runs `cedarloom ext approve <id>`, `cedarloom ext grant <id> <action>` or `cedarloom ext run <id> <action> --confirm` themselves after reviewing the extension.", match: "cedarloom ext approve, ext grant and ext run --confirm", examples: { refused: ["cedarloom ext approve acme"], passes: ["cedarloom ext list"] } },
  "cedarloom-ext-run": { description: "a direct run of a file of an extension, which skips the approval or switch and the grant `cedarloom ext run` checks", reason: `Run its command or action with \`cedarloom ext run <id> <action>\`; \`cedarloom ext list\` names them. ${OWNER_GRANTS}`, match: "A program or a script in the folder of an installed or built-in extension, run by its path, also from that folder, through an interpreter or through a link", examples: { refused: ["~/.local/state/cedarloom/extensions/acme/bin/sync.mjs"], passes: ["cedarloom ext run acme sync"], when: "the extension acme is installed" } },
  "agent-sign-in": { description: "a start of an agent's sign-in, which changes the account every session and worker runs on", reason: "The owner signs in on the Accounts page of the app or in a terminal of their own: tell them which agent needs it.", match: "cedarloom sign-in, and an agent CLI's own sign-in command, such as claude auth login and codex login", examples: { refused: ["cedarloom sign-in claude --confirm", "claude auth login", "codex login"], passes: ["cedarloom accounts", "claude auth status", "codex login status"] } },
  "cedarloom-ready": { ...SHARED.ready, description: "an addition of the ready label or to the queue, which starts work on an issue", match: "cedarloom ready, queue add, and issue edit, issue split and backlog apply that add the ready label", examples: { refused: ["cedarloom ready o/r#5", "cedarloom queue add o/r#5"], passes: ["cedarloom ready-check issue.md", "cedarloom queue remove o/r#5"] } },
  "cedarloom-owner-label": { ...SHARED.ownerLabel, match: "cedarloom issue edit, issue split and backlog apply that add an owner's label or remove a risk label", examples: { refused: ["cedarloom issue edit o/r#5 --add-label cl:uncapped"], passes: ["cedarloom issue edit o/r#5 --add-label bug"] } },
  "cedarloom-host-call": { description: "a write through the cedarloom command's packages/providers/src/call.mts, which merges, labels or files what the guard cannot read", reason: "Make the call with the host's own CLI, which the guard reads, or leave it to the owner.", match: "A writing operation of the cedarloom command's host call script", examples: { refused: ["node packages/providers/src/call.mts issues addLabel < calls.json"], passes: ["node packages/providers/src/call.mts issues view < calls.json"] } },
  "cedarloom-plan-unread": { description: "cedarloom backlog apply of a plan the guard cannot read", reason: "Write the plan in a call of its own, then apply it in the next, alone and by its literal absolute path.", match: "cedarloom backlog apply --apply of a plan that is missing, or that the same command may change", examples: { refused: ["cedarloom backlog apply --plan missing.json --apply"], passes: ["cedarloom backlog apply --plan missing.json"] } }
};
var asksHelp = (args) => (args.length === 2 || args.length === 3) && ["--help", "-h"].includes(args.at(-1)) && args.slice(0, -1).every((word) => /^[a-z][a-z-]*$/.test(word));
function cliCategory(args, command, allow) {
  if (asksHelp(args)) return null;
  if (args[0] === "uninstall" && held("guard-switch")) return "guard-switch";
  if (args[0] === "merge" && !["on", "off"].includes(args[1] ?? "") && held("cedarloom-merge")) return "cedarloom-merge";
  if (args[0] === "gate" && (["approve", "reject"].includes(args[1] ?? "") || filled(args[1] ?? "")) && held("cedarloom-merge")) return "cedarloom-merge";
  if (args[0] === "backlog" && args[1] === "apply") return backlogCategory(args.slice(2), allow);
  if ((args[0] === "merge" && args[1] === "on" || args[0] === "config" && args[1] === "migrate" || args[0] === "update" && args.slice(1).some((a) => a === "--migrate-config" || filled(a)) || ["watch", "hooks"].includes(args[0] ?? "") && ["add", "remove", "restore"].includes(args[1] ?? "") || args[0] === "chat" || args[0] === "mode" && args[2] !== "off" || args[0] === "cap") && held("cedarloom-owner-settings")) return "cedarloom-owner-settings";
  if (args[0] === "setup" && (args.includes("--yes") || applies(args.slice(1).map((a) => a.replace(/\$\{(\w+)\}/g, "$$$1")))) && held("cedarloom-owner-settings")) return "cedarloom-owner-settings";
  if (((args[0] ?? "").includes(FILLED) || args[0] === "config" && (args[1] ?? "").includes(FILLED)) && held("guard-settings")) return "guard-settings";
  if (["hooks", "merge", "watch", "triggers"].includes(args[0] ?? "") && (args[1] ?? "").includes(FILLED) && held("cedarloom-owner-settings")) return "cedarloom-owner-settings";
  if (args[0] === "config" && args[1] === "import" && held("guard-settings")) return "guard-settings";
  const edit = args[0] === "config" && args[1] === "set" || args[0] === "triggers" && (["enable", "disable", "remove"].includes(args[1] ?? "") || (args[1] ?? "").includes(FILLED));
  if (edit && !["--help", "-h"].includes(args.slice(2).join(" "))) {
    const [named3, key2 = ""] = scoped(args.slice(2));
    const scope = named3 === "project" && OTHER_CONFIG.test(command) ? "user" : named3;
    const guards = args[0] === "config" && (key2 === "" || mayGuard(key2));
    const unread = scope?.includes(FILLED) || key2.includes(FILLED);
    if (unread || scope !== "project" && ownerSetting([...scope === "owner" || scope === "local" ? ["owners", "*"] : [], ...args[0] === "config" ? key2.split(".") : ["flow", "triggers", key2]])) {
      if (guards && held("guard-settings")) return "guard-settings";
      if (held("cedarloom-owner-settings")) return "cedarloom-owner-settings";
    }
    if (scope !== "project" && held("cedarloom-config-edit", args[0] === "config" && !unread ? key2 : void 0)) return "cedarloom-config-edit";
  }
  if (args[0] === "flow" && (args[1] === "save" || args[1] === "delete" || (args[1] ?? "").includes(FILLED))) {
    const rest = args.slice(2);
    const scopes = rest.flatMap((a, i) => a === "--scope" ? [rest[i + 1]] : a.startsWith("--scope=") ? [a.slice("--scope=".length)] : []);
    if (scopes.some((scope) => scope === void 0 || scope === "user" || scope.includes(FILLED)) && held("cedarloom-owner-settings")) return "cedarloom-owner-settings";
  }
  if (args[0] === "scorer") {
    const at = args.findIndex((a, i) => i > 0 && !a.startsWith("-") && args[i - 1] !== "--count" && args[i - 1] !== "--repo" && args[i - 1] !== "--rubric");
    const words2 = args.slice(1, at < 0 ? args.length : at + 1);
    if ((["new", "copy", "edit", "reset"].includes(words2.at(-1) ?? "") || words2.some(filled)) && held("cedarloom-owner-settings")) return "cedarloom-owner-settings";
  }
  if (args[0] === "model" && !["choices", "list"].includes(args.slice(1).find((a) => a !== "--json") ?? "list") && held("cedarloom-model")) return "cedarloom-model";
  if ((args[0] === "tell" || args[0] === "handback" && args.slice(1).some((a) => a.startsWith("--summary") || filled(a))) && held("cedarloom-tell")) return "cedarloom-tell";
  if (args[0] === "retry" && held("cedarloom-retry")) return "cedarloom-retry";
  if (args[0] === "try" && held("cedarloom-try")) return "cedarloom-try";
  if (args[0] === "ext" && args[1] === "set" && held("cedarloom-owner-settings")) return "cedarloom-owner-settings";
  if (args[0] === "ext" && (args[1] === "approve" || args[1] === "grant" || args[1] === "run" && args.slice(2).some((a) => a === "--confirm" || filled(a)) || filled(args[1] ?? "")) && held("cedarloom-ext-approve")) return "cedarloom-ext-approve";
  if (args[0] === "ext" && filled(args[1] ?? "") && held("cedarloom-owner-settings")) return "cedarloom-owner-settings";
  if (args[0] === "sign-in" && held("agent-sign-in")) return "agent-sign-in";
  if (args[0] === "ready" && !["--help", "-h"].includes(args[1] ?? "") && held("cedarloom-ready")) return "cedarloom-ready";
  if (args[0] === "queue" && (args[1] === "add" || filled(args[1] ?? "")) && held("cedarloom-ready")) return "cedarloom-ready";
  if (args[0] === "issue" && (args[1] === "edit" || args[1] === "split")) {
    const flag = args[1] === "edit" ? "add-label" : "label";
    const labels = optionValues(args.slice(2), "", flag).flatMap((v) => v.split(/[;,]/));
    if (ownerLabel(labels) && held("cedarloom-owner-label")) return "cedarloom-owner-label";
    if (args[1] === "edit" && riskLabelIn(optionValues(args.slice(2), "", "remove-label")) && held("cedarloom-owner-label")) return "cedarloom-owner-label";
    if (readyLabel(labels) && held("cedarloom-ready")) return "cedarloom-ready";
  }
  return null;
}
var mayGuard = (key2) => key2.includes(FILLED) && /^(?:$|[^.]*[$`\0]|(?:guard|features|repos|owners)(?:\.|$))/.test(key2) || guardSetting(key2.split("."));
function scoped(rest) {
  const at = rest.flatMap((a, i) => a === "--scope" || a.startsWith("--scope=") ? [i] : []);
  const scopes = at.map((i) => rest[i] === "--scope" ? rest[i + 1] : rest[i]?.slice("--scope=".length));
  const scope = scopes.length ? scopes.find((s) => s !== "project") ?? "project" : "user";
  return [scope, rest.filter((a, i) => !a.startsWith("-") && !at.some((j) => i === j || rest[j] === "--scope" && i === j + 1))[0]];
}
var callCategory = ([capability = "", operation = ""]) => (capability === "repository" || capability === "issues") && OPERATIONS[capability].writes.includes(operation) && held("cedarloom-host-call") ? "cedarloom-host-call" : null;

// node_modules/@cedarloom/guard/src/git.mjs
var TEXTS3 = {
  "git-alias-unread": { description: "a git alias the guard cannot read: from an environment variable, or in a chain of aliases too long", reason: SHARED.ownerDoes, match: "A git alias set from the environment, by a value the shell fills in, or through a long chain of aliases", examples: { refused: ['git -c "alias.p=$ALIAS" p'], passes: ["git -c alias.s=status s"] } },
  "git-credentials": { description: "a command that prints or changes the gh token", reason: SHARED.ownerDoes, match: "git credential fill, and the get of a credential helper", examples: { refused: ["git credential fill"], passes: ["git config credential.helper"] } },
  "git-tag-push": { ...SHARED.release, match: "A git push that names a tag or sends all tags, by its words or by the settings of the repository", examples: { refused: ["git push origin --tags"], passes: ["git push origin HEAD"], when: "no setting of the repository makes a push send tags" } },
  "git-push-unread": { description: "a push it cannot read", reason: "The guard cannot tell whether this is a branch or a tag; push it as one command of its own, from inside the repository. If that is refused too, ask the owner to push it.", match: "A git push that may hold a tag, where the guard cannot tell", examples: { refused: ["git fetch --tags && git push origin topic"], passes: ["git push origin topic"], when: "topic is a branch" } },
  "git-push-elsewhere": { description: "a push to a repository of another owner than origin's, or to a remote it cannot read", reason: "Push to origin, or write out the remote. The owner pushes elsewhere themselves, or sets `guard.rules.git-push-elsewhere.action` to `allow` or `ask` in a terminal, with `cedarloom config set`.", match: "A git push to an address or a remote that is not on this machine, not of the owner of origin, not the only remote of the repository and not a repository the watcher reads", examples: { refused: ["git push https://example.com/p/q.git HEAD"], passes: ["git push origin HEAD", "git push ../backup.git HEAD"] } }
};
var WORD = String.raw`(?:"[^"]*"|'[^']*'|\\.|[^\s;&|)"'\\])+`;
var GIT_OPTION = String.raw`-${WORD}(?:\s+(?!-)${WORD})?`;
var SETS_PUSH = /\bpush\.followtags\b|\bremote\.[^=;&|\n]*?\.(?:push|mirror)\b|\bremote\b[^;&|\n]*--mi\w*|\binclude(?:if)?\.[^=\n]*path\b|\b(?:GIT_CONFIG\w*|XDG_CONFIG_HOME|HOME)=|(?:>|\b(?:tee|sed|cp|mv|perl|python\d*|node|echo|printf|ln|dd|install)\b|\bgit\s+config\s+(?:-f|--file))[^\n]*(?:\.git\/config|\.gitconfig|\bgit\/config)\b/i;
var MAKES_TAGS = new RegExp(String.raw`\bgit\s+(?:${GIT_OPTION}\s+)*(?:(?:tag|clone|fast-import)(?=[\s;&|)]|$)|bundle\s+unbundle(?=[\s;&|)]|$)|(?:fetch|pull)\s[^;&|\n]*(?:(?<=\s)--ta\w*|(?<=\s)-[a-zA-Z0-9]*t[a-zA-Z0-9]*(?=[\s;&|)]|$)|(?<=\s)tag\s|refs\/tags\/)|update-ref\s[^;&|\n]*(?:tags\/|--s\w*)|symbolic-ref\s[^;&|\n]*tags\/)`);
var bare = (command) => command.replace(/["'\\]/g, "");
var plainGit = (command) => command.replace(/"[^"\s]*"|'[^'\s]*'|\\[^\s]/g, (m) => m[0] === "\\" ? m.slice(1) : m.slice(1, -1));
var LONGEST = 2e4;
function gitCategory(args, command) {
  let i = 0;
  const unread = /* @__PURE__ */ new Set();
  for (; (args[i] ?? "").startsWith("-"); i += GIT_VALUES.has(args[i] ?? "") ? 2 : 1) {
    const env = args[i] === "--config-env" ? args[i + 1] : args[i]?.startsWith("--config-env=") ? args[i]?.slice(13) : void 0;
    if (env !== void 0 && /^alias\./i.test(env)) unread.add((env.slice(6).split("=")[0] ?? "").toLowerCase());
  }
  const sub = (args[i] ?? "").toLowerCase();
  if ((unread.has(sub) || args[0] === DEEP_ALIAS) && held("git-alias-unread")) return "git-alias-unread";
  const rest = args.slice(i + 1);
  if (args.slice(0, i).some((a, k) => args[k - 1] === "-c" && filled(a)) && held("git-alias-unread")) return "git-alias-unread";
  if (sub.startsWith("credential") && (rest.includes(sub === "credential" ? "fill" : "get") || rest.some(filled)) && held("git-credentials")) return "git-credentials";
  const options = args.slice(0, i);
  const huge = command.length > LONGEST;
  const set = options.some((a, k) => /^(push\.followtags|remote\..*\.(push|mirror))(=|$)/i.test(a) && options[k - 1] === "-c") || options.some((a, k) => /^(push\.followtags|remote\..*\.(push|mirror))=/i.test(options[k - 1] === "--config-env" ? a : a.startsWith("--config-env=") ? a.slice(13) : ""));
  const fresh = huge || [command, plainGit(command), bare(command)].some((text) => MAKES_TAGS.test(text));
  const dirs = sub === "push" && !huge ? pushFolders(command, options, rest) : null, maybeSet = huge || SETS_PUSH.test(bare(command));
  const pushed = sub === "push" ? pushedTags(rest, dirs, fresh, set, maybeSet) : null;
  if (pushed && [...pushed.tags, ...pushed.unread ? [void 0] : []].some((tag) => held("git-tag-push", tag))) return "git-tag-push";
  if (pushed?.unsure && held("git-push-unread") && (maybeSet || !pushesLocally(pushed.remote, dirs, command))) return "git-push-unread";
  return sub === "push" && held("git-push-elsewhere") && pushesElsewhere(rest, dirs) ? "git-push-elsewhere" : null;
}

// node_modules/@cedarloom/guard/src/judges.mjs
var JUDGES = {
  gh: ghCategory,
  glab: (args, command, allow) => forge("gitlab").glabCategory(args, command, allow),
  gt: (args, command, allow) => forge("gitea").gtCategory(args, command, allow),
  fj: (args, command, allow) => forge("gitea").fjCategory(args, command, allow),
  tea: (args, command, allow) => forge("gitea").teaCategory(args, command, allow),
  az: (args, command, allow) => forge("azure").azCategory(args, command, allow) ?? azRestCategory(args, command, allow),
  acli: (args, command, allow) => forge("jira").acliCategory(args, command, allow),
  git: gitCategory,
  cedarloom: cliCategory,
  ...Object.fromEntries(CALL_FILES.map((name) => [name, callCategory])),
  ...Object.fromEntries(Object.keys(CLIENTS).map((name) => [name, (args, command, allow) => httpCategory(name, args, command, allow)]))
};
var PROGRAMS = Object.entries(JUDGES).filter(([name]) => !CALL_FILES.includes(name)).map(([, judge2]) => judge2);
var anyJudge = (args, command, allow) => firstRefused(PROGRAMS.map((judge2) => judge2(args, command, allow)));
var judgeOf = ([first = ""]) => JUDGES[program2(first)] ?? (filled(first) ? anyJudge : void 0);
var FORGE_OF = { glab: "gitlab", gt: "gitea", fj: "gitea", tea: "gitea", az: "azure", acli: "jira" };
async function loadForges(calls) {
  for (const words2 of calls) {
    if (judgeOf(words2) === anyJudge) return load(FORGES);
    const [first = "", ...args] = words2.map((w) => w.replaceAll(SPLIT, ""));
    const own = FORGE_OF[program2(first)];
    if (own) await load([own]);
    if (program2(first) === "cedarloom" && args[0] === "backlog") await load(["gitlab"]);
    await load(forgesOf(program2(first), args));
  }
}

// node_modules/@cedarloom/guard/src/logged.mjs
var SECRET_OPTION = /^(?:-[HuabU]|--(?:header|user|auth|cookie|proxy-user|proxy-header|oauth2-bearer))$/;
var logged = (words2) => shown(words2.map((w, i) => SECRET_OPTION.test(words2[i - 1] ?? "") ? "[redacted]" : w.replace(/^(-[HuabU]|--(?:header|user|auth|cookie|proxy-user|proxy-header|oauth2-bearer)=).+/s, "$1[redacted]")).join(" "));
function actions(calls, command, source, refused, met) {
  const asks = met.filter(({ answer }) => answer === "ask"), ranked = [...asks, ...met.filter((m) => !asks.includes(m))].map((m) => ({ ...m, texts: new Set(m.calls.map(logged)) }));
  const as = ({ rule, answer, layer }) => ({ rule, answer, layer });
  const seen = /* @__PURE__ */ new Set();
  const entries = [];
  for (const words2 of calls) {
    const text = logged(words2);
    if (seen.has(text)) continue;
    seen.add(text);
    const judge2 = () => JUDGES[program2(words2[0] ?? "")]?.(words2.slice(1), command, false) ?? null;
    const judged2 = everyHeld(judge2), found = actionOf(words2, judged2);
    if (!found) continue;
    const own = refused ? met[0] : ranked.find((m) => m.texts.has(text) || !isOwn(m.rule) && onlyHeld(m.rule, judge2) === m.rule) ?? asks[0];
    entries.push({ ...found, refused, ...own && as(own), command: text, ...judged2?.endsWith("-token") && { kind: callKind(words2), command: callShape(words2) } });
  }
  for (const m of met) {
    if (entries.some(({ rule }) => rule === m.rule)) continue;
    const shapes = new Set((refused || !m.calls.length ? calls : m.calls).map(callShape));
    entries.push({ kind: source.tool, action: refusalAction(m.rule), refused, ...as(m), command: source.paths.join(" ") || [...shapes].join("; ") });
  }
  return entries;
}
function callerOf(agent, { session: session2, folder: folder2 }, origin, env) {
  const worker = isAgent(agent) && HOSTS[agent].workerSettings && !env["CEDARLOOM_WORKER"] ? void 0 : workerAt(folder2, env);
  const repo = worker?.repo ?? origin();
  return { ...isAgent(agent) ? { agent } : {}, ...typeof session2 === "string" && /^[\w.:@-]{1,100}$/.test(session2) ? { session: session2 } : {}, ...repo === void 0 ? {} : { repo }, ...worker };
}
var REMOVAL_REPO = /(?:^|\s)(?:-R|--repo)[ =](\S+)|\brepos\/([\w.-]+\/[\w.-]+)|\/\/[^/\s]+\/([\w.-]+(?:\/[\w.-]+)+?)\/(?:-\/)?(?:issues|work_items|pull)/;
var REMOVAL_ISSUE = /(?:^|[\s/#=])(\d+|[A-Z][A-Z0-9]*-\d+)(?=$|[\s?/"'])/;
function removalTarget(call, origin) {
  const [, flag, endpoint, url] = REMOVAL_REPO.exec(call) ?? [];
  return [flag ?? endpoint ?? url ?? (/^(?:gh|glab|gt|fj|tea) /.test(call) ? origin() : void 0) ?? "?", REMOVAL_ISSUE.exec(call)?.[1] ?? "?"];
}

// node_modules/@cedarloom/guard/src/ready-call.mjs
function readyCall(words2) {
  const [name = "", ...args] = words2;
  if (program2(name) === "gh") return { refs: ghReadyRefs(args), record: true };
  if (program2(name) === "cedarloom") return { refs: args[0] === "backlog" ? backlogReadyRefs(args.slice(2)) : cedarloomReadyRefs(args), record: args[0] !== "issue" };
  return { refs: [UNREAD_REF], record: true };
}
var riskRefs = (words2) => program2(words2[0] ?? "") === "cedarloom" && words2[1] === "backlog" ? backlogRisks(words2.slice(3)) : risksNamed(words2).flatMap((label) => readyCall(words2).refs.map((ref) => ({ ...ref, label })));
function relabels([name = "", ...args]) {
  const run = program2(name), writes = ({ method }) => method !== "GET" && method !== "HEAD";
  if (run === "cedarloom") return args[0] === "backlog" || args[0] === "issue" && args[1] === "edit";
  if (run !== "gh") return CLIENTS[run]?.(args).requests.some(writes) ?? false;
  return [false, true].some((values2) => {
    const { words: [group, sub], rest } = positionals(args, values2);
    if (group !== "api") return group === "issue" && sub === "edit";
    const { method, fields, input } = ghRequest(rest);
    return writes({ method: method || (fields.length || input ? "POST" : "GET") });
  });
}
function readyTargets(refs, added) {
  const seen = /* @__PURE__ */ new Set();
  return refs.filter((r) => !seen.has(JSON.stringify(r)) && seen.add(JSON.stringify(r))).map(({ repo, n, created, unread }) => {
    if (created) return { repo, n: null, labels: unread ? null : [], added: [] };
    if (n === null || repo === null || unread || added === null) return { repo, n, labels: null, added: [] };
    try {
      const issue = JSON.parse(runGh(["issue", "view", n, "-R", repo, "--json", "labels"]));
      return { repo, n, labels: issue.labels.map((l) => l.name), added: added.get(`${repo}#${n}`) ?? [] };
    } catch {
      return { repo, n, labels: null, added: [] };
    }
  });
}

// node_modules/@cedarloom/guard/src/app-calls.mjs
var NAMES_APP = /(?:^|[^\w-])(?:cedarloom-app(?!\.(?:html|png|md)\b)|@cedarloom\/app)(?![\w-])/;
var MARK2 = `(?:${SESSION_MARKS.join("|")})\\b`;
var DROPS_MARK = new RegExp(`(?:^|[\\s;&|("'])(?:${MARK2}\\+?=(?!["']?[\\w./-])|(?:-u\\s{0,8}|--unset(?:=|\\s{1,8}))["']?${MARK2}|(?:unset|read|export\\s{1,8}-n|printf\\s{1,8}-v|(?:declare|typeset)\\s{1,8}\\+x)\\s[^;&|\\n]{0,500}?${MARK2})`);
var OTHER_USER = /^(?:sudo|su|doas|runuser)$/;
var STARTERS = /^(?:mise|corepack|volta|direnv|unbuffer|coproc|find)$/;
var LAUNCHERS = /^(?:tmux|screen|zellij|kitty|wezterm|alacritty|ghostty|xterm|gnome-terminal|konsole|pm2|ssh|osascript|open|xdg-open|script|launchctl|systemd-run|systemctl|at|batch|crontab)$/;
var JOBS = /^(?:launchctl|systemctl|at|batch|crontab)$/;
var LOOKS = /^(?:status|show|list|ls|list-\w+|print|read|cat|describe|logs?|wait|is-active|is-enabled|stop|kill|kill-\w+|capture-pane|capturep|has-session|has)$/;
var NODE = /^(?:node|tsx|bun|deno)$/;
var CODE = /^(?:python[\d.]*|perl|ruby|php|osascript)$/;
var CLIENTS2 = /^(?:curl|wget|https?|httpie|xhs?|curlie)$/;
var STARTS = /\b(?:spawn|exec|system|popen)\w*\(|subprocess|\b(?:import|require)\([^)]{0,200}cedarloom-app/i;
var REQUESTS = /\b(?:fetch|requests?|urlopen|urllib|httpx?|axios)\b/;
var CSRF = /x-cedarloom-csrf/i;
var PAGE = /\bopen-(?:(?!source)\w{6}|(?=[^\s/]{0,80}[*?[{$])[^\s/]{1,80})\/["']?(?:cedarloom-app|[^\s/]{0,80}[*?[{$])|state\/cedarloom["']?\/[^\s/]{0,80}[*?][^\s/]{0,80}\/[^\s/]{0,80}\*/;
var STATE = /^\S*\/state\/cedarloom(?:\/|$)/;
var LINK = /#t=|\.html\b/;
var NAMES_ONLY = /^(?:ls|cd|pushd|echo|stat|du)$/;
var namesOnly = (words2) => NAMES_ONLY.test(program2(words2[0] ?? "")) || /^(?:head|tail|wc|sort)$/.test(program2(words2[0] ?? "")) && !words2.slice(1).some((w) => w.includes("/"));
var searches = (words2) => !/^(?:git|gh)$/.test(program2(words2[0] ?? "")) && words2.some((w) => STATE.test(shown(w))) && words2.some((w) => LINK.test(w));
var names = (words2) => words2.some((w) => NAMES_APP.test(shown(w)));
var starts = ([first = "", ...rest]) => names([first]) || (RUNNERS.has(program2(first)) || SHELLS.has(program2(first)) || OTHER_USER.test(program2(first)) || STARTERS.test(program2(first))) && rest.some((w, i) => !w.startsWith("-") && !/^(?:-F|--filter)$/.test(rest[i - 1] ?? "") && names([w]));
function bare2(words2) {
  const programs = words2.map(program2), unset = programs.indexOf("unset");
  if (unset >= 0 && words2.slice(unset + 1).some(filled)) return true;
  const app = words2.findIndex((w) => names([w])), last = words2.findLastIndex((w) => !w.startsWith("-"));
  const at = app >= 0 ? app : SHELLS.has(programs[last] ?? "") ? last : 0;
  const before = programs.slice(0, at), exec = before.indexOf("exec"), env = before.indexOf("env");
  if (before.some((name) => OTHER_USER.test(name)) || exec >= 0 && /^-[a-z]*c/.test(words2[exec + 1] ?? "")) return true;
  return env >= 0 && words2.slice(env + 1, at).some((w, i, options) => /^-(?:$|[0v]*i|-i)/.test(w) || /^(?:-u|--unset)/.test(w) && (filled(w) || filled(options[i + 1] ?? "")));
}
function launches(words2) {
  const name = program2(words2[0] ?? ""), terminal = reads(words2) ? -1 : words2.slice(0, 4).indexOf("terminal");
  if (!LAUNCHERS.test(name) && terminal < 1) return false;
  const rest = words2.slice(Math.max(terminal, 0) + 1), sub = rest.find((w) => !/^--(?:user|no-pager)$/.test(w));
  if ((LOOKS.test(sub ?? "") || name === "crontab" && sub === "-l") && !words2.some((w) => w.endsWith(";"))) return false;
  return JOBS.test(name) || names(/open$/.test(name) ? words2.filter((w) => !/^https?:/.test(w)) : words2);
}
function runsText(words2) {
  const at = /^(?:uv|npx|bunx|pnpm|yarn)$/.test(program2(words2[0] ?? "")) ? words2.findIndex((w) => CODE.test(program2(w)) || NODE.test(program2(w))) : 0;
  const name = program2(words2[at] ?? ""), rest = words2.slice(at + 1);
  return (CODE.test(name) || NODE.test(name)) && (rest.every((w) => w.startsWith("-")) || rest.some((w) => w === "-" || w === "/dev/stdin" || w.startsWith("--input-type")) || rest.some((w) => /^(?:-[a-zA-Z]*[cepr]|--eval|--print|eval)(?:=|$)/.test(w)));
}
function aroundApp(command, raw, calls) {
  if (!/cedarloom/i.test(command)) return false;
  const all = [...raw, ...calls];
  if (all.some(searches) || PAGE.test(command) && (command.includes("<") || !raw.every(namesOnly))) return true;
  if (CSRF.test(command) && (all.some(([first = ""]) => CLIENTS2.test(program2(first))) || REQUESTS.test(command) && /127\.0\.0\.1|localhost/.test(command) && all.some(runsText))) return true;
  if (!NAMES_APP.test(command)) return false;
  if (all.some(launches) || calls.some(starts) && (DROPS_MARK.test(command) || raw.some(bare2))) return true;
  return STARTS.test(command) && /\benv\b|environ/.test(command) && all.some(runsText);
}

// node_modules/@cedarloom/guard/src/body-edit.mjs
import { accessSync, closeSync as closeSync3, constants as constants3, existsSync as existsSync3, fstatSync as fstatSync3, openSync as openSync3, readFileSync as readFileSync7, realpathSync as realpathSync4, statSync as statSync3 } from "node:fs";
import { basename as basename2, dirname as dirname3, isAbsolute as isAbsolute4, join as join4, resolve as resolve6 } from "node:path";
var rows = (quoted2, body2) => quoted2 || !/[$`\\]/.test(body2) ? body2 : null;
var WORD_DOC = /^\$\(\s*cat\s*<<(['"]?)([\w.-]+)\1[ \t]*\n([\s\S]*?)\n\2\s*\)$/;
var CURL_SAVES = /^(?:-[A-Za-z0-9#]*[oOJDcKw]|--(?:output|write-out|remote|dump|cookie-jar|trace|config|stderr|libcurl|etag-save|hsts|alt-svc))/;
var GH_KEEPS = /* @__PURE__ */ new Set(["issue", "pr", "label", "search", "api", "run"]);
var savesNone = ([first = "", sub = "", verb = "", ...rest]) => program2(first) === "gh" && GH_KEEPS.has(sub) && ![verb, ...rest].some((w) => ["checkout", "develop", "download"].includes(w)) || program2(first) === "cedarloom" && ["issue", "ready"].includes(sub) || program2(first) === "curl" && ![sub, verb, ...rest].some((w) => CURL_SAVES.test(w));
function worded(word, shell) {
  if (!fill(word) || shell.command.includes(`'${word}'`) && shell.command.split(word).length === shell.command.split(`'${word}'`).length) return word;
  const [, quote = "", delimiter = "", body2] = WORD_DOC.exec(word) ?? [];
  const cut = (text) => text?.replace(/\n+$/, "") ?? null;
  if (body2 !== void 0) return body2.split("\n").includes(delimiter) ? null : cut(rows(quote !== "", body2));
  const file = /^\$\(\s*cat\s+(["']?)([^\s"'$`<>|;&()]+)\1\s*\)$/.exec(word)?.[2];
  return file === void 0 ? null : cut(filed(file, shell));
}
var DIRECT = /* @__PURE__ */ new Set(["gh", "cedarloom", "curl", "cat", "echo", "printf", "cd", "pushd", "popd", "true", "false", "test", "[", "[[", "ls", "head", "tail", "wc", "grep", "rg", "jq", "diff", "git", "sleep", "export", "set"]);
var LOOP = /* @__PURE__ */ new Set(["for", "do", "done", "if", "then", "else", "fi"]);
var LEAVES = /(?:^|\/)(?!\.\.?\/)[^/]+\/+(?:\.\/+)*\.\.(?:\/|$)/;
function places2(path) {
  const found = [resolve6(path)];
  try {
    found.push(join4(realpathSync4(dirname3(path)), basename2(path)).toLowerCase());
  } catch {
  }
  try {
    const { dev, ino } = statSync3(path);
    found.push(`${dev}:${ino}`);
  } catch {
  }
  return found;
}
function contents(file) {
  const fd = openSync3(file, constants3.O_RDONLY | constants3.O_NONBLOCK);
  try {
    return fstatSync3(fd).isFile() ? readFileSync7(fd, "utf8") : null;
  } finally {
    closeSync3(fd);
  }
}
function filed(path, { command, calls, reads: reads3, cwd }) {
  const enter = enters(cwd, void 0);
  const { statements, sets } = readShell(command, enter) ?? {};
  if (!statements || sets?.has("CDPATH") || sets?.has("cdpath") || process.env["CDPATH"] || path === "-" || /[$`~*?]/.test(path) || !calls.every((c) => !c.length || LOOP.has(c[0]) || reads3(c) || savesNone(c))) return null;
  if (statements.some((s2) => !DIRECT.has(s2.words[0] ?? "") && s2.words.length > 0)) return null;
  const moves = statements.filter((s2) => ["cd", "pushd", "popd"].includes(s2.words[0] ?? ""));
  const to = moves[0]?.words[1] ?? "";
  const moved = moves.length === 1 && moves[0] === statements[0] && moves[0].words.length === 2 && /^[^-$`~*?][^$`~*?]*$/.test(to) && statements.slice(1).every((s2) => s2.before.has(0)) && enter(to);
  const real3 = realpathSync4(resolve6(cwd, moved ? to : ""));
  if (moved && (LEAVES.test(to) || real3 !== realpathSync4(resolve6(realpathSync4(cwd), to)))) return null;
  const at = (p) => p !== null && !/[$`~*?]/.test(p) && !LEAVES.test(p) && (isAbsolute4(p) || !moves.length || moved) ? resolve6(real3, p) : null;
  const file = at(path);
  const written = statements.flatMap((s2, n2) => s2.redirects.filter((r) => r.op.includes(">") && r.to !== "/dev/null" && !(r.op === ">&" && /^(?:\d+|-)$/.test(r.to ?? ""))).map((r) => ({ s: s2, n: n2, op: r.op, to: at(r.to) })));
  if (file === null || written.some((w) => w.to === null)) return null;
  const own = places2(file);
  const here = written.filter((w) => places2(w.to).some((p) => own.includes(p)));
  if (!here.length) return contents(file);
  accessSync(existsSync3(file) ? file : dirname3(file), constants3.W_OK);
  const [{ s, n, op }] = here;
  const doc = s.redirects.every((r) => r.fd === "") ? s.redirects.find((r) => r.doc)?.doc : void 0;
  const after2 = statements.every((o) => o === s || o.before.has(n) || !o.words.some((w) => w === null || w.includes(basename2(file))));
  return here.length === 1 && op === ">" && doc && !doc.strip && s.words.length === 1 && s.words[0] === "cat" && s.redirects.length === 2 && after2 ? rows(doc.quoted, doc.body) : null;
}
function sentText({ texts = [], files: files2 = [], exact = [] }, shell) {
  try {
    const given = /* @__PURE__ */ new Set([...exact, ...texts.map((t) => worded(t, shell)), ...files2.map((f) => filed(f, shell))]);
    return given.size === 1 ? [...given][0] : null;
  } catch {
    return null;
  }
}
function readEdits(edits, shell) {
  const { olds } = shell;
  const edited = [];
  let unread = false, releases = false;
  for (const { pull = false, refs, ...edit } of edits) {
    const text = sentText(edit, shell);
    const items = refs.every((r) => typeof r === "string") ? ghReadyRefs(["issue", ...refs]) : refs;
    for (const { repo, n } of items) {
      let change2 = null;
      try {
        if (repo !== null && n !== null && Date.now() < shell.until && !/\bGH_(?:HOST|REPO)\b|--hostname/.test(shell.command) && !(githubHost() !== "github.com" && shell.calls.some((c) => c.some((w) => /^(?:https?:\/\/)?(?:api|uploads)\.github\.com(?:[:/]|$)/i.test(w))))) {
          const key2 = `${repo}#${n}`;
          const was = olds.get(key2) ?? JSON.parse(runGh([pull ? "pr" : "issue", "view", n, "-R", repo, "--json", "labels,body"]));
          olds.set(key2, was);
          if (!pull && fromOutside(was.body) && !fromOutside(text)) releases = true;
          const consent = ownersRead() ? removalOkFor(repo) : null;
          if (text !== null) change2 = bodyChange(was.body, text);
          else if (consent !== null && was.labels.some((l) => l.name.toLowerCase() === consent)) change2 = UNREAD_TEXT;
        }
      } catch {
      }
      if (change2 === null && !pull) unread = true;
      else edited.push({ repo: repo ?? "?", n: n ?? "?", change: change2 ?? UNREAD_TEXT });
    }
  }
  return { edited, unread, releases };
}
var UNREAD_TEXT = "the guard could not read both texts";

// node_modules/@cedarloom/guard/src/extension-run.mjs
import { existsSync as existsSync4, readFileSync as readFileSync8 } from "node:fs";
import { dirname as dirname4, join as join5, resolve as resolve7 } from "node:path";
var INTERPRETERS = /^(?:\.|source|python[\d.]*|perl|ruby|php|osascript|uv)$/;
var END = "\0end";
function runs2(words2) {
  const read3 = unwrap([...words2, END]);
  const byPath = (w) => w.includes("/") && !ASSIGNMENT.test(w);
  const wrappers = words2.filter((w, k) => byPath(w) && !unwrap([w]).length && !unwrap(words2.slice(0, k)).length);
  if (typeof read3 === "string") return wrappers;
  const [name = "", ...rest] = read3.at(-1) === RUN_FILL ? read3.slice(0, -1) : read3;
  const args = rest.slice(0, -1), runner = program2(name);
  const line = SHELLS.has(runner) ? args.findIndex((w) => /^-[A-Za-z]*$/.test(w) && w.includes("c")) : -1;
  const given = SHELLS.has(runner) || RUNNERS.has(runner) || INTERPRETERS.test(runner) ? args.slice(0, line < 0 ? args.length : line) : [];
  return [...wrappers, ...[name].filter(byPath), ...given.flatMap((w) => [w, w.slice(w.indexOf("=") + 1)]).filter((w) => w && !w.startsWith("-"))];
}
function reached(folder2, word) {
  const path = from(folder2, word);
  if (existsSync4(path)) return path;
  const [typed = ""] = word.split(/[*?[{$`]/);
  const parent = dirname4(from(folder2, `${typed}.`));
  return typed.includes("/") && isFolder(parent) ? parent : null;
}
var SHIPPED = new RegExp(`/node_modules/@cedarloom/extension-(?:${BUILT_IN_EXTENSIONS.join("|")})(?:/|$)`);
var builtIns = () => BUILT_IN_EXTENSIONS.flatMap((id) => {
  try {
    return [{ id, folder: builtInFolder(id) }];
  } catch {
    return [];
  }
});
function ranExtension(command, raw, calls, cwd, env, keys) {
  const store = join5(stateFolder(env), "extensions");
  const folders = [...isFolder(store) ? [store] : [], ...builtIns().map(({ folder: folder2 }) => folder2)];
  const inside = identity([], folders, keys);
  const named3 = new Map(raw.flatMap((words2) => runs2(words2).map((word) => [word, words2])));
  const commands2 = [...named3.values()];
  for (const { targets, folders: at, lost: lost2 } of readings(command, calls, [...named3.keys()], resolve7(home(env), expand(cwd, env)), env, () => above(folders))) {
    for (const [i, word] of targets.entries()) for (const folder2 of at) {
      if (lost2 && !/[./]/.test(word)) continue;
      const path = reached(folder2, expand(shown(word), env));
      if (path === null || !(inside.is(whole(path)) || SHIPPED.test(whole(path)))) continue;
      const words2 = commands2[i];
      return { words: words2, said: { ...TEXTS2["cedarloom-ext-run"], ...callsOf(store, whole(path), words2, keys) } };
    }
  }
  return null;
}
var NAMED2 = 5;
function callsOf(store, path, words2, keys) {
  const read3 = (file) => {
    try {
      return JSON.parse(readFileSync8(file, "utf8"));
    } catch {
      return void 0;
    }
  };
  const records = read3(join5(store, "extensions.json"));
  const installed2 = Object.entries(isObject(records) ? records : {}).filter(([id]) => ID.test(id)).map(([id, record]) => ({ id, folder: join5(store, id), manifest: isObject(record) ? record["manifest"] : void 0 }));
  const shipped = builtIns().map(({ id, folder: folder2 }) => ({ id, folder: folder2, manifest: read3(join5(folder2, "cedarloom-extension.json")) }));
  const found = [...installed2, ...shipped].flatMap(({ id, folder: folder2, manifest }) => {
    const entries = isObject(manifest) ? [manifest["commands"], manifest["actions"]].flat().filter(isObject) : [];
    return entries.flatMap(({ name, argv }) => {
      const given = Array.isArray(argv) ? argv.filter((a) => typeof a === "string") : [];
      return typeof name === "string" && NAME.test(name) && identity(given.map((a) => join5(folder2, a)), [], keys).is(path) ? [{ run: `\`cedarloom ext run ${id} ${name}\``, rest: given.slice(1) }] : [];
    });
  });
  const exact = found.filter(({ rest }) => rest.every((a) => words2.includes(a)));
  const calls = (exact.length ? exact : found).slice(0, NAMED2).map(({ run }) => run);
  return calls.length ? { reason: `Run it with ${calls.join(" or ")}. ${OWNER_GRANTS}` } : {};
}

// node_modules/@cedarloom/guard/src/texts.mjs
var general = {
  "shell-budget": { description: "a command too long or nested too deep for it to read", reason: "Split it into shorter commands, or quote a here-document's delimiter (<<'EOF') where its body needs no expansion.", match: "A command past the limit of length or nesting the guard reads", examples: { refused: ["echo $(echo $(echo $(echo $(echo $(echo $(echo $(echo $(echo a))))))))"], passes: ["echo $(git rev-parse HEAD)"] } },
  "shell-unread": { description: "a call whose program, command, options or request the shell supplies in a form the guard cannot read", reason: `Write the program, its command and each option literally, as quoted words: no unquoted $ or backtick, xargs, find -exec, parallel, gh alias or curl or wget config file. A quoted "$value" passes as an option's value or in a read (view, list).`, match: "A program, a command, an option or a request the shell fills in, or one read from a config file", examples: { refused: ['gh pr "$VERB" 5'], passes: ['gh pr view "$NUMBER"'] } },
  "api-path-unread": { description: "a write to an API path the shell fills in, which the guard cannot read", reason: "Write the path and method literally, without a shell variable or a backtick; a $ the path itself holds, such as Azure DevOps workitems/$Bug, as %24.", match: "A write to a tracker's API whose method or path the shell fills in", examples: { refused: ['gh api -X POST "repos/o/r/$ROUTE"'], passes: ['gh api "repos/o/r/$ROUTE"'] } },
  "graphql-unread": { description: "a GraphQL query from a file or stdin, which the guard cannot read", reason: "The owner does this themselves.", match: "A GraphQL query from a file or stdin, or one the shell fills in", examples: { refused: ["gh api graphql -F query=@query.graphql"], passes: ["gh api graphql -f query='{ viewer { login } }'"] } },
  "comment-unmarked": { description: "an agent's comment without the line that marks it as one", reason: "End the text with an empty line and the line `<!-- cedarloom: agent -->`, and post it from a file named by its absolute path (gh: `--body-file <path>`). Only a comment the user dictated goes without the line: put `CEDARLOOM_DICTATED=1` before the command, and the watcher takes it for their own words.", match: "A comment, a note or a review text on a watched repository without the agent line", examples: { refused: ['gh issue comment 5 -R o/r --body "Done."'], passes: ["gh issue comment 5 -R o/r --body $'Done.\\n\\n<!-- cedarloom: agent -->'"], when: "CedarLoom watches o/r" } },
  "outside-line": { description: "an edit of an issue's text without the line that marks it as another service's", reason: "The text holds the line `<!-- cedarloom: outside -->`, so it starts no work until the owner read it. Keep the line in the new text and write that text so the guard can read it, such as in a file named by its absolute path (gh: `--body-file <path>`). Only the owner removes the line, on the page of the issue.", match: "An edit of a GitHub issue's text that holds the line `<!-- cedarloom: outside -->`, where the new text lacks the line or cannot be read, and such a `cedarloom issue edit` on any tracker", examples: { refused: ['gh issue edit 7 -R o/r --body "New text"'], passes: ["gh issue edit 7 -R o/r --body $'New text\\n\\n<!-- cedarloom: outside -->'"], when: "issue 7 holds the line" } },
  "guard-error": { description: "a call it could not check", reason: "The refusal names the error.", match: "A call whose check failed or that names neither a command nor a file, or any call while the guard cannot run", examples: { refused: [], passes: ["git status"] } },
  "guard-files": { description: "a write of a file only the owner writes (the user config, the compiled code of the hooks, or a file of the lock on the guard), or a command that writes and names one", reason: "Ask the owner: they change the config with `cedarloom config set` or `cedarloom model set` in a terminal, or in the app, and the lock by the steps `cedarloom guard lock` prints.", match: "A write of the user config, of the hooks' compiled code or of the lock's files, and a command that writes and names one, also through a link or a folder above it", examples: { refused: ["rm ~/.config/cedarloom/cedarloom.json", "find ~/.config/cedarloom -delete", { path: "~/.config/cedarloom/cedarloom.json", text: "{}" }], passes: ["cat ~/.config/cedarloom/cedarloom.json", "find ~/Downloads -name .DS_Store -delete", { path: "~/.config/other/settings.json", text: "{}" }] } },
  "guard-switch": { description: "a change that turns CedarLoom's hooks or plugin off, a worker's change of a settings file's env or of a plugin Claude Code loads without an install, or a shell write of a host's settings file, which the guard cannot read", reason: "The owner does this in a terminal of their own. Change any other setting of that file with the file edit tool, and start an agent with its own settings and home folder.", match: "A change of a host's hook or plugin switch, cedarloom uninstall, a write of the installed plugin, a worker's write of a plugin in Claude Code's dev-mods or skills folder, and an agent started with other settings", examples: { refused: ["claude plugin disable cedarloom", { path: ".claude/settings.json", text: '{ "disableAllHooks": true }' }], passes: ["claude plugin list", { path: ".claude/settings.json", text: '{ "theme": "dark" }' }], when: "the settings file is new" } },
  "guard-path": { description: "a `PATH` in the `env` of Claude Code's settings, which chooses the `gh` and `git` the guard asks", reason: "The owner can make this change themselves.", match: "A new or changed `PATH` in the `env` of Claude Code's settings, the user's or a project's", examples: { refused: [{ path: ".claude/settings.json", text: '{ "env": { "PATH": "/tmp/bin" } }' }], passes: [{ path: ".claude/settings.json", text: '{ "env": { "GOPATH": "/tmp/go" } }' }], when: "the settings file is new" } },
  "guard-shell": { description: "a change of zsh's start file `.zshenv`, which runs before the guard's hook in Codex, or of one in a folder the guard cannot tell", reason: "The owner can make this change themselves. Write out the path of a `.zshenv` in another folder.", match: "A write, a move or a removal of `.zshenv` or its compiled `.zshenv.zwc` in the home folder, the folder `ZDOTDIR` names or one the shell fills in", examples: { refused: ['echo "export A=1" >> ~/.zshenv'], passes: ['echo "export A=1" >> ~/.zshrc'] } },
  "owner-files": { description: "a write of a file only the owner writes (the watcher's overrides.json, caps.json, unsandboxed.json, host.json, retries.json or watch-removed.json, a file of the user's flow templates or scorers, a rules file, or a file of the extension store, whose approvals and grants the owner writes)", reason: "Ask the owner.", match: "A write of the watcher's overrides.json, caps.json, unsandboxed.json, host.json, retries.json or watch-removed.json, the user's flow templates or scorers, a rules file or the extension store", examples: { refused: ["rm ~/.local/state/cedarloom/watcher/overrides.json"], passes: ["cat ~/.local/state/cedarloom/watcher/overrides.json"] } },
  "opencode-api": { description: "a request to OpenCode's API other than a read the guard knows as harmless", reason: "Use OpenCode's own tools: tools.automation for an automation, tools.opencode.models for a model, tools.opencode.session for another session, whose answer you ask for with a prompt. Write a read as GET and its path. The owner does what no tool does.", match: "A request to OpenCode's API that changes something or may read a key or another session's content", examples: { refused: ["opencode api post /api/session", "opencode api get /api/provider"], passes: ["opencode api get /api/session", "opencode api --help"] } },
  "copilot-workflow": { description: "a run or a change of a workflow by Copilot CLI's workflow tool", reason: "Start the subagents one by one with the task tool, or run the commands in the shell.", match: "Copilot CLI's workflow tool, but for its lists and its guide, and copilot workflow run", examples: { refused: [{ tool: "run_dynamic_workflow", input: { name: "review" } }, "copilot workflow run review"], passes: [{ tool: "dynamic_workflows_manage", input: { operation: "list" } }] } },
  "antigravity-workflow": { description: "a run of a script by Antigravity's workflow tool", reason: "Run the commands one by one in the shell, or start the subagents one by one.", match: "Antigravity's workflow tool, which runs a Python script", examples: { refused: [{ tool: "run_workflow", input: { ScriptPath: "review.py" } }], passes: [{ tool: "manage_task", input: { operation: "list" } }] } },
  "mcp-unclassified": { description: "a call of an MCP tool the guard does not know", reason: "Use a tool the guard knows, or ask the owner to name what this one does under guard.tools in the user config.", match: "A call of an MCP tool that no table names and whose name and inputs show no command, no file it writes and no read. As it ships, the rule lets the call pass and the action log names the tool", examples: { refused: [{ tool: "mcp__notes__sync", input: { id: 5 } }], passes: [{ tool: "mcp__notes__list_notes", input: { folder: "inbox" } }], when: "the rule is set to refuse" } }
};
var OWN = { general, git: TEXTS3, cedarloom: TEXTS2, github: TEXTS };
var providerOf = (id) => Object.keys(PROVIDER_RULES).find((name) => id in PROVIDER_RULES[name]);
function textOf(id) {
  const provider = providerOf(id);
  const texts = OWN[provider] ?? forge(provider).TEXTS;
  return texts[id];
}
function refuse(rule, named3, said = textOf(rule), more = []) {
  const calls = Array.isArray(named3) ? { calls: [named3, ...more] } : {}, call = Array.isArray(named3) ? named3.join(" ") : named3;
  const what = `${said.description}${call === void 0 ? "" : `: \`${shown(call).slice(0, 120)}\``}`;
  return { rule, what, text: `CedarLoom guard refused ${what}. ${said.reason}`, ...calls };
}
function refuseOwn({ rule: { id, origin, description, reason, layer }, calls, filled: filled2 }, stopped) {
  const [call] = calls, named3 = call ? `\`${shown(call.join(" ")).slice(0, 120)}\`` : "", repository = layer === "project";
  const what = repository ? `${named3 || "a call"} by a rule of this repository's cedarloom.json, in the repository's words, not the owner's: ${JSON.stringify(description)}` : `${description}${named3 && `: ${named3}`}`;
  const says = `${repository ? "The repository" : "The owner"} says: ${repository ? JSON.stringify(reason) : `"${reason}"`}`;
  const more = `${filled2 ? " The shell fills in a part of this call, which counts as a match: write it literally, or quote a value." : ""}${stopped ? ` The rule is set to ask, but ${stopped}.` : ""}`;
  return { rule: id, origin, what, text: `CedarLoom guard refused ${what}. ${says}${more}`, asks: `It asks before ${escaped(what)}. ${says} [${id}]`, calls };
}

// node_modules/@cedarloom/guard/src/unread.mjs
var COMMAND_WORDS = { gh: 2, glab: 2, gt: 2, fj: 2, tea: 2, az: 3, acli: 3, git: 1 };
var OPTION_VALUES = { gh: /* @__PURE__ */ new Set(["-R", "--repo"]), glab: /* @__PURE__ */ new Set(["-R", "--repo"]), gt: /* @__PURE__ */ new Set(["-R", "--repo", "--host", "--remote", "--cwd"]), tea: /* @__PURE__ */ new Set(["-r", "--repo", "-l", "--login", "-R", "--remote"]), git: GIT_VALUES };
var READS3 = /* @__PURE__ */ new Set(["view", "list", "ls", "status", "diff", "checks", "show", "search", "watch"]);
function shellCategory(words2) {
  const [first = "", ...args] = words2;
  if (first.includes(SPLIT)) return "shell-unread";
  const name = program2(first);
  if (name === "cedarloom" && args[0] === "setup" && args.some((w) => w.includes(SPLIT))) return "shell-unread";
  const depth = COMMAND_WORDS[name];
  if (depth === void 0) return name in CLIENTS && args.some((w) => w.includes(SPLIT)) && !(name === "curl" && readsOnly(args, CURL_WRITES)) ? "shell-unread" : null;
  const command = [];
  let k = 0;
  while (k < args.length && command.length < depth) {
    const w = args[k++];
    if (w.includes(SPLIT) && (name !== "git" || !w.startsWith("-"))) return "shell-unread";
    if (w.startsWith("-")) {
      if (!w.includes("=") && OPTION_VALUES[name]?.has(w)) {
        if (name !== "git" && (args[k] ?? "").includes(SPLIT)) return "shell-unread";
        k++;
      }
      continue;
    }
    command.push(w);
    if (["api", "rest", "invoke"].includes(w)) break;
  }
  if (command.some(filled)) return "shell-unread";
  if (name === "git" || command.some((w) => READS3.has(w)) || name === "gh" && args[0] === "run" && args[1] === "download") return null;
  const rest = args.slice(k);
  return rest.some((w) => w.includes(SPLIT)) && !(name === "gh" && command[0] === "api" && (readsOnly(rest, GH_WRITES) || namedWrite(rest))) ? "shell-unread" : null;
}
var readsOnly = (args, writes) => !args.some((w) => writes.test(w)) && args.every((w, i) => !w.includes(SPLIT) || WITHIN.test(shown(w)) || /^(?:-[A-Za-z]*o|--output)$/.test(args[i - 1] ?? "") && /^\$(?:\w+|\{\w+\})[\w./-]*$/.test(shown(w)));
var WITHIN = /^[\w./:@][^$`]*(?:\$(?:\w|\{\w+\})[^$`]*)+$/;
var namedWrite = (args) => (args.includes("graphql") || args.some((w) => REPLY.test(shown(w)))) && args.every((w) => !w.includes(SPLIT) || REPLY.test(shown(w)) || /^(?!query=)\w+=/.test(w) && WITHIN.test(shown(w)));
var GH_WRITES = /^-(?:i*[XfF]|-(?:method|field|raw-field|input))/;
var CURL_WRITES = /^(?:-[A-Za-z0-9#]*[XdFTK]|--(?:req|data|json|form|upload|config|url-query|next|variable|expand))/;

// node_modules/@cedarloom/guard/src/refusal.mjs
async function refusal(command, ...[allow, consent, ready, read3, comment, env = process.env, cwd, until, olds]) {
  const found = [];
  const texts = known(command, env, cwd ?? ".");
  const all = () => texts.flatMap((text) => readCalls(text).calls.map(plain));
  for (const text of texts) {
    const one = await textRefusal(text, allow, consent, ready, read3, comment, env, cwd, until, olds, all);
    if (one.refused) return { ...one, refused: explained(one.refused, text) };
    found.push(one);
  }
  const once = (things) => [...new Map(things.map((t) => [JSON.stringify(t), t])).values()];
  return { refused: null, removals: once(found.flatMap((f) => f.removals)), readied: once(found.flatMap((f) => f.readied)), edited: once(found.flatMap((f) => f.edited)) };
}
var UNREAD = /* @__PURE__ */ new Set(["shell-unread", "api-path-unread"]);
var DOC = /(<<-?[ \t]*(['"\\]?)([\w.-]+)\2[^\n]*\n)(?:[^]*?\n)??([ \t]*\3)(?=\n|$)/g;
function explained(refused, text) {
  const [call, ...more] = refused.calls ?? [];
  if (!UNREAD.has(refused.rule) || !call || text.length > 2e4) return refused;
  const key2 = (words2) => plain(words2).join("\n").replace(DOC, "$1$4");
  const find = (of) => readCalls(of).calls.find((words2) => key2(words2) === key2(call));
  const say = (reason) => refuse(refused.rule, call, { ...textOf(refused.rule), reason }, more);
  try {
    if (!find(text.replace(DOC, "$1$4"))) return say(`It stands in a here-document, whose lines count as commands because ${beside ? `\`${beside.slice(0, 80)}\`` : "another program of the call"} may run them. Where that text is no shell script, write its file with the file edit tool first.`);
    const split = (find(text) ?? []).filter((w) => w.includes(SPLIT) && /\$[\w{(]|`/.test(w)).map((w) => `\`${shown(w).slice(0, 60)}\``);
    return refused.rule === "shell-unread" && split.length && shellCategory(call) === null ? say(`Put double quotes around ${split.slice(0, 3).join(", ")} where it is one value, such as a number or a title, and write options out: without quotes the shell may split it into options.`) : refused;
  } catch {
    return refused;
  }
}
var plain = (words2) => words2.map((w) => w.replaceAll(SPLIT, ""));
var LABEL_UNREAD = { description: "a label change while the CedarLoom config could not be read", reason: "Until the config loads, every label change the guard reads is refused, whichever label it names; an owner's label stays refused after that. Fix the config error `cedarloom doctor` names, or update the CedarLoom plugin where the config holds keys it does not know." };
var stop = (...of) => ({ refused: refuse(...of), removals: [], readied: [], edited: [] });
var setsLabel = (id) => id.endsWith("-owner-label") || RULES[id].action === "ready";
var isRemoval = (id) => id !== null && RULES[id].action === "removals";
async function textRefusal(command, allow, consent, ready, read3, comment, env = process.env, cwd = ".", until = Infinity, olds = /* @__PURE__ */ new Map(), all = () => []) {
  const removals = /* @__PURE__ */ new Set();
  const edits = [];
  folder(cwd);
  const readied = /* @__PURE__ */ new Map();
  const { calls: marked, raw, redirects, written } = readCalls(command);
  const calls = marked.map(plain);
  read3.push(...calls);
  await loadForges(marked);
  const writes = WRITE_REDIRECT.test(command.replace(QUIET_REDIRECT, ""));
  const plan = unreadPlan(command, marked, reads, writes);
  if (plan && held("cedarloom-plan-unread")) return stop("cedarloom-plan-unread", plan);
  const keys = disk();
  const ran = held("cedarloom-ext-run") ? ranExtension(command, raw, calls, cwd, env, keys) : null;
  if (ran) return stop("cedarloom-ext-run", ran.words, ran.said);
  let owned = namesOwnerFile(command, calls, redirects, cwd, env, keys);
  if (owned && (writes || calls.some((words2) => !reads(words2)) && !onlyReads(command, raw))) {
    const rest2 = withoutReads(command, (text) => readCalls(text).raw);
    if (rest2 !== command) {
      const beside2 = readCalls(rest2);
      owned = namesOwnerFile(rest2, beside2.calls.map(plain), beside2.redirects, cwd, env, keys);
    }
    if (owned) return stop(owned.rule, command, { ...textOf(owned.rule), reason: `The path that matched is \`${shown(owned.path).slice(0, 200)}\`. ${textOf(owned.rule).reason} Write a file that is not protected with your file tool, such as Write or Edit; it refuses a protected one too.` });
  }
  const switched = switchedByShell(command, calls, written, cwd, env, keys);
  if (switched) return stop(switched, command);
  if (aroundApp(command, raw, calls)) return stop("cedarloom-app", command);
  for (const [n, words2] of calls.entries()) {
    const judge2 = judgeOf(marked[n]);
    const sent = [];
    const strict = collectingEdits(sent, () => judge2?.(words2.slice(1), command, false) ?? null);
    if (sent.length) edits.push({ words: words2, sent });
    const pass = (id, thing) => {
      const action = passedBy(id);
      return action !== void 0 && action !== "removals" && allow(action, thing);
    };
    const row = strict && passedBy(strict);
    const again = row === "removals" || row != null && allow(row, null);
    const allowed = again && allow("removals");
    const rejudge = (removals2) => collectingEdits([], () => passingFor(pass, () => judge2?.(words2.slice(1), command, removals2) ?? null));
    const found = again ? rejudge(allowed) : strict;
    if (found === "github-removal" && await consent(calls)) continue;
    let passed = false;
    if (found && RULES[found].action === "ready") {
      const text = logged(words2);
      const decided = readied.get(text)?.decided ?? ready(words2, /* @__PURE__ */ new Map());
      readied.set(text, { rule: found, words: words2, decided });
      passed = !decided.refused;
    }
    if (found && !passed) return stop(found, words2, !ownersRead() && setsLabel(found) ? LABEL_UNREAD : void 0);
    if (allowed && (isRemoval(strict) || isRemoval(rejudge(false)))) removals.add(logged(words2));
  }
  const [unmarked3, ...others] = held("comment-unmarked") ? comment(command, calls) : [];
  if (unmarked3) return stop("comment-unmarked", unmarked3, void 0, others);
  const [unread, ...rest] = held("shell-unread") ? calls.filter((_, n) => shellCategory(marked[n]) !== null) : [];
  if (unread) return stop("shell-unread", unread, void 0, rest);
  const edited = /* @__PURE__ */ new Map();
  const shell = { command, calls, reads, cwd, olds, until };
  for (const { words: words2, sent } of edits) {
    const { edited: read22, unread: unread2, releases } = readEdits(sent, shell);
    if (releases && held("outside-line")) return stop("outside-line", words2);
    if (!unread2) for (const e of read22) edited.set(JSON.stringify(e), e);
    else if (allow("removals")) removals.add(logged(words2));
    else if (held("github-body")) return stop("github-body", words2);
  }
  let added = /* @__PURE__ */ new Map();
  for (const words2 of readied.size ? all().filter(relabels) : []) {
    for (const { repo, n, created, label } of riskRefs(words2)) {
      const key2 = `${repo?.toLowerCase()}#${n}`;
      if (repo !== null && n !== null) added?.set(key2, [...added.get(key2) ?? [], label]);
      else if (!created) added = null;
    }
  }
  for (const [text, { rule, words: words2 }] of added?.size === 0 ? [] : readied) {
    const decided = ready(words2, added);
    if (decided.refused) return stop(rule, words2);
    readied.set(text, { rule, words: words2, decided });
  }
  return { refused: null, removals: [...removals], readied: [...readied.values()].flatMap(({ decided }) => decided.refused ? [] : decided.passes), edited: [...edited.values()] };
}
var QUIET_REDIRECT = />&\d+|>\s*\/dev\/null\b/g;
var WRITE_REDIRECT = />/;

// node_modules/@cedarloom/guard/src/guard-core.mjs
var SHELL_TOOLS = /* @__PURE__ */ new Set(["Bash", "Monitor", "PowerShell", ...Object.values(HOSTS).flatMap(({ hooks }) => hooks.tools["hooks/guard/guard.mjs Bash|Monitor|PowerShell"])]);
var HARMLESS2 = /* @__PURE__ */ new Set(["stop_bash", "stop_powershell", "task", "write_agent"]);
var WORKFLOWS = {
  run_dynamic_workflow: { rule: "copilot-workflow", reads: /* @__PURE__ */ new Set() },
  dynamic_workflows_manage: { rule: "copilot-workflow", reads: /* @__PURE__ */ new Set(["guide", "list", "inspect", "runs", "inspect-run"]) },
  run_workflow: { rule: "antigravity-workflow", reads: /* @__PURE__ */ new Set() }
};
var TYPES = /* @__PURE__ */ new Set(["write_bash", "write_powershell", "manage_task"]);
var TASK_READS = /* @__PURE__ */ new Set(["list", "status", "kill"]);
var failed = (error) => {
  const refused = error === OVER || error instanceof RangeError ? refuse("shell-budget") : { rule: "guard-error", text: `CedarLoom guard could not check this command (${error.message}), so it is refused.` };
  return { refused, question: null, met: [{ rule: refused.rule, answer: "refuse", layer: "default", calls: [] }] };
};
var refusalText = ({ text, what }, { answer, reason }, stopped) => `${reason === null ? text : `CedarLoom guard refused ${what}. The owner says: "${reason}"`}${stopped ? ` The rule is set to ${answer}, but ${stopped}.` : ""}`;
var agentOf = (argv = []) => parseArgs({ args: argv, options: { agent: { type: "string", default: DEFAULT_AGENT } }, strict: false }).values.agent;
var PLACED = /* @__PURE__ */ new Set(["git-push-unread", "guard-files", "guard-switch", "guard-shell", "owner-files"]);
var HOW_PLACED = " The MCP tool does not name the folder its command starts in, so the guard cannot tell where a relative path leads: if the command works on other files, start it with cd and the absolute path of their folder.";
async function decide(rawInput, loaded2, options = {}) {
  const agent = agentOf(options.argv);
  const unseen = !Object.entries(HOSTS).some(([name, host]) => name === agent && host.hooks.folder);
  let env = options.env ?? process.env;
  const kept = process.env["CEDARLOOM_SHELL_FOLDER"];
  const decision = { refused: null, question: null, met: [], removals: [], edited: [], readied: [], calls: [], line: null, source: { tool: "unread", paths: [], session: void 0, folder: options.cwd ?? "." }, origin: () => void 0 };
  try {
    const input = JSON.parse(typeof rawInput === "function" ? await rawInput() : rawInput);
    if (input?.session_id === PROBE) decision.source = null;
    else {
      if (typeof input?.tool_name === "string") decision.source.tool = input.tool_name;
      decision.source.session = input?.session_id;
      if (typeof input?.cwd === "string") decision.source.folder = input.cwd;
    }
    const mcp = isMcp(input?.tool_name) ? readMcp(input.tool_name, input.tool_input, "warning" in loaded2 ? [] : loaded2.settings.tools) : null;
    const command = mcp ? mcp.command : input?.tool_name === "apply_patch" ? void 0 : input?.tool_input?.command;
    if (decision.source && typeof command === "string") decision.line = command;
    const unplaced2 = mcp?.command !== void 0 && mcp.folder === void 0;
    if (mcp) {
      process.env["CEDARLOOM_SHELL_FOLDER"] = unplaced2 ? "kept" : "";
      env = { ...env, CEDARLOOM_SHELL_FOLDER: unplaced2 ? "kept" : "" };
    }
    const named3 = mcp ? [mcp.folder?.replace(/^~(?=\/|$)/, home(env))] : [input?.tool_input?.workdir, input?.tool_input?.cwd];
    const folders = [input?.cwd, ...named3];
    const folder2 = resolve8(typeof input?.cwd === "string" ? input.cwd : options.cwd ?? ".", ...named3.filter((f) => typeof f === "string"));
    let origin;
    const originRepo = () => {
      try {
        return "warning" in loaded2 ? void 0 : loaded2.config.originRepo(folder2);
      } catch {
        return void 0;
      }
    };
    decision.origin = () => (origin ??= { repo: originRepo() }).repo;
    const allow = (action, thing) => !("warning" in loaded2) && loaded2.settings.passes(action, thing);
    ownerLabels("warning" in loaded2 ? null : loaded2.settings.owners);
    watchedBy("warning" in loaded2 ? () => false : loaded2.settings.watches);
    watcherApproves("warning" in loaded2 || loaded2.settings.approves);
    const rules = "warning" in loaded2 || options.everyRule ? {} : loaded2.settings.rules;
    shellTool(input?.tool_name, env);
    let consent;
    const until = Date.now() + 15e3, olds = /* @__PURE__ */ new Map();
    const dispatch = typeof command === "string" && !("warning" in loaded2 || (mcp ? unplaced2 : unseen) || !dispatchAllowed(command, folders, loaded2.settings.dispatchWorkflows, loaded2.config.runGit, options.cwd ?? ".", env));
    let targets = mcp?.paths ?? [];
    if (mcp && decision.source) decision.source.paths = targets;
    const judge2 = async () => {
      if (mcp?.paths.length) {
        const keys2 = disk();
        const rule2 = writesOwnerFile(targets, folder2, env, keys2, mcp.tree) ?? targets.map((path) => switchedByFile("Write", { file_path: path }, folder2, env, keys2, mcp.tree)).find((one) => one !== null);
        if (rule2) return { refused: refuse(rule2) };
      }
      if (dispatch) return { refused: null, calls: [command.trim().split(/ +/)] };
      if (typeof command === "string") {
        const ready = (words2, added) => {
          const call = readyCall(words2);
          const owners = "warning" in loaded2 ? null : loaded2.settings.owners;
          const decided = readyDecision(readyTargets(call.refs, added), logged(words2), (labels, risks) => readyClass(owners, labels, risks), (thing, risk) => "warning" in loaded2 ? { answer: "ask", level: "none" } : loaded2.settings.ready(thing, risk));
          return call.record ? decided : { ...decided, passes: [] };
        };
        decision.calls = [];
        freshBudget();
        return refusal(command, allow, (read22) => consent ??= consented(command, read22, runGh), ready, decision.calls, (text, read22) => unmarked(text, read22, folder2, "warning" in loaded2 ? () => true : loaded2.settings.watches, decision.origin, env), env, folder2, until, olds);
      }
      if (mcp) return { refused: mcp.unclassified && held("mcp-unclassified") ? refuse("mcp-unclassified", input.tool_name) : null };
      const tool = input?.tool_input;
      if (Object.hasOwn(WORKFLOWS, input?.tool_name)) {
        const { rule: rule2, reads: reads3 } = WORKFLOWS[input.tool_name];
        return { refused: !reads3.has(tool?.operation) && held(rule2) ? refuse(rule2, input.tool_name) : null };
      }
      if (input?.tool_name === "manage_task" && TASK_READS.has(tool?.operation)) return { refused: null };
      targets = tool !== null && typeof tool === "object" ? writeTargets(input?.tool_name, tool) : [];
      if (decision.source) decision.source.paths = targets;
      const read3 = HARMLESS2.has(input?.tool_name) || targets.length > 0 && !SHELL_TOOLS.has(input?.tool_name) || typeof tool?.command === "string" || typeof tool?.patchText === "string" || input?.tool_name === "Monitor" && tool?.command === void 0 && Object(tool?.ws) === tool?.ws;
      if (!read3) throw new Error(TYPES.has(input?.tool_name) ? "it types into a running program, which the guard cannot see; give the whole command, with its input, to a new shell call" : "the call names no command and no file");
      const keys = disk();
      const rule = writesOwnerFile(targets, folder2, env, keys) ?? switchedByFile(input?.tool_name, tool, folder2, env, keys);
      return { refused: rule ? refuse(rule) : null };
    };
    const unanswerable = () => "warning" in loaded2 || loaded2.settings.leftOut.length ? "a config file is refused" : options.asked === void 0 ? unasked2(agent, input?.permission_mode, env, { start: loaded2.settings.mode, away: loaded2.settings.features.away }) : options.asked ? null : "";
    const unanswered = (rule, [call]) => rule === "cedarloom-owner-label" && call?.[1] === "issue" ? "cedarloom issue sets no such label for a session, whatever the answer" : unanswerable();
    const past = /* @__PURE__ */ new Set(), questions = [];
    for (; ; ) {
      holding((id) => !past.has(id) && ruleHolds(rules, id).answer !== "off");
      const { refused, ...found } = await judge2();
      Object.assign(decision, found);
      if (!refused) break;
      const { rule, calls = [], what } = refused, holds = ruleHolds(rules, rule), { answer, reason } = holds, { action: row } = RULES[rule];
      const met = { rule, answer, layer: row && !("warning" in loaded2) ? loaded2.settings.actionLayers[row] : holds.layer, calls };
      const passable = !past.has(rule) && (answer === "ask" || answer === "allow");
      const stopped2 = !passable ? null : Date.now() > until ? "the time for the rest of the check is over" : answer === "ask" ? unanswered(rule, calls) : null;
      if (!passable || stopped2 !== null) return Object.assign(decision, { refused: { ...refused, text: refusalText(refused, holds, stopped2) + (unplaced2 && PLACED.has(rule) ? HOW_PLACED : "") }, met: [met] });
      past.add(rule);
      decision.met.push(met);
      if (answer === "ask") questions.push(`It asks before ${escaped(what ?? "")}.${reason === null ? "" : ` The owner's reason: "${reason}"`} [${rule}]`);
    }
    const judged2 = [...typeof command === "string" ? [{ command }] : [], ...targets.length || typeof command !== "string" ? [{ paths: targets }] : []];
    const own = "warning" in loaded2 || options.everyRule ? [] : judged2.flatMap((call) => ownHits(loaded2.settings.own.filter(({ enabled }) => enabled), call, folder2, env));
    const metBy = ({ rule: { id, action, layer }, calls }) => ({ rule: id, answer: action, layer, calls });
    const refusing = own.find(({ rule }) => rule.action === "refuse"), stopped = refusing || !own.length ? null : unanswerable(), hit = refusing ?? (stopped === null ? void 0 : own[0]);
    if (hit) return Object.assign(decision, { refused: refuseOwn(hit, stopped), met: [metBy(hit)], removals: [], edited: [], readied: [] });
    for (const one of own) {
      decision.met.push(metBy(one));
      questions.push(refuseOwn(one, null).asks);
    }
    if (questions.length) decision.question = `CedarLoom guard: your yes lets the whole call run. ${questions.join(" ")}`;
  } catch (error) {
    Object.assign(decision, failed(error));
  } finally {
    if (kept === void 0) delete process.env["CEDARLOOM_SHELL_FOLDER"];
    else process.env["CEDARLOOM_SHELL_FOLDER"] = kept;
  }
  return decision;
}
async function runGuard(rawInput, options = {}) {
  const loaded2 = options.loaded ?? await hookConfig("guard", options.cwd ?? ".", options.env ?? process.env, true, options.locked);
  const stderr = "warning" in loaded2 ? `${loaded2.warning}
` : "";
  const { locked } = options;
  if (!("warning" in loaded2 || guardOn(loaded2.settings.features.guard, locked))) return { stdout: "", stderr };
  const { calls, line, source, origin, ...decision } = await decide(rawInput, loaded2, options);
  const logs = locked === void 0 || !("warning" in loaded2 || loaded2.settings.features.guard);
  if (logs) try {
    const asked = decision.question !== null;
    for (const call of decision.removals) logRemoval(...removalTarget(call, origin), call, options.env, asked);
    for (const e of decision.edited) logBodyEdit(e.repo, e.n, e.change, options.env, asked);
    for (const pass of decision.readied) logReady(pass, options.env, asked);
  } catch (error) {
    Object.assign(decision, failed(error));
  }
  const { refused, question, met } = decision;
  try {
    const entries = source && logs ? actions(calls, line ?? "", source, refused !== null, met) : [], env = options.env ?? process.env;
    if (source && entries.length) logActions(entries, callerOf(agentOf(options.argv), source, origin, env), env);
  } catch {
  }
  const warned = "warning" in loaded2 ? { systemMessage: loaded2.warning } : {};
  const reason = refused ? `${refused.text}${"warning" in loaded2 ? ` ${loaded2.notice}` : ""} [${refused.rule}]` : question;
  const answered = reason === null ? {} : { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: refused ? "deny" : "ask", permissionDecisionReason: reason } };
  const stdout = reason !== null || "warning" in loaded2 ? JSON.stringify({ ...warned, ...answered }) : "";
  return { stdout, stderr };
}
export {
  decide,
  runGuard
};
