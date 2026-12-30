// What the guard's judges of every forge share: the marks of a word the shell fills in, the passes and edits of the judging under way, and
// how a program, a method and a path are read.
import { fold } from '@cedarloom/shared/fold';
import { type RuleId, RULES } from './guard-rules.mts';

// What a reading of a command throws past its limit of length or nesting: the guard refuses the command.
export const OVER = new Error('over budget');
// The rules that hold, every one unless holding is told otherwise; a locked rule always does.
let holds: (id: RuleId) => boolean = () => true;
export const holding = (which: typeof holds) => { holds = (id) => RULES[id].locked === true || which(id); };
// The rules with an actions row the judging under way lets through: packages/guard/src/refusal.mts refusal sets it around one judge call (passingFor).
// thing: the workflow a run starts or the key a config edit sets, where the judge can name it, for the action's allow and block lists.
let passing: (id: RuleId, thing?: string) => boolean = () => false;
// Whether a rule may refuse the call. Every place that finds a rule asks this before it names the rule, and else goes on with the rest of the
// call and of the command: a rule that does not hold hides no other. So no check may lean on an earlier rule having refused what it cannot read.
export const held = (id: RuleId, thing?: string) => holds(id) && !passing(id, thing);
function judgedBy<T>(which: typeof holds, judge: () => T): T {
  const was = holds;
  holds = which;
  try { return judge(); } finally { holds = was; }
}
// Judges as if every rule held, for the action log, which names what a call does whether or not a rule may refuse it, or as if one alone did.
export const everyHeld = <T,>(judge: () => T): T => judgedBy(() => true, judge);
export const onlyHeld = <T,>(rule: RuleId, judge: () => T): T => judgedBy((id) => id === rule, judge);
export function passingFor<T>(pass: (id: RuleId, thing?: string) => boolean, judge: () => T): T {
  const was = passing;
  passing = pass;
  try { return judge(); } finally { passing = was; }
}
// Whether the watcher reads a repository or an owner's repositories, as the config says (hookSettings watches): packages/guard/src/guard-core.mts
// sets it before it judges, none for a config it could not load.
let read: (target: string) => boolean = () => false;
export const watchedBy = (watches: typeof read) => { read = watches; };
export const isWatched = (target: string) => read(target);
// Whether the watcher approves pull requests under the owner's login (hookSettings approves), so that a session's approving review is refused:
// packages/guard/src/guard-core.mts sets it before it judges, on for a config it could not load.
let approving = false;
export const watcherApproves = (approves: boolean) => { approving = approves; };
export const approvalsHeld = () => approving;
// An edit of a GitHub issue's or pull request's text (pull): the items it names, null where unread, or the words of the gh edit call that name them, and its new
// text: in a word of the call (texts), in a file (files) or as sent (exact).
export type BodyEdit = { pull?: boolean; refs: { repo: string | null; n: string | null }[] | string[]; texts?: string[]; files?: string[]; exact?: string[] };
// The edits of the judging under way, which packages/guard/src/refusal.mts reads after it (packages/guard/src/body-edit.mts); null outside it, where a judge names each edit's rule.
let edits: BodyEdit[] | null = null;
export const heldEdit = (edit: BodyEdit) => edits === null || edits.push(edit) === 0;
export function collectingEdits<T>(into: BodyEdit[], judge: () => T): T {
  const was = edits;
  edits = into;
  try { return judge(); } finally { edits = was; }
}
// The mark the shell reader puts at the end of a word holding query=, query:= or "query" that a substitution or a parameter expansion
// outside single quotes fills in, so a judge counts that query as unread.
export const FILLED = '\0';
// The mark the shell reader puts at the end of a word an unquoted expansion fills in: the shell may split it into several words, options among them.
export const SPLIT = '\u0001';
// A word as a refusal or the log shows it, without the reader's marks.
export const shown = (text: string) => text.replaceAll(FILLED, '').replaceAll(SPLIT, '');
// The g a package manager puts before the GNU form of a wrapper, of find and parallel, or of a program that changes files (gtimeout, gfind, grm).
const GNU = /^g(?=(?:env|nohup|time|nice|stdbuf|timeout|xargs|find|parallel|chmod|chown|chgrp|mv|rm|rmdir|unlink|cp|ln|install|tee|touch|truncate|dd|patch|shred|sed)$)/;
// A program's name: the last part of its path without .exe and that g, folded, as a disk that ignores case starts it.
export const program = (word: string) => fold(shown(word).split(/[/\\]/).pop() ?? '').replace(/\.exe$/, '').replace(GNU, '');
// The method a request header sets where a server honours it (X-HTTP-Method-Override and its kin), else null.
export const methodOverride = (header: string) => /^\s*x-(?:http-method(?:-override)?|method-override)\s*:\s*(.*)$/is.exec(header)?.[1]?.trim().toUpperCase() ?? null;
// Each request read with its method and with each other method an override header names: a server that ignores the header runs the
// first, one that honours it one of the others (the first or last of several).
export const withOverride = <T extends { method: string }>(requests: T[], overrides: string[]) => [...requests, ...[...new Set(overrides)].flatMap((method) => requests.filter((r) => r.method !== method).map((r) => ({ ...r, method })))];
// The methods a host CLI's api call names by method override headers among its -H/--header values.
export const headerMethods = (args: string[]) => args.flatMap((a, i) => /^(?:-H|--header)$/.test(a) ? [args[i + 1] ?? ''] : /^(?:-H|--header=)(.+)$/s.exec(a)?.slice(1) ?? []).map(methodOverride).filter((m) => m !== null);
// Whether a request's method, or a write's path before its query, holds a value the shell fills in ($, a backtick or FILLED): either
// may stand for any route, a ? in a filled path turning the rest into a query (api-path-unread). A literal $ in a path is written %24.
export const fill = (text: string) => /[$`]/.test(text) || text.includes(FILLED);
export const filledWrite = (method: string, path: string) => fill(method) || (method !== 'GET' && method !== 'HEAD' && (fill(path.split('?')[0] ?? '') || path.includes(FILLED)));
// Programs that run a package's command or a script file named after them: cedarloom's, as cedarloom merge (CLI_FILES), or one of its scripts (scriptCommand).
export const RUNNERS = new Set(['node', 'tsx', 'npx', 'bunx', 'pnpm', 'npm', 'yarn', 'bun', 'deno']);
// Each extension a script of the source tree, a plugin bundle or the npm package ends in (SCRIPT_EXTENSIONS).
export const SCRIPT_EXTENSIONS = ['.mts', '.mjs', '.js'];
export const CLI_FILES = new Set(['cedarloom', ...SCRIPT_EXTENSIONS.map((e) => `cedarloom${e}`)]);
// The npm package of the CLI, as a runner names it.
export const CLI_PACKAGE = /^@cedarloom\/cli(@|$)/i;
// The commands of cedarloom a rule judges that a script of the packages runs, each with the script's name and its folders up to packages; ext.mts counts in any folder, and
// scorer.mts below monitor/src, as an installed plugin holds it outside packages.
const SCRIPTS = { ext: ['ext'], backlog: ['backlog', 'src', 'watcher', 'packages'], flow: ['flows', 'src', 'flow', 'packages'], issue: ['issue', 'tracker', 'src', 'providers', 'packages'], scorer: ['scorer', 'src', 'monitor'], try: ['try', 'src', 'watcher', 'packages'] };
// The command of cedarloom that the script a word names runs. The word holds all of those folders, or those behind a .. or a part the shell fills in.
export function scriptCommand(word: string): string | undefined {
  const name = program(word), end = SCRIPT_EXTENSIONS.find((e) => name.endsWith(e));
  if (!end) return undefined;
  const folders = shown(word).split(/[/\\]/).slice(0, -1).filter((f) => f && f !== '.').toReversed();
  const open = folders.findIndex((f) => f === '..' || fill(f));
  return Object.entries(SCRIPTS).find(([, [file, ...up]]) => file === name.slice(0, -end.length) && up.every((f, k) => (open >= 0 && k >= open) || f === fold(folders[k] ?? '')))?.[0];
}
