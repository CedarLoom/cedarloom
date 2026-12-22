import { fold } from "../../shared/fold.mjs";
const MERGE = "a merge outside the merge path";
const RELEASE = "a release";
const DISPATCH = "a workflow or pipeline run";
const ADMIN = "a GitHub admin operation";
const TOKEN = "a command that prints or changes the gh token";
const UNREAD = "a GraphQL query from a file or stdin, which the guard cannot read";
const PATH_UNREAD = "a write to an API path the shell fills in, which the guard cannot read";
const SHELL_UNREAD = "a call whose program, command, options or request the shell supplies in a form the guard cannot read";
const GIT_ALIAS = "a git alias the guard cannot read: from an environment variable, or in a chain of aliases too long";
const REMOVAL = "a removal of an issue without the owner's consent (a close as not planned or as a duplicate, or a delete)";
const BODY = "an issue body edit that may drop Done when items";
const LABEL = "a change that sets an owner's label";
const READY = "an addition of the ready label, which starts work on an issue";
const LABEL_UNREAD = "a label change while the CedarLoom config could not be read";
const CLI_MERGE = "cedarloom merge or a cedarloom gate decision, the owner's merge or approval of a pull request";
const PLAN_UNREAD = "cedarloom backlog apply of a plan the guard cannot read";
const CLI_MODEL = "cedarloom model, the owner's model override of a task, which may raise its spend";
const CALL_WRITE = "a write through the cedarloom command's providers/call.mjs, which merges, labels or files what the guard cannot read";
const CLI_EXT_APPROVE = "cedarloom ext approve, ext grant or ext run --confirm, the owner's approval of outside extension code or of running one of its actions without asking";
const CLI_SETTINGS = "a change of the owner's settings (cedarloom config set of an owner setting, ext set, merge on, watch add, resume, cap, or flow save or delete of a user template)";
const CONFIG_EDIT = "a change of a user or local config setting (cedarloom config set, or triggers enable, disable or remove, outside the project scope)";
const OWNER_FILE = "a write of a file only the owner writes (the user config, the watcher's overrides.json, a file of the user's flow templates, or a file of the extension store, whose approvals and grants the owner writes)";
const HOST_SWITCH = "a change that turns CedarLoom's hooks or plugin off, or a shell write of a host's settings file, which the guard cannot read";
const GL_ADMIN = "a GitLab admin operation";
const GL_TOKEN = "a command that prints or changes a GitLab token or CI secret";
const GL_REMOVAL = "a removal of a GitLab issue or merge request without the owner's consent (a delete, a move, a promotion, a close as a duplicate or a status that closes it)";
const GL_BODY = "a GitLab issue description edit that may drop Done when items";
const GL_UNREAD = "a GitLab text or request body the guard cannot read for quick actions and labels (a file, stdin, an editor, a form body or a word the shell fills in)";
const GT_ADMIN = "a Gitea or Forgejo admin operation";
const GT_TOKEN = "a command that prints or changes a Gitea or Forgejo token or a runner registration token";
const GT_REMOVAL = "a removal of a Gitea or Forgejo issue without the owner's consent (a delete)";
const GT_BODY = "a Gitea or Forgejo issue body edit that may drop Done when items";
const AZ_ADMIN = "an Azure DevOps admin operation";
const AZ_TOKEN = "a command that prints or changes an Azure or Azure DevOps token or sign-in";
const AZ_REMOVAL = "a removal of an Azure DevOps work item without the owner's consent (a delete or the state Removed)";
const AZ_BODY = "an Azure DevOps work item description edit that may drop Done when items";
const AZ_UNREAD = "an Azure DevOps value or request body the guard cannot read (a file, stdin or a word the shell fills in)";
const LN_ADMIN = "a Linear admin operation or token (webhooks, integrations, teams, members, workflow states, API keys, OAuth)";
const LN_REMOVAL = "a removal of a Linear issue without the owner's consent (a delete, an archive, a duplicate relation or a state change)";
const LN_BODY = "a Linear issue description edit that may drop Done when items";
const JR_ADMIN = "a Jira admin operation";
const JR_TOKEN = "a command that changes an Atlassian sign-in";
const JR_REMOVAL = "a removal of a Jira work item without the owner's consent (a delete, an archive, a transition that may close it as Won't Do, or a Duplicate link)";
const JR_BODY = "a Jira work item description edit that may drop Done when items";
const REMOVALS = /* @__PURE__ */ new Set([REMOVAL, BODY, GL_REMOVAL, GL_BODY, GT_REMOVAL, GT_BODY, AZ_REMOVAL, AZ_BODY, LN_REMOVAL, LN_BODY, JR_REMOVAL, JR_BODY]);
const RELAXED = { [RELEASE]: "release", [DISPATCH]: "dispatch", [CONFIG_EDIT]: "configEdits" };
let passing = () => false;
const held = (category, thing) => !passing(category, thing);
function passingFor(pass, judge) {
  const was = passing;
  passing = pass;
  try {
    return judge();
  } finally {
    passing = was;
  }
}
const NEXT = {
  [REMOVAL]: `Ask the owner: they close it on GitHub, or add their consent label (the removalOk label of the CedarLoom config) to the issue; then \`gh issue close <n> -R <owner/repo> --reason "not planned"\` (or \`--duplicate-of <m>\`) alone passes. A duplicate passes once its canonical issue holds each of its Done when items, else its body, else its title.`,
  [BODY]: `Edit an issue body only as \`gh issue edit <n> -R <owner/repo> --body-file <absolute path>\` alone: it passes while the new body keeps as many Done when items, or the issue carries the owner's consent label (removalOk).`,
  [LABEL_UNREAD]: "Until the config loads, every label change the guard reads is refused, whichever label it names; an owner's label stays refused after that. Fix the config error `cedarloom doctor` names, or update the CedarLoom plugin where the config holds keys it does not know.",
  [LABEL]: "Only the owner sets the removalOk, planAccepted and uncapped labels of the CedarLoom config and the labels of its model, effort and vendor prefixes, and lowers a task's risk label: a session may add the risk prefix's critical label and remove none. A new issue's labels go in `gh issue create --label` or `-f 'labels[]=<name>'` fields: a body from `--input` or a labels field from a file may hide one, so it is refused too.",
  [READY]: "Ask the owner: they add the ready label, or set actions.ready to notify or allow in the user config for the issue's risk class (the higher of its Risk line and its risk label, critical without a risk label), its repository and its labels; a new issue counts as critical.",
  [CLI_MERGE]: "The owner runs `cedarloom merge` or `cedarloom gate` in a terminal, or decides in the app: tell them which pull requests wait for it.",
  [PLAN_UNREAD]: "Write the plan in a call of its own, then apply it in the next, alone and by its literal absolute path.",
  [CLI_MODEL]: "The owner sets a model override with `cedarloom model set` or in the app: tell them which task needs which model and why.",
  [CALL_WRITE]: "Make the call with the host's own CLI, which the guard reads, or leave it to the owner.",
  [CLI_EXT_APPROVE]: "The owner runs `cedarloom ext approve <id>`, `cedarloom ext grant <id> <action>` or `cedarloom ext run <id> <action> --confirm` themselves after reviewing the extension.",
  [CLI_SETTINGS]: "Ask the owner: they change it in a terminal or the app. A project config change (`--scope project`) goes in a pull request.",
  [CONFIG_EDIT]: "Give the owner the `cedarloom config set` command to run, or put a project setting in a pull request (`--scope project`); the owner sets actions.configEdits to notify or allow in the user config to let sessions write it.",
  [RELEASE]: "Ask the owner: they release or tag themselves, or set actions.release to notify or allow in the user config.",
  [DISPATCH]: "Ask the owner: they start the run themselves, list the workflow in dispatchWorkflows, or set actions.dispatch to notify or allow in the user config.",
  [HOST_SWITCH]: "The owner does this in a terminal of their own. Change any other setting of that file with the file edit tool, and start an agent with its own settings and home folder.",
  [OWNER_FILE]: "Ask the owner: they change it with `cedarloom config set` or `cedarloom model set` in a terminal, or in the app.",
  [GL_REMOVAL]: "Ask the owner: they do it on GitLab, or the owner sets actions.removals to notify or allow in the user config.",
  [GL_BODY]: "Ask the owner: they edit it on GitLab, or the owner sets actions.removals to notify or allow in the user config.",
  [GL_UNREAD]: "Give the text as a literal -d or -m value or a JSON body, without $ or a backtick.",
  [PATH_UNREAD]: "Write the path and method literally, without a shell variable or a backtick; a $ the path itself holds, such as Azure DevOps workitems/$Bug, as %24.",
  [GL_TOKEN]: "List projects with simple=true; the owner reads and changes tokens and CI secrets themselves.",
  [GT_REMOVAL]: "Ask the owner: they do it on Gitea or Forgejo, or the owner sets actions.removals to notify or allow in the user config.",
  [GT_BODY]: "Ask the owner: they edit it on Gitea or Forgejo, or the owner sets actions.removals to notify or allow in the user config.",
  [AZ_REMOVAL]: "Ask the owner: they do it on Azure DevOps, or the owner sets actions.removals to notify or allow in the user config.",
  [AZ_BODY]: "Ask the owner: they edit it on Azure DevOps, or the owner sets actions.removals to notify or allow in the user config.",
  [LN_REMOVAL]: "Ask the owner: they do it on Linear, or the owner sets actions.removals to notify or allow in the user config.",
  [LN_BODY]: "Ask the owner: they edit it on Linear, or the owner sets actions.removals to notify or allow in the user config.",
  [JR_REMOVAL]: "Ask the owner: they do it on Jira, or the owner sets actions.removals to notify or allow in the user config.",
  [JR_BODY]: "Ask the owner: they edit it on Jira, or the owner sets actions.removals to notify or allow in the user config.",
  [AZ_UNREAD]: "Give the values literally, without @file, $ or a backtick.",
  [SHELL_UNREAD]: `Write the program, its command and each option literally, as quoted words: no unquoted $ or backtick, xargs, find -exec, parallel, gh alias or curl or wget config file. A quoted "$value" passes as an option's value or in a read (view, list).`
};
const FILLED = "\0";
const SPLIT = "";
const shown = (text) => text.replaceAll(FILLED, "").replaceAll(SPLIT, "");
const program = (word) => fold(shown(word).split(/[/\\]/).pop() ?? "").replace(/\.exe$/, "");
const methodOverride = (header) => /^\s*x-(?:http-method(?:-override)?|method-override)\s*:\s*(.*)$/is.exec(header)?.[1]?.trim().toUpperCase() ?? null;
const withOverride = (requests, overrides) => [...requests, ...[...new Set(overrides)].flatMap((method) => requests.filter((r) => r.method !== method).map((r) => ({ ...r, method })))];
const headerMethods = (args) => args.flatMap((a, i) => /^(?:-H|--header)$/.test(a) ? [args[i + 1] ?? ""] : /^(?:-H|--header=)(.+)$/s.exec(a)?.slice(1) ?? []).map(methodOverride).filter((m) => m !== null);
const fill = (text) => /[$`]/.test(text) || text.includes(FILLED);
const filledWrite = (method, path) => fill(method) || method !== "GET" && method !== "HEAD" && (fill(path.split("?")[0] ?? "") || path.includes(FILLED));
const RUNNERS = /* @__PURE__ */ new Set(["node", "tsx", "npx", "bunx", "pnpm", "npm", "yarn", "bun", "deno"]);
const SCRIPT_EXTENSIONS = [".mts", ".mjs", ".js"];
const CLI_FILES = /* @__PURE__ */ new Set(["cedarloom", ...SCRIPT_EXTENSIONS.map((e) => `cedarloom${e}`)]);
const CLI_PACKAGE = /^@cedarloom\/cli(@|$)/i;
export {
  ADMIN,
  AZ_ADMIN,
  AZ_BODY,
  AZ_REMOVAL,
  AZ_TOKEN,
  AZ_UNREAD,
  BODY,
  CALL_WRITE,
  CLI_EXT_APPROVE,
  CLI_FILES,
  CLI_MERGE,
  CLI_MODEL,
  CLI_PACKAGE,
  CLI_SETTINGS,
  CONFIG_EDIT,
  DISPATCH,
  FILLED,
  GIT_ALIAS,
  GL_ADMIN,
  GL_BODY,
  GL_REMOVAL,
  GL_TOKEN,
  GL_UNREAD,
  GT_ADMIN,
  GT_BODY,
  GT_REMOVAL,
  GT_TOKEN,
  HOST_SWITCH,
  JR_ADMIN,
  JR_BODY,
  JR_REMOVAL,
  JR_TOKEN,
  LABEL,
  LABEL_UNREAD,
  LN_ADMIN,
  LN_BODY,
  LN_REMOVAL,
  MERGE,
  NEXT,
  OWNER_FILE,
  PATH_UNREAD,
  PLAN_UNREAD,
  READY,
  RELAXED,
  RELEASE,
  REMOVAL,
  REMOVALS,
  RUNNERS,
  SCRIPT_EXTENSIONS,
  SHELL_UNREAD,
  SPLIT,
  TOKEN,
  UNREAD,
  fill,
  filledWrite,
  headerMethods,
  held,
  methodOverride,
  passingFor,
  program,
  shown,
  withOverride
};
