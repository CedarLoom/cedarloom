// The guard's judge of Jira (guard.mts): of Atlassian's acli and of requests to Jira's REST API (http.mts), Cloud's /rest/api/3 and
// Data Center's /rest/api/2. Jira has no consent label, so a removal or description edit needs actions.removals to pass it; a transition's target the
// guard cannot read (a REST transition id) counts as one that may close the work item as Won't Do.
import { type ApiRequest, decode, holdsOwnerLabel, optionValues, ownerLabel, positionals, riskLabelIn } from '@cedarloom/config/guard-calls';
import { FILLED, JR_ADMIN, JR_BODY, JR_REMOVAL, JR_TOKEN, LABEL } from '@cedarloom/config/guard-names';

// Whether a value is one the guard cannot read: filled in by the shell.
const unread = (value: string) => /[$`]/.test(value) || value.includes(FILLED);
// Whether a status or link type closes a work item without the owner: Won't Do or Duplicate, read without case, spaces and
// punctuation, or a value the guard cannot read.
const closing = (values: string[]) => values.some((v) => unread(v) || ['wontdo', 'duplicate', 'duplicates', 'isduplicatedby'].includes(v.toLowerCase().replace(/[^a-z]/g, '')));
// Whether a Jira REST body may write labels: unparsed text, or a JSON/form labels field.
const setsLabels = (text: string, parsed: boolean) => !parsed || /"labels"\s*:|"labelsfields"\s*:|"fieldid"\s*:\s*"labels"|\blabels\s*[=:]/.test(text);

// Whether a parsed body keeps an existing work item's risk labels: no fields.labels (which replaces them), each update.labels operation
// an add or a remove of a label other than a risk label (a set may drop one).
function keepsRisk(body: unknown) {
  if (!body || typeof body !== 'object') return false;
  const { fields, update } = body as { fields?: { labels?: unknown }; update?: { labels?: unknown } };
  const ops = update?.labels;
  return fields?.labels === undefined && (ops === undefined || (Array.isArray(ops) && ops.every((op: unknown) => op !== null && typeof op === 'object' && Object.entries(op).every(([k, v]) => k === 'add' || (k === 'remove' && typeof v === 'string' && !riskLabelIn([v]))))));
}
// Whether a bulk edit only adds labels: each labelsFields option ADD (REMOVE, REPLACE and REMOVE_ALL may drop a risk label).
const bulkAdds = (text: string) => {
  const options = [...text.matchAll(/"bulkeditmultiselectfieldoption"\s*:\s*"([^"]*)"/g)].map((m) => m[1]);
  return options.length > 0 && options.every((o) => o === 'add');
};

// The string values of a parsed JSON value, nested ones too.
const strings = (value: unknown): string[] => typeof value === 'string' ? [value] : Array.isArray(value) ? value.flatMap(strings) : value !== null && typeof value === 'object' ? Object.values(value).flatMap(strings) : [];

// Whether label values name an owner's label or one the guard cannot read.
const labelsRefused = (values: string[]) => values.some(unread) || ownerLabel(values);
// Top-level resources below rest/api/<version> whose writes change projects, schemes, workflows, roles, groups, users, fields,
// webhooks or the site's settings.
const ADMIN = new Set(['project', 'projectcategory', 'permissionscheme', 'notificationscheme', 'issuesecurityschemes', 'workflow', 'workflows', 'workflowscheme', 'role', 'group', 'user', 'webhook', 'field', 'fieldconfiguration', 'screens', 'issuetype', 'issuetypescheme', 'status', 'statuses', 'resolution', 'priority', 'application-properties', 'settings']);

// The category of a request to Jira's REST API, or null. endpoint: the path from rest/api/<version> on; own: the body's raw text,
// read for labels, descriptions and link types.
export function jiraApiCategory({ method, endpoint, fields, input, own }: ApiRequest, _command: string, allow: boolean) {
  if (method === 'GET' || method === 'HEAD') return null;
  // Split before decoding, so an encoded name stays one part.
  const parts = (endpoint.replaceAll(FILLED, '').split(/[?#]/)[0] ?? '').split('/').filter(Boolean).map((p) => decode(p).toLowerCase()).slice(3);
  const [resource = '', key = '', sub = ''] = parts;
  // JSON read once and written again, so an escape (\u0069) spells nothing else; a body that is no JSON stays as written.
  let body: unknown;
  try { body = JSON.parse(own); } catch { body = undefined; }
  // With the body's members as the client decoded them (HTTPie's typed items).
  const text = `${body === undefined ? own : JSON.stringify(body)} ${fields.join(' ')}`.toLowerCase();
  // The body's string values as decoded, as Jira stores a label: the serialized text escapes a quote or backslash of a prefix.
  const decoded = `${text} ${strings(body).join(' ')}`.toLowerCase();
  if (resource === 'issue') {
    const itself = key !== '' && !['bulk', 'archive', 'unarchive'].includes(key) && parts.length === 2;
    // A work item write (create, bulk create, edit, a transition's fields) sets labels from its body; on an existing one, a label set
    // or a risk label's removal may take a risk label off.
    const existing = (itself || sub === 'transitions') && method !== 'DELETE';
    if ((existing || key === '' || key === 'bulk') && method !== 'DELETE' && (input || (setsLabels(text, body !== undefined) && holdsOwnerLabel(decoded)))) return LABEL;
    if (existing && setsLabels(text, body !== undefined) && !keepsRisk(body)) return LABEL;
    if (allow) return null;
    if ((itself && method === 'DELETE') || key === 'archive' || sub === 'transitions') return JR_REMOVAL;
    if (itself && /"description"\s*:/.test(text)) return JR_BODY;
    return null;
  }
  // Cloud's bulk operations: an edit or move sets labels and descriptions, a delete or transition removes; any other but a watch counts
  // as a removal.
  if (resource === 'bulk' && key === 'issues') {
    if (['fields', 'move'].includes(sub) && (input || (setsLabels(text, body !== undefined) && (holdsOwnerLabel(decoded) || !bulkAdds(text))))) return LABEL;
    if (allow || ['watch', 'unwatch'].includes(sub)) return null;
    // A bulk edit names the description as a field id.
    return ['fields', 'move'].includes(sub) ? (/"description"\s*:|"fieldid"\s*:\s*"description"/.test(text) ? JR_BODY : null) : JR_REMOVAL;
  }
  // A link type by its name; one by id, from input or in a body that is no JSON may be Duplicate.
  if (resource === 'issuelink' && !allow) {
    // One type member alone: HTTPie sends the last of repeated items.
    const types = fields.filter((f) => f.startsWith('type='));
    const typed = types.length === 1 ? types[0]!.slice('type='.length) : undefined;
    let type: unknown;
    try { type = typed === undefined ? undefined : (JSON.parse(typed) as { name?: unknown } | null)?.name; } catch { type = undefined; }
    if (input || typeof type !== 'string' || closing([type])) return JR_REMOVAL;
  }
  return ADMIN.has(resource) ? JR_ADMIN : null;
}

// The endpoint of a request to a path as written and its query string where it is Jira's REST API, else null: from rest/api/2, 3 or
// latest on, on any host and under any context path, as Cloud (*.atlassian.net) and Data Center name theirs.
export function jiraEndpoint(_host: string, path: string, query = ''): string | null {
  const written = path.split('/').filter(Boolean);
  const parts = written.map((p) => decode(p).toLowerCase());
  const at = parts.findIndex((p, k) => p === 'rest' && parts[k + 1] === 'api' && ['2', '3', 'latest'].includes(parts[k + 2] ?? ''));
  return at < 0 ? null : `/${written.slice(at).join('/')}${query}`;
}

// acli's one-letter switches (editor, yes), which may stand bundled before an option with a value.
const BOOLS = 'ey';

// The category of one reading of an acli call, or null. -h and --help print help in every acli command.
function acliJudge({ words, help, rest }: ReturnType<typeof positionals>, _command: string, allow: boolean) {
  const [product = '', group = '', sub = '', fourth = ''] = words;
  const values = (short: string, long: string) => optionValues(rest, short, long, BOOLS);
  if (help.size) return null;
  if (group === 'auth' && sub !== 'status') return JR_TOKEN;
  if (product === 'admin' && group === 'user') return JR_ADMIN;
  if (product !== 'jira') return null;
  if (group === 'workitem') {
    // A work item definition from a file may carry labels; --generate-json only writes a template.
    if (sub === 'create' && (labelsRefused(values('l', 'label')) || values('', 'from-json').length)) return LABEL;
    if (sub === 'create-bulk' && (values('', 'from-json').length || values('', 'from-csv').length)) return LABEL;
    // acli does not say whether --labels keeps the labels it does not name, so of the risk labels an edit sets critical alone.
    if (sub === 'edit' && riskLabelIn(values('l', 'labels').flatMap((v) => v.split(',')).filter((v) => !v.trim().toLowerCase().endsWith(':critical')))) return LABEL;
    if (sub === 'edit' && (labelsRefused(values('l', 'labels')) || riskLabelIn(values('', 'remove-labels')) || values('', 'from-json').length)) return LABEL;
    if (allow) return null;
    if (['delete', 'archive'].includes(sub) || (sub === 'transition' && closing(values('s', 'status')))) return JR_REMOVAL;
    if (sub === 'link' && fourth === 'create' && (closing(values('', 'type')) || values('', 'from-json').length || values('', 'from-csv').length)) return JR_REMOVAL;
    if (sub === 'edit' && (values('d', 'description').length || values('', 'description-file').length)) return JR_BODY;
    return null;
  }
  return (group === 'project' && ['create', 'update', 'delete', 'archive', 'restore'].includes(sub)) || (group === 'field' && ['create', 'delete', 'cancel-delete'].includes(sub)) || (group === 'filter' && sub === 'change-owner') ? JR_ADMIN : null;
}

// The category of one acli call (its words after acli), or null. It refuses what either reading refuses, as gh's judge does.
export function acliCategory(args: string[], command: string, allow: boolean) {
  return acliJudge(positionals(args, false), command, allow) ?? acliJudge(positionals(args, true), command, allow);
}
