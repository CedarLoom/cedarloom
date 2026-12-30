#!/usr/bin/env node
// The forge is where your code is hosted and its rules live (GitHub, GitLab, Gitea, Forgejo or Azure DevOps). This script reads how a GitHub repository or owner is set up there and compares it with the recommended setup (forge.md).
// It only reads: every call is a GET through `gh api` with your gh login.
// Usage: node forge.mjs <owner/repo | owner> [--json]
// An owner audits its organization settings (none for a user account), then each of its repositories that is neither archived nor a fork, by name.
// Each check prints ok, change (a suggestion, with its reason), note (worth a look, nothing required) or unread (the login cannot read it: never counted as ok).
// Exit 0 when the read ran, whatever it found; 1 when gh is missing or the target cannot be read; 2 on a usage error.


// plugins/cedarloom-skills/skills/maintain/scripts/forge.mts
import { spawnSync } from "node:child_process";

// plugins/cedarloom-skills/lib/git.mts
import { accessSync, closeSync, constants, lstatSync, openSync, readdirSync, realpathSync, statSync } from "node:fs";
import { delimiter, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

// packages/shared/src/child.mts
var REPOSITORY_VARS = { gh: "GH_REPO", glab: "GITLAB_REPO" };
var ELSEWHERE = new Set(Object.values(REPOSITORY_VARS));

// plugins/cedarloom-skills/lib/git.mts
function executable(name, pathEnv = process.env["PATH"]) {
  if (!name || name.includes("/") || name.includes("\\")) return void 0;
  const extensions = process.env["PATHEXT"]?.split(delimiter).filter(Boolean) ?? [""];
  for (const folder of (pathEnv ?? "").split(delimiter)) {
    if (!folder || !isAbsolute(folder)) continue;
    for (const extension of extensions) {
      const file = join(folder, `${name}${extension}`);
      try {
        if (!statSync(file).isFile()) continue;
        accessSync(file, constants.X_OK);
        return file;
      } catch {
      }
    }
  }
  return void 0;
}
var SYSTEM_GIT_PATHS = [
  "/Library/Developer/CommandLineTools/usr/bin/git",
  "/Applications/Xcode.app/Contents/Developer/usr/bin/git",
  "/usr/bin/git",
  "/usr/local/bin/git",
  "/opt/homebrew/bin/git",
  join(process.env["ProgramFiles"] ?? "C:\\Program Files", "Git", "cmd", "git.exe"),
  join(process.env["LOCALAPPDATA"] ?? "", "Programs", "Git", "cmd", "git.exe")
];
var GIT = SYSTEM_GIT_PATHS.find((p) => resolve(p) === p && Boolean(statSync(p, { throwIfNoEntry: false })?.isFile()));

// packages/shared/src/help.mts
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
function help(url, args, more = "") {
  if (args[0] !== "--help") return false;
  const lines = readFileSync(fileURLToPath(url), "utf8").split(/\r?\n/);
  const head = lines.slice(lines[0]?.startsWith("#!") ? 1 : 0);
  const end = head.findIndex((line) => !line.startsWith("//"));
  const comment = head.slice(0, end < 0 ? head.length : end).map((line) => line.replace(/^\/\/ ?/, ""));
  process.stdout.write(`${[...comment, more].filter(Boolean).join("\n")}
`);
  return true;
}

// plugins/cedarloom-skills/lib/main.mts
import { realpathSync as realpathSync2 } from "node:fs";
import { fileURLToPath as fileURLToPath2 } from "node:url";
function isMain(url) {
  if (!process.argv[1]) return false;
  try {
    return realpathSync2(process.argv[1]) === realpathSync2(fileURLToPath2(url));
  } catch {
    return false;
  }
}

// plugins/cedarloom-skills/skills/maintain/scripts/forge.mts
var isJson = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
var field = (value, ...keys) => keys.reduce((at, key) => isJson(at) ? at[key] : void 0, value);
var BRANCH_RULES = [
  ["deletion", "the default branch cannot be deleted"],
  ["non_fast_forward", "nobody can force-push over history others built on"],
  ["pull_request", "every change arrives through a pull request"],
  ["required_status_checks", "a change merges only once CI is green"],
  ["code_scanning", "CodeQL results gate the merge"],
  ["required_linear_history", "history stays one line, easy to read and to revert"],
  ["required_signatures", "every commit shows who made it"]
];
var DEPENDABOT_FILES = [".github/dependabot.yml", ".github/dependabot.yaml"];
var RENOVATE_FILES = ["renovate.json", "renovate.json5", ".github/renovate.json", ".github/renovate.json5", ".renovaterc", ".renovaterc.json"];
var RELEASE_FILES = ["release-please-config.json", ".changeset/config.json"];
var RELEASE_ACTION = /release-please-action|changesets\/action/;
var PAGE = 100;
function readAll(read, path, pick = (body) => body) {
  const items = [];
  for (let page = 1; ; page++) {
    const reply = read(`${path}${path.includes("?") ? "&" : "?"}per_page=${PAGE}&page=${page}`);
    const list = reply.status === 200 ? pick(reply.body) : void 0;
    if (!Array.isArray(list)) return { failed: reply };
    items.push(...list.filter(isJson));
    if (list.length < PAGE) return { items };
  }
}
var decoded = (body) => {
  const content = field(body, "content");
  return typeof content === "string" && field(body, "encoding") === "base64" ? Buffer.from(content, "base64").toString("utf8") : "";
};
function auditRepo(repo, read) {
  const out = [];
  const add = (check, status, text) => {
    out.push({ target: repo, check, status, text });
  };
  const unread = (check, reply) => {
    add(check, "unread", `HTTP ${reply.status}: this login cannot read it, so it is not counted as set up`);
  };
  const meta = read(`repos/${repo}`);
  if (meta.status !== 200) throw new Error(`cannot read ${repo} (HTTP ${meta.status})`);
  const branch = field(meta.body, "default_branch");
  if (typeof branch !== "string" || !branch) throw new Error(`${repo} has no default branch to audit`);
  const ref = branch.split("/").map(encodeURIComponent).join("/");
  const file = (path) => {
    const reply = read(`repos/${repo}/contents/${path}?ref=${encodeURIComponent(branch)}`);
    return reply.status === 200 ? decoded(reply.body) : reply.status === 404 ? null : reply;
  };
  const isReply = (value) => isJson(value) && typeof value["status"] === "number";
  const isPublic = field(meta.body, "private") === false;
  const admin = field(meta.body, "permissions", "admin") === true;
  const push = field(meta.body, "permissions", "push") === true;
  const rules = readAll(read, `repos/${repo}/rules/branches/${ref}`);
  let mergeQueue;
  if ("failed" in rules) unread("ruleset", rules.failed);
  else {
    mergeQueue = rules.items.some((rule) => rule["type"] === "merge_queue");
    const all = rules.items;
    const types = new Set(all.map((rule) => String(rule["type"])));
    for (const [type, why] of BRANCH_RULES) {
      add(`ruleset.${type}`, types.has(type) ? "ok" : "change", types.has(type) ? `${branch}: ${type} is on` : `${branch}: add the rule ${type} to a ruleset, so ${why}`);
    }
    const tools = all.filter((rule) => rule["type"] === "code_scanning").flatMap((rule) => {
      const list = field(rule, "parameters", "code_scanning_tools");
      return Array.isArray(list) ? list.map((tool) => field(tool, "tool")) : [];
    });
    if (types.has("code_scanning") && !tools.includes("CodeQL")) {
      add("ruleset.code_scanning.codeql", "change", `${branch}: the code scanning rule gates on ${tools.join(", ") || "no tool"}; add CodeQL, so its results gate the merge too`);
    }
    if (types.has("pull_request") && !all.some((rule) => rule["type"] === "pull_request" && field(rule, "parameters", "required_review_thread_resolution") === true)) {
      add("ruleset.pull_request.threads", "change", `${branch}: require resolved conversations, so no review comment is left behind at merge`);
    }
  }
  const merges = { squash: field(meta.body, "allow_squash_merge"), merge: field(meta.body, "allow_merge_commit"), rebase: field(meta.body, "allow_rebase_merge") };
  if (merges.squash === void 0) add("merge.methods", "unread", "merge methods are not visible to this login");
  else if (merges.squash === true && merges.merge === false && merges.rebase === false) add("merge.methods", "ok", "squash merge only");
  else add("merge.methods", "change", "allow squash merge only, so each pull request lands as one commit with its title");
  const deleteBranch = field(meta.body, "delete_branch_on_merge");
  if (deleteBranch === void 0) add("merge.delete-branch", "unread", "not visible to this login, so not counted as set up");
  else if (deleteBranch === true) add("merge.delete-branch", "ok", "merged branches are deleted");
  else add("merge.delete-branch", "change", "turn on deleting the head branch after a merge, so finished branches clean themselves up");
  const security = field(meta.body, "security_and_analysis");
  for (const [key, text] of [
    ["secret_scanning", "secret scanning finds credentials committed by mistake"],
    ["secret_scanning_push_protection", "push protection stops a secret before it lands"],
    ["dependabot_security_updates", "security updates open a pull request for a vulnerable dependency"]
  ]) {
    const status = field(security, key, "status");
    if (status === void 0) add(`security.${key}`, "unread", "not shown to this login (admins only, and on private repositories some need a paid plan), so not counted as set up");
    else add(`security.${key}`, status === "enabled" ? "ok" : "change", status === "enabled" ? `${key} is on` : `turn on ${key}: ${text}`);
  }
  if (admin) {
    const alerts = read(`repos/${repo}/vulnerability-alerts`);
    if (alerts.status === 204) add("security.alerts", "ok", "Dependabot alerts are on");
    else if (alerts.status === 404) add("security.alerts", "change", "turn on Dependabot alerts, so you hear about a vulnerable dependency");
    else unread("security.alerts", alerts);
  } else add("security.alerts", "unread", "shown to repository admins only, so not counted as set up");
  if (isPublic) {
    const reporting = read(`repos/${repo}/private-vulnerability-reporting`);
    if (reporting.status !== 200) unread("security.reporting", reporting);
    else add("security.reporting", field(reporting.body, "enabled") === true ? "ok" : "change", field(reporting.body, "enabled") === true ? "private vulnerability reporting is on" : "turn on private vulnerability reporting, so people can tell you about a hole without making it public");
  }
  const token = read(`repos/${repo}/actions/permissions/workflow`);
  if (token.status !== 200) unread("actions.token", token);
  else add("actions.token", field(token.body, "default_workflow_permissions") === "read" ? "ok" : "change", field(token.body, "default_workflow_permissions") === "read" ? "the workflow token is read-only by default" : "make the workflow token read-only by default; each job asks for what it needs");
  if (isPublic) {
    const forks = read(`repos/${repo}/actions/permissions/fork-pr-contributor-approval`);
    if (forks.status !== 200) unread("actions.fork-approval", forks);
    else add("actions.fork-approval", field(forks.body, "approval_policy") === "all_external_contributors" ? "ok" : "change", field(forks.body, "approval_policy") === "all_external_contributors" ? "every outside contributor's fork pull request waits for approval before workflows run" : "require approval for workflows on every fork pull request from an outside contributor");
  }
  const environments = readAll(read, `repos/${repo}/environments`, (body) => field(body, "environments"));
  if ("failed" in environments) unread("environments", environments.failed);
  else {
    for (const env of environments.items.sort((a, b) => String(a["name"]) < String(b["name"]) ? -1 : 1)) {
      const name = String(env["name"]);
      const check = `environments.${name}`;
      if (field(env, "deployment_branch_policy", "custom_branch_policies") === true) {
        const policies = readAll(read, `repos/${repo}/environments/${encodeURIComponent(name)}/deployment-branch-policies`, (body) => field(body, "branch_policies"));
        if ("failed" in policies) {
          unread(check, policies.failed);
          continue;
        }
        const refs = policies.items.map((policy) => `${String(policy["type"] ?? "branch")} ${String(policy["name"])}`);
        if (refs.length === 1 && refs[0] === `branch ${branch}`) add(check, "ok", `deploys from ${branch} only`);
        else add(check, "note", `deploys from ${refs.join(", ") || "no branch"}; for publishing, ${branch} alone keeps its secrets away from other branches`);
      } else if (field(env, "deployment_branch_policy", "protected_branches") === true) {
        add(check, "note", "deploys from every protected branch; for publishing, naming the default branch alone is tighter");
      } else add(check, "change", `limit the branches that deploy here, so its secrets reach no pull request branch`);
    }
  }
  const listing = read(`repos/${repo}/contents/.github/workflows?ref=${encodeURIComponent(branch)}`);
  const workflows = [];
  let workflowsFailed = listing.status === 200 || listing.status === 404 ? void 0 : listing;
  for (const entry of listing.status === 200 && Array.isArray(listing.body) ? listing.body.filter(isJson) : []) {
    const name = String(entry["name"]);
    if (!/\.ya?ml$/.test(name)) continue;
    const text = file(`.github/workflows/${name}`);
    if (isReply(text)) {
      workflowsFailed = text;
      break;
    }
    if (text) workflows.push(text);
  }
  if (mergeQueue === true) {
    if (workflows.some((text) => /merge_group/.test(text))) add("ruleset.merge_queue", "ok", `${branch}: a merge queue tests ready pull requests together, and CI runs on merge_group`);
    else if (workflowsFailed) unread("ruleset.merge_queue", workflowsFailed);
    else add("ruleset.merge_queue", "change", `${branch}: the merge queue is on, but no workflow runs on merge_group, so the queue waits for checks that never come`);
  } else if (mergeQueue === false) {
    if (isPublic && field(meta.body, "owner", "type") === "Organization") add("ruleset.merge_queue", "change", `${branch}: add a merge queue, so ready pull requests are tested together and merge in order without updating each branch`);
    else add("ruleset.merge_queue", "note", "a merge queue needs a public repository an organization owns, or GitHub Enterprise Cloud");
  }
  const codeqlInWorkflow = workflows.some((text) => /codeql/i.test(text) && /pull_request/.test(text));
  const defaultSetup = read(`repos/${repo}/code-scanning/default-setup`);
  if (codeqlInWorkflow || field(defaultSetup.body, "state") === "configured") add("codeql", "ok", codeqlInWorkflow ? "a workflow runs CodeQL on pull requests" : "CodeQL default setup runs on pull requests");
  else if (workflowsFailed) unread("codeql", workflowsFailed);
  else {
    const analyses = read(`repos/${repo}/code-scanning/analyses?per_page=1&tool_name=CodeQL&ref=${encodeURIComponent(`refs/heads/${branch}`)}`);
    const ran = analyses.status === 200 && Array.isArray(analyses.body) && analyses.body.length > 0;
    if (ran) add("codeql", "note", `CodeQL has run on ${branch}, but no workflow here runs it on pull requests`);
    else if (analyses.status === 200 || analyses.status === 404 && push) add("codeql", "change", "run CodeQL on every pull request and on the default branch");
    else unread("codeql", analyses);
  }
  let deps;
  let depsFailed;
  let emptyDependabot;
  for (const path of [...DEPENDABOT_FILES, ...RENOVATE_FILES]) {
    const text = file(path);
    if (isReply(text)) {
      depsFailed = text;
      break;
    }
    if (text === null) continue;
    if (DEPENDABOT_FILES.includes(path) && !/package-ecosystem:/.test(text)) {
      emptyDependabot = path;
      continue;
    }
    deps = path;
    break;
  }
  if (depsFailed) unread("dependencies", depsFailed);
  else if (deps) add("dependencies", "ok", `${deps} keeps dependencies current`);
  else if (emptyDependabot) add("dependencies", "change", `${emptyDependabot} names no package-ecosystem, so it updates nothing; add one entry per ecosystem`);
  else add("dependencies", "change", "add Dependabot or Renovate, so dependency updates come to you as pull requests");
  const releaseAction = workflows.some((text) => RELEASE_ACTION.test(text));
  if (releaseAction) add("release", "ok", "a workflow runs release-please or changesets");
  else if (workflowsFailed) unread("release", workflowsFailed);
  else {
    let config;
    for (const path of RELEASE_FILES) {
      const text = file(path);
      if (isReply(text)) {
        unread("release", text);
        return out;
      }
      if (text !== null) {
        config = path;
        break;
      }
    }
    add("release", "note", config ? `${config} is there, but no workflow runs its tool; add one so the release pull request opens by itself` : "no release automation found; if this repository ships releases, release-please or changesets can open the release pull request for you");
  }
  return out;
}
function auditOwner(owner, read) {
  const user = read(`users/${owner}`);
  if (user.status !== 200) throw new Error(`cannot read ${owner} (HTTP ${user.status})`);
  const out = [];
  const isOrg = field(user.body, "type") === "Organization";
  if (isOrg) {
    const add = (check, status, text) => {
      out.push({ target: owner, check, status, text });
    };
    const org = read(`orgs/${owner}`);
    if (org.status !== 200) throw new Error(`cannot read the organization ${owner} (HTTP ${org.status})`);
    const twoFactor = field(org.body, "two_factor_requirement_enabled");
    if (typeof twoFactor !== "boolean") add("org.2fa", "unread", "shown to organization owners only, so not counted as set up");
    else add("org.2fa", twoFactor ? "ok" : "change", twoFactor ? "two-factor authentication is required" : "require two-factor authentication for every member");
    const base = field(org.body, "default_repository_permission");
    if (typeof base !== "string") add("org.base-permission", "unread", "shown to organization owners only, so not counted as set up");
    else add("org.base-permission", base === "read" || base === "none" ? "ok" : "change", base === "read" || base === "none" ? `members get ${base} by default` : `members get ${base} on every repository by default; read or none keeps write access a choice per team`);
    const token = read(`orgs/${owner}/actions/permissions/workflow`);
    if (token.status !== 200) add("org.actions.token", "unread", `HTTP ${token.status}: this login cannot read it, so it is not counted as set up`);
    else add("org.actions.token", field(token.body, "default_workflow_permissions") === "read" ? "ok" : "change", field(token.body, "default_workflow_permissions") === "read" ? "the workflow token is read-only by default" : "make the workflow token read-only by default for every repository");
  }
  const self = !isOrg && String(field(read("user").body, "login")).toLowerCase() === owner.toLowerCase();
  if (!isOrg && !self) out.push({ target: owner, check: "owner.private", status: "note", text: "only the public repositories of another account are visible, so its private ones are not audited" });
  const repos = readAll(read, isOrg ? `orgs/${owner}/repos?type=sources` : self ? "user/repos?affiliation=owner" : `users/${owner}/repos?type=owner`);
  if ("failed" in repos) throw new Error(`cannot list the repositories of ${owner} (HTTP ${repos.failed.status})`);
  const names = repos.items.filter((repo) => repo["archived"] !== true && repo["fork"] !== true && String(field(repo, "owner", "login")).toLowerCase() === owner.toLowerCase()).map((repo) => String(repo["full_name"]));
  for (const name of names.sort()) out.push(...auditRepo(name, read));
  return out;
}
function format(findings) {
  const lines = [];
  let target = "";
  for (const f of findings) {
    if (f.target !== target) {
      target = f.target;
      lines.push(`${lines.length ? "\n" : ""}${target}`);
    }
    lines.push(`  ${f.status.padEnd(7)}${f.check}: ${f.text}`);
  }
  const count = (status) => findings.filter((f) => f.status === status).length;
  lines.push("", `${count("ok")} ok, ${count("change")} suggested changes, ${count("note")} notes, ${count("unread")} not readable with this login.`);
  return `${lines.join("\n")}
`;
}
function ghReader(gh) {
  return (path) => {
    const run = spawnSync(gh, ["api", "--method", "GET", path], { encoding: "utf8", windowsHide: true, timeout: 6e4, killSignal: "SIGKILL", maxBuffer: 16 * 1024 * 1024 });
    if (run.error) throw run.error;
    if (run.status === 0) return { status: run.stdout.trim() ? 200 : 204, body: run.stdout.trim() ? JSON.parse(run.stdout) : null };
    const status = /\(HTTP (\d{3})\)/.exec(run.stderr)?.[1];
    if (!status) throw new Error(`gh api ${path} failed: ${run.stderr.trim()}`);
    return { status: Number(status), body: null };
  };
}
if (isMain(import.meta.url)) {
  const args = process.argv.slice(2);
  if (help(import.meta.url, args)) process.exit(0);
  const json = args.includes("--json");
  const targets = args.filter((a) => a !== "--json");
  const target = targets[0];
  if (targets.length !== 1 || !target || !/^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\/(?!\.\.?$)[\w.-]+)?$/.test(target)) {
    process.stderr.write("forge: name one owner/repo or owner, optionally with --json (--help for usage)\n");
    process.exit(2);
  }
  const gh = executable("gh");
  if (!gh) {
    process.stderr.write("forge: gh is not on PATH; install the GitHub CLI and run gh auth login\n");
    process.exit(1);
  }
  try {
    const findings = target.includes("/") ? auditRepo(target, ghReader(gh)) : auditOwner(target, ghReader(gh));
    process.stdout.write(json ? `${JSON.stringify(findings, null, 2)}
` : format(findings));
  } catch (error) {
    process.stderr.write(`forge: ${error instanceof Error ? error.message : String(error)}
`);
    process.exit(1);
  }
}
export {
  auditOwner,
  auditRepo
};
