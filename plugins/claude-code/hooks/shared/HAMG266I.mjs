import {
  ISSUE_PROVIDERS,
  OWN,
  REPOSITORY_PROVIDERS,
  azureOrigin,
  giteaOrigin,
  githubOrigin,
  gitlabOrigin,
  partialClone,
  redacted,
  settings,
  sh
} from "./TJMKJAY3.mjs";
import {
  AGENTS
} from "./RW6HHC7D.mjs";

// node_modules/@cedarloom/contracts/src/accounts.mjs
var ACCOUNTS_PROVIDERS = ["signed-in"];
var pickAccountsProvider = (agent, configured = {}) => (Object.hasOwn(configured, agent) ? configured[agent] : void 0) ?? "signed-in";

// node_modules/@cedarloom/contracts/src/sandbox.mjs
var NETWORK = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;
var RUNTIME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;
var SANDBOXES = ["none", "srt", "podman", "docker"];
var CONTAINER_SANDBOXES = ["podman", "docker"];

// node_modules/@cedarloom/contracts/src/session.mjs
var PROVIDERS = ["plain", "terminal", "orca"];

// node_modules/@cedarloom/contracts/src/names.mjs
var ID = /^(?!(?:con|nul|aux|prn|com[1-9]|lpt[1-9])$)[a-z][a-z0-9-]{0,62}[a-z0-9]$/;
var NAME = /^(?:[a-z][a-z0-9-]{0,62}[a-z0-9]|[a-z])$/;
var EXTENSION_PROVIDER = /^(?!(?:con|nul|aux|prn|com[1-9]|lpt[1-9])\/)[a-z][a-z0-9-]{0,62}[a-z0-9]\/(?:[a-z][a-z0-9-]{0,62}[a-z0-9]|[a-z])$/;
function parseExtensionProvider(value) {
  const slash = value.indexOf("/");
  if (slash <= 0 || value.indexOf("/", slash + 1) !== -1) return null;
  const id = value.slice(0, slash);
  const provider = value.slice(slash + 1);
  return ID.test(id) && NAME.test(provider) ? { id, provider } : null;
}
var isExtensionProvider = (value) => typeof value === "string" && parseExtensionProvider(value) !== null;
var UNSAFE_URL = /[\s\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
var SCP_URL = /^[A-Za-z0-9._][A-Za-z0-9._-]*@[A-Za-z0-9][A-Za-z0-9.-]*:[^\s]+$/;
function parseUrl(raw) {
  if (!raw || raw.includes("\\") || UNSAFE_URL.test(raw)) return null;
  if (/^(?:https|ssh|file):\/\//.test(raw)) {
    let parsed;
    try {
      parsed = new URL(raw);
    } catch {
      return null;
    }
    if (parsed.protocol === "https:") {
      if (raw.includes("?") || raw.includes("#") || (raw.slice("https://".length).split("/")[0] ?? "").includes("%")) return null;
      if (!parsed.hostname || parsed.hostname.startsWith("-") || parsed.username || parsed.password) return null;
      return { url: raw, scheme: "https" };
    }
    if (parsed.protocol === "ssh:") {
      if (raw.includes("?") || raw.includes("#") || parsed.search || parsed.hash || parsed.pathname.length <= 1) return null;
      if (!parsed.hostname || parsed.hostname.startsWith("-") || parsed.hostname.includes("%") || parsed.password || parsed.username.startsWith("-") || parsed.username.includes("%")) return null;
      return { url: raw, scheme: "ssh" };
    }
    if (parsed.protocol === "file:") {
      if (parsed.hostname !== "" && parsed.hostname !== "localhost" || parsed.username || parsed.password || parsed.pathname.length <= 1) return null;
      return { url: raw, scheme: "file" };
    }
    return null;
  }
  if (SCP_URL.test(raw) && !raw.includes("::")) return { url: raw, scheme: "ssh" };
  return null;
}
var STATUSES = { repository: REPOSITORY_PROVIDERS, issues: ISSUE_PROVIDERS };
var HOSTED = Object.keys(STATUSES);
var NAMES = { session: PROVIDERS, agent: AGENTS, accounts: ACCOUNTS_PROVIDERS, sandbox: SANDBOXES, repository: Object.keys(REPOSITORY_PROVIDERS), issues: Object.keys(ISSUE_PROVIDERS) };
var names = (capability) => NAMES[capability];
var refusal = (capability, name) => typeof name === "string" && (NAMES[capability].includes(name) || capability === "session" && isExtensionProvider(name)) ? null : `${capability}: must be one of ${NAMES[capability].join(", ")}${capability === "session" ? " or <extension id>/<provider>" : ""}`;
var status = (capability, name) => {
  const found = Object.hasOwn(STATUSES[capability], name) ? STATUSES[capability][name] : void 0;
  if (!found) throw new Error(refusal(capability, name) ?? `${capability}: ${name} is unknown`);
  return found;
};
var ORIGINS = {
  gitlab: gitlabOrigin,
  gitea: (url) => giteaOrigin(url, "gitea"),
  forgejo: (url) => giteaOrigin(url, "forgejo"),
  azure: azureOrigin,
  github: githubOrigin
};
function originOf(url) {
  for (const [provider, rule] of Object.entries(ORIGINS)) {
    const repo = rule(url);
    if (repo) return { provider, repo };
  }
  return void 0;
}
var originRepository = (url) => originOf(url)?.repo;
var REPO_NAME = /^(?!.*\.[Gg][Ii][Tt](?:#|$))[A-Za-z0-9_][A-Za-z0-9._-]*(?:\/(?!\.\.?(?:[/#]|$))[A-Za-z0-9._-]+){1,2}$/;
var TRACKER_KEY = new RegExp(`^(?:[A-Za-z0-9][A-Za-z0-9_-]{0,99}|${REPO_NAME.source.slice(1, -1)})$`);

// node_modules/@cedarloom/shared/src/git.mjs
import { accessSync, closeSync, constants, openSync, statSync } from "node:fs";
import { devNull } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
var program = (name, path = process.env["PATH"]) => (path ?? "").split(delimiter).filter((folder) => isAbsolute(folder)).map((folder) => join(folder, process.platform === "win32" ? `${name}.exe` : name)).find((file) => {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
});
var executable = (name) => (process.env["PATH"] ?? "").split(delimiter).filter((folder) => isAbsolute(folder)).map((folder) => join(folder, process.platform === "win32" ? `${name}.exe` : name)).find((path) => {
  try {
    accessSync(path, constants.X_OK);
    return statSync(path).isFile();
  } catch {
    return false;
  }
});
var gitProgram = () => program("git");
var hasTerminal = () => {
  try {
    closeSync(openSync("/dev/tty", "r"));
    return true;
  } catch {
    return false;
  }
};
var RUNS = /^(?:filter\..*|lfs\.(?:extension|customtransfer)\..*|merge\..*\.driver|diff\.external|diff\..*\.(?:textconv|command)|gpg(?:\..*)?\.program|gpg\.ssh\.defaultkeycommand|url\..*\.(?:insteadof|pushinsteadof)|remote\..*\.(?:uploadpack|receivepack|proxy|vcs)|protocol\.(?:.*\.)?allow|http\.(?:.*\.)?(?:proxy|sslverify|sslcainfo|sslcapath|curloptresolve)|(?:fetch|transfer)\.bundleuri|core\.(?:sshcommand|alternaterefscommand|gitproxy|askpass|pager|editor)|sequence\.editor|credential\..*|include(?:if)?\..*)$/is;
function hookFreeGit(project, program2 = gitProgram(), timeout, env = {}) {
  const git = guardedGit(project, program2, timeout, env);
  return (...args) => git("utf8", args, void 0);
}
function guardedGit(project, program2, timeout, env) {
  if (!program2) throw new Error("git is in no absolute folder of PATH");
  const raw = (encoding, args, input, group = false) => sh(project, program2, ["--no-replace-objects", "--no-optional-locks", "-C", project, "-c", `core.hooksPath=${devNull}`, "-c", "core.fsmonitor=false", "-c", "core.commitGraph=false", "-c", "protocol.ext.allow=never", "-c", "submodule.recurse=false", ...args], timeout, { ...env, LC_ALL: "C" }, encoding, input, group);
  const run = (...args) => raw("utf8", args);
  return (encoding, args, input) => {
    let at = 0;
    while (args[at] === "-c") at += 2;
    const command = args[at] ?? "";
    const listed = settings(run("config", "--show-scope", "-z", "--list"));
    if (partialClone(listed)) throw new Error("git config names a promisor remote or a partial clone filter, whose lazy fetch can run a command");
    const runs = [...new Set(listed.filter(([scope, key]) => OWN.includes(scope) && RUNS.test(key)).map(([, key]) => redacted(key)))];
    if (runs.length) throw new Error(`the git config of ${project} sets ${runs.join(", ")}, which can make git run a command or fetch from elsewhere; remove it to go on`);
    const hooks = [...new Set(listed.map(([, key]) => /^hook\.(.+)\.[^.]+$/is.exec(key)?.[1]).filter((name) => name !== void 0))];
    if (hooks.some((name) => name.includes("="))) throw new Error("git config defines a hook whose name holds =, which -c cannot turn off");
    if (command === "status" && run("ls-files", "--stage", "-z").split("\0").some((entry) => entry.startsWith("160000 "))) throw new Error(`${project} holds a submodule, whose own git config git status would use`);
    const call = command === "fetch" ? [...args.slice(0, at + 1), "--no-recurse-submodules", ...args.slice(at + 1)] : args;
    const remote = ["fetch", "ls-remote", "push"].includes(command) && process.platform !== "win32" && !hasTerminal();
    return raw(encoding, [...hooks.flatMap((name) => ["-c", `hook.${name}.enabled=false`]), ...call], input, remote);
  };
}

// node_modules/@cedarloom/contracts/src/trigger-events.mjs
var TERMINAL_OUTCOMES = ["done", "merged", "stopped", "failed", "escalated", "proposals-only", "not-ready"];
var CHAINED_OUTCOMES = TERMINAL_OUTCOMES.filter((o) => o !== "stopped");
var LABELS = { key: "labels", required: false, values: "labels" };
var BRANCHES = { key: "branches", required: false, values: "branches" };
var AUTHORS = { key: "authors", required: false, values: "logins" };
var REVIEW_STATES = ["approved", "changes-requested", "commented"];
var CONCLUSIONS = ["success", "failure", "cancelled", "timed-out", "action-required", "neutral", "skipped", "stale", "startup-failure"];
var TRIGGER_EVENTS = {
  "issue.opened": {
    category: "issues",
    capability: "issues",
    state: false,
    description: "An issue is opened, carrying one of the labels and by one of the authors where they are set.",
    filter: [LABELS, AUTHORS]
  },
  "issue.labeled": {
    category: "issues",
    capability: "issues",
    state: true,
    description: "An issue carries one of the labels: when the label is added, or already when the trigger is switched on.",
    filter: [{ ...LABELS, required: true }]
  },
  "issue.unlabeled": {
    category: "issues",
    capability: "issues",
    state: false,
    description: "One of the labels is removed from an issue.",
    filter: [{ ...LABELS, required: true }]
  },
  "issue.assigned": {
    category: "issues",
    capability: "issues",
    state: false,
    description: "An issue is assigned, to one of the assignees and carrying one of the labels where they are set.",
    filter: [{ key: "assignees", required: false, values: "logins" }, LABELS]
  },
  "issue.commented": {
    category: "issues",
    capability: "issues",
    state: false,
    description: "Someone comments on an issue, one of the authors where they are set.",
    filter: [AUTHORS]
  },
  "issue.closed": {
    category: "issues",
    capability: "issues",
    state: false,
    description: "An issue is closed, carrying one of the labels where they are set.",
    filter: [LABELS]
  },
  "issue.reopened": {
    category: "issues",
    capability: "issues",
    state: false,
    description: "An issue is reopened, carrying one of the labels where they are set.",
    filter: [LABELS]
  },
  "issue.status-changed": {
    category: "issues",
    capability: "issues",
    state: false,
    description: "An issue moves to another status of the tracker's workflow, to one of the statuses where they are set.",
    filter: [{ key: "statuses", required: false, values: "names" }, LABELS]
  },
  "issue.matched": {
    category: "issues",
    capability: "issues",
    state: true,
    description: "An open issue matches the query, in the issue provider's language (GitHub's search syntax, a GitLab filter as JSON, Gitea's search text, Azure Boards' WIQL, Jira's JQL, a Linear IssueFilter as JSON): when it comes to match, or already when the trigger is switched on.",
    filter: [{ key: "query", required: true, values: "query" }]
  },
  "pr.opened": {
    category: "pull-requests",
    capability: "repository",
    state: false,
    description: "A pull request is opened, into one of the branches, carrying one of the labels and by one of the authors where they are set.",
    filter: [BRANCHES, LABELS, AUTHORS]
  },
  "pr.ready": {
    category: "pull-requests",
    capability: "repository",
    state: false,
    description: "A draft pull request is marked ready for review, carrying one of the labels where they are set.",
    filter: [LABELS]
  },
  "pr.review-requested": {
    category: "pull-requests",
    capability: "repository",
    state: false,
    description: "A review is requested on a pull request, from one of the reviewers and carrying one of the labels where they are set.",
    filter: [{ key: "reviewers", required: false, values: "logins" }, LABELS]
  },
  "pr.reviewed": {
    category: "pull-requests",
    capability: "repository",
    state: false,
    description: "A pull request gets a review, into one of the branches and in one of the states where they are set.",
    filter: [BRANCHES, { key: "states", required: false, values: "names", options: REVIEW_STATES }]
  },
  "pr.checks-failed": {
    category: "pull-requests",
    capability: "repository",
    state: true,
    description: "A check of an open pull request's head fails, into one of the branches and carrying one of the labels where they are set.",
    filter: [BRANCHES, LABELS]
  },
  "pr.checks-passed": {
    category: "pull-requests",
    capability: "repository",
    state: true,
    description: "Every check of an open pull request's head passes, into one of the branches and carrying one of the labels where they are set.",
    filter: [BRANCHES, LABELS]
  },
  "pr.conflicted": {
    category: "pull-requests",
    capability: "repository",
    state: true,
    description: "An open pull request's head conflicts with its base, into one of the branches and carrying one of the labels where they are set.",
    filter: [BRANCHES, LABELS]
  },
  "pr.needs-care": {
    category: "pull-requests",
    capability: "watcher",
    state: true,
    shipped: "pull-requests",
    description: "An open pull request the watcher takes care of needs work: a failed check, a merge conflict, commits that break a branch rule, a review text asking for changes or a review bot's open thread.",
    filter: []
  },
  "pr.merged": {
    category: "pull-requests",
    capability: "repository",
    state: false,
    description: "A pull request is merged, into one of the branches and carrying one of the labels where they are set.",
    filter: [BRANCHES, LABELS]
  },
  "pr.closed": {
    category: "pull-requests",
    capability: "repository",
    state: false,
    description: "A pull request is closed without a merge, into one of the branches and carrying one of the labels where they are set.",
    filter: [BRANCHES, LABELS]
  },
  "release.published": {
    category: "releases",
    capability: "repository",
    state: false,
    description: "A release is published.",
    filter: []
  },
  "workflow.completed": {
    category: "ci",
    capability: "repository",
    state: false,
    description: "A CI workflow run completes, of one of the workflows, on one of the branches and with one of the conclusions where they are set.",
    filter: [{ key: "workflows", required: false, values: "names" }, BRANCHES, { key: "conclusions", required: false, values: "names", options: CONCLUSIONS }]
  },
  "branch.pushed": {
    category: "code",
    capability: "repository",
    state: true,
    description: "One of the branches gets a new head commit.",
    filter: [{ ...BRANCHES, required: true }]
  },
  "branch.red": {
    category: "ci",
    capability: "watcher",
    state: true,
    shipped: "red-main",
    description: "A check fails on the default branch's newest commit, and neither a rerun nor an open pull request repairs it.",
    filter: []
  },
  "alert.opened": {
    category: "code",
    capability: "watcher",
    state: true,
    shipped: "alerts",
    description: "A security alert with a patched version is open.",
    filter: []
  },
  "run.ended": {
    category: "runs",
    capability: "watcher",
    state: false,
    description: "A flow run of the repository ends, of one of the templates and with one of the outcomes where they are set: the run it starts follows it, at most 3 runs after the run that started the chain. A stopped run starts none.",
    filter: [{ key: "templates", required: false, values: "names" }, { key: "outcomes", required: false, values: "names", options: CHAINED_OUTCOMES }]
  },
  merges: {
    category: "code",
    capability: "watcher",
    state: false,
    description: "Its count of merges to the default branch comes since the watcher last fired it, bots' merges left out: it fires once, and counts again from there.",
    filter: []
  },
  schedule: {
    category: "schedule",
    capability: "clock",
    state: false,
    description: "A time comes, as at names it: every few hours, every day, on weekdays, on a weekday, every 2 weeks or on a day of the month.",
    filter: []
  }
};
var TRIGGER_KINDS = Object.keys(TRIGGER_EVENTS);
var FILTER_KEYS = [...new Set(Object.values(TRIGGER_EVENTS).flatMap((e) => e.filter).map((f) => f.key))];
var after = (at, since) => Date.parse(at) > Date.parse(since);
var anyOf = (list, names2) => list === void 0 || names2.some((n) => n !== null && list.some((l) => l.toLowerCase() === n.toLowerCase()));

export {
  ACCOUNTS_PROVIDERS,
  pickAccountsProvider,
  NETWORK,
  RUNTIME,
  SANDBOXES,
  CONTAINER_SANDBOXES,
  PROVIDERS,
  ID,
  NAME,
  EXTENSION_PROVIDER,
  parseExtensionProvider,
  isExtensionProvider,
  parseUrl,
  HOSTED,
  names,
  refusal,
  status,
  originOf,
  originRepository,
  REPO_NAME,
  TRACKER_KEY,
  program,
  executable,
  gitProgram,
  hookFreeGit,
  TERMINAL_OUTCOMES,
  TRIGGER_EVENTS,
  TRIGGER_KINDS,
  FILTER_KEYS,
  after,
  anyOf
};
