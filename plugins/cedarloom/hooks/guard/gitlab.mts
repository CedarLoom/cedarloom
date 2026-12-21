// The guard's judge of GitLab (guard.mts): of glab calls, and of requests to GitLab's REST and GraphQL API, from glab api or an HTTP
// client (http.mts). GitLab runs quick actions from issue, merge request and epic descriptions and from notes and commit comments, so a
// text sent there is read for the quick actions that merge, release, remove or set labels, and one the guard cannot read is refused.
import { DISPATCH, FILLED, filledWrite, GL_ADMIN, headerMethods, withOverride, GL_BODY, GL_REMOVAL, GL_TOKEN, GL_UNREAD, LABEL, MERGE, PATH_UNREAD, RELEASE, UNREAD, held } from './categories.mts';
import { optionValues, ownerLabel, positionals, riskLabelIn, token, type ApiRequest } from './github.mts';

// GraphQL mutation names by category (GitLab's app/graphql/mutations), counted where the text also holds the word mutation.
const MUTATION = /\bmutation\b/;
const MERGE_MUTATIONS = /\b(mergeRequestAccept|mergeRequestBypassSecurityPolicy|mergeRequestUpdateApprovalRule|mergeTrainsDeleteCar|approvalProjectRule(Update|Delete)|branchRuleApprovalProjectRuleCreate|DismissPolicyViolations)\b/;
const RELEASE_MUTATIONS = /\b(release(Create|Update|Delete)|releaseAssetLink\w*|tagCreate|tagDelete)\b/;
const DISPATCH_MUTATIONS = /\b(pipelineCreate|mergeRequestPipelineCreate|pipelineSchedule\w*|pipelineTriggerCreate|jobPlay)\b/;
const ADMIN_MUTATIONS = /\b(projectSettingsUpdate|projectCiCdSettingsUpdate|namespaceCiCdSettingsUpdate|projectMemberBulkUpdate|groupMemberBulkUpdate|projectSetLocked|projectTransfer|groupTransfer|groupUpdate|projectBlobsRemove|projectTextReplace|projectSecret\w*|groupSecret\w*|branchRule\w*|runner(Create|Update|Delete|BulkPause|AssignToProject|UnassignFromProject)|bulkRunnerDelete|ciJobTokenScope\w*|environment(Delete|Stop))\b/;
const TOKEN_MUTATIONS = /\b(personalAccessToken\w*|pipelineTrigger(Update|Delete)|runnersRegistrationTokenReset|clusterAgentToken\w*|\w*ResetToken|dastSiteToken\w*)\b/;
const REMOVAL_MUTATIONS = /\b(workItemDelete|issueMove|workItemBulkMove|workItemConvert|promoteToEpic)\b/;
// A work item status, which closes it in the Canceled category (Won't do, Duplicate), as /status does: the mutation and the widget,
// each in any text.
const STATUS_MUTATIONS = /\b(workItemUpdate|workItemBulkUpdate)\b/;
const STATUS_WIDGET = /\bstatusWidget\b/;
// GraphQL fields that print CI variables or a token, in a query or a mutation's selection; and a pipeline schedule's variables.
const SECRET_FIELDS = /\b(ciVariables|inheritedCiVariables|manualVariables|pipelineTriggers|ephemeralAuthenticationToken|runnersToken|registrationToken)\b/;
const SCHEDULES = /\bpipelineSchedules?\b/;
// The field variables, but not a JSON body's "variables" member.
const VARIABLES = /(?<!")\bvariables\b(?!"\s*:)/;
const BODY_MUTATIONS = /\b(updateIssue|workItemUpdate)\b/;
const BODY_FIELDS = /\b(description|descriptionWidget)\b/;
// Labels set, removed or deleted by id, which the guard cannot resolve to a name, or moved with a board list or a rename; and labels:
// by name in any mutation, which this reading does not tell from a selection. A removed or deleted one may be a risk label.
const LABEL_MUTATIONS = /\b(mergeRequestSetLabels|issueSetLabels|labelIds|addLabelIds|addedLabelIds|removeLabelIds|removeLabels|labelsWidget|issueMoveList|labelUpdate|labelDelete)\b|\blabels\s*:/;

// A quick action: a line of a text that starts with /<name>, matched without case, its arguments the rest of the line. A line also ends
// at \n or \r written in the text, and in GraphQL or JSON source (QUOTED) a string's opening quote starts one. GitLab skips quick
// actions in code blocks and quotes; this reading does not, so it refuses more.
const QUICK = /(?:^|\n|\r|\\n|\\r)[ \t]*\/([A-Za-z_]+)([^\n\r]*)/g;
const QUOTED = /(?:^|\n|\r|\\n|\\r|")[ \t]*\/([A-Za-z_]+)([^\n\r"\\]*)/g;
const QUICK_MERGE = new Set(['merge', 'approve', 'unapprove']);
const QUICK_RELEASE = new Set(['tag']);
const QUICK_DISPATCH = new Set(['run_pipeline']);
// /status sets a work item status; one in the Canceled category, such as Won't do or Duplicate, closes it.
// /type converts a work item, as workItemConvert does.
const QUICK_REMOVAL = new Set(['duplicate', 'move', 'promote', 'promote_to', 'promote_to_incident', 'status', 'type']);
const QUICK_LABEL = new Set(['label', 'labels', 'relabel', 'board_move']);
const QUICK_UNLABEL = new Set(['unlabel', 'remove_label']);
// The label names of /label arguments: each ~"two words" and ~name anywhere in them, as GitLab finds label references, and each word
// or quoted name between spaces, commas and parentheses.
const QUICK_NAMES = /"([^"]*)"|([^\s,()~"]+)/g;

// The category of the quick actions in a text, or null: a merge or approval (also /submit_review approve); a pipeline run or a tag;
// unless allow (actions.removals), a duplicate, move, promotion or status; a label set that names an owner's label (ownerLabel), a label by
// number, labels the guard cannot read, or labels copied from another issue (/copy_metadata); a risk label or every label taken off
// (/unlabel), and labels replaced (/relabel, /board_move, which drops the other lists' labels). quoted: the text is GraphQL or JSON
// source, where a name sits between escaped quotes, so any label set or removal is refused.
export function quickCategory(text: string, allow: boolean, quoted = false) {
  for (const [, raw = '', args = ''] of text.matchAll(quoted ? QUOTED : QUICK)) {
    const name = raw.toLowerCase();
    if (QUICK_MERGE.has(name) || (name === 'submit_review' && /\bapprove\b/i.test(args))) return MERGE;
    if (QUICK_RELEASE.has(name) && held(RELEASE)) return RELEASE;
    if (QUICK_DISPATCH.has(name) && held(DISPATCH)) return DISPATCH;
    if (!allow && QUICK_REMOVAL.has(name)) return GL_REMOVAL;
    if (name === 'copy_metadata') return LABEL;
    const unlabel = QUICK_UNLABEL.has(name);
    if (!QUICK_LABEL.has(name) && !unlabel) continue;
    if (quoted || filled(args) || name === 'relabel' || name === 'board_move') return LABEL;
    const names = [...args.matchAll(QUICK_NAMES)].map(([, quoted, bare]) => quoted ?? bare ?? '');
    if (names.some((n) => /^\d+$/.test(n)) || (unlabel ? !names.length || riskLabelIn(names) : ownerLabel(names))) return LABEL;
  }
  return null;
}

// Whether a value may be one the shell fills in: the shell reader keeps a word as written, where a substitution or variable shows as
// $ or a backtick, as does a literal $ in single quotes, which reads as filled too.
const filled = (value: string) => /[$`]/.test(value) || value.includes(FILLED);

// The category of a text GitLab may run quick actions from, or null; GL_UNREAD for one the shell may fill in, or for - where glab opens
// an editor for it (editor).
const textCategory = (value: string, allow: boolean, editor: boolean) => (filled(value) || (editor && value === '-') ? GL_UNREAD : quickCategory(value, allow));

// Path parts under a project or group whose writes change its settings, members, protection, secrets or tokens.
const ADMIN_PARTS = new Set(['protected_branches', 'protected_tags', 'protected_environments', 'members', 'invitations', 'hooks', 'deploy_keys', 'deploy_tokens', 'access_tokens', 'variables', 'push_rule', 'approval_rules', 'approvals', 'remote_mirrors', 'mirror', 'integrations', 'services', 'share', 'transfer', 'archive', 'unarchive', 'runners', 'environments', 'secure_files', 'cluster_agents']);
// The parts below a project or group that are no setting of its own; a write to a project or group with none of these, nor an
// ADMIN_PARTS part, below it changes the project or group itself, and a read of it may print its runner registration token.
const RESOURCES = new Set(['ci', 'issues', 'merge_requests', 'notes', 'discussions', 'repository', 'pipelines', 'pipeline', 'jobs', 'labels', 'milestones', 'uploads', 'wikis', 'snippets', 'boards', 'fork', 'forks', 'star', 'unstar', 'statuses', 'releases', 'trigger', 'triggers', 'pipeline_schedules', 'epics', 'links', 'merge_trains', 'deployments', 'packages', 'badges', 'todo', 'events', 'search', 'languages', 'users', 'starrers']);
// Top-level paths whose writes change the account, users, instance settings, runners or system hooks.
const ACCOUNT = new Set(['user', 'users', 'admin', 'application', 'applications', 'features', 'broadcast_messages', 'service_accounts', 'runners', 'hooks', 'deploy_keys', 'deploy_tokens', 'namespaces']);
// The fields GitLab runs quick actions from, and the fields that set labels (a list as one comma-separated text, or label[]).
const TEXT_FIELDS = new Set(['description', 'body', 'note']);
const LABEL_FIELDS = new Set(['labels', 'add_labels']);
// The paths whose writes carry a text GitLab runs quick actions from: issues, merge requests, epics, notes, draft notes, discussions
// and commit comments.
const TEXT_PARTS = ['issues', 'merge_requests', 'epics', 'notes', 'draft_notes', 'discussions', 'comments'];

// A path part with its percent escapes decoded; a malformed escape stays as written.
export const decode = (part: string) => {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
};

// The parts of a path as GitLab routes them: split at / before decoding, so an encoded project or group path (acme%2Fcore) stays one
// part; in lower case, empty parts dropped, as GitLab squeezes repeated slashes; and the format suffix Rails takes on graphql and
// Grape on the last part (graphql.json, merge.json) dropped.
function pathParts(path: string) {
  const parts = path.split('/').filter(Boolean).map((p) => decode(p).toLowerCase());
  const last = parts.length - 1;
  if (last >= 0) parts[last] = parts[last]!.replace(/^graphql\.\w+$/, 'graphql').replace(/\.json$/, '');
  return parts;
}

// A GraphQL or JSON text with its string escapes \uXXXX and \/ decoded, as GitLab reads the strings, until none is left, so an escaped
// escape is read too.
export function unescape(text: string) {
  for (let last = ''; last !== text; ) {
    last = text;
    text = text
      .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
      .replace(/\\u\{([0-9a-fA-F]+)\}/g, (all, hex: string) => {
        const code = parseInt(hex, 16);
        return code <= 0x10ffff ? String.fromCodePoint(code) : all;
      })
      .replace(/\\\//g, '/');
  }
  return text;
}

// The category of a request to GitLab's API, or null. endpoint: a path below /api/v4 with its query string, or graphql (a URL or
// /api/v4/ before it is read past). GraphQL is judged on the fields that print secrets and on its mutations in its own text, in the
// query string and in command, the whole tool command, so a query in a here-document counts too; on the quick actions in them; and on
// an unread query. A REST write's fields come from its body and from the query string, which GitLab reads too; _method there names
// the method GitLab runs.
export function gitlabApiCategory({ method: sent, endpoint, fields, input, unread, own }: ApiRequest, command: string, allow: boolean) {
  const written = endpoint.replaceAll(FILLED, '').replace(/^https?:\/\/[^/]+/i, '').split('#')[0] ?? '';
  const at = written.indexOf('?');
  const query = at < 0 ? [] : [...new URLSearchParams(written.slice(at))];
  const parts = pathParts(at < 0 ? written : written.slice(0, at));
  const api = parts.findIndex((p, k) => p === 'api' && (parts[k + 1] === 'v4' || parts[k + 1] === 'graphql'));
  if (api >= 0) parts.splice(0, api + (parts[api + 1] === 'v4' ? 2 : 1));
  if (parts.join('/') === 'graphql') {
    const texts = [own, command, ...query.map(([, v]) => v)].map(unescape);
    if (texts.some((t) => SECRET_FIELDS.test(t)) || (texts.some((t) => SCHEDULES.test(t)) && texts.some((t) => VARIABLES.test(t)))) return GL_TOKEN;
    if (texts.some((t) => MUTATION.test(t))) {
      if (texts.some((t) => MERGE_MUTATIONS.test(t))) return MERGE;
      if (texts.some((t) => RELEASE_MUTATIONS.test(t)) && held(RELEASE)) return RELEASE;
      if (texts.some((t) => DISPATCH_MUTATIONS.test(t)) && held(DISPATCH)) return DISPATCH;
      if (texts.some((t) => TOKEN_MUTATIONS.test(t))) return GL_TOKEN;
      if (texts.some((t) => ADMIN_MUTATIONS.test(t))) return GL_ADMIN;
      if (texts.some((t) => LABEL_MUTATIONS.test(t))) return LABEL;
      if (!allow && (texts.some((t) => REMOVAL_MUTATIONS.test(t)) || (texts.some((t) => STATUS_MUTATIONS.test(t)) && texts.some((t) => STATUS_WIDGET.test(t))))) return GL_REMOVAL;
      if (!allow && texts.some((t) => BODY_MUTATIONS.test(t) && BODY_FIELDS.test(t))) return GL_BODY;
      for (const t of texts) {
        const found = quickCategory(t, allow, true);
        if (found) return found;
      }
    }
    // A query string the shell fills in (the shell reader marks a word holding query=) is unread too.
    return unread || endpoint.includes(FILLED) ? UNREAD : null;
  }
  const values = [...fields, ...query.map(([k, v]) => `${k}=${v}`)].map((f) => {
    const eq = f.indexOf('=');
    return eq < 0 ? { key: f.replace(/\[\]$/, ''), value: '' } : { key: f.slice(0, eq).replace(/\[\]$/, ''), value: f.slice(eq + 1) };
  });
  const override = values.find((f) => f.key === '_method')?.value.toUpperCase();
  const method = sent === 'POST' && override ? override : sent;
  if (filledWrite(method, endpoint)) return PATH_UNREAD;
  // A project's or group's route parts start after its id, which may be any name.
  const owner = parts[0] === 'projects' || parts[0] === 'groups';
  const from = owner ? 2 : 0;
  const find = (name: string) => parts.indexOf(name, from);
  const routes = parts.slice(from);
  // The project or group itself (nothing below its id), and a route below it that the guard does not know, whose write it refuses.
  const itself = owner && parts.length === 2;
  const unknown = owner && parts.length > 2 && !RESOURCES.has(parts[2]!) && !ADMIN_PARTS.has(parts[2]!);
  if (method === 'GET' || method === 'HEAD') {
    // CI variables (a project's, group's, pipeline's or the instance's), trigger tokens, schedules (their variables), secure files and
    // a project's or group's runner registration token, which a project list prints too unless simple=true, are secrets a read prints.
    const files = find('secure_files');
    const schedules = find('pipeline_schedules');
    const variables = parts.some((p, k) => k >= from && p === 'variables' && (k === 2 || parts[k - 2] === 'pipelines' || parts[k - 1] === 'ci'));
    // The project lists: projects, a project's forks, a group's projects and shared projects, a user's own, starred and contributed ones.
    const list = (parts.length === 1 && parts[0] === 'projects') || (parts.length === 3 && ((parts[0] === 'projects' && parts[2] === 'forks') || (parts[0] === 'groups' && parts[2] === 'projects') || (parts[0] === 'users' && ['projects', 'starred_projects', 'contributed_projects'].includes(parts[2] ?? '')))) || (parts.length === 4 && parts[0] === 'groups' && parts[2] === 'projects' && parts[3] === 'shared');
    // Rack keeps the last value of a repeated key.
    const simple = /^(true|t|1|yes|y|on)$/i.test(values.filter((f) => f.key === 'simple').at(-1)?.value ?? '');
    return variables || (owner && parts[2] === 'triggers') || (schedules >= 0 && parts.length > schedules + 1) || (files >= 0 && parts.at(-1) === 'download') || itself || (list && !simple) ? GL_TOKEN : null;
  }
  const issue = find('issues');
  const mr = find('merge_requests');
  if (TEXT_PARTS.some((p) => routes.includes(p))) {
    if (input) return GL_UNREAD;
    for (const { key, value } of values) {
      const found = TEXT_FIELDS.has(key) ? textCategory(value, allow, false) : null;
      if (found) return found;
    }
    if (ownerLabel(values.filter((f) => LABEL_FIELDS.has(f.key)).map((f) => f.value))) return LABEL;
    if (values.some((f) => LABEL_FIELDS.has(f.key) && filled(f.value))) return GL_UNREAD;
  }
  // A risk label taken off an existing issue, merge request or epic (remove_labels), and its labels replaced (labels), which may drop one.
  const removed = values.filter((f) => f.key === 'remove_labels').map((f) => f.value);
  if ([issue, mr, find('epics')].some((n) => n >= 0 && parts.length === n + 2 && !/^[a-z_-]+$/.test(parts[n + 1] ?? '')) && (riskLabelIn(removed) || values.some((f) => f.key === 'labels'))) return LABEL;
  // A label renamed to an owner's label puts it on every issue and merge request that carries the label; GitLab renames with a PUT.
  const renames = values.filter((f) => f.key === 'new_name').map((f) => f.value);
  const labels = find('labels');
  if (labels >= 0 && method === 'PUT' && (input || ownerLabel(renames) || renames.some(filled))) return LABEL;
  // A risk label deleted or renamed leaves every issue and merge request that carries it: named in the path (by name or by id, which may
  // name one) or by name= (the older label routes).
  if (labels >= 0 && (method === 'DELETE' || (method === 'PUT' && renames.length))) {
    const named = [parts[labels + 1] ?? '', ...values.filter((f) => f.key === 'name').map((f) => f.value)].filter(Boolean);
    if (!named.length || endpoint.includes(FILLED) || named.some((n) => /^\d+$/.test(n)) || riskLabelIn(named)) return LABEL;
  }
  if (mr >= 0 && ['merge', 'approve', 'unapprove', 'approvals', 'approval_rules', 'reset_approvals', 'merge_when_pipeline_succeeds'].includes(parts[mr + 2] ?? '')) return MERGE;
  if (find('merge_trains') >= 0) return MERGE;
  // An issue, merge request or epic itself: a DELETE removes it; GitLab has no POST there, and Rack's method override may run one as a
  // DELETE.
  for (const n of [issue, mr, find('epics')]) {
    if (allow || n < 0 || !/^\d+$/.test(parts[n + 1] ?? '')) continue;
    const below = parts.slice(n + 2);
    if ((below.length === 0 && (method === 'DELETE' || method === 'POST')) || (n === issue && below[0] === 'move')) return GL_REMOVAL;
    if (n === issue && below.length === 0 && values.some((f) => f.key === 'description')) return GL_BODY;
  }
  const repository = find('repository');
  const job = find('jobs');
  if ((find('releases') >= 0 || (repository >= 0 && parts[repository + 1] === 'tags')) && held(RELEASE)) return RELEASE;
  if ((find('pipeline') >= 0 || find('pipeline_schedules') >= 0 || (mr >= 0 && parts[mr + 2] === 'pipelines') || (job >= 0 && parts[job + 2] === 'play')) && held(DISPATCH)) return DISPATCH;
  if (parts[0] === 'personal_access_tokens' || find('triggers') >= 0) return GL_TOKEN;
  // A draft note published runs the quick actions of its stored text, which the guard cannot read.
  if (find('draft_notes') >= 0 && ['publish', 'bulk_publish'].includes(parts.at(-1) ?? '')) return GL_UNREAD;
  if (ACCOUNT.has(parts[0] ?? '')) return GL_ADMIN;
  return routes.some((p) => ADMIN_PARTS.has(p)) || itself || unknown ? GL_ADMIN : null;
}

// The endpoint of a request to a path as written and its query string where it is GitLab's API, else null: below /api/v4/ or at
// /api/graphql, with a format suffix, on any host and under any relative root, as glab may name a self-managed host in its config file
// alone. A host that serves GitHub's API is judged as GitHub's (http.mts tries GitHub first).
export function gitlabEndpoint(_host: string, path: string, query = ''): string | null {
  const written = path.split('/').filter(Boolean);
  const parts = written.map((p) => decode(p).toLowerCase());
  const at = parts.findIndex((p, k) => p === 'api' && ((parts[k + 1] === 'v4' && k + 2 < parts.length) || (/^graphql(\.\w+)?$/.test(parts[k + 1] ?? '') && k + 2 === parts.length)));
  if (at >= 0) return `/${written.slice(at).join('/')}${query}`;
  // A path whose slashes are all encoded (api%2Fv4%2F...) is read decoded too, where a server may route it so.
  const decoded = decode(path);
  return decoded !== path && decoded.includes('/api/') ? gitlabEndpoint('', decoded, query) : null;
}

// glab api options that take a value as the next word.
const API_VALUES = new Set(['-H', '--header', '--hostname', '--output', '--jq']);

// The requests of a glab api call: one for each positional word, so an option value the judge does not know never hides the endpoint.
// A field from a file (-F or --form key=@file) or --input is unread input, and --placeholder, which fills a :name in the endpoint and
// in -F values, leaves the whole call unread (null); a GraphQL query field it cannot read leaves the query unread.
function glabRequests(args: string[]): ApiRequest[] | null {
  let method = '';
  let input = false;
  let unread = false;
  const endpoints: string[] = [];
  const fields: string[] = [];
  for (let i = 0; i < args.length; i++) {
    // -i, the one switch of glab api with a short name, may stand bundled before another short option.
    const a = (args[i] ?? '').replace(/^-i+(?=[A-Za-z])/, '-');
    const m = /^(?:-X|--method)(?:=?(.+))?$/.exec(a);
    const field = /^(-f|-F|--field|--raw-field|--form|--input)(?:=?(.+))?$/.exec(a);
    if (/^--placeholder(=|$)/.test(a)) return null;
    if (m) method = (m[1] ?? args[++i] ?? '').toUpperCase();
    else if (field) {
      const value = field[2] ?? args[++i] ?? '';
      if (field[1] === '--input') input = true;
      else fields.push(value);
      const file = ['-F', '--field', '--form'].includes(field[1] ?? '') && /^[^=]*=@/.test(value);
      if (file) input = true;
      // A query= value the shell fills in reads as an empty word or carries the mark FILLED; a literal $ is a GraphQL variable.
      if (field[1] === '--input' || (value.startsWith('query=') && (value === 'query=' || value.includes(FILLED) || file))) unread = true;
    } else if (API_VALUES.has(a)) i++;
    else if (!a.startsWith('-')) endpoints.push(a);
  }
  const verb = method || (fields.length || input ? 'POST' : 'GET');
  return withOverride(endpoints.map((endpoint) => ({ method: verb, endpoint, fields, input, unread, own: args.join(' ') })), headerMethods(args));
}

// glab's own aliases of a group and of each group's commands (internal/commands, Aliases).
const GROUPS: Record<string, string> = { pipe: 'ci', pipeline: 'ci', sched: 'schedule', skd: 'schedule', project: 'repo', var: 'variable', conf: 'config', rc: 'runner-controller' };
const COMMANDS: Record<string, Record<string, string>> = {
  ci: { create: 'run', stats: 'get' },
  mr: { accept: 'merge', unapprove: 'revoke', new: 'create', del: 'delete', comment: 'note', 'new-for': 'for', 'create-for': 'for', 'for-issue': 'for' },
  issue: { new: 'create', del: 'delete', comment: 'note' },
  incident: { comment: 'note' },
  token: { new: 'create', rot: 'rotate', rm: 'revoke' },
  variable: { ex: 'export', new: 'set', create: 'set', remove: 'delete', im: 'import', ls: 'list' },
  release: { ls: 'list' },
};
// glab groups whose calls other than list and view change admin settings, keys, runners or secure files.
const ADMIN_GROUPS = new Set(['deploy-key', 'deploy-token', 'ssh-key', 'gpg-key', 'runner', 'runner-controller', 'service-account', 'securefile', 'cluster', 'schedule']);
const READS = ['list', 'ls', 'view'];
// glab config keys that hold a secret (internal/config/schema.go), and their aliases, in lower case.
const SECRET_KEYS = new Set(['token', 'gitlab_token', 'oauth_token', 'job_token', 'oauth2_refresh_token', 'refresh_token', 'client_cert_password', 'custom_headers']);
// The note and draft note commands that take no text.
const NOTE_READS = ['list', 'ls', 'delete', 'del', 'resolve', 'unresolve', 'reopen'];
// The one-letter switches of glab mr and issue create and update and work-items (fill, yes, web, ready, confidential, public), which
// may stand bundled before an option with a value.
const BOOLS = 'cfprwy';

// The category of a glab mr, issue, incident or work-items call's texts and labels, or null: an owner's label set by -l/--label, a risk
// label taken off by -u/--unlabel, labels
// copied from an issue, the quick actions of a description (-d/--description) or note (-m/--message), a note without -m (stdin or an
// editor), a description from a file or template, and --fill without a description, which takes it from commit messages.
function textsCategory(sub: string, leaf: string, rest: string[], allow: boolean) {
  if (['create', 'update', 'for'].includes(sub) && ownerLabel(optionValues(rest, 'l', 'label', BOOLS))) return LABEL;
  if (sub === 'update' && riskLabelIn(optionValues(rest, 'u', 'unlabel', BOOLS))) return LABEL;
  if (rest.some((a) => /^--(copy-issue-labels|with-labels)(=|$)/.test(a))) return LABEL;
  if (rest.some((a) => /^--(description-file|template|fill-description|fill-commit-body|recover)(=|$)/.test(a))) return GL_UNREAD;
  const descriptions = optionValues(rest, 'd', 'description', BOOLS);
  // A draft note published runs the quick actions of its stored text.
  if (sub === 'note' && leaf === 'publish') return GL_UNREAD;
  const note = sub === 'note' && !NOTE_READS.includes(leaf);
  const messages = note ? optionValues(rest, 'm', 'message', BOOLS) : [];
  if (note && !messages.length) return GL_UNREAD;
  // --fill, or -f among bundled switches, the letters after it being more switches or an option and its value (-yft x).
  const fill = (a: string) => /^--fill(=(true|t|1))?$/i.test(a) || (new RegExp(`^-[${BOOLS}]*f`).test(a) && !/=(false|f|0)$/i.test(a));
  if (['create', 'update'].includes(sub) && !descriptions.length && rest.some(fill)) return GL_UNREAD;
  for (const text of [...descriptions, ...messages]) {
    const found = textCategory(text, allow, true);
    if (found) return found;
  }
  return null;
}

// The category of one reading of a glab call, or null. -h and --help print help in every glab command.
function judge({ words, help, rest }: ReturnType<typeof positionals>, command: string, allow: boolean) {
  const group = GROUPS[words[0] ?? ''] ?? words[0] ?? '';
  const sub = COMMANDS[group]?.[words[1] ?? ''] ?? words[1] ?? '';
  const third = words[2];
  // The command a nested group runs: mr note draft list, cluster agent list.
  const leaf = (third && ['draft', 'agent'].includes(third) ? words[3] : third) ?? '';
  if (help.size) return null;
  if (group === 'api') {
    const requests = glabRequests(rest);
    if (!requests) return GL_UNREAD;
    for (const request of requests) {
      const found = gitlabApiCategory(request, command, allow);
      if (found) return found;
    }
    return null;
  }
  if (group === 'mr' && (['merge', 'approve', 'revoke'].includes(sub) || (sub === 'create' && rest.some((a) => /^--auto-merge(=(true|1|t))?$/i.test(a))))) return MERGE;
  if (['mr', 'issue', 'incident', 'work-items'].includes(group)) {
    const found = textsCategory(sub, leaf, rest, allow);
    if (found) return found;
  }
  if (!allow && ['issue', 'mr', 'work-items'].includes(group) && sub === 'delete') return GL_REMOVAL;
  if (!allow && group === 'work-items' && sub === 'update' && optionValues(rest, '', 'status').some((s) => ['wont-do', 'duplicate'].includes(s.toLowerCase()))) return GL_REMOVAL;
  if (!allow && (group === 'issue' || group === 'work-items') && sub === 'update' && optionValues(rest, 'd', 'description', BOOLS).length) return GL_BODY;
  // glab label edit names the label by id, so any rename may rename a risk label away; delete names it by name.
  if (group === 'label' && sub === 'edit' && optionValues(rest, 'n', 'new-name').length) return LABEL;
  if (group === 'label' && sub === 'delete' && riskLabelIn([third || FILLED])) return LABEL;
  if (((group === 'release' && !['list', 'view', 'download'].includes(sub)) || (group === 'repo' && sub === 'publish')) && held(RELEASE)) return RELEASE;
  if (((group === 'ci' && ['run', 'run-trig', 'trigger'].includes(sub)) || (group === 'schedule' && sub === 'run')) && held(DISPATCH)) return DISPATCH;
  if (group === 'auth' && !(sub === 'status' && !rest.some((a) => token(a.split('=', 1)[0] ?? '') && !/^(-t|--show-token)=(0|f|false)$/i.test(a)))) return GL_TOKEN;
  if (group === 'config' && ['get', 'set'].includes(sub) && SECRET_KEYS.has((third ?? '').toLowerCase())) return GL_TOKEN;
  if (group === 'token' && ['create', 'rotate', 'revoke'].includes(sub)) return GL_TOKEN;
  if (group === 'ci' && sub === 'get' && rest.some((a) => /^--with-variables(=(true|1|t))?$/i.test(a))) return GL_TOKEN;
  if (group === 'variable') return ['get', 'export', 'list'].includes(sub) ? GL_TOKEN : ['set', 'update', 'delete', 'import'].includes(sub) ? GL_ADMIN : null;
  if (group === 'repo' && (['delete', 'transfer', 'update', 'edit', 'mirror'].includes(sub) || (sub === 'members' && ['add', 'remove'].includes(third ?? '')))) return GL_ADMIN;
  if (ADMIN_GROUPS.has(group) && sub !== '' && !READS.includes(sub) && !(sub === 'agent' && READS.includes(leaf))) return GL_ADMIN;
  return null;
}

// The category of one glab call (its words after glab), or null. It refuses what either reading refuses, as gh's judge does.
export function glabCategory(args: string[], command: string, allow: boolean) {
  return judge(positionals(args, false), command, allow) ?? judge(positionals(args, true), command, allow);
}
