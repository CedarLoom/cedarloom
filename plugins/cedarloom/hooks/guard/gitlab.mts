// The guard's judge of GitLab (guard.mts): of glab calls, and of requests to GitLab's REST and GraphQL API, from glab api or an HTTP
// client (http.mts). GitLab runs quick actions from issue and merge request descriptions and from notes, so a text sent there is read
// for the quick actions that merge, remove or set an owner's label, and one the guard cannot read is refused.
import { FILLED, GL_ADMIN, GL_BODY, GL_REMOVAL, GL_TOKEN, GL_UNREAD, LABEL, MERGE, RELEASE, UNREAD } from './categories.mts';
import { optionValues, ownerLabel, positionals, token, type ApiRequest } from './github.mts';

// GraphQL mutation names by category, counted where the text also holds the word mutation.
const MUTATION = /\bmutation\b/;
const MERGE_MUTATIONS = /\b(mergeRequestAccept|mergeRequestApprove|mergeRequestUnapprove|mergeRequestBypassSecurityPolicy|mergeRequestUpdateApprovalRule)\b/;
const RELEASE_MUTATIONS = /\b(releaseCreate|releaseUpdate|releaseDelete|releaseAssetLink\w*|pipelineCreate|pipelineSchedule\w*|pipelineTriggerCreate|jobPlay)\b/;
const ADMIN_MUTATIONS = /\b(projectSettingsUpdate|projectCiCdSettingsUpdate|projectMemberBulkUpdate|projectSetLocked|branchRule\w*)\b/;
const TOKEN_MUTATIONS = /\bpersonalAccessToken\w*/;
const REMOVAL_MUTATIONS = /\b(workItemDelete|issueMove|destroyIssue)\b/;
const BODY_MUTATIONS = /\b(updateIssue|workItemUpdate)\b/;
const BODY_FIELDS = /\b(description|descriptionWidget)\b/;
// Label ids, which the guard cannot resolve to names.
const LABEL_MUTATIONS = /\b(mergeRequestSetLabels|labelIds|addLabelIds|addedLabelIds|labelsWidget)\b/;

// A quick action: a line of a text that starts with /<name>, its arguments the rest of the line. A line also ends at \n written in
// the text, and in GraphQL or JSON source (QUOTED) a string's opening quote starts one.
const QUICK = /(?:^|\n|\r|\\n|\\r)[ \t]*\/([A-Za-z_]+)([^\n\r]*)/g;
const QUOTED = /(?:^|\n|\r|\\n|\\r|")[ \t]*\/([A-Za-z_]+)/g;
const QUICK_MERGE = new Set(['merge', 'approve']);
const QUICK_REMOVAL = new Set(['duplicate', 'move', 'promote', 'promote_to', 'promote_to_incident']);
const QUICK_LABEL = new Set(['label', 'relabel']);
// The label names of /label arguments: ~name, ~"two words", or a bare word.
const QUICK_NAMES = /~?"([^"]*)"|~?(\S+)/g;

// The category of the quick actions in a text, or null: a merge or approval; unless allow (allowRemovals), a duplicate, move or
// promotion; a label set that names an owner's label (ownerLabel), or names labels the guard cannot read. quoted: the text is GraphQL or
// JSON source, where a label name sits between escaped quotes, so any label set is refused.
function quickCategory(text: string, allow: boolean, quoted = false) {
  for (const [, raw = '', args = ''] of text.matchAll(quoted ? QUOTED : QUICK)) {
    const name = raw.toLowerCase();
    if (QUICK_MERGE.has(name)) return MERGE;
    if (!allow && QUICK_REMOVAL.has(name)) return GL_REMOVAL;
    if (!QUICK_LABEL.has(name)) continue;
    if (quoted || filled(args)) return LABEL;
    const names = [...args.matchAll(QUICK_NAMES)].map(([, inQuotes, bare]) => inQuotes ?? bare ?? '');
    if (ownerLabel(names, allow)) return LABEL;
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
// ADMIN_PARTS part, below it changes the project or group itself.
const RESOURCES = new Set(['issues', 'merge_requests', 'notes', 'discussions', 'repository', 'pipelines', 'pipeline', 'jobs', 'labels', 'milestones', 'uploads', 'wikis', 'snippets', 'boards', 'fork', 'forks', 'star', 'unstar', 'statuses', 'releases', 'trigger', 'pipeline_schedules', 'epics', 'links', 'merge_trains', 'deployments', 'packages', 'badges', 'todo']);
// Top-level paths whose writes change the account, users, instance settings, runners or system hooks.
const ACCOUNT = new Set(['user', 'users', 'admin', 'application', 'runners', 'hooks', 'deploy_keys', 'deploy_tokens', 'namespaces']);
// The fields GitLab runs quick actions from, and the fields that set labels (a list as one comma-separated text, or label[]).
const TEXT_FIELDS = new Set(['description', 'body', 'note']);
const LABEL_FIELDS = new Set(['labels', 'add_labels']);

// The category of a request to GitLab's API, or null. endpoint: a path below /api/v4 with its query string, or graphql (a URL or
// /api/v4/ before it is read past). GraphQL is judged on its mutations in its own text and in command, the whole tool command, so a
// query in a here-document counts too; on the quick actions in them; and on an unread query. A REST write's fields come from its body
// and from the query string, which GitLab reads too.
export function gitlabApiCategory({ method, endpoint, fields, input, unread, own }: ApiRequest, command: string, allow: boolean) {
  const written = endpoint.replaceAll(FILLED, '').replace(/^https?:\/\/[^/]+/i, '').split('#')[0] ?? '';
  const at = written.indexOf('?');
  let path = at < 0 ? written : written.slice(0, at);
  try {
    path = decodeURIComponent(path);
  } catch {
    // A malformed escape stays as written.
  }
  const parts = path.toLowerCase().split('/').filter(Boolean);
  const start = parts[0] === 'api' && parts[1] === 'v4' ? 2 : parts[0] === 'api' && parts[1] === 'graphql' ? 1 : 0;
  parts.splice(0, start);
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
  const find = (name: string) => parts.indexOf(name);
  if (method === 'GET' || method === 'HEAD') {
    // CI variables, trigger tokens and secure files hold secrets a read prints.
    const files = find('secure_files');
    return parts.includes('variables') || parts.includes('triggers') || (files >= 0 && parts.at(-1) === 'download') ? GL_TOKEN : null;
  }
  const sent = [...fields, ...(at < 0 ? [] : [...new URLSearchParams(written.slice(at))].map(([k, v]) => `${k}=${v}`))].map((f) => {
    const eq = f.indexOf('=');
    return eq < 0 ? { key: f.replace(/\[\]$/, ''), value: '' } : { key: f.slice(0, eq).replace(/\[\]$/, ''), value: f.slice(eq + 1) };
  });
  const issue = find('issues');
  const mr = find('merge_requests');
  // An issue, merge request, note or discussion write: its text may hold quick actions and its fields labels.
  if (issue >= 0 || mr >= 0 || parts.includes('notes') || parts.includes('discussions') || parts.includes('epics')) {
    if (input) return GL_UNREAD;
    for (const { key, value } of sent) {
      const found = TEXT_FIELDS.has(key) ? textCategory(value, allow, false) : null;
      if (found) return found;
    }
    if (ownerLabel(sent.filter((f) => LABEL_FIELDS.has(f.key)).map((f) => f.value), allow)) return LABEL;
    if (sent.some((f) => LABEL_FIELDS.has(f.key) && filled(f.value))) return GL_UNREAD;
  }
  if (mr >= 0 && ['merge', 'approve', 'unapprove', 'approvals', 'approval_rules', 'reset_approvals', 'merge_when_pipeline_succeeds'].includes(parts[mr + 2] ?? '')) return MERGE;
  if (parts.includes('merge_trains')) return MERGE;
  if (!allow && issue >= 0 && /^\d+$/.test(parts[issue + 1] ?? '')) {
    const below = parts.slice(issue + 2);
    if ((below.length === 0 && method === 'DELETE') || below[0] === 'move') return GL_REMOVAL;
    if (below.length === 0 && sent.some((f) => f.key === 'description')) return GL_BODY;
  }
  const repository = find('repository');
  const job = find('jobs');
  if (parts.includes('releases') || (repository >= 0 && parts[repository + 1] === 'tags') || parts.includes('pipeline') || parts.includes('pipeline_schedules') || (job >= 0 && parts[job + 2] === 'play')) return RELEASE;
  if (parts[0] === 'personal_access_tokens') return GL_TOKEN;
  if (ACCOUNT.has(parts[0] ?? '')) return GL_ADMIN;
  if (parts[0] !== 'projects' && parts[0] !== 'groups') return null;
  const below = parts.slice(2);
  // A project or group created (POST projects) is no setting; the project or group itself, or one of its settings, is.
  if (parts.length === 1) return null;
  return parts.some((p) => ADMIN_PARTS.has(p)) || !below.some((p) => RESOURCES.has(p)) ? GL_ADMIN : null;
}

// The endpoint of a request to a host, path and query string where the host serves GitLab's API, else null: gitlab.com, or the host
// glab's GITLAB_HOST, GL_HOST or GITLAB_URI names, below /api/v4/ or at /api/graphql, also under a relative root.
export function gitlabEndpoint(host: string, path: string, query = '') {
  const hosts = ['gitlab.com', ...['GITLAB_HOST', 'GL_HOST', 'GITLAB_URI'].map((name) => hostOf(process.env[name] ?? ''))];
  if (!hosts.includes(host)) return null;
  const at = path.search(/\/api\/(v4\/|graphql(\/|$))/i);
  return at < 0 ? null : path.slice(at) + query;
}
const hostOf = (value: string) => {
  if (!value) return '';
  try {
    return new URL(/^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(value) ? value : `https://${value}`).hostname.toLowerCase().replace(/\.$/, '');
  } catch {
    return '';
  }
};

// glab api options that take a value as the next word.
const API_VALUES = new Set(['-H', '--header', '--hostname', '--output']);

// The requests of a glab api call: one for each positional word, so an option value the judge does not know never hides the endpoint.
// A field from a file (-F key=@file) or --input is unread input; a GraphQL query field it cannot read leaves the query unread.
function glabRequests(args: string[]): ApiRequest[] {
  let method = '';
  let input = false;
  let unread = false;
  const endpoints: string[] = [];
  const fields: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i] ?? '';
    const m = /^(?:-X|--method)(?:=?(.+))?$/.exec(a);
    const field = /^(-f|-F|--field|--raw-field|--input)(?:=?(.+))?$/.exec(a);
    if (m) method = (m[1] ?? args[++i] ?? '').toUpperCase();
    else if (field) {
      const value = field[2] ?? args[++i] ?? '';
      if (field[1] === '--input') input = true;
      else fields.push(value);
      const file = (field[1] === '-F' || field[1] === '--field') && /^[^=]*=@/.test(value);
      if (file) input = true;
      if (field[1] === '--input' || (value.startsWith('query=') && (value === 'query=' || value.includes(FILLED) || file))) unread = true;
    } else if (API_VALUES.has(a)) i++;
    else if (!a.startsWith('-')) endpoints.push(a);
  }
  const verb = method || (fields.length || input ? 'POST' : 'GET');
  return endpoints.map((endpoint) => ({ method: verb, endpoint, fields, input, unread, own: args.join(' ') }));
}

// glab groups whose calls other than list and view change admin settings, keys, runners or secure files.
const ADMIN_GROUPS = new Set(['deploy-key', 'deploy-token', 'ssh-key', 'gpg-key', 'runner', 'runner-controller', 'service-account', 'securefile', 'cluster', 'schedule']);
const READS = ['list', 'ls', 'view'];

// The category of a glab mr or issue call's texts and labels, or null: an owner's label set by -l/--label, the quick actions of a
// description (-d/--description) or note (-m/--message), a note without -m (an editor), and mr create --fill without a description,
// which takes it from commit messages.
function textsCategory(sub: string | undefined, rest: string[], allow: boolean) {
  if (['create', 'update'].includes(sub ?? '') && ownerLabel(optionValues(rest, 'l', 'label'), allow)) return LABEL;
  const descriptions = optionValues(rest, 'd', 'description');
  const messages = sub === 'note' ? optionValues(rest, 'm', 'message') : [];
  if (sub === 'note' && !messages.length) return GL_UNREAD;
  if (sub === 'create' && !descriptions.length && rest.some((a) => /^(-f|--fill(-commit-body)?)(=|$)/.test(a))) return GL_UNREAD;
  for (const text of [...descriptions, ...messages]) {
    const found = textCategory(text, allow, true);
    if (found) return found;
  }
  return null;
}

// The category of one reading of a glab call, or null. Only --help counts as help: -h is --hostname in glab auth and config.
function judge({ words, help, rest }: ReturnType<typeof positionals>, command: string, allow: boolean) {
  const [group = '', sub, third] = words;
  if (help.has('--help')) return null;
  if (group === 'api') {
    for (const request of glabRequests(rest)) {
      const found = gitlabApiCategory(request, command, allow);
      if (found) return found;
    }
    return null;
  }
  if (group === 'mr' && ['merge', 'accept', 'approve', 'revoke'].includes(sub ?? '')) return MERGE;
  if (group === 'mr' || group === 'issue') {
    const found = textsCategory(sub, rest, allow);
    if (found) return found;
  }
  if (group === 'issue' && !allow && ['delete', 'move'].includes(sub ?? '')) return GL_REMOVAL;
  if (group === 'issue' && sub === 'update' && !allow && optionValues(rest, 'd', 'description').length) return GL_BODY;
  if ((group === 'release' && !['list', 'ls', 'view', 'download'].includes(sub ?? '')) || (group === 'ci' && ['run', 'run-trig', 'trigger'].includes(sub ?? '')) || (group === 'schedule' && sub === 'run')) return RELEASE;
  if (group === 'auth' && !(sub === 'status' && !rest.some((a) => token(a.split('=', 1)[0] ?? '') && !/^(-t|--show-token)=(0|f|false)$/i.test(a)))) return GL_TOKEN;
  if (group === 'config' && ['get', 'set'].includes(sub ?? '') && third?.toLowerCase() === 'token') return GL_TOKEN;
  if (group === 'token' && ['create', 'rotate', 'revoke'].includes(sub ?? '')) return GL_TOKEN;
  if (group === 'variable') return ['get', 'export', 'list', 'ls'].includes(sub ?? '') ? GL_TOKEN : ['set', 'update', 'delete', 'remove'].includes(sub ?? '') ? GL_ADMIN : null;
  if (group === 'repo' && ['delete', 'archive', 'unarchive', 'transfer', 'update', 'edit', 'mirror'].includes(sub ?? '')) return GL_ADMIN;
  if (ADMIN_GROUPS.has(group) && sub !== undefined && !READS.includes(sub)) return GL_ADMIN;
  return null;
}

// The category of one glab call (its words after glab), or null. It refuses what either reading refuses, as gh's judge does.
export function glabCategory(args: string[], command: string, allow: boolean) {
  return judge(positionals(args, false), command, allow) ?? judge(positionals(args, true), command, allow);
}
