// The guard's refusal categories, which every judge names, and what a session does instead of each.
import { fold } from '@cedarloom/shared/fold';

// What a reading of a command throws past its limit of length or nesting: the guard refuses the command.
export const OVER = new Error('over budget');
export const MERGE = 'a merge outside the merge path';
// A release, a tag or a publish, and a workflow or pipeline run outside dispatchWorkflows: actions.release and actions.dispatch pass them.
export const RELEASE = 'a release';
// A git push that may hold a tag, where the guard cannot tell (packages/guard/src/git-push.mts): actions.release passes it as a release.
export const PUSH_UNSURE = 'a push it cannot read';
export const DISPATCH = 'a workflow or pipeline run';
export const ADMIN = 'a GitHub admin operation';
export const TOKEN = 'a command that prints or changes the gh token';
export const UNREAD = 'a GraphQL query from a file or stdin, which the guard cannot read';
// A write to a tracker's API whose path the shell fills in: the fill may name any route, a ? in it turning the rest into a query.
export const PATH_UNREAD = 'a write to an API path the shell fills in, which the guard cannot read';
// A call the shell builds in a form no judge reads (packages/guard/src/unread.mts shellCategory): a program, command or argument list it fills in, values xargs,
// find -exec or parallel add, a gh alias, a curl or wget config file.
export const SHELL_UNREAD = 'a call whose program, command, options or request the shell supplies in a form the guard cannot read';
export const GIT_ALIAS = 'a git alias the guard cannot read: from an environment variable, or in a chain of aliases too long';
// Removals, which need the owner's consent unless actions.removals passes them: closing an issue as not planned or as a duplicate, deleting it,
// and an issue body edit. BODY: one the guard cannot read, or that names a lower risk class; it logs any other (heldEdit).
// LABEL: an owner's label set by a session (github.mts ownerLabel): the consent label (removalOk), the labels that accept a plan
// (planAccepted), lift a task's usage caps (uncapped) and override its models (the model and effort prefixes), at every needsHuman level.
export const REMOVAL = "a removal of an issue without the owner's consent (a close as not planned or as a duplicate, or a delete)";
export const BODY = 'an issue body edit the guard cannot read or that names a lower risk class';
export const LABEL = "a change that sets an owner's label";
// READY: an addition of the ready label, which actions.ready passes at the class of the issue (packages/config/src/hook-settings.mts hookSettings ready).
export const READY = 'an addition of the ready label, which starts work on an issue';
// LABEL as the guard names it while it could not read the owner's labels (no config loaded, or the user config left out): every label counts.
export const LABEL_UNREAD = 'a label change while the CedarLoom config could not be read';
export const CLI_MERGE = "cedarloom merge or a cedarloom gate decision, the owner's merge or approval of a pull request";
export const PLAN_UNREAD = 'cedarloom backlog apply of a plan the guard cannot read';
export const CLI_MODEL = "cedarloom model, the owner's model override of a task, which may raise its spend";
// A write of the cedarloom command's host call script (packages/providers/src/call.mts), whose merge, labels and texts come on stdin.
export const CALL_WRITE = "a write through the cedarloom command's packages/providers/src/call.mts, which merges, labels or files what the guard cannot read";
export const CLI_EXT_APPROVE = "cedarloom ext approve, ext grant or ext run --confirm, the owner's approval of outside extension code or of running one of its actions without asking";
// A comment the watcher would take for the owner's words (packages/guard/src/comment.mts).
export const COMMENT = "an agent's comment without the line that marks it as one";
// The owner's settings (packages/config/src/settings-guard.mts OWNER_SETTINGS) and files (packages/shared/src/state.mts ownerFiles and ownerFolders): a session changes neither.
export const CLI_SETTINGS = "a change of the owner's settings (cedarloom config set of an owner setting, ext set, merge on, watch add, resume, cap, or flow save or delete of a user template)";
// Any other setting a session writes in the user or local config: actions.configEdits passes it.
export const CONFIG_EDIT = 'a change of a user or local config setting (cedarloom config set, or triggers enable, disable or remove, outside the project scope)';
export const OWNER_FILE = "a write of a file only the owner writes (the user config, the watcher's overrides.json, a file of the user's flow templates, or a file of the extension store, whose approvals and grants the owner writes)";
// A host's switch of CedarLoom's hooks or plugin (packages/guard/src/host-switches.mts).
export const HOST_SWITCH = "a change that turns CedarLoom's hooks or plugin off, a worker's change of a settings file's env, or a shell write of a host's settings file, which the guard cannot read";
// GitLab's (gitlab.mts): no consent path, so a removal or description edit needs actions.removals to pass it. GL_UNREAD: a text GitLab may run quick
// actions from (a description or note) or a request body that may set labels, which the guard cannot read.
export const GL_ADMIN = 'a GitLab admin operation';
export const GL_TOKEN = 'a command that prints or changes a GitLab token or CI secret';
export const GL_REMOVAL = "a removal of a GitLab issue or merge request without the owner's consent (a delete, a move, a promotion, a close as a duplicate or a status that closes it)";
export const GL_BODY = 'a GitLab issue description edit that may drop Done when items';
export const GL_UNREAD = 'a GitLab text or request body the guard cannot read for quick actions and labels (a file, stdin, an editor, a form body or a word the shell fills in)';
// Gitea's and Forgejo's (gitea.mts): no consent path either, so a removal or body edit needs actions.removals to pass it.
export const GT_ADMIN = 'a Gitea or Forgejo admin operation';
export const GT_TOKEN = 'a command that prints or changes a Gitea or Forgejo token or a runner registration token';
export const GT_REMOVAL = "a removal of a Gitea or Forgejo issue without the owner's consent (a delete)";
export const GT_BODY = 'a Gitea or Forgejo issue body edit outside `cedarloom issue edit`';
// Azure DevOps' (azure.mts): no consent path either, so a work item removal or description edit needs actions.removals to pass it. AZ_UNREAD: a value
// or request body that may complete a pull request, remove a work item or set its tags, which the guard cannot read.
export const AZ_ADMIN = 'an Azure DevOps admin operation';
export const AZ_TOKEN = 'a command that prints or changes an Azure or Azure DevOps token or sign-in';
export const AZ_REMOVAL = "a removal of an Azure DevOps work item without the owner's consent (a delete or the state Removed)";
export const AZ_BODY = 'an Azure DevOps work item description edit that may drop Done when items';
export const AZ_UNREAD = 'an Azure DevOps value or request body the guard cannot read (a file, stdin or a word the shell fills in)';
// Linear's (linear.mts): no consent path either.
export const LN_ADMIN = 'a Linear admin operation or token (webhooks, integrations, teams, members, workflow states, API keys, OAuth)';
export const LN_REMOVAL = "a removal of a Linear issue without the owner's consent (a delete, an archive, a duplicate relation or a state change)";
export const LN_BODY = 'a Linear issue description edit outside `cedarloom issue edit`';
// Jira's (jira.mts): no consent path either.
export const JR_ADMIN = 'a Jira admin operation';
export const JR_TOKEN = 'a command that changes an Atlassian sign-in';
export const JR_REMOVAL = "a removal of a Jira work item without the owner's consent (a delete, an archive, a transition that may close it as Won't Do, or a Duplicate link)";
export const JR_BODY = 'a Jira work item description edit that may drop Done when items';
// Each category of a removal or of a refused body edit, on every tracker: what actions.removals lets a session do.
export const REMOVALS = new Set([REMOVAL, BODY, GL_REMOVAL, GL_BODY, GT_REMOVAL, GT_BODY, AZ_REMOVAL, AZ_BODY, LN_REMOVAL, LN_BODY, JR_REMOVAL, JR_BODY]);
// The action (packages/config/src/settings-actions.mts GUARDED) that passes each category a level may relax besides the removals (REMOVALS, which a judge's allow
// passes); every other category stays refused at every level.
export const RELAXED: Record<string, 'release' | 'dispatch' | 'configEdits'> = { [RELEASE]: 'release', [PUSH_UNSURE]: 'release', [DISPATCH]: 'dispatch', [CONFIG_EDIT]: 'configEdits' };
// The RELAXED categories the judging under way lets through: packages/guard/src/refusal.mts refusal sets it around one judge call (passingFor). A judge
// names such a category only where held, and else goes on judging the rest of the call, so a passed release or run hides nothing else.
// thing: the workflow a run starts or the key a config edit sets, where the judge can name it, for the action's allow and block lists.
let passing: (category: string, thing?: string) => boolean = () => false;
export const held = (category: string, thing?: string) => !passing(category, thing);
export function passingFor<T>(pass: (category: string, thing?: string) => boolean, judge: () => T): T {
  const was = passing;
  passing = pass;
  try { return judge(); } finally { passing = was; }
}
// An edit of a GitHub issue's or pull request's text (pull): the items it names, null where unread, or the words of the gh edit call that name them, and its new
// text: in a word of the call (texts), in a file (files) or as sent (exact).
export type BodyEdit = { pull?: boolean; refs: { repo: string | null; n: string | null }[] | string[]; texts?: string[]; files?: string[]; exact?: string[] };
// The edits of the judging under way, which packages/guard/src/refusal.mts reads after it (packages/guard/src/body-edit.mts); null outside it, where a judge names each edit's category.
let edits: BodyEdit[] | null = null;
export const heldEdit = (edit: BodyEdit) => edits === null || edits.push(edit) === 0;
export function collectingEdits<T>(into: BodyEdit[], judge: () => T): T {
  const was = edits;
  edits = into;
  try { return judge(); } finally { edits = was; }
}
// What a session does instead of a refused call, by category.
export const NEXT: Record<string, string> = {
  [COMMENT]: 'End the text with an empty line and the line `<!-- cedarloom: agent -->`, and post it from a file named by its absolute path (gh: `--body-file <path>`). Only a comment the user dictated goes without the line: put `CEDARLOOM_DICTATED=1` before the command, and the watcher takes it for their own words.',
  [REMOVAL]: `Ask the owner: they close it on GitHub, or add their consent label (the removalOk label of the CedarLoom config) to the issue; then \`gh issue close <n> -R <owner/repo> --reason "not planned"\` (or \`--duplicate-of <m>\`) alone passes. A duplicate passes once its canonical issue holds each of its Done when items, else its body, else its title.`,
  [BODY]: `Name the issue and the text so the guard reads both: \`gh issue edit <n> -R <owner/repo> --body-file <absolute path>\`, the file written in an earlier call. Only the owner lowers an issue's risk class, or consents with their label (removalOk).`,
  [LABEL_UNREAD]: "Until the config loads, every label change the guard reads is refused, whichever label it names; an owner's label stays refused after that. Fix the config error `cedarloom doctor` names, or update the CedarLoom plugin where the config holds keys it does not know.",
  [LABEL]: "Only the owner sets the removalOk, planAccepted and uncapped labels of the CedarLoom config and the labels of its model, effort and vendor prefixes, and lowers a task's risk label: a session may add the risk prefix's critical label and remove none. A new issue's labels go in `gh issue create --label` or `-f 'labels[]=<name>'` fields: a body from `--input` or a labels field from a file may hide one, so it is refused too.",
  [READY]: "Ask the owner: they add the ready label, or set actions.ready to notify or allow in the user config for the issue's risk class (the higher of its Risk line and its risk label, critical without a risk label), its repository and its labels; a new issue counts as critical.",
  [CLI_MERGE]: 'The owner runs `cedarloom merge` or `cedarloom gate` in a terminal, or decides in the app: tell them which pull requests wait for it.',
  [PLAN_UNREAD]: 'Write the plan in a call of its own, then apply it in the next, alone and by its literal absolute path.',
  [CLI_MODEL]: 'The owner sets a model override with `cedarloom model set` or in the app: tell them which task needs which model and why.',
  [CALL_WRITE]: "Make the call with the host's own CLI, which the guard reads, or leave it to the owner.",
  [CLI_EXT_APPROVE]: 'The owner runs `cedarloom ext approve <id>`, `cedarloom ext grant <id> <action>` or `cedarloom ext run <id> <action> --confirm` themselves after reviewing the extension.',
  [CLI_SETTINGS]: 'Ask the owner: they change it in a terminal or the app. A project config change (`--scope project`) goes in a pull request.',
  [CONFIG_EDIT]: 'Give the owner the `cedarloom config set` command to run, or put a project setting in a pull request (`--scope project`); the owner sets actions.configEdits to notify or allow in the user config to let sessions write it.',
  [RELEASE]: 'Ask the owner: they release or tag themselves, or set actions.release to notify or allow in the user config.',
  [PUSH_UNSURE]: 'The guard cannot tell whether this is a branch or a tag; push it as one command of its own, from inside the repository. If that is refused too, ask the owner to push it.',
  [DISPATCH]: 'Ask the owner: they start the run themselves, list the workflow in dispatchWorkflows, or set actions.dispatch to notify or allow in the user config.',
  [HOST_SWITCH]: 'The owner does this in a terminal of their own. Change any other setting of that file with the file edit tool, and start an agent with its own settings and home folder.',
  [OWNER_FILE]: 'Ask the owner: they change it with `cedarloom config set` or `cedarloom model set` in a terminal, or in the app.',
  [GL_REMOVAL]: 'Ask the owner: they do it on GitLab, or the owner sets actions.removals to notify or allow in the user config.',
  [GL_BODY]: 'Ask the owner: they edit it on GitLab, or the owner sets actions.removals to notify or allow in the user config.',
  [GL_UNREAD]: 'Give the text as a literal -d or -m value or a JSON body, without $ or a backtick.',
  [PATH_UNREAD]: 'Write the path and method literally, without a shell variable or a backtick; a $ the path itself holds, such as Azure DevOps workitems/$Bug, as %24.',
  [GL_TOKEN]: 'List projects with simple=true; the owner reads and changes tokens and CI secrets themselves.',
  [GT_REMOVAL]: 'Ask the owner: they do it on Gitea or Forgejo, or the owner sets actions.removals to notify or allow in the user config.',
  [GT_BODY]: 'Edit it with `cedarloom issue edit <owner/repo#n> --body-file <file>`, which reads the old text and logs what changes.',
  [AZ_REMOVAL]: 'Ask the owner: they do it on Azure DevOps, or the owner sets actions.removals to notify or allow in the user config.',
  [AZ_BODY]: 'Ask the owner: they edit it on Azure DevOps, or the owner sets actions.removals to notify or allow in the user config.',
  [LN_REMOVAL]: 'Ask the owner: they do it on Linear, or the owner sets actions.removals to notify or allow in the user config.',
  [LN_BODY]: 'Edit it with `cedarloom issue edit <KEY-n> --body-file <file>`, which reads the old text and logs what changes.',
  [JR_REMOVAL]: 'Ask the owner: they do it on Jira, or the owner sets actions.removals to notify or allow in the user config.',
  [JR_BODY]: 'Ask the owner: they edit it on Jira, or the owner sets actions.removals to notify or allow in the user config.',
  [AZ_UNREAD]: 'Give the values literally, without @file, $ or a backtick.',
  [SHELL_UNREAD]: 'Write the program, its command and each option literally, as quoted words: no unquoted $ or backtick, xargs, find -exec, parallel, gh alias or curl or wget config file. A quoted "$value" passes as an option\'s value or in a read (view, list).',
};
// The mark the shell reader puts at the end of a word holding query=, query:= or "query" that a substitution or a parameter expansion
// outside single quotes fills in, so a judge counts that query as unread.
export const FILLED = '\0';
// The mark the shell reader puts at the end of a word an unquoted expansion fills in: the shell may split it into several words, options among them.
export const SPLIT = '\u0001';
// A word as a refusal or the log shows it, without the reader's marks.
export const shown = (text: string) => text.replaceAll(FILLED, '').replaceAll(SPLIT, '');
// A program's name: the last part of its path without .exe, folded, as a disk that ignores case starts it.
export const program = (word: string) => fold(shown(word).split(/[/\\]/).pop() ?? '').replace(/\.exe$/, '');
// The method a request header sets where a server honours it (X-HTTP-Method-Override and its kin), else null.
export const methodOverride = (header: string) => /^\s*x-(?:http-method(?:-override)?|method-override)\s*:\s*(.*)$/is.exec(header)?.[1]?.trim().toUpperCase() ?? null;
// Each request read with its method and with each other method an override header names: a server that ignores the header runs the
// first, one that honours it one of the others (the first or last of several).
export const withOverride = <T extends { method: string }>(requests: T[], overrides: string[]) => [...requests, ...[...new Set(overrides)].flatMap((method) => requests.filter((r) => r.method !== method).map((r) => ({ ...r, method })))];
// The methods a host CLI's api call names by method override headers among its -H/--header values.
export const headerMethods = (args: string[]) => args.flatMap((a, i) => /^(?:-H|--header)$/.test(a) ? [args[i + 1] ?? ''] : /^(?:-H|--header=)(.+)$/s.exec(a)?.slice(1) ?? []).map(methodOverride).filter((m) => m !== null);
// Whether a request's method, or a write's path before its query, holds a value the shell fills in ($, a backtick or FILLED): either
// may stand for any route, a ? in a filled path turning the rest into a query (PATH_UNREAD). A literal $ in a path is written %24.
export const fill = (text: string) => /[$`]/.test(text) || text.includes(FILLED);
export const filledWrite = (method: string, path: string) => fill(method) || (method !== 'GET' && method !== 'HEAD' && (fill(path.split('?')[0] ?? '') || path.includes(FILLED)));
// Programs that run a package's command or a script file named after them: cedarloom's, as cedarloom merge (CLI_FILES), or ext.mts (EXT_FILES).
export const RUNNERS = new Set(['node', 'tsx', 'npx', 'bunx', 'pnpm', 'npm', 'yarn', 'bun', 'deno']);
// Each extension a script of the source tree, a plugin bundle or the npm package ends in (SCRIPT_EXTENSIONS).
export const SCRIPT_EXTENSIONS = ['.mts', '.mjs', '.js'];
export const CLI_FILES = new Set(['cedarloom', ...SCRIPT_EXTENSIONS.map((e) => `cedarloom${e}`)]);
// The npm package of the CLI, as a runner names it.
export const CLI_PACKAGE = /^@cedarloom\/cli(@|$)/i;
