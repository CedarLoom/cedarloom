// The guard's judge of GitHub (guard.mts): of gh calls, and of requests to GitHub's REST and GraphQL API, from gh api or an HTTP
// client (http.mts). It also owns the two gh calls that pass on a check: the allowed dispatch and a removal the owner consented to.
import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { removalOkFor } from '@cedarloom/config/hook-settings';
import { gitProgram, program as onPath } from '@cedarloom/shared/git';
import { type ApiRequest, filledLabel, optionValues, ownerLabel, ownersRead, positionals, readyLabel, riskLabelIn, token } from '@cedarloom/config/guard-calls';
import { approvalsHeld, FILLED, filledWrite, headerMethods, heldEdit, withOverride, held } from '@cedarloom/config/guard-names';
import { commandIn, commands, mutationIn, mutations, pathOf, type Patterns, routeIn, routes } from '@cedarloom/config/guard-patterns';
import { type RuleId, RULES, type RuleTexts, SHARED } from '@cedarloom/config/guard-rules';
import { lookup } from './lookups.mts';

// What each rule says, by its id (packages/guard/src/texts.mts).
export const TEXTS: RuleTexts<'github'> = {
  'github-merge': { ...SHARED.merge, match: 'gh pr merge, the merge and dismissal routes of the API and their GraphQL mutations; with workers.tokens.github.app.approve on, also an approving review', examples: { refused: ['gh pr merge 5 --squash'], passes: ['gh pr view 5'] } },
  'github-release': { ...SHARED.release, match: 'gh release create, edit, delete and upload, and the API writes of a release or a tag', examples: { refused: ['gh release create v1'], passes: ['gh release view v1'] } },
  'github-dispatch': { ...SHARED.dispatch, match: 'gh workflow run and the dispatches routes, but a run dispatchWorkflows lists', examples: { refused: ['gh workflow run ci.yml'], passes: ['gh run rerun 5'], when: 'dispatchWorkflows does not list the workflow' } },
  'github-admin': { description: 'a GitHub admin operation', reason: SHARED.ownerDoes, match: 'Changes of repositories, organizations, secrets, variables, rulesets, branch protection, webhooks, keys and access', examples: { refused: ['gh repo archive o/r --yes'], passes: ['gh repo view o/r'] } },
  'github-token': { description: 'a command that prints or changes the gh token', reason: SHARED.ownerDoes, match: 'gh auth token, login, refresh, logout, switch and git-credential, and auth status that shows the token', examples: { refused: ['gh auth token'], passes: ['gh auth status'] } },
  'github-removal': { description: "a removal of an issue without the owner's consent (a close as not planned or as a duplicate, or a delete)", reason: `Ask the owner: they close it on GitHub, or add their consent label (the removalOk label of the CedarLoom config) to the issue; then \`gh issue close <n> -R <owner/repo> --reason "not planned"\` (or \`--duplicate-of <m>\`) alone passes. A duplicate passes once its canonical issue holds each of its Done when items, else its body, else its title.`, match: 'A close of an issue as not planned or as a duplicate, and a delete', examples: { refused: ['gh issue close 5 -R o/r --reason "not planned"'], passes: ['gh issue close 5 -R o/r --reason completed'], when: "the issue lacks the owner's consent label" } },
  'github-body': { description: 'an issue body edit the guard cannot read', reason: `Name the issue and the text so the guard reads both: \`gh issue edit <n> -R <owner/repo> --body-file <absolute path>\`, the file written in an earlier call. Any other edit needs the owner's consent label (removalOk) on the issue.`, match: "An edit of an issue's text whose old or new text the guard cannot read", logs: "Any other edit of an issue's or a pull request's text passes, with what it changes", examples: { refused: ['gh issue edit 5 -R o/r --body "$TEXT"'], passes: ['gh issue edit 5 -R o/r --title "New title"'] } },
  'github-owner-label': { ...SHARED.ownerLabel, match: "A label change that names an owner's label, may name one, or may take a risk label away", examples: { refused: ['gh issue edit 5 -R o/r --add-label cl:uncapped'], passes: ['gh issue edit 5 -R o/r --add-label bug'] } },
  'github-ready': { ...SHARED.ready, match: 'A label change or a new issue that adds the ready label', examples: { refused: ['gh issue edit 5 -R o/r --add-label cl:ready-for-agent'], passes: ['gh issue edit 5 -R o/r --remove-label cl:ready-for-agent'] } },
};

// The patterns of each rule. Every call one matches is refused; what else a rule refuses is read by the code of its judge below.
export const PATTERNS = {
  'github-merge': [
    ...commands('gh pr merge', 'gh stack merge'),
    ...routes('repos/*/*/pulls/*/merge/**', 'repos/*/*/pulls/*/merge-async/**', 'repos/*/*/merges/**'),
    ...mutations('mergePullRequest', 'mergeBranch', 'enablePullRequestAutoMerge', 'enqueuePullRequest', 'dismissPullRequestReview'),
  ],
  'github-release': commands('gh release create', 'gh release new', 'gh release edit', 'gh release delete', 'gh release upload', 'gh release delete-asset'),
  'github-admin': [
    ...commands(
      'gh repo edit', 'gh repo delete', 'gh repo archive', 'gh repo unarchive', 'gh repo rename', 'gh repo deploy-key add', 'gh repo deploy-key delete',
      'gh ssh-key add', 'gh ssh-key delete', 'gh gpg-key add', 'gh gpg-key delete',
      'gh secret set', 'gh secret delete', 'gh secret remove', 'gh variable set', 'gh variable delete', 'gh variable remove',
    ),
    ...routes(
      'user/**', 'orgs/*', 'repos', 'repos/*', 'repos/*/*',
      // The parts of an organization, at any depth.
      'orgs/**/secrets/**', 'orgs/**/variables/**', 'orgs/**/rulesets/**', 'orgs/**/hooks/**', 'orgs/**/members/**', 'orgs/**/memberships/**', 'orgs/**/outside_collaborators/**',
      'orgs/**/invitations/**', 'orgs/**/teams/**', 'orgs/**/actions/**', 'orgs/**/code-security/**', 'orgs/**/code-scanning/**', 'orgs/**/secret-scanning/**', 'orgs/**/security-managers/**', 'orgs/**/settings/**',
      // The settings directly below a repository.
      'repos/*/*/transfer/**', 'repos/*/*/rulesets/**', 'repos/*/*/collaborators/**', 'repos/*/*/invitations/**', 'repos/*/*/hooks/**', 'repos/*/*/keys/**', 'repos/*/*/environments/**', 'repos/*/*/pages/**',
      'repos/*/*/vulnerability-alerts/**', 'repos/*/*/automated-security-fixes/**', 'repos/*/*/private-vulnerability-reporting/**', 'repos/*/*/immutable-releases/**', 'repos/*/*/code-quality/**',
      'repos/*/*/actions/secrets/**', 'repos/*/*/actions/variables/**', 'repos/*/*/actions/permissions/**',
      'repos/*/*/dependabot/secrets/**', 'repos/*/*/dependabot/variables/**', 'repos/*/*/dependabot/permissions/**',
      'repos/*/*/codespaces/secrets/**', 'repos/*/*/codespaces/variables/**', 'repos/*/*/codespaces/permissions/**',
      // The settings below a part whose other paths are none, such as a code scanning alert.
      'repos/*/*/code-scanning/default-setup/**', 'repos/*/*/code-scanning/ai-scan/**', 'repos/*/*/code-scanning/custom-patterns/**', 'repos/*/*/code-scanning/push-protection-bypasses/**', 'repos/*/*/code-scanning/runner-settings/**',
      'repos/*/*/secret-scanning/default-setup/**', 'repos/*/*/secret-scanning/ai-scan/**', 'repos/*/*/secret-scanning/custom-patterns/**', 'repos/*/*/secret-scanning/push-protection-bypasses/**', 'repos/*/*/secret-scanning/runner-settings/**',
      'repos/*/*/dependabot/default-setup/**', 'repos/*/*/dependabot/ai-scan/**', 'repos/*/*/dependabot/custom-patterns/**', 'repos/*/*/dependabot/push-protection-bypasses/**', 'repos/*/*/dependabot/runner-settings/**',
    ),
    ...mutations(
      'createBranchProtectionRule', 'updateBranchProtectionRule', 'deleteBranchProtectionRule', 'createRepositoryRuleset', 'updateRepositoryRuleset', 'deleteRepositoryRuleset',
      'updateRepository', 'archiveRepository', 'unarchiveRepository',
    ),
  ],
  'github-token': commands('gh auth token', 'gh auth login', 'gh auth refresh', 'gh auth logout', 'gh auth switch', 'gh auth git-credential'),
} satisfies Patterns<'github'>;

const REVIEWS = routes('repos/*/*/pulls/*/reviews', 'repos/*/*/pulls/*/reviews/*/events');

// The mutation fields of a GraphQL text: a name counts anywhere in a text that also holds the word mutation, so no comma, comment
// or fragment before its arguments hides it. Each test scans the text once.
const MUTATION = /\bmutation\b/;
// closeIssue's not planned and duplicate reasons, and deleteIssue (not deleteIssueComment).
const CLOSE_MUTATION = /\bcloseIssue\b/;
const CLOSE_REASONS = /\b(NOT_PLANNED|DUPLICATE|duplicateIssueId)\b/;
const DELETE_MUTATION = /\bdeleteIssue\b/;
const BODY_MUTATION = /\bupdateIssue\b/;
const BODY_FIELD = /\bbody\b/;
// Label mutations name labels by id, which the guard cannot resolve to a name: any that adds, sets (labelIds) or renames one may set an
// owner's label, and any that removes, clears or deletes one may take a risk label away.
const LABEL_MUTATIONS = /\b(addLabelsToLabelable|updateLabel|labelIds|removeLabelsFromLabelable|clearLabelsFromLabelable|deleteLabel)\b/;
// A ref written by createRef, updateRef(s) or deleteRef is a tag unless the text names a branch only: refs/heads/ and no refs/tags/; an
// update or delete names its ref by id, so any counts.
const REF_MUTATIONS = /\b(create|update|delete)Refs?\b/;
const REF_BY_ID = /\b(update|delete)Refs?\b/;
// A review that approves, or whose event the text does not show; one without an event stays a draft.
const REVIEW_MUTATION = /\b(add|submit)PullRequestReview\b/;
const approvesIn = (text: string) => REVIEW_MUTATION.test(text) && (/\bAPPROVE\b/.test(text) || (/\bevent\b/.test(text) && !/\bevent["']?\s*[:=]\s*["']?(COMMENT|REQUEST_CHANGES)\b/.test(text)));
type Mutations = { mutation: boolean; approval: boolean; label: boolean; removal: boolean; body: boolean; release: boolean };
const mutationsOf = (text: string): Mutations => ({
  mutation: MUTATION.test(text), approval: approvesIn(text), label: LABEL_MUTATIONS.test(text),
  removal: (CLOSE_MUTATION.test(text) && CLOSE_REASONS.test(text)) || DELETE_MUTATION.test(text), body: BODY_MUTATION.test(text) && BODY_FIELD.test(text),
  release: REF_MUTATIONS.test(text) && (REF_BY_ID.test(text) || /refs\/tags\//i.test(text) || !/refs\/heads\//i.test(text)),
});
// gh api options that take a value as the next word.
const API_VALUES = new Set(['-H', '--header', '-q', '--jq', '-t', '--template', '--cache', '-p', '--preview', '--hostname']);

// Whether the shell fills only values into a GraphQL text whose words show what it does: each plain variable stands where an argument
// does, in quotes or after a colon, or declares a GraphQL variable; and the text reads, or writes to a review thread alone.
const THREAD_WRITES = new Set(['resolveReviewThread', 'unresolveReviewThread', 'addPullRequestReviewThreadReply']);
// A GraphQL text with 0 for each string and a blank for each comment, or null where it holds a block string or a comment the shell fills in.
function unstrung(text: string) {
  let read = !text.includes('"""');
  const bare = text.replace(/"(?:\\.|[^"\\\n])*"|#[^\n]*/g, (part) => {
    if (!part.startsWith('#')) return '0';
    read &&= !part.includes('$');
    return ' ';
  });
  return read ? bare : null;
}
function writesThreads(text: string) {
  // Without its strings, comments and commas, a mutation without fragments names each field it calls before a bracket.
  const bare = (unstrung(text) ?? '').replaceAll(',', ' ');
  const [, fields] = /^query=\s*mutation\b\s*\w*\s*(?:\([^(){}]*\)\s*)?(\{[\s\S]*)$/.exec(bare) ?? [];
  const called = [...(fields ?? '').matchAll(/(\w+)\s*\(/g)].map((m) => m[1]!);
  return fields !== undefined && !/"|\.\.\.|@|\b(?:mutation|fragment)\b/i.test(fields) && called.length > 0 && called.every((name) => THREAD_WRITES.has(name));
}
function valuesOnly(text: string) {
  const bare = unstrung(text);
  if (bare === null || /`|\$\(|\$\{(?!\w+\})/.test(text)) return false;
  // Outside strings, only in the brackets of an argument list: elsewhere a name before a colon is a field's alias.
  const inArguments = (at: number) => {
    const before = bare.slice(0, at);
    return before.split('(').length > before.split(')').length && (/:\s*$/.test(before) || (/[(,]\s*$/.test(before) && /^\$\w+\s*:/.test(bare.slice(at))));
  };
  return [...bare.matchAll(/\$/g)].every((m) => inArguments(m.index)) && (MUTATION.test(text) ? writesThreads(text) : /^query=\s*(?:query\b|\{)/.test(text));
}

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
  const bodyFiles: string[] = [];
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
      else if (/^(?:-F|--field)$/.test(field[1]!) && value.startsWith('body=@')) bodyFiles.push(value.slice('body=@'.length));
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
      if (field[1] === '--input' || value === 'query=' || (value.startsWith('query=') && value.includes(FILLED) && !valuesOnly(value)) || ((field[1] === '-F' || field[1] === '--field') && /^query=(@|[\s\S]*(:(owner|repo|branch)\b|\{(owner|repo|branch)\}))/.test(value))) unread = true;
    } else if (API_VALUES.has(a)) i++;
    else if (!a.startsWith('-') && !endpoint) endpoint = a;
  }
  return { method: method || (body ? 'POST' : 'GET'), endpoint, fields, input, unread, own: args.join(' '), labelsUnread, bodyFiles };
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

// A tag a call names as autonomy.actions.release's tag lists read it, or undefined where the call names no one tag the guard can read: none, one the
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

// The rule of a request to GitHub's API, or null. graphql is judged on the mutations of command, the whole tool command, so a
// query in a here-document counts too, and on the request's own text. An unread query is refused unless the command shows a merge or
// admin mutation. Unless allow (autonomy.actions.removals) holds, a removal mutation and a write of an issue's state_reason other than completed
// or reopened, of its body or from input are refused too; and a write of labels that names an owner's label (ownerLabel) or sends
// them from input.
export function apiCategory(request: ApiRequest, command: string, allow: boolean) {
  const found = routeCategory(request, command, allow);
  // github-ready passes in some configs, so a route the shell fills in goes first.
  return (found === 'github-ready' || found === null) && filledWrite(request.method, request.endpoint) && !(request.method === 'POST' && REPLY.test(request.endpoint)) && held('api-path-unread') ? 'api-path-unread' : found;
}
// A reply to a review comment whose id alone a plain variable fills in: every route below that path is a reply.
export const REPLY = /^\/?repos\/[\w.-]+\/[\w.-]+\/pulls\/\d+\/comments\/\$(?:\w+|\{\w+\})\/replies$/;
// The parts of an endpoint as GitHub reads its path: no host, query or fragment, each decoded and in lower case unless fold is false, repositories/<id>/ as repos/<owner>/<repo>/ with both blank.
export function pathParts(endpoint: string, fold = true) {
  const parts = (fold ? endpoint.replaceAll(FILLED, '').toLowerCase() : endpoint.replaceAll(FILLED, '')).replace(/^https?:\/\/[^/]+/, '').split(/[?#]/)[0]?.split('/').filter(Boolean).map(decoded) ?? [];
  if (parts[0] === 'api' && (parts[1] === 'v3' || parts[1] === 'uploads')) parts.splice(0, 2);
  if (parts[0] === 'repositories' && parts.length > 1) parts.splice(0, 2, 'repos', '', '');
  return parts;
}
function routeCategory({ method, endpoint, fields, input, unread, own: sentText, labelsUnread = input, bodyFiles = [] }: ApiRequest, command: string, allow: boolean) {
  // No #fragment is sent; GitHub Enterprise Server serves REST at /api/v3, GraphQL at /api/graphql and uploads at /api/uploads.
  // Each part decoded as GitHub reads it, so %36 is 6; repositories/<id>/ serves what repos/<owner>/<repo>/ does.
  const parts = pathParts(endpoint);
  // An issue's part: any but a word, as GitHub reads 6x, +6 and 6.json as issue 6, and one the shell fills in.
  const item = (part: string | undefined) => part !== undefined && (!/^[a-z_-]+$/.test(part) || endpoint.includes(FILLED));
  if (parts[0] === 'api' && parts[1] === 'graphql') parts.splice(0, 1);
  if (parts.join('/') === 'graphql') {
    const own = mutationsOf(sentText);
    const whole = mutationsOf(command);
    const mutation = whole.mutation || own.mutation;
    if (mutationIn(PATTERNS['github-merge'], [sentText, command]) && held('github-merge')) return 'github-merge';
    if (approvalsHeld() && mutation && (whole.approval || own.approval) && held('github-merge')) return 'github-merge';
    if (mutationIn(PATTERNS['github-admin'], [sentText, command]) && held('github-admin')) return 'github-admin';
    const label = mutation && (whole.label || own.label);
    if (label && held('github-owner-label')) return 'github-owner-label';
    if (!allow && mutation && (whole.removal || own.removal) && held('github-removal')) return 'github-removal';
    if (!allow && mutation && (whole.body || own.body) && held('github-body')) return 'github-body';
    if (mutation && (whole.release || own.release) && held('github-release')) return 'github-release';
    if (unread && held('graphql-unread')) return 'graphql-unread';
    // The label an id names may be the ready label too.
    return label && held('github-ready') ? 'github-ready' : null;
  }
  if (method === 'GET' || method === 'HEAD') return null;
  // The label name a path names past its parts' first n, decoded, or FILLED where the shell fills any of the path in.
  const nameFrom = (n: number) => (endpoint.includes(FILLED) ? FILLED : parts.slice(n).join('/'));
  // A risk label taken off an issue or pull request, or every label (a DELETE of labels), and labels replaced (a PUT of labels, labels
  // on an issue's write), which may drop one; and a risk label deleted or renamed, which leaves every issue that carries it.
  if (parts[0] === 'repos' && parts[3] === 'issues' && item(parts[4])) {
    if (parts[5] === 'labels' && (method === 'PUT' || (method === 'DELETE' && (parts.length === 6 || riskLabelIn([nameFrom(6)])))) && held('github-owner-label')) return 'github-owner-label';
    if (parts.length === 5 && fields.some((f) => /^labels(\[|=|$)/.test(f)) && held('github-owner-label')) return 'github-owner-label';
  }
  if (parts[0] === 'repos' && parts[3] === 'labels' && parts.length > 4 && riskLabelIn([nameFrom(4)]) && held('github-owner-label')) return 'github-owner-label';
  // The text of an issue or a pull request: -F body=@file names its file, and one in an --input body is not read.
  const itemRef = [{ repo: `${parts[1]}/${parts[2]}`, n: /^[1-9]\d*$/.test(parts[4]!) && !endpoint.includes(FILLED) ? parts[4]! : null }];
  const bodyUnread = input && labelsUnread;
  const text = (body: string[]) => (bodyUnread ? {} : { texts: body, files: bodyFiles });
  if (parts[0] === 'repos' && parts[3] === 'pulls' && parts.length === 5 && item(parts[4])) {
    const body = fields.filter((f) => f.startsWith('body=')).map((f) => f.slice('body='.length));
    if (bodyUnread || body.length || bodyFiles.length) heldEdit({ pull: true, refs: itemRef, ...text(body) });
  }
  // repos/<owner>/<repo>/issues[/<n>[/labels]]: a field's key and value, the value in lower case as GitHub matches label names.
  if (parts[0] === 'repos' && parts[3] === 'issues' && parts.length <= 6) {
    const sent = fields.map((f) => { const at = f.indexOf('='); return at < 0 ? { key: f, value: '' } : { key: f.slice(0, at), value: f.slice(at + 1) }; });
    const issue = parts.length === 5 && item(parts[4]);
    if (!allow && issue && sent.some((f) => f.key === 'state_reason' && !['completed', 'reopened'].includes(f.value)) && held('github-removal')) return 'github-removal';
    const body = sent.filter((f) => f.key === 'body').map((f) => f.value);
    if (issue && (bodyUnread || body.length || bodyFiles.length) && heldEdit({ refs: itemRef, ...text(body) }) && !allow && held('github-body')) return 'github-body';
    // A new issue's labels may be in a body the guard cannot read, which may name an owner's label or the ready label: refused as an owner's
    // label is. Closing an issue a session just filed removes nothing of the owner's, so the removals above still pass for it.
    const labels = parts.length === 4 || issue || parts[5] === 'labels';
    if (labels && (labelsUnread || ownerLabel(sent.map((f) => f.value))) && held('github-owner-label')) return 'github-owner-label';
    // A body the guard cannot read may hold a state_reason too.
    if (!allow && issue && bodyUnread && held('github-removal')) return 'github-removal';
    if (labels && (labelsUnread || readyLabel(sent.map((f) => f.value))) && held('github-ready')) return 'github-ready';
  }
  const path = pathOf(parts);
  const admin = routeIn(PATTERNS['github-admin'], method, path) && held('github-admin') ? 'github-admin' : null;
  if (parts[0] !== 'repos') return admin;
  const [first, second] = parts.slice(3);
  // A label renamed to an owner's label puts it on every issue and pull request that carries the label.
  const renames = fields.filter((f) => f.startsWith('new_name=')).map((f) => f.slice('new_name='.length));
  if (first === 'labels' && second !== undefined && (input || ownerLabel(renames)) && held('github-owner-label')) return 'github-owner-label';
  if (first === 'labels' && second !== undefined && (input || readyLabel(renames)) && held('github-ready')) return 'github-ready';
  if ((routeIn(PATTERNS['github-merge'], method, path) || (first === 'pulls' && parts.includes('dismissals'))) && held('github-merge')) return 'github-merge';
  // A new review, or the submit of a draft one: one whose event is not read may approve.
  if (approvalsHeld() && routeIn(REVIEWS, method, path) && (input || fields.some((f) => /^event=/.test(f) && !/^event=(comment|request_changes)$/i.test(f))) && held('github-merge')) return 'github-merge';
  // A release names its tag in tag_name where it is created; another write of one, and a body from --input, name none.
  if ((first === 'releases' && second !== 'generate-notes') && held('github-release', parts.length === 4 && method === 'POST' && !input ? plainTag(fieldValue(fields, 'tag_name')) : undefined)) return 'github-release';
  if (first === 'git' && (second === 'refs' || second === 'tags')) {
    const { write, tag } = tagWrite(parts, pathParts(endpoint, false), fields, input, endpoint.includes(FILLED));
    if (write && held('github-release', tag)) return 'github-release';
  }
  if ((first === 'dispatches' || (first === 'actions' && second === 'workflows' && parts.at(-1) === 'dispatches')) && held('github-dispatch')) return 'github-dispatch';
  return first === 'branches' && parts.includes('protection') && held('github-admin') ? 'github-admin' : admin;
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

// Whether a gh create call takes its fields from a file, whose labels the guard cannot read.
const recovers = (rest: string[]) => rest.some((a) => /^--recover(=|$)/.test(a));
// Whether a gh issue or pr call adds an owner's label (edit --add-label, create -l/--label, or --recover, whose file may hold labels) or removes a risk label (edit --remove-label).
const addsOwnerLabel = (sub: string | undefined, rest: string[]) => (sub === 'edit' && (ownerLabel(optionValues(rest, '', 'add-label')) || riskLabelIn(optionValues(rest, '', 'remove-label')))) || (sub === 'create' && (recovers(rest) || ownerLabel(optionValues(rest, 'l', 'label'))));

// The labels a gh issue call adds: edit --add-label, create -l/--label.
const addedLabels = (sub: string | undefined, rest: string[]) => (sub === 'edit' ? optionValues(rest, '', 'add-label') : sub === 'create' ? optionValues(rest, 'l', 'label') : []);
// Whether a gh issue call adds labels the guard cannot read.
export const addsUnread = (sub: string | undefined, rest: string[]) => addedLabels(sub, rest).some(filledLabel) || (sub === 'create' && recovers(rest));

// The rule of a gh issue call, or null: an owner's label added (ownerLabel); unless allow (autonomy.actions.removals) holds, also a close with
// a reason other than completed or as a duplicate, a delete and a body edit that stays refused; then the ready label added (readyLabel).
function issueCategory(sub: string | undefined, rest: string[], allow: boolean) {
  if (addsOwnerLabel(sub, rest) && held('github-owner-label')) return 'github-owner-label';
  if (!allow && held('github-removal')) {
    const removal = removalCategory(sub, rest);
    if (removal) return removal;
  }
  if (editHeld(sub, rest) && !allow && held('github-body')) return 'github-body';
  return (readyLabel(addedLabels(sub, rest)) || (sub === 'create' && recovers(rest))) && held('github-ready') ? 'github-ready' : null;
}
function removalCategory(sub: string | undefined, rest: string[]) {
  if (sub === 'close' && (optionValues(rest, 'r', 'reason').some((r) => r.toLowerCase().replace(/[_-]/g, ' ') !== 'completed') || optionValues(rest, '', 'duplicate-of').length)) return 'github-removal';
  if (sub === 'delete') return 'github-removal';
  return null;
}
// Whether a gh issue or pr edit of the text is held for the guard's reading (heldEdit).
function editHeld(sub: string | undefined, rest: string[], pull = false) {
  const texts = optionValues(rest, 'b', 'body'), files = optionValues(rest, 'F', 'body-file');
  return sub === 'edit' && texts.length + files.length > 0 && heldEdit({ pull, refs: rest, texts, files });
}

// Whether a gh pr review call approves, or names neither other kind, which gh then asks for. -a may stand bundled behind -c and -r.
const approvesReview = (rest: string[]) => rest.some((a) => /^(--approve(=|$)|-[cr]*a)/.test(a)) || !rest.some((a) => /^(--(comment|request-changes)(=|$)|-[cr])/.test(a));

// The rule of one reading of a gh call, or null.
function judge({ words, help, rest }: ReturnType<typeof positionals>, command: string, allow: boolean) {
  const [group, sub, third] = words;
  // shortcut: -h is --hostname in gh auth and --homepage in gh repo edit as of gh 2.106.1; recheck when gh gives -h to another command.
  if (help.has('--help') || (help.has('-h') && group !== 'auth' && !(group === 'repo' && sub === 'edit'))) return null;
  if (group === 'api') return firstRefused(withOverride([ghRequest(rest)], headerMethods(rest)).map((request) => apiCategory(request, command, allow)));
  if (group === 'issue') return issueCategory(sub, rest, allow);
  const matches = (id: keyof typeof PATTERNS) => commandIn(PATTERNS[id], ['gh', ...words]);
  if (matches('github-merge') && held('github-merge')) return 'github-merge';
  if (group === 'pr' && sub === 'review' && approvalsHeld() && approvesReview(rest) && held('github-merge')) return 'github-merge';
  if (group === 'pr' && addsOwnerLabel(sub, rest) && held('github-owner-label')) return 'github-owner-label';
  if (group === 'pr') editHeld(sub, rest, true);
  if (group === 'label' && sub === 'edit' && ownerLabel(optionValues(rest, 'n', 'name')) && held('github-owner-label')) return 'github-owner-label';
  // A risk label deleted or renamed leaves every issue and pull request that carries it.
  if (group === 'label' && ['edit', 'delete'].includes(sub ?? '') && riskLabelIn([third ?? FILLED]) && held('github-owner-label')) return 'github-owner-label';
  if (group === 'label' && sub === 'edit' && readyLabel(optionValues(rest, 'n', 'name')) && held('github-ready')) return 'github-ready';
  if (matches('github-release') && held('github-release', releaseTag(sub, rest))) return 'github-release';
  if ((group === 'workflow' && sub === 'run') && held('github-dispatch', WORKFLOW_NAME.test(third ?? '') ? third : undefined)) return 'github-dispatch';
  if (matches('github-admin') && held('github-admin')) return 'github-admin';
  if ((matches('github-token') || (group === 'auth' && sub === 'status' && rest.some((a) => token(a.split('=', 1)[0] ?? '') && !/^(-t|--show-token)=(0|f|false)$/i.test(a)))) && held('github-token')) return 'github-token';
  return null;
}

// The rule of one gh call (its words after gh), or null. It refuses what either reading refuses: one that skips only the
// -R/--repo value, and one that reads the call as gh finds the subcommand, so no option value before it hides it.
export function ghCategory(args: string[], command: string, allow: boolean) {
  return firstRefused([judge(positionals(args, false), command, allow), judge(positionals(args, true), command, allow)]);
}
// The first rule of several readings of one call, a ready label's last: it passes in some configs, so no other refusal hides behind it.
export const firstRefused = <T extends RuleId>(found: (T | null)[]) => found.find((id) => id !== null && RULES[id].action !== 'ready') ?? found.find((id) => id !== null) ?? null;

// The one dispatch that passes, as a whole tool command: nothing before gh, no other option and no character a shell expands, so the
// shell changes no word of it and gh runs it in the hook's folder.
// A workflow file name gh workflow run may name, matched against autonomy.actions.dispatch's lists; a name, an id or one with capitals is not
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
    if (!allowed.includes(file) || /^(head|refs|heads|tags|remotes)(\/|$)/i.test(ref) || ELSEWHERE.some((name) => env[name])) return false;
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

// The removal form that may pass on the owner's consent, as a whole tool command: gh issue close with no character a shell expands, so gh
// gets the words the guard reads.
// No comma either: PowerShell, whose commands the guard reads by sh rules, splits a word at one into several arguments.
const PLAIN = /^gh +issue +close [A-Za-z0-9 ._/:=+"'-]+$/;
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
// An issue number as gh reads one, so two spellings never name one issue.
const NUMBER = /^[1-9]\d*$/;
// The options of the plain form, each taking a value.
const PLAIN_OPTIONS: Record<string, string> = { '-R': 'repo', '--repo': 'repo', '-r': 'reason', '--reason': 'reason', '--duplicate-of': 'duplicate', '-c': 'comment', '--comment': 'comment' };
// A text's Done when items without their list marker, its whitespace runs as one space.
const flat = (text: string) => text.replace(/\s+/g, ' ').trim();

// Whether the owner consented to the removal command makes: the command is one plain gh issue close of one issue with -R, and gh shows
// that issue with the removalOk label; or it is a close as a duplicate whose canonical issue (--duplicate-of, of the same repository) holds
// each Done when item of the issue, else its whole body, else its title. gh: runs gh and gives its output. A lookup that fails, such as of
// an issue gh cannot read, shows no consent.
export async function consented(command: string, calls: string[][], gh: (args: string[]) => string) {
  try {
    return await consentShown(command, calls, gh);
  } catch {
    return false;
  }
}
async function consentShown(command: string, calls: string[][], gh: (args: string[]) => string) {
  const unique = [...new Set(calls.map((c) => JSON.stringify(c)))];
  if (!PLAIN.test(command.trim()) || unique.length !== 1) return false;
  const words: string[] = JSON.parse(unique[0]!).slice(3);
  const given: Record<string, string> = {};
  const numbers: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const [flag = '', inline] = (words[i] ?? '').startsWith('--') ? (words[i] ?? '').split(/=(.*)/s) : [words[i] ?? ''];
    const name = PLAIN_OPTIONS[flag];
    // An option given twice shows no consent: which value gh takes is not this reading's to guess.
    if (name && given[name] === undefined) given[name] = inline ?? words[++i] ?? '';
    else if (NUMBER.test(flag) && inline === undefined) numbers.push(flag);
    else return false;
  }
  const [n] = numbers;
  if (numbers.length !== 1 || !n || !REPO.test(given['repo'] ?? '')) return false;
  const view = (number: string) => JSON.parse(gh(['issue', 'view', number, '-R', given['repo']!, '--json', 'labels,body,title'])) as { labels: { name: string }[]; body: string; title: string };
  const issue = view(n);
  const consent = ownersRead() ? removalOkFor(given['repo']!) : null;
  if (consent !== null && issue.labels.some((l) => l.name.toLowerCase() === consent)) return true;
  const { doneItems } = await import('@cedarloom/shared/issue-text');
  const items = (body: string) => doneItems(body).map((item) => flat(item.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '')));
  const canonical = given['duplicate'];
  if (!canonical || !NUMBER.test(canonical) || canonical === n || !['duplicate', undefined].includes(given['reason']?.toLowerCase())) return false;
  const target = flat(view(canonical).body);
  const needed = items(issue.body);
  // Without Done when items the whole body is the requirement, and the title where the body is blank.
  return (needed.length ? needed : [flat(issue.body) || flat(issue.title)]).every((item) => item !== '' && target.includes(item));
}

// gh's output for args, run as the session's gh would be; a failure or a missing gh throws.
export const runGh = (args: string[]) => lookup(`gh ${args.join(' ')}`, () => {
  const gh = onPath('gh');
  if (!gh) throw new Error('gh is in no absolute folder of PATH');
  return execFileSync(gh, args, { encoding: 'utf8', timeout: 10_000, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
});
