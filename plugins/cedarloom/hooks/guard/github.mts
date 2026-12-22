// The guard's judge of GitHub (guard.mts): of gh calls, and of requests to GitHub's REST and GraphQL API, from gh api or an HTTP
// client (http.mts). It also owns the two gh calls that pass on a check: the allowed dispatch and a removal the owner consented to.
import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { ownerOnlyLabel, removalOkFor, riskLabel, type OwnerLabels } from '../../core/config.mts';
import { issueRisk, RISKS } from '../../core/flow.mts';
import { gitProgram, program as onPath } from '../../core/git.mts';
import { fold } from '../../shared/fold.mts';
import { ADMIN, BODY, DISPATCH, FILLED, filledWrite, headerMethods, LABEL, withOverride, MERGE, PATH_UNREAD, READY, RELEASE, REMOVAL, TOKEN, UNREAD, held } from './categories.mts';

// The mutation fields of a GraphQL text: a name counts anywhere in a text that also holds the word mutation, so no comma, comment
// or fragment before its arguments hides it. Each test scans the text once.
const MUTATION = /\bmutation\b/;
// closeIssue's not planned and duplicate reasons, and deleteIssue (not deleteIssueComment).
const CLOSE_MUTATION = /\bcloseIssue\b/;
const CLOSE_REASONS = /\b(NOT_PLANNED|DUPLICATE|duplicateIssueId)\b/;
const DELETE_MUTATION = /\bdeleteIssue\b/;
const BODY_MUTATION = /\bupdateIssue\b/;
const BODY_FIELD = /\bbody\b/;
const MERGE_MUTATIONS = /\b(mergePullRequest|mergeBranch|enablePullRequestAutoMerge|enqueuePullRequest|dismissPullRequestReview)\b/;
const ADMIN_MUTATIONS = /\b((create|update|delete)BranchProtectionRule|(create|update|delete)RepositoryRuleset|updateRepository|(un)?archiveRepository)\b/;
// Label mutations name labels by id, which the guard cannot resolve to a name: any that adds, sets (labelIds) or renames one may set an
// owner's label, and any that removes, clears or deletes one may take a risk label away.
const LABEL_MUTATIONS = /\b(addLabelsToLabelable|updateLabel|labelIds|removeLabelsFromLabelable|clearLabelsFromLabelable|deleteLabel)\b/;
// A ref written by createRef, updateRef(s) or deleteRef is a tag unless the text names a branch only: refs/heads/ and no refs/tags/; an
// update or delete names its ref by id, so any counts.
const REF_MUTATIONS = /\b(create|update|delete)Refs?\b/;
const REF_BY_ID = /\b(update|delete)Refs?\b/;
type Mutations = { mutation: boolean; merge: boolean; admin: boolean; label: boolean; removal: boolean; body: boolean; release: boolean };
const mutations = (text: string): Mutations => ({
  mutation: MUTATION.test(text), merge: MERGE_MUTATIONS.test(text), admin: ADMIN_MUTATIONS.test(text), label: LABEL_MUTATIONS.test(text),
  removal: (CLOSE_MUTATION.test(text) && CLOSE_REASONS.test(text)) || DELETE_MUTATION.test(text), body: BODY_MUTATION.test(text) && BODY_FIELD.test(text),
  release: REF_MUTATIONS.test(text) && (REF_BY_ID.test(text) || /refs\/tags\//i.test(text) || !/refs\/heads\//i.test(text)),
});
// The settings directly below repos/<owner>/<repo>/ that a write changes.
const ADMIN_PARTS = new Set(['transfer', 'rulesets', 'collaborators', 'invitations', 'hooks', 'keys', 'environments', 'pages', 'vulnerability-alerts', 'automated-security-fixes', 'private-vulnerability-reporting']);
const ORG_PARTS = new Set(['secrets', 'variables', 'rulesets', 'hooks', 'members', 'memberships', 'outside_collaborators', 'invitations', 'teams', 'actions']);
// gh api options that take a value as the next word.
const API_VALUES = new Set(['-H', '--header', '-q', '--jq', '-t', '--template', '--cache', '-p', '--preview', '--hostname']);

// The positional words of a gh call without its empty words, option values and options; its help flags; and its arguments
// without the first positional word, for gh and for glab, which reads options as gh does. Without values only the -R/--repo value is skipped. With values every --name without = and
// every two-letter -x takes the next word, as cobra finds the subcommand (stripFlags: an option it does not know as a bool takes
// a value). gh prints help and exits on -h or --help (cobra Command.execute, pflag ErrHelp). A help flag counts before -- and
// without --help=, and not after a word that may make it a value: an option, a word the shell fills in, or a word holding < or >.
export function positionals(args: string[], values: boolean) {
  const words: string[] = [];
  const help = new Set<string>();
  let options = true;
  let before = '';
  let first = -1;
  for (let i = 0; i < args.length; i++) {
    const a = args[i] ?? '';
    if (a === '--') options = false;
    if (options && (a === '-h' || a === '--help') && !/^[-@]|[$`{*?[<>]/.test(before)) help.add(a);
    if (options && a.startsWith('--help=')) help.add('--help=');
    before = a;
    if (values ? /^(-[^-=]|--[^=]+)$/.test(a) : a === '-R' || a === '--repo') before = args[++i] ?? '';
    else if (a && !a.startsWith('-')) {
      if (first < 0) first = i;
      words.push(a);
    }
  }
  return { words, help: help.has('--help=') ? new Set<string>() : help, rest: args.filter((_, k) => k !== first) };
}

// One request to GitHub's API: its method in upper case ('' for the client's default), its endpoint (a path, or a URL whose host
// is GitHub's), the key=value words of the fields it sends, whether it sends a body the guard cannot read as fields (input), whether
// its GraphQL query is unreadable, and the text its GraphQL query is read from (own), judged beside the whole tool command.
// query: an HTTP client's GraphQL query as it reads it, null for none; undefined for a CLI's request. labelsUnread: whether the labels it
// sends may be in a body the guard cannot read (a gh api --input or a labels field from a file); undefined where input says so.
export type ApiRequest = { method: string; endpoint: string; fields: string[]; input: boolean; unread: boolean; own: string; query?: string | null; labelsUnread?: boolean };

// The request of a gh api call: a query field the guard cannot read is --input, a query a command substitution fills in, or a typed
// query field from a file or with a placeholder gh fills in. Its own text is the call's words, so quotes that split a name hide nothing.
export function ghRequest(args: string[]): ApiRequest {
  let method = '';
  let body = false;
  let unread = false;
  let input = false;
  let labelsUnread = false;
  let endpoint = '';
  const fields: string[] = [];
  for (let i = 0; i < args.length; i++) {
    // -i, the one switch of gh api with a short name, may stand bundled before another short option.
    const a = (args[i] ?? '').replace(/^-i+(?=[A-Za-z])/, '-');
    const m = /^(?:-X|--method)(?:=?(.+))?$/.exec(a);
    const field = /^(-f|-F|--field|--raw-field|--input)(?:=?(.+))?$/.exec(a);
    if (m) method = (m[1] ?? args[++i] ?? '').toUpperCase();
    else if (field) {
      body = true;
      const value = field[2] ?? args[++i] ?? '';
      if (field[1] === '--input') input = labelsUnread = true;
      else fields.push(value);
      // -F key=@file reads the value from a file or stdin, which the guard does not read.
      // A field with no key, where the shell filled the key in, may read a file too.
      if ((field[1] === '-F' || field[1] === '--field') && (/^[^=]*=@/.test(value) || !value.includes('=') || /[$`\0]/.test(value.slice(0, value.indexOf('='))))) {
        input = true;
        // A key the shell fills in may be labels.
        if (/^labels(\[|=)/.test(value) || !value.includes('=') || /[$`\0]/.test(value.slice(0, value.indexOf('=')))) labelsUnread = true;
      }
      // A labels field the shell fills in may read a file too (labels[]=$FILE where FILE is @labels.txt).
      if (/^labels(\[|=)/.test(value) && /[$`\0]/.test(value.slice(value.indexOf('=') + 1))) labelsUnread = true;
      // A query= value the shell fills in reads as an empty word or carries the mark FILLED.
      if (field[1] === '--input' || value === 'query=' || (value.startsWith('query=') && value.includes(FILLED)) || ((field[1] === '-F' || field[1] === '--field') && /^query=(@|[\s\S]*(:(owner|repo|branch)\b|\{(owner|repo|branch)\}))/.test(value))) unread = true;
    } else if (API_VALUES.has(a)) i++;
    else if (!a.startsWith('-') && !endpoint) endpoint = a;
  }
  return { method: method || (body ? 'POST' : 'GET'), endpoint, fields, input, unread, own: args.join(' '), labelsUnread };
}

// The words of args that are no option and no option's value, or null where an option is none of values (which take a value) or bools:
// the guard cannot tell what it takes. A short option's value may be attached (-bx), a long one's after = .
export function operandsOf(args: string[], values: string[], bools: string[]): string[] | null {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === '--') return [...out, ...args.slice(i + 1)];
    if (!a.startsWith('-') || a === '-') { out.push(a); continue; }
    const name = a.startsWith('--') ? a.split('=', 1)[0]! : a.slice(0, 2);
    if (values.includes(name)) { if (a === name) i++; continue; }
    if (!bools.includes(name) || a !== name) return null;
  }
  return out;
}

// A tag a call names as actions.release's tag lists read it, or undefined where the call names no one tag the guard can read: none, one the
// shell fills in, a pattern or several.
export const plainTag = (name: string | undefined) => (name && !name.includes(FILLED) && !/[$`*?[\\]/.test(name) ? name : undefined);
// The one value of the field key among key=value fields, undefined where there is none or several.
const fieldValue = (fields: string[], key: string) => {
  const values = fields.filter((f) => f.startsWith(`${key}=`)).map((f) => f.slice(key.length + 1));
  return values.length === 1 ? values[0] : undefined;
};
// gh release's options by command, from gh 2.106.1: --tag (edit renames a tag) and any option not listed leave the tag unread.
const RELEASE_OPTIONS = {
  values: ['-R', '--repo', '--discussion-category', '-n', '--notes', '-F', '--notes-file', '--target', '-t', '--title', '--notes-start-tag'],
  bools: ['-d', '--draft', '-p', '--prerelease', '--verify-tag', '--generate-notes', '--fail-on-no-commits', '--notes-from-tag', '--latest', '-y', '--yes', '--cleanup-tag', '--clobber'],
};
// The tag of a gh release call, the word after its subcommand.
const releaseTag = (sub: string | undefined, rest: string[]) => {
  const [first, tag] = operandsOf(rest, RELEASE_OPTIONS.values, RELEASE_OPTIONS.bools) ?? [];
  return first === sub ? plainTag(tag) : undefined;
};
// The tag a write to repos/<owner>/<repo>/git/refs or git/tags touches: write false for a branch, tag undefined for a tag
// the guard cannot read (a body from --input, a pattern, a path the shell fills in). raw: the path parts in their case.
function tagWrite(parts: string[], raw: string[], fields: string[], input: boolean, filled: boolean): { write: boolean; tag?: string | undefined } {
  if (parts[4] === 'tags') return { write: true, tag: input || filled ? undefined : plainTag(fieldValue(fields, 'tag')) };
  if (parts.length === 5) {
    const ref = input || filled ? undefined : fieldValue(fields, 'ref');
    if (/^refs\/tags\//i.test(ref ?? '')) return { write: true, tag: plainTag(ref!.slice('refs/tags/'.length)) };
    return { write: !/^refs\/heads\/[^$`\0]*$/i.test(ref ?? '') };
  }
  if (parts[5] === 'tags') return { write: true, tag: filled ? undefined : plainTag(raw.slice(6).join('/')) };
  return { write: parts[5] !== 'heads' || filled };
}

// The category of a request to GitHub's API, or null. graphql is judged on the mutations of command, the whole tool command, so a
// query in a here-document counts too, and on the request's own text. An unread query is refused unless the command shows a merge or
// admin mutation. Unless allow (actions.removals) holds, a removal mutation and a write of an issue's state_reason other than completed
// or reopened, of its body or from input are refused too; and a write of labels that names an owner's label (ownerLabel) or sends
// them from input.
export function apiCategory(request: ApiRequest, command: string, allow: boolean) {
  const found = routeCategory(request, command, allow);
  // READY passes in some configs, so a route the shell fills in goes first.
  return found === READY || found === null ? (filledWrite(request.method, request.endpoint) ? PATH_UNREAD : found) : found;
}
// The parts of an endpoint as GitHub reads its path: no host, query or fragment, each decoded and in lower case unless fold is false, repositories/<id>/ as repos/<owner>/<repo>/ with both blank.
export function pathParts(endpoint: string, fold = true) {
  const parts = (fold ? endpoint.replaceAll(FILLED, '').toLowerCase() : endpoint.replaceAll(FILLED, '')).replace(/^https?:\/\/[^/]+/, '').split(/[?#]/)[0]?.split('/').filter(Boolean).map(decoded) ?? [];
  if (parts[0] === 'api' && (parts[1] === 'v3' || parts[1] === 'uploads')) parts.splice(0, 2);
  if (parts[0] === 'repositories' && parts.length > 1) parts.splice(0, 2, 'repos', '', '');
  return parts;
}
function routeCategory({ method, endpoint, fields, input, unread, own: text, labelsUnread = input }: ApiRequest, command: string, allow: boolean) {
  // No #fragment is sent; GitHub Enterprise Server serves REST at /api/v3, GraphQL at /api/graphql and uploads at /api/uploads.
  // Each part decoded as GitHub reads it, so %36 is 6; repositories/<id>/ serves what repos/<owner>/<repo>/ does.
  const parts = pathParts(endpoint);
  // An issue's part: any but a word, as GitHub reads 6x, +6 and 6.json as issue 6, and one the shell fills in.
  const item = (part: string | undefined) => part !== undefined && (!/^[a-z_-]+$/.test(part) || endpoint.includes(FILLED));
  if (parts[0] === 'api' && parts[1] === 'graphql') parts.splice(0, 1);
  if (parts.join('/') === 'graphql') {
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
  if (method === 'GET' || method === 'HEAD') return null;
  // The label name a path names past its parts' first n, decoded, or FILLED where the shell fills any of the path in.
  const nameFrom = (n: number) => (endpoint.includes(FILLED) ? FILLED : parts.slice(n).join('/'));
  // A risk label taken off an issue or pull request, or every label (a DELETE of labels), and labels replaced (a PUT of labels, labels
  // on an issue's write), which may drop one; and a risk label deleted or renamed, which leaves every issue that carries it.
  if (parts[0] === 'repos' && parts[3] === 'issues' && item(parts[4])) {
    if (parts[5] === 'labels' && (method === 'PUT' || (method === 'DELETE' && (parts.length === 6 || riskLabelIn([nameFrom(6)]))))) return LABEL;
    if (parts.length === 5 && fields.some((f) => /^labels(\[|=|$)/.test(f))) return LABEL;
  }
  if (parts[0] === 'repos' && parts[3] === 'labels' && parts.length > 4 && riskLabelIn([nameFrom(4)])) return LABEL;
  // repos/<owner>/<repo>/issues[/<n>[/labels]]: a field's key and value, the value in lower case as GitHub matches label names.
  if (parts[0] === 'repos' && parts[3] === 'issues' && parts.length <= 6) {
    const sent = fields.map((f) => { const at = f.indexOf('='); return at < 0 ? { key: f, value: '' } : { key: f.slice(0, at), value: f.slice(at + 1) }; });
    const issue = parts.length === 5 && item(parts[4]);
    if (!allow && issue && sent.some((f) => f.key === 'state_reason' && !['completed', 'reopened'].includes(f.value))) return REMOVAL;
    if (!allow && issue && (input || sent.some((f) => f.key === 'body'))) return BODY;
    // A new issue's labels may be in a body the guard cannot read, which may name an owner's label or the ready label: refused as an owner's
    // label is. Closing an issue a session just filed removes nothing of the owner's, so the removals above still pass for it.
    if ((parts.length === 4 || issue || parts[5] === 'labels') && ((input && parts.length > 4) || (parts.length === 4 && !['GET', 'HEAD'].includes(method) && labelsUnread) || ownerLabel(sent.map((f) => f.value)))) return LABEL;
    if ((parts.length === 4 || issue || parts[5] === 'labels') && readyLabel(sent.map((f) => f.value))) return READY;
  }
  if (parts[0] === 'user') return ADMIN;
  if (parts[0] === 'orgs') return parts.length === 2 || parts.some((p) => ORG_PARTS.has(p)) ? ADMIN : null;
  if (parts[0] !== 'repos') return null;
  const [first, second, third] = parts.slice(3);
  // A label renamed to an owner's label puts it on every issue and pull request that carries the label.
  if (first === 'labels' && second !== undefined && (input || ownerLabel(fields.filter((f) => f.startsWith('new_name=')).map((f) => f.slice('new_name='.length))))) return LABEL;
  if (first === 'labels' && second !== undefined && readyLabel(fields.filter((f) => f.startsWith('new_name=')).map((f) => f.slice('new_name='.length)))) return READY;
  if ((first === 'pulls' && (third === 'merge' || third === 'merge-async')) || first === 'merges' || (first === 'pulls' && parts.includes('dismissals'))) return MERGE;
  // A release names its tag in tag_name where it is created; another write of one, and a body from --input, name none.
  if ((first === 'releases' && second !== 'generate-notes') && held(RELEASE, parts.length === 4 && method === 'POST' && !input ? plainTag(fieldValue(fields, 'tag_name')) : undefined)) return RELEASE;
  if (first === 'git' && (second === 'refs' || second === 'tags')) {
    const { write, tag } = tagWrite(parts, pathParts(endpoint, false), fields, input, endpoint.includes(FILLED));
    if (write && held(RELEASE, tag)) return RELEASE;
  }
  if ((first === 'dispatches' || (first === 'actions' && second === 'workflows' && parts.at(-1) === 'dispatches')) && held(DISPATCH)) return DISPATCH;
  const secrets = ['actions', 'dependabot', 'codespaces'].includes(first ?? '') && ['secrets', 'variables', 'permissions'].includes(second ?? '');
  return first === undefined || ADMIN_PARTS.has(first) || secrets || (first === 'branches' && parts.includes('protection')) ? ADMIN : null;
}

// The endpoint of a request to a host and a path as written, decoded, where the host serves GitHub's API, else null: api. and uploads. of github.com and of
// gh's host (GH_HOST, as api.<name>.ghe.com for GitHub Enterprise Cloud with data residency), and gh's host itself below /api/, where
// GitHub Enterprise Server serves it.
export function githubEndpoint(host: string, written: string) {
  const gh = (process.env['GH_HOST'] || 'github.com').toLowerCase();
  let path = written;
  try {
    path = decodeURIComponent(written);
  } catch {
    // A malformed escape stays as written.
  }
  if (['github.com', gh].some((name) => host === `api.${name}` || host === `uploads.${name}`)) return path;
  return host === gh && /^\/api\//i.test(path) ? path : null;
}

// A path part decoded as the server reads it; a malformed escape stays as written.
function decoded(part: string) {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

// Whether a gh or glab auth status flag, without its =value, shows the token: --show-token, or -t among short flags.
export const token = (flag: string) => flag === '--show-token' || (/^-[a-z]+$/.test(flag) && flag.includes('t'));

// The values a gh or glab call gives an option, by its short and long name: -x v, -x=v, -xv, --name v and --name=v, also after
// switches bundled before it (bools, the command's one-letter switches: -yx v, -yxv).
// A word after a value option that starts with - is read as that option's value and as an option too, and words after -- are read: another
// option of the call (-t) may take it as its value, which the guard does not know.
export function optionValues(args: string[], short: string, long: string, bools = ''): string[] {
  const out: string[] = [];
  const bundled = short ? new RegExp(`^-[${bools}]*${short}`) : null;
  const take = (i: number) => {
    const next = args[i + 1] ?? '';
    out.push(next);
    return next.startsWith('-') ? i : i + 1;
  };
  for (let i = 0; i < args.length; i++) {
    const a = args[i] ?? '';
    const at = a.startsWith('--') ? null : bundled?.exec(a);
    if (a === `--${long}`) i = take(i);
    else if (a.startsWith(`--${long}=`)) out.push(a.slice(long.length + 3));
    else if (at) {
      if (at[0].length === a.length) i = take(i);
      else out.push(a.slice(at[0].length).replace(/^=/, ''));
    }
  }
  return out;
}
// The owner's labels (core/config.mts hookSettings), as ownerLabels set them from the config the guard loaded; null while it loaded
// none, so every label a call names counts as one.
let owners: OwnerLabels | null = null;
export const ownerLabels = (names: OwnerLabels | null) => { owners = names; };
// Whether the guard read the owner's labels: else every label counts as one (ownerLabel).
export const ownersRead = () => owners !== null;
// Whether label values (each a comma-separated list) name a label a session may not set at any needsHuman level (ownerOnlyLabel), or one
// the shell fills in.
export const ownerLabel = (values: string[]) => values.some((v) => fold(v.replaceAll(FILLED, '')).split(',').some((name) => {
  const n = name.trim();
  // A name the shell fills in may be any label.
  return /[$`]/.test(n) || (owners === null ? n !== '' : ownerOnlyLabel(owners, n));
}));
// Whether label values (each a comma-separated list) name the ready label, which a session adds only where actions.ready passes it. The
// owner's labels are read here: while they are not, every label counts as one (ownerLabel) and the call is refused before.
export const readyLabel = (values: string[]) => owners !== null && values.some((v) => fold(v).split(',').some((name) => owners!.ready.includes(name.trim())));
// Whether label values name a risk label, which a session may not remove, or a name the shell fills in ($, a backtick or FILLED).
export const riskLabelIn = (values: string[]) => values.some((v) => fold(v).split(',').some((name) => {
  const n = name.trim();
  return /[$`]/.test(n) || n.includes(FILLED) || (owners === null ? n !== '' : riskLabel(owners, n));
}));
// Whether a text holds an owner's label name anywhere, ignoring case: also a risk label other than <prefix>:critical; any text does
// while no config was loaded.
export const holdsOwnerLabel = (text: string) => {
  if (owners === null) return true;
  const lower = fold(text);
  return [...owners.removalOk, ...owners.planAccepted, ...owners.uncapped, ...[...owners.model, ...owners.effort, ...owners.vendor].map((p) => `${p}:`)].some((name) => lower.includes(name)) ||
    owners.risk.some((p) => lower.split(`${p}:`).slice(1).some((after) => !after.startsWith('critical')));
};
// Whether a gh issue or pr call adds an owner's label (edit --add-label, create -l/--label, or --recover, whose file may hold labels) or removes a risk label (edit --remove-label).
const addsOwnerLabel = (sub: string | undefined, rest: string[]) => (sub === 'edit' && (ownerLabel(optionValues(rest, '', 'add-label')) || riskLabelIn(optionValues(rest, '', 'remove-label')))) || (sub === 'create' && (rest.some((a) => /^--recover(=|$)/.test(a)) || ownerLabel(optionValues(rest, 'l', 'label'))));

// The labels a gh issue call adds: edit --add-label, create -l/--label.
const addedLabels = (sub: string | undefined, rest: string[]) => (sub === 'edit' ? optionValues(rest, '', 'add-label') : sub === 'create' ? optionValues(rest, 'l', 'label') : []);

// The category of a gh issue call, or null: an owner's label added (ownerLabel); unless allow (actions.removals) holds, also a close with
// a reason other than completed or as a duplicate, a delete and a body edit; then the ready label added (readyLabel).
function issueCategory(sub: string | undefined, rest: string[], allow: boolean) {
  if (addsOwnerLabel(sub, rest)) return LABEL;
  if (!allow) {
    const removal = removalCategory(sub, rest);
    if (removal) return removal;
  }
  return readyLabel(addedLabels(sub, rest)) ? READY : null;
}
function removalCategory(sub: string | undefined, rest: string[]) {
  if (sub === 'close' && (optionValues(rest, 'r', 'reason').some((r) => r.toLowerCase().replace(/[_-]/g, ' ') !== 'completed') || optionValues(rest, '', 'duplicate-of').length)) return REMOVAL;
  if (sub === 'delete') return REMOVAL;
  if (sub === 'edit' && (optionValues(rest, 'b', 'body').length || optionValues(rest, 'F', 'body-file').length)) return BODY;
  return null;
}

// The category of one reading of a gh call, or null.
function judge({ words, help, rest }: ReturnType<typeof positionals>, command: string, allow: boolean) {
  const [group, sub, third] = words;
  // shortcut: -h is --hostname in gh auth and --homepage in gh repo edit as of gh 2.106.1; recheck when gh gives -h to another command.
  if (help.has('--help') || (help.has('-h') && group !== 'auth' && !(group === 'repo' && sub === 'edit'))) return null;
  if (group === 'api') return firstRefused(withOverride([ghRequest(rest)], headerMethods(rest)).map((request) => apiCategory(request, command, allow)));
  if (group === 'issue') return issueCategory(sub, rest, allow);
  if ((group === 'pr' || group === 'stack') && sub === 'merge') return MERGE;
  if (group === 'pr' && addsOwnerLabel(sub, rest)) return LABEL;
  if (group === 'label' && sub === 'edit' && ownerLabel(optionValues(rest, 'n', 'name'))) return LABEL;
  // A risk label deleted or renamed leaves every issue and pull request that carries it.
  if (group === 'label' && ['edit', 'delete'].includes(sub ?? '') && riskLabelIn([third ?? FILLED])) return LABEL;
  if (group === 'label' && sub === 'edit' && readyLabel(optionValues(rest, 'n', 'name'))) return READY;
  if ((group === 'release' && ['create', 'new', 'edit', 'delete', 'upload', 'delete-asset'].includes(sub ?? '')) && held(RELEASE, releaseTag(sub, rest))) return RELEASE;
  if ((group === 'workflow' && sub === 'run') && held(DISPATCH, WORKFLOW_NAME.test(third ?? '') ? third : undefined)) return DISPATCH;
  if (group === 'repo' && (['edit', 'delete', 'archive', 'unarchive', 'rename'].includes(sub ?? '') || (sub === 'deploy-key' && ['add', 'delete'].includes(third ?? '')))) return ADMIN;
  if ((group === 'ssh-key' || group === 'gpg-key') && ['add', 'delete'].includes(sub ?? '')) return ADMIN;
  if ((group === 'secret' || group === 'variable') && ['set', 'delete', 'remove'].includes(sub ?? '')) return ADMIN;
  if (group === 'auth' && (['token', 'login', 'refresh', 'logout', 'switch', 'git-credential'].includes(sub ?? '') || (sub === 'status' && rest.some((a) => token(a.split('=', 1)[0] ?? '') && !/^(-t|--show-token)=(0|f|false)$/i.test(a))))) return TOKEN;
  return null;
}

// The category of one gh call (its words after gh), or null. It refuses what either reading refuses: one that skips only the
// -R/--repo value, and one that reads the call as gh finds the subcommand, so no option value before it hides it.
export function ghCategory(args: string[], command: string, allow: boolean) {
  return firstRefused([judge(positionals(args, false), command, allow), judge(positionals(args, true), command, allow)]);
}
// The first refused category of several readings of one call, READY last: it passes in some configs, so no other refusal hides behind it.
export const firstRefused = (found: (string | null)[]) => found.find((c) => c !== null && c !== READY) ?? found.find((c) => c === READY) ?? null;

// The one dispatch that passes, as a whole tool command: nothing before gh, no other option and no character a shell expands, so the
// shell changes no word of it and gh runs it in the hook's folder.
// A workflow file name gh workflow run may name, matched against actions.dispatch's lists; a name, an id or one with capitals is not
// read, so it passes only where no list is set.
const WORKFLOW_NAME = /^[a-z0-9._-]+\.ya?ml$/;
const LISTED_RUN = /^gh +workflow +run +([A-Za-z0-9_][A-Za-z0-9._-]*) +--ref(?: +|=)([A-Za-z0-9_][A-Za-z0-9._/-]*)$/;
// Variables that point gh or git at another repository than the hook's folder.
const ELSEWHERE = ['GH_REPO', 'GH_HOST', 'GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_CONFIG_COUNT', 'GIT_CONFIG_PARAMETERS'];

// Whether the tool call is gh workflow run of a workflow file on the allowed list with --ref on a pushed branch of origin other than
// its default branch (origin/HEAD), in this folder's repository and no other. folders: the folders the hook input names (the session's,
// OpenCode's workdir). Any error in the check refuses.
export function dispatchAllowed(command: string, folders: unknown[], allowed: string[], runGit: (git: string, folder: string, args: string[]) => string, cwd = '.', env: NodeJS.ProcessEnv = process.env) {
  try {
    const [, file = '', ref = ''] = LISTED_RUN.exec(command.trim()) ?? [];
    if (!allowed.includes(file) || /^(head|refs|heads|tags|remotes)(\/|$)/i.test(ref) || ELSEWHERE.some((name) => env[name] !== undefined)) return false;
    if (!folders.every((folder) => folder === undefined || (typeof folder === 'string' && realpathSync(resolve(cwd, folder)) === realpathSync(cwd)))) return false;
    const program = gitProgram();
    if (!program) return false;
    const git = (...args: string[]) => runGit(program, cwd, args);
    // gh picks another remote, or the repository gh repo set-default named, over origin.
    if (git('remote') !== 'origin') return false;
    try {
      if (git('config', '--get-regexp', '^remote\\..*\\.gh-resolved$').split('\n').some((line) => line.split(' ').slice(1).join(' ') !== 'base')) return false;
    } catch (error) {
      // Exit 1: no such setting.
      if ((error as { status?: number }).status !== 1) return false;
    }
    // origin/HEAD names a branch of origin that still exists: a stale one, left by a rename and a prune, would hide the default.
    const target = git('symbolic-ref', 'refs/remotes/origin/HEAD');
    const head = target.replace(/^refs\/remotes\/origin\//, '');
    if (head === target || !head || ref.toLowerCase() === head.toLowerCase()) return false;
    git('show-ref', '--verify', '--quiet', target);
    git('show-ref', '--verify', '--quiet', `refs/remotes/origin/${ref}`);
    // GitHub may read a name that is also a tag as the tag.
    return git('for-each-ref', '--format=%(refname)', `refs/tags/${ref}`) === '';
  } catch {
    return false;
  }
}

// The removal form that may pass on the owner's consent, as a whole tool command: gh issue close or edit with no character a shell
// expands, so gh gets the words the guard reads.
// No comma either: PowerShell, whose commands the guard reads by sh rules, splits a word at one into several arguments.
const PLAIN = /^gh +issue +(close|edit) +[A-Za-z0-9 ._/:=+"'-]+$/;
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
// An issue number as gh reads one, so two spellings never name one issue.
const NUMBER = /^[1-9]\d*$/;
// The options of each plain form, each taking a value.
const PLAIN_OPTIONS: Record<string, Record<string, string>> = {
  close: { '-R': 'repo', '--repo': 'repo', '-r': 'reason', '--reason': 'reason', '--duplicate-of': 'duplicate', '-c': 'comment', '--comment': 'comment' },
  edit: { '-R': 'repo', '--repo': 'repo', '-F': 'file', '--body-file': 'file', '-t': 'title', '--title': 'title' },
};
// A text's Done when items without their list marker, its whitespace runs as one space.
const flat = (text: string) => text.replace(/\s+/g, ' ').trim();

// Whether the owner consented to the removal command makes: the command is one plain gh issue close or edit of one issue with -R, and
// gh shows that issue with the removalOk label; a close as a duplicate whose canonical issue (--duplicate-of, of the same repository)
// holds each Done when item of the issue, else its whole body, else its title; or an edit by --body-file of an absolute path whose body
// has at least as many Done when items as the issue's and names no lower risk class (issueRisk). gh: runs gh and gives its output. A lookup that fails, such as of an issue gh
// cannot read or a file that does not exist, shows no consent.
export async function consented(command: string, calls: string[][], gh: (args: string[]) => string) {
  try {
    return await consentShown(command, calls, gh);
  } catch {
    return false;
  }
}
async function consentShown(command: string, calls: string[][], gh: (args: string[]) => string) {
  const [, form = ''] = PLAIN.exec(command.trim()) ?? [];
  const unique = [...new Set(calls.map((c) => JSON.stringify(c)))];
  if (!form || unique.length !== 1) return false;
  const words: string[] = JSON.parse(unique[0]!).slice(3);
  const given: Record<string, string> = {};
  const numbers: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const [flag = '', inline] = (words[i] ?? '').startsWith('--') ? (words[i] ?? '').split(/=(.*)/s) : [words[i] ?? ''];
    const name = PLAIN_OPTIONS[form]?.[flag];
    // An option given twice shows no consent: which value gh takes is not this reading's to guess.
    if (name && given[name] === undefined) given[name] = inline ?? words[++i] ?? '';
    else if (NUMBER.test(flag) && inline === undefined) numbers.push(flag);
    else return false;
  }
  const [n] = numbers;
  if (numbers.length !== 1 || !n || !REPO.test(given['repo'] ?? '')) return false;
  const view = (number: string) => JSON.parse(gh(['issue', 'view', number, '-R', given['repo']!, '--json', 'labels,body,title'])) as { labels: { name: string }[]; body: string; title: string };
  const issue = view(n);
  const consent = owners === null ? null : removalOkFor(given['repo']!);
  if (consent !== null && issue.labels.some((l) => l.name.toLowerCase() === consent)) return true;
  const { doneItems } = await import('../../skills/workflow/scripts/text.mts');
  const items = (body: string) => doneItems(body).map((item) => flat(item.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '')));
  if (form === 'close') {
    const canonical = given['duplicate'];
    if (!canonical || !NUMBER.test(canonical) || canonical === n || !['duplicate', undefined].includes(given['reason']?.toLowerCase())) return false;
    const target = flat(view(canonical).body);
    const needed = items(issue.body);
    // Without Done when items the whole body is the requirement, and the title where the body is blank.
    return (needed.length ? needed : [flat(issue.body) || flat(issue.title)]).every((item) => item !== '' && target.includes(item));
  }
  const file = given['file'] ?? '';
  if (!isAbsolute(file)) return false;
  const body = readFileSync(file, 'utf8');
  return items(body).length >= items(issue.body).length && RISKS.indexOf(issueRisk(body)) >= RISKS.indexOf(issueRisk(issue.body));
}

// gh's output for args, run as the session's gh would be; a failure or a missing gh throws.
export function runGh(args: string[]) {
  const gh = onPath('gh');
  if (!gh) throw new Error('gh is in no absolute folder of PATH');
  return execFileSync(gh, args, { encoding: 'utf8', timeout: 10_000, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
}
