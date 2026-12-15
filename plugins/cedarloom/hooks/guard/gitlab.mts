// The guard's judge of GitLab (guard.mts): of glab calls, and of requests to GitLab's REST and GraphQL API, from glab api or an HTTP
// client (http.mts). GitLab runs quick actions from issue, merge request and epic descriptions and from notes and commit comments, so a
// text sent there is read for the quick actions that merge, release, remove or set labels, and one the guard cannot read is refused.
import { FILLED, GL_ADMIN, GL_BODY, GL_REMOVAL, GL_TOKEN, GL_UNREAD, LABEL, MERGE, RELEASE, UNREAD } from './categories.mts';
import { optionValues, ownerLabel, positionals, token, type ApiRequest } from './github.mts';

// GraphQL mutation names by category (GitLab's app/graphql/mutations), counted where the text also holds the word mutation.
const MUTATION = /\bmutation\b/;
const MERGE_MUTATIONS = /\b(mergeRequestAccept|mergeRequestBypassSecurityPolicy|mergeRequestUpdateApprovalRule|mergeTrainsDeleteCar|approvalProjectRule(Update|Delete)|branchRuleApprovalProjectRuleCreate|DismissPolicyViolations)\b/;
const RELEASE_MUTATIONS = /\b(release(Create|Update|Delete)|releaseAssetLink\w*|tagCreate|tagDelete|pipelineCreate|mergeRequestPipelineCreate|pipelineSchedule\w*|pipelineTriggerCreate|jobPlay)\b/;
const ADMIN_MUTATIONS = /\b(projectSettingsUpdate|projectCiCdSettingsUpdate|namespaceCiCdSettingsUpdate|projectMemberBulkUpdate|groupMemberBulkUpdate|projectSetLocked|projectTransfer|groupTransfer|groupUpdate|projectBlobsRemove|projectTextReplace|projectSecret\w*|branchRule\w*)\b/;
const TOKEN_MUTATIONS = /\b(personalAccessToken\w*|pipelineTrigger(Update|Delete)|runnersRegistrationTokenReset|clusterAgentTokenCreate)\b/;
const REMOVAL_MUTATIONS = /\b(workItemDelete|issueMove|workItemBulkMove|workItemConvert)\b/;
const BODY_MUTATIONS = /\b(updateIssue|workItemUpdate)\b/;
const BODY_FIELDS = /\b(description|descriptionWidget)\b/;
// Labels set by id, which the guard cannot resolve to a name, or moved with a board list or a rename; and labels: by name in any
// mutation, which this reading does not tell from a selection.
const LABEL_MUTATIONS = /\b(mergeRequestSetLabels|labelIds|addLabelIds|addedLabelIds|labelsWidget|workItemBulkUpdate|issueMoveList|labelUpdate)\b|\blabels\s*:/;

// A quick action: a line of a text that starts with /<name>, matched without case, its arguments the rest of the line. A line also ends
// at \n or \r written in the text, and in GraphQL or JSON source (QUOTED) a string's opening quote starts one. GitLab skips quick
// actions in code blocks and quotes; this reading does not, so it refuses more.
const QUICK = /(?:^|\n|\r|\\n|\\r)[ \t]*\/([A-Za-z_]+)([^\n\r]*)/g;
const QUOTED = /(?:^|\n|\r|\\n|\\r|")[ \t]*\/([A-Za-z_]+)([^\n\r"\\]*)/g;
const QUICK_MERGE = new Set(['merge', 'approve', 'unapprove']);
const QUICK_RELEASE = new Set(['run_pipeline', 'tag']);
// /status sets a work item status; one in the Canceled category, such as Won't do or Duplicate, closes it.
const QUICK_REMOVAL = new Set(['duplicate', 'move', 'promote', 'promote_to', 'promote_to_incident', 'status']);
const QUICK_LABEL = new Set(['label', 'labels', 'relabel', 'board_move']);
// The label names of /label arguments: ~name, ~"two words", or a word or quoted name without the tilde.
const QUICK_NAMES = /~?"([^"]*)"|~?(\S+)/g;

// The category of the quick actions in a text, or null: a merge or approval (also /submit_review approve); a pipeline run or a tag;
// unless allow (allowRemovals), a duplicate, move, promotion or status; a label set that names an owner's label (ownerLabel), a label by
// number, labels the guard cannot read, or labels copied from another issue (/copy_metadata). quoted: the text is GraphQL or JSON
// source, where a name sits between escaped quotes, so any label set is refused.
function quickCategory(text: string, allow: boolean, quoted = false) {
  for (const [, raw = '', args = ''] of text.matchAll(quoted ? QUOTED : QUICK)) {
    const name = raw.toLowerCase();
    if (QUICK_MERGE.has(name) || (name === 'submit_review' && /\bapprove\b/i.test(args))) return MERGE;
    if (QUICK_RELEASE.has(name)) return RELEASE;
    if (!allow && QUICK_REMOVAL.has(name)) return GL_REMOVAL;
    if (name === 'copy_metadata') return LABEL;
    if (!QUICK_LABEL.has(name)) continue;
    if (quoted || filled(args)) return LABEL;
    const names = [...args.matchAll(QUICK_NAMES)].map(([, inQuotes, bare]) => inQuotes ?? bare ?? '');
    if (ownerLabel(names, allow) || names.some((n) => /^\d+$/.test(n))) return LABEL;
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
const RESOURCES = new Set(['issues', 'merge_requests', 'notes', 'discussions', 'repository', 'pipelines', 'pipeline', 'jobs', 'labels', 'milestones', 'uploads', 'wikis', 'snippets', 'boards', 'fork', 'forks', 'star', 'unstar', 'statuses', 'releases', 'trigger', 'triggers', 'pipeline_schedules', 'epics', 'links', 'merge_trains', 'deployments', 'packages', 'badges', 'todo', 'events', 'search', 'languages', 'users', 'starrers']);
// Top-level paths whose writes change the account, users, instance settings, runners or system hooks.
const ACCOUNT = new Set(['user', 'users', 'admin', 'application', 'runners', 'hooks', 'deploy_keys', 'deploy_tokens', 'namespaces']);
// The fields GitLab runs quick actions from, and the fields that set labels (a list as one comma-separated text, or label[]).
const TEXT_FIELDS = new Set(['description', 'body', 'note']);
const LABEL_FIELDS = new Set(['labels', 'add_labels']);
// The paths whose writes carry a text GitLab runs quick actions from: issues, merge requests, epics, notes, draft notes, discussions
// and commit comments.
const TEXT_PARTS = ['issues', 'merge_requests', 'epics', 'notes', 'draft_notes', 'discussions', 'comments'];

// The category of a request to GitLab's API, or null. endpoint: a path below /api/v4 with its query string, or graphql (a URL or
// /api/v4/ before it is read past). GraphQL is judged on its mutations in its own text and in command, the whole tool command, so a
// query in a here-document counts too; on the quick actions in them; and on an unread query. A REST write's fields come from its body
// and from the query string, which GitLab reads too; _method there names the method GitLab runs.
export function gitlabApiCategory({ method: sent, endpoint, fields, input, unread, own }: ApiRequest, command: string, allow: boolean) {
  const written = endpoint.replaceAll(FILLED, '').replace(/^https?:\/\/[^/]+/i, '').split('#')[0] ?? '';
  const at = written.indexOf('?');
  let path = at < 0 ? written : written.slice(0, at);
  try {
    path = decodeURIComponent(path);
  } catch {
    // A malformed escape stays as written.
  }
  // Grape takes a format suffix on the last part (merge.json).
  const parts = path.toLowerCase().replace(/\.json$/, '').split('/').filter(Boolean);
  const api = parts.findIndex((p, k) => p === 'api' && (parts[k + 1] === 'v4' || parts[k + 1] === 'graphql'));
  if (api >= 0) parts.splice(0, api + (parts[api + 1] === 'v4' ? 2 : 1));
  if (parts.join('/') === 'graphql') {
    const texts = [own, command];
    if (texts.some((t) => MUTATION.test(t))) {
      if (texts.some((t) => MERGE_MUTATIONS.test(t))) return MERGE;
      if (texts.some((t) => RELEASE_MUTATIONS.test(t))) return RELEASE;
      if (texts.some((t) => ADMIN_MUTATIONS.test(t))) return GL_ADMIN;
      if (texts.some((t) => TOKEN_MUTATIONS.test(t))) return GL_TOKEN;
      if (texts.some((t) => LABEL_MUTATIONS.test(t))) return LABEL;
      if (!allow && texts.some((t) => REMOVAL_MUTATIONS.test(t))) return GL_REMOVAL;
      if (!allow && texts.some((t) => BODY_MUTATIONS.test(t) && BODY_FIELDS.test(t))) return GL_BODY;
      for (const t of texts) {
        const found = quickCategory(t, allow, true);
        if (found) return found;
      }
    }
    return unread ? UNREAD : null;
  }
  const values = [...fields, ...(at < 0 ? [] : [...new URLSearchParams(written.slice(at))].map(([k, v]) => `${k}=${v}`))].map((f) => {
    const eq = f.indexOf('=');
    return eq < 0 ? { key: f.replace(/\[\]$/, ''), value: '' } : { key: f.slice(0, eq).replace(/\[\]$/, ''), value: f.slice(eq + 1) };
  });
  const override = values.find((f) => f.key === '_method')?.value.toUpperCase();
  const method = sent === 'POST' && override ? override : sent;
  const find = (name: string) => parts.indexOf(name);
  // The project or group itself: no known part below its id, which may span several parts once decoded.
  const itself = (parts[0] === 'projects' || parts[0] === 'groups') && parts.length > 1 && !parts.slice(2).some((p) => RESOURCES.has(p) || ADMIN_PARTS.has(p));
  if (method === 'GET' || method === 'HEAD') {
    // CI variables, trigger tokens, schedules (their variables), secure files and a project's or group's runner registration token are
    // secrets a read prints.
    const files = find('secure_files');
    const schedules = find('pipeline_schedules');
    return parts.includes('variables') || parts.includes('triggers') || (schedules >= 0 && parts.length > schedules + 1) || (files >= 0 && parts.at(-1) === 'download') || itself ? GL_TOKEN : null;
  }
  const issue = find('issues');
  const mr = find('merge_requests');
  if (TEXT_PARTS.some((p) => parts.includes(p))) {
    if (input) return GL_UNREAD;
    for (const { key, value } of values) {
      const found = TEXT_FIELDS.has(key) ? textCategory(value, allow, false) : null;
      if (found) return found;
    }
    if (ownerLabel(values.filter((f) => LABEL_FIELDS.has(f.key)).map((f) => f.value), allow)) return LABEL;
    if (values.some((f) => LABEL_FIELDS.has(f.key) && filled(f.value))) return GL_UNREAD;
  }
  if (mr >= 0 && ['merge', 'approve', 'unapprove', 'approvals', 'approval_rules', 'reset_approvals', 'merge_when_pipeline_succeeds'].includes(parts[mr + 2] ?? '')) return MERGE;
  if (parts.includes('merge_trains')) return MERGE;
  // An issue or merge request itself: a DELETE removes it; GitLab has no POST there, and Rack's method override may run one as a
  // DELETE.
  for (const n of [issue, mr]) {
    if (allow || n < 0 || !/^\d+$/.test(parts[n + 1] ?? '')) continue;
    const below = parts.slice(n + 2);
    if ((below.length === 0 && (method === 'DELETE' || method === 'POST')) || (n === issue && below[0] === 'move')) return GL_REMOVAL;
    if (n === issue && below.length === 0 && values.some((f) => f.key === 'description')) return GL_BODY;
  }
  const repository = find('repository');
  const job = find('jobs');
  if (parts.includes('releases') || (repository >= 0 && parts[repository + 1] === 'tags') || parts.includes('pipeline') || parts.includes('pipeline_schedules') || (mr >= 0 && parts[mr + 2] === 'pipelines') || (job >= 0 && parts[job + 2] === 'play')) return RELEASE;
  if (parts[0] === 'personal_access_tokens' || parts.includes('triggers')) return GL_TOKEN;
  if (ACCOUNT.has(parts[0] ?? '')) return GL_ADMIN;
  return parts.some((p) => ADMIN_PARTS.has(p)) || itself ? GL_ADMIN : null;
}

// The endpoint of a request to a path and query string where it is GitLab's API, else null: below /api/v4/ or at /api/graphql, on any
// host and under any relative root, as glab may name a self-managed host in its config file alone. A host that serves GitHub's API is
// judged as GitHub's (http.mts tries GitHub first).
export function gitlabEndpoint(_host: string, path: string, query = '') {
  const at = path.search(/\/api\/(v4\/|graphql\/?$)/i);
  return at < 0 ? null : path.slice(at) + query;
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
    const a = args[i] ?? '';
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
      if (field[1] === '--input' || (value.startsWith('query=') && (value === 'query=' || filled(value) || file))) unread = true;
    } else if (API_VALUES.has(a)) i++;
    else if (!a.startsWith('-')) endpoints.push(a);
  }
  const verb = method || (fields.length || input ? 'POST' : 'GET');
  return endpoints.map((endpoint) => ({ method: verb, endpoint, fields, input, unread, own: args.join(' ') }));
}

// glab's own aliases of a group and of each group's commands (internal/commands, Aliases).
const GROUPS: Record<string, string> = { pipe: 'ci', pipeline: 'ci', sched: 'schedule', skd: 'schedule', project: 'repo', var: 'variable', conf: 'config', rc: 'runner-controller' };
const COMMANDS: Record<string, Record<string, string>> = {
  ci: { create: 'run' },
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
// The note commands that take no text.
const NOTE_READS = ['list', 'ls', 'delete', 'del', 'resolve', 'unresolve'];

// The category of a glab mr, issue, incident or work-items call's texts and labels, or null: an owner's label set by -l/--label, labels
// copied from an issue, the quick actions of a description (-d/--description) or note (-m/--message), a note without -m (stdin or an
// editor), a description from a file or template, and --fill without a description, which takes it from commit messages.
function textsCategory(sub: string, third: string | undefined, rest: string[], allow: boolean) {
  if (['create', 'update', 'for'].includes(sub) && ownerLabel(optionValues(rest, 'l', 'label'), allow)) return LABEL;
  if (rest.some((a) => /^--(copy-issue-labels|with-labels)(=|$)/.test(a))) return LABEL;
  if (rest.some((a) => /^--(description-file|template|fill-description|fill-commit-body)(=|$)/.test(a))) return GL_UNREAD;
  const descriptions = optionValues(rest, 'd', 'description');
  const note = sub === 'note' && !NOTE_READS.includes(third ?? '');
  const messages = note ? optionValues(rest, 'm', 'message') : [];
  if (note && !messages.length) return GL_UNREAD;
  if (!descriptions.length && rest.some((a) => /^(-f|--fill)(=|$)/.test(a))) return GL_UNREAD;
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
    const found = textsCategory(sub, third, rest, allow);
    if (found) return found;
  }
  if (!allow && ['issue', 'mr', 'work-items'].includes(group) && sub === 'delete') return GL_REMOVAL;
  if (!allow && group === 'work-items' && sub === 'update' && optionValues(rest, '', 'status').some((s) => ['wont-do', 'duplicate'].includes(s.toLowerCase()))) return GL_REMOVAL;
  if (!allow && (group === 'issue' || group === 'work-items') && sub === 'update' && optionValues(rest, 'd', 'description').length) return GL_BODY;
  if ((group === 'release' && !['list', 'view', 'download'].includes(sub)) || (group === 'ci' && ['run', 'run-trig', 'trigger'].includes(sub)) || (group === 'schedule' && sub === 'run') || (group === 'repo' && sub === 'publish')) return RELEASE;
  if (group === 'auth' && !(sub === 'status' && !rest.some((a) => token(a.split('=', 1)[0] ?? '') && !/^(-t|--show-token)=(0|f|false)$/i.test(a)))) return GL_TOKEN;
  if (group === 'config' && ['get', 'set'].includes(sub) && SECRET_KEYS.has((third ?? '').toLowerCase())) return GL_TOKEN;
  if (group === 'token' && ['create', 'rotate', 'revoke'].includes(sub)) return GL_TOKEN;
  if (group === 'variable') return ['get', 'export', 'list'].includes(sub) ? GL_TOKEN : ['set', 'update', 'delete', 'import'].includes(sub) ? GL_ADMIN : null;
  if (group === 'repo' && (['delete', 'transfer', 'update', 'edit', 'mirror'].includes(sub) || (sub === 'members' && ['add', 'remove'].includes(third ?? '')))) return GL_ADMIN;
  if (ADMIN_GROUPS.has(group) && sub !== '' && !READS.includes(sub)) return GL_ADMIN;
  return null;
}

// The category of one glab call (its words after glab), or null. It refuses what either reading refuses, as gh's judge does.
export function glabCategory(args: string[], command: string, allow: boolean) {
  return judge(positionals(args, false), command, allow) ?? judge(positionals(args, true), command, allow);
}
